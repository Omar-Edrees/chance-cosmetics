/*
 * شيت المشتريات (1.123.0): a spreadsheet of its own for the purchasing team, so they never open this one. This sheet's
 * script writes it from its own tabs (Ads Raw, Ad Map, Orders Raw, Shopify Orders, Shopify Stock) and one read of the month's
 * catalog split from Meta (a few calls); openById isn't a URL fetch. With every 🔄 (every 3 hours) and from the menu (🛒).
 * Its link: Settings purchasing.sheet_url. Empty: 🛒 makes the sheet in the Drive of who runs it and writes the link there.
 * This month (from the 1st to today), every order but the cancelled and the returned ones (orderKept_, like توب 100).
 * An order's ad, as in Meta Campaigns (1.125.0): its UTMs' ad, else its ad set's ads, else its campaign's (purchOrderAds_);
 * a Meta order with no ad of ours known is the estimate (التقديري). Google, the bio, direct and manual orders: organic.
 *   الكامبينز: every Meta campaign whose ads go to a product's own page (Ad Map: a product in Products), one row per
 *     campaign and product. Not catalog / Advantage+ ads, not collection or home pages, not the messages accounts (their
 *     orders don't come with the ad). Status now, the campaign, the product, its Shopify link, spend, orders (the sure ones
 *     + the estimate: an order from inside the app, shared by spend over the Meta ads on its product that day, like dupData_)
 *     and ROAS (their orders' totals ÷ the spend). Running ones first, then by spend.
 *   الأكثر مبيعًا (1.124.0): pieces sold per product (every line of every order, whatever brought it), most first: from ads
 *     (1.126.0: its own, sure + estimate, and other ads: another product's, home, a collection, in one column) and organic. Spend = the ads on its own page
 *     + its part of the catalog ads (Meta's split of the month, every product however small) + its part of a bundle page's
 *     ads (purchSpend_). ROAS الإعلانات = the sales of the pieces from its own ads ÷ that spend. Under TOTAL: the spend that's
 *     on none of these products.
 *   Both tabs end with الستوك المتوفر (1.127.0): the product's stock now, all its variants (variantStock_).
 *   1.139.0: الستوك المتوفر colored by the days it lasts, and عدد الألوان الناقصة after it (purchCover_).
 *   1.140.0: الكامبينز has الإعلانات الشغالة after the product: links to each running ad's preview (purchPreviews_).
 *   الألوان: the colors / sizes of every product that sold this month, pieces sold (Shopify Orders' Variants column) and
 *     the stock now, the products in the order of الأكثر مبيعًا and their variants from the most sold. A search box on top
 *     (1.125.0): a product's name or part of it, several with commas; the table (a FILTER of a hidden tab) shows only those.
 */
