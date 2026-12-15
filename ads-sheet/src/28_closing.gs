/*
 * Tab "Closing" = the month's closing, laid out like House of Beauty's "Weekly & Monthly": a band per week (1–7, 8–14,
 * 15–21, 22 to the month's end), a yellow header row, a row per day, a WEEK TOTAL row, and MONTH TOTAL at the bottom.
 * Always the current month: on the first update after the month ended (and after the daily run re-pulled its last days),
 * the month that ended is copied into its own tab "<Month yyyy> Archive" (CLOSING.ARCHIVE_SUFFIX), and the Closing tab
 * starts the new month. While the month is one of the 3 Actual ROAS shows, its archive is written again once a day (and
 * after spend was pulled again), so both tabs always show the same numbers; after that it stays as it is. Any ended month
 * can be (re)archived from the menu.
 *
 * Columns: TOTAL SPEND (Meta + TikTok, Daily Log), TOTAL ORDERS (every store order but the outside account's, as GRAND TOTAL
 * in Today), ROAS (the orders' totals as made, after discounts with shipping, ÷ spend = Shopify ROAS), ACTUAL ROAS (delivered sales ÷ spend), AOV (like Shopify's: the orders' products after their
 * discounts, no shipping, after the order's edits ÷ the orders read for it), GROSS SALES (the orders' products at their price
 * before discounts, no shipping, after the order's edits (a piece added counts, one taken off or swapped doesn't), on the day the
 * order was made; cancellations and returns don't change it: 32_shopify_orders.gs), NET SALES (the Total sales card without shipping: Shopify's total_sales of the
 * day − its shipping_charges, refreshShopNet_ in 30_shopify_tab.gs; every store order, after that day's returns), REVENUE (delivered orders only, what was
 * collected), NET PROFIT (1.107.0: what's really left after everything, closingProfit_), TOTAL UNITS, UPO (units ÷ orders), TOTAL ORDERS again (next to the status columns), CANCEL RATE (cancelled before
 * shipping ÷ the orders), CONFIRMATION RATE (shipped ÷ the orders), IN SHIPPING (shipped, not delivered or back yet), DELIVERY RATE
 * (delivered ÷ shipped), DELIVERED, OVERALL DELIVERY RATE (delivered ÷ the orders), CPL (spend ÷ orders), CPO (spend ÷ delivered),
 * CROSS-SELL REVENUE (what was added to delivered orders after they were placed). The rates of a week or month count only
 * the orders of the days that have a status (knownOrders).
 * Where each order stands comes from 19_order_status.gs (read from Shopify up to ORDER_STATUS_AT): later days show those
 * columns empty, and ACTUAL ROAS / CPO of a week or month use only the spend of the days that have them.
 *
 * NET PROFIT = what the day's orders leave (43_unit_econ.gs, econLeft_: a delivered one what it left after its goods,
 * shipping and packaging, a returned one − its return fee, a cancelled one 0, one still open as likely as the store's rates
 * say) − the spend (with costs.ad_tax_pct) − the day's share of the fixed costs (costs.fixed_month ÷ the month's days, so
 * the month's total takes them all). Green when ≥ 0, red under. Empty without the costs tab (econStore_).
 *
 * Next to it, on the same rows (one empty column in between), a table of its own: ROAS BREAKDOWN (CLOSING.SIDE), the
 * same day's ROAS split by where the orders came from. ROAS = the orders' totals as made (like ROAS in the table) ÷ spend.
 *  - ADS TOTAL: META (CONVERSION) + TIKTOK together, without the messages account: their spend, orders and ROAS.
 *  - META (CONVERSION): spend of every Meta account but the messages ones; orders = Meta ads + DIRECT (like META TOTAL in Today).
 *  - MESSAGES: spend of the messages accounts (accounts.messages_only, from Ads Raw); orders = the MANUAL (draft) ones.
 *  - TIKTOK: TikTok's spend and orders.
 *  - ORGANIC: no spend, so orders only: the link in bio (BIO), Google search (GOOGLE) and the ones with no source at all.
 * The part's name sits in the week's band, over its columns; the yellow row has SPEND / ORDERS / ROAS.
 */
