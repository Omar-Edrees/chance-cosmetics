/*
 * شيت المشتريات (1.123.0): a spreadsheet of its own for the purchasing team, so they never open this one. This sheet's
 * script writes it from its own tabs (Ads Raw, Ad Map, Orders Raw, Daily Log, Catalog Raw, Shopify Orders, Shopify Stock):
 * no call to Meta or Shopify, and openById isn't a URL fetch. With every 🔄 (every 3 hours) and from the menu (🛒).
 * Its link: Settings purchasing.sheet_url. Empty: 🛒 makes the sheet in the Drive of who runs it and writes the link there.
 * This month (from the 1st to today), every order but the cancelled and the returned ones (orderKept_, like توب 100).
 *   الكامبينز: every Meta campaign whose ads go to a product's own page (Ad Map: a product in Products), one row per
 *     campaign and product. Not catalog / Advantage+ ads, not collection or home pages, not the messages accounts (their
 *     orders don't come with the ad). Status now, the campaign, the product, its Shopify link, spend, orders (from those
 *     ads) and ROAS (their orders' totals ÷ the spend). Running ones first, then by spend.
 *   الأكثر مبيعًا: pieces sold per product (every line of every order, whatever brought it), most first. Spend = the ads
 *     on its own page (Daily Log, Meta + TikTok) + its part of the catalog ads (Meta's split, Catalog Raw). Sales = each
 *     order's total split over its products by their price (like Today). ROAS = sales ÷ spend.
 *   الألوان: the colors / sizes of every product that sold this month, pieces sold (Shopify Orders' Variants column) and
 *     the stock now, the products in the order of الأكثر مبيعًا and their variants from the most sold. A slicer on the
 *     product column picks one product or several (with a search box).
 */
const PURCH = {
  KEY: 'purchasing.sheet_url', NAME: 'Chance — المشتريات', CAMPS: 'الكامبينز', TOP: 'الأكثر مبيعًا', VARS: 'الألوان',
  MONEY: '#,##0', COUNT: '#,##0', RATIO: '0.00', DARK: '#1f2937', HEAD: '#fff200', TOTAL: '#e5e7eb', ON: '#137333', OFF: '#6b7280'
};

/* The purchasing spreadsheet from Settings, or null (not set). A link that doesn't open throws. */
function purchBook_() {
  const m = cfgStr_(PURCH.KEY).match(/\/d\/([a-zA-Z0-9_-]{20,})/) || cfgStr_(PURCH.KEY).match(/^([a-zA-Z0-9_-]{20,})$/);
  return m ? SpreadsheetApp.openById(m[1]) : null;
}

/* 🔄's part: nothing when the sheet isn't set. */
function purchasingSync_() {
  const book = purchBook_();
  if (!book) { setStatus_('PURCH', 'مش متعمل (🛒 من المنيو بيعمله)'); return null; }
  const x = purchWrite_(book);
  setStatus_('PURCH', '✓ ' + x.camps + ' كامبين، ' + x.products + ' منتج، ' + x.variants + ' لون');
  return x;
}

/* Menu 🛒: makes the sheet when there's none, then writes it and gives its link. */
function purchasingNow() {
  try {
    let book = purchBook_(), made = false;
    if (!book) {
      book = SpreadsheetApp.create(PURCH.NAME);
      purchSaveUrl_(book.getUrl());
      made = true;
    }
    const x = purchWrite_(book);
    setStatus_('PURCH', '✓ ' + x.camps + ' كامبين، ' + x.products + ' منتج، ' + x.variants + ' لون');
    alert_((made ? 'اتعمل شيت المشتريات ✅ (في الدرايف بتاعك)، واللينك اتكتب في Settings (' + PURCH.KEY + ').\n' : 'اتحدث شيت المشتريات ✅\n') +
      x.camps + ' كامبين، ' + x.products + ' منتج، ' + x.variants + ' لون\n\n' + book.getUrl() +
      '\n\nشيره مع فريق المشتريات من زرار Share في الشيت ده، مش في الشيت الأساسي. بيتحدث لوحده كل 3 ساعات.');
  } catch (e) { alert_('شيت المشتريات ماتحدثش:\n' + errText_(e)); }
}

