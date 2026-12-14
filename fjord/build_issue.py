"""Turn extract.json + the editorial config below into issue.json (reader) and search.json (lazy).
Usage: build_issue.py extract.json outdir"""
import sys, json, re, unicodedata
ext, outdir = sys.argv[1], sys.argv[2]
P = json.load(open(ext))['pages']
APP = 'https://app.explorehoodcanal.com/'

def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()

ISSUE = {
    'id': 'winter-2026', 'title': 'Tracing the Fjord', 'edition': 'Winter 2026', 'number': 'Issue 39',
    'publisher': 'Image in Action Design / Tracing the Fjord', 'aspect': 603 / 779.4, 'pages': len(P),
    'pdf': None,
    'sections': [
        {'t': 'Festival of the Firs Holiday Guide', 'from': 13, 'to': 37, 'color': '#B3262E'},
        {'t': 'Explore Hood Canal Visitor Guide', 'from': 47, 'to': 59, 'color': '#1B7A84'},
    ],
    'toc': [
        [1, 'Cover'], [3, 'A Season of Wonder Along the Fjord'], [6, 'Event Calendar: Happenings Around the Fjord'],
        [13, 'Festival of the Firs 2026 Holiday Event Guide'], [16, 'Where Christmas Takes Root'],
        [20, 'Camp Grisdale Guinness Tribute Tree Maze'], [22, 'The Heart of the Holidays in Downtown Shelton'],
        [24, 'Yule Tide in Hoodsport'], [26, 'Operation Scrooge'], [27, 'Holidays at Alderbrook'],
        [30, "Ballet Northwest's The Nutcracker"], [31, 'Gingerbread Competition'],
        [32, 'The Christmas Tree Capital of the World'], [34, 'Holiday Market on the Hood'],
        [38, 'Oly on Ice, Boat Parade and Christmas Trains'], [40, 'When the Sea Lions Visited Hood Canal'],
        [43, 'Lake Isabella State Park'], [46, "Smokey's Story"], [47, 'The Wild Side of Washington'],
        [52, 'Lodging, Maps and Itineraries'], [58, '25 Scenic Waterfalls'],
        [60, 'Shake Off the Winter Blues with a Little Bluegrass'], [63, 'Bringing Fire Back to the Forest'],
        [64, 'Firearms Safety with MCSA'], [65, 'When the Water Runs Out of Breath'],
        [72, 'A Slower Season on Hood Canal'], [74, 'Stay Local'], [75, 'A Winter Guide to Our Local Tides'],
        [77, 'Sea Fog Arts Class Schedule'], [78, 'Check Before You Dig'], [80, 'Dreaming of the Perfect Escape?'],
    ],
}

def A(t, sub, go):
    href = go if go.startswith('http') else APP + go
    return {'t': t, 'sub': sub, 'href': href}

EVENTS = A("What's happening this week", 'Live events calendar in the Explore Hood Canal app', '#/events')
SWIPE = A('Build your own trip', 'Swipe through places and save a plan to your phone', '#/swipe')
STAY = A('Find a place to stay', 'Cabins, resorts and waterfront rentals in the app', '#/s/stay')
def TRIP(id_, name): return A(name, 'A ready-made trip in the Explore Hood Canal app', '#/trip/' + id_)

RULES = [  # (from, to, action)
    (6, 11, EVENTS), (13, 37, EVENTS),
    (22, 23, TRIP('downtown-shelton-stroll', 'Downtown Shelton Stroll')),
    (24, 25, TRIP('hoodsport-tasting-trail', 'Hoodsport Tasting Trail')),
    (32, 33, TRIP('tollie-to-trestle-history-loop', 'Tollie-to-Trestle History Loop')),
    (40, 41, A('Get out on the water', 'Kayaks, dive shops and boat launches in the app', '#/s/water')),
    (43, 45, A('More trails and parks', 'Hikes, walks and parks in the app', '#/s/outdoors')),
    (47, 59, SWIPE),
    (47, 47, A('Wild Side Passport', 'Collect stamps on six trails around the canal', '#/passport')),
    (48, 49, A('Get outdoors', 'Hikes, waterfalls, golf and biking in the app', '#/s/outdoors')),
    (52, 52, STAY), (55, 56, STAY), (74, 74, STAY),
    (55, 55, TRIP('lake-cushman-and-staircase', 'Lake Cushman & Staircase')),
    (55, 55, TRIP('brinnon-waterfalls-and-rivers', 'Brinnon Waterfalls & Rivers')),
    (56, 56, TRIP('allyn-on-case-inlet', 'Allyn on Case Inlet')),
    (57, 57, TRIP('belfair-and-the-north-shore', 'Belfair & the North Shore')),
    (58, 59, TRIP('waterfall-chase', 'Waterfall Chase')),
    (58, 59, A('Every waterfall hike, mapped', 'Waterfall trails in the app', '#/l/outdoors/2')),
    (65, 71, A('Dive Hood Canal', 'Dive shops and sites in the app', '#/l/water/1')),
    (72, 72, A('Sunset Spotter', "Tonight's sunset time and sky forecast", '#/sunset')),
    (73, 73, TRIP('oyster-road-trip', 'Hood Canal Oyster Road Trip')),
    (75, 76, A('Tide tables', 'Today\'s tides on Explore Hood Canal', 'https://www.explorehoodcanal.com/tides')),
    (78, 78, A('Shellfish beaches', 'Public beaches for clams and oysters in the app', '#/l/water/2')),
    (78, 78, TRIP('oyster-trail', 'The Oyster Trail')),
    (80, 80, A('Get the Explore Hood Canal app', 'Free, works offline, no account needed', '#/')),
]

pages, search = [], []
for p in P:
    n = p['n']
    apps = []
    for a in p['apps']:
        na = norm(a['t'])
        if any(na.startswith(norm(b['t'])) or norm(b['t']).startswith(na) for b in apps):
            continue
        apps.append({'t': a['t'], 'href': APP + '#/i/' + a['k'].replace('/', '%2F')})
    keep = {norm(a['t']) for a in apps}
    links = []
    for l in p['links']:
        if l['kind'] == 'app':
            if norm(l['label']) not in keep: continue
            l = dict(l, href=APP + '#/i/' + l['href'].replace('/', '%2F'))
        links.append(l)
    acts = [r[2] for r in RULES if r[0] <= n <= r[1]]
    pages.append({'links': links, 'apps': apps, 'acts': acts})
    search.append({'t': p['text'], 'w': p['words']})

ISSUE['p'] = pages
json.dump(ISSUE, open(f'{outdir}/issue.json', 'w'), separators=(',', ':'), ensure_ascii=False)
json.dump(search, open(f'{outdir}/search.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print('pages', len(pages), 'links', sum(len(x['links']) for x in pages), 'apps', sum(len(x['apps']) for x in pages),
      'acts', sum(len(x['acts']) for x in pages))