const CLOSING = {
  ARCHIVE_SUFFIX: ' Archive', ARCHIVE_KEY: 'CLOSING_ARCHIVED', ARCHIVE_TAB: '#6b7280',
  // Archives still in Actual ROAS (the FUNNEL.MONTHS months before this one): written again once a day, and right after
  // spend was pulled again (DIRTY_KEY, from backfillStep), so they always show the same numbers as Actual ROAS.
  REFRESH_KEY: 'CLOSING_ARCHIVE_REFRESHED', DIRTY_KEY: 'CLOSING_ARCHIVE_DIRTY',
  // The archives already written for a stamp not finished yet: one run may not have time for all of them.
  PART_KEY: 'CLOSING_ARCHIVE_PART',
  DARK: '#1f2937', WEEK: '#dbe8fb', HEAD: '#fff200', TOTAL: '#e0e0e0', ACTUAL: '#e2f0d9', TODAY: '#fff7d6', SOFT: '#4b5563',
  /* [header, value(t), number format, tinted (delivered / actual numbers), its own color by value (optional)] */
  COLS: [
    ['TOTAL SPEND', t => round2_(t.spend), '#,##0', false],
    ['TOTAL ORDERS', t => t.orders, '#,##0', false],
    ['ROAS', t => ratioOrBlank_(t.sales, t.spend, 2), '0.00"x"', false],
    // ACTUAL ROAS and CPO: the mature days only (closing.mature_days or more ago, matureDay_), so days still shipping don't pull them down.
    ['ACTUAL ROAS', t => (t.matureSpend > 0 ? ratioOrBlank_(t.matureRevenue, t.matureSpend, 2) : ''), '0.00"x"', true],
    ['AOV', t => (t.netN > 0 ? ratioOrBlank_(t.net, t.netN, 0) : ''), '#,##0', false], // products after discounts and the order's edits ÷ the orders that have it
    // Every order of the day has it (read from Shopify), else empty rather than too small.
    ['GROSS SALES', t => (t.orders > 0 && t.grossN === t.orders ? round2_(t.gross) : ''), '#,##0', false],
    // Total sales − shipping from Shopify, for every day counted, else empty rather than too small.
    ['NET SALES', t => (t.shopN > 0 && !t.shopMiss ? round2_(t.shop) : ''), '#,##0', false],
    ['REVENUE', t => (t.known ? round2_(t.revenue) : ''), '#,##0', true],
    ['NET PROFIT', t => (t.profitN > 0 ? Math.round(t.profit - t.fixed) : ''), '#,##0;-#,##0', false, v => (v === '' ? null : v >= 0 ? '#b7e1cd' : '#f4c7c3')],
    ['TOTAL UNITS', t => t.units, '#,##0', false],
    ['UPO', t => ratioOrBlank_(t.units, t.orders, 2), '0.00', false],
    ['TOTAL ORDERS', t => t.orders, '#,##0', false],
    ['CANCEL RATE', t => (t.known ? ratioOrBlank_(t.cancelled, t.knownOrders, 4) : ''), '0.0%', true],
    ['CONFIRMATION RATE', t => (t.known ? ratioOrBlank_(t.confirmed, t.knownOrders, 4) : ''), '0.0%', true],
    ['IN SHIPPING', t => (t.known ? t.shipping : ''), '#,##0', true],
    ['DELIVERY RATE', t => (t.known ? ratioOrBlank_(t.delivered, t.confirmed, 4) : ''), '0.0%', true], // of the shipped ones
    ['DELIVERED ORDERS', t => (t.known ? t.delivered : ''), '#,##0', true],
    ['OVERALL DELIVERY RATE', t => (t.known ? ratioOrBlank_(t.delivered, t.knownOrders, 4) : ''), '0.0%', true], // of all the orders
    ['CPL', t => ratioOrBlank_(t.spend, t.orders, 0), '#,##0', false],
    ['CPO', t => (t.matureSpend > 0 ? ratioOrBlank_(t.matureSpend, t.matureDelivered, 0) : ''), '#,##0', true],
    ['CROSS-SELL REVENUE', t => (t.known ? round2_(t.cross) : ''), '#,##0', true]
  ],
  /* ROAS BREAKDOWN, next to the table: [part, its color, [[header, value(t), number format]]] */
  SIDE_TITLE: 'ROAS BREAKDOWN',
  SIDE: [
    ['ADS TOTAL (META + TIKTOK, NO MESSAGES)', '#374151', [
      ['TOTAL SPEND', t => round2_(t.metaSpend + t.ttSpend), '#,##0'],
      ['TOTAL ORDERS', t => t.metaOrders + t.ttOrders, '#,##0'],
      ['ROAS', t => ratioOrBlank_(t.metaSales + t.ttSales, t.metaSpend + t.ttSpend, 2), '0.00"x"']]],
    ['META (CONVERSION)', '#1d4ed8', [
      ['SPEND', t => round2_(t.metaSpend), '#,##0'], ['ORDERS', t => t.metaOrders, '#,##0'], ['ROAS', t => ratioOrBlank_(t.metaSales, t.metaSpend, 2), '0.00"x"']]],
    // From 1.118.0: the messages account (accounts.messages_only, Chance 26) shows its spend only: no orders and no ROAS,
    // until the chats' orders are tracked (like MESSAGES in Today). The MANUAL (draft) orders have a part of their own.
    ['MESSAGES (SPEND ONLY)', '#7c3aed', [['SPEND', t => round2_(t.msgSpend), '#,##0']]],
    ['TIKTOK', '#111111', [
      ['SPEND', t => round2_(t.ttSpend), '#,##0'], ['ORDERS', t => t.ttOrders, '#,##0'], ['ROAS', t => ratioOrBlank_(t.ttSales, t.ttSpend, 2), '0.00"x"']]],
    ['MANUAL (DRAFT)', '#a16207', [['ORDERS', t => t.msgOrders, '#,##0']]],
    ['ORGANIC', '#15803d', [['ORDERS', t => t.orgOrders, '#,##0']]],
    // From 1.117.0: orders with no trace of an ad (DIRECT) apart, not in META.
    ['DIRECT (NO TRACE)', '#6b7280', [['ORDERS', t => t.dirOrders, '#,##0']]]
  ]
};
/* The days old enough for ACTUAL ROAS and CPO (closing.mature_days, 7 by default), and the newest such day (never after the statuses). */
function matureDays_() { const n = cfgNum_('closing.mature_days'); return n === null || n < 0 ? 7 : Math.round(n); }
/* The last mature day: its status was read N days or more after it (orderStatusDay_ = the last day the read covers). */
function matureDay_() { return shiftKey_(orderStatusDay_(), -matureDays_()); }
/* The side table's columns, one after the other: [header, value(t), number format, part's name]. */
function closingSideCols_() { return [].concat.apply([], CLOSING.SIDE.map(s => s[2].map(c => [c[0], c[1], c[2], s[0]]))); }
/* The whole page's width: the table, an empty column, ROAS BREAKDOWN. */
function closingWidth_() { return 1 + CLOSING.COLS.length + 1 + closingSideCols_().length; }
/* Where a store order counts in ROAS BREAKDOWN. */
function closingChannel_(platform) {
  return platform === 'META' ? 'meta' : platform === 'TIKTOK' ? 'tt' : platform === APP.MANUAL ? 'msg' : platform === APP.DIRECT ? 'dir' : 'org';
}