const PURCH = {
  KEY: 'purchasing.sheet_url', NAME: 'Chance — المشتريات', CAMPS: 'الكامبينز', TOP: 'الأكثر مبيعًا', VARS: 'الألوان',
  VDATA: 'بيانات الألوان', SEARCH: '🔎 اكتب اسم المنتج:', NONE: 'مفيش منتج بالاسم ده: اكتب جزء من الاسم بس، أو امسح الخانة',
  MONEY: '#,##0', COUNT: '#,##0', ORDERS: '#,##0.0', RATIO: '0.00', DARK: '#1f2937', HEAD: '#fff200', TOTAL: '#e5e7eb', ON: '#137333',
  OFF: '#6b7280', BOX: '#fef9c3', RED: '#b91c1c',
  // الستوك المتوفر (1.139.0): how many days it lasts at the last COVER.DAYS days' speed (like Today): under RED_DAYS red,
  // up to YELLOW_DAYS yellow, above green. عدد الألوان الناقصة: colors out of stock with MISS_ORDERS orders or more in the
  // last MISS_DAYS days, one 🔴 each (MISS_DOTS at most, then 🔴 ×n).
  RED_DAYS: 10, YELLOW_DAYS: 15, MISS_DAYS: 90, MISS_ORDERS: 10, MISS_DOTS: 6,
  BG_RED: '#f4c7c3', BG_YELLOW: '#fff2cc', BG_GREEN: '#b7e1cd', MISS: 'عدد الألوان الناقصة',
  // الإعلانات الشغالة (1.140.0): each running ad of the campaign on its product, its name a link to Meta's preview (fb.me,
  // opens for anyone), one a line; the ADS_MAX most spent this month, then how many more.
  ADS: 'الإعلانات الشغالة (لينك المعاينة)', ADS_MAX: 3, ADS_COL: 3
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
  const bundles = purchBundles_(), X = purchAdsIndex_(), spend = purchSpend_(month0, today, bundles);
  const sales = purchSales_(month0, today, bundles, spend, X), camps = purchCamps_(month0, today, X), top = purchTop_(sales, spend);
  const vars = purchVariants_(sales.ids, top.map(t => t.name));
  const first = book.getSheets()[0], fresh = book.getSheets().length === 1 && !book.getSheetByName(PURCH.CAMPS) && first.getLastRow() === 0;
  if (fresh) first.setName(PURCH.CAMPS); // a new sheet: its empty first tab is the first one here
  const one = v => Math.round(v * 10) / 10, vs = variantStock_();
  // The stock now of a product: all its variants (Shopify Stock); '' when the store has no such product.
  const stockOf = n => (vs[n] ? vs[n].reduce((t, v) => t + v.stock, 0) : '');
  const cov = purchCover_(today, vs), stockBg = (n, v) => (v === '' ? null : cov.bg(n, v));

  // الكامبينز
  const link = purchLinks_(), prev = purchPreviews_(), adLinks = camps.map(c => purchCampAds_(c, prev.by, X));
  const campRows = camps.map((c, i) => [c.running ? 'شغالة 🟢' : 'مقفولة', c.name, c.product, adLinks[i].text, link[c.product] || '', round2_(c.spend), one(c.orders),
    ratioOrBlank_(c.revenue, c.spend, 2), stockOf(c.product), cov.dots(c.product)]);
  const ct = camps.reduce((t, c) => { t.spend += c.spend; t.orders += c.orders; t.revenue += c.revenue; return t; }, { spend: 0, orders: 0, revenue: 0 });
  const campTab = purchTab_(book, PURCH.CAMPS, 0, {
    title: 'الكامبينز على منتجات دايركت — ' + month,
    note: at + '. من غير الكتالوج وصفحات الكوليكشن والمسجات. الأوردرات = الأكيدة (الإعلان أو الأد سيت أو الكامبين في UTM) + التقديري ' +
      '(أوردر من جوه فيسبوك أو إنستجرام من غير ما نعرف الإعلان: بيتقسم بالصرف على الإعلانات اللي صرفت على نفس المنتج في نفس اليوم، زي Meta Campaigns). ' +
      'الإعلانات الشغالة: اسم كل إعلان شغال لينك بيفتح معاينته (أي حد يقدر يفتحه)، أكتر ' + PURCH.ADS_MAX + ' صرفًا الشهر ده. ' + cov.note + prev.note,
    headers: ['الحالة دلوقتي', 'الكامبين', 'المنتج', PURCH.ADS, 'لينك المنتج على شوبيفاي', 'الصرف الشهر ده', 'الأوردرات (أكيد + تقديري)', 'ROAS', 'الستوك المتوفر', PURCH.MISS],
    rows: campRows, empty: 'مفيش كامبينات على منتجات دايركت صرفت الشهر ده',
    total: ['TOTAL', camps.length + ' كامبين', '', '', '', round2_(ct.spend), one(ct.orders), ratioOrBlank_(ct.revenue, ct.spend, 2), '', ''],
    nf: ['@', '@', '@', '@', '@', PURCH.MONEY, PURCH.ORDERS, PURCH.RATIO, PURCH.COUNT, '@'], widths: [110, 320, 220, 260, 300, 130, 110, 70, 110, 130],
    cellBg: (r, j) => (j === 8 ? stockBg(r[2], r[8]) : null), center: [8, 9],
    color: r => (r[0] === 'مقفولة' ? PURCH.OFF : null), colorCol: 0, bold: [0, 5, 6]
  });
  purchAdLinks_(campTab.sh, adLinks);

  // الأكثر مبيعًا
  const tt = top.reduce((t, x) => { ['units', 'own', 'other', 'revenue', 'ownRevenue', 'spend'].forEach(k => { t[k] += x[k]; }); return t; },
    { units: 0, own: 0, other: 0, revenue: 0, ownRevenue: 0, spend: 0 });
  const rest = spend.total - tt.spend;
  purchTab_(book, PURCH.TOP, 1, {
    title: 'الأكثر مبيعًا — ' + month,
    note: at + '. من الإعلانات = الأكيد + التقديري (' + sales.est + ' قطعة الشهر ده) + اللي جه من إعلانات تانية. ' +
      'الصرف = إعلانات صفحة المنتج + نصيبه من الكتالوج' + (spend.catalog === 'meta' ? ' (من Meta)' : ' (⚠️ من غير الصرف الصغير: Meta ماردتش)') +
      ' + نصيبه من صفحة الباندل. ROAS الإعلانات = مبيعات القطع اللي جت من إعلانات المنتج نفسه ÷ الصرف. ' + cov.note,
    headers: ['#', 'المنتج', 'القطع المتباعة الشهر ده', 'منها من الإعلانات', 'منها أورجانيك', 'المبيعات (كل القطع)', 'الصرف (دايركت + كتالوج + باندل)', 'ROAS الإعلانات', 'الستوك المتوفر', PURCH.MISS],
    rows: top.map((x, i) => [i + 1, x.name, x.units, x.own + x.other, x.units - x.own - x.other, round2_(x.revenue), round2_(x.spend),
      ratioOrBlank_(x.ownRevenue, x.spend, 2), stockOf(x.name), cov.dots(x.name)]),
    empty: 'مفيش مبيعات الشهر ده لسه',
    total: ['', 'TOTAL', tt.units, tt.own + tt.other, tt.units - tt.own - tt.other, round2_(tt.revenue), round2_(tt.spend),
      ratioOrBlank_(tt.ownRevenue, tt.spend, 2), '', ''],
    after: rest >= 1 ? [['', 'صرف مش على المنتجات دي (هوم، كوليكشن، براند، مسجات، منتجات مااتباعتش)', '', '', '', '', round2_(rest), '', '', '']] : [],
    nf: ['0', '@', PURCH.COUNT, PURCH.COUNT, PURCH.COUNT, PURCH.MONEY, PURCH.MONEY, PURCH.RATIO, PURCH.COUNT, '@'],
    widths: [40, 300, 110, 110, 110, 120, 150, 90, 110, 130], bold: [1, 2, 3, 7, 8],
    cellBg: (r, j) => (j === 8 ? stockBg(r[1], r[8]) : null), center: [8, 9]
  });

  // الألوان
  purchVarsTab_(book, {
    title: 'ألوان المنتجات — ' + month,
    note: at + '. اكتب اسم المنتج (أو جزء منه) في الخانة الصفرا، ولو أكتر من منتج افصل بينهم بفاصلة. امسح الخانة تظهر كل المنتجات.',
    rows: vars.rows, empty: vars.why || 'مفيش ألوان اتباعت الشهر ده لسه'
  });
  return { camps: camps.length, products: top.length, variants: vars.rows.length };
}

