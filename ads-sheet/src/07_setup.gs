/* Setup (never clears existing data), sync entry points, triggers, menu. */

/* Settings keys a newer version added (SETTINGS_SPEC): appended to the Settings tab once per version, with their default. */
function settingsAddMissing_() {
  const props = PropertiesService.getDocumentProperties(), st = ss_().getSheetByName(APP.T.SETTINGS);
  if (!st || props.getProperty('SETTINGS_V') === APP.VERSION) return;
  settingsModeRow_(st);
  const have = new Set(readRows_(st, 1).map(r => String(r[0]).trim())), add = SETTINGS_SPEC.filter(s => !have.has(s[0])).map(s => [s[0], s[1], s[2]]);
  if (add.length) {
    st.getRange(st.getLastRow() + 1, 2, add.length, 1).setNumberFormat('@').setBackground('#fff2cc');
    st.getRange(st.getLastRow() + 1, 1, add.length, 3).setValues(add);
  }
  settingsMigrate_(st);
  settingsDropGone_(st);
  props.setProperty('SETTINGS_V', APP.VERSION);
}
/* Keys no version reads any more: their row goes, only while it's empty (a value typed there stays, for whoever wrote it). */
const SETTINGS_GONE = ['costs.fixed_per_order']; // 1.106.0: costs.fixed_month (a share of each delivered order's value)
function settingsDropGone_(st) {
  const v = st.getRange(1, 1, Math.max(st.getLastRow(), 1), 2).getValues();
  for (let i = v.length - 1; i >= 1; i--) {
    if (SETTINGS_GONE.indexOf(String(v[i][0]).trim()) >= 0 && String(v[i][1]).trim() === '') st.deleteRows(i + 1, 1);
  }
  CFG_ = null;
}
/*
 * Values an older version wrote that the owner changed since: [key, old value, new value]. Only a cell that still has the
 * old value changes (one written by hand stays as it is), with its description.
 */
const SETTINGS_MIGRATE = [['costs.return_less', '10', '20'], ['costs.shipping', '79', '76.4'], ['costs.ad_tax_pct', '0.14', '0'],
  // Same value, the new description (1.102.0: a returned order loses its return fee, no packing; packing on delivered only).
  ['costs.return_shipping', '53.7', '53.7'], ['costs.packaging_piece', '15.4', '15.4'],
  // 1.105.0: be.roas is the store's only (each row has its own), worked out on its own (be.roas_mode); no be.min_roas floor.
  ['be.roas', '5.5', '5.5'], ['be.min_roas', '4', ''],
  // 1.106.0: no collection gap again (the owner's profit reports have none; 1.105.1 wrote 1.7%), the fixed costs instead.
  ['costs.collection_pct', '1.7%', ''], ['costs.collection_pct', '', ''],
  // 1.106.1: Losing before the fixed costs again (the description says so).
  ['checklist.loss_limit', '2000', '2000']];
/* be.roas_mode right under be.roas (a sheet that had no such row gets it there), with its list: تلقائي / ثابت. */
function settingsModeRow_(st) {
  let v = st.getRange(1, 1, Math.max(st.getLastRow(), 1), 1).getValues().map(r => String(r[0]).trim());
  if (v.indexOf('be.roas_mode') < 0) {
    const at = v.indexOf('be.roas');
    if (at < 0) return;
    const spec = SETTINGS_SPEC.find(s => s[0] === 'be.roas_mode');
    st.insertRowsAfter(at + 1, 1);
    st.getRange(at + 2, 1, 1, 3).setValues([[spec[0], spec[1], spec[2]]]);
    st.getRange(at + 2, 2).setNumberFormat('@').setBackground('#fff2cc');
    v = st.getRange(1, 1, st.getLastRow(), 1).getValues().map(r => String(r[0]).trim());
  }
  st.getRange(v.indexOf('be.roas_mode') + 1, 2).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(BE_MODES, true).setAllowInvalid(false).build());
}
const BE_MODES = ['تلقائي', 'ثابت'];
function settingsMigrate_(st) {
  const last = st.getLastRow();
  if (last < 2) return;
  const v = st.getRange(2, 1, last - 1, 2).getValues();
  SETTINGS_MIGRATE.forEach(m => {
    const i = v.findIndex(r => String(r[0]).trim() === m[0]);
    if (i < 0 || String(v[i][1]).trim() !== m[1]) return;
    const spec = SETTINGS_SPEC.find(s => s[0] === m[0]);
    st.getRange(i + 2, 2, 1, 2).setValues([[m[2], spec ? spec[2] : '']]);
    v[i][1] = m[2]; // a later step of the same key starts from this one
  });
  CFG_ = null;
}

