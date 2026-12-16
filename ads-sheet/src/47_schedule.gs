/*
 * When the sheet updates (1.122.0): two runs only, so Google's daily limits (20,000 calls, 90 minutes of triggers) last.
 *
 * ⚡ The quick update (fastRun_): the numbers decisions are taken on, all of them in one short run. Every hour by itself
 *   (fastTick) and from the ⚡ button:
 *   the new orders, today's spend (Meta and TikTok), Shopify's cards (and NET SALES), today's funnel per account, the
 *   accounts' balances, which ads run now and Meta Campaigns (its B2 period, budgets and statuses; the 7- and 14-day
 *   windows are past days: read when the day changes and once more 12 hours later, MC.EVERY_MS), then Today (cards,
 *   accounts table, balances, funnel) and the Meta Campaigns tab are drawn.
 * 🔄 The rest (REST.STAGES): every other read and tab, every 3 hours (started by the hourly run when due, right after it)
 *   and from the 🔄 button. In parts, so no run reaches Google's 6 minutes: each run starts the next part only while it
 *   has time for it (each part's last time is kept, REST.DUR_KEY), so the heavy parts (Actions & Analysis, the products'
 *   tabs) end up in a run of their own and the light ones together; what's left goes on a minute later (a one-time trigger,
 *   restStep), until all are done.
 * Nothing else runs on a clock but the nightly sync (dailySync, 12:30 AM) and a first pull (backfillStep).
 * The old 5-, 10- and 15-minute triggers (todayTick, analysisTick, liveTick) are removed the first time one of them fires
 * after this code is pasted (ensureTriggers_).
 */
const REST = {
  KEY: 'REST_RUN', AT_KEY: 'REST_AT', DUR_KEY: 'REST_DUR', FLAGS_KEY: 'REST_FLAGS', FAST_WAIT: 'FAST_PENDING',
  EVERY_MS: 3 * 3600000, EARLY_MS: 10 * 60000, // the hourly run that's 10 minutes early for the 3 hours still starts it
  NEXT_MS: 60000, RETRY_MS: 2 * 60000, STALE_MS: 20 * 60000, MAX_TRIES: 3, GUESS_S: 60
};
const FAST = { EVERY_H: 1, FRESH_MS: 20 * 60000, RETRY_MS: 3 * 60000 };
/* The clock triggers of the runs (installTriggers, pauseTriggers, ensureTriggers_). */
const RUN_TRIGGERS = ['fastTick', 'fastRetry', 'restStep', 'dailySync', 'todayPickFull'];
const OLD_TRIGGERS = ['liveTick', 'todayTick', 'analysisTick'];

/* A one-time trigger for fn in ms, instead of any left for it. */
function runLater_(fn, ms) {
  dropTriggers_(fn);
  ScriptApp.newTrigger(fn).timeBased().after(ms).create();
}
function dropTriggers_(fn) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === fn).forEach(t => ScriptApp.deleteTrigger(t));
}

/*
 * ⚡ The quick run. manual: the button (waits for a run that's writing; its calls go whatever the count). Returns
 * {secs, took, skipped (another run was writing the tabs: the numbers were read and saved, the next run draws them)}, or
 * null when a run was going (a trigger's turn: fastTick tries again).
 */
function fastRun_(manual) {
  const run = startRun_(manual, true, 'fast');
  if (!run) return null;
  const today = todayKey_(), bad = [];
  // A read that fails doesn't stop the others or the drawing: the tab shows what was read last for it.
  const read = (label, key, fn) => step_(run, label, () => {
    try { netSoft_(key, () => netTier_(1, fn)); } catch (e) { bad.push(label + ': ' + errText_(e)); setStatus_(key, '✗ ' + errText_(e)); }
  });
  try {
    if (manual) LOCK_UNTIL_ = run.start + 2 * 60000;
    read('أوردرات', 'ORDERS', () => syncOrders_());
    read('صرف', 'LIVE_META', () => syncAds_(today, today, true));
    read('كروت شوبيفاي', 'TODAY_CARDS', () => { refreshShopCards_(); refreshShopNet_(); });
    read('الفانل', 'FUNNEL_TODAY', () => refreshTodayFunnel_());
    read('الرصيد', 'BALANCE', () => refreshBalances_());
    read('الإعلانات الشغالة', 'ACTIVE', () => refreshActive_());
    read('Meta Campaigns', 'MCAMP', () => refreshMetaCamps_(false));
    const w = step_(run, 'رسم', () => tryLock_(() => {
      rebuildDaily_(ADMAP_CHANGED_ || ORDERS_REREAD_ ? '' : today);
      ADMAP_CHANGED_ = false; ORDERS_REREAD_ = false;
      writeToday_();
      try { writeMetaCamps_(); PropertiesService.getDocumentProperties().setProperty(MC.DRAWN_KEY, String(run.start)); }
      catch (e) { bad.push(MC.TAB + ': ' + errText_(e)); console.error('meta camps: ' + errText_(e)); }
    }, manual ? lockWait_() : 60000));
    if (!w.skipped) todayTopRead_(run.start);
    const secs = Math.round((Date.now() - run.start) / 1000);
    setStatus_('FAST', (w.skipped ? 'اتقرا بس، الرسم اتأجل (تحديث تاني بيكتب)' : '✓ ' + secs + 'ث') + ' — ' + run.took.join('، ') +
      (bad.length ? ' — ✗ ' + bad.join(' | ') : ''));
    return { secs: secs, took: run.took.join('، '), skipped: !!w.skipped, bad: bad };
  } catch (e) {
    if (propsQuotaErr_(e)) { try { propsGuard_(true); } catch (e2) { console.error('props guard: ' + errText_(e2)); } }
    try { setStatus_('FAST', '✗ ' + errText_(e) + ' — ' + run.took.join('، ')); } catch (e2) { /* مش مهم */ }
    throw e;
  }
  finally { LOCK_UNTIL_ = 0; endRun_(run); }
}

