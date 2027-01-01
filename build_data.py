"""Builds data.json for the Explore Hood Canal app.

Runs on a schedule (see .github/workflows/build.yml). It reads every
listing collection from explorehoodcanal.com plus the EHC Events sheet feed,
and writes one compact file the app downloads and keeps for offline use.
"""
import html
import json
import os
import re
import sys
import time
import urllib.request

from detail_body import blocks as detail_blocks
from sheet_lodging import LODGING_FEED, merge as merge_sheet_lodging
from sheet_sections import DINING_FEED, SHOPDO_FEED, merge_dining, merge_shopdo

SITE = "https://www.explorehoodcanal.com"
HOME_FEED = LODGING_FEED + "?kind=home"
FEED = ("https://script.google.com/macros/s/AKfycbyuLd-RSvwExhNjNSstCiouRdvh44DY8LC5"
        "iweR-XjAD9Z7Fqc4Tz4VwnQqp83mD3MKQw/exec?format=sqs")
# collections whose full page text, photos and buttons are copied into the app
DETAIL_COLS = {"hoodlodging"}
COLLECTIONS = ["restaurants", "hikesandwalks", "hoodlodging", "shopping", "music-nightlife", "parks",
               "sights", "tastings-beer-wine", "kayaking-sup", "museums", "golfinmasoncounty",
               "scubadiving", "wedding-venues", "motorsportsinmasoncounty", "boatinginmasoncounty",
               "fishing", "biking", "aeronautics", "rail-adventures", "seafood-sales", "stories"]  # "bivalves" (shellfish species pages) turned off Dec 2026


def get(url, tries=3):
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "EHC-app-builder/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except Exception:
            if n == tries - 1:
                raise
            time.sleep(5 * (n + 1))  # Squarespace hiccup: wait and try again


def strip(s):
    s = re.sub(r"<[^>]+>", " ", s or "")
    return html.unescape(re.sub(r"\s+", " ", s)).strip()


def focal(f):
    """Squarespace focal point; only kept when it isn't the center."""
    if not f or (abs(f.get("x", .5) - .5) < .01 and abs(f.get("y", .5) - .5) < .01):
        return None
    return [round(f.get("x", .5), 3), round(f.get("y", .5), 3)]


def row(i, keep_date):
    loc = i.get("location") or {}
    lat = loc.get("markerLat") or loc.get("mapLat")
    lng = loc.get("markerLng") or loc.get("mapLng")
    if not (lat and lng and 46.4 < lat < 48.4 and -124.4 < lng < -122.2):
        lat = lng = None  # Squarespace's default pin is in New York; drop it
    ex = strip(i.get("excerpt")) or strip(i.get("body"))[:400]
    return {"t": strip(i.get("title")), "u": i.get("fullUrl"), "img": i.get("assetUrl"),
            "cat": i.get("categories") or [], "tag": i.get("tags") or [],
            "lat": round(lat, 5) if lat else None, "lng": round(lng, 5) if lng else None,
            "addr": " ".join(x for x in [loc.get("addressLine1"), loc.get("addressLine2")] if x),
            "ex": ex[:260], "d": i.get("publishOn") if keep_date else None, "fp": focal(i.get("mediaFocalPoint"))}


def collection(slug):
    items, url, n = [], f"{SITE}/{slug}?format=json", 0
    while url and n < 30:
        n += 1
        d = get(url)
        items += d.get("items") or []
        p = d.get("pagination") or {}
        url = f"{SITE}{p['nextPageUrl']}&format=json" if p.get("nextPage") else None
        time.sleep(0.3)
    rows = []
    for i in items:
        if not i.get("fullUrl"):
            continue
        r = row(i, slug == "stories")
        if slug in DETAIL_COLS:
            try:
                r["body"] = detail_blocks(i.get("body"))
            except Exception as e:  # a strange page shouldn't sink the build; the excerpt still shows
                print("detail body failed", i.get("fullUrl"), e, file=sys.stderr)
        rows.append(r)
    return rows


def trip_body(b):
    b = re.sub(r"<style[\s\S]*?</style>", "", b or "")
    m = re.search(r"data-sqsp-text-block-content>([\s\S]*?)</div>", b)
    return m.group(1) if m else b


def trips():
    """Ready-made trips: blog posts in the Trips collection. The app reads the numbered list in each post."""
    items, url, n = [], f"{SITE}/trips?format=json", 0
    while url and n < 10:
        n += 1
        d = get(url)
        items += d.get("items") or []
        p = d.get("pagination") or {}
        url = f"{SITE}{p['nextPageUrl']}&format=json" if p.get("nextPage") else None
    out = []
    for i in items:
        if not i.get("fullUrl"):
            continue
        out.append({"id": i.get("urlId") or i["fullUrl"].rstrip("/").split("/")[-1], "t": strip(i.get("title")),
                    "u": i.get("fullUrl"), "img": i.get("assetUrl") if "squarespace-cdn.com" in (i.get("assetUrl") or "") else "", "ex": strip(i.get("excerpt")),
                    "tag": i.get("tags") or [], "cat": i.get("categories") or [], "d": i.get("publishOn"),
                    "body": trip_body(i.get("body"))})
    return out