/* The link in Settings (the row of purchasing.sheet_url; added when missing). */
function purchSaveUrl_(url) {
  const sh = ss_().getSheetByName(APP.T.SETTINGS);
  if (!sh) return;
  const keys = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim()) : [];
  const i = keys.indexOf(PURCH.KEY);
  if (i >= 0) sh.getRange(i + 2, 2).setValue(url);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, 3).setValues([[PURCH.KEY, url, SETTINGS_SPEC.find(s => s[0] === PURCH.KEY)[2]]]);
  CFG_ = null;
}

/* Writes the three tabs. {camps, products, variants}: how many rows each. */
function purchWrite_(book) {
  const today = todayKey_(), month0 = today.slice(0, 8) + '01', p = today.split('-').map(Number);
  const month = Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'MMM-yyyy');
  const at = 'اتحدث ' + nowText_() + ' — من أول الشهر لحد النهارده، من غير الأوردرات اللي اتلغت أو رجعت';
  const sales = purchSales_(month0, today), camps = purchCamps_(month0, today), top = purchTop_(month0, today, sales);
  const vars = purchVariants_(sales.ids, top.map(t => t.name));
  const first = book.getSheets()[0], fresh = book.getSheets().length === 1 && !book.getSheetByName(PURCH.CAMPS) && first.getLastRow() === 0;
  if (fresh) first.setName(PURCH.CAMPS); // a new sheet: its empty first tab is the first one here

  // الكامبينز
  const link = purchLinks_();
  const campRows = camps.map(c => [c.running ? 'شغالة 🟢' : 'مقفولة', c.name, c.product, link[c.product] || '', round2_(c.spend), c.orders,
    ratioOrBlank_(c.revenue, c.spend, 2)]);
  const ct = camps.reduce((t, c) => { t.spend += c.spend; t.orders += c.orders; t.revenue += c.revenue; return t; }, { spend: 0, orders: 0, revenue: 0 });
  purchTab_(book, PURCH.CAMPS, 0, {
    title: 'الكامبينز على منتجات دايركت — ' + month, note: at + '. من غير الكتالوج وصفحات الكوليكشن والمسجات.',
    headers: ['الحالة دلوقتي', 'الكامبين', 'المنتج', 'لينك المنتج على شوبيفاي', 'الصرف الشهر ده', 'الأوردرات', 'ROAS'],
    rows: campRows, empty: 'مفيش كامبينات على منتجات دايركت صرفت الشهر ده',
    total: ['TOTAL', camps.length + ' كامبين', '', '', round2_(ct.spend), ct.orders, ratioOrBlank_(ct.revenue, ct.spend, 2)],
    nf: ['@', '@', '@', '@', PURCH.MONEY, PURCH.COUNT, PURCH.RATIO], widths: [110, 320, 220, 300, 130, 90, 70],
    color: r => (r[0] === 'مقفولة' ? PURCH.OFF : null), colorCol: 0, bold: [0, 4, 5]
  });

  // الأكثر مبيعًا
  const tt = top.reduce((t, x) => { t.units += x.units; t.revenue += x.revenue; t.spend += x.spend; return t; }, { units: 0, revenue: 0, spend: 0 });
  purchTab_(book, PURCH.TOP, 1, {
    title: 'الأكثر مبيعًا — ' + month, note: at + '. الصرف = إعلانات صفحة المنتج + نصيبه من الكتالوج.',
    headers: ['#', 'المنتج', 'القطع المتباعة الشهر ده', 'المبيعات', 'الصرف (دايركت + كتالوج)', 'ROAS'],
    rows: top.map((x, i) => [i + 1, x.name, x.units, round2_(x.revenue), round2_(x.spend), ratioOrBlank_(x.revenue, x.spend, 2)]),
    empty: 'مفيش مبيعات الشهر ده لسه',
    total: ['', 'TOTAL', tt.units, round2_(tt.revenue), round2_(tt.spend), ratioOrBlank_(tt.revenue, tt.spend, 2)],
    nf: ['0', '@', PURCH.COUNT, PURCH.MONEY, PURCH.MONEY, PURCH.RATIO], widths: [40, 320, 150, 120, 170, 70], bold: [1, 2]
  });

  // الألوان
  const vt = purchTab_(book, PURCH.VARS, 2, {
    title: 'ألوان المنتجات — ' + month, note: at + '. اختار المنتج أو أكتر من الفلتر اللي على الشمال.',
    headers: ['المنتج', 'اللون / النوع', 'القطع المتباعة الشهر ده', 'الستوك دلوقتي'],
    rows: vars.rows, empty: vars.why || 'مفيش ألوان اتباعت الشهر ده لسه',
    nf: ['@', '@', PURCH.COUNT, PURCH.COUNT], widths: [320, 220, 150, 110], bold: [0, 2],
    color: r => (r[3] === 0 ? '#b91c1c' : null), colorCol: 3
  });
  purchSlicer_(vt.sh, vt.last);
  return { camps: camps.length, products: top.length, variants: vars.rows.length };
}

