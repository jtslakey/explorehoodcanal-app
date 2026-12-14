"""Extract page text, word boxes, links (URL/email/phone), QR codes and app-listing matches
from a magazine PDF. Usage: extract.py <pdf> <rendered jpg dir> <listings.json> <out.json>"""
import sys, re, json, unicodedata
import pymupdf, cv2

pdf, imgdir, listings_path, out_path = sys.argv[1:5]
doc = pymupdf.open(pdf)

TLD = r'(?:com|org|net|gov|edu|us|info|biz|co|wa\.gov|wa\.us|events|travel|store|shop|farm|coop|art|life)'
URL_RE = re.compile(r'\b((?:https?://)?(?:www\.)?[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9\-]+)*\.' + TLD + r'(?:/[^\s,;)\]]*)?)', re.I)
EMAIL_RE = re.compile(r'\b[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)*\.[a-z]{2,}\b', re.I)
PHONE_RE = re.compile(r'(?<!\d)(?:\(?\b(\d{3})\)?[\s.\-]?)(\d{3})[\s.\-](\d{4})(?!\d)')

def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    s = s.replace('&', ' and ').replace("'", '').replace('’', '')
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()

# ---- app listings -> match phrases
L = json.load(open(listings_path))
SKIP_COLS = {'stories'}
GENERIC = {'shelton', 'union', 'hoodsport', 'belfair', 'allyn', 'hood canal', 'lake cushman', 'the', 'mason county',
           'olympic national park', 'olympic national forest', 'beach house', 'the beach house', 'burger stand', 'potlatch', 'brinnon', 'tahuya', 'grapeview'}
listings = []
for col, title, url, town in L['rows']:
    if col in SKIP_COLS or not title:
        continue
    base = re.sub(r'\s*\(.*?\)\s*', ' ', title).strip()
    phrases = {norm(base)}
    for p in list(phrases):
        if p.startswith('the '): phrases.add(p[4:])
    phrases = {p for p in phrases if p and p not in GENERIC and (len(p) >= 8 or ' ' in p)}
    if phrases:
        listings.append({'t': title, 'k': url, 'col': col, 'ph': sorted(phrases, key=len, reverse=True)})
trips = [{'t': t, 'id': i} for i, t in L['trips']]

