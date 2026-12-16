/*
 * Every call the sheet makes to the internet (Meta, TikTok, Shopify, the store's pages) goes through here (1.121.0).
 *
 * Why: Google lets one account make about 20,000 such calls a day, all its scripts together. On Dec 14 and 15 that ran
 * out: from then on every call waited 5 minutes for nothing ("Script delayed ... waiting for quota for URLFETCH") and every
 * run died at 6 minutes ("Exceeded maximum execution time"), so nothing in the sheet updated and a Meta Campaigns or
 * Actions draw cut in the middle left FALSE where its boxes should be.
 *
 * - Counted: the calls of the last 24 hours, by hour, run and source (NET.LOG), in Health.
 * - Priority: each call has a tier (netTier_): 1 = the numbers quick decisions are taken on (orders and their status,
 *   today's spend of every account, Today's Shopify cards, Meta Campaigns' reads and which campaigns run, the Shopify key,
 *   a change you confirmed, any button of the menu), 2 = the rest of the tabs, 3 = extras (Hook rate and frequency of the
 *   periods not in B2, the Shopify tab, the checklist ...). When the last 24 hours reach NET.SHARE[tier] of
 *   sync.fetch_day_limit, the calls of that tier wait (the tab keeps what it read last), so the essential ones have room;
 *   those never wait for the count.
 * - Out: when Google says the day's calls are used up, no call goes for NET.PAUSE_MS (then one try): the runs end at once,
 *   drawing the tabs from the numbers the sheet already has, instead of waiting 5 minutes and dying.
 * - Runs: how long each kind of run took and how many calls it made, and how many were cut at the 6-minute limit
 *   (a run that started and never ended), in Health.
 */
const NET = {
  LOG: 'NET_LOG', OUT: 'NET_OUT', OK_AT: 'NET_OK_AT', RUNS: 'NET_RUNS', OPEN: 'NET_OPEN_', PAUSE_MS: 60 * 60000, FLUSH_EVERY: 25,
  LIMIT: 20000, SHARE: { 2: 0.85, 3: 0.6 }, // tier 1 has no share: it stops only when Google itself says no
  RUN_NAMES: { fast: 'السريع ⚡ (كل ساعة)', rest: 'الباقي 🔄 (كل 3 ساعات)', daily: 'المزامنة الليلية', backfill: 'السحب', menu: 'زرار من المنيو',
    live: 'كل 15 دقيقة (قديم)', today: 'كروت Today (قديم)', analysis: 'Meta Campaigns و Actions (قديم)' },
  TRIGGER_MIN: 90 // Google's minutes of triggers a day (a Workspace account: 360)
};
let NET_RUN_ = 'menu', NET_TIER_ = 2, NET_N_ = {}, NET_UNSAVED_ = 0, NET_STATE_ = null, NET_RUN_AT_ = 0, NET_RUN_CALLS_ = 0;

/* The run that's going (its name in NET.RUN_NAMES): its calls are counted under it. Returns false when it's not new. */
function netRunStart_(name) {
  NET_RUN_ = name; NET_RUN_AT_ = Date.now(); NET_RUN_CALLS_ = 0; NET_STATE_ = null;
  const props = PropertiesService.getDocumentProperties(), open = props.getProperty(NET.OPEN + name);
  // The last run of this kind started more than 6 minutes ago and never ended: Apps Script stopped it (6 minutes) or it
  // crashed. One that started less than that ago may still be going (two at once): not counted.
  if (open && NET_RUN_AT_ - Number(open) > 6.5 * 60000) netRunSave_(name, null, Number(open));
  props.setProperty(NET.OPEN + name, String(NET_RUN_AT_));
  return true;
}
/* The run ended: its time and calls (Health), and the calls counted so far saved. */
function netRunEnd_() {
  try { netFlush_(); } catch (e) { console.error('net flush: ' + errText_(e)); }
  const name = NET_RUN_;
  if (!NET_RUN_AT_) return;
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty(NET.OPEN + name) === String(NET_RUN_AT_)) props.deleteProperty(NET.OPEN + name);
  netRunSave_(name, (Date.now() - NET_RUN_AT_) / 1000, NET_RUN_AT_);
  NET_RUN_AT_ = 0; NET_RUN_ = 'menu';
}
/* One run's line in NET.RUNS: {name: {day, last, max, calls, n, cut}}. secs null = cut. */
function netRunSave_(name, secs, at) {
  const props = PropertiesService.getDocumentProperties(), today = todayKey_();
  let all = {};
  try { all = JSON.parse(props.getProperty(NET.RUNS) || '{}'); } catch (e) { all = {}; }
  const x = all[name] && all[name].day === today ? all[name] : { day: today, last: 0, max: 0, calls: 0, n: 0, cut: 0 };
  if (secs === null) x.cut++;
  else { x.last = Math.round(secs); x.max = Math.max(x.max, x.last); x.calls = NET_RUN_CALLS_; x.n++; x.at = Utilities.formatDate(new Date(at), tz_(), 'HH:mm'); x.secs = (x.secs || 0) + x.last; }
  all[name] = x;
  props.setProperty(NET.RUNS, JSON.stringify(all));
}