def app_tiles():
    """Front-screen tiles: posts in the unlinked App Tiles blog. Category = row (See & Do / Play),
    Source URL = where the tile goes, thumbnail = picture. Newest first, as Squarespace lists them."""
    items, url, n = [], f"{SITE}/app-tiles?format=json", 0
    while url and n < 10:
        n += 1
        d = get(url)
        items += d.get("items") or []
        p = d.get("pagination") or {}
        url = f"{SITE}{p['nextPageUrl']}&format=json" if p.get("nextPage") else None
    out = []
    for i in items:
        img = i.get("assetUrl") or ""
        out.append({"t": strip(i.get("title")), "u": i.get("fullUrl"), "go": (i.get("sourceUrl") or "").strip(),
                    "img": img if "squarespace-cdn.com" in img else "", "cat": i.get("categories") or []})
    return out


def tour_stops():
    """Walking tours: one post per stop in the Walking Tours blog. Category = which tour, tag "start" = first stop."""
    items, url, n = [], f"{SITE}/walking-tours?format=json", 0
    while url and n < 30:
        n += 1
        d = get(url)
        items += d.get("items") or []
        p = d.get("pagination") or {}
        url = f"{SITE}{p['nextPageUrl']}&format=json" if p.get("nextPage") else None
        time.sleep(0.3)
    out = []
    for i in items:
        loc = i.get("location") or {}
        lat, lng = loc.get("markerLat"), loc.get("markerLng")
        if not (lat and lng and 46.4 < lat < 48.4 and -124.4 < lng < -122.2):
            continue
        inner = trip_body(i.get("body"))
        paras = [strip(x) for x in re.findall(r"<p[^>]*>([\s\S]*?)</p>", inner)]
        img = i.get("assetUrl") or ""
        out.append({"id": i.get("urlId") or i.get("id"), "t": strip(i.get("title")), "u": i.get("fullUrl"),
                    "img": img if "squarespace-cdn.com" in img else "", "fp": focal(i.get("mediaFocalPoint")),
                    "cat": i.get("categories") or [], "tag": i.get("tags") or [],
                    "ll": [round(lat, 6), round(lng, 6)], "addr": loc.get("addressLine1") or "",
                    "desc": "\n\n".join(p for p in paras if p) or strip(inner)})
    return out


APP_DATA = "https://app.explorehoodcanal.com/data.json"
PROBLEMS = "build_problems.txt"


_EV_STOP = {"the", "and", "for", "with", "at", "of", "in", "on", "a", "an"}


def _ev_words(t):
    t = re.sub(r"&amp;|&", " and ", str(t or "").lower())
    return {w for w in re.findall(r"[a-z0-9]+", t) if len(w) > 2 and w not in _EV_STOP}


def dedupe_events(events):
    """Hide a second copy of the same event: same start time, same venue, and mostly the same title words.
    This happens when the weekly sweep adds a later date of a Facebook series as a new repeating row
    (Facebook gives every date its own event ID). The first copy wins; the sheet itself is not changed."""
    keep, dropped = [], []
    for ev in events:
        loc = ev.get("location") or {}
        venue = (loc.get("addressTitle") or loc.get("addressLine1") or "").strip().lower()
        words = _ev_words(ev.get("title"))
        dup = False
        if venue and words:
            for k in keep:
                kl = k.get("location") or {}
                if k.get("startDate") != ev.get("startDate"):
                    continue
                if (kl.get("addressTitle") or kl.get("addressLine1") or "").strip().lower() != venue:
                    continue
                kw = _ev_words(k.get("title"))
                if kw and len(words & kw) / min(len(words), len(kw)) >= 0.6:
                    dup = True
                    break
        (dropped if dup else keep).append(ev if not dup else ev.get("title"))
    return keep, dropped


