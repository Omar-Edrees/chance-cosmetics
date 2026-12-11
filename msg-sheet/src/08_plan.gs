/*
 * Monthly Plan: the budget of the month, its weekly split, and the tests / campaigns planned.
 * You type the yellow cells (budget, weekly plan) and the plan rows (product, type, budget / day, start, linked campaign,
 * result, notes). The gray columns and the actual numbers are filled by every update. The layout is drawn once, so what
 * you type is never wiped.
 */
const PLAN = { FIRST: 16, ROWS: 40, W: 12, WEEK_COLS: [3, 5, 7, 9, 11], TYPES: ['Messages', 'Conversion', 'Setup'],
  RESULTS: ['⏳ RUNNING', '✅ WINNER', '❌ LOSER', 'PLANNED'] };

function setupPlan_() {
  const sh = ensureTab_(MSG.T.PLAN);
  if (String(sh.getRange(1, 1).getValue()).trim()) return sh; // already drawn: keep what's typed
  const C = MSG.C, g = newGrid_(PLAN.W), lab = { bg: C.LAB, b: 'bold' }, inp = { bg: C.YEL, b: 'bold', nf: MSG.NF.MONEY };
  g.set(1, 1, 'MESSAGES PLAN', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' }); g.fill(1, 2, PLAN.W - 1, { bg: C.DARK }); g.merge(1, 1, 1, PLAN.W);
  g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'اكتب البلان أول الشهر في الخانات الصفرا والصفوف تحت. الأعمدة الرمادي والأرقام الفعلية بتتملي لوحدها. أول الشهر الجديد: اعمل نسخة من التاب ده (Duplicate) للأرشيف وامسح الصفوف.',
    { bg: C.HINT, al: 'right', wr: true });
  g.fill(2, 2, PLAN.W - 1, { bg: C.HINT }); g.merge(2, 1, 1, PLAN.W);
  g.set(4, 1, 'BUDGET', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(4, 2, PLAN.W - 1, { bg: C.SEC }); g.merge(4, 1, 1, PLAN.W);
  [[5, 1, 'Planned budget'], [5, 4, 'Days passed'], [5, 7, 'Daily avg (plan)'], [5, 10, 'Remaining / day'],
    [6, 1, 'Spent so far'], [6, 4, 'Spent %'], [6, 7, 'Actual / day'], [7, 1, 'Pace']].forEach(x => { g.set(x[0], x[1], x[2], lab); g.set(x[0], x[1] + 1, '', lab); g.merge(x[0], x[1], 1, 2); });
  g.set(5, 3, '', inp);
  g.merge(7, 3, 1, PLAN.W - 2);
  g.set(9, 1, 'WEEKLY SPLIT', { bg: '#4b5563', fc: '#ffffff', b: 'bold' }); g.fill(9, 2, PLAN.W - 1, { bg: '#4b5563' }); g.merge(9, 1, 1, PLAN.W);
  g.set(10, 1, '', thSt_()); g.set(10, 2, 'Week', thSt_());
  g.set(11, 2, 'Planned', lab); g.set(12, 2, 'Actual', lab);
  PLAN.WEEK_COLS.forEach(c => {
    g.set(10, c, '', thSt_()); g.set(10, c + 1, '', thSt_()); g.merge(10, c, 1, 2);
    g.set(11, c, '', inp); g.set(11, c + 1, '', inp); g.merge(11, c, 1, 2);
    g.set(12, c, '', { nf: MSG.NF.MONEY }); g.merge(12, c, 1, 2);
  });
  g.set(14, 1, 'TESTS & CAMPAIGNS PLAN', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(14, 2, PLAN.W - 1, { bg: C.SEC }); g.merge(14, 1, 1, PLAN.W);
  ['#', 'Product', 'Type', 'Budget / day', 'Start', 'Linked Campaign', 'Spend', 'Cost / Msg', 'Orders', 'Cost / Order', 'Result', 'Decision / Notes']
    .forEach((h, i) => g.set(15, i + 1, h, thSt_(i >= 6 && i <= 9 ? '#6b7280' : MSG.C.TH)));
  for (let i = 0; i < PLAN.ROWS; i++) {
    const r = PLAN.FIRST + i;
    g.set(r, 1, i + 1, { al: 'center', b: 'bold' });
    g.set(r, 4, '', { nf: MSG.NF.MONEY }); g.set(r, 5, '', { nf: 'dd-MMM', al: 'center' });
    [7, 8, 9, 10].forEach(c => g.set(r, c, '', { bg: C.LAB, nf: c === 8 ? MSG.NF.COST : MSG.NF.MONEY }));
    g.set(r, 11, '', { al: 'center' });
  }
  g.dv.push([PLAN.FIRST, 3, PLAN.TYPES, true, PLAN.ROWS]);
  g.dv.push([PLAN.FIRST, 11, PLAN.RESULTS, true, PLAN.ROWS]);
  writeGrid_(sh, g);
  sh.setFrozenRows(2);
  [34, 230, 100, 84, 80, 300, 80, 74, 64, 84, 110, 240].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  return sh;
}

/* Fills the actual numbers. */
function renderPlan_(md, orders) {
  const sh = setupPlan_(), C = MSG.C, today = todayKey_(), m0 = monthStart_(today), dim = daysInMonth_(today), day = Number(today.slice(8, 10));
  const monthName = Utilities.formatDate(keyToDate_(today), 'UTC', 'MMMM yyyy');
  sh.getRange(1, 1).setValue('MESSAGES PLAN — ' + monthName.toUpperCase());
  const spentOn = (from, to, cid) => md.raw.reduce((t, r) => (r.date >= from && r.date <= to && (cid ? r.campaign_id === cid : r.kind === 'msg') ? t + r.spend : t), 0);
  const budget = num_(sh.getRange(5, 3).getValue()), spent = spentOn(m0, today);
  const leftDays = dim - day;
  sh.getRange(5, 6).setValue(day + ' / ' + dim + '  (' + Math.round(day / dim * 100) + '%)');
  sh.getRange(5, 9).setValue(budget ? budget / dim : '').setNumberFormat(MSG.NF.MONEY);
  sh.getRange(5, 12).setValue(budget && leftDays > 0 ? Math.max(0, budget - spent) / leftDays : '').setNumberFormat(MSG.NF.MONEY);
  sh.getRange(6, 3).setValue(spent).setNumberFormat(MSG.NF.MONEY);
  const pct = budget ? spent / budget : '', time = day / dim;
  sh.getRange(6, 6).setValue(pct).setNumberFormat(MSG.NF.PCT).setBackground(pct === '' ? null : pct < time - 0.1 || pct > time + 0.1 ? C.RED : C.GREEN);
  sh.getRange(6, 9).setValue(spent / day).setNumberFormat(MSG.NF.MONEY);
  let pace = 'اكتب الميزانية في الخانة الصفرا', bg = C.LAB;
  if (budget) {
    const p = Math.round(pct * 100) + '% من الميزانية في ' + Math.round(time * 100) + '% من الشهر';
    if (pct < time - 0.1) { pace = '⚠️ الصرف أبطأ من البلان: ' + p; bg = C.RED; }
    else if (pct > time + 0.1) { pace = '⚠️ الصرف أسرع من البلان: ' + p; bg = C.RED; }
    else { pace = '✓ ماشي على البلان: ' + p; bg = C.GREEN; }
  }
  sh.getRange(7, 3).setValue(pace).setBackground(bg).setFontWeight('bold').setHorizontalAlignment('right');
  // weeks: 1–7, 8–14, 15–21, 22–28, 29–end
  PLAN.WEEK_COLS.forEach((c, i) => {
    const a = i * 7 + 1, b = i === 4 ? dim : a + 6;
    sh.getRange(10, c).setValue('W' + (i + 1) + '  ' + a + '–' + b);
    if (a > dim) { sh.getRange(12, c).setValue(''); return; }
    const from = m0.slice(0, 8) + ('0' + a).slice(-2), to = m0.slice(0, 8) + ('0' + b).slice(-2);
    if (from > today) { sh.getRange(12, c).setValue('').setBackground(C.LAB); return; }
    const s = spentOn(from, to < today ? to : today), plan = num_(sh.getRange(11, c).getValue());
    sh.getRange(12, c).setValue(s).setNumberFormat(MSG.NF.MONEY).setBackground(plan ? (s > plan * 1.1 || (to <= today && s < plan * 0.9) ? C.RED : C.GREEN) : null);
  });
  // plan rows
  const rows = sh.getRange(PLAN.FIRST, 1, PLAN.ROWS, PLAN.W).getValues(), shown = sh.getRange(PLAN.FIRST, 6, PLAN.ROWS, 1).getDisplayValues();
  const out = rows.map((r, i) => {
    const m = String(shown[i][0]).match(/(\d{12,20})\s*$/);
    if (!m) return ['', '', '', ''];
    const cid = m[1], start = anyToKey_(r[4]), from = start && start > m0 ? start : m0;
    let sp = 0, ms = 0;
    md.raw.forEach(x => { if (x.campaign_id === cid && x.date >= from && x.date <= today) { sp += x.spend; ms += x.msgs; } });
    const n = orders.filter(o => o.campaign_id === cid && !o.cancelled && o.key >= from && o.key <= today &&
      (o.final === MSG.SRC.MSG || o.final === MSG.SRC.CONV)).length;
    return [sp, ms ? sp / ms : '—', n, n ? sp / n : '—'];
  });
  sh.getRange(PLAN.FIRST, 7, PLAN.ROWS, 4).setValues(out);
  // the campaigns to link: this month's, messages ones first
  const spend = {};
  md.raw.forEach(x => { if (x.date >= shiftKey_(today, -30) && x.spend > 0) spend[x.campaign_id] = (spend[x.campaign_id] || 0) + x.spend; });
  const labels = Object.keys(spend).sort((a, b) => (kindOf_(md, a) === kindOf_(md, b) ? spend[b] - spend[a] : kindOf_(md, a) === 'msg' ? -1 : 1))
    .map(id => campaignLabel_(md, id));
  if (labels.length) {
    sh.getRange(PLAN.FIRST, 6, PLAN.ROWS, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(labels.slice(0, 500), true).setAllowInvalid(true).build());
  }
}