function setupAll() {
  try {
    withLock_(() => {
      const st = ensureTab_(APP.T.SETTINGS, ['Key', 'Value', 'الوصف']);
      settingsModeRow_(st);
      const have = new Set(readRows_(st, 1).map(r => String(r[0]).trim()));
      const seed = (typeof PROFILE !== 'undefined' && PROFILE.settings) || {};
      const add = SETTINGS_SPEC.filter(s => !have.has(s[0])).map(s => [s[0], seed[s[0]] !== undefined ? seed[s[0]] : s[1], s[2]]);
      if (add.length) st.getRange(st.getLastRow() + 1, 1, add.length, 3).setValues(add);
      st.getRange(2, 2, Math.max(st.getLastRow() - 1, 1), 1).setBackground('#fff2cc').setNumberFormat('@');
      st.setColumnWidth(1, 230); st.setColumnWidth(2, 320); st.setColumnWidth(3, 360);
      settingsModeRow_(st); // its list (a new sheet: the row came with the others)

      const acc = ensureTab_(APP.T.ACCOUNTS, ['Platform', 'Account ID', 'Name', 'Purpose', 'Include', 'Brand / Page']);
      acc.getRange(2, 2, acc.getMaxRows() - 1, 1).setNumberFormat('@');
      seedTab_(acc, (typeof PROFILE !== 'undefined' && PROFILE.accounts) || [], 6);
      const pr = ensureTab_(APP.T.PRODUCTS, PRODUCT_HEADERS);
      seedTab_(pr, (typeof PROFILE !== 'undefined' && PROFILE.products) || [], PRODUCT_HEADERS.length);

      ensureTab_(APP.T.ADMAP, ADMAP_HEADERS); ensureTab_(APP.T.ADS, ADS_HEADERS); ensureTab_(APP.T.ACC_RAW, ACC_HEADERS);
      ensureTab_(APP.T.ORDERS, ORDERS_HEADERS); ensureTab_(APP.T.DAILY, DAILY_HEADERS); ensureTab_(APP.T.INTRA, INTRA_HEADERS);
      ensureTab_(APP.T.TODAY); ensureTab_(APP.T.CLOSING); ensureTab_(APP.T.HEALTH); // no Tests, Product Performance, Benchmarks (1.108.0)
      [APP.T.ADS, APP.T.ACC_RAW, APP.T.ORDERS, APP.T.DAILY].forEach(n => tab_(n).hideSheet());
      EXT.setup.forEach(f => f());
      resetCaches_();
    });
    alert_('الإعداد خلص ✅\n\nالخطوات الجاية:\n1) راجع Settings و Accounts و Products.\n2) المنيو: الإعدادات ← ربط توكن Meta.\n3) المنيو: أول سحب (من أول الشهر).\n4) المنيو: تشغيل التحديث التلقائي.');
  } catch (e) { alert_('الإعداد ماكملش:\n' + errText_(e)); }
}
/* Seed a table tab only if it has no data yet. */
function seedTab_(sh, rows, width) {
  if (!rows.length || sh.getLastRow() >= 2) return;
  const data = rows.map(r => { const a = r.slice(0, width); while (a.length < width) a.push(''); return a; });
  sh.getRange(2, 1, data.length, width).setValues(data);
}