function closingDays_(month) { const p = month.split('-').map(Number); return new Date(Date.UTC(p[0], p[1], 0)).getUTCDate(); }
function closingKey_(month, d) { return month + '-' + String(d).padStart(2, '0'); }
function closingPrevMonth_(month) { return shiftKey_(month + '-01', -1).slice(0, 7); }
function closingMonthName_(month) {
  const p = month.split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, 15, 12)), 'UTC', 'MMMM yyyy');
}
function closingArchiveName_(month) { return closingMonthName_(month) + CLOSING.ARCHIVE_SUFFIX; }
function closingZero_() {
  return { spend: 0, knownSpend: 0, orders: 0, knownOrders: 0, sales: 0, gross: 0, grossN: 0, net: 0, netN: 0, shop: 0, shopN: 0, shopMiss: 0, units: 0, cancelled: 0, confirmed: 0, returned: 0,
    shipping: 0, delivered: 0, revenue: 0, cross: 0, known: false, matureSpend: 0, matureRevenue: 0, matureDelivered: 0,
    metaSpend: 0, metaOrders: 0, metaSales: 0, ttSpend: 0, ttOrders: 0, ttSales: 0, msgSpend: 0, msgOrders: 0, msgSales: 0, orgOrders: 0, orgSales: 0, dirOrders: 0, dirSales: 0,
    profit: 0, profitN: 0, fixed: 0 };
}
function closingAdd_(into, x) { Object.keys(into).forEach(k => { if (k === 'known') into.known = into.known || x.known; else into[k] += x[k]; }); return into; }

