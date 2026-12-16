/*
 * شيت المشتريات (1.123.0): a spreadsheet of its own for the purchasing team, so they never open this one. This sheet's
 * script writes it from its own tabs (Ads Raw, Ad Map, Orders Raw, Shopify Orders, Shopify Stock) and one read of the month's
 * catalog split from Meta (a few calls); openById isn't a URL fetch. With every 🔄 (every 3 hours) and from the menu (🛒).
 * Its link: Settings purchasing.sheet_url. Empty: 🛒 makes the sheet in the Drive of who runs it and writes the link there.
 * This month (from the 1st to today), every order but the cancelled and the returned ones (orderKept_, like توب 100).
 *   الكامبينز: every Meta campaign whose ads go to a product's own page (Ad Map: a product in Products), one row per
 *     campaign and product. Not catalog / Advantage+ ads, not collection or home pages, not the messages accounts (their
 *     orders don't come with the ad). Status now, the campaign, the product, its Shopify link, spend, orders (from those
 *     ads) and ROAS (their orders' totals ÷ the spend). Running ones first, then by spend.
 *   الأكثر مبيعًا (1.124.0): pieces sold per product (every line of every order, whatever brought it), most first, and how
 *     many of them came from the product's own ads. Spend = the ads on its own page + its part of the catalog ads (Meta's
 *     split of the month, every product however small) + its part of a bundle page's ads (purchSpend_). ROAS الإعلانات =
 *     the sales of the pieces from its own ads ÷ that spend (not every sale: most pieces of many products come from Google,
 *     the bio, messages or another product's ad). Under TOTAL: the spend that's on none of these products.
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
  const bundles = purchBundles_(), spend = purchSpend_(month0, today, bundles), sales = purchSales_(month0, today, bundles, spend.tiktok);
  const camps = purchCamps_(month0, today), top = purchTop_(sales, spend);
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
  const tt = top.reduce((t, x) => { ['units', 'adUnits', 'revenue', 'adRevenue', 'spend'].forEach(k => { t[k] += x[k]; }); return t; },
    { units: 0, adUnits: 0, revenue: 0, adRevenue: 0, spend: 0 });
  const rest = spend.total - tt.spend;
  purchTab_(book, PURCH.TOP, 1, {
    title: 'الأكثر مبيعًا — ' + month,
    note: at + '. الصرف = إعلانات صفحة المنتج + نصيبه من الكتالوج' + (spend.catalog === 'meta' ? ' (من Meta)' : ' (⚠️ من غير الصرف الصغير: Meta ماردتش)') +
      ' + نصيبه من صفحة الباندل. ROAS الإعلانات = مبيعات القطع اللي جت من إعلانات المنتج ÷ الصرف.',
    headers: ['#', 'المنتج', 'القطع المتباعة الشهر ده', 'منها من إعلانات المنتج', 'منها من غير إعلاناته (جوجل، بايو، مسجات، إعلان منتج تاني ...)',
      'المبيعات (كل القطع)', 'الصرف (دايركت + كتالوج + باندل)', 'ROAS الإعلانات'],
    rows: top.map((x, i) => [i + 1, x.name, x.units, x.adUnits, x.units - x.adUnits, round2_(x.revenue), round2_(x.spend), ratioOrBlank_(x.adRevenue, x.spend, 2)]),
    empty: 'مفيش مبيعات الشهر ده لسه',
    total: ['', 'TOTAL', tt.units, tt.adUnits, tt.units - tt.adUnits, round2_(tt.revenue), round2_(tt.spend), ratioOrBlank_(tt.adRevenue, tt.spend, 2)],
    after: rest >= 1 ? [['', 'صرف مش على المنتجات دي (هوم، كوليكشن، براند، مسجات، منتجات مااتباعتش)', '', '', '', '', round2_(rest), '']] : [],
    nf: ['0', '@', PURCH.COUNT, PURCH.COUNT, PURCH.COUNT, PURCH.MONEY, PURCH.MONEY, PURCH.RATIO], widths: [40, 320, 110, 110, 170, 120, 150, 90], bold: [1, 2, 7]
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
 * This month's kept orders: {ids (Set of order IDs), per product: units, revenue, adUnits, adRevenue}. Every order but the
 * cancelled and returned ones, whatever brought it. Each order's total is split over its products by their price
 * (purchPrices_; by pieces when one has none), and a bundle's gift ("free" in its title) gets none of it.
 * ad…: the pieces (and their part of the sales) that came from the product's own ads: a Meta order from an ad on its page
 * or on a bundle it's in, any product of an order from a catalog ad, and a TikTok order's products that had TikTok spend.
 * Orders from another product's ad, messages, Google, the bio, direct and manual orders aren't.
 */
