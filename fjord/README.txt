TRACING THE FJORD ONLINE READER
Lives at https://app.explorehoodcanal.com/fjord/  (folder fjord/ in the explorehoodcanal-app repo)

WHAT'S IN fjord/
  index.html                 the reader (one file; settings at the top of the script)
  winter-2026/issue.json     pages, contents list, links, app shortcuts
  winter-2026/search.json    page text for search and "Read as text"
  winter-2026/p/  z/  t/     page images: reading size, zoom size, thumbnails
  winter-2026/cover.jpg      social share picture

ONE-TIME SETUP IN THE REPO
1. .github/workflows/build.yml -- under the line
       if [ -f tours.json ]; then cp tours.json _site/; fi
   add
       if [ -d fjord ]; then cp -r fjord _site/; fi
2. sw.js -- in the fetch handler, right after
       if (req.method !== 'GET') return;
   add
       if (new URL(u).pathname.indexOf('/fjord/') === 0) return; /* magazine reader runs on its own */
   then bump VERSION. Without this, phones that already have the app installed get the app instead of the magazine.

UPLOADING (GitHub's web upload takes 100 files at a time)
  a. Repo > Add file > Upload files: drag in the fjord folder WITHOUT its p, z and t folders first
     (index.html, winter-2026/issue.json, search.json, cover.jpg). Commit.
  b. Open fjord/winter-2026 in GitHub, Add file > Upload files, drag the t folder. Commit.
  c. Same for the p folder, then the z folder.

A NEW ISSUE (send Claude the PDF; this is what gets run)
  pdftoppm -r 240 -jpeg -jpegopt quality=95 ISSUE.pdf raw/p
  python3 tiers.py raw fjord/<issue-id>
  python3 extract.py ISSUE.pdf raw listings.json extract.json     (listings.json = app listing titles + URLs)
  edit build_issue.py: ISSUE id/edition/number, sections, toc, RULES (page ranges -> app shortcuts)
  python3 build_issue.py extract.json fjord/<issue-id>
  set DEFAULT_ISSUE in index.html; older issues stay readable at /fjord/?issue=<issue-id>

EMBEDDING ON SQUARESPACE (Code Block)
  <iframe src="https://app.explorehoodcanal.com/fjord/" title="Tracing the Fjord, Winter 2026"
    style="width:100%;height:85vh;min-height:560px;border:0" allow="fullscreen; clipboard-write; web-share"
    allowfullscreen loading="lazy"></iframe>
  Link to a page directly with #p24 on the end (e.g. .../fjord/#p13 opens the Festival of the Firs guide).

ANALYTICS (GA4 G-FDK2J3CF39, only fires on explorehoodcanal.com hosts)
  magazine_open, magazine_page (page), magazine_link (what = web/tel/email/qr/app/action, link_url),
  magazine_search, magazine_zoom, magazine_panel. Every hit carries issue and app_mode.
