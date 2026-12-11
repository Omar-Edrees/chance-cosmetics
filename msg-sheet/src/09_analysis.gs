/*
 * Msg Analysis (last 30 days): campaign ranking with what to do next, the daily messages and cost per message, and the
 * manual orders by source week by week, each table with its chart.
 */
const ANALYSIS = { W: 10, DAYS: 30 };

/*
 * What to do with a campaign, against the average of the messages campaigns:
 * TOO EARLY (under 3 days or 30 messages), STOP (cost / order twice the average, or no order after 3 average orders'
 * spend), SCALE (cheaper orders and normal messages), FIX CREATIVE (messages 25% dearer), FIX FUNNEL (cheap messages
 * that don't close), else KEEP.
 */
function verdict_(x, avg) {
  if (x.days < 3 || x.msgs < 30) return 'TOO EARLY';
  const cpm = x.spend / x.msgs, conv = x.orders / x.msgs, cpo = x.orders ? x.spend / x.orders : Infinity;
  if ((x.orders && avg.cpo && cpo >= 2 * avg.cpo) || (!x.orders && avg.cpo && x.spend >= 3 * avg.cpo)) return 'STOP';
  if (avg.cpo && cpo <= 0.9 * avg.cpo && cpm <= 1.1 * avg.cpm) return 'SCALE';
  if (cpm > 1.25 * avg.cpm) return 'FIX CREATIVE';
  if (cpm <= avg.cpm && conv < 0.8 * avg.conv) return 'FIX FUNNEL';
  return 'KEEP';
}