function purchSales_(month0, today, bundles, tiktok) {
  const out = { ids: new Set(), units: {}, revenue: {}, adUnits: {}, adRevenue: {} }, price = purchPrices_();
  if (!ss_().getSheetByName(APP.T.ORDERS)) return out;
  const idx = adMapIndex_(), catAds = catalogAdIds_(), inOrder = orderBundlesMap_(), add = (k, n, v) => { out[k][n] = (out[k][n] || 0) + v; };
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
    const free = new Set();
    (inOrder.get(String(o[0])) || []).forEach(b => { const x = bundles.byTitle[norm_(b.title)]; if (x) x.items.forEach(i => { if (i.free) free.add(i.name); }); });
    const priced = items.every(i => price[i.name]), w0 = i => (free.has(i.name) ? 0 : (priced ? price[i.name] : 1) * i.qty);
    const sum0 = items.reduce((a, i) => a + w0(i), 0), w = sum0 > 0 ? w0 : (i => i.qty), sum = sum0 > 0 ? sum0 : items.reduce((a, i) => a + i.qty, 0);
    // The products this order's ad was on.
    let mine = null;
    const ad = String(o[14] || '');
    if (o[3] === 'META' && ad) {
      if (catAds.has('META|' + ad)) mine = { all: true };
      else {
        const m = idx.get(adKey_('META', ad, '', '', ''));
        if (m) { const b = bundles.bySpend[norm_(m.product)]; mine = new Set([m.product].concat(b ? b.items.map(i => i.name) : [])); }
      }
    } else if (o[3] === 'TIKTOK') mine = tiktok;
    items.forEach(i => {
      const v = sum > 0 ? num_(o[7]) * w(i) / sum : 0;
      add('units', i.name, i.qty); add('revenue', i.name, v);
      if (mine && (mine.all || mine.has(i.name))) { add('adUnits', i.name, i.qty); add('adRevenue', i.name, v); }
    });
  });
  return out;
}

/* Product name → its price: Products, else the store's price (Shopify Stock). */
function purchPrices_() {
  const out = {}, handles = appStock_().byHandle;
  Object.keys(handles).forEach(h => { const n = stockNameOf_(h, handles[h].title); if (!out[n] && handles[h].price > 0) out[n] = handles[h].price; });
  products_().forEach(p => { if (p.price > 0) out[p.name] = p.price; });
  return out;
}

/*
 * The Shopify bundles the store sold (the Bundles column of Shopify Orders): {byTitle: {norm(title) → bundle}, bySpend:
 * {norm(name its page has in Products) → bundle}}, bundle = {title, items: [{name, free}]}. A product named after "free" in
 * the bundle's title is its gift. The page's name: the same title, or the Products row with the bundle page's handle.
 */