function fullSync_(days) {
  resetCaches_();
  const today = todayKey_(), since = shiftKey_(today, -days);
  syncOrders_(true); // once a day: the whole orders sheet again
  const r = syncAds_(since, today);
  runLiveExt_();
  withLock_(() => time_('Views', () => rebuildViews_({ full: true, slow: slowViewsDue_() })));
  setStatus_('FULL', '✓ ' + since + ' → ' + today + ' (' + r.ads + ' صف إعلانات)');
  return r;
}
function dailySync() {
  DEADLINE_ = Date.now() + 5 * 60000;
  netRunStart_('daily');
  try {
    fullSync_(cfgNum_('sync.refresh_days') || 3);
    PropertiesService.getDocumentProperties().setProperty('SYNCED_THROUGH', shiftKey_(todayKey_(), -1));
    updateAdMap_(recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, shiftKey_(todayKey_(), -7)), {}, true);
  } catch (e) { setStatus_('FULL', '✗ ' + errText_(e)); console.error(errText_(e)); }
  finally { netRunEnd_(); }
}
/*
 * First pull in small pieces (one Meta account × 3 days per piece) so no run hits the 6-minute limit.
 * A 1-minute trigger keeps calling backfillStep until every piece is done, then deletes itself.
 */
function backfill() {
  try {
    const today = todayKey_(), from = cfgStr_('sync.backfill_from');
    const since = from === 'month_start' ? today.slice(0, 8) + '01' : asKey_(from) && asKey_(from) <= today ? asKey_(from)
      : shiftKey_(today, -(cfgNum_('sync.backfill_days') || 30));
    const units = startBackfill_(since, today);
    alert_('السحب بدأ ✅ من ' + since + ' لـ ' + today + '\nهيشتغل على ' + units.length + ' جزء لوحده كل دقيقة (حوالي ' + Math.ceil(units.length / 4) + ' دقايق).\n' +
      'سيب الشيت وتابع التقدم في تاب ' + APP.T.HEALTH + '. لما يخلص هتلاقي "أول سحب: خلص".');
  } catch (e) { alert_('السحب ماكملش:\n' + errText_(e)); }
}
function startBackfill_(since, until, onlyIds) {
  const units = [];
  accounts_('META').filter(a => !onlyIds || onlyIds.indexOf(a.id) >= 0).forEach(a => {
    for (let s = since; s <= until; s = shiftKey_(s, 3)) units.push([a.id, s, shiftKey_(s, 2) > until ? until : shiftKey_(s, 2)]);
  });
  const props = PropertiesService.getDocumentProperties(), running = JSON.parse(props.getProperty('BACKFILL') || 'null');
  if (running) { running.units = running.units.concat(units); props.setProperty('BACKFILL', JSON.stringify(running)); return units; }
  props.setProperty('BACKFILL', JSON.stringify({ units: units, done: 0, since: since, until: until }));
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'backfillStep').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('backfillStep').timeBased().everyMinutes(1).create();
  setStatus_('BACKFILL', '0 / ' + units.length + ' جزء (' + since + ' → ' + until + ')');
  return units;
}
/*
 * Days Meta was never pulled (no daily run for a while) are pulled again in the background, in pieces.
 * The first time (no CATALOG_FROM yet), the whole month is pulled again so catalog ads get their product split.
 */
function catchUpGap_() {
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty('BACKFILL') || !accounts_('META').length) return false;
  const today = todayKey_(), yest = shiftKey_(today, -1), monthStart = today.slice(0, 8) + '01';
  let through = asKey_(props.getProperty('SYNCED_THROUGH') || '');
  if (!through) {
    const acc = ss_().getSheetByName(APP.T.ACC_RAW);
    const days = acc ? rawRows_(APP.T.ACC_RAW, ACC_HEADERS.length).map(r => asKey_(r[0])).filter(d => d && d < today).sort() : [];
    through = days.length ? shiftKey_(days.pop(), -1) : yest;
  }
  let since = through < yest ? shiftKey_(through, 1) : '';
  const catalogFirst = !props.getProperty('CATALOG_FROM') && monthStart <= yest;
  if (catalogFirst) since = since && since < monthStart ? since : monthStart;
  if (!since) return false;
  if (catalogFirst) props.setProperty('CATALOG_FROM', since);
  if (since < shiftKey_(today, -60)) since = shiftKey_(today, -60);
  startBackfill_(since, yest);
  return true;
}
/*
 * The hourly and the nightly triggers exist (unless paused from the menu), and the old 5-, 10- and 15-minute ones are gone
 * (1.122.0, 47_schedule.gs).
 */