/*
 * The business's numbers day by day, {day: totals}, from `from` to `to`: the one place Closing, its archives and the
 * whole-business section of Actual ROAS take them from, so they can't differ. Spend from Daily Log (every platform).
 * Orders from Orders Raw: every store order but the outside account's (META OUT), as GRAND TOTAL. Units: from Shopify
 * (19_order_status.gs) when it has the order, else the order's product lines. Status numbers only for days up to ORDER_STATUS_DAY.
 */
function closingData_(month) { return bizDays_(month + '-01', closingKey_(month, closingDays_(month)), true); }
/* withProfit: each day's profit before the fixed costs too (profit, profitN = 1: NET PROFIT), when the costs tab is there. */
function bizDays_(from, to, withProfit) {
  const days = {};
  const day = k => days[k] || (days[k] = closingZero_());
  dailyRows_().forEach(r => {
    if (r[0] < from || r[0] > to || r[1] === APP.META_OUT) return;
    const t = day(r[0]), s = num_(r[3]);
    t.spend += s;
    if (r[1] === 'META') t.metaSpend += s; else if (r[1] === 'TIKTOK') t.ttSpend += s;
  });
  // The messages accounts' spend (from Ads Raw, where Daily Log comes from): out of META, in MESSAGES.
  const ads = rawRows_(APP.T.ADS, ADS_HEADERS.length), msg = msgAccounts_();
  if (msg.size) ads.forEach(a => {
    const d = asKey_(a[0]);
    if (a[1] !== 'META' || !d || d < from || d > to || !msg.has(String(a[2]).replace(/^act_/i, '').trim())) return;
    const t = day(d), s = num_(a[10]);
    t.msgSpend += s; t.metaSpend -= s;
  });
  const known = metaIdsOf_(ads), gross = grossSalesMap_(), net = grossSalesMap_(true), econ = withProfit ? closingEcon_() : null;
  recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, from).forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < from || d > to || outsideMeta_(o, known)) return;
    const t = day(d), st = orderStatus_(o[0]);
    t.orders++; t.sales += num_(o[7]);
    if (econ) { const x = econOrder_(o); if (x) t.profit += econLeft_(x, econ.ref); }
    if (gross.has(String(o[0]))) { t.gross += gross.get(String(o[0])); t.grossN++; }
    if (net.has(String(o[0]))) { t.net += net.get(String(o[0])); t.netN++; }
    const ch = closingChannel_(o[3]);
    t[ch + 'Orders']++; t[ch + 'Sales'] += num_(o[7]);
    t.units += st && st.units ? st.units : (lineItems_(o[6]).reduce((a, i) => a + i.qty, 0) || 1);
    if (!st) return;
    if (st.code === 'C') t.cancelled++;
    if ('RDS'.indexOf(st.code) >= 0) t.confirmed++;
    if (st.code === 'R') t.returned++;
    if (st.code === 'S') t.shipping++;
    if (st.code === 'D') { t.delivered++; t.revenue += st.revenue === null || st.revenue === undefined ? num_(o[7]) : st.revenue; t.cross += st.cross || 0; }
  });
  Object.keys(days).forEach(k => { if (k <= orderStatusDay_()) { days[k].known = true; days[k].knownSpend = days[k].spend; days[k].knownOrders = days[k].orders; } });
  const mature = matureDay_();
  Object.keys(days).forEach(k => { if (k <= mature) { const x = days[k]; x.matureSpend = x.spend; x.matureRevenue = x.revenue; x.matureDelivered = x.delivered; } });
  if (econ) Object.keys(days).forEach(k => { days[k].profit -= days[k].spend * (1 + taxRate_()); days[k].profitN = 1; });
  return days;
}
/* What NET PROFIT needs: {ref (the whole store's rates, for an order still open)}, or null without the costs tab. */
function closingEcon_() {
  try { return econStore_().ok ? { ref: econRefOf_('', '', '') } : null; } catch (e) { console.error('closing econ: ' + errText_(e)); return null; }
}