/*
 * Every running Meta ad now with its preview link (Meta's preview_shareable_link, fb.me: opens for anyone, no ad account
 * needed): {by: {campaign ID: [{id, name, link}]}, note}. One read per account (read-only); an account that fails is left
 * out and named in the note.
 */
function purchPreviews_() {
  const by = {}, failed = [];
  accounts_('META').forEach(acc => {
    if (msgAccounts_().has(String(acc.id))) return;
    try {
      metaAll_('act_' + acc.id + '/ads', { fields: 'id,name,campaign_id,preview_shareable_link', effective_status: JSON.stringify(['ACTIVE']) }).forEach(a => {
        if (!a.campaign_id || !a.preview_shareable_link) return;
        (by[String(a.campaign_id)] = by[String(a.campaign_id)] || []).push({ id: String(a.id), name: String(a.name || a.id), link: String(a.preview_shareable_link) });
      });
    } catch (e) { failed.push((acc.name || acc.id) + ': ' + errText_(e).split('\n')[0]); }
  });
  return { by: by, note: failed.length ? ' ⚠️ ماقدرتش أقرا إعلانات: ' + failed.join('، ') + '.' : '' };
}

/*
 * A campaign row's running ads: the ones on its product (Ad Map) or not mapped yet (new), most spent this month first
 * (c.adSpend), PURCH.ADS_MAX at most. {text (one name a line, + how many more), links: [[from, to, url]]}.
 */
