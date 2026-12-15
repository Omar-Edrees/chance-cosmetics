/*
 * Msg Campaigns: every messages campaign that spent this month. The ones that spent in the period picked in B2 (Today ...
 * This month) with the period's numbers; under them, the ones that spent this month but not in the period, with the
 * month's numbers. Each with its ad sets and ads under a + (row groups); then the conversion campaigns that brought messages, then the other sources.
 * A campaign that started today is yellow with NEW. Numbers: Meta Raw; orders: Manual Orders.
 */
const CAMPS = { W: 14, PERIOD_ROW: 2, PERIOD_COL: 2, MAX_CONV: 15 };

function campaignAgg_(md, orders, from, to) {
  const agg = {}, kids = {}, add = (k, f) => { const x = agg[k] = agg[k] || { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0 }; f(x); };
  md.raw.forEach(r => {
    if (r.date < from || r.date > to) return;
    const f = x => { x.spend += r.spend; x.msgs += r.msgs; };
    add('c|' + r.campaign_id, f);
    if (r.adset_id) { add('s|' + r.adset_id, f); (kids['c|' + r.campaign_id] = kids['c|' + r.campaign_id] || {})[r.adset_id] = true; }
    if (r.ad_id) { add('a|' + r.ad_id, f); (kids['s|' + r.adset_id] = kids['s|' + r.adset_id] || {})[r.ad_id] = true; }
  });
  orders.forEach(o => {
    if (o.key < from || o.key > to || o.cancelled) return;
    if ((o.final === MSG.SRC.MSG || o.final === MSG.SRC.CONV) && o.campaign_id) {
      const f = x => { x.orders += 1; x.rev += num_(o.total); };
      add('c|' + o.campaign_id, f);
      if (o.adset_id) add('s|' + o.adset_id, f);
      if (o.ad_id) add('a|' + o.ad_id, f);
    } else if ((o.final === MSG.SRC.PEND || o.final === MSG.SRC.NOMOD) && o.suggested) add('c|' + o.suggested, x => { x.pending += 1; });
  });
  return { agg: agg, kids: kids };
}