/* The weeks like House of Beauty: 1–7, 8–14, 15–21, then 22 to the month's end. */
function closingWeeks_(month) { return [[1, 7], [8, 14], [15, 21], [22, closingDays_(month)]]; }

/* Draws a month (Closing or an archive) on grid g. today: days after it stay empty (the current month). */
function closingGrid_(month, title, note, today, updated) {
  const C = CLOSING, g = todayGrid_(), W = 1 + C.COLS.length, data = closingData_(month), all = closingZero_(), shop = shopNetDays_();
  const fixDay = closingEcon_() ? econFixMonth_() / closingDays_(month) : null; // NET PROFIT: each day's share of the fixed costs
  const SC = W + 2, side = closingSideCols_(); // ROAS BREAKDOWN: from column SC, one empty column after the table
  g.width = closingWidth_();
  const band = (r, text, bg, fc) => { g.set(r, 1, text, { bg: bg, fc: fc, b: 'bold', al: 'center' }); g.fill(r, 2, W - 1, { bg: bg }); g.merge(r, 1, 1, W); };
  band(1, title, C.DARK, '#ffffff');
  g.set(2, 1, 'الشهر', { b: 'bold' });
  g.set(2, 2, closingMonthName_(month), { b: 'bold', al: 'center' });
  g.merge(2, 2, 1, 2);
  g.set(2, 4, updated ? 'آخر تحديث' : '', { b: 'bold', al: 'right' });
  g.set(2, 5, updated, { al: 'center' });
  g.merge(2, 5, 1, 2);
  g.set(2, 7, note, { fc: C.SOFT });
  g.merge(2, 7, 1, W - 6);
  g.set(3, 1, 'TOTAL ORDERS = كل أوردرات شوبيفاي (ماعدا الأكاونت اللي مش معانا)، ومتكرر قبل النسب عشان المقارنة. ' +
    'ROAS = إجمالي كل الأوردرات وقت ما اتعملت (بعد الخصم ومعاه الشحن) ÷ الصرف، و AOV = المنتجات بعد الخصم ومن غير الشحن، بعد تعديلات الأوردر ÷ الأوردرات اللي اتقرت. ' +
    'GROSS SALES = المنتجات بسعرها قبل الخصم ومن غير الشحن، بعد أي تعديل على الأوردر (المنتج اللي اتزود بيتحسب، واللي اتشال أو اتبدل لأ)، في يوم الأوردر. الإلغاء والمرتجع مابيغيروهوش (فاضي لحد ما يتقري من شوبيفاي). ' +
    'NET SALES = Total sales بتاع شوبيفاي (زي الكارت في Today) من غير الشحن: كل أوردرات المتجر، ومتشال منها المرتجعات والإلغاء اللي اتسجلوا في اليوم ده. ' +
    'CANCEL RATE = اللي اتلغى قبل الشحن ÷ TOTAL ORDERS. CONFIRMATION RATE = اللي اتشحن ÷ TOTAL ORDERS. IN SHIPPING = اتشحن ولسه في الشحن (مااتسلمش ومارجعش). ' +
    'DELIVERY RATE = المتسلم ÷ اللي اتشحن (بتعلى لما الشحنات توصل). DELIVERED = اتسلم واتحصّل. OVERALL DELIVERY RATE = المتسلم ÷ TOTAL ORDERS. ' +
    'نسب الأسبوع والشهر على أوردرات الأيام اللي ليها حالة بس. REVENUE = مبيعات المتسلم بس، و ACTUAL ROAS = REVENUE ÷ الصرف، و CPO = الصرف ÷ المتسلم، والاتنين على الأيام اللي عدّى عليها ' + matureDays_() + ' أيام بس (لحد ' + matureDay_() + ')، عشان الأيام اللي أوردراتها لسه في الشحن ماتنزلش الرقم. ' +
    'NET PROFIT = صافي الربح بعد كل حاجة: اللي سابته الأوردرات (المتسلم بعد البضاعة والشحن والتغليف، والمرتجع بيخسر رسوم رجوعه، والملغي صفر، واللي لسه مفتوح على نسب تسليم المتجر) ' +
    '− الصرف − نصيب اليوم من المصاريف الثابتة (costs.fixed_month ÷ أيام الشهر). أخضر = كسبان، أحمر = خسران. ' +
    'UPO = القطع ÷ الأوردرات. CPL = الصرف ÷ كل الأوردرات. CROSS-SELL REVENUE = اللي اتزود على الأوردرات المتسلمة بعد ما اتعملت (جوه REVENUE). ' +
    'حالة الأوردرات من شوبيفاي لحد ' + orderStatusAt_() + '، والأيام اللي بعدها أعمدة الحالة فيها فاضية لحد التحديث الجاي.', { fc: C.SOFT });
  g.merge(3, 1, 1, W);
  g.set(1, SC, C.SIDE_TITLE, { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, SC + 1, side.length - 1, { bg: C.DARK });
  g.merge(1, SC, 1, side.length);
  g.set(3, SC, 'الرؤاس متقسم على المصدر. ROAS = إجمالي الأوردرات وقت ما اتعملت (زي ROAS في الجدول) ÷ الصرف. ' +
    'ADS TOTAL = META (CONVERSION) + TIKTOK مع بعض، من غير حساب المسجات وأوردراته المانيول. META (CONVERSION) = كل حسابات Meta ماعدا حساب المسجات، ' +
    'وأوردراتها من إعلانات Meta و DIRECT (زي META TOTAL في Today). MESSAGES = صرف حساب المسجات والأوردرات المانيول. ' +
    'ORGANIC = مفيش صرف: عدد الأوردرات من لينك البايو وجوجل واللي من غير مصدر.', { fc: C.SOFT });
  g.merge(3, SC, 1, side.length);
  let r = 5;
  const line = (label, t, style, tint) => {
    g.set(r, 1, label, Object.assign({ al: 'center' }, style));
    C.COLS.forEach((c, i) => {
      const v = t ? c[1](t) : '', own = c[4] ? c[4](v) : null;
      g.set(r, 2 + i, v, Object.assign({ nf: c[2], al: 'center' }, style, tint && c[3] && !style.bg ? { bg: C.ACTUAL } : {}, own ? { bg: own, b: 'bold', fc: '#000000' } : {}));
    });
    side.forEach((c, i) => g.set(r, SC + i, t ? c[1](t) : '', Object.assign({ nf: c[2], al: 'center' }, style)));
    r++;
  };
  closingWeeks_(month).forEach((w, i) => {
    const sum = closingZero_(), p = month.split('-').map(Number);
    band(r, 'WEEK ' + (i + 1) + '   (' + w[0] + ' – ' + w[1] + ' ' + closingMonthName_(month).split(' ')[0] + ')', C.WEEK, '#000000');
    let col = SC;
    C.SIDE.forEach(s => {
      g.set(r, col, s[0], { bg: s[1], fc: '#ffffff', b: 'bold', al: 'center' });
      g.fill(r, col + 1, s[2].length - 1, { bg: s[1] });
      if (s[2].length > 1) g.merge(r, col, 1, s[2].length);
      col += s[2].length;
    });
    r++;
    ['DATE'].concat(C.COLS.map(c => c[0])).forEach((h, j) => g.set(r, 1 + j, h, { bg: C.HEAD, b: 'bold', al: 'center' }));
    side.forEach((c, j) => g.set(r, SC + j, c[0], { bg: C.HEAD, b: 'bold', al: 'center' }));
    r++;
    for (let d = w[0]; d <= w[1]; d++) {
      const k = closingKey_(month, d), label = Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, d, 12)), 'UTC', 'EEE dd-MMM');
      if (today && k > today) { line(label, null, { fc: '#9ca3af' }, false); continue; }
      const t = data[k] || closingZero_();
      if (k <= orderStatusDay_()) { t.known = true; t.knownOrders = t.orders; }
      if (fixDay !== null) { t.fixed = fixDay; t.profitN = 1; }
      if (typeof shop[k] === 'number') { t.shop = shop[k]; t.shopN = 1; } else t.shopMiss = 1;
      closingAdd_(sum, t);
      line(label, t, today && k === today ? { bg: C.TODAY, b: 'bold' } : {}, true);
    }
    closingAdd_(all, sum);
    line('WEEK ' + (i + 1) + ' TOTAL', today && closingKey_(month, w[0]) > today ? null : sum, { bg: C.TOTAL, b: 'bold' }, false);
    r++;
  });
  line('MONTH TOTAL', all, { bg: C.DARK, fc: '#ffffff', b: 'bold' }, false);
  return { g: g, total: all };
}

