/*
 * What one order really leaves before ads, for the break-even of every campaign, ad set and ad (Meta Campaigns), of every
 * product (Products, المنتجات, Product Performance) and of the store (Actions, Analysis, تعادل الحسابات).
 *
 * Per placed (Shopify) order, before ads and before the fixed costs (salaries, rent):
 *   d × (order value − goods − shipping − other − pack) − r × (return shipping + other + pack)
 *   d = the share of placed orders that get delivered, r = the share that is shipped and comes back (refused at the door or
 *   returned). The rest is cancelled before shipping: it costs the ads only. A returned piece is sold again: no loss on it.
 *   shipping = what Bosta takes for a delivered order (costs.shipping, collection inside it, 76.4 at Chance), return
 *   shipping = what a returned order costs (costs.return_shipping, 53.7 at Chance; only without it shipping − return_less),
 *   other = anything else per shipment (costs.other, 0 at Chance), pack = the
 *   packaging of the order (costs.packaging_piece, 15.4 at Chance): ONE packing per order however many pieces are in it,
 *   and a returned order's packaging is lost too.
 *   The order value is what the customer pays, her shipping fee in it (Shopify's total).
 * Break-even cost per order = that, on Ads Manager's spend (costs.ad_tax_pct = 0 since 1.101.0; with a tax: ÷ (1 + it)).
 * Break-even ROAS (on the spend without the tax, like Shopify ROAS) = order value × (1 + tax) ÷ that.
 *
 * Goods: each piece's cost from the hidden tab "تكلفة المنتجات" (the tab of the same name in the limits sheet, pasted as it
 * is, read by its headers). A cost that isn't below its price is a mistake there and isn't used. A piece with no cost: its
 * share of the order value × the store's cost ÷ price. d: the order's main piece (the most goods cost), from the same tab
 * when it had ECON.MIN_PRODUCT_ORDERS orders or more, else the store's (orders ECON.MATURE_DAYS to ECON.RATE_DAYS days old,
 * whose end is known in Shopify). r = (1 − d) × the store's share of the undelivered that were shipped and came back.
 */
const ECON = {
  TAB: 'تكلفة المنتجات', HIDDEN: 'ECON_TAB_HIDDEN', MIN_PRODUCT_ORDERS: 20, MIN_ROW_ORDERS: 3, MIN_KNOWN: 30,
  MATURE_DAYS: 14, RATE_DAYS: 45, BASKET_DAYS: 30, BE_DAYS: 90, BE_MIN: 10, BE_KEY: 'BE_BASKET', SHIP_FEE: 85, ITEM_RATIO: 0.6, SYNC_DAY: 'COST_SYNC_DAY', MIN_SYNC: 20,
  NOTE: 'التاب ده بيتملى مرة واحدة لوحده من شيت حدود الإعلانات (costs.sheet_url) وبعدها بيفضل ثابت. لو مااتملاش، الصق هنا تاب «تكلفة المنتجات» من شيت الحدود زي ما هو (من الخانة A1). الشيت بيدوّر على صف العناوين لوحده ' +
    '(المنتج، سعر البيع للقطعة، تكلفة القطعة (COGS)، أوردرات نوفمبر، نسبة التسليم). التاب بيستخبى لوحده أول ما يلاقي الأرقام.'
};
let ECON_ = {};

/* The hidden tab: made with what to paste when it isn't there, hidden once it has the numbers (shown again stays shown). */
function ensureCostTab_() {
  let sh = ss_().getSheetByName(ECON.TAB);
  if (!sh) {
    sh = ss_().insertSheet(ECON.TAB);
    sh.getRange(1, 1).setValue(ECON.NOTE);
    return;
  }
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty(ECON.HIDDEN) || !econCosts_().count) return;
  try { sh.hideSheet(); } catch (e) { /* مش مهم */ }
  props.setProperty(ECON.HIDDEN, '1');
}

/*
 * The cost tab is fixed: it's filled ONCE, while it has no costs, from the limits sheet (costs.sheet_url) as values, and
 * after that nothing ever changes it (no sync, no update): the costs are what it has. Tried once a day (and on 📦) only
 * while it's empty. Not filled when the source has no header row, has fewer than ECON.MIN_SYNC products, or its search box
 * has a word in it (it then shows only what was searched). A paste by hand works the same way.
 */