/*
 * This month's kept orders: {ids (Set of order IDs), units / revenue per product}. Every order but the cancelled and
 * returned ones, whatever brought it; each order's total split over its products by their price in Products.
 */
function purchSales_(month0, today) {
  const out = { ids: new Set(), units: {}, revenue: {} }, price = {};
  products_().forEach(p => { if (p.price > 0) price[p.name] = p.price; });
  if (!ss_().getSheetByName(APP.T.ORDERS)) return out;
  recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, month0).forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < month0 || d > today || !orderKept_(o)) return;
    out.ids.add(String(o[0]));
    const items = [];
    lineItems_(o[6]).forEach(li => {
      const name = productNameOf_(li.title), it = items.find(x => x.name === name);
      if (it) it.qty += li.qty; else items.push({ name: name, qty: li.qty });
    });
    if (!items.length) items.push({ name: String(o[5] || APP.UNKNOWN_PRODUCT), qty: 1 });
    const priced = items.every(i => price[i.name]), w = i => (priced ? price[i.name] : 1) * i.qty, sum = items.reduce((a, i) => a + w(i), 0);
    items.forEach(i => {
      out.units[i.name] = (out.units[i.name] || 0) + i.qty;
      out.revenue[i.name] = (out.revenue[i.name] || 0) + (sum > 0 ? num_(o[7]) * w(i) / sum : 0);
    });
  });
  return out;
}

/*
 * [{id, name, product, running, spend, orders, revenue}]: Meta campaign × product, for the ads on a product's own page.
 * Orders: this month's kept orders that came from one of those ads (UTM → ad), the order's total as its sales.
 */
function purchCamps_(month0, today) {
  const idx = adMapIndex_(), catAds = catalogAdIds_(), running = activeCampaigns_(), prods = new Set(products_().map(p => p.name));
  const msg = msgAccounts_(), rows = new Map(), adOf = {};
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, month0).forEach(a => {
    const d = asKey_(a[0]), ad = String(a[8] || '');
    if (a[1] !== 'META' || !ad || d < month0 || d > today || catAds.has('META|' + ad) || msg.has(String(a[2]).replace(/^act_/i, ''))) return;
    const m = idx.get(adKey_('META', ad, '', '', ''));
    if (!m || !prods.has(m.product)) return;
    const id = String(a[4] || a[5]), k = id + '|' + m.product;
    if (!rows.has(k)) rows.set(k, { id: id, name: String(a[5] || id), product: m.product, running: !!running[id], spend: 0, orders: 0, revenue: 0 });
    rows.get(k).spend += num_(a[10]);
    adOf[ad] = k;
  });
  if (ss_().getSheetByName(APP.T.ORDERS)) recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, month0).forEach(o => {
    const d = asKey_(o[2]), k = o[3] === 'META' && o[14] ? adOf[String(o[14])] : null;
    if (!k || !d || d < month0 || d > today || !orderKept_(o)) return;
    const x = rows.get(k);
    x.orders++; x.revenue += num_(o[7]);
  });
  return Array.from(rows.values()).filter(x => x.spend > 0 || x.orders)
    .sort((a, b) => (b.running - a.running) || (b.spend - a.spend) || (b.orders - a.orders));
}