function purchCampAds_(c, by, X) {
  const all = (by[String(c.id)] || []).filter(a => {
    const m = X.idx.get(adKey_('META', a.id, '', '', ''));
    return !X.catAds.has('META|' + a.id) && (!m || m.product === c.product);
  }).sort((a, b) => ((c.adSpend || {})[b.id] || 0) - ((c.adSpend || {})[a.id] || 0) || (a.name < b.name ? -1 : 1));
  const shown = all.slice(0, PURCH.ADS_MAX), links = [];
  let text = '';
  shown.forEach((a, i) => {
    if (i) text += '\n';
    links.push([text.length, text.length + a.name.length, a.link]);
    text += a.name;
  });
  if (all.length > shown.length) text += '\n+ ' + (all.length - shown.length) + ' إعلان كمان';
  return { text: text, links: links };
}

/* The links on الإعلانات الشغالة's cells (rows from 4), each name its own link; the cells wrap. */
function purchAdLinks_(sh, adLinks) {
  if (!adLinks.length) return;
  const col = PURCH.ADS_COL + 1;
  adLinks.forEach((x, i) => {
    if (!x.links.length) return;
    let b = SpreadsheetApp.newRichTextValue().setText(x.text);
    x.links.forEach(l => { b = b.setLinkUrl(l[0], l[1], l[2]); });
    sh.getRange(4 + i, col).setRichTextValue(b.build());
  });
  sh.getRange(4, col, adLinks.length, 1).setWraps(adLinks.map(() => [true]));
}

/*
 * الستوك المتوفر's color and عدد الألوان الناقصة (1.139.0). vs = variantStock_().
 * Speed: pieces sold a day in the last COVER.DAYS full days (every order but the cancelled and the returned ones), like
 * Today's stock table. Days = the stock ÷ that: under PURCH.RED_DAYS (or out of stock) red, up to YELLOW_DAYS yellow, above
 * (or nothing sold with stock left) green.
 * Missing colors: a product of 2 colors / sizes or more, each one with no stock now that came in PURCH.MISS_ORDERS orders
 * or more (kept ones) in the last PURCH.MISS_DAYS days (Shopify Orders' Variants column): one 🔴 each.
 */
function purchCover_(today, vs) {
  const from5 = shiftKey_(today, -COVER.DAYS), from = shiftKey_(today, -PURCH.MISS_DAYS), to = shiftKey_(today, -1);
  const sold = {}, ids = new Set(), byVar = {};
  if (ss_().getSheetByName(APP.T.ORDERS)) recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, from).forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < from || d > to || !orderKept_(o)) return;
    ids.add(String(o[0]));
    if (d >= from5) lineItems_(o[6]).forEach(li => { const n = productNameOf_(li.title); sold[n] = (sold[n] || 0) + li.qty; });
  });
  const V = SHOP_ORDERS.HEADERS.indexOf('Variants'), so = ss_().getSheetByName(SHOP_ORDERS.TAB);
  if (ids.size && so && so.getMaxColumns() > V) rawRows_(SHOP_ORDERS.TAB, SHOP_ORDERS.HEADERS.length).forEach(r => {
    if (!ids.has(String(r[0]))) return;
    const seen = new Set();
    String(r[V] || '').split(' | ').forEach(x => { const m = x.trim().match(/^(\d+) x(\d+)$/); if (m && !seen.has(m[1])) { seen.add(m[1]); byVar[m[1]] = (byVar[m[1]] || 0) + 1; } });
  });
  const missing = n => (vs[n] && vs[n].length > 1 ? vs[n].filter(v => v.stock <= 0 && (byVar[v.id] || 0) >= PURCH.MISS_ORDERS).length : 0);
  return {
    bg: (n, stock) => {
      const per = (sold[n] || 0) / COVER.DAYS, days = stock <= 0 ? 0 : per > 0 ? stock / per : Infinity;
      return days < PURCH.RED_DAYS ? PURCH.BG_RED : days <= PURCH.YELLOW_DAYS ? PURCH.BG_YELLOW : PURCH.BG_GREEN;
    },
    dots: n => { const k = missing(n); return !k ? '' : k <= PURCH.MISS_DOTS ? '🔴'.repeat(k) : '🔴 ×' + k; },
    note: 'لون الستوك المتوفر = يكفي كام يوم بمتوسط بيع آخر ' + COVER.DAYS + ' أيام: أحمر أقل من ' + PURCH.RED_DAYS + ' أيام، أصفر من ' + PURCH.RED_DAYS +
      ' لـ ' + PURCH.YELLOW_DAYS + ' يوم، أخضر أكتر. ' + PURCH.MISS + ' = كل 🔴 لون أو مقاس خلص من الستوك وجاب ' + PURCH.MISS_ORDERS +
      ' أوردرات أو أكتر في آخر ' + PURCH.MISS_DAYS + ' يوم (تفاصيله في تاب ' + PURCH.VARS + ').'
  };
}

