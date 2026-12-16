/*
 * Since 1.122.0 the hourly quick run (47_schedule.gs) draws Today, and 🔄 leaves Today's top as it drew it (KEEP_MS). The
 * 5-minute run below stays for its pieces (writeTodayTop_, the waits); its trigger is gone.
 * Today's top every 5 minutes (since 1.109.0): the cards (Ad spend (Meta) and Shopify's numbers) and the accounts table
 * under them (every ad account, the totals, GRAND TOTAL). The rest of Today and every other tab stay on the 15-minute
 * update (liveTick) as before.
 * A run (todayTick, its own 5-minute trigger): the new orders, today's spend (Meta and TikTok, no catalog split), the cards'
 * numbers (Shopify by hour + Meta spend by hour), today's rows of Daily Log, then only those cells of Today are written:
 * B5 (Last Update) and the rows from the cards' period (row SHOPTAB.TC_MODE_ROW) to GRAND TOTAL, columns A:G. The problem
 * cards (C2:F4), OFFERS, the balances and everything on the right stay as the last full draw left them.
 * From sync.fast_off_hours (3-15: 3 AM until 3 PM) the run goes every 15 minutes instead of 5 (OFF_MS).
 * Since 1.120.0 this run is the only one that writes Today's top: the 15-minute update leaves it as it is while this run drew
 * it less than KEEP_MS ago (writeToday_ with keepTop), so the same cells aren't written twice. If this run stops (no trigger,
 * errors), the 15-minute update draws the top again by itself.
 * When the table isn't the same shape as in the last full draw (an account or a row came or went, a new day, a new code
 * version), the whole tab is drawn instead (writeToday_), so nothing under the table is ever written over.
 * One update at a time (LIVE_AT): this run waits for a running update (the 15-minute one, ⚡, 🔄) to finish, up to
 * WAIT_STEPS × STEP_MS, then goes; and skips when the numbers shown were read less than FRESH_MS ago. The 15-minute update
 * and Actions & Analysis wait for this run (it's short) instead of skipping their turn (LIVE_FAST marks it).
 */
const TODAY_FAST = {
  AT_KEY: 'TODAY_TOP_AT', SHAPE_KEY: 'TODAY_TOP_SHAPE', FAST_KEY: 'LIVE_FAST',
  EVERY: 5, FRESH_MS: 3 * 60000, OFF_MS: 14 * 60000, KEEP_MS: 70 * 60000, BUSY_MS: 6 * 60000, WAIT_STEPS: 9, STEP_MS: 10000, LOCK_MS: 120000
};

/* The time a running update started (LIVE_AT), or 0 when none is running (or it died more than BUSY_MS ago). */
function liveBusy_(props) {
  const at = Number(props.getProperty('LIVE_AT') || 0);
  return at && Date.now() - at < TODAY_FAST.BUSY_MS ? at : 0;
}
/* The running update is a 5-minute Today run. */
function liveBusyFast_(props) {
  const at = liveBusy_(props);
  return !!at && props.getProperty(TODAY_FAST.FAST_KEY) === String(at);
}
/* Waits while an update runs (only a 5-minute Today run when fastOnly), up to WAIT_STEPS × STEP_MS. True when it's over. */
function waitLive_(props, fastOnly) {
  const T = TODAY_FAST, busy = () => (fastOnly ? liveBusyFast_(props) : !!liveBusy_(props));
  for (let i = 0; i < T.WAIT_STEPS && busy(); i++) Utilities.sleep(T.STEP_MS);
  return !busy();
}
/*
 * The hours the 5-minute run stays off (sync.fast_off_hours, "from-to", the sheet's time zone): true now. From is in, to
 * isn't (3-15: 3:00 AM until 2:59 PM); 22-6 goes over midnight; the same hour twice (0-0) or no hours: never off.
 */
function todayFastOff_(now) {
  const m = cfgStr_('sync.fast_off_hours').match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
  if (!m) return false;
  const from = Number(m[1]) % 24, to = Number(m[2]) % 24, h = Number(Utilities.formatDate(now || new Date(), tz_(), 'H'));
  return from < to ? h >= from && h < to : from > to ? (h >= from || h < to) : false;
}
/* The numbers on Today's top were read now (the run's start): the 15-minute update, ⚡ and this run set it. */
function todayTopRead_(at) { PropertiesService.getDocumentProperties().setProperty(TODAY_FAST.AT_KEY, String(at || Date.now())); }

