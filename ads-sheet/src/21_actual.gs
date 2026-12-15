/*
 * Tab "Actual ROAS": the same sections as the Daily Account Funnel (the whole business first, then each account; this month,
 * each of the 3 months before it, those 3 together, then the last 30 days), with what really happened to the store orders
 * instead of Meta's funnel: SPEND, TOTAL ORDERS, CANCELLED (before shipping), CONFIRMED (shipped), RETURNED (shipped and came
 * back), IN SHIPPING (shipped, not delivered or back yet), DELIVERED (delivered and paid), then AOV, REVENUE (delivered
 * orders only), ROAS and CPO (spend per delivered order). After each count its rate: CANCELLED and CONFIRMED of the orders,
 * RETURNED of the shipped ones, DELIVERED of the shipped ones and then of all the orders. "Of the orders" = the orders of the
 * days that have a status (known), so a newer order doesn't pull the rates down.
 * The whole business: the same day totals as Closing and its archives (bizDays_ in 28_closing.gs), so the two tabs can't
 * differ. An account: the orders from its ads, DIRECT and MANUAL ones as in funnelShop_. Where each order stands comes from
 * 19_order_status.gs; a newer order counts in TOTAL ORDERS only.
 * Spend: the sheet's own (Daily Log for the business, Meta and TikTok; Ads Raw for an account) for every day the sheet has
 * spend from (spendFrom_), Meta's account totals (the funnel's reads) before that. 35_spend_check.gs keeps the sheet's spend
 * equal to Meta's. Written with the funnel, every 3 hours.
 */
const ACTUAL = {
  TITLE: 'ACTUAL ROAS', BAND: '#1f2937', MONTH_BG: '#f3f4f6', AVG3_BG: '#e8eefc',
  /* [column, field or [numerator, denominator], number format] */
  COLS: [
    ['TOTAL ORDERS', 'orders', '0'], ['CANCELLED', 'cancelled', '0'], ['CANCEL RATE', ['cancelled', 'known'], '0.0%'],
    ['CONFIRMED', 'confirmed', '0'], ['CONFIRMATION RATE', ['confirmed', 'known'], '0.0%'],
    ['RETURNED', 'returned', '0'], ['RETURN RATE', ['returned', 'confirmed'], '0.0%'], ['IN SHIPPING', 'shipping', '0'],
    ['DELIVERED', 'delivered', '0'], ['DELIVERY RATE', ['delivered', 'confirmed'], '0.0%'], ['OVERALL DELIVERY RATE', ['delivered', 'known'], '0.0%'],
    ['AOV', ['revenue', 'delivered'], '#,##0.00'], ['REVENUE', 'revenue', '#,##0.00'],
    // ROAS and CPO: the mature days only (matureDay_, 28_closing.gs), like Closing.
    ['ROAS', ['mRevenue', 'mSpend'], '0.00"x"'], ['CPO', ['mSpend', 'mDelivered'], '#,##0.00']
  ]
};

/*
 * Store orders by day since `from`, for the whole business and each account, and the sheet's spend by day:
 * {all: {day: counts + spend}, acc: {id: {day: counts}}, spend: {account id: {day: spend}}}.
 */