/*
 * This month's kept orders: {ids (Set of order IDs), per product: units, revenue, own, ownRevenue, other; est (pieces from
 * the estimate)}. Every order but the cancelled and returned ones, whatever brought it. Each order's total is split over
 * its products by their price (purchPrices_; by pieces when one has none), and a bundle's gift ("free" in its title) gets
 * none of it. own…: the pieces (and their part of the sales) from the product's own ads, sure or estimated (purchSource_);
 * other: from an ad that isn't on it (another product, home, a collection). The rest is organic.
 */
function purchSales_(month0, today, bundles, spend, X) {
  const out = { ids: new Set(), units: {}, revenue: {}, own: {}, ownRevenue: {}, other: {}, est: 0 }, price = purchPrices_();
  if (!ss_().getSheetByName(APP.T.ORDERS)) return out;
  const inOrder = orderBundlesMap_(), known = metaIdsOf_(), add = (k, n, v) => { out[k][n] = (out[k][n] || 0) + v; };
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
    const src = purchSource_(o, X, bundles, spend, known);
    items.forEach(i => {
      const v = sum > 0 ? num_(o[7]) * w(i) / sum : 0;
      add('units', i.name, i.qty); add('revenue', i.name, v);
      if (!src) return;
      if (src.own(i.name)) { add('own', i.name, i.qty); add('ownRevenue', i.name, v); if (src.est) out.est += i.qty; } else add('other', i.name, i.qty);
    });
  });
  return out;
}

/*
 * Where an order came from, for its products: null = no ad (Google, the bio, direct, manual orders): organic. Else
 * {own(name): that product's piece came from its own ads, est: no ad of ours known (the estimate)}.
 *   Meta: the ads of its UTMs (purchOrderAds_): their products, and the products in the bundle of a bundle page; a catalog
 *   ad: every product. A Meta order with no ad of ours known (ordered inside the app, a Facebook link, an ad not in the sheet
 *   any more): the estimate, on its products that had spend this month (like orderAdProduct_: what it bought). From an ad
 *   account that isn't in the sheet (outsideMeta_): another ad. TikTok: the products with TikTok spend.
 */
function purchSource_(o, X, bundles, spend, known) {
  if (o[3] === 'TIKTOK') return { own: n => spend.tiktok.has(n), est: !o[14] };
  if (o[3] !== 'META') return null;
  if (outsideMeta_(o, known)) return { own: () => false, est: false };
  const ads = purchOrderAds_(o, X);
  if (!ads.length) return { own: n => (spend.by[n] || 0) > 0, est: true };
  const set = new Set();
  let all = false;
  ads.forEach(ad => {
    if (X.catAds.has('META|' + ad)) { all = true; return; }
    const m = X.idx.get(adKey_('META', ad, '', '', ''));
    if (!m) return;
    set.add(m.product);
    const b = bundles.bySpend[norm_(m.product)];
    if (b) b.items.forEach(i => set.add(i.name));
  });
  return { own: n => all || set.has(n), est: false };
}