def main(out="data.json"):
    """Safety net: anything that fails or shrinks by more than half keeps the copy
    that's live in the app now, and the run is marked failed afterwards (after the
    app has been published) so GitHub emails a warning. To accept a big change on
    purpose, run the workflow by hand with "Accept big drops" ticked."""
    accept = os.environ.get("ACCEPT_DROPS", "").lower() in ("1", "true", "yes")
    try:
        prev = get(APP_DATA)
    except Exception as e:
        print("could not read the live data.json", e, file=sys.stderr)
        prev = {}
    problems = []

    def guard(name, new, old, failed=None):
        old = old or []
        if failed is not None:
            if old:
                problems.append(f"{name}: download failed ({failed}); kept the {len(old)} from the last update")
                return old
            problems.append(f"{name}: download failed ({failed}) and there was no earlier copy")
            return []
        if not accept and len(old) >= 6 and len(new) < len(old) * 0.5:
            problems.append(f"{name}: only {len(new)} came back (was {len(old)}); kept the {len(old)} from the last update")
            return old
        return new

    data = {"built": int(time.time() * 1000), "cols": {}, "events": [], "trips": []}
    pcols = prev.get("cols") or {}
    for slug in COLLECTIONS:
        try:
            data["cols"][slug] = guard(slug, collection(slug), pcols.get(slug))
        except Exception as e:  # keep going; one bad collection shouldn't sink the build
            data["cols"][slug] = guard(slug, None, pcols.get(slug), failed=e)
        print(slug, len(data["cols"][slug]))
    # Places switched off on the on/off page: kept in data.json (the app hides them), so switching one back on is instant.
    hidden = {}
    try:
        h = get(HOME_FEED + "&format=hidden")
        if h.get("kind") == "home-hidden":
            hidden = h
    except Exception as e:
        print("could not read the switched-off places", e, file=sys.stderr)

    def with_hidden(feed, key):
        feed["listings"] = (feed.get("listings") or []) + [dict(r, status="live") for r in hidden.get(key) or []]
        return feed

    # Lodging: the Stay Finder Google Sheet wins (see sheet_lodging.merge); Squarespace lends links, pins and addresses.
    try:
        data["cols"]["hoodlodging"], added = merge_sheet_lodging(data["cols"].get("hoodlodging") or [], with_hidden(get(LODGING_FEED), "stay"))
        print("lodging from the sheet:", len(data["cols"]["hoodlodging"]), "listings,", len(added), "sheet-only", [a["t"] for a in added])
    except Exception as e:
        problems.append(f"lodging sheet: the Stay Finder sheet feed failed ({e}); showing the site's lodging only")
    # Eat & Drink and Shop & Do: the same sheet wins (see sheet_sections); Squarespace lends links, pins and menu categories.
    for feed_url, merge_fn, label, key in ((DINING_FEED, merge_dining, "Eat & Drink", "dine"), (SHOPDO_FEED, merge_shopdo, "Shop & Do", "shop")):
        try:
            report = merge_fn(data["cols"], with_hidden(get(feed_url), key))
            print(label, "from the sheet:", {k: (len(v) if isinstance(v, list) else v) for k, v in report.items()}, report.get("added"), report.get("moved"), report.get("removed"))
        except Exception as e:
            problems.append(f"{label} sheet: the feed failed ({e}); showing the site's listings only")
    for key, fn, label in (("tourStops", tour_stops, "walking tour stops"), ("trips", trips, "trips"), ("tiles", app_tiles, "app tiles")):
        try:
            data[key] = guard(label, fn(), prev.get(key))
        except Exception as e:
            data[key] = guard(label, None, prev.get(key), failed=e)
        print(label, len(data[key]))
    # Home screen on/off page (switches.html): a backup copy for phones that can't reach Google. rev 0 = not used yet.
    try:
        home = get(HOME_FEED)
        if home.get("kind") == "home" and home.get("rev"):
            data["home"] = home
        elif prev.get("home"):
            data["home"] = prev["home"]
    except Exception as e:
        if prev.get("home"):
            data["home"] = prev["home"]
        print("home screen feed failed; kept the last copy", e, file=sys.stderr)
    print("home screen version", (data.get("home") or {}).get("rev", "not used yet"))
    try:
        feed = get(FEED)
        data["events"] = feed.get("upcoming") or feed.get("items") or []
        data["events"], dropped = dedupe_events(data["events"])
        if dropped:
            print("events: hid", len(dropped), "same-venue same-time repeats:", dropped)
    except Exception as e:
        now = time.time() * 1000
        keep = [ev for ev in prev.get("events") or [] if (ev.get("endDate") or ev.get("startDate") or 0) >= now]
        data["events"] = keep
        problems.append(f"events: the Events sheet feed failed ({e}); kept {len(keep)} upcoming events from the last update")
    if sum(len(v) for v in data["cols"].values()) < 100:
        sys.exit("Too few listings came back; keeping the previous data.json")
    with open(out, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print("wrote", out)
    if problems:
        text = "The app was updated, but some content was held back:\n- " + "\n- ".join(problems) + "\n"
        with open(PROBLEMS, "w") as f:
            f.write(text)
        for p in problems:
            print("::warning::" + p)
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
                f.write("## Held back\n\n" + text)


if __name__ == "__main__":
    main(*sys.argv[1:])