function renderAnalysis_(md, orders) {
  const C = MSG.C, W = ANALYSIS.W, g = newGrid_(W), today = todayKey_(), from = shiftKey_(today, -(ANALYSIS.DAYS - 1));
  const A = campaignAgg_(md, orders, from, today), get = k => A.agg[k] || { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0 };
  g.set(1, 1, 'MESSAGES ANALYSIS — last ' + ANALYSIS.DAYS + ' days', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, W - 1, { bg: C.DARK }); g.merge(1, 1, 1, W); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, shortDate_(from) + ' → ' + shortDate_(today) + '   ·   الألوان مقارنة بمتوسط كامبينات المسجات', { fc: C.MUTED });
  g.merge(2, 1, 1, W);

  // ranking
  const camps = md.ent.filter(e => e.level === 'campaign' && e.kind === 'msg' && get('c|' + e.id).spend > 0)
    .sort((a, b) => get('c|' + b.id).spend - get('c|' + a.id).spend);
  const t = camps.reduce((s, e) => { const x = get('c|' + e.id); s.spend += x.spend; s.msgs += x.msgs; s.orders += x.orders; return s; }, { spend: 0, msgs: 0, orders: 0 });
  const avg = { cpm: t.msgs ? t.spend / t.msgs : 0, conv: t.msgs ? t.orders / t.msgs : 0, cpo: t.orders ? t.spend / t.orders : 0 };
  let r = 4;
  g.set(r, 1, 'CAMPAIGN RANKING — what to do next', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.SEC }); g.merge(r, 1, 1, W);
  r++;
  ['Campaign', 'Campaign ID', 'Best Ad (code)', 'Spend', 'Msgs', 'Cost / Msg', 'Msg → Order', 'Cost / Order', 'Days to 1st order', 'Verdict']
    .forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  r++;
  const VCOL = { 'SCALE': C.GREEN, 'KEEP': C.BLUE, 'FIX FUNNEL': C.YEL, 'FIX CREATIVE': C.YEL, 'STOP': C.RED, 'TOO EARLY': C.LAB };
  camps.forEach(e => {
    const x = get('c|' + e.id), mine = orders.filter(o => o.campaign_id === e.id && !o.cancelled && (o.final === MSG.SRC.MSG || o.final === MSG.SRC.CONV));
    const byCode = {};
    mine.forEach(o => { if (o.adCode) byCode[o.adCode] = (byCode[o.adCode] || 0) + 1; });
    let best = Object.keys(byCode).sort((a, b) => byCode[b] - byCode[a])[0] || '';
    if (!best) {
      const ads = md.ent.filter(a => a.level === 'ad' && a.campaign_id === e.id && a.code).sort((a, b) => get('a|' + b.id).msgs - get('a|' + a.id).msgs);
      best = ads.length && get('a|' + ads[0].id).msgs ? ads[0].code : '—';
    }
    const first = mine.map(o => o.key).sort()[0], days = e.start ? daysBetween_(e.start, today) : 99;
    const cpm = div_(x.spend, x.msgs), conv = div_(x.orders, x.msgs), cpo = div_(x.spend, x.orders), v = verdict_(Object.assign({ days: days }, x), avg);
    [[e.name, { b: 'bold' }], [e.id, { al: 'center', nf: '@', fc: '#555555' }], [best, { al: 'center', b: 'bold', fc: C.LINK }],
      [x.spend, { nf: MSG.NF.MONEY }], [x.msgs, { nf: MSG.NF.MONEY }],
      [cpm === '' ? '—' : cpm, { nf: MSG.NF.COST, bg: cpm === '' ? null : cpm <= avg.cpm ? C.GREEN : C.RED }],
      [conv === '' ? '—' : conv, { nf: MSG.NF.PCT, bg: conv === '' ? null : conv >= avg.conv ? C.GREEN : C.RED }],
      [cpo === '' ? '—' : cpo, { nf: MSG.NF.MONEY, bg: cpo === '' || !avg.cpo ? null : cpo <= avg.cpo ? C.GREEN : C.RED }],
      [first && e.start ? Math.max(0, daysBetween_(e.start, first)) : '—', { al: 'center' }], [v, { al: 'center', b: 'bold', bg: VCOL[v] }]]
      .forEach((c, i) => g.set(r, i + 1, c[0], c[1]));
    r++;
  });
  g.set(r, 1, 'SCALE = أوردرات أرخص من المتوسط · FIX FUNNEL = مسجات رخيصة بس قليل منها بيتقفل، يعني المشكلة في الرد · FIX CREATIVE = المسجات نفسها غالية · STOP = تكلفة الأوردر ضعف المتوسط أو مفيش أوردرات · TOO EARLY = أقل من 3 أيام أو 30 مسج',
    { fc: C.MUTED, wr: true, al: 'right' });
  g.merge(r, 1, 1, W);
  r += 2;

  // daily
  const dailyTop = r;
  g.set(r, 1, 'DAILY — messages campaigns', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, 5, { bg: C.SEC }); g.merge(r, 1, 1, 6);
  r++;
  ['Date', 'Spend', 'Msgs', 'Cost / Msg', 'Orders', 'Cost / Order'].forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  const dailyHead = r;
  r++;
  for (let i = ANALYSIS.DAYS - 1; i >= 0; i--) {
    const d = shiftKey_(today, -i);
    let sp = 0, ms = 0;
    md.raw.forEach(x => { if (x.date === d && x.kind === 'msg') { sp += x.spend; ms += x.msgs; } });
    const n = orders.filter(o => o.key === d && !o.cancelled && o.final === MSG.SRC.MSG).length;
    [[Utilities.formatDate(keyToDate_(d), 'UTC', 'dd-MMM'), { al: 'center', nf: '@' }], [sp, { nf: MSG.NF.MONEY }], [ms, { nf: MSG.NF.MONEY }],
      [ms ? sp / ms : 0, { nf: MSG.NF.COST }], [n, {}], [n ? sp / n : 0, { nf: MSG.NF.MONEY }]].forEach((c, j) => g.set(r, j + 1, c[0], c[1]));
    r++;
  }
  const dailyEnd = r - 1;
  r++;

  // weekly by source
  const SRCS = [MSG.SRC.MSG, MSG.SRC.CONV, MSG.SRC.ORG, MSG.SRC.WEB, MSG.SRC.FOLLOW, MSG.SRC.PEND, MSG.SRC.OTHER];
  g.set(r, 1, 'MANUAL ORDERS BY SOURCE — per week', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, SRCS.length, { bg: C.SEC }); g.merge(r, 1, 1, SRCS.length + 1);
  r++;
  ['Week'].concat(SRCS).forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  const weekHead = r;
  r++;
  for (let w = 4; w >= 0; w--) {
    const a = shiftKey_(today, -(w * 7 + 6)), b = shiftKey_(today, -w * 7);
    g.set(r, 1, Utilities.formatDate(keyToDate_(a), 'UTC', 'dd-MMM') + ' → ' + Utilities.formatDate(keyToDate_(b), 'UTC', 'dd-MMM'), { nf: '@' });
    SRCS.forEach((s, i) => g.set(r, i + 2, orders.filter(o => o.key >= a && o.key <= b && !o.cancelled &&
      (o.final === s || (s === MSG.SRC.PEND && o.final === MSG.SRC.NOMOD))).length, {}));
    r++;
  }
  const weekEnd = r - 1;

  const sh = ensureTab_(MSG.T.ANALYSIS);
  writeGrid_(sh, g);
  [320, 150, 110, 90, 80, 90, 90, 90, 100, 110].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  // charts (drawn again every update)
  if (typeof Charts === 'undefined') return;
  sh.getCharts().forEach(c => sh.removeChart(c));
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.COMBO)
    .addRange(sh.getRange(dailyHead, 1, dailyEnd - dailyHead + 1, 1)).addRange(sh.getRange(dailyHead, 3, dailyEnd - dailyHead + 1, 2))
    .setOption('title', 'Daily messages & cost per message').setOption('seriesType', 'bars')
    .setOption('series', { 0: { type: 'bars', targetAxisIndex: 0, color: '#93b4f5' }, 1: { type: 'line', targetAxisIndex: 1, color: '#e37400' } })
    .setOption('width', 760).setOption('height', 320).setPosition(dailyTop, 8, 0, 0).build());
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.COLUMN).addRange(sh.getRange(weekHead, 1, weekEnd - weekHead + 1, SRCS.length + 1))
    .setOption('title', 'Manual orders by source — per week').setOption('isStacked', true)
    .setOption('colors', ['#1d4ed8', '#0f766e', '#f9ab00', '#34a853', '#9aa0a6', '#f4cccc', '#d7aefb'])
    .setOption('width', 760).setOption('height', 320).setPosition(weekHead, SRCS.length + 3, 0, 0).build());
}