function ensureTriggers_() {
  if (PropertiesService.getDocumentProperties().getProperty('TRIGGERS_PAUSED')) return;
  ScriptApp.getProjectTriggers().filter(t => OLD_TRIGGERS.indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  const have = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  try { ensureCardEditTrigger_(have); } catch (e) { console.error('edit trigger: ' + errText_(e)); }
  try { ensureMcToggleTrigger_(have); } catch (e) { console.error('toggle trigger: ' + errText_(e)); }
  try { ensureTodayPickTrigger_(have); } catch (e) { console.error('today pick trigger: ' + errText_(e)); }
  if (have.indexOf('fastTick') < 0) ScriptApp.newTrigger('fastTick').timeBased().everyHours(FAST.EVERY_H).create();
  if (have.indexOf('dailySync') < 0) ScriptApp.newTrigger('dailySync').timeBased().atHour(0).nearMinute(30).everyDays(1).inTimezone(tz_()).create();
}
/* An old trigger (5, 10 or 15 minutes) fired: it's replaced by the hourly one, nothing else runs. */
function oldTrigger_(e) {
  if (!(e && typeof e === 'object')) return false;
  try { ensureTriggers_(); } catch (err) { console.error('triggers: ' + errText_(err)); }
  return true;
}
function backfillStep() {
  netRunStart_('backfill');
  try { backfillStep_(); } finally { netRunEnd_(); }
}
function backfillStep_() {
  const props = PropertiesService.getDocumentProperties();
  const st = JSON.parse(props.getProperty('BACKFILL') || 'null');
  const stopTrigger = () => ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'backfillStep').forEach(t => ScriptApp.deleteTrigger(t));
  if (!st) { stopTrigger(); return; }
  const start = Date.now();
  DEADLINE_ = start + 4.5 * 60000;
  // Meta is read outside the lock; the lock is held only while one piece is written, so a refresh never waits long.
  resetCaches_();
  const save = () => props.setProperty('BACKFILL', JSON.stringify(st));
  let busy = false;
  {
    while (st.done < st.units.length && Date.now() - start < 90000) {
      const u = st.units[st.done];
      // A piece that keeps dying (6-minute limit, Meta error) is split into single days, then skipped, never repeated forever.
      st.tries = (st.tries || 0) + 1; save();
      if (st.tries > 3) {
        st.tries = 0;
        if (u[1] < u[2]) {
          const days = [];
          for (let s = u[1]; s <= u[2]; s = shiftKey_(s, 1)) days.push([u[0], s, s]);
          st.units.splice(st.done, 1, ...days);
        } else { (st.skipped = st.skipped || []).push(u); st.done++; }
        save();
        continue;
      }
      try {
        const meta = fetchMetaAds_(u[1], u[2], u[0]), cat = syncCatalog_(u[1], u[2], u[0]);
        const plan = adMapPlan_(meta.ads, {}, false), links = plan.ids.length ? fetchMetaLinks_(plan.ids) : {}; // links before the lock
        const w = tryLock_(() => {
          mergeRaw_(APP.T.ADS, ADS_HEADERS, meta.ads, u[1], u[2], meta.accounts, [0, 1, 2, 8], [2, 4, 6, 8]);
          mergeRaw_(APP.T.ACC_RAW, ACC_HEADERS, meta.acc, u[1], u[2], meta.accounts, [0, 1, 2], [2]);
          if (cat) mergeCatalog_(cat.rows, u[1], u[2], cat.keys);
          st.done++; st.tries = 0; save();
          setStatus_('BACKFILL', st.done + ' / ' + st.units.length + ' جزء' + (st.skipped ? ' (اتساب ' + st.skipped.length + ')' : ''));
          if (plan.needed) refreshAdMap_(meta.ads, {}, false, links);
        });
        if (w.skipped) { st.tries = Math.max((st.tries || 1) - 1, 0); save(); busy = true; break; } // busy: same piece next minute
      } catch (e) {
        setStatus_('BACKFILL', st.done + ' / ' + st.units.length + ' جزء — ✗ ' + u[1] + ' → ' + u[2] + ': ' + errText_(e));
        break;
      }
    }
  }
  if (busy || st.done < st.units.length || Date.now() - start > 3 * 60000) { tryLock_(() => writeHealth_()); return; }
  // Finish: TikTok tab, orders, links still missing, extensions, views.
  const tt = fetchTikTokTab_(st.since, st.until), ttPlan = adMapPlan_(tt.ads, tt.links, false);
  const r = tryLock_(() => {
    mergeRaw_(APP.T.ADS, ADS_HEADERS, tt.ads, st.since, st.until, tt.accounts, [0, 1, 2, 8], [2, 4, 6, 8]);
    mergeRaw_(APP.T.ACC_RAW, ACC_HEADERS, tt.acc, st.since, st.until, tt.accounts, [0, 1, 2], [2]);
    if (ttPlan.needed) refreshAdMap_(tt.ads, tt.links, false, {});
    st.finishing = true;
  });
  if (r.skipped || !st.finishing) return;
  try {
    syncOrders_();
    runLiveExt_();
    withLock_(() => rebuildViews_({ full: true, slow: slowViewsDue_() }));
    props.deleteProperty('BACKFILL');
    props.deleteProperty(CLOSING.PART_KEY);
    props.setProperty(CLOSING.DIRTY_KEY, '1'); // archives of the months still in Actual ROAS get the spend pulled again
    props.setProperty(FUNNEL.DUE_KEY, '1'); // and Actual ROAS on the next update, even at night
    const through = asKey_(props.getProperty('SYNCED_THROUGH') || ''), done = st.until < todayKey_() ? st.until : shiftKey_(todayKey_(), -1);
    if (!through || through < done) props.setProperty('SYNCED_THROUGH', done);
    stopTrigger();
    setStatus_('BACKFILL', 'خلص ✅');
    setStatus_('FULL', '✓ ' + st.since + ' → ' + st.until);
  } catch (e) { setStatus_('BACKFILL', '✗ ' + errText_(e) + ' — هيحاول تاني بعد دقيقة'); }
}
/*
 * Everything but Meta Campaigns and Actions in one run (was every 15 minutes and 🔄 until 1.122.0; now the hourly ⚡ run and
 * 🔄's parts do this, 47_schedule.gs). In the order of what matters most: new orders and today's Meta spend, then the light
 * extras only while the run has time for Today after them, then Daily Log and Today, then Health, Closing and the other tabs
 * while it still has time. manual = true waits for the tabs instead of giving up; no argument skips while another run goes.
 * Its old 15-minute trigger (an event object) only gets replaced by the hourly one.
 */
