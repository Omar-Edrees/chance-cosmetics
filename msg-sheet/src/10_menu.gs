/* Menu, first setup, the update's parts, and redrawing Msg Campaigns when the period changes. */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('💬 Messages Sheet')
    .addItem('⚡ تحديث سريع (Msg Campaigns والأوردرات)', 'msgQuickNow')
    .addItem('🔄 تحديث الباقي', 'msgUpdateNow')
    .addItem('🔑 ربط توكن Meta', 'msgSetToken')
    .addSeparator()
    .addItem('⚙️ الإعداد أول مرة (التابات + التحديث كل ساعة)', 'msgSetup')
    .addToUi();
}

/* The tabs in their order, Settings filled, the hourly trigger, then a first update of everything. */
function msgSetup() {
  ensureSettings_();
  [MSG.T.CAMPS, MSG.T.REVIEW, MSG.T.PLAN, MSG.T.ANALYSIS, MSG.T.ORDERS].forEach(t => ensureTab_(t));
  setupPlan_();
  ensureTab_(MSG.T.RAW, RAW_HEAD, true); ensureTab_(MSG.T.ENT, ENT_HEAD, true);
  ensureTab_(MSG.T.IDS, IDS_HEAD, true); ensureTab_(MSG.T.LOG, LOG_HEAD, true);
  ScriptApp.getProjectTriggers().filter(t => ['msgHourly', 'msgFastRetry', 'msgRestStep'].indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('msgHourly').timeBased().everyHours(1).create();
  docProps_().deleteProperty(MSG_REST.KEY);
  try { ss_().toast('التحديث الأول شغال…', '💬 Messages Sheet', 10); } catch (e) { /* no UI */ }
  runUpdate_();
  docProps_().setProperty(MSG_REST.AT_KEY, String(Date.now()));
}

/*
 * 🔄 The rest now (11_schedule.gs): Meta's whole window when due and the sales accounts' campaigns, Monthly Plan and Msg
 * Analysis. A toast, not an alert: an alert holds the run until OK is pressed, and that wait counts in Apps Script's 6
 * minutes. What every part did is in row 3 of Msg Campaigns.
 */
function msgUpdateNow() {
  try { ss_().toast('تحديث الباقي شغال… النتيجة في السطر التالت في Msg Campaigns', '💬 Messages Sheet', 10); } catch (e) { /* no UI */ }
  msgDropTriggers_('msgRestStep');
  msgRestBegin_();
  const r = msgRestRun_(true);
  try {
    ss_().toast(!r ? 'في تحديث شغال دلوقتي، والباقي هيبدأ لوحده بعد دقيقتين' : r.bad.length ? 'في جزء وقع: بص على السطر التالت في Msg Campaigns'
      : r.finished ? '✓ الباقي اتحدث كله' : '✓ اتحدث جزء، والباقي بيكمل لوحده خلال دقايق', '💬 Messages Sheet', 10);
  } catch (e) { /* no UI */ }
}
/* ⚡ The quick update now: the same as every hour. */
function msgQuickNow() {
  try { ss_().toast('التحديث السريع شغال…', '💬 Messages Sheet', 10); } catch (e) { /* no UI */ }
  const r = msgFastRun_(true);
  try {
    ss_().toast(!r ? 'في تحديث شغال دلوقتي، استنى دقيقة وجرّب تاني' : /✗/.test(r.notes) ? 'في جزء وقع: بص على السطر التالت في Msg Campaigns'
      : '✓ اتحدث في ' + r.secs + ' ثانية', '💬 Messages Sheet', 10);
  } catch (e) { /* no UI */ }
}

/* Review decisions typed in Order Review → Review Log. */
function msgReviewPart_(notes) {
  const saved = harvestReview_();
  if (saved) notes.push('✓ اتحفظ ' + saved + ' مراجعة من Order Review');
}
/*
 * The manual orders of the window (Flow + moderators + Shopify's status), the new IDs asked from Meta, where each came
 * from, then Manual Orders and Order Review. Returns Meta's data for the tabs drawn after.
 */
function msgOrdersPart_(notes, lap) {
  lap = lap || (() => {});
  const since = shiftKey_(todayKey_(), -(MSG.WINDOW - 1));
  let orders = null;
  try {
    const flow = readFlow_(since), mod = readMod_();
    orders = joinOrders_(flow, mod, since);
    notes.push('✓ ' + orders.length + ' أوردر مانيوال آخر ' + MSG.WINDOW + ' يوم' + (orders.web ? ' (و ' + orders.web + ' أوردر موقع من فورم الـ COD اتشالوا)' : ''));
  } catch (e) { notes.push('✗ الأوردرات: ' + errText_(e) + ' (الأوردرات من آخر قراية)'); }
  lap('Flow والمودريتورز');
  if (orders) {
    try {
      const st = readShopStatus_(), found = applyShopStatus_(orders, st);
      notes.push((st.fresh ? '✓' : '✗') + ' حالة الأوردرات من شوبيفاي: ' + found + ' من ' + orders.filter(o => o.id).length +
        (st.fresh ? '' : ' (شيت الإعلانات ماقراش شوبيفاي من أكتر من 12 ساعة)'));
    } catch (e) {
      applyShopStatus_(orders, null);
      notes.push('✗ حالة الأوردرات من شوبيفاي: ' + errText_(e) + ' (الإلغاء من شيت المودريتورز، والمتسلم مش محسوب)');
    }
  }
  lap('حالة شوبيفاي');
  let md = metaData_();
  if (orders) {
    const ids = [];
    orders.forEach(o => (String(o.ids || '').match(/\d{12,20}/g) || []).forEach(id => { if (!md.byId[id] && ids.indexOf(id) < 0) ids.push(id); }));
    try { if (ids.length && resolveIds_(ids, md.byId)) md = metaData_(); } catch (e) { notes.push('✗ IDs: ' + errText_(e)); }
    const idx = attribIndex_(md), log = readLog_();
    orders.forEach(o => attribute_(o, md, idx, log));
    const m0 = monthStart_(todayKey_()), ad = orders.filter(o => o.key >= m0 && !o.cancelled && modSourceKind_(o.modSource) === 'ad');
    const bare = ad.filter(o => !String(o.ids || '').match(/\d{12,20}/) && !normCode_(o.code)).length;
    const notMod = orders.filter(o => o.key >= m0 && !o.cancelled && !o.inMod).length;
    if (bare) notes.push('⚠️ الشهر ده: ' + bare + ' أوردر من ' + ad.length + ' جايين من إعلان من غير Ad ID ولا كود الإعلان في شيت المودريتورز (الكامبين بتاعهم تخمين لحد ما يتراجعوا في Order Review)');
    if (notMod) notes.push('⚠️ الشهر ده: ' + notMod + ' أوردر مانيوال في شوبيفاي مش متسجلين في شيت المودريتورز');
    lap('نسبة الأوردرات للكامبينات');
    renderOrders_(orders);
    renderReview_(orders, md);
    lap('Manual Orders و Order Review');
  }
  return md;
}

/*
 * Everything in one run: the first setup (and what tests and an old trigger call). The hourly ⚡ and the 3-hourly 🔄
 * (11_schedule.gs) do the same in two. A part that fails (Meta down, a sheet not shared) is reported and the rest still
 * runs on what's there.
 */
function runUpdate_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'في تحديث شغال دلوقتي، استنى دقيقة.';
  const notes = [], t0 = Date.now(), took = {};
  let at = t0;
  const lap = k => { const n = Date.now(); took[k] = (took[k] || 0) + (n - at); at = n; };
  try {
    CFG_ = null;
    ensureSettings_();
    msgReviewPart_(notes);
    lap('Order Review');
    try { syncMeta_(); notes.push('✓ Meta ' + getStatus_('META')); } catch (e) { notes.push('✗ Meta: ' + errText_(e) + ' (الأرقام من آخر قراية)'); }
    lap('Meta');
    const md = msgOrdersPart_(notes, lap), shown = readOrdersTab_();
    setStatus_('LAST', nowText_());
    renderCampaigns_(md, shown);
    lap('Msg Campaigns');
    // Apps Script stops a run at 6 minutes: past 4.5, the two slow tabs wait for the next update.
    if (Date.now() - t0 < MSG.SLOW_AFTER_MS) {
      renderPlan_(md, shown);
      lap('Monthly Plan');
      renderAnalysis_(md, shown);
      lap('Msg Analysis');
      notes.push('✓ التابات اتحدثت ' + nowText_());
    } else notes.push('⚠️ الوقت قرب يخلص: Monthly Plan و Msg Analysis هيتحدثوا في التحديث الجاي');
  } catch (e) {
    notes.push('✗ ' + errText_(e));
  } finally {
    const secs = Math.round((Date.now() - t0) / 1000), slow = Object.keys(took).sort((a, b) => took[b] - took[a])[0];
    notes.push((secs > 240 ? '⚠️ ' : '⏱ ') + 'التحديث خد ' + secs + ' ثانية' + (slow ? '، وأبطأ جزء ' + slow + ' (' + Math.round(took[slow] / 1000) + ' ثانية)' : ''));
    msgNotes_('', notes);
    try { drawHealth_(); } catch (e) { /* the next update draws it */ }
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