/* Was the 5-minute trigger of Today's cards and accounts table; the quick run does this now (47_schedule.gs). */
function todayTick(e) {
  if (oldTrigger_(e)) return;
  const T = TODAY_FAST, props = PropertiesService.getDocumentProperties(), entered = Date.now();
  if (props.getProperty('TRIGGERS_PAUSED')) return;
  // Off hours: every 15 minutes (OFF_MS) instead of 5 (said in Health).
  const off = todayFastOff_(), fresh = off ? T.OFF_MS : T.FRESH_MS;
  if (off && Date.now() - Number(props.getProperty(T.AT_KEY) || 0) < fresh) {
    if (getStatus_('TODAY_FAST').indexOf('⏸') < 0) setStatus_('TODAY_FAST', '⏸ من ' + cfgStr_('sync.fast_off_hours') + ' بيتحدثوا كل 15 دقيقة بس');
    return;
  }
  if (!waitLive_(props, false)) return; // still running: the next turn
  if (Date.now() - Number(props.getProperty(T.AT_KEY) || 0) < fresh) return;
  const run = startRun_(false, true);
  if (!run) return;
  DEADLINE_ = entered + 4.5 * 60000; // the time waited counts: the run has 6 minutes in all
  LOCK_UNTIL_ = run.start + T.LOCK_MS; // Actions & Analysis writing: wait for it, not 60 seconds
  try {
    step_(run, 'أوردرات', () => netTier_(1, () => syncOrders_()));
    const today = todayKey_();
    step_(run, 'صرف', () => netSoft_('LIVE_META', () => netTier_(1, () => syncAds_(today, today, true))));
    step_(run, 'كروت', () => netTier_(1, () => refreshShopCards_())); // Shopify's cards: essential (46_net_guard.gs)
    const w = step_(run, 'رسم', () => tryLock_(() => {
      rebuildDaily_(ADMAP_CHANGED_ || ORDERS_REREAD_ ? '' : today);
      ADMAP_CHANGED_ = false; ORDERS_REREAD_ = false;
      return writeTodayTop_();
    }, Math.max(5000, LOCK_UNTIL_ - Date.now())));
    if (w.skipped) { setStatus_('TODAY_FAST', 'اتأجل (تحديث تاني بيكتب) — ' + run.took.join('، ')); return; }
    todayTopRead_(run.start);
    setStatus_('TODAY_FAST', '✓ ' + Math.round((Date.now() - run.start) / 1000) + 'ث' + (w.value === 'full' ? ' (اترسم Today كله)' : '') + ' — ' + run.took.join('، '));
  } catch (e) { setStatus_('TODAY_FAST', '✗ ' + errText_(e) + ' — ' + run.took.join('، ')); console.error(errText_(e)); }
  finally { LOCK_UNTIL_ = 0; endRun_(run); }
}

/*
 * The shape of Today's top (A1:B6 but Last Update, the rows of the accounts table and what's merged in them, the cards' rows),
 * as drawn by writeToday_: the cells this run writes are where the last full draw put them only while it's the same.
 */
function todayTopShape_(g, today, end, gap, cards) {
  const head = [], colA = [];
  for (let r = 1; r <= 6; r++) for (let c = 1; c <= 2; c++) if (!(r === 5 && c === 2)) head.push(((g.rows[r - 1] || [])[c - 1] || {}).v);
  for (let r = 1; r <= end; r++) colA.push(((g.rows[r - 1] || [])[0] || {}).v);
  return sha_(JSON.stringify([APP.VERSION, today, end, gap, !!cards, g.merges, head, colA]));
}

/*
 * Writes Today's cards and accounts table only (inside the lock, after today's Daily Log). Returns 'top', or 'full' when the
 * table's shape changed since the last full draw and the whole tab was drawn instead.
 */
function writeTodayTop_() {
  const sh = ss_().getSheetByName(APP.T.TODAY), props = PropertiesService.getDocumentProperties(), today = todayKey_();
  const full = () => { writeToday_(); return 'full'; };
  if (!sh || !props.getProperty(TODAY_FAST.SHAPE_KEY)) return full();
  const rows = dailyRows_(), sum = summarize_(rows, today, today), g = todayGrid_();
  const gap = todayCardRows_(), cards = gap && todayCardsReady_(), view = cards ? todayCardCells_(g) : gap ? todayCardNote_(g) : null;
  const end = todayClosing_(g, today, sum, rows, gap);
  if (props.getProperty(TODAY_FAST.SHAPE_KEY) !== todayTopShape_(g, today, end, gap, cards) || sh.getLastRow() < end) return full();
  const from = SHOPTAB.TC_MODE_ROW, n = end - from + 1, W = 7, out = { v: [], nf: [], bg: [], fc: [], b: [], al: [] };
  for (let r = from; r <= end; r++) {
    Object.keys(out).forEach(k => out[k].push([]));
    for (let c = 1; c <= W; c++) {
      const x = (g.rows[r - 1] || [])[c - 1];
      out.v[out.v.length - 1].push(x ? x.v : '');
      out.nf[out.nf.length - 1].push(x ? x.nf : 'General');
      out.bg[out.bg.length - 1].push(x ? x.bg : null);
      out.fc[out.fc.length - 1].push(x ? x.fc : '#000000');
      out.b[out.b.length - 1].push(x ? x.b : 'normal');
      out.al[out.al.length - 1].push(x ? x.al : 'left');
    }
  }
  sh.getRange(5, 2).setValue(g.rows[4][1].v); // Last Update
  sh.getRange(from, 1, n, W).setNumberFormats(out.nf).setValues(out.v).setBackgrounds(out.bg).setFontColors(out.fc)
    .setFontWeights(out.b).setHorizontalAlignments(out.al);
  gridForget_(APP.T.TODAY, from, end); // these rows only: the next draw of the whole page writes them again
  if (cards) todayCardCharts_(sh, view);
  return 'top';
}
