/*
 * Order Review (for the moderators) and Manual Orders (every manual order with its final source).
 * A moderator's ✅ / ❌ + Correct Source in Order Review is saved to the hidden tab Review Log at the next update, and the
 * order leaves the list. Review Log is the record: the decision there wins over everything else.
 */
const LOG_HEAD = ['Order #', 'Decision', 'Source', 'Campaign ID', 'Note', 'At'];
const REVIEW = { DAYS: 7, FIRST: 6, W: 14, SUGG_COL: 14, RIGHT: ['✅', '❌'], OTHERS: ['Organic', 'Website', 'Follow-up / Upsell', 'Not sure'] }; // = MSG.SRC names
const ORDERS_FIRST = 4;
const ORDERS_HEAD = ['Order #', 'Created', 'Status', 'Platform', 'Products', 'Total', 'Mod Source', 'Ad ID / Code (Mod)', 'Final Source',
  'Ad Code', 'Ad ID', 'Campaign ID', 'Date', 'Ad set ID', 'Suggested Campaign ID', 'Cancelled', 'Kind', 'Moderator', 'Shop Code', 'Delivered',
  'Delivered Revenue'];
const ORDERS_SHOWN = 12;

function readLog_() {
  const out = {};
  readRows_(MSG.T.LOG, LOG_HEAD.length).forEach(r => {
    out[refOf_(r[0])] = { decision: String(r[1]), source: String(r[2]), campaign_id: String(r[3]).replace(/\D/g, ''), note: String(r[4]), at: anyToKey_(r[5]) };
  });
  return out;
}

/* Decisions typed in Order Review → Review Log. Returns how many were saved. */
function harvestReview_() {
  const sh = ss_().getSheetByName(MSG.T.REVIEW);
  if (!sh || sh.getLastRow() < REVIEW.FIRST) return 0;
  const rows = sh.getRange(REVIEW.FIRST, 1, sh.getLastRow() - REVIEW.FIRST + 1, REVIEW.W).getDisplayValues();
  const log = readLog_(), add = [];
  rows.forEach(r => {
    const ref = refOf_(r[0]), right = String(r[9]).trim(), correct = String(r[10]).trim(), note = String(r[11]).trim();
    if (!ref || log[ref]) return;
    let source = '', cid = '';
    if (right === '✅') {
      cid = String(r[REVIEW.SUGG_COL - 1]).replace(/\D/g, '');
      if (!cid) source = String(r[7]).split('\n')[0].trim();
    } else if (right === '❌' || correct) {
      if (!correct) return;
      const m = correct.match(/(\d{12,20})\s*$/);
      if (m) cid = m[1];
      else source = correct === 'Not sure' ? MSG.SRC.OTHER : correct;
    } else return;
    add.push([ref, right || '❌', cid ? '' : source, cid, note, todayKey_()]);
  });
  if (!add.length) return 0;
  const all = readRows_(MSG.T.LOG, LOG_HEAD.length).concat(add);
  writeRows_(MSG.T.LOG, LOG_HEAD, all, true);
  return add.length;
}

/* Campaign choices for Correct Source: the campaigns that spent in the last 14 days, messages ones first. */
function reviewChoices_(md) {
  const since = shiftKey_(todayKey_(), -13), spend = {};
  md.raw.forEach(r => { if (r.date >= since && r.spend > 0) spend[r.campaign_id] = (spend[r.campaign_id] || 0) + r.spend; });
  const ids = Object.keys(spend).sort((a, b) => (kindOf_(md, a) === kindOf_(md, b) ? spend[b] - spend[a] : kindOf_(md, a) === 'msg' ? -1 : 1));
  return ids.map(id => campaignLabel_(md, id)).concat(REVIEW.OTHERS);
}

