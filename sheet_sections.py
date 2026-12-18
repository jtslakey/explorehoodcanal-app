"""Eat & Drink and Shop & Do listings from the EHC Listings Google Sheet.

The sheet "EHC Listings — Stay, Eat & Drink, Shop & Do" (the old lodging sheet) is the source of truth
for these sections too. Its Apps Script web app (same URL as lodging) serves:
    ?kind=dining  -> Eat & Drink rows (restaurants, cafés, bars, breweries, wineries, distilleries)
    ?kind=shopdo  -> Shop & Do rows (shops, galleries, markets, tours, rentals, golf, venues, marinas...)
                     plus Dining rows ticked "Market / Shop on site" (from:'dining'), which are skipped here
                     because the Dining merge already shows them.

Like lodging, the sheet wins: a sheet row that matches an app listing (by its Squarespace page link) replaces
that listing's name, photos, description, address and details, but keeps the listing's link (its permanent key
for saved trips and shares), its focal point, and the categories and tags the app's menus filter on (the sheet's
own type, cuisine, town and features are added to them). Matched rows whose status isn't "live" are removed.
Sheet rows with no page on the site (new form submissions) are added to the right collection by type.
App listings with no sheet row stay as they are.
"""
import html
import re

from sheet_lodging import LODGING_FEED, slug, _photo_key

DINING_FEED = LODGING_FEED + "?kind=dining"
SHOPDO_FEED = LODGING_FEED + "?kind=shopdo"

# Dining type / cuisine -> the category names the app's Eat & Drink tiles filter on
DINING_TYPE_CAT = {"Café & Coffee": "Coffee & Bakery", "Bakery": "Coffee & Bakery", "Bar & Pub": "Pubs & Bars",
                   "Brewery": "Brewery", "Winery": "Winery", "Distillery": "Distillery", "Food Truck": "Food Truck",
                   "Seafood Market": "Seafood"}
CUISINE_CAT = {"American": "American", "Breakfast": "Breakfast & Coffee", "Seafood": "Seafood", "Mexican": "Mexican",
               "Asian": "Asian", "Thai": "Asian", "Italian": "Italian", "Pizza": "Italian", "BBQ": "American",
               "Irish": "Pubs & Bars", "Coffee": "Coffee & Bakery", "Bakery": "Coffee & Bakery",
               "Bar / Nightlife": "Pubs & Bars"}
FEATURE_TAG = {"Waterfront View": "Waterfront", "Waterfront": "Waterfront"}
TASTING_TYPES = {"Winery", "Brewery", "Distillery"}

# Shop & Do type -> app collection, for sheet rows that have no page on the site yet
SHOPDO_COLLECTION = {"Shop": "shopping", "Art Gallery": "shopping", "Farm Stand & Market": "shopping",
                     "Seafood & Shellfish": "seafood-sales", "Rentals & Outfitter": "kayaking-sup",
                     "Golf": "golfinmasoncounty", "Venue": "wedding-venues", "Marina & Boating": "boatinginmasoncounty",
                     "Tour & Guide": "sights", "Attraction & Activity": "sights",
                     "Wellness & Retreats": "wellness"}   # until a Tours & Activities tile exists

SITE = "https://www.explorehoodcanal.com"


def _url(u):
    u = (u or "").strip()
    return u if re.match(r"^https?://", u) else ""


def _path(u):
    """Squarespace page link -> the app's key for it ('/restaurants/blondies'); '' if it isn't an EHC page."""
    u = (u or "").strip()
    if not re.match(r"^https?://(www\.)?explorehoodcanal\.com/", u):
        return ""
    return re.sub(r"^https?://[^/]+", "", u).split("#")[0].split("?")[0].rstrip("/")


def _split(v):
    return [x.strip() for x in str(v or "").split(",") if x.strip()]


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _union(*lists):
    out, seen = [], set()
    for lst in lists:
        for t in lst or []:
            k = str(t).strip().lower()
            if k and k not in seen:
                seen.add(k)
                out.append(t)
    return out


def _body(r, facts_line, extra_buttons):
    photos = [p for p in (_url(x) for x in _split(r.get("photo_url"))) if p]
    body = [["p", "<strong>" + html.escape(facts_line) + "</strong>"]] if facts_line else []
    kf = str(r.get("known_for") or "").strip()
    if kf:
        body.append(["p", "<strong>Known for:</strong> " + html.escape(kf)])
    desc = (r.get("description") or "").strip()
    for para in re.split(r"\n\s*\n", desc):
        if para.strip():
            body.append(["p", html.escape(para.strip()).replace("\n", "<br>")])
    if r.get("hours"):
        body.append(["p", "<strong>Hours:</strong> " + html.escape(str(r["hours"])).replace("\n", "<br>")])
    feats = _split(r.get("features"))
    if feats:
        body.append(["p", html.escape(", ".join(feats))])
    if len(photos) > 1:
        body.append(["g", photos[1:24]])
    for label, link in extra_buttons:
        if link:
            body.append(["btn", label, link])
    return photos, body


