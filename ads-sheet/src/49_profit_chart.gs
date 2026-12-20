/*
 * The picture at the bottom of Meta Campaigns (1.134.0): every campaign (Meta and TikTok, not the messages ones) that spent
 * more than PCH.MIN_SPEND this month, one row each, with its كسبان / خسران as a bar: what its Shopify orders of the month
 * leave, each by where it stands now, − its spend (econProfit_'s pre, before the fixed costs: the same number as the
 * كسبان / خسران column with الشهر ده in B2, and as the owner's report «ديسمبر لحد 8: كسبنا كام وخسرنا فين»). The biggest
 * loss on top, the biggest win at the bottom; a loss's bar red, growing left from the middle, a win's green, growing right.
 *
 * Worked out once a day (the first draw after PCH.HOUR in the morning, when yesterday's spend and statuses are in), from the
 * 1st of the month to yesterday (on the 1st: the whole month before), and kept in PCH.KEY; every draw in between draws the
 * same rows. Read from the sheet's own tabs only (dupData_): nothing from Meta here.
 */
const PCH = { KEY: 'MCAMP_PROFIT', V: 2, MIN_SPEND: 50, HOUR: 6, RED: '#c62842', GREEN: '#0b7a55',
  // Where it sits on the tab's 30 columns: the account (A), the campaign (E, the name column), the number (F), the loss's bar
  // (G to J) and the win's (K to N): about the same width, so a bar's length means the same on both sides. Spend, orders.
  ACC: 1, NAME: 5, NUM: 6, LOSS: [7, 4], WIN: [11, 4], SPEND: 15, ORDERS: 16 };

/* The period: the 1st of the month to yesterday; on the 1st, the whole month before. */
function pchPeriod_() {
  const to = shiftKey_(todayKey_(), -1);
  return { from: to.slice(0, 8) + '01', to: to };
}

/*
 * The rows to draw: {day, at, from, to, rows: [{name, acc, plat, v, spend, orders, on}], off (why there are none)}. The saved
 * ones when they're today's, or when it's still before PCH.HOUR and there are saved ones; else worked out again and saved.
 */
function pchData_() {
  let saved = null;
  try { saved = JSON.parse(propGetBig_(PCH.KEY) || 'null'); } catch (e) { saved = null; }
  const today = todayKey_(), hour = Number(Utilities.formatDate(new Date(), tz_(), 'H'));
  if (saved && saved.rows && saved.v === PCH.V && (saved.day === today || hour < PCH.HOUR)) return saved;
  const out = pchCompute_(pchPeriod_());
  try { propSetBig_(PCH.KEY, JSON.stringify(out)); } catch (e) { console.error('profit chart: ' + errText_(e)); }
  return out;
}

/* Every campaign of the period that spent more than PCH.MIN_SPEND, with what it left after its ads (before the fixed costs). */
function pchCompute_(per) {
  const out = { v: PCH.V, day: todayKey_(), at: nowText_(), from: per.from, to: per.to, rows: [], off: '', closing: null };
  if (!econStore_().ok) { out.off = 'مفيش تكاليف (تاب ' + ECON.TAB + ')، فمش معروف مين كسبان ومين خسران'; return out; }
  const D = dupData_(per.from, per.to), accs = accounts_('META').concat(accounts_('TIKTOK'));
  const accName = id => { const a = accs.find(x => String(x.id) === String(id)); return a ? a.name || a.id : String(id || ''); };
  ['META', 'TIKTOK'].forEach(p => D[p].camps.forEach(n => {
    const s = n.sum;
    if (!(s.spend > PCH.MIN_SPEND) || checkIsMsg_(n.acc, { name: n.name })) return;
    // No break-even to go by (too few orders with a status): an order without its economics leaves 0 (like Losing).
    const pf = econProfit_(s, p, econCampTarget_(p, n.id, n.acc) || { contrib: 0, loss: true }, s.econN || 0);
    if (!pf || typeof pf.pre !== 'number' || !isFinite(pf.pre)) return;
    out.rows.push({ name: n.name || n.id, acc: accName(n.acc), plat: p, v: Math.round(pf.pre), post: Math.round(pf.post), spend: Math.round(s.spend),
      orders: Math.round((s.utm + (p === 'META' ? s.direct : 0)) * 10) / 10, on: !!n.on });
  }));
  out.rows.sort((a, b) => a.v - b.v);
  out.closing = pchClosingNet_(per);
  if (!out.rows.length) out.off = 'مفيش كامبين صرفت أكتر من ' + PCH.MIN_SPEND + ' جنيه في الفترة دي';
  return out;
}

