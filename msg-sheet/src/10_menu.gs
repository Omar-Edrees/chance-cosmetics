/* Menu, first setup, the hourly update, and redrawing Msg Campaigns when the period changes. */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('💬 Messages Sheet')
    .addItem('🔄 تحديث دلوقتي', 'msgUpdateNow')
    .addItem('🔑 ربط توكن Meta', 'msgSetToken')
    .addSeparator()
    .addItem('⚙️ الإعداد أول مرة (التابات + التحديث كل ساعة)', 'msgSetup')
    .addToUi();
}

/* The tabs in their order, Settings filled, the hourly trigger, then a first update. */
function msgSetup() {
  ensureSettings_();
  [MSG.T.CAMPS, MSG.T.REVIEW, MSG.T.PLAN, MSG.T.ANALYSIS, MSG.T.ORDERS].forEach(t => ensureTab_(t));
  setupPlan_();
  ensureTab_(MSG.T.RAW, RAW_HEAD, true); ensureTab_(MSG.T.ENT, ENT_HEAD, true);
  ensureTab_(MSG.T.IDS, IDS_HEAD, true); ensureTab_(MSG.T.LOG, LOG_HEAD, true);
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'msgHourly').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('msgHourly').timeBased().everyHours(1).create();
  msgUpdateNow();
}

function msgUpdateNow() {
  const res = runUpdate_();
  try { SpreadsheetApp.getUi().alert(res); } catch (e) { /* no UI (trigger) */ }
}
function msgHourly() { runUpdate_(); }

/*
 * One update: decisions from Order Review → Meta → orders (Flow + moderators) → where each came from → every tab.
 * A part that fails (Meta down, a sheet not shared) is reported and the rest still runs on what's there.
 */
function runUpdate_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'في تحديث شغال دلوقتي، استنى دقيقة.';
  const notes = [];
  try {
    CFG_ = null;
    ensureSettings_();
    const saved = harvestReview_();
    if (saved) notes.push('✓ اتحفظ ' + saved + ' مراجعة من Order Review');
    try { syncMeta_(); notes.push('✓ Meta ' + getStatus_('META')); } catch (e) { notes.push('✗ Meta: ' + errText_(e)); }
    const since = shiftKey_(todayKey_(), -(MSG.WINDOW - 1));
    let orders = null;
    try {
      const flow = readFlow_(since), mod = readMod_();
      orders = joinOrders_(flow, mod, since);
      notes.push('✓ ' + orders.length + ' أوردر مانيوال آخر ' + MSG.WINDOW + ' يوم');
    } catch (e) { notes.push('✗ الأوردرات: ' + errText_(e)); }
    let md = metaData_();
    if (orders) {
      const ids = [];
      orders.forEach(o => (String(o.ids || '').match(/\d{12,20}/g) || []).forEach(id => { if (!md.byId[id] && ids.indexOf(id) < 0) ids.push(id); }));
      try { if (ids.length && resolveIds_(ids, md.byId)) md = metaData_(); } catch (e) { notes.push('✗ IDs: ' + errText_(e)); }
      const idx = attribIndex_(md), log = readLog_();
      orders.forEach(o => attribute_(o, md, idx, log));
      renderOrders_(orders);
      renderReview_(orders, md);
    }
    const shown = readOrdersTab_();
    setStatus_('LAST', nowText_());
    renderCampaigns_(md, shown);
    renderPlan_(md, shown);
    renderAnalysis_(md, shown);
    notes.push('✓ التابات اتحدثت ' + nowText_());
  } catch (e) {
    notes.push('✗ ' + errText_(e));
  } finally {
    lock.releaseLock();
  }
  return notes.join('\n');
}

/* Simple trigger: a new period in Msg Campaigns (B2) redraws that tab from what's already in the sheet. */
function onEdit(e) {
  try {
    const sh = e && e.range && e.range.getSheet();
    if (!sh || sh.getName() !== MSG.T.CAMPS || e.range.getRow() !== CAMPS.PERIOD_ROW || e.range.getColumn() !== CAMPS.PERIOD_COL) return;
    renderCampaigns_(metaData_(), readOrdersTab_());
  } catch (err) { /* the next hourly update redraws it */ }
}