/*
 * [{name, units, revenue, spend}] most pieces first: every product that sold this month, and the products in Products
 * that had spend and sold nothing (at the end).
 */
function purchTop_(month0, today, sales) {
  const spend = {}, prods = new Set(products_().map(p => p.name)), add = (n, v) => { spend[n] = (spend[n] || 0) + v; };
  dailyRows_().forEach(r => { if ((r[1] === 'META' || r[1] === 'TIKTOK') && r[0] >= month0 && r[0] <= today && num_(r[3])) add(r[2], num_(r[3])); });
  const catAds = catalogAdIds_();
  if (ss_().getSheetByName(APP.T.CATALOG)) recentRows_(APP.T.CATALOG, CATALOG_HEADERS.length, 1, asKey_, month0).forEach(r => {
    const d = asKey_(r[0]);
    if (d >= month0 && d <= today && catAds.has(r[1] + '|' + String(r[3]))) add(catalogProduct_(r[4]), num_(r[5]));
  });
  const names = new Set(Object.keys(sales.units));
  Object.keys(spend).forEach(n => { if (prods.has(n) && spend[n] > 0) names.add(n); });
  return Array.from(names).map(n => ({ name: n, units: sales.units[n] || 0, revenue: sales.revenue[n] || 0, spend: spend[n] || 0 }))
    .sort((a, b) => (b.units - a.units) || (b.spend - a.spend) || (a.name < b.name ? -1 : 1));
}

/*
 * {rows: [[product, variant, pieces, stock]], why}: every variant of the products that sold (the order of `order`), the
 * most sold first, also the ones that sold nothing this month. Needs the stock from the Shopify app (every variant).
 */
function purchVariants_(ids, order) {
  const stock = variantStock_(), V = SHOP_ORDERS.HEADERS.indexOf('Variants'), sh = ss_().getSheetByName(SHOP_ORDERS.TAB), sold = {};
  if (!Object.keys(stock).length) return { rows: [], why: 'مفيش ستوك من أبليكيشن شوبيفاي لسه، فمش عارف الألوان' };
  if (sh && sh.getMaxColumns() > V) rawRows_(SHOP_ORDERS.TAB, SHOP_ORDERS.HEADERS.length).forEach(r => {
    if (!ids.has(String(r[0]))) return;
    String(r[V] || '').split(' | ').forEach(x => { const m = x.trim().match(/^(\d+) x(\d+)$/); if (m) sold[m[1]] = (sold[m[1]] || 0) + Number(m[2]); });
  });
  const rows = [];
  order.forEach(name => {
    const list = stock[name] || [];
    if (!list.some(v => sold[v.id])) return;
    list.map(v => ({ title: !v.title || v.title === 'Default Title' ? '— (نوع واحد)' : v.title, n: sold[v.id] || 0, stock: v.stock }))
      .sort((a, b) => (b.n - a.n) || (b.stock - a.stock))
      .forEach(v => rows.push([name, v.title, v.n, v.stock]));
  });
  return { rows: rows, why: rows.length ? '' : 'مفيش ألوان اتباعت الشهر ده لسه (عمود Variants في Shopify Orders)' };
}

