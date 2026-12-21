/*
 * When the sheet updates (1.3.0), the same way as the ads sheet: Google's daily limits (20,000 calls and 90 minutes of
 * triggers, for all the sheets of the account together) last, and no run reaches Apps Script's 6 minutes.
 *
 * ⚡ The quick update (msgFastRun_), every hour by itself (msgHourly) and from the ⚡ button: the numbers decisions are
 *   taken on. The decisions typed in Order Review, Meta's last 3 days (spend and messages of every account) and the
 *   messages accounts' campaigns, ad sets and ads (names, codes, statuses), the manual orders (Flow + moderators +
 *   Shopify's status), the new IDs the moderators wrote, where each order came from, then Manual Orders, Order Review and
 *   Msg Campaigns.
 * 🔄 The rest (msgRestStages_), every 3 hours (the hourly run starts it when due, right after itself) and from the 🔄
 *   button: Meta's whole window (35 days, once a day) and the sales accounts' campaigns, then Msg Campaigns again;
 *   Monthly Plan; Msg Analysis. In parts: a run starts the next part only while it has time for it (each part's last time
 *   is kept), and what's left goes on a minute later (a one-time trigger, msgRestStep).
 * Row 3 of Msg Campaigns says what the last ⚡ and the last 🔄 did.
 */
const MSG_FAST = { AT_KEY: 'MSG_FAST_AT', FRESH_MS: 20 * 60000, RETRY_MS: 3 * 60000, LOCK_MS: 60000 };
const MSG_REST = {
  KEY: 'MSG_REST_RUN', AT_KEY: 'MSG_REST_AT', DUR_KEY: 'MSG_REST_DUR', FAST_WAIT: 'MSG_FAST_PENDING',
  EVERY_MS: 3 * 3600000, EARLY_MS: 10 * 60000, NEXT_MS: 60000, RETRY_MS: 2 * 60000, STALE_MS: 20 * 60000,
  MAX_TRIES: 3, GUESS_S: 60, BUDGET_MS: 4.5 * 60000
};

function msgRunLater_(fn, ms) {
  msgDropTriggers_(fn);
  ScriptApp.newTrigger(fn).timeBased().after(ms).create();
}
function msgDropTriggers_(fn) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === fn).forEach(t => ScriptApp.deleteTrigger(t));
}
/* Row 3's text: kind '' (the whole update in one run), 'FAST' or 'REST'; the last ⚡ and the last 🔄 together. */
function msgNotes_(kind, lines) {
  if (!kind) { setStatus_('NOTES_FAST', lines.join('\n')); docProps_().deleteProperty('ST_NOTES_REST'); }
  else setStatus_('NOTES_' + kind, lines.join('\n'));
  const f = getStatus_('NOTES_FAST'), r = getStatus_('NOTES_REST');
  setStatus_('NOTES', !kind ? f : (f ? '⚡ السريع:\n' + f : '') + (f && r ? '\n' : '') + (r ? '🔄 الباقي:\n' + r : ''));
}

/* ⚡ One quick run. Returns {secs, notes}, or null when another run held the lock. */
function msgFastRun_(manual) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(MSG_FAST.LOCK_MS)) return null;
  const notes = [], t0 = Date.now(), took = {};
  let at = t0;
  const lap = k => { const n = Date.now(); took[k] = (took[k] || 0) + (n - at); at = n; };
  try {
    CFG_ = null;
    ensureSettings_();
    msgReviewPart_(notes);
    lap('Order Review');
    try { syncMeta_({ quick: true }); notes.push(metaNote_()); } catch (e) { notes.push('✗ Meta: ' + errText_(e) + ' (الأرقام من آخر قراية)'); }
    lap('Meta');
    const md = msgOrdersPart_(notes, lap);
    setStatus_('LAST', nowText_());
    renderCampaigns_(md, readOrdersTab_());
    lap('Msg Campaigns');
    docProps_().setProperty(MSG_FAST.AT_KEY, String(t0));
  } catch (e) {
    notes.push('✗ ' + errText_(e));
  } finally {
    const secs = Math.round((Date.now() - t0) / 1000), slow = Object.keys(took).sort((a, b) => took[b] - took[a])[0];
    notes.push('⏱ ' + nowText_() + ' خد ' + secs + ' ثانية' + (slow ? '، وأبطأ جزء ' + slow + ' (' + Math.round(took[slow] / 1000) + ' ثانية)' : ''));
    msgNotes_('FAST', notes);
    try { drawHealth_(); } catch (e) { /* the next update draws it */ }
    lock.releaseLock();
  }
  return { secs: Math.round((Date.now() - t0) / 1000), notes: notes.join('\n') };
}

/* Trigger, every hour: the quick run, then the rest when 3 hours went by. */
function msgHourly() {
  const props = docProps_();
  if (Date.now() - Number(props.getProperty(MSG_FAST.AT_KEY) || 0) >= MSG_FAST.FRESH_MS) { // ⚡ pressed a few minutes ago: no need
    if (msgFastRun_(false) === null) { // a part of the rest is still going: again in a few minutes, and the rest lets it go first
      props.setProperty(MSG_REST.FAST_WAIT, String(Date.now()));
      msgRunLater_('msgFastRetry', MSG_FAST.RETRY_MS);
      return;
    }
  }
  props.deleteProperty(MSG_REST.FAST_WAIT);
  try { msgRestKick_(); } catch (e) { console.error('rest: ' + errText_(e)); }
}
function msgFastRetry() {
  msgDropTriggers_('msgFastRetry');
  msgHourly();
}