function renderCampaigns_(md, orders) {
  const C = MSG.C, W = CAMPS.W, g = newGrid_(W), today = todayKey_(), sh = ensureTab_(MSG.T.CAMPS);
  let period = sh.getLastRow() >= CAMPS.PERIOD_ROW ? String(sh.getRange(CAMPS.PERIOD_ROW, CAMPS.PERIOD_COL).getValue()).trim() : '';
  if (MSG.PERIODS.indexOf(period) < 0) period = 'This month';
  const pr = periodRange_(period, today), from = pr[0], to = pr[1], A = campaignAgg_(md, orders, from, to), agg = A.agg;
  const z = { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0 }, get = k => agg[k] || z, name = id => campaignName_(md, id);

  // --- header
  g.set(1, 1, 'CHANCE — MESSAGES CAMPAIGNS', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, W - 1, { bg: C.DARK }); g.merge(1, 1, 1, W); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'Breakdown', { bg: C.LAB, b: 'bold' });
  g.set(2, 2, period, { bg: C.BLUE, b: 'bold' });
  g.dv.push([2, 2, MSG.PERIODS, false]);
  g.set(2, 3, 'Last Update', { bg: C.LAB, b: 'bold' });
  g.set(2, 4, (getStatus_('LAST') || '—') + '   ·   v' + MSG.VERSION, {}); g.merge(2, 4, 1, 3);
  g.set(2, 8, 'NEW (أصفر) = كامبين طالعة النهارده   ·   ' + shortDate_(from) + (from === to ? '' : ' → ' + shortDate_(to)), { bg: C.YEL, b: 'bold', al: 'center' });
  g.fill(2, 9, W - 8, { bg: C.YEL }); g.merge(2, 8, 1, W - 7);

  // --- campaigns of the messages accounts that spent
  const all = msgCampaigns_(md);
  const camps = all.filter(e => (get('c|' + e.id).spend > 0 || get('c|' + e.id).msgs > 0))
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : get('c|' + b.id).spend - get('c|' + a.id).spend));
  const tot = camps.reduce((t, e) => { const x = get('c|' + e.id); t.spend += x.spend; t.msgs += x.msgs; t.orders += x.orders; t.rev += x.rev; t.pending += x.pending; return t; },
    { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0 });
  const avgCpm = div_(tot.spend, tot.msgs), avgCpo = div_(tot.spend, tot.orders);
  const inRange = orders.filter(o => o.key >= from && o.key <= to && !o.cancelled);
  const notReviewed = orders.filter(needsReview_).length;

  // --- KPI cards
  const cards = [['SPEND', tot.spend, MSG.NF.MONEY, 1, 2], ['MESSAGES', tot.msgs, MSG.NF.MONEY, 3, 1], ['COST / MSG', avgCpm, MSG.NF.COST, 4, 2],
    ['MANUAL ORDERS', inRange.length, MSG.NF.INT, 6, 2], ['FROM MSG CAMPAIGNS', tot.orders, MSG.NF.INT, 8, 2], ['COST / ORDER', avgCpo, MSG.NF.MONEY, 10, 1],
    ['MSG → ORDER', div_(tot.orders, tot.msgs), MSG.NF.PCT, 11, 2], ['NOT REVIEWED', notReviewed, MSG.NF.INT, 13, 2]];
  cards.forEach(k => {
    g.set(4, k[3], k[0], { bg: C.LAB, b: 'bold', al: 'center' }); g.fill(4, k[3] + 1, k[4] - 1, { bg: C.LAB }); g.merge(4, k[3], 1, k[4]);
    g.set(5, k[3], k[1] === '' ? '—' : k[1], { b: 'bold', al: 'center', nf: k[2], bg: k[0] === 'NOT REVIEWED' && k[1] ? C.YEL : null });
    g.merge(5, k[3], 1, k[4]); g.big.push([5, k[3], k[4], 18]);
  });

  // --- message campaigns: the ones that spent in the period, then the rest of the month's (their month numbers)
  let r = 7;
  g.set(r, 1, 'MESSAGE CAMPAIGNS — كل كامبين صرفت الشهر ده', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.SEC }); g.merge(r, 1, 1, W);
  r++;
  ['Ad Code', 'Campaign  ›  Ad set  ›  Ad', 'ID', 'Start Date', 'Days', 'Spend', 'Msgs', 'Cost / Msg', 'Orders ✔', 'Pending', 'Msg → Order',
    'Cost / Order', 'ROAS', 'Status'].forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  r++;
  const line = (lvl, e, x, isNew, avg) => {
    const bg = isNew ? C.YEL : lvl === 0 ? null : lvl === 1 ? '#f8fafd' : null, pre = ['', '↳ ', '      ↳ '][lvl];
    const cpm = div_(x.spend, x.msgs), cpo = div_(x.spend, x.orders);
    const good = (v, a) => (lvl || v === '' || a === '' ? bg : v <= a ? C.GREEN : C.RED);
    const cells = [
      [lvl === 2 ? e.code : '', { al: 'center', b: 'bold', fc: C.LINK }], [pre + e.name + (isNew ? '   NEW' : ''), { b: lvl === 0 ? 'bold' : 'normal' }],
      [e.id, { al: 'center', nf: '@', fc: '#555555' }], [shortDate_(e.start), { al: 'center' }], [e.start ? daysBetween_(e.start, today) : '', { al: 'center' }],
      [x.spend, { nf: MSG.NF.MONEY, b: lvl === 0 ? 'bold' : 'normal' }], [x.msgs, { nf: MSG.NF.MONEY }], [cpm === '' ? '—' : cpm, { nf: MSG.NF.COST, bg: good(cpm, avg.cpm) }],
      [x.orders, { b: 'bold' }], [x.pending || '', { bg: x.pending ? C.YEL : bg }], [x.msgs ? x.orders / x.msgs : '—', { nf: MSG.NF.PCT }],
      [cpo === '' ? '—' : cpo, { nf: MSG.NF.MONEY, bg: good(cpo, avg.cpo) }], [x.spend && x.rev ? x.rev / x.spend : '—', { nf: MSG.NF.RATIO }],
      [statusText_(e.status), { al: 'center', fc: /ACTIVE/.test(e.status) && !/_/.test(e.status) ? C.FINAL : C.MUTED, b: 'bold' }]
    ];
    cells.forEach((v, c) => g.set(r, c + 1, v[0], Object.assign({ bg: bg }, v[1], v[1].bg !== undefined ? { bg: v[1].bg } : {})));
    r++;
  };
  // a campaign line, its ad sets under one +, and each ad set's ads under another
  const block = (c, Ax, avg) => {
    const gx = k => Ax.agg[k] || z;
    line(0, c, gx('c|' + c.id), c.start === today, avg);
    const first = r;
    Object.keys(Ax.kids['c|' + c.id] || {}).sort((a, b) => gx('s|' + b).spend - gx('s|' + a).spend).forEach(sid => {
      line(1, md.byId[sid] || { id: sid, name: sid, start: '', status: '' }, gx('s|' + sid), false, avg);
      const adFirst = r;
      Object.keys(Ax.kids['s|' + sid] || {}).sort((a, b) => gx('a|' + b).spend - gx('a|' + a).spend).forEach(aid => {
        line(2, md.byId[aid] || { id: aid, name: aid, start: '', status: '', code: '' }, gx('a|' + aid), false, avg);
      });
      if (r > adFirst) g.groups.push([adFirst, r - adFirst, 2]);
    });
    if (r > first) g.groups.push([first, r - first, 1]);
  };
  const tb = { bg: C.TOT, b: 'bold' };
  const totalRow = (label, t, cpmAvg, cpoAvg) => {
    g.fill(r, 1, W, tb);
    g.set(r, 2, label, tb);
    [[6, t.spend, MSG.NF.MONEY], [7, t.msgs, MSG.NF.MONEY], [8, cpmAvg, MSG.NF.COST], [9, t.orders, MSG.NF.INT], [10, t.pending || '', MSG.NF.INT],
      [11, div_(t.orders, t.msgs), MSG.NF.PCT], [12, cpoAvg, MSG.NF.MONEY], [13, div_(t.rev, t.spend), MSG.NF.RATIO]]
      .forEach(x => g.set(r, x[0], x[1] === '' ? '—' : x[1], Object.assign({ nf: x[2] }, tb)));
    r++;
  };
  camps.forEach(c => block(c, A, { cpm: avgCpm, cpo: avgCpo }));
  const m0 = monthStart_(today), monthOnly = from === m0 && to === today ? [] : (() => {
    const M = campaignAgg_(md, orders, m0, today), gm = k => M.agg[k] || z, shown = {};
    camps.forEach(c => { shown[c.id] = true; });
    const list = all.filter(e => !shown[e.id] && gm('c|' + e.id).spend > 0)
      .sort((a, b) => gm('c|' + b.id).spend - gm('c|' + a.id).spend);
    return list.map(e => ({ e: e, M: M }));
  })();
  if (!camps.length && !monthOnly.length) { g.set(r, 2, 'مفيش كامبين مسجات صرفت في الفترة دي', { fc: C.MUTED }); r++; }
  if (camps.length || !monthOnly.length) totalRow('TOTAL — ' + camps.length + ' campaigns  (' + period + ')', tot, avgCpm, avgCpo);
  if (monthOnly.length) {
    const M = monthOnly[0].M, mt = monthOnly.reduce((t, x) => { const v = M.agg['c|' + x.e.id]; ['spend', 'msgs', 'orders', 'rev', 'pending'].forEach(k => { t[k] += v[k]; }); return t; },
      { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0 });
    const mAvg = { cpm: div_(mt.spend, mt.msgs), cpo: div_(mt.spend, mt.orders) };
    g.set(r, 1, 'صرفت الشهر ده ومصرفتش في ' + period + '  ·  الأرقام هنا للشهر كله: ' + shortDate_(m0) + ' → ' + shortDate_(today), { bg: C.LAB, b: 'bold', fc: C.MUTED, al: 'right' });
    g.fill(r, 2, W - 1, { bg: C.LAB }); g.merge(r, 1, 1, W);
    r++;
    monthOnly.forEach(x => block(x.e, M, mAvg));
    totalRow('TOTAL — ' + monthOnly.length + ' campaigns  (This month)', mt, mAvg.cpm, mAvg.cpo);
  }
  const inMonth = {};
  monthOnly.forEach(x => { inMonth[x.e.id] = true; });
  const idle = md.ent.filter(e => e.level === 'campaign' && e.kind === 'msg' && e.status === 'ACTIVE' && !(get('c|' + e.id).spend > 0) && !inMonth[e.id]).length;
  if (idle) {
    g.set(r, 1, '▸ ' + idle + ' كامبين تانية حالتها ACTIVE في Meta بس ماصرفتش في الفترة دي، فمش محسوبة شغالة', { fc: C.MUTED, al: 'right', bg: C.NOTE });
    g.fill(r, 2, W - 1, { bg: C.NOTE }); g.merge(r, 1, 1, W); r++;
  }

  // --- conversion ads that bring messages
  r++;
  g.set(r, 1, 'CONVERSION ADS THAT ALSO BRING MESSAGES  (Sales accounts)', { bg: C.CONV, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.CONV }); g.merge(r, 1, 1, W);
  r++;
  ['', 'Campaign', 'ID', 'Start Date', 'Days', 'Spend', 'Msgs', '', 'Orders ✔', 'Pending', 'Msg → Order', '', '', 'Status'].forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  r++;
  const conv = md.ent.filter(e => e.level === 'campaign' && e.kind === 'sales' && get('c|' + e.id).msgs > 0)
    .sort((a, b) => get('c|' + b.id).msgs - get('c|' + a.id).msgs);
  const ctot = { spend: 0, msgs: 0, orders: 0, pending: 0 };
  conv.forEach((e, i) => {
    const x = get('c|' + e.id);
    ctot.spend += x.spend; ctot.msgs += x.msgs; ctot.orders += x.orders; ctot.pending += x.pending;
    if (i >= CAMPS.MAX_CONV) return;
    [[2, e.name, {}], [3, e.id, { al: 'center', nf: '@', fc: '#555555' }], [4, shortDate_(e.start), { al: 'center' }], [5, e.start ? daysBetween_(e.start, today) : '', { al: 'center' }],
      [6, x.spend, { nf: MSG.NF.MONEY }], [7, x.msgs, { nf: MSG.NF.MONEY }], [9, x.orders, { b: 'bold' }], [10, x.pending || '', { bg: x.pending ? C.YEL : null }],
      [11, x.orders / x.msgs, { nf: MSG.NF.PCT }], [14, statusText_(e.status), { al: 'center', b: 'bold', fc: e.status === 'ACTIVE' ? C.FINAL : C.MUTED }]]
      .forEach(v => g.set(r, v[0], v[1], v[2]));
    r++;
  });
  if (conv.length > CAMPS.MAX_CONV) {
    g.set(r, 2, '+ ' + (conv.length - CAMPS.MAX_CONV) + ' campaigns more', { fc: C.MUTED }); r++;
  }
  g.fill(r, 1, W, tb);
  g.set(r, 2, 'TOTAL — conversion ads', tb);
  [[6, ctot.spend, MSG.NF.MONEY], [7, ctot.msgs, MSG.NF.MONEY], [9, ctot.orders, MSG.NF.INT], [10, ctot.pending || '', MSG.NF.INT],
    [11, div_(ctot.orders, ctot.msgs), MSG.NF.PCT]].forEach(x => g.set(r, x[0], x[1] === '' ? '—' : x[1], Object.assign({ nf: x[2] }, tb)));
  r += 2;

  // --- other sources
  g.set(r, 1, 'ALL MANUAL ORDERS BY SOURCE', { bg: C.GRAYSEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.GRAYSEC }); g.merge(r, 1, 1, W);
  r++;
  g.set(r, 2, 'Source', thSt_()); g.set(r, 9, 'Orders', thSt_()); g.set(r, 11, 'Share', thSt_());
  [1, 3, 4, 5, 6, 7, 8, 10, 12, 13, 14].forEach(c => g.set(r, c, '', thSt_()));
  r++;
  [MSG.SRC.MSG, MSG.SRC.CONV, MSG.SRC.ORG, MSG.SRC.WEB, MSG.SRC.FOLLOW, MSG.SRC.PEND, MSG.SRC.NOMOD, MSG.SRC.OTHER].forEach(s => {
    const n = inRange.filter(o => o.final === s).length;
    if (!n && s !== MSG.SRC.ORG) return;
    g.set(r, 2, s, { b: 'bold', bg: s === MSG.SRC.PEND ? C.YEL : null });
    g.set(r, 9, n, { b: 'bold' });
    g.set(r, 11, div_(n, inRange.length), { nf: MSG.NF.PCT });
    r++;
  });

  writeGrid_(sh, g);
  sh.setFrozenRows(2);
  [60, 360, 150, 84, 50, 80, 64, 70, 70, 64, 74, 80, 60, 100].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}
/*
 * The messages accounts' campaigns: Meta Entities, plus any campaign that has numbers in Meta Raw but isn't listed there
 * (Meta leaves archived and deleted campaigns out of the list), so no spend of the month is left out.
 */
function msgCampaigns_(md) {
  const out = md.ent.filter(e => e.level === 'campaign' && e.kind === 'msg'), have = {};
  out.forEach(e => { have[e.id] = true; });
  md.raw.forEach(r => {
    if (r.kind !== 'msg' || have[r.campaign_id]) return;
    have[r.campaign_id] = true;
    const k = md.byId[r.campaign_id];
    out.push({ level: 'campaign', id: r.campaign_id, name: k ? k.name : r.campaign_id + '  (مش ظاهرة في Meta: متأرشفة أو ممسوحة)',
      campaign_id: r.campaign_id, adset_id: '', account: r.account, kind: 'msg', start: '', status: '', code: '' });
  });
  return out;
}
function statusText_(s) {
  const t = String(s || '');
  if (t === 'ACTIVE') return '● ACTIVE';
  return t ? t.replace(/_/g, ' ') : '';
}