/* Product name → its page on the store: the handle from Shopify Stock, else the first landing slug in Products. */
function purchLinks_() {
  const out = {}, domain = cfgList_('business.store_domains').map(storeHost_).filter(Boolean)[0];
  if (!domain) return out;
  const handles = appStock_().byHandle;
  Object.keys(handles).forEach(h => { const n = stockNameOf_(h, handles[h].title); if (!out[n]) out[n] = 'https://' + domain + '/products/' + h; });
  products_().forEach(p => { if (!out[p.name] && p.slugs[0] && !/\//.test(p.slugs[0])) out[p.name] = 'https://' + domain + '/products/' + p.slugs[0]; });
  return out;
}

/*
 * One tab: the title (big) and a note in rows 1–2, the headers in row 3, the rows, a TOTAL row. Written whole every time
 * (a few hundred rows), right to left, the headers frozen. {sh, last: the last data row}.
 * t: {title, note, headers, rows, empty, total, nf (per column), widths, bold (columns), color(row) → font color of colorCol}.
 */
function purchTab_(book, name, index, t) {
  let sh = book.getSheetByName(name);
  if (!sh) sh = book.insertSheet(name, Math.min(index, book.getSheets().length));
  const W = t.headers.length, body = t.rows.length ? t.rows.slice() : [[t.empty].concat(new Array(W - 1).fill(''))];
  if (t.total && t.rows.length) body.push(t.total);
  const head = [[t.title].concat(new Array(W - 1).fill('')), [t.note].concat(new Array(W - 1).fill('')), t.headers];
  const all = head.concat(body), R = all.length, old = Math.max(sh.getLastRow(), R), oldW = Math.max(sh.getLastColumn(), W);
  if (R > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), R - sh.getMaxRows());
  sh.getRange(1, 1, old, oldW).clearContent().clearFormat();
  const nf = all.map((r, i) => (i < 3 ? new Array(W).fill('@') : t.nf.slice()));
  // A data row's color (t.color): gray = the whole row (a closed campaign), any other = its own cell (colorCol) only.
  const fc = all.map((r, i) => {
    const c = i > 2 && i - 3 < t.rows.length && t.color ? t.color(r) : null;
    return r.map((v, j) => (i === 0 ? '#ffffff' : i === 1 ? PURCH.OFF : c && (c === PURCH.OFF || j === t.colorCol) ? c : '#000000'));
  });
  const bg = all.map((r, i) => new Array(W).fill(i === 0 ? PURCH.DARK : i === 2 ? PURCH.HEAD : i === R - 1 && t.total && t.rows.length ? PURCH.TOTAL : null));
  const fw = all.map((r, i) => r.map((v, j) => (i === 0 || i === 2 || (i === R - 1 && t.total && t.rows.length) || (i > 2 && t.bold.indexOf(j) >= 0) ? 'bold' : 'normal')));
  const rg = sh.getRange(1, 1, R, W);
  rg.setNumberFormats(nf).setValues(all).setFontColors(fc).setBackgrounds(bg).setFontWeights(fw).setVerticalAlignment('middle');
  sh.getRange(1, 1).setFontSize(15);
  sh.getRange(3, 1, 1, W).setWrap(true).setHorizontalAlignment('center');
  sh.setRightToLeft(true);
  sh.setFrozenRows(3);
  t.widths.forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setRowHeight(1, 34);
  return { sh: sh, last: 3 + t.rows.length };
}

/*
 * The variants tab's filter: a slicer on the product column (one product or several, with a search box), next to the
 * table. Made once; then only its range follows the rows, so the products picked stay picked.
 */
function purchSlicer_(sh, last) {
  try {
    const range = sh.getRange(3, 1, Math.max(last, 4) - 2, 4), have = sh.getSlicers ? sh.getSlicers() : [];
    if (have.length) { have[0].setRange(range); return; }
    const s = sh.insertSlicer(range, 3, 6);
    s.setTitle('اختار المنتج (أو أكتر)');
    try { s.setColumnFilterCriteria(1, null); } catch (e) { s.setColumnFilterCriteria(1, SpreadsheetApp.newFilterCriteria().setHiddenValues([]).build()); }
  } catch (e) { console.error('purchasing slicer: ' + errText_(e)); }
}