/*
 * The whole store's NET PROFIT of the period, as Closing works it out (28_closing.gs): what all the store's orders leave − all
 * the spend − each day's share of the fixed costs. For the indicator, next to the campaigns' own; null without the costs tab.
 */
function pchClosingNet_(per) {
  if (!closingEcon_()) return null;
  const days = bizDays_(per.from, per.to, true), n = Number(per.to.slice(8)) - Number(per.from.slice(8)) + 1;
  const fix = econFixMonth_() / closingDays_(per.from.slice(0, 7)) * n;
  return Math.round(Object.keys(days).reduce((t, k) => t + days[k].profit, 0) - fix);
}

/* A bar in one cell (merged across its columns): SPARKLINE of the size, all bars on the same scale (max). */
function pchBar_(v, max, color, rtl) {
  if (!(v > 0) || !(max > 0)) return '';
  return '=SPARKLINE(' + v + ',{"charttype","bar";"max",' + max + ';"color1","' + color + '"' + (rtl ? ';"rtl",true' : '') + '})';
}

/*
 * Draws the picture on the grid from row r (W columns); every row it adds goes in ids (the tab's rows, like its bands).
 * Returns the row after it.
 */
function pchDraw_(g, r, W, ids) {
  const P = pchData_(), rows = P.rows || [], push = () => { ids.push(['#' + r, 0, 0]); r++; };
  const day = k => { const p = String(k || '').split('-').map(Number); return p.length === 3 ? Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'd MMM') : ''; };
  const money = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v)).toLocaleString('en-US');
  const won = rows.filter(x => x.v > 0), lost = rows.filter(x => x.v < 0), sum = list => list.reduce((s, x) => s + x.v, 0);
  g.set(r, 1, '📊 الصورة كلها: كسبان / خسران كل كامبين صرفت أكتر من ' + PCH.MIN_SPEND + ' جنيه — من ' + day(P.from) + ' لـ ' + day(P.to) +
    ' (بيتحدث مرة في اليوم، آخر تحديث ' + (P.at || '') + ')', { bg: '#111827', fc: '#ffffff', b: 'bold' });
  g.fill(r, 2, W - 1, { bg: '#111827' });
  g.merge(r, 1, 1, W);
  push();
  if (!rows.length) {
    g.set(r, 1, P.off || 'مفيش', { fc: '#6b7280' }); g.merge(r, 1, 1, W); push();
    g.set(r, 1, ''); push();
    return r;
  }
  // The summary: how many won and lost and how much, and the whole month after the ads.
  const tot = sum(rows), mid = { va: 'middle', b: 'bold' };
  g.set(r, 1, 'كسبانين: ' + won.length + ' كامبين بـ ' + money(sum(won)), Object.assign({ fc: '#38761d' }, mid)); g.merge(r, 1, 1, 5);
  g.set(r, 6, 'خسرانين: ' + lost.length + ' كامبين بـ ' + money(sum(lost)), Object.assign({ fc: '#cc0000' }, mid)); g.merge(r, 6, 1, 5);
  g.set(r, 11, 'الصافي بعد الإعلانات: ' + money(tot), Object.assign({ fc: tot >= 0 ? '#38761d' : '#cc0000' }, mid)); g.merge(r, 11, 1, 6);
  // 1.141.0: and after the fixed costs (their orders' share, the same as the indicator at the bottom)
  const net = rows.reduce((t, x) => t + (typeof x.post === 'number' ? x.post : 0), 0);
  g.set(r, 17, 'الصافي بعد المصاريف الثابتة: ' + money(net), Object.assign({ fc: net >= 0 ? '#38761d' : '#cc0000' }, mid)); g.merge(r, 17, 1, 7);
  push();
  g.set(r, 1, 'كسبان / خسران = نفس عمود كسبان / خسران لو B2 على «الشهر ده»: كل أوردر شوبيفاي بحالته دلوقتي (اتسلّم، رجع، اتلغى، لسه مفتوح بنسب الكامبين) − الصرف، قبل المصاريف الثابتة. ' +
    'الخسارة شمال (أحمر) والكسب يمين (أخضر)، والأعمدة كلها بنفس المقياس. من غير كامبينات المسجات.', { fc: '#374151', wr: true, va: 'middle' });
  g.merge(r, 1, 1, W);
  push();
  const head = { bg: '#fff200', b: 'bold', al: 'center', va: 'middle' };
  g.fill(r, 1, W, { bg: '#fff200' });
  g.set(r, PCH.ACC, 'الحساب', head); g.merge(r, PCH.ACC, 1, PCH.NAME - PCH.ACC);
  g.set(r, PCH.NAME, 'الكامبين', head);
  g.set(r, PCH.NUM, 'كسبان / خسران (جنيه)', head);
  g.set(r, PCH.LOSS[0], '◀ خسران', Object.assign({}, head, { fc: '#cc0000' })); g.merge(r, PCH.LOSS[0], 1, PCH.LOSS[1]);
  g.set(r, PCH.WIN[0], 'كسبان ▶', Object.assign({}, head, { fc: '#38761d' })); g.merge(r, PCH.WIN[0], 1, PCH.WIN[1]);
  g.set(r, PCH.SPEND, 'الصرف', head);
  g.set(r, PCH.ORDERS, 'أوردرات شوبيفاي', head);
  push();
  const max = rows.reduce((m, x) => Math.max(m, Math.abs(x.v)), 0);
  rows.forEach(x => {
    const st = { va: 'middle' };
    g.set(r, PCH.ACC, x.acc + (x.plat === 'TIKTOK' ? ' (TikTok)' : ''), Object.assign({ fc: '#4b5563' }, st)); g.merge(r, PCH.ACC, 1, PCH.NAME - PCH.ACC);
    g.set(r, PCH.NAME, x.name + (x.on ? '' : ' (واقفة)'), Object.assign({ al: 'right' }, st));
    g.set(r, PCH.NUM, x.v, Object.assign({ nf: '+#,##0;-#,##0;0', al: 'center', b: 'bold', fc: x.v > 0 ? '#38761d' : x.v < 0 ? '#cc0000' : '#000000' }, st));
    g.set(r, PCH.LOSS[0], pchBar_(x.v < 0 ? -x.v : 0, max, PCH.RED, true), st); g.merge(r, PCH.LOSS[0], 1, PCH.LOSS[1]);
    g.set(r, PCH.WIN[0], pchBar_(x.v > 0 ? x.v : 0, max, PCH.GREEN, false), st); g.merge(r, PCH.WIN[0], 1, PCH.WIN[1]);
    g.set(r, PCH.SPEND, x.spend, Object.assign({ nf: '#,##0', al: 'center' }, st));
    g.set(r, PCH.ORDERS, x.orders, Object.assign({ nf: '#,##0.#', al: 'center' }, st));
    push();
  });
  // The indicator (1.138.0): the campaigns' net after everything, their orders' share of the fixed costs too (the same as the
  // بعد الثابتة column), and the whole store's NET PROFIT of the same days (Closing) under it.
  const post = rows.reduce((t, x) => t + (typeof x.post === 'number' ? x.post : 0), 0), bg = post >= 0 ? '#0b7a55' : '#c62842';
  g.set(r, 1, ''); push();
  g.set(r, 1, '💰 صافي ربح الكامبينات دي بعد كل حاجة', { bg: bg, fc: '#ffffff', b: 'bold', al: 'center', va: 'middle' });
  g.fill(r, 2, 9, { bg: bg }); g.merge(r, 1, 1, 10);
  g.set(r, 11, post, { nf: '+#,##0;-#,##0;0', bg: bg, fc: '#ffffff', b: 'bold', al: 'center', va: 'middle' });
  g.fill(r, 12, W - 11, { bg: bg }); g.merge(r, 11, 1, W - 10);
  push();
  g.set(r, 1, 'بعد الإعلانات والبضاعة والشحن والتغليف والمرتجع، وبعد نصيب أوردرات الكامبينات دي من المصاريف الثابتة (نفس عمود «بعد الثابتة»). ' +
    'أوردرات من غير كامبين معروفة (بايو، أورجانيك، مجهولة) مش جواه.', { fc: '#374151', wr: true, va: 'middle' });
  g.merge(r, 1, 1, W);
  push();
  if (typeof P.closing === 'number') {
    g.set(r, 1, 'صافي الشركة كلها في Closing لنفس الأيام (كل الأوردرات − كل الصرف − المصاريف الثابتة كاملة)', { b: 'bold', va: 'middle' });
    g.merge(r, 1, 1, 10);
    g.set(r, 11, P.closing, { nf: '+#,##0;-#,##0;0', b: 'bold', al: 'center', va: 'middle', fc: P.closing >= 0 ? '#38761d' : '#cc0000' });
    g.merge(r, 11, 1, W - 10);
    push();
  }
  g.set(r, 1, ''); push();
  return r;
}