function syncCostTab_(force) {
  const url = cfgStr_('costs.sheet_url') || '', m = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/), id = m ? m[1] : (/^[a-zA-Z0-9_-]{20,}$/.test(url) ? url : '');
  if (!id) return;
  if (econCosts_().count) return; // fixed: filled once, never again
  const props = PropertiesService.getDocumentProperties(), today = todayKey_();
  if (!force && props.getProperty(ECON.SYNC_DAY) === today) return;
  props.setProperty(ECON.SYNC_DAY, today);
  try {
    const src = SpreadsheetApp.openById(id).getSheetByName(ECON.TAB);
    if (!src) throw new Error('مفيش تاب «' + ECON.TAB + '» في شيت الحدود');
    const v = src.getDataRange().getValues(), clean = x => String(x === null || x === undefined ? '' : x).trim();
    const hi = v.findIndex(r => r.some(x => clean(x) === 'المنتج'));
    if (hi < 0) throw new Error('مالقيتش صف العناوين (المنتج) في تاب «' + ECON.TAB + '» بتاع شيت الحدود');
    const search = v.slice(0, hi).find(r => /ابحث/.test(clean(r[0])));
    if (search && search.slice(1).some(x => clean(x))) throw new Error('خانة البحث في تاب «' + ECON.TAB + '» بتاع شيت الحدود فيها كلمة، فمش عارض كل المنتجات: فضّيها');
    const n = v.slice(hi + 1).filter(r => clean(r[0])).length;
    if (n < ECON.MIN_SYNC) throw new Error('تاب «' + ECON.TAB + '» بتاع شيت الحدود فيه ' + n + ' منتج بس');
    const sh = ss_().getSheetByName(ECON.TAB) || ss_().insertSheet(ECON.TAB), W = v[0].length;
    if (sh.getMaxRows() < v.length) sh.insertRowsAfter(sh.getMaxRows(), v.length - sh.getMaxRows());
    if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
    sh.getDataRange().clearContent();
    sh.getRange(1, 1, v.length, W).setValues(v);
    ECON_ = {};
    const c = econCosts_();
    setStatus_('COST_TAB', '✓ اتملى مرة واحدة من شيت الحدود وثابت من ساعتها: ' + c.count + ' منتج ليهم تكلفة' + (c.bad.length ? '، و ' + c.bad.length + ' تكلفتهم مش أقل من سعرهم (مش متاخدين)' : ''));
  } catch (e) {
    setStatus_('COST_TAB', '✗ التاب لسه فاضي، وماقدرتش أملاه من شيت الحدود (costs.sheet_url): ' + errText_(e) +
      '. اتأكد إن الإيميل اللي شغال بيه الشيت يقدر يفتح شيت الحدود، أو الصق التاب بإيدك');
  }
}

/*
 * '' when every row has its own break-even; else why it's one number for every row (the manual be.roas), for Meta
 * Campaigns' row 3 and Health.
 */
function econWarn_() {
  let st;
  try { st = econStore_(); } catch (e) { return '⚠️ التعادل مش محسوب من التكاليف: ' + errText_(e); }
  if (st.ok) return '';
  const manual = cfgNum_('be.roas'), sync = getStatus_('COST_TAB');
  return '⚠️ التعادل دلوقتي رقم واحد لكل الصفوف' + (manual ? ' (be.roas = ' + manual + ' من Settings)' : '') + ' لأن ' + st.why.replace(/^ناقص: /, 'ناقص ') +
    '، فمكسب كل منتج والتغليف مش داخلين فيه' + (/✗/.test(sync) ? '. ' + sync.replace(/^.*?✗ /, '') : '') + '.';
}
/* Health: where the costs come from and whether the break-even is per row. */
function costTabHealth_() {
  const w = econWarn_(), sync = getStatus_('COST_TAB');
  if (w) return w;
  return '✓ التعادل بيتحسب لكل صف (' + econCosts_().count + ' منتج ليهم تكلفة، والتغليف ' + packPiece_() + ' للأوردر)' + (/✓/.test(sync) ? ' — ' + sync.replace(/^.*?✓ /, '') : '');
}

/*
 * The calculation of a break-even, step by step, for the note on Meta Campaigns' تعادل ROAS cell. x = {n (orders, 0 = the
 * product alone), value, goods, pieces, d, r} (averages per placed order), tg = the row's target.
 */