/* Trigger, every hour: the quick run, then the rest when 3 hours went by. */
function fastTick() {
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty('TRIGGERS_PAUSED')) return;
  try { ensureTriggers_(); } catch (e) { console.error('triggers: ' + errText_(e)); }
  if (Date.now() - Number(props.getProperty(TODAY_FAST.AT_KEY) || 0) >= FAST.FRESH_MS) { // ⚡ pressed a few minutes ago: no need
    if (!waitLive_(props, false)) { // a part of the rest is still going: again in a few minutes, and the rest lets it go first
      props.setProperty(REST.FAST_WAIT, String(Date.now()));
      runLater_('fastRetry', FAST.RETRY_MS);
      setStatus_('FAST', '⏳ في تحديث تاني شغال، هيجرّب تاني بعد ' + Math.round(FAST.RETRY_MS / 60000) + ' دقايق');
      return;
    }
    props.deleteProperty(REST.FAST_WAIT);
    try { if (fastRun_(false) === null) { props.setProperty(REST.FAST_WAIT, String(Date.now())); runLater_('fastRetry', FAST.RETRY_MS); return; } }
    catch (e) { console.error('fast: ' + errText_(e)); }
  }
  props.deleteProperty(REST.FAST_WAIT);
  try { restKick_(); } catch (e) { console.error('rest: ' + errText_(e)); }
}
/* The one-time retry of an hourly run that found another run going. */
function fastRetry() {
  dropTriggers_('fastRetry');
  fastTick();
}

/*
 * The parts of 🔄, in order: {name, fn(manual) → {skipped} when it waits for the lock}. What the quick run reads isn't read
 * again here (EXT.live items with fast: true, and Meta Campaigns).
 */
function restStages_() {
  const draw = fn => manual => tryLock_(fn, manual ? lockWait_() : 60000);
  const stages = [{ name: 'صرف النهارده والكتالوج', fn: () => netSoft_('LIVE_META', () => syncAds_(todayKey_(), todayKey_(), false, true)) }];
  EXT.live.forEach(x => { if (!x.fast) stages.push({ name: x.name, fn: () => x.fn() }); });
  stages.push({ name: 'Daily Log و Today', fn: draw(() => {
    const props = PropertiesService.getDocumentProperties(), full = ADMAP_CHANGED_ || ORDERS_REREAD_ || !!props.getProperty(REST.FLAGS_KEY);
    rebuildDaily_(full ? '' : shiftKey_(todayKey_(), -2));
    ADMAP_CHANGED_ = false; ORDERS_REREAD_ = false; props.deleteProperty(REST.FLAGS_KEY);
    writeToday_({ keepTop: true });
  }) });
  stages.push({ name: 'Closing', fn: draw(() => writeClosing_()) });
  EXT.views.forEach((f, i) => {
    const name = VIEW_NAMES[i] || 'تاب ' + (i + 1);
    if (name === MC.TAB) return; // the quick run draws it
    stages.push({ name: name, fn: draw(() => {
      const slow = i === 0 && slowViewsDue_();
      f(slow);
      if (slow) PropertiesService.getDocumentProperties().setProperty('SLOW_VIEWS_AT', String(Date.now()));
    }) });
  });
  stages.push({ name: 'مطابقة الصرف', fn: manual => netTier_(manual ? 2 : 3, () => runSpendCheck_(manual)) });
  stages.push({ name: 'أيام ناقصة', fn: () => catchUpGap_() });
  stages.push({ name: 'شيت المشتريات', fn: () => purchasingSync_() });
  stages.push({ name: 'Health', fn: draw(() => writeHealth_()) });
  return stages;
}
function restState_() {
  try { return JSON.parse(PropertiesService.getDocumentProperties().getProperty(REST.KEY) || 'null'); } catch (e) { return null; }
}
function restSave_(st) { PropertiesService.getDocumentProperties().setProperty(REST.KEY, JSON.stringify(st)); }
/* A new round of 🔄 from its first part. */
function restBegin_() {
  const now = Date.now(), st = { at: now, i: 0, touched: now, done: [], bad: [], tries: 0 };
  restSave_(st);
  PropertiesService.getDocumentProperties().setProperty(REST.AT_KEY, String(now));
  return st;
}
/* From the hourly run: the rest's next part when a round is going (and its trigger got lost), or a new round when due. */
function restKick_() {
  const props = PropertiesService.getDocumentProperties(), st = restState_();
  if (st) {
    if (Date.now() - Number(st.touched || 0) >= REST.STALE_MS) runLater_('restStep', REST.NEXT_MS);
    return;
  }
  if (Date.now() - Number(props.getProperty(REST.AT_KEY) || 0) < REST.EVERY_MS - REST.EARLY_MS) return;
  restBegin_();
  runLater_('restStep', REST.NEXT_MS);
  setStatus_('REST', '⏳ بدأ، أول جزء بعد دقيقة');
}
/* Trigger (one time): the rest's next parts. */
function restStep() {
  dropTriggers_('restStep');
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty('TRIGGERS_PAUSED') || !restState_()) return;
  // The hourly run is waiting for a free turn: it goes first.
  if (Date.now() - Number(props.getProperty(REST.FAST_WAIT) || 0) < 10 * 60000) { runLater_('restStep', REST.RETRY_MS); return; }
  restRun_(false);
}
/*
 * Runs the rest's parts from where the round is, while there's time for the next one (its last time + a margin; the first
 * part of a run always goes). Returns {done: [part secs], bad, left: parts not done yet, finished} or null (a run was going).
 */
