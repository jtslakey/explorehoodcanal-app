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