function actualShop_(from) {
  const out = { all: {}, acc: {}, spend: {} }, statusDay = orderStatusDay_();
  const z = () => ({ orders: 0, known: 0, cancelled: 0, confirmed: 0, returned: 0, shipping: 0, delivered: 0, revenue: 0 });
  const add = (map, d, o, st) => {
    const x = map[d] = map[d] || z();
    x.orders++;
    if (d <= statusDay) x.known++; // a day with a status (like Closing): the rates' orders
    if (!st) return;
    if (st.code === 'C') x.cancelled++;
    if ('RDS'.indexOf(st.code) >= 0) x.confirmed++;
    if (st.code === 'R') x.returned++;
    if (st.code === 'S') x.shipping++;
    if (st.code === 'D') { x.delivered++; x.revenue += st.revenue === null ? num_(o[7]) : st.revenue; }
  };
  out.spend = funnelShop_(from, (o, d, acc) => {
    if (acc) add(out.acc[acc] = out.acc[acc] || {}, d, o, orderStatus_(o[0]));
  }).spend;
  const biz = bizDays_(from, todayKey_());
  Object.keys(biz).forEach(d => {
    const t = biz[d];
    out.all[d] = { orders: t.orders, known: t.knownOrders, cancelled: t.cancelled, confirmed: t.confirmed, returned: t.returned, shipping: t.shipping,
      delivered: t.delivered, revenue: t.revenue, spend: t.spend };
  });
  return out;
}
/* Spend for from–to: the sheet's (by day) when it has spend from `from` on, else Meta's (meta). */
function actualSpend_(days, from, to, meta, cover) {
  if (!cover || from < cover) return num_(meta);
  return Object.keys(days || {}).reduce((s, d) => s + (d >= from && d <= to ? num_(days[d]) : 0), 0);
}
/* mSpend: the spend of the mature days in from–to (all of it when the whole range is mature; mSpendFn(from, to) for a part). */
function actualSum_(days, from, to, spend, mSpendFn) {
  const t = { spend: spend || 0, orders: 0, known: 0, cancelled: 0, confirmed: 0, returned: 0, shipping: 0, delivered: 0, revenue: 0, mSpend: 0, mRevenue: 0, mDelivered: 0 };
  const M = matureDay_();
  Object.keys(days || {}).forEach(d => {
    if (d < from || d > to) return;
    Object.keys(days[d]).forEach(k => { if (k in t && k !== 'spend' && k.charAt(0) !== 'm') t[k] += days[d][k]; });
    if (d <= M) { t.mRevenue += days[d].revenue || 0; t.mDelivered += days[d].delivered || 0; }
  });
  t.mSpend = to <= M ? t.spend : from > M ? 0 : (mSpendFn ? mSpendFn(from, M) : 0);
  return t;
}