/* Column widths, wrap and frozen rows, after a redraw. */
function closingLook_(sh) {
  const T = 1 + CLOSING.COLS.length, W = closingWidth_(), extra = sh.getLastColumn() - W;
  // Columns to the right of the page (left from an older, wider Closing) are emptied.
  if (extra > 0) sh.getRange(1, W + 1, sh.getMaxRows(), extra).breakApart().clear();
  sh.setFrozenRows(2);
  sh.setColumnWidth(1, 120);
  for (let c = 2; c <= T; c++) sh.setColumnWidth(c, 100);
  sh.setColumnWidth(T + 1, 24); // the empty column between the two tables
  for (let c = T + 2; c <= W; c++) sh.setColumnWidth(c, 90);
  sh.getRange(3, 1, 1, W).setWrap(true).setVerticalAlignment('middle');
  sh.setRowHeight(3, 64);
  const last = sh.getLastRow();
  if (last >= 5) sh.getRange(5, 2, last - 4, 1).getValues().forEach((x, i) => { // column B read once, not cell by cell
    if (x[0] === 'TOTAL SPEND') sh.getRange(5 + i, 1, 1, W).setWrap(true).setVerticalAlignment('middle');
  });
}

function writeClosing_() {
  const today = todayKey_(), month = today.slice(0, 7), sh = ensureTab_(APP.T.CLOSING);
  const archived = PropertiesService.getDocumentProperties().getProperty(CLOSING.ARCHIVE_KEY) || '';
  const note = 'بيتحدث لوحده. الشهر ده بس؛ أول ما الشهر يخلص بيتنقل بأرقامه لتاب لوحده' +
    (archived ? ' (آخر واحد: ' + closingArchiveName_(archived) + ')' : ' (مثلًا ' + closingArchiveName_(closingPrevMonth_(month)) + ')') +
    '، والتاب دي بتبدأ الشهر الجديد من الأول.';
  const res = closingGrid_(month, (cfgStr_('business.name') || 'ADS').toUpperCase() + ' — WEEKLY & MONTHLY CLOSING', note, today, nowText_());
  res.g.live = [[2, 5]];
  writeGrid_(sh, res.g);
  if (res.g.looked || sh.getLastColumn() > closingWidth_()) closingLook_(sh); // the fixed look: once a day, or when the page moved
  try { autoArchiveClosing_(today); refreshArchives_(today); } catch (e) { setStatus_('CLOSING_ARCHIVE', '✗ ' + errText_(e)); }
}

