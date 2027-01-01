/**
 * EHC App Home Screen: the on/off page (app.explorehoodcanal.com/switches.html).
 * File "Home" in the EHC Lodging project (this project already has Google's approval).
 *
 * Two jobs: the app's home screen (tiles and top stories), and on/off switches for places.
 *
 * Tabs:  "App Home"          what the page last published, one row per tile or story
 *        "App Home History"  every publish: when, who, what changed, and a full copy
 *        "Listings", "Dining", "Shop & Do": a place switched off gets status "hidden" (back on = "live").
 *        Nothing else in those rows is touched, and rows with any other status are left alone.
 * Web app (same /exec URL as lodging), routed by kind=home:
 *   GET  ?kind=home  -> what visitors should see now (public; hidden items are left out)
 *   GET  ?kind=home&format=hidden -> the switched-off places in full, so the app's build keeps them ready to come back
 *   POST {kind:'home', action:'login'|'load'|'save'|'places'|'places_save'|'image'|'history'|'logout', ...}
 * The passcode is set from the sheet: EHC Lodging menu > App home screen: set passcode.
 * Only a salted hash is kept, in Script Properties. Changing it signs every device out.
 *
 * Code.gs needs:  doGet   if (p.kind === 'home') return Home.doGet(p);
 *                 doPost  if (body.kind === 'home') return Home.doPost(body);
 *                 onOpen  .addItem('App home screen: set passcode', 'homeSetPasscode')
 */
