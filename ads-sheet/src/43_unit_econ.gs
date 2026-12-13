/*
 * What one order really leaves before ads, for the break-even of every campaign, ad set and ad (Meta Campaigns), of every
 * product (Products, المنتجات, Product Performance) and of the store (Actions, Analysis, تعادل الحسابات): the owner's way,
 * the same as his limits sheet (شيت حدود الإعلانات, tab «تجربة») and his report «ديسمبر لحد 8: كسبنا كام وخسرنا فين».
 * Before ads, and then after the fixed costs (salaries, rent):
 *
 *  التعادل للمتسلّم, the most ads may cost for ONE delivered order = what the delivered order was paid (the customer's
 *    shipping fee in it) − its goods − Bosta's shipping (costs.shipping) − its packaging (costs.packaging_piece, one per
 *    delivered order) − the collection gap (costs.collection_pct of its value; empty = none, like the owner's reports) −
 *    its share of the returns: returned ÷ delivered × the return fee Bosta takes on a returned order
 *    (costs.return_shipping, the owner's «رسوم الرجوع»). An order cancelled before shipping costs nothing; a returned
 *    piece is sold again. That's the break-even BEFORE the fixed costs (.pre of every target).
 *  − its share of the fixed costs (1.106.0, econFixPct_): costs.fixed_month (the month's fixed costs, packaging out of
 *    them) ÷ the last closed month's delivered sales = a share of every delivered order's value (13.2% for November), so
 *    a big order carries more than a small one. What every row shows (تعادل ROAS, تعادل CPP) is AFTER it: a row in
 *    profit there covers its ads and its share of the fixed costs; the note says the number before them.
 *  تعادل CPP, the most one PLACED Shopify order may cost (the CPP column) = التعادل للمتسلّم × delivered ÷ placed.
 *  تعادل ROAS = the placed orders' average value ÷ تعادل CPP, never under be.min_roas.
 *  be.roas never sets a row's break-even: it's the whole store's (after the fixed costs), worked out from the store's last
 *  3 months (econStoreQ_) or typed (be.roas_mode ثابت).
 *
 * From which orders (econRef_, once a day, kept in BE_BASKET): the last closed month's that are mature (placed 13 days or
 * more before the last full day: Nov 1–26 on Dec 10), the delivery rate from the last 14 mature days (Nov 13–26) when 20
 * orders or more are there. A campaign: its own orders when 20 or more, else its ad account's, else the whole store's; its
 * ad sets and ads the same as it. A product: the orders of it alone (20 or more), else its price and cost with the
 * store's rates.
 *
 * كسبان / خسران of a period (econLeft_): each order by where it stands now: delivered = what it left, returned = − its
 * return fee, cancelled = 0, shipped and still open = the row's delivered ÷ shipped, not shipped yet = the row's delivery
 * rate (like its break-even); − the spend. After the fixed costs (econFixLeft_): each order's share of them the same way
 * (a delivered one its share of its value, an open one as likely as it is to be delivered).
 *
 * Goods: each piece's cost from the hidden tab "تكلفة المنتجات" (the tab of the same name in the limits sheet, pasted as it
 * is, read by its headers), with the pieces the order has NOW and what it's worth now: an order the call center added to
 * after it was placed has the added pieces and their money both. A cost that isn't below its price is a mistake there and
 * isn't used. A piece with no cost: its share of the order value × the store's cost ÷ price.
 */
