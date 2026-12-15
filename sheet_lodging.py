"""Lodging listings that live only in the Stay Finder Google Sheet.

The Stay Finder Google Sheet is the source of truth for lodging. New listings
arrive through a form and never get a Squarespace blog post. The app shows every
listing from the sheet; Squarespace only supplies links, map pins and addresses
for listings that also have a page there (see merge()).
"""
import html
import re
import urllib.parse

LODGING_FEED = ("https://script.google.com/macros/s/AKfycbyA2TjK7mq_aRPOp681Ng_arL9KtE4NuLVDhWV5S22kl51wNUN8LPdEmWL"
                "-jKH5Q4bp/exec")

# sheet "type" -> the category names the app's Stay filters use
TYPE_CAT = {"house": "House Rental", "cabin": "Cabins", "motel": "Motel", "camping": "Camp", "rv site": "RV",
            "resort": "Resort", "glamping": "Glamping", "studio": "Studio"}
# sheet amenity -> the tag names the app's Stay filters use (Waterfront, Pets Welcome, Hot Tub chips)
AMENITY_TAG = {"waterfront": "waterfront", "pet friendly": "Pets ok", "hot tub": "hot tub", "kayaks": "kayaks",
               "beach access": "Beach", "fire pit": "Fire Pit", "dock/pier": "moorage", "hiking": "trails",
               "sauna": "Sauna"}


def slug(name):
    """Same as slugOf() on the Stay Finder page, so /stayfinder#stay=<slug> opens that listing's panel."""
    s = re.sub(r"['\u2019]", "", str(name or "").lower())
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:48]


def _url(u):
    u = (u or "").strip()
    return u if re.match(r"^https?://", u) else ""


def sheet_row(r):
    name = (r.get("name") or "").strip()
    town = (r.get("town") or "").strip()
    photos = [p for p in (_url(x) for x in str(r.get("photo_url") or "").split(",")) if p]
    amen = [a.strip() for a in str(r.get("amenities") or "").split(",") if a.strip()]
    desc = (r.get("description") or "").strip()
    sleeps = str(r.get("sleeps") or "").strip()
    typ = TYPE_CAT.get((r.get("type") or "").strip().lower(), (r.get("type") or "").strip())

    facts = " · ".join(x for x in [typ if typ != "House Rental" else "Vacation home", town,
                                   f"Sleeps {sleeps}" if sleeps else ""] if x)
    body = [["p", "<strong>" + html.escape(facts) + "</strong>"]]
    if amen:
        body.append(["p", html.escape(", ".join(amen))])
    for para in re.split(r"\n\s*\n|\r\n\s*\r\n", desc):
        if para.strip():
            body.append(["p", html.escape(para.strip()).replace("\n", "<br>")])
    if len(photos) > 1:
        body.append(["g", photos[1:24]])           # first photo is the header picture
    for n in (1, 2):
        label, link = (r.get(f"book{n}_label") or "").strip(), _url(r.get(f"book{n}_url"))
        if link:
            body.append(["btn", label or "Book", link])

    return {
        "t": name,
        "u": "/stayfinder#stay=" + slug(name),     # the Stay Finder deep link; also the app's key for it
        "img": photos[0] if photos else "",
        "cat": [c for c in [typ, town] if c],      # town as a category gives the town-centre pin
        "tag": [AMENITY_TAG.get(a.lower(), a) for a in amen],
        "lat": None, "lng": None,                  # no street address: the app pins it at the town centre
        "addr": town + ", Washington" if town else "",
        "ex": re.sub(r"\s+", " ", desc)[:260],
        "d": None, "fp": None,
        "body": body,
        "sheet": True,
    }


def _photo_key(u):
    f = (u or "").split("?")[0].rstrip("/").split("/")[-1]
    for _ in range(3):
        f = urllib.parse.unquote(f)
    return re.sub(r"[+\s_%-]+", "-", f.lower())


def _union(first, second):
    """The sheet's tags/categories first, then the blog's (Squarespace) ones it doesn't already have."""
    out, seen = [], set()
    for t in list(first or []) + list(second or []):
        k = str(t).strip().lower()
        if k and k not in seen:
            seen.add(k)
            out.append(t)
    return out


def merge(site_rows, feed):
    """Sheet wins. Every listing in the Stay Finder sheet is shown from the sheet: name, type, town,
    amenities, description, photos and booking buttons. When it matches a Squarespace listing
    (listing_url path first, then name), that listing lends only what the sheet doesn't have:
    its link (the listing's permanent key, so saved trips, stamps and shared links keep working),
    its exact map pin, its street address, the photo focal point if the header photo is the same, and its
    blog tags and categories (added to the sheet's amenities; on pets, the sheet decides).
    A matched listing whose sheet status isn't "live" is left out. Squarespace listings with no
    sheet row at all are kept as they are. Returns (rows, sheet-only rows added)."""
    by_path, by_name = {}, {}
    for r in feed.get("listings") or []:
        if not (r.get("name") or "").strip():
            continue
        path = re.sub(r"^https?://[^/]+", "", (r.get("listing_url") or "").strip())
        if path:
            by_path[path] = r
        by_name.setdefault(r["name"].strip().lower(), r)

    def live(r):
        return str(r.get("status") or "").strip().lower() == "live"

    out, used = [], set()
    for s in site_rows:
        r = by_path.get(s.get("u")) or by_name.get((s.get("t") or "").strip().lower())
        if r is None:
            out.append(s)                      # not in the sheet: keep the Squarespace version
            continue
        used.add(id(r))
        if not live(r):
            continue                           # the sheet says it's not live
        row = sheet_row(r)
        row["u"] = s["u"]
        if s.get("lat") and s.get("lng"):
            row["lat"], row["lng"] = s["lat"], s["lng"]
        if s.get("addr"):
            row["addr"] = s["addr"]
        if s.get("fp") and _photo_key(row["img"]) == _photo_key(s.get("img")):
            row["fp"] = s["fp"]
        row["cat"] = _union(row.get("cat"), s.get("cat"))
        row["tag"] = _union(row.get("tag"), s.get("tag"))
        low = {t.lower() for t in row.get("tag") or []}
        if "pets ok" in low and "no pets" in low:    # the two disagree: the sheet decides
            drop = "no pets" if any(t.lower() == "pets ok" for t in sheet_row(r).get("tag") or []) else "pets ok"
            row["tag"] = [t for t in row["tag"] if t.lower() != drop]
        out.append(row)

    have_u = {r.get("u") for r in out}
    added = []
    for r in feed.get("listings") or []:
        if id(r) in used or not live(r) or not (r.get("name") or "").strip():
            continue
        row = sheet_row(r)
        if row["u"] in have_u:
            continue
        have_u.add(row["u"])
        added.append(row)
    return out + added, added