function liveTick(manual) {
  if (oldTrigger_(manual)) return;
  manual = manual === true;
  const run = startRun_(manual);
  if (!run) return;
  try {
    // First, not last: a run Apps Script stops at 6 minutes never reached the end, so a new trigger (todayTick) never got made.
    try { ensureTriggers_(); } catch (e) { console.error('triggers: ' + errText_(e)); }
    // The orders and today's spend first, at the top tier of Google's daily calls (46_net_guard.gs): the numbers decisions are on.
    step_(run, 'أوردرات', () => netTier_(1, () => syncOrders_()));
    const today = todayKey_();
    step_(run, 'Meta', () => netSoft_('LIVE_META', () => netTier_(1, () => syncAds_(today, today, false, !manual))));
    const extLeft = step_(run, 'إضافات', () => runLiveExt_(LIVE_EXT_RESERVE_MS));
    const r = step_(run, 'تابات', () => tryLock_(() => rebuildViews_({ slow: slowViewsDue_(), live: true }), manual ? 120000 : 5000));
    if (!r.skipped && !TODAY_KEPT_) todayTopRead_(run.start); // the top left as the 5-minute run drew it: not read now
    const left = (extLeft ? [extLeft + ' إضافة'] : []).concat(r.skipped ? [] : VIEWS_LEFT_);
    const note = left.length ? ' — الوقت خلص قبل: ' + left.join(' و ') + ' (أول حاجة في التحديث الجاي)' : '';
    setStatus_('LIVE', (r.skipped ? 'اتأجل (تحديث تاني شغال)' : '✓ OK') + ' — ' + run.took.join('، ') + note);
    try { catchUpGap_(); } catch (e) { console.error('catch-up: ' + errText_(e)); }
    if (timeLeft_()) try { netTier_(manual ? 2 : 3, () => runSpendCheck_(manual)); } catch (e) { setStatus_('SPEND_CHECK', '✗ ' + errText_(e)); }
  } catch (e) { setStatus_('LIVE', '✗ ' + errText_(e) + ' — ' + run.took.join('، ')); console.error(errText_(e)); }
  finally { endRun_(run); }
}
/*
 * One update run: marks LIVE_AT so the 15-minute trigger doesn't start on top of it; timings per step.
 * A trigger run skips itself while another update runs, but waits for a 5-minute Today run (fast: this is one, LIVE_FAST;
 * 45_today_fast.gs), which is short.
 */