/* fn with its calls at this tier (1 essential, 2 normal, 3 extra). */
function netTier_(tier, fn) {
  const old = NET_TIER_;
  NET_TIER_ = tier;
  try { return fn(); } finally { NET_TIER_ = old; }
}

/* The hour's key ('2026-12-16 09') of a time in ms. */
function netHour_(ms) { return Utilities.formatDate(new Date(ms), tz_(), 'yyyy-MM-dd HH'); }
/* What's saved: {log: {hour: {'run|src': n}}, out: ms until no call goes (0 = none)}, read once a run and at each save. */
function netState_() {
  if (NET_STATE_) return NET_STATE_;
  const props = PropertiesService.getDocumentProperties();
  let log = {};
  try { log = JSON.parse(propGetBig_(NET.LOG) || '{}'); } catch (e) { log = {}; }
  NET_STATE_ = { log: log, out: Number(props.getProperty(NET.OUT) || 0) };
  return NET_STATE_;
}
/* The calls of the last 24 hours (saved and not saved yet), all together or by 'run|src'. */
function netUsed_() {
  const st = netState_(), from = netHour_(Date.now() - 23 * 3600000);
  let n = 0;
  Object.keys(st.log).forEach(h => { if (h >= from) Object.keys(st.log[h]).forEach(k => { n += st.log[h][k]; }); });
  Object.keys(NET_N_).forEach(k => { n += NET_N_[k]; });
  return n;
}
function netLimit_() { return cfgNum_('sync.fetch_day_limit') || NET.LIMIT; }
/*
 * Calls of this tier may go now: not out, and the last 24 hours under the tier's share. The essential ones (tier 1) and
 * a button you pressed (the run 'menu') go whatever this sheet counted (other sheets on the account count too, and a
 * Workspace account has more): only Google's own "no" stops them.
 */