def _base_row(r, cats, tags, facts, buttons, new_u):
    photos, body = _body(r, facts, buttons)
    lat, lng = _num(r.get("lat")), _num(r.get("lon"))
    if not (lat and lng and 46.4 < lat < 48.4 and -124.4 < lng < -122.2):
        lat = lng = None
    town = (r.get("town") or "").strip()
    addr = ", ".join(x for x in [(r.get("address") or "").strip(), town] if x)
    return {"t": (r.get("name") or "").strip(), "u": new_u, "img": photos[0] if photos else "",
            "cat": cats, "tag": tags, "lat": round(lat, 5) if lat else None, "lng": round(lng, 5) if lng else None,
            "addr": addr + (", Washington" if addr else ""), "ex": re.sub(r"\s+", " ", (r.get("description") or "").strip())[:260],
            "d": None, "fp": None, "body": body, "sheet": True}


def _phone_btn(p):
    digits = re.sub(r"[^0-9+]", "", str(p or ""))
    return ("Call " + str(p).strip(), "tel:" + digits) if len(digits) >= 10 else ("", "")


def dining_row(r):
    typ, cuisine, town = (r.get("type") or "").strip(), (r.get("cuisine") or "").strip(), (r.get("town") or "").strip()
    cats = [c for c in [DINING_TYPE_CAT.get(typ), CUISINE_CAT.get(cuisine), town] if c]
    feats = _split(r.get("features"))
    tags = [FEATURE_TAG.get(f, f) for f in feats] + (["Pizza"] if cuisine == "Pizza" else [])
    facts = " · ".join(x for x in [typ, cuisine if cuisine and cuisine != typ else "", town] if x)
    buttons = [("Website", _url(r.get("website"))), ("Menu", _url(r.get("menu_url"))), _phone_btn(r.get("phone"))]
    u = _path(r.get("listing_url")) or "/dining#place=" + slug(r.get("name"))
    return _base_row(r, cats, tags, facts, buttons, u)


def shopdo_row(r):
    typ, town = (r.get("type") or "").strip(), (r.get("town") or "").strip()
    also = _split(r.get("also"))
    cats = [c for c in [typ] + also + [town] if c]
    tags = [FEATURE_TAG.get(f, f) for f in _split(r.get("features"))]
    facts = " · ".join(x for x in [typ, town] if x)
    buttons = [("Website", _url(r.get("website"))), _phone_btn(r.get("phone"))]
    u = _path(r.get("listing_url")) or "/shop-do#place=" + slug(r.get("name"))
    return _base_row(r, cats, tags, facts, buttons, u)


DINING_COLLS = ("restaurants", "tastings-beer-wine")
SHOP_COLLS = ("wellness", "shopping", "seafood-sales", "kayaking-sup", "fishing", "rail-adventures", "golfinmasoncounty",
              "wedding-venues", "boatinginmasoncounty", "motorsportsinmasoncounty", "aeronautics", "biking",
              "sights")
MARKET = "market / shop on site"
WELLNESS = "Wellness & Retreats"   # its own list in the app (Art & Culture > Wellness & Retreats); sheet-only
SHOP_TYPES = {"Shop", "Art Gallery", "Farm Stand & Market", "Seafood & Shellfish"}   # = the Shop Finder's data-types on /thingstodo/shopping


def _norm(name):
    t = html.unescape(str(name or "")).lower()
    t = re.sub(r"\(.*?\)", " ", t).replace("&", " and ")
    t = re.sub(r"\b(the|co|company|and|llc|inc|on hood canal|tasting room)\b", " ", t)
    return re.sub(r"[^a-z0-9]+", "", t)


def _index(cols, names):
    index = {}
    for name in names:
        for i, row in enumerate(cols.get(name) or []):
            if row.get("u"):
                index.setdefault(row["u"].rstrip("/"), (name, i))
    return index