function startRun_(manual, fast, name) {
  const props = PropertiesService.getDocumentProperties(), entered = Date.now();
  if (!manual && liveBusy_(props) && (fast || !liveBusyFast_(props) || !waitLive_(props, true) || liveBusy_(props))) return null;
  const start = Date.now();
  try { propsGuard_(false); } catch (e) { console.error('props guard: ' + errText_(e)); } // Google's 500 KB of properties
  props.setProperty('LIVE_AT', String(start));
  if (fast) props.setProperty(TODAY_FAST.FAST_KEY, String(start));
  DEADLINE_ = entered + 4.5 * 60000; // the time waited counts: the run has 6 minutes in all
  resetCaches_();
  netRunStart_(manual ? 'menu' : name || (fast ? 'today' : 'live')); // a button's calls go whatever the count (46_net_guard.gs)
  return { start: start, took: [], props: props };
}
function step_(run, label, fn) {
  const t = Date.now(), v = fn();
  run.took.push(label + ' ' + Math.round((Date.now() - t) / 1000) + 'ث');
  return v;
}
function endRun_(run) {
  try { netRunEnd_(); } catch (e) { console.error('net: ' + errText_(e)); }
  if (run.props.getProperty('LIVE_AT') === String(run.start)) run.props.deleteProperty('LIVE_AT');
}
/*
 * EXT.live, one after the other. reserve (the 15-minute update): a new one starts only while the run has more than that left
 * before its deadline, so Today, Health and Closing still get their turn after them; the first one left starts the next update (LIVE_EXT_NEXT),
 * so none is always the one left out. Returns how many were left.
 */
const LIVE_EXT_RESERVE_MS = 90000;
function runLiveExt_(reserve) {
  const props = PropertiesService.getDocumentProperties(), n = EXT.live.length;
  const first = reserve ? (Number(props.getProperty('LIVE_EXT_NEXT') || 0) % n) || 0 : 0;
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n;
    if (reserve && !timeFor_(reserve)) { props.setProperty('LIVE_EXT_NEXT', String(i)); return n - k; }
    try { EXT.live[i].fn(); } catch (e) { console.error('ext live: ' + errText_(e)); }
  }
  if (reserve) props.deleteProperty('LIVE_EXT_NEXT');
  return 0;
}

/*
 * 🔄 The rest now (47_schedule.gs): every part the quick run doesn't do, from the first. What this run has no time for goes on
 * by itself a minute later, part after part (restStep).
 */
function refreshNow() {
  try {
    dropTriggers_('restStep');
    restBegin_();
    const r = restRun_(true), bf = PropertiesService.getDocumentProperties().getProperty('BACKFILL');
    alert_((r.finished ? 'اتحدث الباقي كله ✅\n' : 'اتحدث جزء ✅، والباقي بيكمل لوحده في الخلفية خلال دقايق (تابعه في ' + APP.T.HEALTH + '):\n' + r.left.join('\n') + '\n\n') +
      'اللي اتحدث دلوقتي:\n' + r.done.join('\n') + (r.bad.length ? '\n\n✗ ' + r.bad.join('\n✗ ') : '') +
      '\n\nمطابقة الصرف مع Meta: ' + getStatus_('SPEND_CHECK') +
      (bf ? '\n\nسحب صرف شغال في الخلفية (' + getStatus_('BACKFILL') + '). لما يخلص، Closing والأرشيف و Actual ROAS بيتحدثوا لوحدهم في التحديث اللي بعده.' : ''));
    ss_().setActiveSheet(tab_(APP.T.TODAY));
  } catch (e) { alert_('التحديث ماكملش:\n' + errText_(e)); }
}

/*
 * ⚡ The quick update (47_schedule.gs): Shopify's cards, the accounts table, the balances, today's funnel and Meta Campaigns.
 * The same run goes by itself every hour.
 */