function renderReview_(orders, md) {
  const C = MSG.C, g = newGrid_(REVIEW.W), today = todayKey_(), log = readLog_();
  // only the last REVIEW.DAYS days: older orders nobody remembers stay counted as Pending
  const pending = orders.filter(o => needsReview_(o) && o.key >= shiftKey_(today, 1 - REVIEW.DAYS));
  const recent = Object.keys(log).map(k => log[k]).filter(x => x.at >= shiftKey_(today, -29));
  const yes = recent.filter(x => x.decision === '✅').length, judged = recent.filter(x => x.decision === '✅' || x.decision === '❌').length;
  g.set(1, 1, 'ORDER REVIEW — مين جاب الأوردر ده؟', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, REVIEW.W - 1, { bg: C.DARK }); g.merge(1, 1, 1, REVIEW.W); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'دي الأوردرات اللي جاية من إعلان ومن غير Ad ID ولا كود في شيت المودريتورز، والأوردرات اللي مش متسجلة في شيت المودريتورز خالص. الشيت بيقترح الكامبين: اختار ✅ لو الاقتراح صح، أو ❌ واختار المصدر الصح من Correct Source. الأوردر بيتشال من هنا في التحديث الجاي. التاب بيعرض آخر 7 أيام بس.',
    { bg: C.HINT, wr: true, al: 'right' });
  g.fill(2, 2, REVIEW.W - 1, { bg: C.HINT }); g.merge(2, 1, 1, REVIEW.W);
  g.set(3, 1, 'Pending', { bg: C.LAB, b: 'bold' }); g.set(3, 2, pending.length, { bg: C.YEL, b: 'bold', al: 'center' });
  g.set(3, 4, 'Reviewed today', { bg: C.LAB, b: 'bold' }); g.set(3, 5, recent.filter(x => x.at === today).length, { b: 'bold', al: 'center' });
  const older = orders.filter(o => needsReview_(o) && o.key < shiftKey_(today, 1 - REVIEW.DAYS)).length;
  if (older) g.set(3, 10, '+ ' + older + ' أوردر أقدم من ' + REVIEW.DAYS + ' أيام لسه من غير مصدر (محسوبين Pending)', { fc: '#8a5a00', b: 'bold' });
  g.set(3, 7, 'Suggestion right (30 days)', { bg: C.LAB, b: 'bold' });
  g.set(3, 8, judged ? yes / judged : '—', { b: 'bold', al: 'center', nf: MSG.NF.PCT, bg: C.GREEN });
  ['Order #', 'Date / Time', 'Moderator', 'Platform', 'Products', 'Total', 'Mod Sheet Source', 'Suggested Source (السبب)', 'Confidence',
    'Right?', 'Correct Source', 'Note', 'Status', 'Suggested ID'].forEach((h, i) => g.set(5, i + 1, h, thSt_()));
  const choices = reviewChoices_(md), CONF = { HIGH: C.GREEN, MEDIUM: C.YEL, LOW: C.LAB };
  pending.forEach((o, i) => {
    const r = REVIEW.FIRST + i, s = o.sugg || {};
    g.set(r, 1, '#' + o.ref, { b: 'bold', al: 'center' });
    g.set(r, 2, o.when, { al: 'center' });
    g.set(r, 3, o.moderator, { al: 'center' });
    g.set(r, 4, o.platform, { al: 'center' });
    g.set(r, 5, productsList_(o.products), { wr: true });
    g.set(r, 6, o.total, { nf: MSG.NF.MONEY });
    g.set(r, 7, !o.inMod ? 'مش متسجل في شيت المودريتورز' : o.modSource + (o.ids || o.code ? '\n' + [o.ids, o.code].filter(Boolean).join(' ') : ''), { al: 'center', wr: true });
    g.set(r, 8, (s.name || '—') + '\n' + (s.why || ''), { wr: true });
    g.set(r, 9, s.conf || '', { al: 'center', b: 'bold', bg: CONF[s.conf] || null });
    g.set(r, 10, '', { al: 'center', bg: C.YEL });
    g.set(r, 11, '', {});
    g.set(r, 12, '', { wr: true });
    g.set(r, 13, 'Pending', { al: 'center', fc: '#8a5a00', b: 'bold' });
    g.set(r, 14, s.campaign_id || '', { fc: '#9aa0a6', nf: '@' });
  });
  if (pending.length) {
    g.dv.push([REVIEW.FIRST, 10, REVIEW.RIGHT, false, pending.length]);
    g.dv.push([REVIEW.FIRST, 11, choices, true, pending.length]);
  } else {
    g.set(REVIEW.FIRST, 1, '✓ مفيش أوردرات مستنية مراجعة', { b: 'bold', fc: C.FINAL });
    g.merge(REVIEW.FIRST, 1, 1, 6);
  }
  const sh = ensureTab_(MSG.T.REVIEW);
  writeGrid_(sh, g);
  sh.setFrozenRows(5);
  sh.hideColumns(REVIEW.SUGG_COL);
  [80, 100, 90, 90, 230, 70, 130, 280, 90, 70, 260, 180, 80].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}