def _apply(cols, r, make_row, home, own, report):
    """Put sheet row r into the app. own: collections this section owns (match in place there);
    home(r): the collection a row belongs in. Returns the app row, or None if it was removed/skipped."""
    live = str(r.get("status") or "").strip().lower() == "live"
    path = _path(r.get("listing_url"))
    hit = _index(cols, own).get(path)
    elsewhere = None if hit else _index(cols, [c for c in cols if c not in own and c != "hoodlodging" and c != "stories"]).get(path)
    site = cols[hit[0]][hit[1]] if hit else (cols[elsewhere[0]][elsewhere[1]] if elsewhere else None)
    if not live:
        if hit:
            cols[hit[0]][hit[1]] = None
            report["removed"].append(site.get("t"))
        return None
    row = make_row(r)
    if site:
        row["u"] = site["u"]
        row["cat"] = _union(site.get("cat"), row["cat"])
        row["tag"] = _union(site.get("tag"), row["tag"])
        if row["lat"] is None and site.get("lat"):
            row["lat"], row["lng"] = site["lat"], site["lng"]
        if not row["addr"] and site.get("addr"):
            row["addr"] = site["addr"]
        if not row["img"] and site.get("img"):
            row["img"] = site["img"]
        if site.get("fp") and _photo_key(row["img"]) == _photo_key(site.get("img")):
            row["fp"] = site["fp"]
    if hit:
        cols[hit[0]][hit[1]] = row
        report["updated"] += 1
    else:
        if elsewhere:                                   # e.g. a winery whose page is under /shopping/
            cols[elsewhere[0]][elsewhere[1]] = None
            report["moved"].append(f"{row['t']} ({elsewhere[0]} -> {home(r)})")
        elif any(x and x.get("u") == row["u"] for x in cols.get(home(r)) or []):
            return None
        else:
            report["added"].append(f"{row['t']} ({home(r)})")
        cols.setdefault(home(r), []).append(row)
    return row


def merge_dining(cols, feed):
    """Eat & Drink rows into restaurants / tastings-beer-wine. Rows ticked "Market / Shop on site" are also
    listed under shopping (the same row, so one place, one link), replacing a separate shopping page for it."""
    report = {"section": "Eat & Drink", "updated": 0, "added": [], "moved": [], "removed": [], "also_shopping": []}
    home = lambda r: "tastings-beer-wine" if (r.get("type") or "").strip() in TASTING_TYPES else "restaurants"
    for r in feed.get("listings") or []:
        if not (r.get("name") or "").strip():
            continue
        row = _apply(cols, r, dining_row, home, DINING_COLLS, report)
        if row and MARKET in str(r.get("features") or "").lower():
            shop = [x for x in cols.get("shopping") or [] if x and x is not row
                    and not (_norm(x.get("t")) and _norm(x.get("t")) == _norm(row["t"]))]
            shop.append(row)
            cols["shopping"] = shop
            report["also_shopping"].append(row["t"])
    for c in list(cols):
        if isinstance(cols[c], list):
            cols[c] = [x for x in cols[c] if x is not None]
    return report


def merge_shopdo(cols, feed):
    report = {"section": "Shop & Do", "updated": 0, "added": [], "moved": [], "removed": []}
    home = lambda r: SHOPDO_COLLECTION.get((r.get("type") or "").strip(), "shopping")
    for r in feed.get("listings") or []:
        if not (r.get("name") or "").strip() or r.get("from"):      # from:'dining' -> merge_dining shows it
            continue
        path = _path(r.get("listing_url"))
        if path and _index(cols, DINING_COLLS).get(path):          # e.g. a golf club whose page is its restaurant
            r = dict(r, listing_url="")
        row = _apply(cols, r, shopdo_row, home, SHOP_COLLS, report)
        # Keep the app's Arts & Culture > Shopping list the same as the website's Shop Finder: every shop-type place
        # (including seafood markets that live under Buy Fresh Shellfish) also appears there, as the same row.
        kinds = [(r.get("type") or "").strip()] + _split(r.get("also"))
        # "Wellness & Retreats" as a second type (a resort spa, a retreat center filed as a venue) also lists it there.
        if row and WELLNESS in kinds[1:] and not any(x is row or (x and x.get("u") == row["u"]) for x in cols.get("wellness") or []):
            cols.setdefault("wellness", []).append(row)
        if row and any(k in SHOP_TYPES for k in kinds) and not any(x is row for x in cols.get("shopping") or []):
            if not any(x and x.get("u") == row["u"] for x in cols.get("shopping") or []):
                cols.setdefault("shopping", []).append(row)
    for c in list(cols):
        if isinstance(cols[c], list):
            cols[c] = [x for x in cols[c] if x is not None]
    return report