/* 🔄's parts, in order: {name, fn(notes)}. */
function msgRestStages_() {
  return [
    { name: 'Meta', fn: notes => {
      try { syncMeta_({ rest: true }); notes.push(metaNote_()); } catch (e) { notes.push('✗ Meta: ' + errText_(e) + ' (الأرقام من آخر قراية)'); return; }
      renderCampaigns_(metaData_(), readOrdersTab_());
    } },
    { name: 'Monthly Plan', fn: () => renderPlan_(metaData_(), readOrdersTab_()) },
    { name: 'Msg Analysis', fn: () => renderAnalysis_(metaData_(), readOrdersTab_()) }
  ];
}
function msgRestState_() {
  try { return JSON.parse(docProps_().getProperty(MSG_REST.KEY) || 'null'); } catch (e) { return null; }
}
function msgRestSave_(st) { docProps_().setProperty(MSG_REST.KEY, JSON.stringify(st)); }
function msgRestBegin_() {
  const now = Date.now(), st = { at: now, i: 0, touched: now, done: [], bad: [], notes: [], starts: 0 };
  msgRestSave_(st);
  docProps_().setProperty(MSG_REST.AT_KEY, String(now));
  return st;
}
/* From the hourly run: the next part of a round going (its trigger lost), or a new round when due. */
function msgRestKick_() {
  const st = msgRestState_();
  if (st) {
    if (Date.now() - Number(st.touched || 0) >= MSG_REST.STALE_MS) msgRunLater_('msgRestStep', MSG_REST.NEXT_MS);
    return;
  }
  if (Date.now() - Number(docProps_().getProperty(MSG_REST.AT_KEY) || 0) < MSG_REST.EVERY_MS - MSG_REST.EARLY_MS) return;
  msgRestBegin_();
  msgRunLater_('msgRestStep', MSG_REST.NEXT_MS);
}
/* Trigger (one time): the rest's next parts. */
function msgRestStep() {
  msgDropTriggers_('msgRestStep');
  if (!msgRestState_()) return;
  // The hourly run is waiting for a free turn: it goes first.
  if (Date.now() - Number(docProps_().getProperty(MSG_REST.FAST_WAIT) || 0) < 10 * 60000) { msgRunLater_('msgRestStep', MSG_REST.RETRY_MS); return; }
  msgRestRun_(false);
}
/*
 * The rest's parts from where the round is, while there's time for the next one (its last time + a margin; the first part
 * of a run always goes). Returns {done, bad, left, finished}, or null when another run held the lock.
 */
function msgRestRun_(manual) {
  const st = msgRestState_();
  if (!st) return null;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(manual ? MSG_FAST.LOCK_MS : 5000)) { st.touched = Date.now(); msgRestSave_(st); msgRunLater_('msgRestStep', MSG_REST.RETRY_MS); return null; }
  const props = docProps_(), stages = msgRestStages_(), t0 = Date.now(), end = t0 + MSG_REST.BUDGET_MS, here = [];
  let dur = {};
  try { dur = JSON.parse(props.getProperty(MSG_REST.DUR_KEY) || '{}'); } catch (e) { dur = {}; }
  try {
    CFG_ = null;
    ensureSettings_(); // 1.3.3: the rest reads Settings fixed too, not the list a broken cell gave
    while (st.i < stages.length) {
      const s = stages[st.i], guess = (dur[s.name] || MSG_REST.GUESS_S) * 1300 + 20000;
      if (here.length && end - Date.now() < guess) break;
      // A part that started 3 times and never ended (Google stopped the run at 6 minutes): skipped this round.
      if ((st.starts = (st.starts || 0) + 1) > MSG_REST.MAX_TRIES) {
        st.bad.push(s.name + ': اتقطع ' + MSG_REST.MAX_TRIES + ' مرات (6 دقايق)، اتساب المرة دي');
        st.i++; st.starts = 0; msgRestSave_(st);
        continue;
      }
      msgRestSave_(st);
      const t = Date.now();
      try { s.fn(st.notes); } catch (e) { st.bad.push(s.name + ': ' + errText_(e)); }
      const secs = Math.round((Date.now() - t) / 1000);
      here.push(s.name + ' ' + secs + 'ث');
      dur[s.name] = secs;
      st.done.push(s.name + ' ' + secs + 'ث');
      st.i++; st.starts = 0; st.touched = Date.now();
      msgRestSave_(st);
      if (Date.now() > end) break;
    }
    props.setProperty(MSG_REST.DUR_KEY, JSON.stringify(dur));
    const finished = st.i >= stages.length, left = stages.slice(st.i).map(s => s.name);
    const bad = st.bad.map(b => '✗ ' + b), lines = st.notes;
    if (finished) {
      props.deleteProperty(MSG_REST.KEY);
      msgNotes_('REST', lines.concat(bad, ['⏱ ' + nowText_() + ' خلص في ' + Math.max(1, Math.round((Date.now() - st.at) / 60000)) + ' دقيقة: ' + st.done.join('، ')]));
    } else {
      st.touched = Date.now(); msgRestSave_(st);
      msgRunLater_('msgRestStep', MSG_REST.NEXT_MS);
      msgNotes_('REST', lines.concat(bad, ['⏳ ' + st.i + ' من ' + stages.length + '، الجاي: ' + left.join('، ')]));
    }
    try { drawHealth_(); } catch (e) { /* the next update draws it */ }
    return { done: here, bad: st.bad, left: left, finished: finished };
  } finally { lock.releaseLock(); }
}