function econNote_(x, tg) {
  if (!x || !tg || !(x.value > 0)) return tg && tg.src ? 'التعادل: ' + tg.src : '';
  const c = econCfg_(), f = v => (Math.round(v * 10) / 10).toLocaleString('en-US'), pct = v => Math.round(v * 1000) / 10 + '%';
  const kept = x.value - x.goods - c.ship - c.other - c.pack, back = c.ret + c.other + c.pack;
  const lines = [
    'التعادل: ' + tg.src,
    'متوسط الأوردر: ' + f(x.value) + ' (فيه شحن العميل)' + (x.n ? ' من ' + x.n + ' أوردر ' + (x.span || 'في آخر 17 يوم') : ''),
    '− البضاعة: ' + f(x.goods) + ' (' + f(x.pieces) + ' قطعة في المتوسط)',
    '− شحن بوسطة: ' + f(c.ship) + (c.other ? '\n− تكاليف تانية: ' + f(c.other) : ''),
    '− التغليف: ' + f(c.pack) + ' (باكينج واحد للأوردر)',
    '= لو اتسلم: ' + f(kept),
    '× نسبة التسليم ' + pct(x.d) + ' = ' + f(x.dk !== undefined ? x.dk : x.d * kept),
    '− اللي بيرجع بعد الشحن ' + pct(x.r) + ' × (شحن المرتجع ' + f(c.ret) + (c.other ? ' + ' + f(c.other) : '') + ' + التغليف ' + f(c.pack) + ') = ' + f(x.rl !== undefined ? x.rl : x.r * back),
    '= الأوردر بيسيب قبل الإعلان: ' + f(tg.contrib),
    tg.floor ? 'تعادل ROAS = ' + f(x.value) + (c.tax ? ' × ' + round2_(1 + c.tax) : '') + ' ÷ ' + f(tg.contrib) + ' = ' + round2_(tg.raw) + '، أقل من ' + beFloor_() + ' فبقى ' + beFloor_() +
      '\nتعادل CPP = ' + f(x.value) + ' ÷ ' + beFloor_() + ' = ' + f(tg.cpa)
      : (c.tax ? 'تعادل CPP = ' + f(tg.contrib) + ' ÷ ' + round2_(1 + c.tax) + ' (ضريبة الإعلان) = ' + f(tg.cpa) : 'تعادل CPP = اللي الأوردر بيسيبه = ' + f(tg.cpa)) + '\nتعادل ROAS = ' + f(x.value) + ' ÷ ' + f(tg.cpa) + ' = ' + round2_(tg.v)
  ];
  if (x.judge) lines.push(x.judge);
  return lines.join('\n');
}

/* A number of the pasted tab: 0.72, "72%" or 72 (a rate over 1 is a percent). '' / text → null. */
function econNum_(v, rate) {
  if (v === '' || v === null || v === undefined) return null;
  const s = String(v).replace(/,/g, '').trim(), pct = /%$/.test(s), n = Number(s.replace(/%$/, ''));
  if (!isFinite(n)) return null;
  return rate && (pct || n > 1) ? n / 100 : n;
}

/*
 * The pasted tab → {by: Map(normalized name → {name, price, cost, orders, delivery, est}), count, bad: [names whose cost
 * isn't below the price], ratio: the store's cost ÷ price (weighted by orders)}.
 */
function econCosts_() {
  if (ECON_.costs) return ECON_.costs;
  const out = { by: new Map(), count: 0, bad: [], ratio: null };
  ECON_.costs = out;
  const sh = ss_().getSheetByName(ECON.TAB);
  if (!sh || sh.getLastRow() < 2) return out;
  const v = sh.getDataRange().getValues(), clean = x => String(x === null || x === undefined ? '' : x).trim();
  const hi = v.findIndex(r => r.some(x => clean(x) === 'المنتج'));
  if (hi < 0) return out;
  const head = v[hi].map(clean), col = re => head.findIndex(h => re.test(h));
  const cN = head.indexOf('المنتج'), cP = col(/سعر البيع/), cC = col(/تكلفة القطعة|COGS/i), cO = col(/^أوردرات/), cD = col(/نسبة التسليم/), cS = col(/مصدر/);
  if (cP < 0 || cC < 0) return out;
  let costSum = 0, priceSum = 0;
  v.slice(hi + 1).forEach(r => {
    const name = clean(r[cN]), key = norm_(name);
    if (!name || out.by.has(key)) return;
    const price = econNum_(r[cP]), cost = econNum_(r[cC]), orders = cO >= 0 ? econNum_(r[cO]) || 0 : 0;
    if (cost === null || !(price > 0) || !(cost > 0)) return;
    if (cost >= price) { out.bad.push(name); return; }
    const d = cD >= 0 ? econNum_(r[cD], true) : null;
    out.by.set(key, { name: name, price: price, cost: cost, orders: orders, delivery: d > 0 && d <= 1 ? d : null,
      est: cS >= 0 && /تقدير/.test(clean(r[cS])) });
    out.count++;
    if (orders > 0) { costSum += cost * orders; priceSum += price * orders; }
  });
  out.ratio = priceSum > 0 ? costSum / priceSum : null;
  return out;
}