/*
 * A Meta order's ads, from its UTMs, like dupData_: the ad (Ad ID, or UTM content when it's an ad's ID), else every ad of its
 * ad set (Ad set ID), else of its campaign (Campaign ID, or the campaign's name in UTM campaign / source). [] = no ad of ours.
 */
function purchOrderAds_(o, X) {
  if (o[3] !== 'META') return [];
  const has = id => X.ads.has(id) || X.catAds.has('META|' + id) || !!X.idx.get(adKey_('META', id, '', '', ''));
  const ad = [String(o[14] || '').trim(), String(o[13] || '').trim()].find(id => id && has(id));
  if (ad) return [ad];
  const s = String(o[17] || ''), c = String(o[16] || ''), byName = X.names[norm_(o[12])] || X.names[norm_(o[11])];
  const list = (s && X.sets[s]) || (c && X.camps[c]) || (byName && X.camps[byName]);
  return list ? Array.from(list) : [];
}

/* The Meta ads of the last 60 days (Ads Raw): {idx (Ad Map), catAds, ads (Set), sets / camps: id → Set of ads, names: campaign name → id}. */
function purchAdsIndex_() {
  const X = { idx: adMapIndex_(), catAds: catalogAdIds_(), ads: new Set(), sets: {}, camps: {}, names: {} };
  const put = (m, k, ad) => { (m[k] = m[k] || new Set()).add(ad); };
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, shiftKey_(todayKey_(), -60)).forEach(a => {
    const ad = String(a[8] || '');
    if (a[1] !== 'META' || !ad) return;
    X.ads.add(ad);
    if (a[6]) put(X.sets, String(a[6]), ad);
    if (a[4]) {
      put(X.camps, String(a[4]), ad);
      const n = norm_(a[5]);
      if (n && !X.names[n]) X.names[n] = String(a[4]); // the newest row first: its name wins
    }
  });
  return X;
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
 * Orders: this month's kept orders from one of those ads (purchOrderAds_: the ad, its ad set or its campaign; the order's
 * total as its sales), and the estimate like dupData_: a Meta order from inside the app with no ad of ours known, shared by
 * spend over the Meta ads on its product that day (every Meta ad that day when none was), its part of the total with it.
 */
function purchCamps_(month0, today, X) {
  const running = activeCampaigns_(), prods = new Set(products_().map(p => p.name)), msg = msgAccounts_(), rows = new Map(), adOf = {}, dayAds = {};
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, month0).forEach(a => {
    const d = asKey_(a[0]), ad = String(a[8] || ''), s = num_(a[10]);
    if (a[1] !== 'META' || !ad || d < month0 || d > today) return;
    const cat = X.catAds.has('META|' + ad), m = cat ? null : X.idx.get(adKey_('META', ad, '', '', ''));
    let k = null;
    if (m && prods.has(m.product) && !msg.has(String(a[2]).replace(/^act_/i, ''))) {
      const id = String(a[4] || a[5]);
      k = id + '|' + m.product;
      if (!rows.has(k)) rows.set(k, { id: id, name: String(a[5] || id), product: m.product, running: !!running[id], spend: 0, orders: 0, revenue: 0 });
      rows.get(k).spend += s;
      const r0 = rows.get(k);
      (r0.adSpend = r0.adSpend || {})[ad] = (r0.adSpend[ad] || 0) + s;
      adOf[ad] = k;
    }
    if (s > 0 && a[4]) (dayAds[d] = dayAds[d] || []).push({ k: k, spend: s, product: cat ? APP.CATALOG : m ? m.product : '' });
  });
  if (ss_().getSheetByName(APP.T.ORDERS)) {
    const known = metaIdsOf_();
    recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, month0).forEach(o => {
      const d = asKey_(o[2]);
      if (o[3] !== 'META' || !d || d < month0 || d > today || !orderKept_(o) || outsideMeta_(o, known)) return;
      const ads = purchOrderAds_(o, X), total = num_(o[7]);
      if (ads.length) {
        const ks = Array.from(new Set(ads.map(ad => adOf[ad]).filter(Boolean))).sort((x, y) => rows.get(y).spend - rows.get(x).spend);
        const k = ks.find(x => rows.get(x).product === o[5]) || ks[0];
        if (k) { rows.get(k).orders++; rows.get(k).revenue += total; }
        return;
      }
      if (!metaTrace_(o)) return;
      const list = dayAds[d] || [], same = list.filter(y => y.product && y.product === o[5]), use = same.length ? same : list;
      const tot = use.reduce((t, y) => t + y.spend, 0);
      if (tot > 0) use.forEach(y => { if (!y.k) return; const x = rows.get(y.k), f = y.spend / tot; x.orders += f; x.revenue += f * total; });
    });
  }
  return Array.from(rows.values()).filter(x => x.spend > 0 || x.orders)
    .sort((a, b) => (b.running - a.running) || (b.spend - a.spend) || (b.orders - a.orders));
}

