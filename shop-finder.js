/* Explore Hood Canal — Shop & Do finder (map + list), the Shop & Do counterpart of the /dining map and the Stay Finder.
   Served from app.explorehoodcanal.com/forms/shop-finder.js. Reads the Shop & Do tab of the EHC Listings sheet
   (?kind=shopdo), so an approved submission shows here, in the app and on the map at the same time.

   On a Squarespace page, one line in Page Settings > Advanced > Page Header Code Injection:
     <script src="https://app.explorehoodcanal.com/forms/shop-finder.js" defer
             data-types="Shop,Art Gallery,Farm Stand & Market,Seafood & Shellfish" data-market="1"
             data-app-collection="shopping" data-title="Hood Canal Shopping Map"></script>
   data-types       which Shop & Do types to show (matches "type" or "also" in the sheet)
   data-market      1 = also show Eat & Drink places ticked "Market / Shop on site" (Marmo, wineries...)
   data-app-collection  the app list to link to ("See them all in the app")
   data-hide        1 = hide the page's summary blocks while the finder works (they come back if the sheet
                    can't be reached). Default 0: the finder sits above them and they stay.
   The finder goes in front of the page's first summary block. Or put <div id="ehc-shop-finder"></div>
   in a code block to place it yourself. */
(function () {
  'use strict';
  var FEED = 'https://script.google.com/macros/s/AKfycbyA2TjK7mq_aRPOp681Ng_arL9KtE4NuLVDhWV5S22kl51wNUN8LPdEmWL-jKH5Q4bp/exec?kind=shopdo';
  var APP = 'https://app.explorehoodcanal.com/';
  var me = document.currentScript || document.querySelector('script[src*="shop-finder.js"]');
  var ds = (me && me.dataset) || {};
  var TYPES = (ds.types || 'Shop,Art Gallery,Farm Stand & Market,Seafood & Shellfish').split(',').map(function (s) { return s.trim(); });
  var MARKET = ds.market !== '0';
  var APP_COLL = ds.appCollection || 'shopping';
  var TITLE = ds.title || 'Hood Canal Shopping Map';
  var HIDE = ds.hide === '1';
  var UTM = 'utm_source=explorehoodcanal.com&utm_medium=web&utm_campaign=shop-finder';

  function ready(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function slug(n) { return String(n || '').toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48); }
  function list(v) { return String(v || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); }
  function path(u) { var m = /^https?:\/\/(www\.)?explorehoodcanal\.com(\/[^?#]*)/.exec(String(u || '')); return m ? m[2].replace(/\/$/, '') : ''; }
  /* The app's key for a place: its Squarespace page path, else the sheet-only key the app build gives it. */
  function appKey(r) { return path(r.listing_url) || (r.from === 'dining' ? '/dining#place=' : '/shop-do#place=') + slug(r.name); }
  function appLink(r) { return APP + '?' + UTM + '#/i/' + encodeURIComponent(appKey(r)); }
  function miles(a, b, c, d) { var R = 3958.8, x = (c - a) * Math.PI / 180, y = (d - b) * Math.PI / 180; var h = Math.sin(x / 2) * Math.sin(x / 2) + Math.cos(a * Math.PI / 180) * Math.cos(c * Math.PI / 180) * Math.sin(y / 2) * Math.sin(y / 2); return 2 * R * Math.asin(Math.sqrt(h)); }

  function leaflet(cb) {
    if (window.L && window.L.map) return cb();
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
    var s = document.createElement('script'); s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; s.onload = cb; s.onerror = cb; document.head.appendChild(s);
  }

  var CSS = '' +
    '#ehc-shop-finder{max-width:1100px;margin:0 auto;padding:24px 16px 40px;color:#1d2b2f;font-size:16px;line-height:1.45}' +
    '#ehc-shop-finder *{box-sizing:border-box}' +
    '#ehc-shop-finder h2.sf-t{text-align:center;color:#0e4d5c;margin:0 0 4px;letter-spacing:.04em}' +
    '#ehc-shop-finder .sf-sub{text-align:center;color:#5d6b6e;margin:0 0 16px;font-style:italic}' +
    '#ehc-shop-finder .sf-app{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;background:#eef5f6;border-radius:10px;padding:10px 14px;margin:0 0 14px}' +
    '#ehc-shop-finder .sf-app a{color:#0e4d5c;font-weight:700}' +
    '#ehc-shop-finder .sf-bar{display:flex;gap:8px;margin:0 0 10px}' +
    '#ehc-shop-finder .sf-bar input{flex:1;padding:11px 14px;border:1px solid #c9d6d8;border-radius:999px;font:inherit}' +
    '#ehc-shop-finder .sf-bar button{border:0;border-radius:999px;background:#0e4d5c;color:#fff;font-weight:700;padding:0 18px;cursor:pointer;font:inherit}' +
    '#ehc-shop-finder .sf-lab{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#8a2f13;font-weight:700;margin:10px 0 6px}' +
    '#ehc-shop-finder .sf-chips{display:flex;flex-wrap:wrap;gap:6px}' +
    '#ehc-shop-finder .sf-chip{border:1px solid #c9d6d8;background:#fff;border-radius:999px;padding:6px 12px;font-size:14px;cursor:pointer}' +
    '#ehc-shop-finder .sf-chip.on{background:#e5541b;border-color:#e5541b;color:#fff}' +
    '#ehc-shop-finder .sf-main{display:grid;grid-template-columns:3fr 2fr;gap:16px;margin-top:16px}' +
    '#ehc-shop-finder .sf-map{height:560px;border-radius:12px;overflow:hidden;border:1px solid #d7e3e5;background:#eef2f2}' +
    '#ehc-shop-finder .sf-list{height:560px;overflow:auto;border:1px solid #d7e3e5;border-radius:12px;background:#fff}' +
    '#ehc-shop-finder .sf-head{position:sticky;top:0;background:#f6f3ee;padding:10px 14px;font-weight:700;color:#0e4d5c;border-bottom:1px solid #e6e0d6;display:flex;justify-content:space-between;z-index:2}' +
    '#ehc-shop-finder .sf-row{display:flex;gap:12px;padding:12px 14px;border-bottom:1px solid #eef0f0;cursor:pointer}' +
    '#ehc-shop-finder .sf-row:hover,#ehc-shop-finder .sf-row.on{background:#f4f9fa}' +
    '#ehc-shop-finder .sf-row img{width:84px;height:84px;object-fit:cover;border-radius:8px;flex:none;background:#eee}' +
    '#ehc-shop-finder .sf-row h3{font-size:16px;margin:0 0 2px;line-height:1.25}' +
    '#ehc-shop-finder .sf-meta{font-size:13px;color:#5d6b6e}' +
    '#ehc-shop-finder .sf-desc{font-size:14px;margin:4px 0 6px}' +
    '#ehc-shop-finder .sf-kf{font-size:14px;font-weight:700;margin:4px 0 2px}' +
    '#ehc-shop-finder .sf-btns{display:flex;flex-wrap:wrap;gap:6px}' +
    '#ehc-shop-finder .sf-btns a{font-size:13px;font-weight:700;text-decoration:none;border:1px solid #0e4d5c;color:#0e4d5c;border-radius:999px;padding:3px 10px}' +
    '#ehc-shop-finder .sf-btns a.app{background:#e5541b;border-color:#e5541b;color:#fff}' +
    '#ehc-shop-finder .sf-empty{padding:30px;text-align:center;color:#5d6b6e}' +
    '#ehc-shop-finder .sf-cta{margin-top:18px;text-align:center;font-size:15px}' +
    '#ehc-shop-finder .sf-cta a{color:#e5541b;font-weight:700}' +
    '#ehc-shop-finder .leaflet-popup-content{font:14px/1.4 inherit}' +
    '@media (max-width:800px){#ehc-shop-finder .sf-main{grid-template-columns:1fr}#ehc-shop-finder .sf-map{height:340px}#ehc-shop-finder .sf-list{height:auto;max-height:none}}';

  ready(function () {
    var root = document.getElementById('ehc-shop-finder'), hidden = [];
    if (!root) {
      root = document.createElement('div'); root.id = 'ehc-shop-finder';
      var sums = [].slice.call(document.querySelectorAll('.sqs-block-summary-v2'));
      var secs = []; sums.forEach(function (b) { var s = b.closest('section') || b; if (secs.indexOf(s) === -1) secs.push(s); });
      if (secs.length) {
        var wrap = document.createElement('section'); wrap.className = 'page-section'; wrap.appendChild(root);
        secs[0].parentNode.insertBefore(wrap, secs[0]);
        if (HIDE) secs.forEach(function (s) { s.style.display = 'none'; hidden.push(s); });
      } else (document.querySelector('main') || document.body).appendChild(root);
    }
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    root.innerHTML = '<h2 class="sf-t">' + esc(TITLE) + '</h2><p class="sf-sub">Loading the latest listings…</p>';

    fetch(FEED).then(function (r) { return r.json(); }).then(function (j) {
      var rows = (j.listings || []).filter(function (r) {
        if (!r.name) return false;
        if (r.from === 'dining') return MARKET;
        return TYPES.indexOf(r.type) !== -1 || list(r.also).some(function (a) { return TYPES.indexOf(a) !== -1; });
      }).map(function (r) {
        var lat = +r.lat, lon = +r.lon;
        if (!(lat > 46.4 && lat < 48.4 && lon > -124.4 && lon < -122.2)) lat = lon = null;
        var kind = r.from === 'dining' ? (r.also || 'Eat & Drink') + ' · shop' : r.type;
        return { r: r, name: r.name, town: r.town || '', kind: kind, lat: lat, lon: lon, img: list(r.photo_url)[0] || '',
                 desc: String(r.description || ''), kf: String(r.known_for || ''), key: slug(r.name) };
      });
      if (!rows.length) throw new Error('empty');
      rows.sort(function (a, b) { return a.name.localeCompare(b.name); });
      build(rows);
    }).catch(function () {
      hidden.forEach(function (s) { s.style.display = ''; });           // fall back to the page's own listings
      var w = root.parentNode;
      if (w && w.tagName === 'SECTION' && w.children.length === 1) w.remove(); else root.remove();
    });

    function build(rows) {
      var towns = [], kinds = [];
      rows.forEach(function (x) { if (x.town && towns.indexOf(x.town) === -1) towns.push(x.town); if (kinds.indexOf(x.kind) === -1) kinds.push(x.kind); });
      towns.sort(); kinds.sort();
      var state = { q: '', town: '', kind: '', here: null }, map = null, marks = {};
      var formLink = '/submit-shop-do';
      root.innerHTML =
        '<h2 class="sf-t">' + esc(TITLE) + '</h2><p class="sf-sub">Every shop, gallery, farm stand and market we know of, on one map.</p>' +
        '<div class="sf-app"><span>📱 Take it with you: the same list is in the free <b>Explore Hood Canal app</b>, under Arts &amp; Culture → Shopping.</span>' +
          '<a href="' + esc(APP + '?' + UTM + '#/c/' + APP_COLL) + '" target="_blank" rel="noopener">Open Shopping in the app →</a></div>' +
        '<div class="sf-bar"><input type="search" placeholder="Search by name or town…" aria-label="Search"><button type="button">Near me</button></div>' +
        '<div class="sf-lab">Town</div><div class="sf-chips sf-towns">' + ['All'].concat(towns).map(function (t) { return '<button class="sf-chip' + (t === 'All' ? ' on' : '') + '" data-v="' + esc(t === 'All' ? '' : t) + '">' + esc(t) + '</button>'; }).join('') + '</div>' +
        (kinds.length > 1 ? '<div class="sf-lab">Type</div><div class="sf-chips sf-kinds">' + ['All'].concat(kinds).map(function (t) { return '<button class="sf-chip' + (t === 'All' ? ' on' : '') + '" data-v="' + esc(t === 'All' ? '' : t) + '">' + esc(t) + '</button>'; }).join('') + '</div>' : '') +
        '<div class="sf-main"><div class="sf-map"></div><div class="sf-list"><div class="sf-head"><span>Listings</span><span class="sf-n"></span></div><div class="sf-rows"></div></div></div>' +
        '<p class="sf-cta">Own a shop or business that\'s missing? <a href="' + formLink + '">Add it free →</a></p>';

      var rowsEl = root.querySelector('.sf-rows'), nEl = root.querySelector('.sf-n');
      function visible() {
        var q = state.q.toLowerCase();
        var v = rows.filter(function (x) {
          return (!state.town || x.town === state.town) && (!state.kind || x.kind === state.kind) &&
            (!q || (x.name + ' ' + x.town + ' ' + x.kind + ' ' + x.desc).toLowerCase().indexOf(q) !== -1);
        });
        if (state.here) {
          v.forEach(function (x) { x.d = x.lat ? miles(state.here[0], state.here[1], x.lat, x.lon) : 9999; });
          v.sort(function (a, b) { return a.d - b.d; });
        }
        return v;
      }
      function rowHtml(x) {
        var r = x.r, b = [];
        b.push('<a class="app" href="' + esc(appLink(r)) + '" target="_blank" rel="noopener">Open in the app</a>');
        if (x.lat) b.push('<a href="https://www.google.com/maps/dir/?api=1&destination=' + x.lat + ',' + x.lon + '" target="_blank" rel="noopener">Directions</a>');
        else if (r.address) b.push('<a href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(r.address + ', ' + x.town + ', WA') + '" target="_blank" rel="noopener">Directions</a>');
        if (path(r.listing_url)) b.push('<a href="' + esc(path(r.listing_url)) + '">Details</a>');
        if (r.website) b.push('<a href="' + esc(r.website) + '" target="_blank" rel="noopener">Website</a>');
        if (r.phone) b.push('<a href="tel:' + esc(String(r.phone).replace(/[^0-9+]/g, '')) + '">Call</a>');
        var meta = [x.kind, x.town, state.here && x.d < 9999 ? x.d.toFixed(1) + ' mi away' : ''].filter(Boolean).join(' · ');
        return '<div class="sf-row" data-k="' + esc(x.key) + '">' + (x.img ? '<img loading="lazy" alt="" src="' + esc(x.img) + '">' : '<img alt="">') +
          '<div><h3>' + esc(x.name) + '</h3><div class="sf-meta">' + esc(meta) + '</div>' +
          (x.kf ? '<div class="sf-kf">Known for: ' + esc(x.kf) + '</div>' : '') +
          (x.desc ? '<div class="sf-desc">' + esc(x.desc.length > 170 ? x.desc.slice(0, 170).replace(/\s+\S*$/, '') + '…' : x.desc) + '</div>' : '') +
          '<div class="sf-btns">' + b.join('') + '</div></div></div>';
      }
      function render() {
        var v = visible();
        nEl.textContent = v.length;
        rowsEl.innerHTML = v.length ? v.map(rowHtml).join('') : '<div class="sf-empty">Nothing matches. Try another town or clear the search.</div>';
        if (map) {
          Object.keys(marks).forEach(function (k) { map.removeLayer(marks[k]); }); marks = {};
          var pts = [];
          v.forEach(function (x) {
            if (!x.lat) return;
            var m = L.circleMarker([x.lat, x.lon], { radius: 8, color: '#fff', weight: 2, fillColor: '#e5541b', fillOpacity: 1 })
              .bindPopup('<b>' + esc(x.name) + '</b><br>' + esc([x.kind, x.town].join(' · ')) + '<br><a href="' + esc(appLink(x.r)) + '" target="_blank" rel="noopener">Open in the app</a>')
              .addTo(map);
            m.on('click', function () { focus(x.key, false); });
            marks[x.key] = m; pts.push([x.lat, x.lon]);
          });
          if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 13 });
        }
      }
      function focus(k, pan) {
        [].forEach.call(rowsEl.querySelectorAll('.sf-row'), function (el) { el.classList.toggle('on', el.getAttribute('data-k') === k); });
        var el = rowsEl.querySelector('.sf-row[data-k="' + k + '"]');
        if (el && !pan) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        if (pan && map && marks[k]) { map.setView(marks[k].getLatLng(), 14); marks[k].openPopup(); }
      }
      rowsEl.addEventListener('click', function (e) {
        if (e.target.closest('a')) return;
        var el = e.target.closest('.sf-row'); if (el) focus(el.getAttribute('data-k'), true);
      });
      root.querySelector('.sf-bar input').addEventListener('input', function (e) { state.q = e.target.value.trim(); render(); });
      root.querySelector('.sf-bar button').addEventListener('click', function (e) {
        var btn = e.target;
        if (!navigator.geolocation) return;
        btn.textContent = '…';
        navigator.geolocation.getCurrentPosition(function (p) { state.here = [p.coords.latitude, p.coords.longitude]; btn.textContent = 'Near me ✓'; render(); },
          function () { btn.textContent = 'Near me'; }, { timeout: 10000 });
      });
      [['.sf-towns', 'town'], ['.sf-kinds', 'kind']].forEach(function (pair) {
        var box = root.querySelector(pair[0]); if (!box) return;
        box.addEventListener('click', function (e) {
          var b = e.target.closest('.sf-chip'); if (!b) return;
          [].forEach.call(box.querySelectorAll('.sf-chip'), function (x) { x.classList.toggle('on', x === b); });
          state[pair[1]] = b.getAttribute('data-v'); render();
        });
      });
      leaflet(function () {
        if (window.L && L.map) {
          map = L.map(root.querySelector('.sf-map'), { scrollWheelZoom: false }).setView([47.35, -123.0], 10);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
        } else root.querySelector('.sf-map').style.display = 'none';
        render();
      });
      render();
    }
  });
})();