function restRun_(manual) {
  const st = restState_();
  if (!st) return null;
  const run = startRun_(manual, false, 'rest');
  if (!run) { st.touched = Date.now(); restSave_(st); runLater_('restStep', REST.RETRY_MS); return null; }
  const props = PropertiesService.getDocumentProperties(), stages = restStages_(), here = [];
  let dur = {};
  try { dur = JSON.parse(props.getProperty(REST.DUR_KEY) || '{}'); } catch (e) { dur = {}; }
  try {
    if (manual) LOCK_UNTIL_ = run.start + 2 * 60000;
    while (st.i < stages.length) {
      const s = stages[st.i], guess = (dur[s.name] || REST.GUESS_S) * 1300 + 20000;
      if (here.length && !timeFor_(guess)) break;
      // A part that started 3 times and never ended (Google stopped the run at 6 minutes): skipped this round.
      if ((st.starts = (st.starts || 0) + 1) > REST.MAX_TRIES) {
        st.bad.push(s.name + ': اتقطع ' + REST.MAX_TRIES + ' مرات (6 دقايق)، اتساب المرة دي');
        st.i++; st.tries = 0; st.starts = 0; restSave_(st);
        continue;
      }
      restSave_(st);
      const t = Date.now();
      let r = null;
      try { r = s.fn(manual); } catch (e) { st.bad.push(s.name + ': ' + errText_(e)); console.error('rest ' + s.name + ': ' + errText_(e)); }
      const secs = Math.round((Date.now() - t) / 1000);
      here.push(s.name + ' ' + secs + 'ث');
      if (r && r.skipped && ++st.tries < REST.MAX_TRIES) { st.starts--; here[here.length - 1] += ' (اتأجل)'; break; } // the lock: the same part next time
      dur[s.name] = secs;
      st.done.push(s.name + ' ' + secs + 'ث');
      st.i++; st.tries = 0; st.starts = 0; st.touched = Date.now();
      if (ADMAP_CHANGED_ || ORDERS_REREAD_) props.setProperty(REST.FLAGS_KEY, '1'); // Daily Log all again, even in a later run
      restSave_(st);
      if (!timeLeft_()) break;
    }
    props.setProperty(REST.DUR_KEY, JSON.stringify(dur));
    const finished = st.i >= stages.length, left = stages.slice(st.i).map(s => s.name);
    if (finished) {
      props.deleteProperty(REST.KEY);
      setStatus_('REST', '✓ خلص في ' + Math.round((Date.now() - st.at) / 60000) + ' دقيقة — ' + st.done.join('، ') + (st.bad.length ? ' — ✗ ' + st.bad.join(' | ') : ''));
    } else {
      st.touched = Date.now(); restSave_(st);
      runLater_('restStep', REST.NEXT_MS);
      setStatus_('REST', '⏳ ' + st.i + ' من ' + stages.length + ' — الجاي: ' + left.join('، ') + (st.bad.length ? ' — ✗ ' + st.bad.join(' | ') : ''));
    }
    return { done: here, bad: st.bad, left: left, finished: finished };
  } catch (e) { setStatus_('REST', '✗ ' + errText_(e)); runLater_('restStep', REST.NEXT_MS); throw e; }
  finally { LOCK_UNTIL_ = 0; endRun_(run); }
}