/*
 * [{name, units, own, other, revenue, ownRevenue, spend}] most pieces first: every product that sold this month, and the
 * products in Products that had spend and sold nothing (at the end).
 */
function purchTop_(sales, spend) {
  const prods = new Set(products_().map(p => p.name)), names = new Set(Object.keys(sales.units));
  Object.keys(spend.by).forEach(n => { if (prods.has(n) && spend.by[n] > 0) names.add(n); });
  const v = (k, n) => sales[k][n] || 0;
  return Array.from(names).map(n => ({ name: n, units: v('units', n), own: v('own', n), other: v('other', n), revenue: v('revenue', n),
    ownRevenue: v('ownRevenue', n), spend: spend.by[n] || 0 })).sort((a, b) => (b.units - a.units) || (b.spend - a.spend) || (a.name < b.name ? -1 : 1));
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
  const bg = all.map((r, i) => r.map((v, j) => (i === 0 ? PURCH.DARK : i === 2 ? PURCH.HEAD : i === T ? PURCH.TOTAL
    : i > 2 && i - 3 < t.rows.length && t.cellBg ? t.cellBg(r, j) : null)));
  const fw = all.map((r, i) => r.map((v, j) => (i === 0 || i === 2 || i === T || (i > 2 && i < 3 + t.rows.length && t.bold.indexOf(j) >= 0) ? 'bold' : 'normal')));
  if (after.length) for (let i = T + 1; i < R; i++) fc[i] = fc[i].map(() => PURCH.OFF);
  const rg = sh.getRange(1, 1, R, W);
  rg.setNumberFormats(nf).setValues(all).setFontColors(fc).setBackgrounds(bg).setFontWeights(fw).setVerticalAlignment('middle');
  sh.getRange(1, 1).setFontSize(15);
  sh.getRange(3, 1, 1, W).setWrap(true).setHorizontalAlignment('center');
  (t.center || []).forEach(j => sh.getRange(4, j + 1, Math.max(R - 3, 1), 1).setHorizontalAlignment('center'));
  sh.setRightToLeft(true);
  sh.setFrozenRows(3);
  t.widths.forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setRowHeight(1, 34);
  return { sh: sh, last: 3 + t.rows.length };
}

/*
 * The variants tab (1.125.0): a search box on top (row 3), the table under it (from row 5) a FILTER of the rows written in
 * a hidden tab, so what's typed shows at once with no script. Empty box: every row. A product's name or part of it, any
 * case; several with a comma (, or ،) or a new line between them. What's typed stays through every update. The slicer of
 * 1.123–1.124 goes.
 */