/* Draws the tab (inside the lock) from the funnel's Meta reads (fetchFunnel_). Nothing is written when nothing changed. */
function writeActual_(data) {
  const A = ACTUAL, sh = ensureTab_(X.ACTUAL), g = todayGrid_(), W = 2 + A.COLS.length, today = todayKey_();
  g.width = W;
  const past = data.months.slice(1), shop = actualShop_(data.months[data.months.length - 1] + '-01'), cover = spendFrom_();
  const range3 = funnelMonthName_(past[past.length - 1]).slice(0, 3) + '–' + funnelMonthName_(past[0]);
  const monthEnd = ym => { const p = ym.split('-').map(Number); return new Date(Date.UTC(p[0], p[1], 0)).toISOString().slice(0, 10); };
  g.set(1, 1, A.TITLE + ' — الأرقام الفعلية من شوبيفاي | آخر تحديث ' + nowText_(), { bg: A.BAND, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, W - 1, { bg: A.BAND });
  g.merge(1, 1, 1, W);
  g.set(2, 1, 'TOTAL ORDERS = أوردرات شوبيفاي (البيزنس كله: كلها ماعدا الأكاونت اللي مش معانا؛ الأكاونت: اللي جت من إعلاناته، و DIRECT على الأكاونت اللي بيصرف على المنتج، والمانيول على أكاونت المسيجات). ' +
    'CANCELLED = اتلغى قبل الشحن. CONFIRMED = اتشحن (RETURNED + IN SHIPPING + DELIVERED). RETURNED = اتشحن ورجع أو اتلغى بعد الشحن. ' +
    'IN SHIPPING = في الشحن ولسه ماتسلمش ولا رجع. DELIVERED = اتسلم واتحصّل. ' +
    'CANCEL RATE و CONFIRMATION RATE = من TOTAL ORDERS. RETURN RATE و DELIVERY RATE = من CONFIRMED. OVERALL DELIVERY RATE = DELIVERED ÷ TOTAL ORDERS. ' +
    'النسب على أوردرات الأيام اللي ليها حالة بس. REVENUE = مبيعات المتسلم بس، و AOV عليه. ROAS = REVENUE ÷ SPEND و CPO = SPEND ÷ DELIVERED، والاتنين على الأيام اللي عدّى عليها ' + matureDays_() + ' أيام بس (لحد ' + matureDay_() + ')، عشان الأيام اللي أوردراتها لسه في الشحن ماتنزلش الرقم. ' +
    'البيزنس كله = نفس أرقام Closing والأرشيف بالظبط (SPEND = Meta + TikTok). SPEND من الشيت من ' + (cover || '—') +
    '، وقبل كده من Meta. صرف الشيت بيتقارن بصرف Meta كل 3 ساعات (Health ← مطابقة الصرف مع Meta). ' +
    'حالة الأوردرات من شوبيفاي لحد ' + orderStatusAt_() + '، والأوردر الأحدث محسوب في TOTAL ORDERS بس.', { al: 'left' });
  g.merge(2, 1, 1, W);
  ['DATE', 'SPEND'].concat(A.COLS.map(c => c[0])).forEach((h, i) => g.set(3, 1 + i, h, { bg: '#fff200', b: 'bold', al: 'center' }));
  let r = 4;
  const line = (label, t, style) => {
    g.set(r, 1, label, Object.assign({ al: 'center' }, style));
    g.set(r, 2, Math.round(t.spend * 100) / 100, Object.assign({ nf: '#,##0.00', al: 'center' }, style));
    A.COLS.forEach((c, i) => {
      const v = Array.isArray(c[1]) ? ratioOrBlank_(t[c[1][0]], t[c[1][1]], 4) : (c[1] === 'revenue' ? Math.round(t.revenue * 100) / 100 : t[c[1]]);
      g.set(r, 3 + i, v, Object.assign({ nf: c[2], al: 'center' }, style));
    });
    r++;
  };
  // spendDays: the sheet's spend by day ({day: spend}); a month or day before `cover` takes Meta's.
  const section = (name, months, days, error, shopDays, spendDays) => {
    g.set(r, 1, name + (error ? '   ⚠️ ماقدرتش أقرا الحساب: ' + error : ''), { bg: A.BAND, fc: '#ffffff', b: 'bold' });
    g.fill(r, 2, W - 1, { bg: A.BAND });
    g.merge(r, 1, 1, W);
    r++;
    if (error) return;
    const monthSpend = (ym, i) => actualSpend_(spendDays, ym + '-01', i ? monthEnd(ym) : today, (months[ym] || {}).spend, cover);
    const part = (f, t) => actualSpend_(spendDays, f, t, 0, cover); // the mature days of a month still going (the sheet's spend by day)
    data.months.forEach((ym, i) => line(funnelMonthName_(ym) + (i ? '' : ' (لحد النهارده)'),
      actualSum_(shopDays, ym + '-01', i ? monthEnd(ym) : today, monthSpend(ym, i), part), { bg: A.MONTH_BG, b: 'bold' }));
    line('آخر 3 شهور (' + range3 + ')', actualSum_(shopDays, past[past.length - 1] + '-01', monthEnd(past[0]),
      past.reduce((s, ym) => s + monthSpend(ym, 1), 0)), { bg: A.AVG3_BG, b: 'bold' });
    days.forEach(d => {
      const p = d.date.split('-').map(Number);
      line(Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'EEE dd-MMM'),
        actualSum_(shopDays, d.date, d.date, actualSpend_(spendDays, d.date, d.date, d.raw.spend, cover), part), {});
    });
  };
  const ok = data.accounts.filter(a => !a.error), allMonths = {}, allDays = {};
  data.months.forEach(ym => { allMonths[ym] = { spend: ok.reduce((s, a) => s + num_((a.months[ym] || {}).spend), 0) }; });
  ok.forEach(a => a.days.forEach(d => { allDays[d.date] = { spend: num_((allDays[d.date] || {}).spend) + num_(d.raw.spend) }; }));
  const allSpend = {};
  Object.keys(shop.all).forEach(d => { allSpend[d] = shop.all[d].spend; });
  if (ok.length > 1) section('كل الحسابات (البيزنس كله)', allMonths,
    Object.keys(allDays).sort().reverse().map(d => ({ date: d, raw: allDays[d] })), '', shop.all, allSpend);
  data.accounts.forEach(a => section(a.name, a.months, a.days, a.error, shop.acc[a.id] || {}, shop.spend[a.id] || {}));
  if (!data.accounts.length) g.set(r, 1, 'مفيش حساب Meta صرف في الفترة دي', { fc: '#6b7280' });
  writeGrid_(sh, g);
  if (!g.looked) return; // the fixed look: once a day, or when the page moved (1.120.0)
  sh.setFrozenRows(3);
  sh.setColumnWidth(1, 190);
  for (let c = 2; c <= W; c++) sh.setColumnWidth(c, 95);
  sh.getRange(2, 1, 1, W).setWrap(true);
  sh.setRowHeight(2, 60);
  sh.getRange(3, 1, 1, W).setWrap(true);
}