function netAllowed_(tier) { // tier: that tier's share only; none: the run's tier now (netTier_), a button's run allowed
  const st = netState_(), t = tier || NET_TIER_;
  if (st.out > Date.now()) return false;
  return t === 1 || (!tier && NET_RUN_ === 'menu') || netUsed_() < netLimit_() * (NET.SHARE[t] || 1);
}
/* Before n calls: throws when they may not go. */
function netCheck_(src, n) {
  const st = netState_();
  if (st.out > Date.now()) {
    const e = new Error('⛔ حد جوجل لطلبات النت في اليوم خلص، فمفيش طلبات لـ ' + src + ' لحد ' + Utilities.formatDate(new Date(st.out), tz_(), 'HH:mm') +
      ' (بعدها بيجرّب تاني لوحده). الأرقام اللي في الشيت من آخر تحديث.');
    e.netOut = true;
    throw e;
  }
  if (!netAllowed_()) { // the run's tier now (a button's run: allowed)
    const e = new Error('⏸ اتأجل عشان طلبات النت النهارده قربت من حد جوجل (' + netUsed_() + ' من ' + netLimit_() + ')، والمهم الأول (الأوردرات وصرف النهارده).');
    e.netOut = true;
    throw e;
  }
}
/* After calls: counted, and saved every NET.FLUSH_EVERY. */
function netCount_(src, n) {
  const k = NET_RUN_ + '|' + src;
  NET_N_[k] = (NET_N_[k] || 0) + n;
  NET_UNSAVED_ += n; NET_RUN_CALLS_ += n;
  if (NET_UNSAVED_ >= NET.FLUSH_EVERY) { try { netFlush_(); } catch (e) { console.error('net flush: ' + errText_(e)); } }
}
/* Google's "too many times for one day" (or bandwidth): nothing goes for NET.PAUSE_MS. */
function netQuotaError_(e) {
  return /too many times for one day|Bandwidth quota exceeded|quota for URLFETCH/i.test(String(e && e.message ? e.message : e));
}
function netGoOut_(e) {
  const until = Date.now() + NET.PAUSE_MS, st = netState_();
  st.out = until;
  PropertiesService.getDocumentProperties().setProperty(NET.OUT, String(until));
  setStatus_('NET', '⛔ ' + errText_(e) + ' — مفيش طلبات لحد ' + Utilities.formatDate(new Date(until), tz_(), 'HH:mm'));
}
/* A call that went through: the sheet's numbers are fresh up to now (Today's Last Update says so when they stop). */
function netOk_() {
  const st = netState_();
  if (st.out) { st.out = 0; PropertiesService.getDocumentProperties().deleteProperty(NET.OUT); setStatus_('NET', '✓ رجعت تشتغل'); }
  if (NET_TIER_ === 1) NET_OK_ESSENTIAL_ = Date.now();
}
let NET_OK_ESSENTIAL_ = 0;

/* UrlFetchApp.fetch through the guard. src: meta, tiktok, shopify, store. */
function netFetch_(src, url, opt) {
  netCheck_(src, 1);
  let r;
  try { r = UrlFetchApp.fetch(url, opt || {}); } catch (e) {
    netCount_(src, 1);
    if (netQuotaError_(e)) { netGoOut_(e); e.netOut = true; }
    throw e;
  }
  netCount_(src, 1);
  netOk_();
  return r;
}
/* UrlFetchApp.fetchAll through the guard (each request counts as one call, like Google counts them). */
function netFetchAll_(src, reqs) {
  if (!reqs.length) return [];
  netCheck_(src, reqs.length);
  let r;
  try { r = UrlFetchApp.fetchAll(reqs); } catch (e) {
    netCount_(src, reqs.length);
    if (netQuotaError_(e)) { netGoOut_(e); e.netOut = true; }
    throw e;
  }
  netCount_(src, reqs.length);
  netOk_();
  return r;
}

/* The counted calls into NET.LOG (the last 25 hours kept), and the "out" read again (another run may have hit it). */
function netFlush_() {
  const props = PropertiesService.getDocumentProperties();
  let lock = null;
  try { lock = LockService.getDocumentLock(); if (lock && !lock.tryLock(3000)) return; } catch (e) { lock = null; }
  try {
    let log = {};
    try { log = JSON.parse(propGetBig_(NET.LOG) || '{}'); } catch (e) { log = {}; }
    const h = netHour_(Date.now()), keep = netHour_(Date.now() - 25 * 3600000);
    if (Object.keys(NET_N_).length) {
      const b = log[h] = log[h] || {};
      Object.keys(NET_N_).forEach(k => { b[k] = (b[k] || 0) + NET_N_[k]; });
    }
    Object.keys(log).forEach(k => { if (k < keep) delete log[k]; });
    propSetBig_(NET.LOG, JSON.stringify(log));
    if (NET_OK_ESSENTIAL_) props.setProperty(NET.OK_AT, String(NET_OK_ESSENTIAL_));
    NET_N_ = {}; NET_UNSAVED_ = 0;
    NET_STATE_ = { log: log, out: Math.max(Number(props.getProperty(NET.OUT) || 0), NET_STATE_ ? NET_STATE_.out : 0) };
  } finally { if (lock) try { lock.releaseLock(); } catch (e) { /* مش مهم */ } }
}