qr = cv2.QRCodeDetectorAruco()
FIX = {'https://festivalofthefirs.org': 'https://festivalofthefirs.com'}
pages = []
for pi, page in enumerate(doc):
    W, H = page.rect.width, page.rect.height
    words = page.get_text('words')  # x0,y0,x1,y1,word,block,line,wno
    # group into lines
    lines = {}
    for w in words:
        lines.setdefault((w[5], w[6]), []).append(w)
    links = []
    def add(kind, href, label, boxes):
        x0 = min(b[0] for b in boxes); y0 = min(b[1] for b in boxes)
        x1 = max(b[2] for b in boxes); y1 = max(b[3] for b in boxes)
        r = [round(x0 / W, 4), round(y0 / H, 4), round((x1 - x0) / W, 4), round((y1 - y0) / H, 4)]
        for l in links:  # dedupe overlapping same href
            if l['href'] == href and abs(l['r'][0] - r[0]) < .01 and abs(l['r'][1] - r[1]) < .01:
                return
        links.append({'kind': kind, 'href': href, 'label': label, 'r': r})
    for key, ws in lines.items():
        ws.sort(key=lambda w: w[7])
        text, spans = '', []
        for w in ws:
            if text: text += ' '
            spans.append((len(text), len(text) + len(w[4]), w))
            text += w[4]
        def boxes_for(a, b):
            return [s[2] for s in spans if s[0] < b and s[1] > a]
        taken = []
        for m in EMAIL_RE.finditer(text):
            e = m.group(0).strip('.').lower()
            add('email', 'mailto:' + e, e, boxes_for(*m.span())); taken.append(m.span())
        for m in URL_RE.finditer(text):
            if any(a <= m.start() < b for a, b in taken): continue
            u = m.group(1).rstrip('.').rstrip('/')
            if '@' in text[max(0, m.start() - 1):m.start()]: continue
            if re.fullmatch(r'[\d.]+', u): continue
            href = u if u.lower().startswith('http') else 'https://' + u.lower()
            href = FIX.get(href, href)
            add('web', href, u.lower().replace('https://', '').replace('http://', ''), boxes_for(*m.span()))
        for m in PHONE_RE.finditer(text):
            a = m.group(1) or '360'
            if not m.group(1) and not re.search(r'\d{3}[\s.\-]\d{4}', m.group(0)): continue
            num = f'{a}{m.group(2)}{m.group(3)}'
            if a[0] in '01': continue
            add('tel', 'tel:+1' + num, f'({a}) {m.group(2)}-{m.group(3)}', boxes_for(*m.span()))
    # QR codes from the rendered page
    img = cv2.imread(f'{imgdir}/p-{pi + 1:02d}.jpg')
    ih, iw = img.shape[:2]
    found_qr = []
    for scale in (1.0, 0.5, 0.33):
        im2 = img if scale == 1.0 else cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        try:
            ok, data, pts, _ = qr.detectAndDecodeMulti(im2)
        except Exception:
            ok = False
        if ok:
            for dtxt, p in zip(data, pts):
                if dtxt and not any(dtxt == f[0] for f in found_qr):
                    found_qr.append((dtxt, p / scale))
    if found_qr:
        for dtxt, p in found_qr:
            if not dtxt: continue
            xs, ys = p[:, 0], p[:, 1]
            href = dtxt.strip()
            if not re.match(r'^(https?:|mailto:|tel:)', href, re.I):
                if re.match(r'^[\w.\-]+\.[a-z]{2,}(/.*)?$', href, re.I): href = 'https://' + href
                else: continue
            links.append({'kind': 'qr', 'href': href, 'label': re.sub(r'^https?://(www\.)?', '', href)[:60],
                          'r': [round(float(xs.min()) / iw, 4), round(float(ys.min()) / ih, 4), round(float(xs.max() - xs.min()) / iw, 4), round(float(ys.max() - ys.min()) / ih, 4)]})
    # text (dehyphenated, reading order by block)
    blocks = [b for b in page.get_text('blocks') if b[6] == 0]
    txt = '\n\n'.join(re.sub(r'(\w)-\n(\w)', r'\1\2', b[4]).replace('\n', ' ').strip() for b in blocks)
    txt = re.sub(r'[ \t ]+', ' ', txt)
    ntxt = ' ' + norm(txt.replace('-\n', '')) + ' '
    found = []
    for li in listings:
        for ph in li['ph']:
            if f' {ph} ' in ntxt and not any(f['k'] == li['k'] or norm(f['t']) == norm(li['t']) for f in found):
                found.append({'t': li['t'], 'k': li['k'], 'col': li['col'], 'hit': ph}); break
    # make listing names on the page tappable (first 2 occurrences, same line only)
    toks = []
    for wi, w in enumerate(words):
        for t in norm(w[4]).split():
            toks.append((t, wi))
    tt = [t for t, _ in toks]
    for f in found:
        ph = f['hit'].split(); hits = 0
        for i in range(len(tt) - len(ph) + 1):
            if tt[i:i + len(ph)] == ph:
                ws = [words[toks[j][1]] for j in range(i, i + len(ph))]
                if len({(w[5], w[6]) for w in ws}) == 1:
                    add('app', f['k'], f['t'], ws); hits += 1
                if hits >= 2: break
    # compact word list for search highlighting: [text, x, y, w, h] in 1/1000ths
    cw = [[w[4], round(w[0] / W * 1000), round(w[1] / H * 1000), round((w[2] - w[0]) / W * 1000), round((w[3] - w[1]) / H * 1000)] for w in words]
    pages.append({'n': pi + 1, 'links': links, 'apps': found, 'text': txt, 'words': cw})
    print(pi + 1, len(links), 'links', [l['label'] for l in links][:8], '| app:', [f['t'] for f in found])

json.dump({'pages': pages}, open(out_path, 'w'))