const ECON = {
  TAB: 'تكلفة المنتجات', HIDDEN: 'ECON_TAB_HIDDEN', MIN_PRODUCT_ORDERS: 20, REF_MIN: 20, MATURE: 13, RATE_DAYS: 14, RECENT_DAYS: 45,
  FEE_DAYS: 30, FEE_MAX: 150, BE_KEY: 'BE_BASKET', SHIP_FEE: 85, ITEM_RATIO: 0.6, SYNC_DAY: 'COST_SYNC_DAY', MIN_SYNC: 20,
  MONTHS: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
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
 * '' when every row has its own break-even; else why it isn't, for Meta Campaigns' row 3 and Health.
 */
function econWarn_() {
  let st, ref = null;
  try { st = econStore_(); if (st.ok) ref = econRefOf_('', '', ''); } catch (e) { return '⚠️ التعادل مش محسوب من التكاليف: ' + errText_(e); }
  if (st.ok && ref) return '';
  if (st.ok) return '⚠️ التعادل مش محسوب من أوردرات الشهر اللي فات: فيها أقل من ' + ECON.REF_MIN + ' أوردر حالتهم معروفة (الربط بشوبيفاي من المنيو 🔑)، ' +
    'فكل صف تعادله من سعر منتجه وتكلفته ونسبة التسليم اللي في تاب ' + ECON.TAB + ' أو rates.delivery.';
  const manual = cfgNum_('be.roas'), sync = getStatus_('COST_TAB');
  return '⚠️ التعادل دلوقتي رقم واحد لكل الصفوف' + (manual ? ' (be.roas = ' + manual + ' من Settings)' : '') + ' لأن ' + st.why.replace(/^ناقص: /, 'ناقص ') +
    '، فمكسب كل منتج والتغليف مش داخلين فيه' + (/✗/.test(sync) ? '. ' + sync.replace(/^.*?✗ /, '') : '') + '.';
}
/* Health: where the costs come from and whether the break-even is per row. */
function costTabHealth_() {
  const w = econWarn_(), sync = getStatus_('COST_TAB');
  if (w) return w;
  const R = econRef_();
  const pct = econFixPct_(), fi = ECON_.fixInfo;
  return '✓ التعادل بيتحسب لكل كامبين من أوردراتها ' + econSpan_(R.M.from, R.M.to) + ' (' + econCosts_().count + ' منتج ليهم تكلفة، والتغليف ' + packPiece_() +
    ' للأوردر المتسلّم)' + (pct > 0 && fi ? '، بعد المصاريف الثابتة: ' + econF_(fi.fixed) + ' في الشهر (costs.fixed_month) = ' + econPct_(pct) +
    ' من مبيعات المتسلّم في ' + fi.month + ' (' + econF_(fi.sales) + ')' : '، قبل المصاريف الثابتة (costs.fixed_month فاضي)') + (/✓/.test(sync) ? ' — ' + sync.replace(/^.*?✓ /, '') : '');
}

/* "من 1 لـ 26 نوفمبر", "من 23 نوفمبر لـ 6 ديسمبر": the days of a window, for the notes. */
function econSpan_(from, to) {
  const d = k => Number(String(k).slice(8, 10)), m = k => ECON.MONTHS[Number(String(k).slice(5, 7)) - 1] || '';
  return 'من ' + d(from) + (m(from) === m(to) ? '' : ' ' + m(from)) + ' لـ ' + d(to) + ' ' + m(to);
}

/* Lines of a note in Arabic, right to left even where the sheet shows the note left to right (CLAUDE.md's marks). */
function econRtl_(lines) { return lines.filter(Boolean).map(l => '\u200F\u202B' + l + '\u202C').join('\n'); }
function econF_(v) { return (Math.round(v)).toLocaleString('en-US'); }

/*
 * The note on Meta Campaigns' تعادل ROAS cell (the column shows it after the fixed costs): the ROAS before them and how,
 * short. tg = the row's target, pre = tg.pre. Without fixed costs (costs.fixed_month 0) the one number and how.
 */
function econNoteRoas_(tg) {
  if (!tg || !tg.real) return tg && tg.src ? econRtl_(['التعادل: ' + tg.src]) : '';
  const pre = tg.pre || tg, x = tg.parts || {}, fixed = x.fixPct > 0, bf = fixed ? ' قبل المصاريف الثابتة' : '';
  const lines = [pre.v ? 'تعادل ROAS' + bf + ': ' + round2_(pre.v) : 'الأوردر بيخسر حتى من غير إعلان' + (fixed ? ' ومن غير المصاريف الثابتة' : '')];
  if (pre.v && pre.cpa > 0) lines.push('الحسبة: متوسط الأوردر ' + econF_(pre.aov) + ' ÷ تعادل CPP' + (fixed ? ' قبل الثابتة ' : ' ') + econF_(pre.cpa));
  if (fixed) lines.push('بعد الثابتة ' + (tg.v ? round2_(tg.v) : '∞') + ': كل أوردر بيتسلّم بيشيل ' + econPct_(x.fixPct) + ' من قيمته للمصاريف الثابتة');
  else if (x.value > 0) lines.push('من غير مصاريف ثابتة (costs.fixed_month في Settings فاضي)');
  if (pre.floor) lines.push('الحد الأدنى ' + beFloor_() + ' (be.min_roas)، والمحسوب ' + round2_(pre.raw));
  return econRtl_(lines);
}
function econPct_(v) { return Math.round(v * 1000) / 10 + '%'; }

/*
 * The note on Meta Campaigns' تعادل CPP cell (the column shows it after the fixed costs): the CPP before them and how,
 * short. own = {aov, pre, cpa} when the row borrowed its account's or the store's break-even and its CPP follows its own
 * orders' average (econOwnCpa_).
 */
function econNoteCpp_(tg, own) {
  if (!tg || !tg.real) return '';
  const pre = tg.pre || tg, x = tg.parts || {}, c = econCfg_(), fixed = x.fixPct > 0, bf = fixed ? ' قبل المصاريف الثابتة' : '', bt = fixed ? ' قبل الثابتة' : '';
  if (own) {
    const lines = ['تعادل CPP' + bf + ': ' + econF_(own.pre), 'الحسبة: متوسط أوردر الصف في الفترة ' + econF_(own.aov) + ' ÷ تعادل ROAS' + bt + ' ' + round2_(pre.v)];
    if (fixed) lines.push('بعد الثابتة ' + econF_(own.cpa) + ': ' + econF_(own.aov) + ' ÷ ' + (tg.v ? round2_(tg.v) : '∞'));
    lines.push('تعادل ROAS من ' + (tg.ref ? tg.ref.who + ' ' + tg.ref.span : tg.src) + '، عشان الكامبين ملهاش ' + ECON.REF_MIN + ' أوردر فيه');
    return econRtl_(lines);
  }
  if (!(x.value > 0)) return pre.cpa > 0 ? econRtl_(['تعادل CPP' + bf + ': ' + econF_(pre.cpa), 'التعادل: ' + tg.src]) : '';
  if (!(x.pre > 0)) return econRtl_(['الأوردر بيخسر حتى من غير إعلان', 'اللي بيفضل من الأوردر المتسلّم ' + econF_(x.pre) + ' من غير إعلان']);
  const costs = ['متوسط المتسلّم ' + econF_(x.value), 'بضاعة ' + econF_(x.goods), 'شحن ' + econF_(c.ship)];
  if (c.other) costs.push('تكاليف تانية ' + econF_(c.other));
  costs.push('تغليف ' + econF_(c.pack));
  if (c.coll) costs.push('فرق التحصيل ' + econF_(x.coll));
  costs.push('مرتجع ' + econF_(x.share));
  const lines = ['تعادل CPP' + bf + ': ' + econF_(pre.cpa),
    'الحسبة: اللي بيفضل من الأوردر المتسلّم ' + econF_(x.pre) + ' × نسبة التسليم ' + econPct_(x.rate),
    'اللي بيفضل = ' + costs.join(' − ')];
  if (fixed) lines.push('بعد الثابتة ' + econF_(tg.cpa) + ': يتشال ' + econF_(x.fix) + ' من الأوردر المتسلّم (' + econPct_(x.fixPct) + ' من ' + econF_(x.value) + ')');
  if (c.tax) lines.push('الضريبة: ÷ ' + round2_(1 + c.tax));
  lines.push('من ' + (x.est ? 'سعر المنتج وتكلفته' : tg.ref ? tg.ref.who + ' ' + tg.ref.span + ' (' + x.n + ' أوردر)' : tg.src));
  return econRtl_(lines);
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
 * The settings: {ship, ret (what Bosta takes on a returned order: its return fee, all of it), other, pack (a delivered
 * order's packaging), coll (the collection gap, a share of a delivered order's value), tax, lost (what a returned order
 * loses: its return fee and costs.other, like the owner's limits sheet and report)}; ship null = not set.
 * ret = costs.return_shipping (always there: its default); only without it shipping − costs.return_less (20 when empty).
 */
function econCfg_() {
  if (ECON_.cfg) return ECON_.cfg;
  const ship = cfgNum_('costs.shipping'), less = cfgNum_('costs.return_less'), set = cfgNum_('costs.return_shipping');
  const ret = set !== null ? set : ship === null ? null : Math.max(0, ship - (less === null ? 20 : less)), other = cfgNum_('costs.other') || 0;
  const cs = cfgStr_('costs.collection_pct').replace(/[%٪\s]/g, ''), cn = cs === '' ? 0 : Number(cs);
  const coll = isFinite(cn) && cn > 0 ? (cn >= 1 || /[%٪]/.test(cfgStr_('costs.collection_pct')) ? cn / 100 : cn) : 0;
  return (ECON_.cfg = { ship: ship, ret: ret, other: other, pack: packPiece_(), coll: coll, tax: taxRate_(), lost: ship === null ? null : (ret || 0) + other });
}
/* The packaging of one delivered order (costs.packaging_piece): one packing per order however many pieces, 0 when empty. */
function packPiece_() { const v = cfgNum_('costs.packaging_piece'); return v > 0 ? v : 0; }

/*
 * The store, once a run: {ok, fee (the customer's shipping fee on average), ratio (piece cost ÷ price), net (order ID →
 * Shopify's net sales now: an order edited after it was placed is worth that now, with the fee), why (when not ok)}.
 * ok = there are costs and a shipping cost; the rates come from the orders (econRef_).
 */
function econStore_() {
  if (ECON_.store) return ECON_.store;
  const costs = econCosts_(), cfg = econCfg_(), out = { ok: false, fee: ECON.SHIP_FEE, ratio: costs.ratio || ECON.ITEM_RATIO, net: new Map(), why: '' };
  ECON_.store = out;
  if (!costs.count) { out.why = 'ناقص: تاب ' + ECON.TAB; return out; }
  if (cfg.ship === null) { out.why = 'ناقص: costs.shipping'; return out; }
  // The customer's shipping fee: Shopify's total − the products after their discounts (Shopify Orders), last 30 days.
  try {
    if (ss_().getSheetByName(SHOP_ORDERS.TAB)) {
      const H = SHOP_ORDERS.HEADERS, iT = H.indexOf('Total Price'), iN = H.indexOf('Net Sales'), iC = H.indexOf('Created At'), since = shiftKey_(todayKey_(), -ECON.FEE_DAYS);
      let s = 0, n = 0;
      rawRows_(SHOP_ORDERS.TAB, H.length).forEach(r => {
        const t = num_(r[iT]), net = r[iN] === '' || r[iN] === '-' || r[iN] === null ? 0 : num_(r[iN]), day = String(sortKey_(r[iC])).slice(0, 10);
        if (net > 0) out.net.set(String(r[0]), net);
        if (day < since || !(t > 0) || !(net > 0) || t - net < 0 || t - net > 300) return;
        s += t - net; n++;
      });
      if (n >= 20) out.fee = s / n;
    }
  } catch (e) { console.error('econ fee: ' + errText_(e)); }
  out.ok = true;
  return out;
}

/* One order of Orders Raw → its economics (econOrderOf_), once a run: every period asks for the same orders. null without the store's numbers. */
function econOrder_(o) {
  const st = econStore_();
  if (!st.ok) return null;
  const memo = ECON_.byRow || (ECON_.byRow = new WeakMap()), had = memo.get(o);
  if (had) return had;
  const x = econOrderOf_(o, st);
  memo.set(o, x);
  return x;
}
/*
 * {value (what it's worth now), placed (its total when placed: Shopify ROAS), goods, pieces, code (where it stands: D, R,
 * C, S, P, '' = no status yet), m (what it leaves if delivered), lost (what it loses if it comes back)}.
 * Worth now: a delivered one, what she paid (Shopify's total now); else an order edited after it was placed (its net sales
 * now off its total by more than a shipping fee) = its net sales now + the fee; else its total when placed.
 */
function econOrderOf_(o, st) {
  const c = econCfg_(), s = orderStatus_(o[0]), code = s ? String(s.code || '') : '', placed = num_(o[7]), items = lineItems_(o[6]);
  let value = placed;
  if (code === 'D') { if (s.revenue !== null && s.revenue !== undefined && s.revenue !== '') value = num_(s.revenue); }
  else {
    const net = st.net.get(String(o[0])) || 0;
    if (net > 0 && !(placed - net >= 0 && placed - net <= ECON.FEE_MAX)) value = net + st.fee;
  }
  let goods = 0, knownPrice = 0, unknown = false, pieces = 0;
  items.forEach(li => {
    pieces += li.qty > 0 ? li.qty : 1;
    const it = econItem_(li.title);
    if (!it) { unknown = true; return; }
    goods += it.cost * li.qty; knownPrice += it.price * li.qty;
  });
  if (unknown || !items.length) goods += Math.max(0, value - st.fee - knownPrice) * st.ratio;
  return { value: value, placed: placed, goods: goods, pieces: pieces || 1, code: code,
    m: value - goods - c.ship - c.other - c.pack - c.coll * value, lost: c.lost };
}

/*
 * What an order of a period leaves before ads, by where it stands now: delivered = what it left, returned = − its return
 * fee, cancelled before shipping = 0; still open: shipped = ref.ps (delivered ÷ shipped) of what it'd leave, not shipped
 * yet (or no status yet) = the row's delivery rate, like its break-even. ref = econRefOf_.
 */
function econLeft_(x, ref) {
  const m = x.m;
  if (x.code === 'D') return m;
  if (x.code === 'R') return -x.lost;
  if (x.code === 'C') return 0;
  if (!ref) return 0;
  if (x.code === 'S') return ref.ps * m - (1 - ref.ps) * x.lost;
  return ref.rate * (m - ref.rd * x.lost);
}
/*
 * An order's share of the fixed costs, by where it stands now, like econLeft_: delivered = its share of its value
 * (econFixPct_), returned or cancelled = 0 (it was never sold), shipped = ref.ps of it, not shipped yet = the row's rate.
 * What كسبان / خسران after the fixed costs takes off.
 */
function econFixLeft_(x, ref) {
  const f = econFixPct_() * x.value;
  if (!(f > 0) || x.code === 'R' || x.code === 'C') return 0;
  if (x.code === 'D') return f;
  if (!ref) return 0;
  return (x.code === 'S' ? ref.ps : ref.rate) * f;
}

/* The month's fixed costs (costs.fixed_month: salaries, rent, subscriptions; packaging out of them), 0 when empty. */
function econFixMonth_() {
  const n = Number(String(cfgStr_('costs.fixed_month') || '').replace(/[,٬\s]/g, ''));
  return isFinite(n) && n > 0 ? n : 0;
}
/*
 * The fixed costs as a share of a delivered order's value: costs.fixed_month ÷ the last closed month's delivered sales,
 * from the sheet's orders (econRef_: the month's mature days, scaled to the whole month: Nov 1–29 × 30 ÷ 29). 0 without
 * fixed costs or orders. {pct, month, sales} in ECON_.fixInfo for the notes and Health.
 */
function econFixPct_() {
  if (ECON_.fixPct !== undefined) return ECON_.fixPct;
  ECON_.fixPct = 0;
  const F = econFixMonth_();
  if (!F) return 0;
  const R = econRef_(), g = R && R.all;
  if (!g || !(g.v > 0)) return 0;
  const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
  const next = shiftKey_(R.M.from, 32).slice(0, 8) + '01', mEnd = shiftKey_(next, -1);
  const sales = g.v * days(R.M.from, mEnd) / days(R.M.from, R.M.to);
  ECON_.fixInfo = { pct: F / sales, fixed: F, sales: sales, month: ECON.MONTHS[Number(R.M.from.slice(5, 7)) - 1] || '' };
  return (ECON_.fixPct = F / sales);
}

/*
 * كسبان / خسران of a row's period (s = its sums, dupData_; N = its UTM orders with their economics), before and after the
 * fixed costs: what its orders leave (econC − econF, the estimate's share dirC − dirF) − the spend with the tax. An order
 * without its economics leaves the row's break-even (t.contrib after, t.pre.contrib before). null where that can't be said.
 * {pre, post, dirPre, dirPost, dirAll}
 */
function econProfit_(s, plat, t, N) {
  const P = t && t.pre ? t.pre : t || {};
  const unit = x => (typeof x.contrib === 'number' && isFinite(x.contrib) && (x.contrib || x.loss) ? x.contrib : null);
  const uPost = unit(t || {}), uPre = unit(P), meta = plat === 'META';
  const dirAll = meta ? s.direct || 0 : 0, dirN = meta ? Math.min(s.dirN || 0, dirAll) : 0, ad = s.spend * (1 + taxRate_());
  if (uPost === null && !(s.utm <= N && dirAll - dirN < 0.001)) return null;
  if (!(s.spend > 0 || s.utm > 0 || dirAll > 0)) return null;
  const left = (all, withEcon, sum, u) => (withEcon > 0 ? sum : 0) + Math.max(all - withEcon, 0) * (u || 0);
  const dirPre = left(dirAll, dirN, s.dirC || 0, uPre), dirPost = left(dirAll, dirN, (s.dirC || 0) - (s.dirF || 0), uPost);
  return { pre: left(s.utm, N, s.econC || 0, uPre) + dirPre - ad, post: left(s.utm, N, (s.econC || 0) - (s.econF || 0), uPost) + dirPost - ad,
    dirPre: dirPre, dirPost: dirPost, dirAll: dirAll };
}

/*
 * A row that borrowed its account's or the store's break-even (fewer than ECON.REF_MIN orders of its own last month): its
 * تعادل CPP follows its own orders' average of the period (s.rev ÷ s.utm) ÷ that ROAS, after and before the fixed costs, as
 * a row with dearer orders may pay more for one. {aov, cpa, pre} or null (its own break-even, or no orders in the period).
 */
function econOwnCpa_(tg, s) {
  if (!tg || !tg.ref || tg.ref.who === 'أوردرات الكامبين نفسها' || !(s && s.utm > 0 && s.rev > 0)) return null;
  const P = tg.pre || tg, aov = s.rev / s.utm;
  if (!(P.v > 0)) return null;
  return { aov: aov, cpa: tg.v > 0 ? aov / tg.v : 0, pre: aov / P.v };
}

/*
 * The whole store's break-even from its orders of the last 3 closed months that are mature (Q: Sep 1 – Nov 28 on Dec 12),
 * the same steps as a campaign's: be.roas when be.roas_mode is تلقائي. {target (econRefTarget_), roas (before any floor)}
 * or null.
 */
function econStoreQ_() {
  const R = econRef_(), g = R && R.q;
  if (!g || g.n < ECON.REF_MIN || !(g.d > 0)) return null;
  const span = econSpan_(R.Q.from, R.Q.to), t = econRefTarget_({ g: g, who: 'أوردرات المتجر كله', rate: g.d / g.n, rn: g.n, rdel: g.d, rspan: span,
    rd: g.r / g.d, ps: g.d / (g.d + g.r), span: span });
  return t.contrib > 0 ? { target: t, roas: t.aov * (1 + taxRate_()) / t.contrib, pre: t.pre && t.pre.contrib > 0 ? t.pre.aov * (1 + taxRate_()) / t.pre.contrib : null } : null;
}

/* The windows of a day (today when none): M = the last closed month's mature days, W = the last 14 mature days. */
function econWindows_(day) {
  const t = day || todayKey_(), end = shiftKey_(t, -1 - ECON.MATURE), first = t.slice(0, 8) + '01', mEnd = shiftKey_(first, -1), mFrom = mEnd.slice(0, 8) + '01';
  let q = mFrom;
  for (let i = 1; i < 3; i++) q = shiftKey_(q, -1).slice(0, 8) + '01'; // the 1st of the month 2 before the last closed one
  const mTo = end < mEnd ? end : mEnd;
  return { M: { from: mFrom, to: mTo }, W: { from: shiftKey_(end, -(ECON.RATE_DAYS - 1)), to: end }, Q: { from: q, to: mTo } };
}

/*
 * The orders the break-evens come from, once a day (and again when the costs or Settings change), kept in BE_BASKET: the
 * windows M and W (econWindows_) and the orders of each with a status, summed for the whole store (all), each campaign
 * (camp, "META|id" / "TIKTOK|id"), each ad account (acc) and each product sold alone (alone, its normalized name). Sums:
 * {n (placed in M), d, r, c (delivered, returned, cancelled), v (delivered orders' value), g (their goods), k (their
 * pieces), p (the placed orders' totals), nw, dw (placed and delivered in W)}. Only groups with ECON.REF_MIN orders or
 * more are kept. null when the store's numbers aren't there (econStore_).
 */
function econRef_() {
  if (ECON_.ref !== undefined) return ECON_.ref;
  ECON_.ref = null;
  const st = econStore_();
  if (!st.ok) return null;
  const day = todayKey_(), w = econWindows_(day), sig = sha_(JSON.stringify([econCfg_(), econCosts_().count, w, APP.VERSION]));
  let saved = null;
  try { saved = JSON.parse(propGetBig_(ECON.BE_KEY) || 'null'); } catch (e) { saved = null; }
  if (saved && saved.day === day && saved.sig === sig && saved.M) return (ECON_.ref = saved);
  const from = w.Q.from, to = w.M.to > w.W.to ? w.M.to : w.W.to, link = econLinks_(w.M.from < w.W.from ? w.M.from : w.W.from);
  const out = { day: day, sig: sig, M: w.M, W: w.W, Q: w.Q, all: null, q: null, camp: {}, acc: {}, alone: {} }, all = {};
  const add = (map, key, x, inM, inW) => {
    const g = map[key] = map[key] || { n: 0, d: 0, r: 0, c: 0, v: 0, g: 0, k: 0, p: 0, nw: 0, dw: 0 };
    if (inM) {
      g.n++; g.p += x.placed;
      if (x.code === 'D') { g.d++; g.v += x.value; g.g += x.goods; g.k += x.pieces; } else if (x.code === 'R') g.r++; else if (x.code === 'C') g.c++;
    }
    if (inW) { g.nw++; if (x.code === 'D') g.dw++; }
  };
  if (ss_().getSheetByName(APP.T.ORDERS)) recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, from).forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < from || d > to) return;
    const x = econOrder_(o);
    if (!x || !x.code) return; // no status: not in the rates
    const inM = d >= w.M.from && d <= w.M.to, inW = d >= w.W.from && d <= w.W.to;
    if (d <= w.Q.to) add(all, 'q', x, true, false); // the store's last 3 months (be.roas)
    if (!inM && !inW) return;
    const k = econAloneKey_(o[6]), c = econCampOf_(o, link);
    add(all, 'all', x, inM, inW);
    if (k) add(out.alone, k, x, inM, inW);
    if (c.camp) add(out.camp, c.plat + '|' + c.camp, x, inM, inW);
    if (c.acc) add(out.acc, c.plat + '|' + c.acc, x, inM, inW);
  });
  const r2 = g => { ['v', 'g', 'k', 'p'].forEach(f => { g[f] = Math.round(g[f] * 100) / 100; }); return g; };
  const keep = map => Object.keys(map).forEach(k => { if (map[k].n < ECON.REF_MIN && map[k].nw < ECON.REF_MIN) delete map[k]; else r2(map[k]); });
  keep(out.camp); keep(out.acc); keep(out.alone);
  out.all = all.all ? r2(all.all) : null;
  out.q = all.q ? r2(all.q) : null;
  try { propSetBig_(ECON.BE_KEY, JSON.stringify(out)); } catch (e) { console.error('BE_BASKET: ' + errText_(e)); }
  return (ECON_.ref = out);
}
/* Which campaign and ad account every ad, ad set and campaign is in: the Ad Map, and Ads Raw from a month before `from`. */
function econLinks_(from) {
  const out = { adCamp: new Map(), setCamp: new Map(), campAcc: new Map(), adAcc: new Map(), tt: '' }, acc = x => String(x || '').replace(/^act_/i, '').trim();
  if (ss_().getSheetByName(APP.T.ADMAP)) rawRows_(APP.T.ADMAP, ADMAP_HEADERS.length).forEach(r => {
    const p = String(r[AM.PLAT] || '').toUpperCase(), id = String(r[AM.ID] || '').trim(), c = String(r[AM.CAMP_ID] || '').trim();
    if (!id) return;
    if (c) out.adCamp.set(p + '|' + id, c);
    if (r[AM.ACC]) { out.adAcc.set(p + '|' + id, acc(r[AM.ACC])); if (c && !out.campAcc.has(p + '|' + c)) out.campAcc.set(p + '|' + c, acc(r[AM.ACC])); }
  });
  if (ss_().getSheetByName(APP.T.ADS)) recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, shiftKey_(from, -30)).forEach(a => {
    const p = String(a[1] || ''), c = String(a[4] || '').trim(), ad = String(a[8] || '').trim(), set = String(a[6] || '').trim();
    if (!c) return;
    if (ad && !out.adCamp.has(p + '|' + ad)) out.adCamp.set(p + '|' + ad, c);
    if (set && !out.setCamp.has(p + '|' + set)) out.setCamp.set(p + '|' + set, c);
    if (a[2] && !out.campAcc.has(p + '|' + c)) out.campAcc.set(p + '|' + c, acc(a[2]));
  });
  const tts = accounts_('TIKTOK');
  if (tts.length === 1) out.tt = tts[0].id;
  return out;
}
/* An order's platform, campaign and ad account (Meta / TikTok): its ad's campaign, else the campaign ID in its UTM, else its ad set's. */
function econCampOf_(o, link) {
  const plat = String(o[3] || '');
  if (plat !== 'META' && plat !== 'TIKTOK') return { plat: plat, camp: '', acc: '' };
  const ad = String(o[14] || '').trim(), set = String(o[17] || '').trim();
  const camp = (ad && link.adCamp.get(plat + '|' + ad)) || String(o[16] || '').trim() || (set && link.setCamp.get(plat + '|' + set)) || '';
  const acc = (camp && link.campAcc.get(plat + '|' + camp)) || (ad && link.adAcc.get(plat + '|' + ad)) || (plat === 'TIKTOK' ? link.tt : '');
  return { plat: plat, camp: camp, acc: acc };
}
/* The product an order has alone (every piece the same product, any number or color), normalized; '' otherwise. */
function econAloneKey_(raw) {
  const items = lineItems_(raw), key = li => { const it = econItem_(li.title); return norm_(it ? it.name : li.title); };
  if (!items.length) return '';
  const k = key(items[0]);
  return k && items.every(li => key(li) === k) ? k : '';
}