var Home = (function () {
  var TAB = 'App Home', LOG = 'App Home History', TZ = 'America/Los_Angeles';
  var COLS = ['list', 'show', 'name', 'opens', 'picture', 'start', 'stop_after', 'id'];
  var LOG_COLS = ['when', 'who', 'changes', 'version', 'copy'];
  var LISTS = ['see', 'play', 'top'], LABEL = { see: 'See & Do', play: 'Plan & Play', top: 'Top stories' };
  var CACHE = 'home_feed', CACHE_SECS = 600, DAYS = 60, MAX_ITEMS = 60, MAX_TRIES = 20, TRY_SECS = 900;

  var PLACES = { stay: 'Listings', dine: 'Dining', shop: 'Shop & Do' };
  var PLACE_LABEL = { stay: 'Stay', dine: 'Eat & Drink', shop: 'Shop & Do' };
  var STAY_COLS = ['status', 'name', 'town', 'type', 'sleeps', 'amenities', 'description', 'photo_url', 'listing_url', 'book1_label', 'book1_url', 'book2_label', 'book2_url'];

  // ------------------------------------------------------------ public feed

  function doGet(p) {
    if (p && p.format === 'hidden') return json_(hiddenRows_());
    var c = CacheService.getScriptCache(), hit = c.get(CACHE);
    if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
    var s = read_(), rev = rev_(), out = { ok: true, kind: 'home', rev: rev, see: [], play: [], top: [], off: [], hrev: +(props_().getProperty('HOME_HREV') || 0), hide: hideList_() };
    if (rev) {
      var day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
      LISTS.forEach(function (k) {
        s[k].forEach(function (x) {
          var show = x.on && !(x.from && x.from > day) && !(x.to && x.to < day);
          if (k === 'top') {
            if (show) out.top.push({ u: x.u, to: x.to }); else out.off.push(x.u);
          } else if (show) out[k].push({ t: x.t, go: x.go, img: x.img, to: x.to });
        });
      });
    }
    var txt = JSON.stringify(out);
    try { c.put(CACHE, txt, CACHE_SECS); } catch (e) {}
    return ContentService.createTextOutput(txt).setMimeType(ContentService.MimeType.JSON);
  }

  // ------------------------------------------------------------ the page's requests

  function doPost(b) {
    try {
      if (b.action === 'login') return json_(login_(b));
      if (!session_(b.token)) return json_({ ok: false, code: 'signin', error: 'Please sign in again.' });
      if (b.action === 'load') return json_({ ok: true, rev: rev_(), last: last_(), state: read_() });
      if (b.action === 'save') return json_(save_(b));
      if (b.action === 'places') return json_({ ok: true, places: places_() });
      if (b.action === 'places_save') return json_(placesSave_(b));
      if (b.action === 'image') return json_(image_(b));
      if (b.action === 'history') return json_({ ok: true, items: history_() });
      if (b.action === 'logout') { dropSession_(b.token); return json_({ ok: true }); }
      return json_({ ok: false, error: 'Unknown request.' });
    } catch (err) {
      return json_({ ok: false, error: 'Something went wrong on the Google side: ' + err });
    }
  }

  // ------------------------------------------------------------ passcode and sign-in

  function props_() { return PropertiesService.getScriptProperties(); }
  function hash_(text, salt) {
    return Utilities.base64Encode(Utilities.computeHmacSha256Signature(String(text), String(salt)));
  }
  function login_(b) {
    var p = props_(), want = p.getProperty('HOME_PASS_HASH'), salt = p.getProperty('HOME_PASS_SALT');
    if (!want || !salt) return { ok: false, error: 'No passcode has been set yet. In the listings spreadsheet, use the EHC Lodging menu > App home screen: set passcode.' };
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var c = CacheService.getScriptCache(), n = +(c.get('home_tries') || 0);
      if (n >= MAX_TRIES) return { ok: false, error: 'Too many wrong tries. Wait 15 minutes, then try again.' };
      if (hash_(b.pass || '', salt) !== want) {
        c.put('home_tries', String(n + 1), TRY_SECS);
        return { ok: false, error: 'That passcode isn’t right.' };
      }
      var token = Utilities.getUuid() + Utilities.getUuid(), all = sessions_(), now = Date.now();
      Object.keys(all).forEach(function (k) { if (all[k] < now) delete all[k]; });
      var keys = Object.keys(all).sort(function (x, y) { return all[x] - all[y]; });
      while (keys.length >= 30) delete all[keys.shift()];
      all[hash_(token, salt)] = now + DAYS * 864e5;
      p.setProperty('HOME_SESSIONS', JSON.stringify(all));
      return { ok: true, token: token };
    } finally { lock.releaseLock(); }
  }
  function sessions_() { try { return JSON.parse(props_().getProperty('HOME_SESSIONS') || '{}'); } catch (e) { return {}; } }
  function session_(token) {
    var salt = props_().getProperty('HOME_PASS_SALT');
    if (!token || !salt) return false;
    return (sessions_()[hash_(token, salt)] || 0) > Date.now();
  }
  function dropSession_(token) {
    var all = sessions_();
    delete all[hash_(token, props_().getProperty('HOME_PASS_SALT'))];
    props_().setProperty('HOME_SESSIONS', JSON.stringify(all));
  }
  function setPasscode() {
    var ui = SpreadsheetApp.getUi();
    var r = ui.prompt('App home screen passcode', 'Type the passcode you and your partner will use (at least 8 characters). Everyone will need to sign in again.', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return;
    var v = r.getResponseText().trim();
    if (v.length < 8) { ui.alert('That was shorter than 8 characters, so nothing changed.'); return; }
    var salt = Utilities.getUuid();
    props_().setProperties({ HOME_PASS_SALT: salt, HOME_PASS_HASH: hash_(v, salt), HOME_SESSIONS: '{}' });
    CacheService.getScriptCache().remove('home_tries');
    ui.alert('Passcode saved.');
  }

  // ------------------------------------------------------------ reading and saving

  function rev_() { return +(props_().getProperty('HOME_REV') || 0); }
  function last_() { try { return JSON.parse(props_().getProperty('HOME_LAST') || 'null'); } catch (e) { return null; } }

  function read_() {
    var out = { see: [], play: [], top: [] }, sh = SpreadsheetApp.getActive().getSheetByName(TAB);
    if (!sh || sh.getLastRow() < 2) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).getValues().forEach(function (r) {
      var k = LISTS.filter(function (x) { return LABEL[x] === r[0]; })[0];
      if (!k) return;
      var x = { on: /^(yes|true|on)$/i.test(String(r[1])), from: day_(r[5]), to: day_(r[6]) };
      if (k === 'top') { x.u = String(r[3]); x.t = String(r[2]); } else { x.id = String(r[7]); x.t = String(r[2]); x.go = String(r[3]); x.img = String(r[4]); }
      out[k].push(x);
    });
    return out;
  }
  function day_(v) {
    if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
    return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : '';
  }
  function text_(v, max) { return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').trim().replace(/^[=+@]+/, '').slice(0, max); }

  function check_(s) {          // only known fields, only safe links
    var out = {};
    LISTS.forEach(function (k) {
      var L = s && s[k];
      if (!Array.isArray(L) || L.length > MAX_ITEMS) throw new Error('the ' + LABEL[k] + ' list is missing or too long');
      out[k] = L.map(function (x) {
        var y = { on: !!x.on, from: day_(x.from || ''), to: day_(x.to || ''), t: text_(x.t, 140) };
        if (k === 'top') {
          y.u = text_(x.u, 300);
          if (!/^\/[^\/\s]\S*$/.test(y.u)) throw new Error('a story has a bad address');
          return y;
        }
        y.id = text_(x.id, 60); y.go = text_(x.go, 600); y.img = text_(x.img, 600);
        if (!y.t) throw new Error('a tile has no name');
        if (!/^(https?:\/\/\S+|#\/\S*)$/i.test(y.go)) throw new Error('“' + y.t + '” needs a web address');
        if (y.img && !/^https:\/\/\S+$/i.test(y.img)) throw new Error('“' + y.t + '” has a bad picture');
        return y;
      });
    });
    return out;
  }

  function save_(b) {
    var s;
    try { s = check_(b.state); } catch (e) { return { ok: false, error: 'Not published: ' + e.message + '.' }; }
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var rev = rev_();
      if (+b.rev !== rev) return { ok: false, code: 'changed', rev: rev, last: last_(), state: read_(), error: 'Someone else published since you opened this page.' };
      var who = text_(b.who, 40) || 'Someone', now = new Date();
      var rows = [];
      LISTS.forEach(function (k) {
        s[k].forEach(function (x) { rows.push([LABEL[k], x.on ? 'yes' : 'no', x.t, k === 'top' ? x.u : x.go, x.img || '', x.from, x.to, x.id || '']); });
      });
      var ss = SpreadsheetApp.getActive();
      var log = tab_(ss, LOG, LOG_COLS);
      log.appendRow([Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm'), who, text_(b.what, 2000), rev + 1, JSON.stringify(s)]);
      var sh = tab_(ss, TAB, COLS), old = sh.getLastRow() - 1;
      if (rows.length) sh.getRange(2, 1, rows.length, COLS.length).setNumberFormat('@').setValues(rows);
      if (old > rows.length) sh.getRange(2 + rows.length, 1, old - rows.length, COLS.length).clearContent();
      var last = { who: who, at: now.getTime() };
      props_().setProperties({ HOME_REV: String(rev + 1), HOME_LAST: JSON.stringify(last) });
      SpreadsheetApp.flush();
      CacheService.getScriptCache().remove(CACHE);
      return { ok: true, rev: rev + 1, last: last, state: s };
    } finally { lock.releaseLock(); }
  }
  function tab_(ss, name, cols) {
    var sh = ss.getSheetByName(name);
    if (sh) return sh;
    sh = ss.insertSheet(name, ss.getSheets().length);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    return sh;
  }
  function history_() {
    var sh = SpreadsheetApp.getActive().getSheetByName(LOG);
    if (!sh || sh.getLastRow() < 2) return [];
    var n = Math.min(15, sh.getLastRow() - 1);
    return sh.getRange(sh.getLastRow() - n + 1, 1, n, LOG_COLS.length).getValues().reverse().map(function (r) {
      var s = null; try { s = JSON.parse(r[4]); } catch (e) {}
      return { when: r[0] instanceof Date ? Utilities.formatDate(r[0], TZ, 'yyyy-MM-dd HH:mm') : String(r[0]), who: String(r[1]), what: String(r[2]), rev: +r[3], state: s };
    }).filter(function (x) { return x.state; });
  }

  // ------------------------------------------------------------ places on/off

  function placeRows_(k) {            // every row of a listings tab as {row, o}
    var sh = SpreadsheetApp.getActive().getSheetByName(PLACES[k]);
    if (!sh || sh.getLastRow() < 2) return [];
    var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues(), h = v.shift();
    if (h[0] !== 'status') throw new Error('the ' + PLACES[k] + ' tab no longer starts with the status column');
    return v.map(function (r, i) { var o = {}; h.forEach(function (c, j) { if (c) o[c] = r[j]; }); return { row: i + 2, o: o }; })
      .filter(function (x) { return String(x.o.name || '').trim(); });
  }
  function status_(o) { return String(o.status || '').trim().toLowerCase(); }
  function page_(u) {                 // '/restaurants/blondies' for a page on the website, else ''
    u = String(u || '').trim();
    return /^https?:\/\/(www\.)?explorehoodcanal\.com\//i.test(u) ? u.replace(/^https?:\/\/[^\/]+/i, '').split(/[?#]/)[0].replace(/\/+$/, '') : '';
  }
  function places_() {
    var out = [];
    Object.keys(PLACES).forEach(function (k) {
      placeRows_(k).forEach(function (x) {
        var s = status_(x.o);
        if (s !== 'live' && s !== 'hidden') return;
        out.push({ k: k, row: x.row, n: String(x.o.name), town: String(x.o.town || ''), type: String(x.o.type || ''), img: String(x.o.photo_url || '').split(',')[0].trim(), on: s === 'live' });
      });
    });
    return out;
  }
  function hideList_() {
    var out = [], dinePages = {};
    placeRows_('dine').forEach(function (x) { var p = page_(x.o.listing_url); if (p) dinePages[p] = 1; });
    Object.keys(PLACES).forEach(function (k) {
      placeRows_(k).forEach(function (x) {
        if (status_(x.o) !== 'hidden') return;
        var p = page_(x.o.listing_url);
        if (k === 'shop' && dinePages[p]) p = '';     // a page shared with a restaurant belongs to the restaurant
        out.push({ k: k, n: String(x.o.name).trim(), p: p });
      });
    });
    return out;
  }
  function hiddenRows_() {
    var out = { ok: true, kind: 'home-hidden' };
    Object.keys(PLACES).forEach(function (k) {
      out[k] = placeRows_(k).filter(function (x) { return status_(x.o) === 'hidden'; }).map(function (x) {
        if (k !== 'stay') return x.o;
        var o = {}; STAY_COLS.forEach(function (c) { o[c] = x.o[c] === undefined ? '' : x.o[c]; }); return o;
      });
    });
    return out;
  }
  function placesSave_(b) {
    var want = b.changes;
    if (!Array.isArray(want) || !want.length || want.length > 400) return { ok: false, error: 'There was nothing to change.' };
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var ss = SpreadsheetApp.getActive(), rows = {}, todo = [], missing = [];
      want.forEach(function (c) {
        if (!PLACES.hasOwnProperty(c.k)) { missing.push(text_(c.n, 80)); return; }
        var L = rows[c.k] = rows[c.k] || placeRows_(c.k), name = String(c.n);
        var hit = L.filter(function (x) { return x.row === +c.row && String(x.o.name) === name; });
        if (!hit.length) hit = L.filter(function (x) { return String(x.o.name) === name; });    // the sheet was sorted or edited
        var s = hit.length === 1 ? status_(hit[0].o) : '';
        if (s !== 'live' && s !== 'hidden') { missing.push(text_(name, 80)); return; }
        var to = c.on ? 'live' : 'hidden';
        if (s !== to) todo.push({ k: c.k, row: hit[0].row, n: name, to: to });
      });
      if (missing.length) return { ok: false, places: places_(), error: 'Nothing was changed. These couldn’t be found in the spreadsheet anymore: ' + missing.join(', ') + '. Check the list and try again.' };
      todo.forEach(function (t) { ss.getSheetByName(PLACES[t.k]).getRange(t.row, 1).setValue(t.to); });
      if (todo.length) {
        var what = todo.map(function (t) { return 'Turned ' + (t.to === 'live' ? 'on' : 'off') + ' “' + t.n + '” (' + PLACE_LABEL[t.k] + ')'; }).join('; ');
        tab_(ss, LOG, LOG_COLS).appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), text_(b.who, 40) || 'Someone', text_(what, 4000), '', '']);
        props_().setProperty('HOME_HREV', String(+(props_().getProperty('HOME_HREV') || 0) + 1));
      }
      SpreadsheetApp.flush();
      CacheService.getScriptCache().removeAll([CACHE, 'dine_feed', 'dine_dir', 'shopdo_feed']);    // the website's finders catch up right away
      return { ok: true, places: places_() };
    } finally { lock.releaseLock(); }
  }

  function image_(b) {
    var m = String(b.data || '').match(/^data:(image\/jpeg);base64,([A-Za-z0-9+\/=]+)$/);
    if (!m || m[2].length > 3e6) return { ok: false, error: 'That picture couldn’t be used. Try a smaller one.' };
    var name = 'app-home-' + text_(b.name, 50).replace(/[^\w]+/g, '-') + '.jpg';
    var folder = props_().getProperty('IMAGE_FOLDER_ID');
    var f = Drive.Files.create({ name: name, parents: folder ? [folder] : [] }, Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name), { fields: 'id' });
    Drive.Permissions.create({ role: 'reader', type: 'anyone' }, f.id);
    return { ok: true, url: 'https://lh3.googleusercontent.com/d/' + f.id + '=w800' };
  }

  function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

  return { doGet: doGet, doPost: doPost, setPasscode: setPasscode };
})();

function homeSetPasscode() { Home.setPasscode(); }