function purchBundles_() {
  const out = { byTitle: {}, bySpend: {} }, urls = bundleUrls_(), prods = products_();
  orderBundlesMap_().forEach(list => list.forEach(b => {
    const k = norm_(b.title);
    if (!k || out.byTitle[k] || !b.items.length) return;
    const gift = (String(b.title).match(/\bfree\b\s*(.+)$/i) || [])[1], g = gift ? norm_(gift) : '';
    const x = { title: b.title, items: b.items.map(n => ({ name: n, free: !!g && (g.indexOf(norm_(n)) >= 0 || norm_(n).indexOf(g) >= 0) })) };
    out.byTitle[k] = x; out.bySpend[k] = x;
    const h = (String(urls[b.id] || '').match(/\/products\/([^/?#]+)/) || [])[1];
    const p = h ? prods.find(q => q.slugs.indexOf(h.toLowerCase()) >= 0) : null;
    if (p) out.bySpend[norm_(p.name)] = x;
  }));
  return out;
}

/*
 * This month's ad spend per product: {by: {name → spend}, total (every Meta + TikTok ad), tiktok (Set of products with
 * TikTok spend), catalog ('meta' | 'raw')}.
 *   Ads on a product's page (Ad Map), Meta and TikTok; the messages accounts' ads aren't on a product (their orders aren't
 *   either). Catalog ads: Meta's split by product for the whole month, read from Meta (purchCatalog_). A bundle page's
 *   spend goes to the products in it by their price (the gift gets none).
 */
function purchSpend_(month0, today, bundles) {
  const idx = adMapIndex_(), catAds = catalogAdIds_(), msg = msgAccounts_(), by = {}, tiktok = new Set(), price = purchPrices_();
  const add = (n, v) => { by[n] = (by[n] || 0) + v; };
  let total = 0;
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, month0).forEach(a => {
    const d = asKey_(a[0]), s = num_(a[10]);
    if (d < month0 || d > today || s <= 0 || (a[1] !== 'META' && a[1] !== 'TIKTOK')) return;
    total += s;
    if (catAds.has(a[1] + '|' + String(a[8] || '')) || (a[1] === 'META' && msg.has(String(a[2]).replace(/^act_/i, '')))) return;
    const m = idx.get(adKey_(a[1], String(a[8] || ''), a[5], a[7], a[9]));
    if (!m) return;
    add(m.product, s);
    if (a[1] === 'TIKTOK') tiktok.add(m.product);
  });
  const cat = purchCatalog_(month0, today);
  Object.keys(cat.by).forEach(n => add(n, cat.by[n]));
  Object.keys(by).forEach(n => {
    const b = bundles.bySpend[norm_(n)];
    if (!b) return;
    const paid = b.items.filter(i => !i.free), list = paid.length ? paid : b.items, w = i => price[i.name] || 1, sum = list.reduce((x, i) => x + w(i), 0);
    const v = by[n];
    delete by[n];
    list.forEach(i => add(i.name, v * w(i) / sum));
    if (tiktok.has(n)) list.forEach(i => tiktok.add(i.name));
  });
  return { by: by, total: total, tiktok: tiktok, catalog: cat.from };
}

/*
 * The catalog ads' spend per product this month, {by: {name → spend}, from}: from Meta (one read per account of the month's
 * split, every product however small), else from Catalog Raw (rows under CATALOG.MIN_SPEND aren't on a product there).
 */
function purchCatalog_(month0, today) {
  const catAds = catalogAdIds_(), byAcc = {}, by = {}, add = (name, v) => { const n = catalogProduct_(name); by[n] = (by[n] || 0) + v; };
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, month0).forEach(a => {
    const d = asKey_(a[0]), ad = String(a[8] || '');
    if (a[1] === 'META' && ad && d >= month0 && d <= today && num_(a[10]) > 0 && catAds.has('META|' + ad)) (byAcc[String(a[2])] = byAcc[String(a[2])] || new Set()).add(ad);
  });
  try {
    const range = JSON.stringify({ since: month0, until: today });
    netTier_(2, () => Object.keys(byAcc).forEach(acc => {
      const ids = Array.from(byAcc[acc]);
      for (let i = 0; i < ids.length; i += 50) {
        metaAll_('act_' + acc.replace(/^act_/i, '') + '/insights', { level: 'account', breakdowns: 'product_id', fields: 'spend', time_range: range,
          filtering: JSON.stringify([{ field: 'ad.id', operator: 'IN', value: ids.slice(i, i + 50) }]) }).forEach(r => {
          const raw = String(r.product_id || ''), name = raw.indexOf(', ') > 0 ? raw.slice(raw.indexOf(', ') + 2).trim() : '';
          if (name && raw !== 'null' && num_(r.spend) > 0) add(name, num_(r.spend));
        });
      }
    }));
    return { by: by, from: 'meta' };
  } catch (e) {
    console.error('purchasing catalog: ' + errText_(e));
    Object.keys(by).forEach(k => delete by[k]);
    if (ss_().getSheetByName(APP.T.CATALOG)) recentRows_(APP.T.CATALOG, CATALOG_HEADERS.length, 1, asKey_, month0).forEach(r => {
      const d = asKey_(r[0]);
      if (d >= month0 && d <= today && catAds.has(r[1] + '|' + String(r[3])) && r[4] !== CATALOG.OTHER) add(r[4], num_(r[5]));
    });
    return { by: by, from: 'raw' };
  }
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
 * [{name, units, adUnits, revenue, adRevenue, spend}] most pieces first: every product that sold this month, and the
 * products in Products that had spend and sold nothing (at the end).
 */
function purchTop_(sales, spend) {
  const prods = new Set(products_().map(p => p.name)), names = new Set(Object.keys(sales.units));
  Object.keys(spend.by).forEach(n => { if (prods.has(n) && spend.by[n] > 0) names.add(n); });
  const v = (k, n) => sales[k][n] || 0;
  return Array.from(names).map(n => ({ name: n, units: v('units', n), adUnits: v('adUnits', n), revenue: v('revenue', n), adRevenue: v('adRevenue', n),
    spend: spend.by[n] || 0 })).sort((a, b) => (b.units - a.units) || (b.spend - a.spend) || (a.name < b.name ? -1 : 1));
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
  const after = t.rows.length && t.after ? t.after : [];
  after.forEach(r => body.push(r));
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
  const T = t.total && t.rows.length ? R - 1 - after.length : -1; // the TOTAL row (0-based); `after` rows under it, gray
  const bg = all.map((r, i) => new Array(W).fill(i === 0 ? PURCH.DARK : i === 2 ? PURCH.HEAD : i === T ? PURCH.TOTAL : null));
  const fw = all.map((r, i) => r.map((v, j) => (i === 0 || i === 2 || i === T || (i > 2 && i < 3 + t.rows.length && t.bold.indexOf(j) >= 0) ? 'bold' : 'normal')));
  if (after.length) for (let i = T + 1; i < R; i++) fc[i] = fc[i].map(() => PURCH.OFF);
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