/*
 * The orders a campaign's break-even comes from (the owner's tab «تجربة»): its own of the last closed month when
 * ECON.REF_MIN or more, else its ad account's, else the whole store's ('' and '' = the store). The delivery rate: the
 * campaign's last 14 mature days when ECON.REF_MIN or more there, else the month of the orders the break-even is from.
 * {g (the sums), who, rate, rn / rdel (placed / delivered of the rate), rspan, rd (returned per delivered), ps (delivered
 * per shipped), span}, or null (no orders with a status to go by).
 */
function econRefOf_(plat, camp, acc) {
  const R = econRef_();
  if (!R) return null;
  const memo = ECON_.refOf || (ECON_.refOf = new Map()), key = plat + '|' + camp + '|' + acc;
  if (memo.has(key)) return memo.get(key);
  const ok = g => !!g && g.n >= ECON.REF_MIN && g.d > 0;
  const c = camp ? R.camp[plat + '|' + camp] : null, a = acc ? R.acc[plat + '|' + String(acc).replace(/^act_/i, '').trim()] : null;
  const out = ok(c) ? econPick_(R, c, c.nw >= ECON.REF_MIN, 'أوردرات الكامبين نفسها') : ok(a) ? econPick_(R, a, false, 'أوردرات حساب الإعلان')
    : ok(R.all) ? econPick_(R, R.all, false, 'أوردرات المتجر كله') : null;
  memo.set(key, out);
  return out;
}
function econPick_(R, g, win, who) {
  const rn = win ? g.nw : g.n, rdel = win ? g.dw : g.d;
  return { g: g, who: who, rate: rdel / rn, rn: rn, rdel: rdel, rspan: econSpan_(win ? R.W.from : R.M.from, win ? R.W.to : R.M.to),
    rd: g.r / g.d, ps: g.d / (g.d + g.r), span: econSpan_(R.M.from, R.M.to) };
}
/* A break-even from a reference (econRefOf_): econTarget_ (what a placed order may cost, its value) with the steps for the note. */
function econRefTarget_(ref) {
  const c = econCfg_(), g = ref.g, V = g.v / g.d, G = g.g / g.d, share = ref.rd * c.lost, coll = c.coll * V, pct = econFixPct_(), fix = pct * V;
  const pre = V - G - c.ship - c.other - c.pack - coll - share, be = pre - fix, aov = g.p / g.n;
  const src = ref.who + ' ' + ref.span + ' (' + g.n + ' أوردر، ' + g.d + ' اتسلّم)';
  return Object.assign(econTarget_(be * ref.rate, aov, src, pre * ref.rate), { ref: ref,
    parts: { n: g.n, d: g.d, r: g.r, span: ref.span, value: V, goods: G, pieces: g.k / g.d, coll: coll, share: share, fix: fix, fixPct: pct, pre: pre, be: be,
      rate: ref.rate, rfrom: ref.rdel + ' اتسلّم من ' + ref.rn + ' أوردر ' + ref.rspan, aov: aov } });
}
/* A campaign's break-even (Meta Campaigns; its ad sets and ads show the same), or null without orders to go by. */
function econCampTarget_(plat, camp, acc) {
  const ref = econRefOf_(plat, camp, acc);
  return ref ? econRefTarget_(ref) : null;
}

