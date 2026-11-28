"""Builds data.json for the Explore Hood Canal app.

Runs on a schedule (see .github/workflows/refresh-data.yml). It reads every
listing collection from explorehoodcanal.com plus the EHC Events sheet feed,
and writes one compact file the app downloads and keeps for offline use.
"""
import html
import json
import re
import sys
import time
import urllib.request

SITE = "https://www.explorehoodcanal.com"
FEED = ("https://script.google.com/macros/s/AKfycbyuLd-RSvwExhNjNSstCiouRdvh44DY8LC5"
        "iweR-XjAD9Z7Fqc4Tz4VwnQqp83mD3MKQw/exec?format=sqs")
COLLECTIONS = ["restaurants", "hikesandwalks", "hoodlodging", "shopping", "music-nightlife", "parks",
               "sights", "tastings-beer-wine", "kayaking-sup", "museums", "golfinmasoncounty",
               "scubadiving", "wedding-venues", "motorsportsinmasoncounty", "boatinginmasoncounty",
               "fishing", "biking", "aeronautics", "rail-adventures", "seafood-sales", "bivalves", "stories"]


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "EHC-app-builder/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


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
    return [row(i, slug == "stories") for i in items if i.get("fullUrl")]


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


def main(out="data.json"):
    data = {"built": int(time.time() * 1000), "cols": {}, "events": [], "trips": []}
    for slug in COLLECTIONS:
        try:
            data["cols"][slug] = collection(slug)
            print(slug, len(data["cols"][slug]))
        except Exception as e:  # keep going; one bad collection shouldn't sink the build
            print(slug, "FAILED", e, file=sys.stderr)
    try:
        data["tourStops"] = tour_stops()
        print("tour stops", len(data["tourStops"]))
    except Exception as e:
        print("tour stops FAILED", e, file=sys.stderr)
        data["tourStops"] = []
    try:
        data["trips"] = trips()
        print("trips", len(data["trips"]))
    except Exception as e:
        print("trips FAILED", e, file=sys.stderr)
        data["trips"] = []
    try:
        feed = get(FEED)
        data["events"] = feed.get("upcoming") or feed.get("items") or []
    except Exception as e:
        print("events feed FAILED", e, file=sys.stderr)
    if sum(len(v) for v in data["cols"].values()) < 100:
        sys.exit("Too few listings came back; keeping the previous data.json")
    with open(out, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print("wrote", out)


if __name__ == "__main__":
    main(*sys.argv[1:])
