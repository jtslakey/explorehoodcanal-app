"""Turn a Squarespace listing body into a small, safe block list the app can show natively.

Blocks: ["p", html] text (only simple tags kept), ["img", url], ["g", [urls]] gallery,
["btn", label, href] button. Anything else (embeds, forms, scripts) is skipped.
"""
import html as H
import re

KEEP = {"p", "h1", "h2", "h3", "h4", "ul", "ol", "li", "strong", "b", "em", "i", "br", "blockquote", "a"}


def _img(tag):
    m = re.search(r'(?:data-src|data-image|src)="(https://images\.squarespace-cdn\.com/[^"]+)"', tag)
    return m.group(1).split("?")[0] if m else None


def clean_text(s):
    s = re.sub(r"<(script|style|iframe|noscript)[\s\S]*?</\1>", "", s, flags=re.I)

    def tag(m):
        close, name, attrs = m.group(1), m.group(2).lower(), m.group(3) or ""
        if name not in KEEP:
            return ""
        if name == "a" and not close:
            h = re.search(r'href="([^"]+)"', attrs)
            href = h.group(1) if h else ""
            if not re.match(r"^(https?:|/|mailto:|tel:)", href):
                return "<a>"
            return '<a href="%s">' % H.escape(H.unescape(href), quote=True)
        if name == "h1":
            name = "h2"
        return "<%s%s>" % ("/" if close else "", name)

    s = re.sub(r"<(/?)([a-zA-Z0-9]+)([^>]*)>", tag, s)
    s = re.sub(r"<p>\s*(<br>)?\s*</p>", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def blocks(body):
    body = body or ""
    out = []
    # each Squarespace block starts with <div class="sqs-block ... data-sqsp-block="type"
    parts = re.split(r'(?=<div class="sqs-block )', body)
    for part in parts:
        t = re.search(r'data-sqsp-block="([^"]+)"', part[:2000])
        kind = t.group(1) if t else ""
        if kind == "text":
            m = re.search(r"data-sqsp-text-block-content>([\s\S]*)", part)
            txt = clean_text(m.group(1) if m else part)
            if re.sub(r"<[^>]+>", "", txt).strip():
                out.append(["p", txt])
        elif kind.startswith("image"):
            u = _img(part)
            if u:
                out.append(["img", u])
        elif kind == "gallery":
            urls = []
            for tg in re.findall(r"<img[^>]+>", part):
                u = _img(tg)
                if u and u not in urls:
                    urls.append(u)
            if urls:
                out.append(["g", urls[:24]])
        elif kind == "button":
            a = re.search(r'<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)</a>', part)
            if a:
                label = H.unescape(re.sub(r"<[^>]+>", "", a.group(2))).strip()
                href = H.unescape(a.group(1))
                if label and re.match(r"^(https?:|/|mailto:|tel:)", href):
                    out.append(["btn", label[:60], href])
    out = _buttons_from_text(out)
    # nothing recognised: fall back to the plain text
    if not out:
        txt = clean_text(body)
        if re.sub(r"<[^>]+>", "", txt).strip():
            out.append(["p", txt])
    return out


def _buttons_from_text(out):
    """Some listings spell out their buttons as a list ("Airbnb -> https://...") under a
    "Buttons" heading. Turn that list into real buttons and drop the heading."""
    res = []
    for b in out:
        if b[0] != "p":
            res.append(b)
            continue
        m = re.search(r"(<h[234]>|<p><strong>)\s*Buttons\s*(</h[234]>|</strong></p>)\s*<ul>([\s\S]*?)</ul>", b[1])
        if not m:
            res.append(b)
            continue
        btns = []
        for li in re.findall(r"<li>([\s\S]*?)</li>", m.group(3)):
            a = re.search(r'href="([^"]+)"', li)
            label = re.sub(r"<[^>]+>", "", li.split("\u2192")[0].split("->")[0]).strip()
            if a and label:
                btns.append(["btn", H.unescape(label)[:60], H.unescape(a.group(1))])
        rest = (b[1][:m.start()] + b[1][m.end():]).strip()
        if re.sub(r"<[^>]+>", "", rest).strip():
            res.append(["p", rest])
        res.extend(btns)
    # drop a button that repeats one already there
    seen, final = set(), []
    for b in res:
        key = (b[0], b[2]) if b[0] == "btn" else None
        if key and key in seen:
            continue
        if key:
            seen.add(key)
        final.append(b)
    return final