/*
 * A product's break-even (Products, المنتجات, Product Performance, and a row without orders to go by): {value (a placed
 * order's), contrib (the most it may cost, before be.min_roas), est (its cost is a guess), parts}, or null. The orders of it
 * alone in the last closed month (ECON.REF_MIN or more: the owner's main number), else its price + the customer's shipping
 * fee and its cost, with the delivery rate of the cost tab (ECON.MIN_PRODUCT_ORDERS orders or more there) or the store's,
 * and the store's returns. p = a Products row or a name.
 */
function econProduct_(p) {
  const st = econStore_();
  if (!st.ok || !p) return null;
  const name = typeof p === 'string' ? p : p.name, it = econItem_(name), R = econRef_(), c = econCfg_();
  const g = R ? R.alone[norm_(it ? it.name : name)] : null;
  if (g && g.n >= ECON.REF_MIN && g.d > 0) {
    const t = econRefTarget_(econPick_(R, g, g.nw >= ECON.REF_MIN, 'أوردرات ' + (it ? it.name : name) + ' لوحده'));
    return { value: t.aov, contrib: t.contrib, pre: t.pre ? t.pre.contrib : t.contrib, econ: true, est: false, parts: t.parts, src: t.src };
  }
  const cost = typeof p === 'object' && p.cost !== null && p.cost !== undefined ? p.cost : it ? it.cost : null;
  const price = it ? it.price : typeof p === 'object' ? p.price : null;
  if (cost === null || !(price > 0) || cost >= price) return null;
  const store = econRefOf_('', '', ''), own = it && it.delivery !== null && it.orders >= ECON.MIN_PRODUCT_ORDERS;
  const rate = own ? it.delivery : store ? store.rate : cfgNum_('rates.delivery');
  if (!(rate > 0)) return null;
  const value = price + st.fee, rd = store ? store.rd : 0, share = rd * c.lost, coll = c.coll * value, pct = econFixPct_(), fix = pct * value;
  const pre = value - cost - c.ship - c.other - c.pack - coll - share, be = pre - fix, span = R ? econSpan_(R.M.from, R.M.to) : '';
  return { value: value, contrib: be * rate, pre: pre * rate, econ: true, est: !it || it.est, src: name + ' من سعره وتكلفته',
    parts: { est: true, price: price, fee: st.fee, n: store ? store.g.n : 0, d: store ? store.g.d : 0, r: store ? store.g.r : 0, span: span, value: value,
      goods: cost, pieces: 1, coll: coll, share: share, fix: fix, fixPct: pct, pre: pre, be: be, rate: rate, aov: value,
      rfrom: own ? 'من تاب ' + ECON.TAB + ': ' + it.orders + ' أوردر' : store ? 'المتجر: ' + store.rdel + ' اتسلّم من ' + store.rn + ' أوردر ' + store.rspan : 'rates.delivery' } };
}

