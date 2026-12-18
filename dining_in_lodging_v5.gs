/**
 * EHC Dining (Eat & Drink) — lives in the lodging spreadsheet because this
 * project already has Google's approval (a new project was blocked).
 *
 * Tabs:  "Dining" (live listings, source of truth)  and  "Dining Pending" (form submissions)
 * Web app (same /exec URL as lodging), routed by kind=dining:
 *   GET  ?kind=dining              -> {ok, updated, listings:[...]}  (the app's build reads this)
 *   GET  ?kind=dining&format=dir   -> array for the /dining directory map (EXTERNAL_DATA_URL)
 *   POST {kind:'dining', action:'submit', listing:{...}}  from /submit-dining-listing
 *   Approve / Reject links in the email carry kind=dining.
 * Sheet menu "EHC Lodging" has the Dining approve/reject items too.
 * diningImportFromSite: one-time fill of an EMPTY Dining tab from the /dining page + restaurant posts.
 *
 * Everything is wrapped in Dining so nothing here collides with the lodging code.
 */
var Dining = (function () {
  var CFG = {
    PENDING:   'Dining Pending',
    LISTINGS:  'Dining',
    NOTIFY_TO: 'jeff@nwevent.org',
    TIMEZONE:  'America/Los_Angeles',
    SITE:      'https://www.explorehoodcanal.com',
    MAX_PHOTOS: 4,
    CACHE_SECS: 600
  };

  /* Listings columns, in order. Pending carries these plus the submitter block. */
  var COLS = ['status','name','type','cuisine','town','address','zip','phone',
              'website','menu_url','hours','features','description','photo_url',
              'listing_url','lat','lon','dir_id'];

  var PENDING_EXTRA = ['contact_name','contact_email','contact_phone',
                       'submitted','notes','id'];

  var TYPES = ['Restaurant','Café & Coffee','Bakery','Bar & Pub','Brewery',
               'Winery','Distillery','Food Truck','Seafood Market'];

  var CUISINES = ['American','Breakfast','Seafood','Mexican','Asian','Thai','Italian',
                  'Pizza','BBQ','Irish','Coffee','Bakery','Bar / Nightlife','Other'];

  /* Filter tags, in display order. */
  var FEATURES = ['Waterfront View','Outdoor Seating','Family Friendly','Kids Menu',
                  'Vegetarian Options','Gluten-Free Options','Takeout','Delivery',
                  'Reservations','Live Music','Dog Friendly','Full Bar','Beer & Wine',
                  'Happy Hour','Wheelchair Accessible','Market / Shop on site','Serves Breakfast'];

  var TOWNS = ['Allyn','Belfair','Grapeview','Harstine Island','Hoodsport','Lilliwaup',
               'Potlatch','Shelton','Skokomish','Tahuya','Union','Matlock','Kamilche',
               'Lake Cushman','Brinnon','Quilcene','Hood Canal'];

  // ------------------------------------------------------------ setup

  function setupDining() {
    var ss = SpreadsheetApp.getActive();
    var l = ss.getSheetByName(CFG.LISTINGS) || ss.insertSheet(CFG.LISTINGS);
    if (l.getLastRow() === 0) {
      l.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold');
      l.setFrozenRows(1);
    }
    var p = ss.getSheetByName(CFG.PENDING) || ss.insertSheet(CFG.PENDING);
    var want = COLS.concat(PENDING_EXTRA);
    var have = p.getLastColumn() ? p.getRange(1, 1, 1, p.getLastColumn()).getValues()[0] : [];
    if (have.join('|') !== want.join('|')) {
      p.getRange(1, 1, 1, want.length).setValues([want]).setFontWeight('bold');
      p.setFrozenRows(1);
    }
  }

  // ------------------------------------------------------------ web app

  function doGet(p) {
    if (p.action === 'approve' || p.action === 'reject') return moderateLink_(p);
    if (p.format === 'dir') return json_(cached_('dine_dir', function () { return feed_().map(dirShape_); }));
    return json_({ ok: true, updated: new Date().toISOString(), listings: cached_('dine_feed', feed_) });
  }

  function doPost(body) {
    try {
      if (body.action !== 'submit') return json_({ ok: false, error: 'unknown action' });
      var L = body.listing || {};

      // Honeypot, only together with a rushed form (autofill can fill hidden fields).
      if (L.hp_url && (+L.elapsedMs || 0) < 8000) return json_({ ok: true });

      if (!L.name || !L.town || !L.submitterEmail) {
        return json_({ ok: false, error: 'Please fill in the business name, town and your email.' });
      }

      var cache = CacheService.getScriptCache();
      var ck = 'dine_' + String(L.submitterEmail).toLowerCase();
      var n = +(cache.get(ck) || 0);
      if (n >= 5) return json_({ ok: false, error: 'Too many submissions — please try again later.' });
      cache.put(ck, String(n + 1), 3600);

      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try {
        var photo = '';
        if (L.permission !== false) {
          var shots = [].concat(L.images || []);
          var saved = [];
          for (var i = 0; i < shots.length && saved.length < CFG.MAX_PHOTOS; i++) {
            if (!/^data:image\//.test(String(shots[i]))) continue;
            var u = saveImage_(shots[i], L.name, saved.length + 1);
            if (u) saved.push(u);
          }
          photo = saved.join(', ');
        }
        var id = makeId_(L.name);
        var row = buildRow_(L, photo, id);
        appendPending_(row);
        notifyAdmin_(row, id);
        return json_({ ok: true, id: id });
      } finally {
        lock.releaseLock();
      }
    } catch (err) {
      return json_({ ok: false, error: String(err) });
    }
  }

  // ------------------------------------------------------------ mapping

  function buildRow_(L, photo, id) {
    var ticked = [].concat(L.features || []);
    var feats = FEATURES.filter(function (f) { return ticked.indexOf(f) !== -1; }).join(', ');
    var type = TYPES.indexOf(L.type) !== -1 ? L.type : 'Restaurant';
    var cuisine = CUISINES.indexOf(L.cuisine) !== -1 ? L.cuisine : (clean_(L.cuisine, 40) || '');
    var town = clean_(L.town, 40);

    var addr = clean_(L.address, 120), zip = clean_(L.zip, 10), lat = '', lon = '';
    if (addr) {
      try {
        var g = Maps.newGeocoder().setRegion('us').geocode(addr + ', ' + town + ', WA ' + zip);
        if (g.status === 'OK' && g.results.length) {
          lat = +g.results[0].geometry.location.lat.toFixed(6);
          lon = +g.results[0].geometry.location.lng.toFixed(6);
        }
      } catch (e) {}
    }

    var notes = [];
    if (!photo) notes.push('NO PHOTO SUBMITTED.');
    if (!lat) notes.push('No map pin (address not found) — add lat/lon by hand.');
    if (L.notes) notes.push('Submitter notes: ' + clean_(L.notes, 500));
    if (L.images && [].concat(L.images).length && L.permission === false) notes.push('*** Photos were submitted WITHOUT permission to publish. Not saved. ***');
    if (L.isUpdate) notes.push('UPDATE to an existing listing.');

    var out = {};
    out['status']       = 'pending';
    out['name']         = clean_(L.name, 120);
    out['type']         = type;
    out['cuisine']      = cuisine;
    out['town']         = town;
    out['address']      = addr;
    out['zip']          = zip;
    out['phone']        = clean_(L.phone, 40);
    out['website']      = url_(L.website);
    out['menu_url']     = url_(L.menuUrl);
    out['hours']        = clean_(L.hours, 300);
    out['features']     = feats;
    out['description']  = clean_(L.description, 1200).replace(/\s+/g, ' ');
    out['photo_url']    = photo;
    out['listing_url']  = '';
    out['lat']          = lat;
    out['lon']          = lon;
    out['dir_id']       = '';
    out['known_for']    = clean_(L.knownFor, 140);
    out['contact_name'] = clean_(L.submitterName, 120) + (L.isOwner ? ' (owner)' : '');
    out['contact_email']= clean_(L.submitterEmail, 120);
    out['contact_phone']= clean_(L.submitterPhone, 40);
    out['submitted']    = Utilities.formatDate(new Date(), CFG.TIMEZONE, 'yyyy-MM-dd');
    out['notes']        = notes.join(' ');
    out['id']           = id;
    return out;
  }

  /* The shape the /dining directory page already uses for its built-in list. */
  /* Map tabs beyond cuisine: the "guides" column (extra column after dir_id; comma list such as
     Breakfast, Water View, Classics, International, Shellfish, Craft & Local) plus two features. */
  function tags_(o) {
    var t = String(o.guides || '').split(',').map(function (x) { return x.trim(); }).filter(String);
    if (/serves breakfast/i.test(o.features || '') || o.cuisine === 'Breakfast') t.push('Breakfast');
    if (/waterfront view/i.test(o.features || '')) t.push('Water View');
    return t.filter(function (x, i) { return t.indexOf(x) === i; });
  }

  function dirShape_(o, i) {
    return {
      id: o.dir_id || ('s' + (i + 1)),
      name: o.name, address: o.address, city: o.town, state: 'WA', zip: String(o.zip || ''),
      phone: o.phone, website: o.website, page: o.listing_url || '',
      lat: +o.lat || null, lon: +o.lon || null,
      cuisine: o.cuisine || o.type, type: o.type,
      desc: short_(o.description, 220),
      features: o.features, hours: o.hours, menu: o.menu_url,
      photo: String(o.photo_url || '').split(',')[0].trim(),
      breakfast: /serves breakfast/i.test(o.features || '') || o.cuisine === 'Breakfast',
      tags: tags_(o),
      known_for: String(o.known_for || '')
    };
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
    var vals = sh.getRange(1, 1, sh.getLastRow(), Math.max(COLS.length, sh.getLastColumn())).getValues();
    var h = vals.shift();
    return vals.map(function (r) {
      var o = {};
      h.forEach(function (k, i) { o[k] = r[i]; });
      return o;
    }).filter(function (o) {
      return o.name && String(o.status).toLowerCase() === 'live';
    });
  }

  function cached_(key, fn) {
    var c = CacheService.getScriptCache(), hit = c.get(key);
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
    var v = fn();
    try { c.put(key, JSON.stringify(v), CFG.CACHE_SECS); } catch (e) {}   // >100KB simply isn't cached
    return v;
  }

  function clearFeedCache() {
    CacheService.getScriptCache().removeAll(['dine_feed', 'dine_dir']);
    try { SpreadsheetApp.getActive().toast('The public feed will show the sheet as it is now.'); } catch (e) {}
  }


  // ------------------------------------------------------------ moderation

  function approveSelected() { moderate_('live'); }
  function rejectSelected()  { moderate_('rejected'); }

  function moderate_(status) {
    var ss = SpreadsheetApp.getActive();
    var sh = ss.getActiveSheet();
    var ui = SpreadsheetApp.getUi();
    if (sh.getName() !== CFG.PENDING) { ui.alert('Switch to the Dining Pending tab, select the rows, then try again.'); return; }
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
    clearFeedCache();
    ui.alert(status === 'live' ? moved + ' listing(s) moved to Listings and set live.' : flagged + ' listing(s) marked rejected.');
  }

  function moderateLink_(p) {
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.PENDING);
    var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var idCol = h.indexOf('id') + 1;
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
        CacheService.getScriptCache().removeAll(['dine_feed', 'dine_dir']);
        return html_('Approved: ' + name + '. It is now live on the dining map (the app picks it up within 3 hours).');
      }
      sh.getRange(r, 1).setValue('rejected');
      return html_('Rejected: ' + name + '. The row stays on Pending for the record.');
    }
    return html_('That submission was not found — it may already have been handled.');
  }

  function notifyAdmin_(row, id) {
    var base = ScriptApp.getService().getUrl();
    var ok = base + '?kind=dining&action=approve&id=' + encodeURIComponent(id);
    var no = base + '?kind=dining&action=reject&id=' + encodeURIComponent(id);
    var line = [row['type'], row['cuisine'], row['town']].filter(String).map(escHtml_).join(' &middot; ');
    var html =
      '<div style="font-family:system-ui,sans-serif;max-width:600px">' +
      '<h2 style="margin:0 0 4px">' + escHtml_(row['name']) + '</h2>' +
      '<p style="color:#555;margin:0 0 12px">' + line + '</p>' +
      photoTags_(row['photo_url']) +
      '<p>' + escHtml_(row['description']) + '</p>' +
      (row['known_for'] ? '<p><b>Known for:</b> ' + escHtml_(row['known_for']) + '</p>' : '') +
      '<p style="color:#555">' + escHtml_([row['address'], row['phone'], row['hours']].filter(String).join(' · ')) + '</p>' +
      (row['features'] ? '<p style="color:#555">' + escHtml_(row['features']) + '</p>' : '') +
      (row['website'] ? '<p><a href="' + row['website'] + '">Website</a>' + (row['menu_url'] ? ' &middot; <a href="' + row['menu_url'] + '">Menu</a>' : '') + '</p>' : '') +
      '<p style="color:#555">From ' + escHtml_(row['contact_name']) + ' &middot; ' + escHtml_(row['contact_email']) +
        (row['contact_phone'] ? ' &middot; ' + escHtml_(row['contact_phone']) : '') + '</p>' +
      (row['notes'] ? '<p style="color:#a60;font-size:13px">' + escHtml_(row['notes']) + '</p>' : '') +
      '<p style="margin-top:20px">' +
        '<a href="' + ok + '" style="background:#1a7f37;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Approve</a>' +
        '&nbsp;&nbsp;<a href="' + no + '" style="background:#8b1a1a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Reject</a>' +
      '</p></div>';
    MailApp.sendEmail({ to: CFG.NOTIFY_TO, subject: 'New Eat & Drink submission: ' + row['name'], htmlBody: html });
  }

  // ------------------------------------------------------------ one-time import

  /* Fills an EMPTY Listings tab from what the site shows today:
     1. the restaurant list built into the /dining directory page (address, phone, pin, cuisine)
     2. the Squarespace "restaurants" blog posts (page link, photos, categories)
     matched by page link, then by name. Refuses to run if Listings already has rows. */
  function importFromSite() {
    setupDining();
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.LISTINGS);
    if (sh.getLastRow() > 1) throw new Error('The Dining tab already has rows; the import only runs on an empty tab.');

    var html = UrlFetchApp.fetch(CFG.SITE + '/dining', { muteHttpExceptions: true }).getContentText();
    var dir = extractArray_(html, 'var LISTINGS');
    var posts = [], off = '', guard = 0;
    do {
      var j = JSON.parse(UrlFetchApp.fetch(CFG.SITE + '/restaurants?format=json' + (off ? '&offset=' + off : '')).getContentText());
      posts = posts.concat(j.items || []);
      off = j.pagination && j.pagination.nextPage ? j.pagination.nextPageOffset : '';
    } while (off && ++guard < 20);

    /* Names differ between the map list and the posts ("Burger Claim &amp; More", "The Hook & Fork" vs
       "Hook & Fork", "High Steel Beer Co." vs "High Steel Beer Co. & Family Arcade"), so compare loosely:
       decoded, lowercased, without "the", "co", "restaurant" and punctuation, keeping a (Town) suffix. */
    var key = function (s) {
      var t = text_(s).toLowerCase(), town = (t.match(/\(([^)]*)\)/) || [])[1] || '';
      t = t.replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/\b(the|co|company|restaurant|cafe|café|and|la)\b/g, ' ');
      return t.replace(/[^a-z0-9\u00e0-\u00ff]+/g, '') + (town ? '@' + town.replace(/[^a-z]+/g, '') : '');
    };
    var near = function (a, b) {                     // same key, or one starts with the other (6+ letters)
      if (!a || !b) return false;
      if (a === b) return true;
      var ta = a.split('@')[1] || '', tb = b.split('@')[1] || '';
      if (ta !== tb) return false;
      a = a.split('@')[0]; b = b.split('@')[0];
      if (Math.min(a.length, b.length) >= 6 && (a.indexOf(b) === 0 || b.indexOf(a) === 0)) return true;
      var n = 0; while (n < a.length && a[n] === b[n]) n++;
      return n >= 12;                                // "County Line Fire Pizza" ~ "County Line Fire Pizzeria & Tapas"
    };
    var path = function (u) { return String(u || '').replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, ''); };
    var byPath = {}, used = {}, pkeys = posts.map(function (p) { return key(p.title); });
    posts.forEach(function (p, i) { byPath[path(p.fullUrl)] = i; });

    var rows = [], seen = [];
    dir.forEach(function (d) {
      var page = d.page || (/explorehoodcanal\.com\/restaurants\//.test(d.website || '') ? d.website : '');
      var website = page === d.website ? '' : d.website;
      var pi = page ? byPath[path(page)] : undefined, dk = key(d.name);
      if (pi === undefined || used[pi]) {
        pi = undefined;
        for (var i = 0; i < posts.length; i++) if (!used[i] && pkeys[i] === dk) { pi = i; break; }
        if (pi === undefined) for (i = 0; i < posts.length; i++) if (!used[i] && near(pkeys[i], dk)) { pi = i; break; }
      }
      var p = pi === undefined ? null : posts[pi];
      if (p) used[pi] = 1;
      seen.push(dk);
      rows.push(rowFrom_(d, p, website));
    });
    var dupes = 0;
    posts.forEach(function (p, i) {
      if (used[i]) return;
      // a second post for a place already listed (same name) is a duplicate post, not a new place
      if (seen.some(function (k) { return near(k, pkeys[i]); })) { dupes++; return; }
      seen.push(pkeys[i]);
      rows.push(rowFrom_(null, p, ''));
    });
    Logger.log('Skipped ' + dupes + ' duplicate post(s).');

    rows.sort(function (a, b) { return a[1].localeCompare(b[1]); });
    sh.getRange(2, 1, rows.length, COLS.length).setValues(rows);
    clearFeedCache();
    Logger.log('Imported ' + rows.length + ' listings: ' + dir.length + ' from the /dining directory, ' +
               posts.length + ' restaurant posts (' + Object.keys(used).length + ' matched to the directory, ' + dupes + ' duplicates skipped).');
  }

  /* Adds the site's Tastings posts (wineries, breweries, distilleries) to the Dining tab, skipping any
     already there. They get "Market / Shop on site" so they also show in Shop & Do (bottles to take home). */
  function importTastings() {
    var sh = SpreadsheetApp.getActive().getSheetByName(CFG.LISTINGS);
    var have = sh.getLastRow() > 1 ? sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues().map(function (r) { return looseKey_(r[0]); }) : [];
    var j = JSON.parse(UrlFetchApp.fetch(CFG.SITE + '/tastings-beer-wine?format=json').getContentText());
    var added = [];
    (j.items || []).forEach(function (p) {
      var k = looseKey_(text_(p.title));
      if (have.some(function (h) { return looseNear_(h, k); })) return;
      var row = rowFrom_(null, p, '');
      var all = [].concat(p.categories || [], p.tags || []).join(' ').toLowerCase();
      row[2] = /brew/.test(all) || /brew/i.test(p.title) ? 'Brewery' : /distill/.test(all) || /distill/i.test(p.title) ? 'Distillery' : 'Winery';
      row[3] = '';
      row[11] = row[11] ? row[11] + ', Market / Shop on site' : 'Market / Shop on site';
      added.push(row); have.push(k);
    });
    if (added.length) sh.getRange(sh.getLastRow() + 1, 1, added.length, COLS.length).setValues(added);
    clearFeedCache();
    Logger.log('Added ' + added.length + ' tasting rooms: ' + added.map(function (r) { return r[1]; }).join(', '));
  }

  function looseKey_(s) {
    var t = text_(s).toLowerCase(), town = (t.match(/\(([^)]*)\)/) || [])[1] || '';
    t = t.replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/\b(the|co|company|restaurant|cafe|café|and|la|on hood canal|tasting room|winery|brewing|brew)\b/g, ' ');
    return t.replace(/[^a-z0-9\u00e0-\u00ff]+/g, '') + (town ? '@' + town.replace(/[^a-z]+/g, '') : '');
  }
  function looseNear_(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if ((a.split('@')[1] || '') !== (b.split('@')[1] || '')) return false;
    a = a.split('@')[0]; b = b.split('@')[0];
    return Math.min(a.length, b.length) >= 6 && (a.indexOf(b) === 0 || b.indexOf(a) === 0);
  }

  function rowFrom_(d, p, website) {
    d = d || {};
    p = p || {};
    var cats = [].concat(p.categories || []), tags = [].concat(p.tags || []);
    var town = d.city || cats.filter(function (c) { return TOWNS.indexOf(c) !== -1; })[0] ||
               (p.location && p.location.addressLine2 ? String(p.location.addressLine2).split(',')[0].trim() : '');
    var all = cats.concat(tags).join(' | ').toLowerCase();
    var cs = cats.join(' | ').toLowerCase() + ' | ' + String(d.cuisine || '').toLowerCase();   // type and cuisine come from categories only
    var dc = String(d.cuisine || '');
    var type = dc ? (dc === 'Bar / Nightlife' ? 'Bar & Pub' : dc === 'Coffee' ? 'Café & Coffee' : dc === 'Bakery' ? 'Bakery' : /brew/.test(cs) ? 'Brewery' : 'Restaurant')
             : /brew/.test(cs) ? 'Brewery' : /winer/.test(cs) ? 'Winery' : /distill/.test(cs) ? 'Distillery'
             : /food truck/.test(cs) ? 'Food Truck' : /pubs|bars|tavern|nightlife/.test(cs) ? 'Bar & Pub'
             : /^coffee|\| coffee|espresso/.test(cs) ? 'Café & Coffee' : /bakery/.test(cs) && !/breakfast/.test(cs) ? 'Bakery' : 'Restaurant';
    var cuisine = d.cuisine || ['Mexican','Seafood','Asian','Thai','Italian','Pizza','BBQ','Irish','American']
                    .filter(function (c) { return cs.indexOf(c.toLowerCase()) !== -1; })[0] || (/breakfast/.test(cs) ? 'Breakfast' : '');
    var feats = FEATURES.filter(function (f) {
      var w = f.toLowerCase().replace(' options', '').replace(' view', '');
      return all.indexOf(w) !== -1 || (f === 'Waterfront View' && /waterfront|water view/.test(all));
    }).join(', ');
    var excerpt = text_(p.excerpt), dd = String(d.desc || '').trim();
    var desc = (!dd || /…$/.test(dd)) && excerpt.length > dd.length - 1 ? excerpt : dd;
    var photos = [];
    if (p.assetUrl) photos.push(p.assetUrl + '?format=1500w');
    String(p.body || '').replace(/data-src="(https:\/\/images\.squarespace-cdn\.com[^"]+)"/g, function (m, u) {
      if (photos.length < 6 && photos.join(' ').indexOf(u.split('?')[0]) === -1) photos.push(u.split('?')[0] + '?format=1500w');
    });
    var loc = p.location || {};
    return [
      'live',
      d.name || text_(p.title) || '',
      type,
      cuisine,
      town,
      d.address || loc.addressLine1 || '',
      d.zip || '',
      d.phone || '',
      website || d.website || '',
      '',
      '',
      feats,
      desc,
      photos.join(', '),
      p.fullUrl ? CFG.SITE + p.fullUrl : (d.page || ''),
      d.lat || (loc.markerLat && Math.abs(loc.markerLat - 40.7) > 0.01 ? loc.markerLat : '') || '',
      d.lon || (loc.markerLng && Math.abs(loc.markerLng + 74) > 0.01 ? loc.markerLng : '') || '',
      d.id || ''
    ];
  }

  function extractArray_(src, marker) {
    var mm = new RegExp(marker.replace(/ /g, '\\s+') + '\\s*=\\s*\\[').exec(src);   // "var LISTINGS = [" (not LISTINGS_PER_SECTION)
    if (!mm) throw new Error('Could not find the restaurant list on the /dining page.');
    var at = mm.index;
    var s = src.indexOf('[', at), depth = 0, inStr = false, q = '', k;
    for (k = s; k < src.length; k++) {
      var c = src[k];
      if (inStr) { if (c === '\\') { k++; continue; } if (c === q) inStr = false; continue; }
      if (c === '"' || c === "'") { inStr = true; q = c; continue; }
      if (c === '[') depth++;
      else if (c === ']' && --depth === 0) break;
    }
    return JSON.parse(src.slice(s, k + 1));
  }

  // ------------------------------------------------------------ helpers

  function photoTags_(v) {
    return String(v || '').split(',').map(function (u) { return u.trim(); })
      .filter(function (u) { return /^https?:\/\//.test(u); })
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
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) +
           '-' + Utilities.formatDate(new Date(), CFG.TIMEZONE, 'yyyyMMddHHmmss');
  }

  function short_(t, n) {
    t = String(t || '').trim();
    return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t;
  }

  function url_(u) {
    u = String(u || '').trim();
    if (!u) return '';
    return /^https?:\/\//i.test(u) ? u : 'https://' + u;
  }

  function text_(h) {
    return String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
      .replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
  }

  function clean_(s, max) {
    return String(s === 0 ? 0 : (s || '')).replace(/<[^>]*>/g, '').trim().slice(0, max || 1000);
  }

  function escHtml_(s) {
    return String(s === 0 ? 0 : (s || '')).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function json_(o) {
    return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  }

  function html_(msg) {
    return HtmlService.createHtmlOutput('<div style="font-family:system-ui,sans-serif;padding:24px;font-size:18px">' + escHtml_(msg) + '</div>');
  }

  return {
    doGet: doGet, doPost: doPost, setup: setupDining, importFromSite: importFromSite,
    approveSelected: approveSelected, rejectSelected: rejectSelected, clearCache: clearFeedCache,
    importTastings: importTastings, feed: feed_
  };
})();

function diningApproveSelected() { Dining.approveSelected(); }
function diningRejectSelected()  { Dining.rejectSelected(); }
function diningImportFromSite()  { Dining.importFromSite(); }
function diningClearCache()      { Dining.clearCache(); }
function diningImportTastings()  { Dining.importTastings(); }