/* "A x1 | B x2" → one product per line. */
function productsList_(p) { return String(p || '').split(/\s*\|\s*/).map(x => x.trim()).filter(Boolean).slice(0, 4).join('\n'); }

function renderOrders_(orders) {
  const C = MSG.C, W = ORDERS_HEAD.length, g = newGrid_(W);
  g.set(1, 1, 'MANUAL ORDERS — Moderators sheet + Shopify', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, ORDERS_SHOWN - 1, { bg: C.DARK }); g.merge(1, 1, 1, ORDERS_SHOWN); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'صف لكل أوردر مانيوال (Draft) آخر ' + MSG.WINDOW + ' يوم. الأزرق من شوبيفاي، والبنفسجي من شيت المودريتورز (بيتربطوا برقم الأوردر)، والأخضر المصدر النهائي. Status من شوبيفاي (عن طريق شيت الإعلانات)، ولو مش موجودة من شيت المودريتورز. أوردرات الموقع اللي فورم الـ COD بيعملها Draft مش هنا.',
    { bg: C.HINT, al: 'right', wr: true });
  g.fill(2, 2, ORDERS_SHOWN - 1, { bg: C.HINT }); g.merge(2, 1, 1, ORDERS_SHOWN);
  const group = [C.SHOP, C.SHOP, C.MOD, C.MOD, C.SHOP, C.SHOP, C.MOD, C.MOD, C.FINAL, C.FINAL, C.FINAL, C.FINAL];
  ORDERS_HEAD.forEach((h, i) => g.set(3, i + 1, h, thSt_(group[i] || C.TH)));
  orders.forEach((o, i) => {
    const r = ORDERS_FIRST + i, x = o.cancelled ? { fc: '#9aa0a6' } : {};
    const fin = o.final === MSG.SRC.PEND ? C.YEL : o.final === MSG.SRC.NOMOD ? C.RED : C.GREEN;
    [['#' + o.ref, { b: 'bold', al: 'center' }], [o.when, { al: 'center' }], [o.status, { al: 'center', bg: o.cancelled ? C.RED : o.delivered ? C.GREEN : null }],
      [o.platform, { al: 'center' }], [productsList_(o.products).replace(/\n/g, ' | '), {}], [o.total, { nf: MSG.NF.MONEY }],
      [o.modSource, { al: 'center' }], [[o.ids, o.code].filter(Boolean).join(' '), { al: 'center', fc: C.LINK, b: 'bold', nf: '@' }],
      [o.final, { al: 'center', bg: fin }], [o.adCode, { al: 'center', b: 'bold', fc: C.LINK }], [o.ad_id, { al: 'center', nf: '@' }],
      [o.campaign_id, { al: 'center', nf: '@' }], [o.key, { nf: '@' }], [o.adset_id, { nf: '@' }],
      [(o.final === MSG.SRC.PEND || o.final === MSG.SRC.NOMOD) && o.sugg ? o.sugg.campaign_id : '', { nf: '@' }], [o.cancelled ? 1 : '', {}], [o.kind, {}], [o.moderator, {}],
      [o.shop || '', {}], [o.delivered ? 1 : '', {}], [o.delivered ? o.revDelivered : '', {}]
    ].forEach((v, c) => g.set(r, c + 1, v[0], Object.assign({}, v[1], c < ORDERS_SHOWN ? x : {})));
  });
  const sh = ensureTab_(MSG.T.ORDERS);
  writeGrid_(sh, g);
  sh.setFrozenRows(3);
  sh.hideColumns(ORDERS_SHOWN + 1, W - ORDERS_SHOWN);
  [80, 100, 90, 90, 260, 70, 140, 170, 120, 70, 150, 150].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}

/* Manual Orders back as objects (for the views drawn on their own, e.g. when the period changes). */
function readOrdersTab_() {
  const sh = ss_().getSheetByName(MSG.T.ORDERS);
  if (!sh || sh.getLastRow() < ORDERS_FIRST) return [];
  return sh.getRange(ORDERS_FIRST, 1, sh.getLastRow() - ORDERS_FIRST + 1, ORDERS_HEAD.length).getDisplayValues()
    .filter(r => refOf_(r[0]))
    .map(r => ({ ref: refOf_(r[0]), total: num_(r[5]), final: r[8], adCode: r[9], ad_id: r[10], campaign_id: r[11], key: r[12],
      adset_id: r[13], suggested: r[14], cancelled: !!r[15], kind: r[16], shop: r[18] || '', delivered: !!r[19], revDelivered: num_(r[20]) }));
}