/*
 * A break-even from what a placed order may cost before ads (contrib, with tax) and its value: {v: ROAS, aov, cpa (on spend
 * without tax), contrib, real: true, src, floor, pre}. contrib ≤ 0 → v null and loss: the orders lose even with no ads.
 * Never a ROAS under be.min_roas: under it, v = that and cpa = aov ÷ that (floor: true, raw = the computed one). pre: the
 * same before the fixed costs (precontrib; the same as it when not given or no fixed costs).
 */
function econTarget_(contrib, aov, src, precontrib) {
  const out = econTargetOf_(contrib, aov, src);
  out.pre = precontrib === undefined || precontrib === contrib ? econTargetOf_(contrib, aov, src) : econTargetOf_(precontrib, aov, src);
  return out;
}
function econTargetOf_(contrib, aov, src) {
  const tax = 1 + taxRate_(), F = beFloor_();
  if (!(contrib > 0)) return { v: null, aov: aov, cpa: 0, contrib: contrib, real: true, loss: true, src: src };
  const v = aov * tax / contrib;
  if (F > 0 && v < F) return { v: F, raw: v, aov: aov, cpa: aov / F, contrib: contrib, real: true, src: src, floor: true };
  return { v: v, aov: aov, cpa: contrib / tax, contrib: contrib, real: true, src: src };
}