function purchVarsTab_(book, t) {
  const W = 4, n = t.rows.length;
  let sh = book.getSheetByName(PURCH.VARS);
  if (!sh) sh = book.insertSheet(PURCH.VARS, Math.min(2, book.getSheets().length));
  let ds = book.getSheetByName(PURCH.VDATA);
  if (!ds) ds = book.insertSheet(PURCH.VDATA, book.getSheets().length);

  // The rows, in the hidden tab.
  const data = [['المنتج', 'اللون / النوع', 'القطع', 'الستوك']].concat(t.rows);
  if (data.length > ds.getMaxRows()) ds.insertRowsAfter(ds.getMaxRows(), data.length - ds.getMaxRows());
  ds.getRange(1, 1, Math.max(ds.getLastRow(), data.length), W).clearContent();
  ds.getRange(1, 1, data.length, W).setNumberFormats(data.map((r, i) => (i ? ['@', '@', '0', '0'] : ['@', '@', '@', '@']))).setValues(data);
  try { if (!ds.isSheetHidden()) ds.hideSheet(); } catch (e) { /* مش مهم */ }

  // The tab: what's in the search box now, then everything again.
  const typed = String(sh.getRange(3, 1).getValue()) === PURCH.SEARCH ? String(sh.getRange(3, 2).getValue()) : '';
  try { (sh.getSlicers ? sh.getSlicers() : []).forEach(x => x.remove()); } catch (e) { console.error('purchasing slicer: ' + errText_(e)); }
  const R = 4 + Math.max(n, 1), old = Math.max(sh.getLastRow(), R), oldW = Math.max(sh.getLastColumn(), W);
  if (R > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), R - sh.getMaxRows());
  sh.getRange(1, 1, old, oldW).breakApart().clearContent().clearFormat();
  sh.setConditionalFormatRules([]);
  const head = [[t.title, '', '', ''], [t.note, '', '', ''], [PURCH.SEARCH, typed, '', 'مثال: concealer, lip'],
    ['المنتج', 'اللون / النوع', 'القطع المتباعة الشهر ده', 'الستوك دلوقتي']];
  sh.getRange(1, 1, 4, W).setNumberFormat('@').setValues(head).setVerticalAlignment('middle');
  sh.getRange(1, 1, 1, W).setBackground(PURCH.DARK).setFontColor('#ffffff').setFontWeight('bold');
  sh.getRange(1, 1).setFontSize(15);
  sh.getRange(2, 1, 1, W).setFontColor(PURCH.OFF);
  sh.getRange(3, 1).setFontWeight('bold').setFontSize(12);
  sh.getRange(3, 2, 1, 2).merge().setBackground(PURCH.BOX).setFontWeight('bold').setFontSize(12)
    .setBorder(true, true, true, true, null, null, '#f59e0b', (SpreadsheetApp.BorderStyle || {}).SOLID_MEDIUM);
  sh.getRange(3, 4).setFontColor(PURCH.OFF);
  sh.getRange(4, 1, 1, W).setBackground(PURCH.HEAD).setFontWeight('bold').setWrap(true).setHorizontalAlignment('center');

  // The table: the rows of the products in the box.
  sh.getRange(5, 1, Math.max(n, 1), W).setVerticalAlignment('middle');
  sh.getRange(5, 3, Math.max(n, 1), 2).setNumberFormat(PURCH.COUNT); // not A5: a formula in a text (@) cell stays text
  sh.getRange(5, 1, Math.max(n, 1), 1).setFontWeight('bold');
  sh.getRange(5, 3, Math.max(n, 1), 1).setFontWeight('bold');
  if (n) {
    sh.getRange(5, 1).setFormula(purchSearchFormula_(n));
    sh.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(ISNUMBER($D5),$D5=0)')
      .setFontColor(PURCH.RED).setRanges([sh.getRange(5, 4, n, 1)]).build()]);
  } else sh.getRange(5, 1).setValue(t.empty);
  sh.setRightToLeft(true);
  sh.setFrozenRows(4);
  [300, 220, 150, 160].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.setRowHeight(1, 34);
  sh.setRowHeight(3, 36);
  return sh;
}

/*
 * The table's formula: every row when the box (B3) is empty; else the rows whose product has one of the words typed (split
 * on , ، or a new line, each trimmed, any case: SEARCH), or a line that says none.
 */
function purchSearchFormula_(n) {
  const tab = "'" + PURCH.VDATA + "'!", rows = tab + 'A2:D' + (n + 1), names = tab + 'A2:A' + (n + 1);
  const words = 'TRIM(SPLIT($B$3, ",،" & CHAR(10)))';
  return '=IF(LEN(TRIM($B$3))=0, FILTER(' + rows + ', ' + names + '<>""), IFERROR(FILTER(' + rows + ', BYROW(' + names +
    ', LAMBDA(x, SUMPRODUCT((' + words + '<>"")*ISNUMBER(SEARCH(' + words + ', x)))>0))), "' + PURCH.NONE + '"))';
}