/* Health: the calls of the last 24 hours by source and by run, against the limit. */
function netHealthCalls_() {
  try { netFlush_(); } catch (e) { /* the next time */ }
  const st = netState_(), from = netHour_(Date.now() - 23 * 3600000), bySrc = {}, byRun = {};
  let n = 0;
  Object.keys(st.log).forEach(h => {
    if (h < from) return;
    Object.keys(st.log[h]).forEach(k => {
      const p = k.split('|'), v = st.log[h][k];
      n += v; bySrc[p[1]] = (bySrc[p[1]] || 0) + v; byRun[p[0]] = (byRun[p[0]] || 0) + v;
    });
  });
  const name = { meta: 'Meta', tiktok: 'TikTok', shopify: 'Shopify', store: 'صفحات المتجر' };
  const top = (o, nm) => Object.keys(o).sort((a, b) => o[b] - o[a]).map(k => (nm[k] || k) + ' ' + o[k]).join('\n');
  const out = st.out > Date.now() ? '⛔ خلص: مفيش طلبات لحد ' + Utilities.formatDate(new Date(st.out), tz_(), 'HH:mm') + '\n' : '';
  return out + n + ' طلب من الشيت ده في آخر 24 ساعة من ' + netLimit_() + ' (حد جوجل في اليوم لكل الشيتات والسكريبتات اللي على نفس حساب جوجل مع بعض)\n' +
    top(bySrc, name) + '\n—\n' + top(byRun, NET.RUN_NAMES);
}
/* Health: each kind of run today: the last one's time and calls, the longest, and how many were cut at 6 minutes. */
function netHealthRuns_() {
  let all = {};
  try { all = JSON.parse(PropertiesService.getDocumentProperties().getProperty(NET.RUNS) || '{}'); } catch (e) { all = {}; }
  const today = todayKey_(), lines = Object.keys(NET.RUN_NAMES).filter(k => all[k] && all[k].day === today).map(k => {
    const x = all[k];
    return NET.RUN_NAMES[k] + ': آخر مرة ' + (x.at || '') + ' خدت ' + x.last + 'ث و ' + x.calls + ' طلب، أطول مرة ' + x.max + 'ث، اشتغل ' + x.n + ' مرة' +
      (x.cut ? '، ⚠️ اتقطع ' + x.cut + ' مرة (6 دقايق)' : '');
  });
  // The triggers' time today (a button's run isn't a trigger's): Google stops them all for the day at NET.TRIGGER_MIN.
  const mins = Object.keys(all).filter(k => k !== 'menu' && all[k].day === today).reduce((t, k) => t + (all[k].secs || 0), 0) / 60;
  if (lines.length) lines.push('وقت التحديثات التلقائية النهارده: ' + Math.round(mins) + ' دقيقة من ' + NET.TRIGGER_MIN + ' (حد جوجل في اليوم)');
  return lines.length ? lines.join('\n') : 'لسه مفيش النهارده';
}
/* An error because the calls stopped or waited (netCheck_, or Google's own), even wrapped in another message. */
function netOutError_(e) {
  return !!(e && e.netOut) || netQuotaError_(e) || /⛔ حد جوجل|⏸ اتأجل عشان طلبات النت/.test(String(e && e.message ? e.message : e));
}
/*
 * fn, but when it fails only because the calls stopped (or wait for the essential ones), the run goes on with what the
 * sheet already has (status says so) instead of stopping before the tabs are drawn. Any other error is thrown as before.
 */
function netSoft_(key, fn) {
  try { return fn(); } catch (e) {
    if (!netOutError_(e)) throw e;
    setStatus_(key, errText_(e));
    return null;
  }
}
/* Today's Last Update when the calls stopped: the time of the last fresh numbers, and why. '' when they're fresh. */
function netStaleNote_() {
  const st = netState_();
  if (!(st.out > Date.now())) return '';
  const at = Number(PropertiesService.getDocumentProperties().getProperty(NET.OK_AT) || 0);
  return '⚠️ الأرقام لحد ' + (at ? Utilities.formatDate(new Date(at), tz_(), 'HH:mm') : 'آخر تحديث') + ': حد جوجل للطلبات خلص، بيرجع لوحده';
}