/*
 * A piece's row in the pasted tab, from its title in the order (or the product it's an alias of in Products), or null.
 * Remembered per title for the run: the Products tab and the orders have thousands of lines.
 */
function econItem_(title) {
  const memo = ECON_.items = ECON_.items || new Map(), k = norm_(title);
  if (memo.has(k)) return memo.get(k);
  if (!ECON_.alias) { ECON_.alias = new Map(); products_().forEach(p => p.aliases.forEach(a => { if (!ECON_.alias.has(a)) ECON_.alias.set(a, norm_(p.name)); })); }
  const by = econCosts_().by, it = by.get(k) || (ECON_.alias.has(k) ? by.get(ECON_.alias.get(k)) : null) || null;
  memo.set(k, it);
  return it;
}

/*
 * The settings: {ship, ret (a returned order's shipping), other, pack (the order's packaging), tax}; ship null = not set.
 * ret = costs.return_shipping (always there: its default); only without it shipping − costs.return_less (20 when empty).
 */
function econCfg_() {
  const ship = cfgNum_('costs.shipping'), less = cfgNum_('costs.return_less'), set = cfgNum_('costs.return_shipping');
  const ret = set !== null ? set : ship === null ? null : Math.max(0, ship - (less === null ? 20 : less));
  return { ship: ship, ret: ret, other: cfgNum_('costs.other') || 0, pack: packPiece_(), tax: taxRate_() };
}
/* The packaging of one order (costs.packaging_piece): one packing per order however many pieces, 0 when empty. */
function packPiece_() { const v = cfgNum_('costs.packaging_piece'); return v > 0 ? v : 0; }

/*
 * The store, once a run: {ok, d, share (of the undelivered: shipped and came back), known (orders whose end is known),
 * fee (the customer's shipping fee on average), ratio (piece cost ÷ price), basket: {n, value, goods, contrib} of the last
 * ECON.BASKET_DAYS days, why (when not ok)}. ok = there are costs, a shipping cost and the rates.
 */
function econStore_() {
  if (ECON_.store) return ECON_.store;
  const costs = econCosts_(), cfg = econCfg_(), today = todayKey_(), out = { ok: false, d: null, share: null, known: 0, fee: ECON.SHIP_FEE,
    ratio: costs.ratio || ECON.ITEM_RATIO, basket: { n: 0, value: 0, goods: 0, contrib: 0, pieces: 0 }, why: '' };
  ECON_.store = out;
  if (!costs.count) { out.why = 'ناقص: تاب ' + ECON.TAB; return out; }
  if (cfg.ship === null) { out.why = 'ناقص: costs.shipping'; return out; }
  const orders = ss_().getSheetByName(APP.T.ORDERS) ? recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, shiftKey_(today, -ECON.RATE_DAYS)) : [];
  const from = shiftKey_(today, -ECON.RATE_DAYS), to = shiftKey_(today, -ECON.MATURE_DAYS);
  let D = 0, R = 0, C = 0;
  orders.forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < from || d > to) return;
    const st = orderStatus_(o[0]);
    if (!st) return;
    if (st.code === 'D') D++; else if (st.code === 'R') R++; else if (st.code === 'C') C++;
  });
  out.known = D + R + C;
  if (out.known >= ECON.MIN_KNOWN) { out.d = D / out.known; out.share = R + C > 0 ? R / (R + C) : 0; }
  else {
    const d = cfgNum_('rates.delivery');
    if (d === null) { out.why = 'ناقص: أوردرات حالتها معروفة (' + out.known + ')'; return out; }
    out.d = d; out.share = 0.5;
  }
  // The customer's shipping fee: Shopify's total − the products after their discounts (Shopify Orders), last 30 days.
  try {
    if (ss_().getSheetByName(SHOP_ORDERS.TAB)) {
      const H = SHOP_ORDERS.HEADERS, iT = H.indexOf('Total Price'), iN = H.indexOf('Net Sales'), iC = H.indexOf('Created At'), since = shiftKey_(today, -ECON.BASKET_DAYS);
      let s = 0, n = 0;
      rawRows_(SHOP_ORDERS.TAB, H.length).forEach(r => {
        const t = num_(r[iT]), net = num_(r[iN]), day = String(sortKey_(r[iC])).slice(0, 10);
        if (day < since || !(t > 0) || !(net > 0) || t - net < 0 || t - net > 300) return;
        s += t - net; n++;
      });
      if (n >= 20) out.fee = s / n;
    }
  } catch (e) { console.error('econ fee: ' + errText_(e)); }
  out.ok = true;
  const since = shiftKey_(today, -ECON.BASKET_DAYS);
  orders.forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < since) return;
    const x = econOrder_(o);
    if (x) { out.basket.n++; out.basket.value += x.value; out.basket.goods += x.goods; out.basket.contrib += x.contrib; out.basket.pieces += x.pieces; }
  });
  return out;
}

