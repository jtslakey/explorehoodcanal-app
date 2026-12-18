/**
 * EHC Shop & Do — shops, markets, tours, guides, outfitters, golf, venues, attractions.
 * Lives in the lodging spreadsheet next to Lodging and Dining (one EHC listings spreadsheet).
 *
 * Tabs:  "Shop & Do" (live, source of truth)  and  "Shop & Do Pending" (form submissions)
 * Web app (same /exec URL as lodging), routed by kind=shopdo:
 *   GET  ?kind=shopdo   -> {ok, updated, listings:[...]}   includes Dining rows ticked "Market / Shop on site"
 *                          (marked from:'dining') so a café with a bottega isn't entered twice.
 *   POST {kind:'shopdo', action:'submit', listing:{...}}  from /submit-shop-do
 * shopdoImportFromSite: one-time fill of an EMPTY Shop & Do tab from the site's shopping, tour,
 * outfitter, golf, venue, marina and activity collections.
 */
var ShopDo = (function () {
  var CFG = {
    PENDING:   'Shop & Do Pending',
    LISTINGS:  'Shop & Do',
    NOTIFY_TO: 'jeff@nwevent.org',
    TIMEZONE:  'America/Los_Angeles',
    SITE:      'https://www.explorehoodcanal.com',
    MAX_PHOTOS: 4,
    CACHE_SECS: 600
  };

  var COLS = ['status','name','type','also','town','address','zip','phone','website',
              'hours','features','description','photo_url','listing_url','lat','lon','source'];
  var PENDING_EXTRA = ['contact_name','contact_email','contact_phone','submitted','notes','id'];

  var TYPES = ['Shop','Art Gallery','Farm Stand & Market','Seafood & Shellfish','Tour & Guide',
               'Rentals & Outfitter','Golf','Venue','Marina & Boating','Attraction & Activity','Wellness & Retreats'];

  var FEATURES = ['Waterfront','Family Friendly','Dog Friendly','Wheelchair Accessible','Open Year-Round',
                  'Seasonal','Local Products','Gift Cards','Rentals Available','Lessons / Guided',
                  'Reservations Required','Group Friendly'];

  /* Site collection -> type. Order matters: the first collection a place appears in sets its type;
     later ones are added to "also". */
  var SOURCES = [['shopping','Shop'],['seafood-sales','Seafood & Shellfish'],['kayaking-sup','Rentals & Outfitter'],
                 ['fishing','Tour & Guide'],['rail-adventures','Tour & Guide'],['golfinmasoncounty','Golf'],
                 ['wedding-venues','Venue'],['boatinginmasoncounty','Marina & Boating'],
                 ['motorsportsinmasoncounty','Attraction & Activity'],['aeronautics','Attraction & Activity'],
                 ['biking','Attraction & Activity']];

  var TOWNS = ['Allyn','Belfair','Grapeview','Harstine Island','Hoodsport','Lilliwaup','Potlatch','Shelton',
               'Skokomish','Tahuya','Union','Matlock','Kamilche','Lake Cushman','Brinnon','Quilcene','Hood Canal'];

  // ------------------------------------------------------------ setup

  function setup() {
    var ss = SpreadsheetApp.getActive();
    var l = ss.getSheetByName(CFG.LISTINGS) || ss.insertSheet(CFG.LISTINGS);
    if (l.getLastRow() === 0) { l.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold'); l.setFrozenRows(1); }
    var p = ss.getSheetByName(CFG.PENDING) || ss.insertSheet(CFG.PENDING);
    var want = COLS.concat(PENDING_EXTRA);
    var have = p.getLastColumn() ? p.getRange(1, 1, 1, p.getLastColumn()).getValues()[0] : [];
    if (have.join('|') !== want.join('|')) { p.getRange(1, 1, 1, want.length).setValues([want]).setFontWeight('bold'); p.setFrozenRows(1); }
  }

  // ------------------------------------------------------------ web app

  function doGet(p) {
    if (p.action === 'approve' || p.action === 'reject') return moderateLink_(p);
    return json_({ ok: true, updated: new Date().toISOString(), listings: cached_('shopdo_feed', feedAll_) });
  }

  function doPost(body) {
    try {
      if (body.action !== 'submit') return json_({ ok: false, error: 'unknown action' });
      var L = body.listing || {};
      if (L.hp_url && (+L.elapsedMs || 0) < 8000) return json_({ ok: true });
      if (!L.name || !L.town || !L.submitterEmail) return json_({ ok: false, error: 'Please fill in the business name, town and your email.' });
      var cache = CacheService.getScriptCache(), ck = 'shopdo_' + String(L.submitterEmail).toLowerCase(), n = +(cache.get(ck) || 0);
      if (n >= 5) return json_({ ok: false, error: 'Too many submissions — please try again later.' });
      cache.put(ck, String(n + 1), 3600);
      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try {
        var photo = '';
        if (L.permission !== false) {
          var shots = [].concat(L.images || []), saved = [];
          for (var i = 0; i < shots.length && saved.length < CFG.MAX_PHOTOS; i++) {
            if (!/^data:image\//.test(String(shots[i]))) continue;
            var u = saveImage_(shots[i], L.name, saved.length + 1);
            if (u) saved.push(u);
          }
          photo = saved.join(', ');
        }
        var id = makeId_(L.name), row = buildRow_(L, photo, id);
        appendPending_(row);
        notifyAdmin_(row, id);
        return json_({ ok: true, id: id });
      } finally { lock.releaseLock(); }
    } catch (err) {
      return json_({ ok: false, error: String(err) });
    }
  }

  function buildRow_(L, photo, id) {
    var ticked = [].concat(L.features || []);
    var addr = clean_(L.address, 120), zip = clean_(L.zip, 10), town = clean_(L.town, 40), lat = '', lon = '';
    if (addr) {
      try {
        var g = Maps.newGeocoder().setRegion('us').geocode(addr + ', ' + town + ', WA ' + zip);
        if (g.status === 'OK' && g.results.length) { lat = +g.results[0].geometry.location.lat.toFixed(6); lon = +g.results[0].geometry.location.lng.toFixed(6); }
      } catch (e) {}
    }
    var notes = [];
    if (!photo) notes.push('NO PHOTO SUBMITTED.');
    if (addr && !lat) notes.push('No map pin (address not found) — add lat/lon by hand.');
    if (L.notes) notes.push('Submitter notes: ' + clean_(L.notes, 500));
    if (L.isUpdate) notes.push('UPDATE to an existing listing.');
    var out = {
      status: 'pending', name: clean_(L.name, 120), type: TYPES.indexOf(L.type) !== -1 ? L.type : 'Shop',
      also: [].concat(L.also || []).filter(function (t) { return TYPES.indexOf(t) !== -1 && t !== L.type; }).join(', '),
      town: town, address: addr, zip: zip, phone: clean_(L.phone, 40), website: url_(L.website), hours: clean_(L.hours, 300),
      features: FEATURES.filter(function (f) { return ticked.indexOf(f) !== -1; }).join(', '),
      description: clean_(L.description, 1200).replace(/\s+/g, ' '), photo_url: photo, listing_url: '', lat: lat, lon: lon, source: 'form',
      known_for: clean_(L.knownFor, 140),
      contact_name: clean_(L.submitterName, 120) + (L.isOwner ? ' (owner)' : ''), contact_email: clean_(L.submitterEmail, 120),
      contact_phone: clean_(L.submitterPhone, 40), submitted: Utilities.formatDate(new Date(), CFG.TIMEZONE, 'yyyy-MM-dd'),
      notes: notes.join(' '), id: id
    };
    return out;
  }

  // ------------------------------------------------------------ sheet io

  /* Approving: a submission marked "This is an update" replaces the matching live listing (same business
     name, ignoring case and punctuation) instead of adding a second copy. Blank fields keep what is there,
     so an update can't wipe a photo or description. Anything else is added as a new row.
     known_for sits past the fixed COLS block, so it is copied across by header name. */
  function placeRow_(pend, r, vals) {
    var live = SpreadsheetApp.getActive().getSheetByName(CFG.LISTINGS);
    var ph = pend.getRange(1, 1, 1, pend.getLastColumn()).getValues()[0];
    var nc = ph.indexOf('notes'), note = nc > -1 ? String(pend.getRange(r, nc + 1).getValue()) : '';
    var um = note.match(/UPDATE to(?: an existing listing\.|:\s*([^.]*))/), target = 0;
    if (um) {
      var want = [vals[1], um[1] || ''].map(placeKey_).filter(String);
      var names = live.getLastRow() > 1 ? live.getRange(2, 2, live.getLastRow() - 1, 1).getValues() : [];
      for (var i = 0; i < names.length && !target; i++) {
        var k = placeKey_(names[i][0]);
        if (k && want.some(function (w) { return w === k || (Math.min(w.length, k.length) >= 8 && (w.indexOf(k) === 0 || k.indexOf(w) === 0)); })) target = i + 2;
      }
    }
    var replaced = !!target;
    if (target) {
      var cur = live.getRange(target, 1, 1, vals.length).getValues()[0];
      live.getRange(target, 1, 1, vals.length).setValues([cur.map(function (c, j) {
        return j === 0 ? 'live' : (vals[j] !== '' && vals[j] !== null ? vals[j] : c);
      })]);
    } else {
      live.appendRow(vals);
      target = live.getLastRow();
    }
    var lh = live.getRange(1, 1, 1, live.getLastColumn()).getValues()[0];
    ['known_for'].forEach(function (k) {
      var pc = ph.indexOf(k), lc = lh.indexOf(k);
      if (pc < 0 || lc < 0) return;
      var v = pend.getRange(r, pc + 1).getValue();
      if (v !== '') live.getRange(target, lc + 1).setValue(v);
    });
    return replaced;
  }

  function placeKey_(s) {
    return String(s || '').toLowerCase().replace(/&amp;/g, '&').replace(/[’'`]/g, '')
      .replace(/\b(the|and)\b/g, '').replace(/[^a-z0-9]+/g, '');
  }

  function appendPending_(obj) {
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.PENDING);
    var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    sh.appendRow(h.map(function (k) { return obj[k] === undefined ? '' : obj[k]; }));
  }

  function feed_() {
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.LISTINGS);
    if (!sh || sh.getLastRow() < 2) return [];
    var vals = sh.getRange(1, 1, sh.getLastRow(), Math.max(COLS.length, sh.getLastColumn())).getValues(), h = vals.shift();
    return vals.map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; })
      .filter(function (o) { return o.name && String(o.status).toLowerCase() === 'live'; });
  }

  /* Shop & Do rows, plus Dining rows ticked "Market / Shop on site" (one row, shown in both places). */
  function feedAll_() {
    var rows = feed_();
    try {
      Dining.feed().filter(function (d) { return /market \/ shop on site/i.test(d.features || ''); }).forEach(function (d) {
        rows.push({ status: 'live', name: d.name, type: 'Shop', also: d.type, town: d.town, address: d.address, zip: d.zip,
          phone: d.phone, website: d.website, hours: d.hours, features: d.features, description: d.description,
          photo_url: d.photo_url, listing_url: d.listing_url, lat: d.lat, lon: d.lon, source: 'dining', from: 'dining', known_for: d.known_for });
      });
    } catch (e) {}
    return rows;
  }

  function cached_(key, fn) {
    var c = CacheService.getScriptCache(), hit = c.get(key);
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
    var v = fn();
    try { c.put(key, JSON.stringify(v), CFG.CACHE_SECS); } catch (e) {}
    return v;
  }
  function clearCache() { CacheService.getScriptCache().removeAll(['shopdo_feed']); try { SpreadsheetApp.getActive().toast('The Shop & Do feed will show the sheet as it is now.'); } catch (e) {} }

  // ------------------------------------------------------------ moderation

  function approveSelected() { moderate_('live'); }
  function rejectSelected()  { moderate_('rejected'); }

  function moderate_(status) {
    var ss = SpreadsheetApp.getActive(), sh = ss.getActiveSheet(), ui = SpreadsheetApp.getUi();
    if (sh.getName() !== CFG.PENDING) { ui.alert('Switch to the Shop & Do Pending tab, select the rows, then try again.'); return; }
    var rng = sh.getActiveRange();
    if (!rng) { ui.alert('Select at least one row first.'); return; }
    var first = Math.max(2, rng.getRow()), count = rng.getNumRows(), moved = 0, flagged = 0;
    for (var i = count - 1; i >= 0; i--) {
      var r = first + i;
      if (r > sh.getLastRow()) continue;
      if (status === 'rejected') { sh.getRange(r, 1).setValue('rejected'); flagged++; continue; }
      var vals = sh.getRange(r, 1, 1, COLS.length).getValues()[0];
      if (!vals[1]) continue;
      vals[0] = 'live';
      placeRow_(sh, r, vals);
      sh.getRange(r, 1).setValue('approved');
      moved++;
    }
    CacheService.getScriptCache().removeAll(['shopdo_feed']);
    ui.alert(status === 'live' ? moved + ' listing(s) moved to Shop & Do and set live.' : flagged + ' listing(s) marked rejected.');
  }

  function moderateLink_(p) {
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.PENDING);
    var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], idCol = h.indexOf('id') + 1;
    if (!idCol) return html_('That sheet has no id column — approve from the sheet menu instead.');
    var ids = sh.getRange(2, idCol, Math.max(1, sh.getLastRow() - 1), 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) !== String(p.id)) continue;
      var r = i + 2, name = sh.getRange(r, 2).getValue(), state = String(sh.getRange(r, 1).getValue());
      if (state === 'approved' || state === 'rejected') return html_(name + ' was already ' + state + '.');
      if (p.action === 'approve') {
        var vals = sh.getRange(r, 1, 1, COLS.length).getValues()[0];
        vals[0] = 'live';
        placeRow_(sh, r, vals);
        sh.getRange(r, 1).setValue('approved');
        CacheService.getScriptCache().removeAll(['shopdo_feed']);
        return html_('Approved: ' + name + '. It is now live in Shop & Do (the app picks it up within 3 hours).');
      }
      sh.getRange(r, 1).setValue('rejected');
      return html_('Rejected: ' + name + '. The row stays on Pending for the record.');
    }
    return html_('That submission was not found — it may already have been handled.');
  }

  function notifyAdmin_(row, id) {
    var base = ScriptApp.getService().getUrl();
    var ok = base + '?kind=shopdo&action=approve&id=' + encodeURIComponent(id);
    var no = base + '?kind=shopdo&action=reject&id=' + encodeURIComponent(id);
    var html =
      '<div style="font-family:system-ui,sans-serif;max-width:600px">' +
      '<h2 style="margin:0 0 4px">' + escHtml_(row.name) + '</h2>' +
      '<p style="color:#555;margin:0 0 12px">' + escHtml_([row.type, row.also, row.town].filter(String).join(' · ')) + '</p>' +
      photoTags_(row.photo_url) + '<p>' + escHtml_(row.description) + '</p>' +
      (row.known_for ? '<p><b>Known for:</b> ' + escHtml_(row.known_for) + '</p>' : '') +
      '<p style="color:#555">' + escHtml_([row.address, row.phone, row.hours].filter(String).join(' · ')) + '</p>' +
      (row.features ? '<p style="color:#555">' + escHtml_(row.features) + '</p>' : '') +
      (row.website ? '<p><a href="' + row.website + '">Website</a></p>' : '') +
      '<p style="color:#555">From ' + escHtml_(row.contact_name) + ' &middot; ' + escHtml_(row.contact_email) + (row.contact_phone ? ' &middot; ' + escHtml_(row.contact_phone) : '') + '</p>' +
      (row.notes ? '<p style="color:#a60;font-size:13px">' + escHtml_(row.notes) + '</p>' : '') +
      '<p style="margin-top:20px"><a href="' + ok + '" style="background:#1a7f37;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Approve</a>' +
      '&nbsp;&nbsp;<a href="' + no + '" style="background:#8b1a1a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Reject</a></p></div>';
    MailApp.sendEmail({ to: CFG.NOTIFY_TO, subject: 'New Shop & Do submission: ' + row.name, htmlBody: html });
  }

  // ------------------------------------------------------------ one-time import

  function importFromSite() {
    setup();
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.LISTINGS);
    if (sh.getLastRow() > 1) throw new Error('The Shop & Do tab already has rows; the import only runs on an empty tab.');
    var dining = Dining.feed().map(function (d) { return key_(d.name); });
    var rows = [], keys = [], skipped = [], counts = {};
    SOURCES.forEach(function (src) {
      var posts = [], off = '', guard = 0;
      do {
        var j = JSON.parse(UrlFetchApp.fetch(CFG.SITE + '/' + src[0] + '?format=json' + (off ? '&offset=' + off : '')).getContentText());
        posts = posts.concat(j.items || []);
        off = j.pagination && j.pagination.nextPage ? j.pagination.nextPageOffset : '';
      } while (off && ++guard < 20);
      counts[src[0]] = posts.length;
      posts.forEach(function (p) {
        var name = text_(p.title), k = key_(name);
        if (dining.some(function (d) { return near_(d, k); })) { skipped.push(name); return; }   // lives in Dining
        var at = -1;
        keys.forEach(function (x, i) { if (at === -1 && near_(x, k)) at = i; });
        if (at !== -1) {                                       // same place in a second collection
          var also = String(rows[at][3] || '').split(', ').filter(String);
          if (rows[at][2] !== src[1] && also.indexOf(src[1]) === -1) also.push(src[1]);
          rows[at][3] = also.join(', ');
          rows[at][16] += ', ' + src[0];
          return;
        }
        keys.push(k);
        rows.push(rowFrom_(p, src));
      });
    });
    rows.sort(function (a, b) { return a[2].localeCompare(b[2]) || a[1].localeCompare(b[1]); });
    if (rows.length) sh.getRange(2, 1, rows.length, COLS.length).setValues(rows);
    CacheService.getScriptCache().removeAll(['shopdo_feed']);
    Logger.log('Imported ' + rows.length + ' places from ' + JSON.stringify(counts) + '. Left to Dining (already there): ' + skipped.join(', '));
  }

  function rowFrom_(p, src) {
    var cats = [].concat(p.categories || []), tags = [].concat(p.tags || []), loc = p.location || {};
    var all = cats.concat(tags).join(' | ').toLowerCase();
    var town = cats.concat(tags).filter(function (c) { return TOWNS.indexOf(c) !== -1; })[0] ||
               (loc.addressLine2 ? String(loc.addressLine2).split(',')[0].trim() : '');
    var type = src[1];
    if (type === 'Shop' && /gallery|art/.test(all)) type = 'Art Gallery';
    if (type === 'Shop' && /farm|market|produce/.test(all)) type = 'Farm Stand & Market';
    var feats = FEATURES.filter(function (f) { return all.indexOf(f.toLowerCase().split(' /')[0]) !== -1; }).join(', ');
    var photos = [];
    if (p.assetUrl) photos.push(p.assetUrl + '?format=1500w');
    String(p.body || '').replace(/data-src="(https:\/\/images\.squarespace-cdn\.com[^"]+)"/g, function (m, u) {
      if (photos.length < 6 && photos.join(' ').indexOf(u.split('?')[0]) === -1) photos.push(u.split('?')[0] + '?format=1500w');
    });
    var lat = loc.markerLat && Math.abs(loc.markerLat - 40.7) > 0.01 ? loc.markerLat : '';
    var lon = loc.markerLng && Math.abs(loc.markerLng + 74) > 0.01 ? loc.markerLng : '';
    return ['live', text_(p.title), type, '', town, loc.addressLine1 || '', '', '', p.sourceUrl || '',
            '', feats, text_(p.excerpt), photos.join(', '), p.fullUrl ? CFG.SITE + p.fullUrl : '', lat, lon, src[0]];
  }

  function key_(s) {
    var t = text_(s).toLowerCase(), town = (t.match(/\(([^)]*)\)/) || [])[1] || '';
    t = t.replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/\b(the|co|company|and|la|llc|inc|on hood canal|tasting room)\b/g, ' ');
    return t.replace(/[^a-z0-9\u00e0-\u00ff]+/g, '') + (town ? '@' + town.replace(/[^a-z]+/g, '') : '');
  }
  function near_(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if ((a.split('@')[1] || '') !== (b.split('@')[1] || '')) return false;
    a = a.split('@')[0]; b = b.split('@')[0];
    return Math.min(a.length, b.length) >= 8 && (a.indexOf(b) === 0 || b.indexOf(a) === 0);
  }

  // ------------------------------------------------------------ helpers

  function photoTags_(v) {
    return String(v || '').split(',').map(function (u) { return u.trim(); }).filter(function (u) { return /^https?:\/\//.test(u); })
      .map(function (u) { return '<img src="' + u + '" style="max-width:100%;border-radius:8px;margin:0 0 8px">'; }).join('');
  }
  function saveImage_(dataUrl, title, n) {
    var m = String(dataUrl).match(/^data:(image\/[\w+]+);base64,(.+)$/);
    if (!m) return '';
    var name = String(title).replace(/[^\w]+/g, '-').slice(0, 50) + (n > 1 ? '-' + n : '') + '.jpg';
    var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name);
    var folderId = PropertiesService.getScriptProperties().getProperty('IMAGE_FOLDER_ID');
    var f = Drive.Files.create({ name: name, parents: folderId ? [folderId] : [] }, blob, { fields: 'id' });
    Drive.Permissions.create({ role: 'reader', type: 'anyone' }, f.id);
    return 'https://lh3.googleusercontent.com/d/' + f.id + '=w1600';
  }
  function makeId_(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + Utilities.formatDate(new Date(), CFG.TIMEZONE, 'yyyyMMddHHmmss');
  }
  function url_(u) { u = String(u || '').trim(); return !u ? '' : /^https?:\/\//i.test(u) ? u : 'https://' + u; }
  function text_(h) {
    return String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
      .replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
  }
  function clean_(s, max) { return String(s === 0 ? 0 : (s || '')).replace(/<[^>]*>/g, '').trim().slice(0, max || 1000); }
  function escHtml_(s) { return String(s === 0 ? 0 : (s || '')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
  function html_(msg) { return HtmlService.createHtmlOutput('<div style="font-family:system-ui,sans-serif;padding:24px;font-size:18px">' + escHtml_(msg) + '</div>'); }

  return { doGet: doGet, doPost: doPost, setup: setup, importFromSite: importFromSite,
           approveSelected: approveSelected, rejectSelected: rejectSelected, clearCache: clearCache, feed: feed_ };
})();

function shopdoApproveSelected() { ShopDo.approveSelected(); }
function shopdoRejectSelected()  { ShopDo.rejectSelected(); }
function shopdoImportFromSite()  { ShopDo.importFromSite(); }
function shopdoClearCache()      { ShopDo.clearCache(); }
