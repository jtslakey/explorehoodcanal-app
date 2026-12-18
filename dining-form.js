/* Explore Hood Canal — "Add your Eat & Drink spot" form.
   Lives in the app repo and is served from app.explorehoodcanal.com/forms/dining-form.js so it can be
   updated without editing Squarespace. On the site, the page /submit-dining-listing has one code block:
       <div id="ehc-dining-form"></div>
       <script src="https://app.explorehoodcanal.com/forms/dining-form.js" defer></script>
   Submissions go to the EHC Lodging Apps Script web app (kind:'dining') -> the "Dining Pending" tab,
   and Jeff gets an Approve / Reject email. */
(function () {
  'use strict';
  var ENDPOINT = 'https://script.google.com/macros/s/AKfycbyA2TjK7mq_aRPOp681Ng_arL9KtE4NuLVDhWV5S22kl51wNUN8LPdEmWL-jKH5Q4bp/exec';
  var MAX_PHOTOS = 4;
  var TYPES = ['Restaurant', 'Café & Coffee', 'Bakery', 'Bar & Pub', 'Brewery', 'Winery', 'Distillery', 'Food Truck', 'Seafood Market'];
  var CUISINES = ['American', 'Breakfast', 'Seafood', 'Mexican', 'Asian', 'Thai', 'Italian', 'Pizza', 'BBQ', 'Irish', 'Coffee', 'Bakery', 'Bar / Nightlife', 'Other'];
  var TOWNS = ['Allyn', 'Belfair', 'Grapeview', 'Harstine Island', 'Hoodsport', 'Kamilche', 'Lake Cushman', 'Lilliwaup', 'Matlock', 'Potlatch', 'Shelton', 'Skokomish', 'Tahuya', 'Union', 'Brinnon', 'Quilcene'];
  var FEATURES = ['Waterfront View', 'Outdoor Seating', 'Family Friendly', 'Kids Menu', 'Vegetarian Options', 'Gluten-Free Options',
    'Takeout', 'Delivery', 'Reservations', 'Live Music', 'Dog Friendly', 'Full Bar', 'Beer & Wine', 'Happy Hour',
    'Wheelchair Accessible', 'Market / Shop on site', 'Serves Breakfast'];

  /* Where the form goes: a <div id="ehc-dining-form"> if the page has one; otherwise it takes the place of the
     page's old Squarespace form block (so the script can simply be added in Page Settings > Advanced >
     Page Header Code Injection); otherwise right where this script tag sits. */
  var root = document.getElementById('ehc-dining-form');
  if (!root) {
    root = document.createElement('div'); root.id = 'ehc-dining-form';
    var old = document.querySelector('.sqs-block-form .sqs-block-content');
    if (old) { old.innerHTML = ''; old.appendChild(root); old.style.background = 'transparent'; }
    else (document.currentScript && document.currentScript.parentNode !== document.head ? document.currentScript : document.body.lastElementChild || document.body)
      .insertAdjacentElement(document.currentScript && document.currentScript.parentNode !== document.head ? 'beforebegin' : 'afterend', root);
  }
  var started = Date.now();

  var css = '' +
    '#ehc-dining-form{max-width:760px;margin:0 auto;background:#fff;padding:22px;border-radius:10px;text-align:left;font-size:16px;line-height:1.45;color:#1d2b2f}' +
    '#ehc-dining-form *{box-sizing:border-box}' +
    '#ehc-dining-form .df-intro{background:#eef5f6;border-left:4px solid #0e4d5c;padding:14px 16px;margin:0 0 24px;border-radius:4px}' +
    '#ehc-dining-form .df-intro b{color:#e5541b}' +
    '#ehc-dining-form h3{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#0e4d5c;margin:30px 0 10px;border-bottom:1px solid #d7e3e5;padding-bottom:6px}' +
    '#ehc-dining-form label.df-l{display:block;font-weight:700;margin:14px 0 4px;font-size:15px}' +
    '#ehc-dining-form .df-h{display:block;font-size:13px;color:#5d6b6e;margin:-2px 0 6px;font-weight:400}' +
    '#ehc-dining-form input[type=text],#ehc-dining-form input[type=email],#ehc-dining-form input[type=tel],#ehc-dining-form input[type=url],#ehc-dining-form select,#ehc-dining-form textarea' +
      '{width:100%;padding:11px 12px;border:1px solid #c9d6d8;border-radius:6px;font:inherit;background:#fff}' +
    '#ehc-dining-form textarea{min-height:110px;resize:vertical}' +
    '#ehc-dining-form .df-row{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}' +
    '#ehc-dining-form .df-checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px 14px;margin-top:6px}' +
    '#ehc-dining-form .df-checks label,#ehc-dining-form .df-one{display:flex;gap:8px;align-items:flex-start;font-size:15px;cursor:pointer}' +
    '#ehc-dining-form .df-checks input,#ehc-dining-form .df-one input{margin-top:4px;width:18px;height:18px;flex:none}' +
    '#ehc-dining-form .df-thumbs{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}' +
    '#ehc-dining-form .df-thumbs img{width:110px;height:82px;object-fit:cover;border-radius:6px}' +
    '#ehc-dining-form .df-hp{position:absolute;left:-9999px;height:1px;overflow:hidden}' +
    '#ehc-dining-form button{margin-top:26px;background:#e5541b;color:#fff;border:0;border-radius:8px;padding:15px 28px;font:inherit;font-weight:700;font-size:17px;cursor:pointer;width:100%}' +
    '#ehc-dining-form button[disabled]{opacity:.6;cursor:wait}' +
    '#ehc-dining-form .df-err{color:#a3241a;font-weight:700;margin-top:12px}' +
    '#ehc-dining-form .df-done{text-align:center;padding:30px 10px}' +
    '#ehc-dining-form .df-done h2{color:#0e4d5c}' +
    '@media (max-width:600px){#ehc-dining-form .df-row{grid-template-columns:1fr}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function opts(list, ph) { return '<option value="">' + ph + '</option>' + list.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join(''); }
  function field(name, label, type, help, req, ph) {
    return '<label class="df-l" for="df-' + name + '">' + label + (req ? ' *' : '') + '</label>' + (help ? '<span class="df-h">' + help + '</span>' : '') +
      '<input id="df-' + name + '" name="' + name + '" type="' + (type || 'text') + '"' + (req ? ' required' : '') + (ph ? ' placeholder="' + esc(ph) + '"' : '') + '>';
  }

  root.innerHTML =
    '<form novalidate>' +
    '<div class="df-intro"><b>Free listing.</b> Add your restaurant, café, bar, brewery, winery or food truck to ExploreHoodCanal.com and the Explore Hood Canal app. ' +
      'We review every submission, usually within a couple of days. Already listed and something changed? Use this form too and tick "This is an update".</div>' +
    '<h3>The place</h3>' +
    field('name', 'Business name', 'text', '', true, 'e.g. Tides Family Restaurant') +
    '<div class="df-row"><div><label class="df-l" for="df-type">What kind of place *</label><select id="df-type" name="type" required>' + opts(TYPES, 'Choose…') + '</select></div>' +
    '<div><label class="df-l" for="df-cuisine">Food style</label><select id="df-cuisine" name="cuisine">' + opts(CUISINES, 'Choose…') + '</select></div></div>' +
    '<label class="df-l" for="df-description">Tell visitors about it *</label><span class="df-h">A few sentences: the setting, what to order, your story.</span>' +
    '<textarea id="df-description" name="description" required maxlength="1200"></textarea>' +
    '<label class="df-l" for="df-knownFor">What are you known for?</label><span class="df-h">Your specialty or claim to fame, in one line. Visitors see it on the map and in the app.</span>' +
    '<input id="df-knownFor" name="knownFor" type="text" maxlength="140" placeholder="e.g. Marionberry pie, Sunday brunch, the best fish tacos on the canal">' +
    '<h3>Where and when</h3>' +
    field('address', 'Street address', 'text', 'Used to put you on the map.', true, '') +
    '<div class="df-row"><div><label class="df-l" for="df-town">Town *</label><select id="df-town" name="town" required>' + opts(TOWNS, 'Choose…') + '</select></div>' +
    '<div>' + field('zip', 'ZIP', 'text', '', false, '98584') + '</div></div>' +
    '<label class="df-l" for="df-hours">Hours</label><span class="df-h">e.g. Mon–Thu 11–9, Fri–Sat 11–10, closed Sun. Seasonal hours welcome.</span>' +
    '<textarea id="df-hours" name="hours" style="min-height:70px" maxlength="300"></textarea>' +
    '<div class="df-row"><div>' + field('phone', 'Phone', 'tel', '', false, '') + '</div><div>' + field('website', 'Website or Facebook page', 'url', '', false, 'https://') + '</div></div>' +
    field('menuUrl', 'Menu link', 'url', 'Optional.', false, 'https://') +
    '<h3>What you offer</h3><span class="df-h">Tick everything that applies. These become filters people search by.</span>' +
    '<div class="df-checks">' + FEATURES.map(function (f) { return '<label><input type="checkbox" name="features" value="' + esc(f) + '"> ' + esc(f) + '</label>'; }).join('') + '</div>' +
    '<h3>Photos</h3><span class="df-h">Up to ' + MAX_PHOTOS + '. The first one is the main picture. Food, the room, the view, the sign out front.</span>' +
    '<input id="df-photos" type="file" accept="image/*" multiple><div class="df-thumbs"></div>' +
    '<label class="df-one" style="margin-top:12px"><input type="checkbox" name="permission" checked> I took these photos or have the right to share them, and Explore Hood Canal may publish them.</label>' +
    '<h3>About you</h3><span class="df-h">Not published. Only so we can ask a question if we need to.</span>' +
    '<div class="df-row"><div>' + field('submitterName', 'Your name', 'text', '', true, '') + '</div><div>' + field('submitterEmail', 'Your email', 'email', '', true, '') + '</div></div>' +
    field('submitterPhone', 'Your phone', 'tel', '', false, '') +
    '<label class="df-one" style="margin-top:12px"><input type="checkbox" name="isOwner"> I own or manage this business.</label>' +
    '<label class="df-one" style="margin-top:8px"><input type="checkbox" name="isUpdate"> This is an update to a listing that\'s already on the site.</label>' +
    '<label class="df-l" for="df-notes">Anything else we should know?</label><textarea id="df-notes" name="notes" style="min-height:70px" maxlength="500"></textarea>' +
    '<div class="df-hp" aria-hidden="true"><label>Leave this empty <input type="text" name="hp_url" tabindex="-1" autocomplete="off"></label></div>' +
    '<button type="submit">Send my listing</button><div class="df-err" role="alert"></div>' +
    '</form>';

  var form = root.querySelector('form'), err = root.querySelector('.df-err'), btn = root.querySelector('button');
  var photos = [], thumbs = root.querySelector('.df-thumbs');

  /* Shrink each photo in the browser (longest side 1600px, JPEG) so uploads are quick on a phone. */
  function shrink(file) {
    return new Promise(function (ok) {
      var r = new FileReader();
      r.onload = function () {
        var im = new Image();
        im.onload = function () {
          var s = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas');
          c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/jpeg', 0.85));
        };
        im.onerror = function () { ok(null); };
        im.src = r.result;
      };
      r.onerror = function () { ok(null); };
      r.readAsDataURL(file);
    });
  }
  root.querySelector('#df-photos').addEventListener('change', function (e) {
    var files = [].slice.call(e.target.files || [], 0, MAX_PHOTOS);
    Promise.all(files.map(shrink)).then(function (list) {
      photos = list.filter(Boolean);
      thumbs.innerHTML = photos.map(function (p) { return '<img alt="" src="' + p + '">'; }).join('');
    });
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    err.textContent = '';
    var f = form.elements, need = ['name', 'type', 'description', 'address', 'town', 'submitterName', 'submitterEmail'];
    for (var i = 0; i < need.length; i++) {
      var el = f[need[i]];
      if (!String(el.value || '').trim()) { err.textContent = 'Please fill in: ' + (el.labels && el.labels[0] ? el.labels[0].textContent.replace(' *', '') : need[i]) + '.'; el.focus(); return; }
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.submitterEmail.value.trim())) { err.textContent = 'Please check your email address.'; f.submitterEmail.focus(); return; }
    var listing = {
      name: f.name.value.trim(), type: f.type.value, cuisine: f.cuisine.value, description: f.description.value.trim(), knownFor: f.knownFor.value.trim(),
      address: f.address.value.trim(), town: f.town.value, zip: f.zip.value.trim(), hours: f.hours.value.trim(),
      phone: f.phone.value.trim(), website: f.website.value.trim(), menuUrl: f.menuUrl.value.trim(),
      features: [].slice.call(form.querySelectorAll('input[name=features]:checked')).map(function (x) { return x.value; }),
      images: photos, permission: f.permission.checked,
      submitterName: f.submitterName.value.trim(), submitterEmail: f.submitterEmail.value.trim(), submitterPhone: f.submitterPhone.value.trim(),
      isOwner: f.isOwner.checked, isUpdate: f.isUpdate.checked, notes: f.notes.value.trim(),
      hp_url: f.hp_url.value, elapsedMs: Date.now() - started
    };
    btn.disabled = true; btn.textContent = 'Sending…';
    // text/plain keeps this a CORS "simple" request (Apps Script doesn't answer preflights).
    fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ kind: 'dining', action: 'submit', listing: listing }) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) throw new Error((res && res.error) || 'Something went wrong.');
        try { window.gtag && gtag('event', 'listing_submitted', { section: 'dining' }); } catch (x) {}
        root.innerHTML = '<div class="df-done"><h2>Thank you.</h2><p>We got <b>' + esc(listing.name) + '</b>. We review every listing, usually within a couple of days, ' +
          'and it will show up on ExploreHoodCanal.com and in the Explore Hood Canal app.</p><p>Questions? <a href="mailto:jeff@nwevent.org">jeff@nwevent.org</a></p></div>';
        root.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function (x) {
        btn.disabled = false; btn.textContent = 'Send my listing';
        err.textContent = (x && x.message) || 'Something went wrong. Please try again, or email jeff@nwevent.org.';
      });
  });
})();