function quickRefresh() {
  try {
    const r = fastRun_(true);
    alert_((r.skipped ? 'الأرقام اتقرت واتحفظت، بس في تحديث تاني بيكتب التابات دلوقتي، فـ Today و ' + MC.TAB + ' هيترسموا في التحديث الجاي.\n'
      : 'اتحدث في ' + r.secs + ' ثانية ✅\n') + r.took.split('، ').join('\n') + (r.bad.length ? '\n\n✗ ' + r.bad.join('\n✗ ') : '') +
      '\n\nكروت شوبيفاي، وجدول الأكاونتات، والرصيد، وفانل النهارده، و ' + MC.TAB + '. والباقي من زرار 🔄، أو لوحده كل 3 ساعات.');
    ss_().setActiveSheet(tab_(APP.T.TODAY));
  } catch (e) {
    // Still full: what's in it, so it can be told (Health has the same).
    // The 500 KB of properties were full: what's made again by itself goes, and the update runs again by itself a minute
    // later, in a run of its own (again in this one went past Google's 6 minutes, 1.132.0).
    let more = '';
    if (propsQuotaErr_(e)) {
      try { propsGuard_(true); runLater_('fastRetry', 60000); more = '\n\nالمساحة اتفضت، والتحديث هيشتغل تاني لوحده بعد دقيقة.'; } catch (e2) { /* تحت */ }
      try { more += '\n\nنسخة الكود ' + APP.VERSION + ' — المساحة المخفية:\n' + getStatus_('PROPS'); } catch (e2) { /* مش مهم */ }
    }
    alert_('التحديث السريع ماكملش:\n' + errText_(e) + more);
  }
}

function installTriggers() {
  ScriptApp.getProjectTriggers().filter(t => RUN_TRIGGERS.concat(OLD_TRIGGERS).indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  PropertiesService.getDocumentProperties().deleteProperty('TRIGGERS_PAUSED');
  ScriptApp.newTrigger('fastTick').timeBased().everyHours(FAST.EVERY_H).create();
  ScriptApp.newTrigger('dailySync').timeBased().atHour(0).nearMinute(30).everyDays(1).inTimezone(tz_()).create();
  PropertiesService.getDocumentProperties().deleteProperty(REST.KEY);
  alert_('التحديث التلقائي شغال ✅\nالتحديث السريع ⚡ كل ساعة، والباقي 🔄 كل 3 ساعات على أجزاء، ومزامنة كاملة الساعة 12:30 بالليل.');
}
function pauseTriggers() {
  ScriptApp.getProjectTriggers().filter(t => RUN_TRIGGERS.concat(OLD_TRIGGERS).indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  PropertiesService.getDocumentProperties().setProperty('TRIGGERS_PAUSED', nowText_());
  PropertiesService.getDocumentProperties().deleteProperty(REST.KEY);
  alert_('التحديث التلقائي اتوقف ⏸');
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  const menu = ui.createMenu('Ads Sheet');
  menu
    .addItem('⚡ تحديث سريع (Today و Meta Campaigns)', 'quickRefresh')
    .addItem('🔄 تحديث الباقي', 'refreshNow')
    .addItem('🔗 تحديث ربط الإعلانات بالمنتجات', 'refreshAdMapNow');
  EXT.menu.forEach(m => menu.addItem(m[0], m[1]));
  menu.addSeparator()
    .addSubMenu(ui.createMenu('الإعدادات')
      .addItem('إعداد الشيت (مرة واحدة)', 'setupAll')
      .addItem('ربط توكن Meta', 'metaConnect')
      .addItem('ربط TikTok', 'tiktokConnect')
      .addItem('أول سحب (من أول الشهر)', 'backfill')
      .addItem('إيقاف أول سحب', 'stopBackfill')
      .addSeparator()
      .addItem('تشغيل التحديث التلقائي', 'installTriggers')
      .addItem('إيقاف التحديث التلقائي', 'pauseTriggers'))
    .addToUi();
}

function stopBackfill() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'backfillStep').forEach(t => ScriptApp.deleteTrigger(t));
  PropertiesService.getDocumentProperties().deleteProperty('BACKFILL');
  setStatus_('BACKFILL', 'اتوقف');
  alert_('أول سحب اتوقف ⏸');
}