/*
 * The archives of the months Actual ROAS still shows, written again with today's numbers: once a day, and right after
 * spend was pulled again. Only a month the sheet has spend for from its first day (spendFrom_), so an archive never loses
 * spend the sheet no longer has. Returns the months written.
 */
function refreshArchives_(today) {
  const props = PropertiesService.getDocumentProperties();
  // The columns are part of the stamp: a new layout (new code pasted) rewrites the archives on the next update, not tomorrow.
  const stamp = today + '|' + CLOSING.COLS.map(c => c[0]).join(',') + '|' + closingSideCols_().map(c => c[3] + ' ' + c[0]).join(',');
  if (!props.getProperty(CLOSING.DIRTY_KEY) && props.getProperty(CLOSING.REFRESH_KEY) === stamp) return [];
  // One archive at a time, while the run has time (timeLeft_), and each one is remembered (PART_KEY): a run Apps Script
  // stopped half way used to start them all over again in every update, and nothing after Closing got drawn.
  const part = JSON.parse(props.getProperty(CLOSING.PART_KEY) || 'null'), before = part && part.stamp === stamp ? part.months : [];
  const from = spendFrom_(), done = [];
  let m = today.slice(0, 7), left = false;
  for (let i = 0; i < FUNNEL.MONTHS; i++) {
    m = closingPrevMonth_(m);
    if (!from || m + '-01' < from || !ss_().getSheetByName(closingArchiveName_(m)) || before.indexOf(m) >= 0) continue;
    if (!timeLeft_()) { left = true; continue; }
    archiveClosing_(m); done.push(m);
    props.setProperty(CLOSING.PART_KEY, JSON.stringify({ stamp: stamp, months: before.concat(done) }));
  }
  if (left) return done; // the rest in the next update
  props.setProperty(CLOSING.REFRESH_KEY, stamp);
  props.deleteProperty(CLOSING.DIRTY_KEY);
  props.deleteProperty(CLOSING.PART_KEY);
  return done;
}