/*
 * What a placed order leaves before ads: d × (value − goods − ship − other − pack) − r × (ship − back + other + pack),
 * pack = one packing for the whole order, however many pieces are in it.
 */
function econContrib_(value, goods, d, st) {
  const c = econCfg_(), r = (1 - d) * st.share, pk = c.pack;
  return d * (value - goods - c.ship - c.other - pk) - r * (c.ret + c.other + pk);
}

/* One order of Orders Raw → {value, goods, d, pieces, contrib}, or null when the store's numbers aren't there. */
function econOrder_(o) {
  const st = ECON_.store;
  if (!st || !st.ok) return null;
  // The same order is asked for by every period of Meta Campaigns and its duplication: worked out once a run.
  const memo = ECON_.byRow || (ECON_.byRow = new WeakMap()), had = memo.get(o);
  if (had) return had;
  const x = econOrderOf_(o, st);
  memo.set(o, x);
  return x;
}
function econOrderOf_(o, st) {
  const value = num_(o[7]), items = lineItems_(o[6]);
  let goods = 0, knownPrice = 0, unknown = false, main = null, mainCost = -1, pieces = 0;
  items.forEach(li => {
    pieces += li.qty > 0 ? li.qty : 1;
    const it = econItem_(li.title);
    if (!it) { unknown = true; return; }
    goods += it.cost * li.qty; knownPrice += it.price * li.qty;
    if (it.cost * li.qty > mainCost) { mainCost = it.cost * li.qty; main = it; }
  });
  if (unknown || !items.length) goods += Math.max(0, value - st.fee - knownPrice) * st.ratio;
  const d = main && main.delivery !== null && main.orders >= ECON.MIN_PRODUCT_ORDERS ? main.delivery : st.d;
  pieces = pieces || 1;
  const c = econCfg_(), r = (1 - d) * st.share;
  return { value: value, goods: goods, d: d, r: r, pieces: pieces, contrib: econContrib_(value, goods, d, st),
    dk: d * (value - goods - c.ship - c.other - c.pack), rl: r * (c.ret + c.other + c.pack) };
}

/* A product alone (no orders to go by): {value, contrib, est} or null. p = a Products row or a name. */
function econProduct_(p) {
  const st = econStore_();
  if (!st.ok || !p) return null;
  const name = typeof p === 'string' ? p : p.name, it = econItem_(name);
  const cost = typeof p === 'object' && p.cost !== null && p.cost !== undefined ? p.cost : it ? it.cost : null;
  const price = it ? it.price : typeof p === 'object' ? p.price : null;
  if (cost === null || !(price > 0) || cost >= price) return null;
  const value = price + st.fee, d = it && it.delivery !== null && it.orders >= ECON.MIN_PRODUCT_ORDERS ? it.delivery : st.d;
  return { value: value, contrib: econContrib_(value, cost, d, st), est: !it || it.est, parts: { n: 0, value: value, goods: cost, pieces: 1, d: d, r: (1 - d) * st.share } };
}

/*
 * A break-even from what an order leaves (contrib, with tax) and its value: {v: ROAS, aov, cpa (on spend without tax),
 * contrib, real: true, src, floor}. contrib ≤ 0 → v null and loss: the orders lose even with no ads. Never a ROAS under
 * be.min_roas (4 at Chance): under it, v = that and cpa = aov ÷ that (floor: true, raw = the computed one). contrib stays
 * what an order really leaves (كسبان / خسران).
 */
