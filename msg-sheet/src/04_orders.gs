/*
 * Manual orders = Shopify draft orders (from the Shopify Flow sheet: number, time, products, total) joined by order
 * number to the moderators' sheet (Ref: platform, source, moderator, ad ID, ad code, delivery status).
 * A Ref in the moderators' sheet that the Flow sheet doesn't have yet is kept from the moderators' sheet alone.
 */
const FLOW_COLS = { num: ['Order Number', 'Name'], created: ['Created At'], products: ['Products', 'Product Name'],
  total: ['Total Price', 'Order Total Cost', 'Total'], source: ['Source Name'] };
const MOD_COLS = { date: ['Date'], ref: ['Ref'], total: ['Total'], platform: ['Platform'], source: ['Source of Order'],
  mod: ['Moderation'], status: ['delivery staut', 'delivery status', 'Status'], ids: ['Ad. ID', 'Ad ID'], code: ['كود الإعلان', 'Ad Code'] };

function sheetIdFromUrl_(url) { const m = String(url || '').match(/\/d\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : String(url || '').trim(); }
function openTab_(url, tab) {
  const ss = SpreadsheetApp.openById(sheetIdFromUrl_(url));
  return ss.getSheetByName(tab) || ss.getSheets()[0];
}
function colsOf_(head, spec) {
  const h = head.map(x => String(x).trim().toLowerCase().replace(/\s+/g, ' '));
  const out = {};
  Object.keys(spec).forEach(k => {
    out[k] = -1;
    spec[k].some(alt => { const i = h.indexOf(alt.toLowerCase()); if (i >= 0) { out[k] = i; return true; } return false; });
  });
  return out;
}
/* The last `max` rows of a tab as displayed text (IDs stay whole), with its header row. */
function tailRows_(sh, max) {
  const last = sh.getLastRow(), W = Math.max(sh.getLastColumn(), 1);
  const head = sh.getRange(1, 1, 1, W).getDisplayValues()[0];
  if (last < 2) return { head: head, rows: [] };
  const from = Math.max(2, last - max + 1);
  return { head: head, rows: sh.getRange(from, 1, last - from + 1, W).getDisplayValues() };
}
function refOf_(v) { const m = String(v || '').match(/\d{3,}/); return m ? m[0] : ''; }

/* Draft orders of the Flow sheet since `since`: [{ref, created (Date), key, products, total}]. */
function readFlow_(since) {
  const t = tailRows_(openTab_(cfgStr_('flow.sheet_url'), cfgStr_('flow.tab')), 9000), c = colsOf_(t.head, FLOW_COLS);
  if (c.num < 0 || c.created < 0) throw new Error('شيت Shopify Flow: مش لاقي عمود Order Number أو Created At.');
  const out = [];
  t.rows.forEach(r => {
    if (c.source >= 0 && !/draft/i.test(r[c.source])) return;
    const iso = String(r[c.created]).trim(), d = new Date(iso), key = anyToKey_(iso);
    if (!key || key < since || isNaN(d.getTime())) return;
    out.push({ ref: refOf_(r[c.num]), created: d, key: key,
      products: c.products >= 0 ? String(r[c.products]).trim() : '', total: c.total >= 0 ? num_(r[c.total]) : 0 });
  });
  return out.filter(o => o.ref);
}

/* The moderators' sheet: ref → row. */
function readMod_() {
  const t = tailRows_(openTab_(cfgStr_('mod.sheet_url'), cfgStr_('mod.tab')), 4000), c = colsOf_(t.head, MOD_COLS);
  if (c.ref < 0) throw new Error('شيت المودريتورز: مش لاقي عمود Ref.');
  const get = (r, k) => (c[k] >= 0 ? String(r[c[k]] || '').trim() : '');
  const out = {};
  t.rows.forEach(r => {
    const ref = refOf_(get(r, 'ref'));
    if (!ref) return;
    out[ref] = { ref: ref, key: anyToKey_(get(r, 'date')), total: num_(get(r, 'total')), platform: get(r, 'platform'),
      source: get(r, 'source'), moderator: get(r, 'mod').split('-')[0].trim(), status: get(r, 'status'),
      ids: get(r, 'ids'), code: get(r, 'code') };
  });
  return out;
}

/* Flow draft orders + moderators' rows → one list, newest first. */
function joinOrders_(flow, mod, since) {
  const seen = {}, out = [];
  flow.forEach(f => {
    const m = mod[f.ref];
    seen[f.ref] = true;
    out.push(orderFrom_(f, m));
  });
  Object.keys(mod).forEach(ref => {
    const m = mod[ref];
    if (seen[ref] || !m.key || m.key < since) return;
    out.push(orderFrom_(null, m));
  });
  return out.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : (b.time || 0) - (a.time || 0) || num_(b.ref) - num_(a.ref)));
}
function orderFrom_(f, m) {
  return {
    ref: (f || m).ref, key: f ? f.key : m.key, time: f ? f.created.getTime() : 0,
    when: f ? fmt_(f.created, 'dd-MMM HH:mm') : shortDate_(m.key),
    products: f ? f.products : '', total: f && f.total ? f.total : (m ? m.total : 0), inMod: !!m,
    platform: m ? m.platform : '', modSource: m ? m.source : '', moderator: m ? m.moderator : '', status: m ? m.status : '',
    ids: m ? m.ids : '', code: m ? m.code : '', cancelled: !!(m && /cancel|الغاء|إلغاء|ملغ/i.test(m.status))
  };
}