/*
 * The month that ended → its archive tab, once: after the daily run re-pulled that month's last day (SYNCED_THROUGH).
 * Returns the tab name, or '' when there's nothing to do.
 */
function autoArchiveClosing_(today) {
  const props = PropertiesService.getDocumentProperties(), prev = closingPrevMonth_(today.slice(0, 7));
  if ((props.getProperty(CLOSING.ARCHIVE_KEY) || '') >= prev) return '';
  const through = asKey_(props.getProperty('SYNCED_THROUGH') || '');
  if (!through || through < closingKey_(prev, closingDays_(prev))) return '';
  const name = archiveClosing_(prev).name;
  props.setProperty(CLOSING.ARCHIVE_KEY, prev);
  setStatus_('CLOSING_ARCHIVE', '✓ ' + name);
  return name;
}

/* Writes (or rewrites) the archive tab of an ended month, right after the Closing tab, with today's numbers. */
function archiveClosing_(month) {
  const ss = ss_(), name = closingArchiveName_(month);
  let sh = ss.getSheetByName(name);
  if (!sh) {
    const at = ss.getSheets().findIndex(s => s.getName() === APP.T.CLOSING);
    sh = at >= 0 ? ss.insertSheet(name, at + 1) : ss.insertSheet(name);
  }
  const res = closingGrid_(month, (cfgStr_('business.name') || 'ADS').toUpperCase() + ' — CLOSING ARCHIVE | ' + closingMonthName_(month) +
    ' | آخر تحديث ' + nowText_(), 'بيتكتب تاني لوحده مرة في اليوم، وبعد أي صرف اتسحب تاني، طول ما الشهر ده في تاب Actual ROAS ' +
    '(آخر 3 شهور)، فأرقامه هي هي أرقام Actual ROAS. بعد كده بيثبت. عشان يتكتب تاني بإيدك: المنيو ← 🗄 أرشيف Closing لشهر خلص.', '', '');
  writeGrid_(sh, res.g);
  closingLook_(sh);
  sh.setTabColor(CLOSING.ARCHIVE_TAB);
  // A warning only if someone types in it (the code writes as usual). An existing protection is kept.
  if (!sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) sh.protect().setDescription('أرشيف ' + closingMonthName_(month)).setWarningOnly(true);
  return { name: name, sheet: sh, total: res.total };
}

/* Menu: archive an ended month (empty = last month). */
function archiveClosingMonth() {
  const ui = SpreadsheetApp.getUi(), current = todayKey_().slice(0, 7), last = closingPrevMonth_(current);
  const answer = ui.prompt('🗄 أرشيف Closing لشهر خلص', 'سيبها فاضية ودوس OK للشهر اللي فات (' + last + ').\n' +
    'أو اكتب شهر تاني خلص بالشكل ده: ' + closingPrevMonth_(last), ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  const typed = String(answer.getResponseText() || '').trim(), m = typed.match(/^(\d{4})[-/](\d{1,2})$/);
  const month = !typed ? last : (m && +m[2] >= 1 && +m[2] <= 12 ? m[1] + '-' + String(+m[2]).padStart(2, '0') : '');
  if (!month || month >= current) { alert_('اكتب شهر خلص بالشكل ده: ' + last); return; }
  try {
    const r = withLock_(() => archiveClosing_(month));
    const props = PropertiesService.getDocumentProperties();
    if (month > (props.getProperty(CLOSING.ARCHIVE_KEY) || '')) props.setProperty(CLOSING.ARCHIVE_KEY, month);
    try { ss_().setActiveSheet(r.sheet); } catch (ignored) { /* مش مهم */ }
    alert_('الأرشيف جاهز ✅ تاب "' + r.name + '"\nالصرف ' + Math.round(r.total.spend).toLocaleString('en-US') + ' | الأوردرات ' + r.total.orders +
      ' | المتسلم ' + r.total.delivered + ' | REVENUE ' + Math.round(r.total.revenue).toLocaleString('en-US'));
  } catch (e) { alert_('الأرشيف مااتعملش:\n' + errText_(e)); }
}