function econTarget_(contrib, aov, src) {
  const tax = 1 + taxRate_(), F = beFloor_();
  if (!(contrib > 0)) return { v: null, aov: aov, cpa: 0, contrib: contrib, real: true, loss: true, src: src };
  const v = aov * tax / contrib;
  if (F > 0 && v < F) return { v: F, raw: v, aov: aov, cpa: aov / F, contrib: contrib, real: true, src: src + '، أقل من ' + F + ' فبقت ' + F, floor: true };
  return { v: v, aov: aov, cpa: contrib / tax, contrib: contrib, real: true, src: src };
}

/*
 * The fixed break-even of Meta Campaigns: every store order of the last ECON.BE_DAYS full days (90, to yesterday), its
 * economics (econOrder_: value, goods, rates) summed per product (Orders Raw's main product, every channel), for the
 * orders of catalog ads, and for the whole store: {day, from, to, by: {norm(product): sums}, cat: sums, all: sums},
 * sums = {n, v (value), c (what it leaves before ads), g (goods), p (pieces), d, r, k, l}. Worked out once a day (and
 * again when the costs or Settings change), kept in BE_BASKET: the break-even doesn't move with the period in B2 or from
 * one update to the next. null when the store's numbers aren't there (econStore_).
 */
function econBasket_() {
  if (ECON_.be90 !== undefined) return ECON_.be90;
  ECON_.be90 = null;
  const st = econStore_();
  if (!st.ok) return null;
  const day = todayKey_(), sig = sha_(JSON.stringify([econCfg_(), econCosts_().count, ECON.BE_DAYS, APP.VERSION]));
  let saved = null;
  try { saved = JSON.parse(propGetBig_(ECON.BE_KEY) || 'null'); } catch (e) { saved = null; }
  if (saved && saved.day === day && saved.sig === sig) return (ECON_.be90 = saved);
  const from = shiftKey_(day, -ECON.BE_DAYS), to = shiftKey_(day, -1), catAds = catalogAdIds_();
  const out = { day: day, sig: sig, from: from, to: to, by: {}, cat: null, all: null };
  const add = (o, x) => {
    if (!o) o = { n: 0, v: 0, c: 0, g: 0, p: 0, d: 0, r: 0, k: 0, l: 0 };
    o.n++; o.v += x.value; o.c += x.contrib; o.g += x.goods; o.p += x.pieces; o.d += x.d; o.r += x.r; o.k += x.dk; o.l += x.rl;
    return o;
  };
  if (ss_().getSheetByName(APP.T.ORDERS)) recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, from).forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < from || d > to) return;
    const x = econOrder_(o);
    if (!x) return;
    out.all = add(out.all, x);
    const k = norm_(o[5]);
    if (k) out.by[k] = add(out.by[k], x);
    if (o[3] === 'META' && o[14] && catAds.has('META|' + String(o[14]))) out.cat = add(out.cat, x);
  });
  const r2 = o => { if (o) Object.keys(o).forEach(k => { o[k] = Math.round(o[k] * 100) / 100; }); return o; };
  Object.keys(out.by).forEach(k => { if (out.by[k].n < ECON.BE_MIN) delete out.by[k]; else r2(out.by[k]); }); // too few to say: the product alone
  r2(out.cat); r2(out.all);
  try { propSetBig_(ECON.BE_KEY, JSON.stringify(out)); } catch (e) { console.error('BE_BASKET: ' + errText_(e)); }
  return (ECON_.be90 = out);
}
/* A break-even from summed orders (econBasket_): econTarget_ with its averages for the note; null under ECON.BE_MIN. */
function econBasketTarget_(b, src, span) {
  if (!b || !(b.n >= ECON.BE_MIN)) return null;
  const N = b.n;
  return Object.assign(econTarget_(b.c / N, b.v / N, src + ' (' + N + ' أوردر)'),
    { parts: { n: N, span: span, value: b.v / N, goods: b.g / N, pieces: b.p / N, d: b.d / N, r: b.r / N, dk: b.k / N, rl: b.l / N } });
}

/* The store's break-even ROAS for an order value: its goods share, rates and shipping (beRoas_'s fallback), or null. */
function econStoreRoas_(aov) {
  const st = econStore_();
  if (!st.ok || !(aov > 0) || !(st.basket.value > 0)) return null;
  const c = econContrib_(aov, aov * st.basket.goods / st.basket.value, st.d, st);
  return c > 0 ? aov * (1 + taxRate_()) / c : null;
}
