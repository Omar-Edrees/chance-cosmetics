/*
 * Manual orders = Shopify draft orders (from the Shopify Flow sheet: number, time, products, total) joined by order
 * number to the moderators' sheet (Ref: platform, source, moderator, ad ID, ad code, delivery status).
 * A Ref in the moderators' sheet that the Flow sheet doesn't have yet is kept from the moderators' sheet alone.
 * The website's COD form makes draft orders too: those have an "Order Referrer" (the form writes where the visit came
 * from) and the moderators don't log them, so a draft with a referrer that isn't in the moderators' sheet is a website
 * order, not a manual one, and is left out.
 * Where each order stands (delivered, cancelled, returned) and a delivered order's amount after its edits come from
 * Shopify, through the ads sheet's hidden tab "Order Status" (the ads sheet is connected to the Shopify app).
 */
const FLOW_COLS = { num: ['Order Number', 'Name'], created: ['Created At'], products: ['Products', 'Product Name'],
  total: ['Total Price', 'Order Total Cost', 'Total'], source: ['Source Name'], id: ['Order ID'], referrer: ['Order Referrer'] };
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
    const ref = c.referrer >= 0 ? String(r[c.referrer]).trim() : '';
    out.push({ ref: refOf_(r[c.num]), created: d, key: key, id: c.id >= 0 ? String(r[c.id]).trim() : '',
      referrer: ref === '(blank)' ? '' : ref,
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

/* Flow draft orders + moderators' rows → one list, newest first. out.web = the COD form's drafts left out. */
function joinOrders_(flow, mod, since) {
  const seen = {}, out = [];
  out.web = 0;
  flow.forEach(f => {
    const m = mod[f.ref];
    seen[f.ref] = true;
    if (f.referrer && !m) { out.web++; return; }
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
    ref: (f || m).ref, id: f ? f.id : '', key: f ? f.key : m.key, time: f ? f.created.getTime() : 0,
    when: f ? fmt_(f.created, 'dd-MMM HH:mm') : shortDate_(m.key),
    products: f ? f.products : '', total: f && f.total ? f.total : (m ? m.total : 0), inMod: !!m,
    platform: m ? m.platform : '', modSource: m ? m.source : '', moderator: m ? m.moderator : '', status: m ? m.status : '',
    ids: m ? m.ids : '', code: m ? m.code : '', cancelled: !!(m && /cancel|الغاء|إلغاء|ملغ/i.test(m.status))
  };
}

/*
 * Shopify's word on each order, from the ads sheet's "Order Status" tab: Order ID → {code, revenue}.
 * code: C = cancelled before shipping, R = shipped and came back, D = delivered and paid, S = shipped, P = not shipped yet.
 * revenue: a delivered order's amount now, only when it differs from the order's total (an edit or a refund).
 * fresh = the tab changed in the last 12 hours (the ads sheet is still reading Shopify).
 */
const SHOP_CODES = { C: 'Cancelled', R: 'Returned', D: 'Delivered', S: 'Shipped', P: 'Not shipped' };
function readShopStatus_() {
  const ss = SpreadsheetApp.openById(sheetIdFromUrl_(cfgStr_('ads.sheet_url'))), sh = ss.getSheetByName(cfgStr_('ads.status_tab'));
  if (!sh) throw new Error('شيت الإعلانات: مش لاقي تاب ' + cfgStr_('ads.status_tab') + ' (الشيت لازم يكون مربوط بأبليكيشن شوبيفاي).');
  const map = {}, last = sh.getLastRow();
  let newest = '';
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 5).getValues().forEach(r => {
      const id = String(r[0]).trim(), code = String(r[3]).trim();
      if (!id || !SHOP_CODES[code]) return;
      map[id] = { code: code, revenue: r[4] === '' || r[4] === null ? null : num_(r[4]) };
      const up = r[2] instanceof Date ? r[2].toISOString() : String(r[2]);
      if (up > newest) newest = up;
    });
  }
  const t = newest ? new Date(newest).getTime() : NaN;
  return { map: map, n: Object.keys(map).length, fresh: isFinite(t) && Date.now() - t < 12 * 3600000 };
}
/*
 * Each order gets: shop (the code, or '' when Shopify's word isn't there), status (Shopify's, else the moderators'),
 * cancelled, delivered, returned, revDelivered (what a delivered order brought), gone (deleted from Shopify).
 * An order Shopify doesn't have, made more than 2 days ago while the ads sheet is reading Shopify, was deleted there.
 */
function applyShopStatus_(orders, st) {
  const old = shiftKey_(todayKey_(), -2);
  let found = 0;
  orders.forEach(o => {
    const s = st && o.id ? st.map[o.id] : null;
    o.shop = s ? s.code : '';
    o.gone = !s && !!st && st.fresh && st.n > 0 && !!o.id && o.key < old;
    if (s) {
      found++;
      o.status = SHOP_CODES[s.code];
      o.cancelled = s.code === 'C';
    } else if (o.gone) {
      o.status = 'Deleted in Shopify';
      o.cancelled = true;
    }
    o.delivered = s ? s.code === 'D' : false;
    o.returned = s ? s.code === 'R' : false;
    o.revDelivered = o.delivered ? (s.revenue === null ? num_(o.total) : s.revenue) : 0;
  });
  return found;
}
