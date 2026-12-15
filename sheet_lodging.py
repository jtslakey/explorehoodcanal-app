"""Lodging listings that live only in the Stay Finder Google Sheet.

New lodging arrives through a form into the sheet and never gets a Squarespace
blog post, so it isn't in the hoodlodging collection. This turns the sheet's
live rows into app rows and adds the ones the site doesn't already have.
"""
import html
import re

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


def merge(site_rows, feed):
    """Adds sheet listings the site doesn't already have. Matches on the listing URL path, then on name."""
    have_u = {r.get("u") for r in site_rows}
    have_t = {(r.get("t") or "").strip().lower() for r in site_rows}
    added = []
    for r in feed.get("listings") or []:
        if str(r.get("status") or "").strip().lower() != "live" or not (r.get("name") or "").strip():
            continue
        lu = (r.get("listing_url") or "").strip()
        path = re.sub(r"^https?://[^/]+", "", lu)
        if (path and path in have_u) or r["name"].strip().lower() in have_t:
            continue
        row = sheet_row(r)
        if row["u"] in have_u:
            continue
        have_u.add(row["u"])
        added.append(row)
    return site_rows + added, added
