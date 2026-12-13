/*
 * Today's CHECKLIST: column G, next to the balances (the left tables under OFFERS & NEW TESTING are A:F there). A cell per
 * check: green when all is right, red with the number of problems on the row under it. Checked on its own by
 * refreshChecklist_ (EXT.live) the first update of each day and every CHECK.EVERY_MS after, kept in CHECKLIST; which ones
 * are wrong goes to Health, and every failing campaign with its account and what's wrong to CHECKLIST_ROWS (the tab Analysis
 * shows them under its ✅ التشيك ليست part). Read-only on Meta. More checks are added to CHECK_ITEMS as the owner asks for them.
 *  - UTMs: every ACTIVE Meta ad (not of a messages campaign: checkIsMsg_; from 1.103.0) has the URL parameters of checklist.utm (each name with its value,
 *    in any order) in its URL parameters (url_tags) or its link. Counted by campaign: a campaign with one ad without them is
 *    one problem.
 *  - Exclude Refused: every ACTIVE Meta ad set excludes the audience of checklist.exclude_audience (a part of its name, or
 *    its ID; "refused" = the customers who refused their order) in its targeting (excluded_custom_audiences).
 *  - No Engaged View: no ACTIVE Meta ad set has an engaged-view window in its attribution (attribution_spec without
 *    ENGAGED_VIDEO_VIEW: "Engaged-view: None" in Ads Manager). An ad set with no attribution at all (messages, traffic) is fine.
 *    Both from one read of the ad sets (checkSets_), counted by campaign like the UTMs; No Engaged View without the messages
 *    campaigns (they have no attribution window to set), Exclude Refused with them.
 *  - Losing > 2000 (checklist.loss_limit): every campaign running now (Meta and TikTok, not messages) that lost more than
 *    that this month (its 1st up to now) after the fixed costs: «بعد المصاريف الثابتة» of Meta Campaigns' «الشهر ده» (checkLosing_), checked live each
 *    time Today or Analysis is drawn (CHECK_ITEMS' 4th = live).
 *  - Open Tasks: the tasks of the Actions tab that aren't done yet (checkTasks_), read live each time Today is drawn.
 */
const CHECK = { KEY: 'CHECKLIST', EVERY_MS: 3 * 3600000, OK: '#b7e1cd', BAD: '#f4c7c3', WAIT: '#e5e7eb', COL: 7,
  FIELDS: 'id,name,campaign_id,campaign{name,objective},adset{destination_type,optimization_goal},creative{url_tags,object_story_spec{link_data{link},video_data{call_to_action}},asset_feed_spec{link_urls}}',
  SET_FIELDS: 'id,name,campaign_id,campaign{name,objective},destination_type,optimization_goal,targeting,attribution_spec', ROWS: 'CHECKLIST_ROWS', TASKS: 'Open Tasks' };
/* [key, title on the sheet, function → {bad: [names], rows, total, unit}, live (from the sheet's tabs, checked every draw)]. */
const CHECK_ITEMS = [['utm', 'UTMs', () => checkUtm_()], ['audience', 'Exclude Refused', () => checkAudience_()],
  ['attribution', 'No Engaged View', () => checkAttribution_()], ['loss', 'Losing', () => checkLosing_(), true]];
/* An item's title on the sheet: Losing has its limit in it (Losing > 2000). */
function checkTitle_(it) { return it[0] === 'loss' ? it[1] + ' > ' + checkLossLimit_() : it[1]; }
function checkLossLimit_() { const v = cfgNum_('checklist.loss_limit'); return v !== null && v >= 0 ? v : 2000; }

/*
 * A messages campaign (its orders come from the chat: no UTMs, no attribution window to set): its account is a messages
 * one, its objective is messages, its ad set sends to Messenger / WhatsApp / Instagram Direct or optimizes for
 * conversations, or its name says Messages (مسجات).
 */
function checkIsMsg_(accId, camp, set) {
  const c = camp || {}, x = set || {};
  return isMsgAccount_(accId) || /MESSAGES/i.test(String(c.objective || '')) ||
    /MESSENGER|WHATSAPP|INSTAGRAM_DIRECT|MESSAGING/i.test(String(x.destination_type || '')) || /CONVERSATIONS/i.test(String(x.optimization_goal || '')) ||
    /\bmessages?\b|مسج/i.test(String(c.name || ''));
}
let CHECK_SETS_ = null; // the ad sets of one refreshChecklist_ (both checks read them once)

/* URL parameters of a link or of "a=1&b=2": {name (lower case): value}. */
function utmPairs_(text) {
  const out = {}, s = String(text || ''), q = s.indexOf('?') >= 0 ? s.slice(s.indexOf('?') + 1) : /^[^\/]*=/.test(s) ? s : '';
  q.split('#')[0].split('&').forEach(kv => {
    const i = kv.indexOf('=');
    if (i <= 0) return;
    const dec = x => { try { return decodeURIComponent(x.replace(/\+/g, ' ')); } catch (e) { return x; } };
    const k = dec(kv.slice(0, i)).trim().toLowerCase(), v = dec(kv.slice(i + 1)).trim();
    if (k && !(k in out)) out[k] = v;
  });
  return out;
}
/* Every place in an ad's creative where URL parameters can be: its URL parameters first, then its links. */
function adUrlTexts_(ad) {
  const c = ad.creative || {}, o = c.object_story_spec || {}, out = [c.url_tags];
  out.push((o.link_data || {}).link);
  out.push((((o.video_data || {}).call_to_action || {}).value || {}).link);
  ((c.asset_feed_spec || {}).link_urls || []).forEach(l => { out.push(l.url_tags); out.push(l.website_url); });
  return out.filter(Boolean);
}
/*
 * The UTMs check: {bad: [campaign names], rows: [{camp, acc, why}], total: campaigns checked, unit}, from the ACTIVE ads of
 * every Meta account. why: how many of its running ads miss them, and which names are missing or wrong (one a line).
 */
function checkUtm_() {
  const want = utmPairs_(cfgStr_('checklist.utm')), keys = Object.keys(want), camps = {}, order = [];
  if (!keys.length) return { bad: [], rows: [], total: 0, unit: 'كامبين', off: 'checklist.utm فاضي في Settings' };
  const same = (a, b) => String(a || '').replace(/\s+/g, '').toLowerCase() === String(b || '').replace(/\s+/g, '').toLowerCase();
  accounts_('META').forEach(acc => {
    metaAll_('act_' + acc.id + '/ads', { fields: CHECK.FIELDS, effective_status: JSON.stringify(['ACTIVE']), limit: 200 }).forEach(ad => {
      const id = String(ad.campaign_id || ''), name = (ad.campaign || {}).name || id;
      if (!id || checkIsMsg_(acc.id, ad.campaign, ad.adset)) return;
      const c = camps[id] = camps[id] || { camp: name, acc: acc.name || acc.id, n: 0, bad: 0, miss: {} };
      c.n++;
      const have = {};
      adUrlTexts_(ad).forEach(t => { const p = utmPairs_(t); Object.keys(p).forEach(k => { if (!(k in have) && p[k] !== '') have[k] = p[k]; }); });
      const wrong = keys.filter(k => !same(have[k], want[k]));
      if (!wrong.length) return;
      if (!c.bad) order.push(id); // in the order they're found
      c.bad++;
      wrong.forEach(k => { c.miss[k] = k in have ? 'غلط' : 'ناقص'; });
    });
  });
  const rows = order.map(id => {
    const c = camps[id];
    return { camp: c.camp, acc: c.acc, why: [c.bad + ' ' + (c.bad === 1 ? 'إعلان' : 'إعلانات') + ' من ' + c.n + ' شغالين']
      .concat(Object.keys(c.miss).map(k => k + ' ' + c.miss[k])).join('\n') };
  });
  return { bad: rows.map(x => x.camp), rows: rows, total: Object.keys(camps).length, unit: 'كامبين' };
}

/* Every ACTIVE ad set of every Meta account, with its targeting and attribution: read once for the checks of one run. */
function checkSets_() {
  if (CHECK_SETS_ && CHECK_SETS_.error) throw CHECK_SETS_.error;
  if (CHECK_SETS_) return CHECK_SETS_;
  try {
    const out = [];
    accounts_('META').forEach(acc => metaAll_('act_' + acc.id + '/adsets', { fields: CHECK.SET_FIELDS, effective_status: JSON.stringify(['ACTIVE']), limit: 100 })
      .forEach(x => { x.acc = acc.name || acc.id; x.accId = acc.id; out.push(x); }));
    CHECK_SETS_ = out;
  } catch (e) { CHECK_SETS_ = { error: e }; throw e; }
  return CHECK_SETS_;
}
/*
 * The ad sets → {bad: [campaign names], rows: [{camp, acc, why}], total: campaigns, unit}: a campaign with one ad set that
 * fails ok(set) is one problem. why: how many of its running ad sets fail, then detail(set) of each (one a line, at most 5).
 */
function checkByCampaign_(ok, word, detail, noMsg) {
  const camps = {}, order = [];
  checkSets_().forEach(x => {
    const id = String(x.campaign_id || ''), name = (x.campaign || {}).name || id;
    if (!id || (noMsg && checkIsMsg_(x.accId, x.campaign, x))) return;
    const c = camps[id] = camps[id] || { camp: name, acc: x.acc || '', n: 0, bad: [] };
    c.n++;
    if (ok(x)) return;
    if (!c.bad.length) order.push(id);
    c.bad.push(x);
  });
  const rows = order.map(id => {
    const c = camps[id], k = c.bad.length;
    return { camp: c.camp, acc: c.acc, why: [k + ' أد ' + (k === 1 ? 'سيت' : 'سيتس') + ' من ' + c.n + ' شغالين ' + word]
      .concat(c.bad.slice(0, 5).map(x => '• ' + (x.name || x.id) + (detail ? detail(x) : '')), k > 5 ? ['و ' + (k - 5) + ' كمان'] : []).join('\n') };
  });
  return { bad: rows.map(x => x.camp), rows: rows, total: Object.keys(camps).length, unit: 'كامبين', none: 'أد سيتس شغالة' };
}
/* Exclude Refused: the audience of checklist.exclude_audience (a part of its name, any case, or its ID) is excluded. */
function checkAudience_() {
  const want = String(cfgStr_('checklist.exclude_audience') || '').trim().toLowerCase();
  if (!want) return { bad: [], rows: [], total: 0, unit: 'كامبين', off: 'checklist.exclude_audience فاضي في Settings' };
  return checkByCampaign_(x => ((x.targeting || {}).excluded_custom_audiences || [])
    .some(a => String(a.id || '') === want || String(a.name || '').toLowerCase().indexOf(want) >= 0), 'مش عاملة Exclude للريفيوزد');
}
/* No Engaged View: the attribution has no engaged-view window (Engaged-view: None). */
function checkAttribution_() {
  const engaged = x => (x.attribution_spec || []).filter(a => /ENGAGED/i.test(String(a.event_type || '')) && Number(a.window_days || 0) > 0);
  return checkByCampaign_(x => !engaged(x).length, 'فيها Engaged-view',
    x => ' (' + engaged(x).map(a => Number(a.window_days) + (Number(a.window_days) === 1 ? ' يوم' : ' أيام')).join('، ') + ')', true);
}

/*
 * Losing: every campaign running now (an ACTIVE ad on Meta, delivering on TikTok; not a messages one) that lost more than
 * checklist.loss_limit this month after the fixed costs: what its Shopify orders of the month leave by where each stands now
 * (UTM and its share of the DIRECT estimate), − their share of the fixed costs, − its spend (econProfit_, like «بعد المصاريف
 * الثابتة» in Meta Campaigns). The why says the same before the fixed costs too: one in profit there covers its ads, it
 * only doesn't carry its share of the fixed costs. The most lost first.
 */
function checkLosing_() {
  const lim = checkLossLimit_(), today = todayKey_(), from = today.slice(0, 8) + '01';
  if (!econStore_().ok) return { bad: [], rows: [], total: 0, unit: 'كامبين', off: 'مفيش تكاليف (تاب ' + ECON.TAB + ')' };
  const D = dupData_(from, today), accs = accounts_('META').concat(accounts_('TIKTOK')), out = [];
  const accName = id => { const a = accs.find(x => String(x.id) === String(id)); return a ? a.name || a.id : String(id || ''); };
  const money = v => Math.round(Math.abs(v)).toLocaleString('en-US'), fixed = econFixPct_() > 0;
  let total = 0;
  ['META', 'TIKTOK'].forEach(p => D[p].camps.forEach(n => {
    if (!n.on || checkIsMsg_(n.acc, { name: n.name })) return;
    total++;
    // No break-even to go by (the store has too few orders with a status): an order without its economics leaves 0.
    const s = n.sum, pf = econProfit_(s, p, econCampTarget_(p, n.id, n.acc) || { contrib: 0, loss: true }, s.econN || 0);
    if (!pf || !(pf.post < -lim)) return;
    out.push({ camp: n.name + (p === 'TIKTOK' ? ' (TikTok)' : ''), acc: accName(n.acc), lost: -pf.post,
      why: 'خسرانة ' + money(pf.post) + ' جنيه ' + (fixed ? 'بعد المصاريف الثابتة ' : '') + 'من أول الشهر' +
        (fixed ? '\nقبل المصاريف الثابتة: ' + (pf.pre >= 0 ? 'كسبانة ' : 'خسرانة ') + money(pf.pre) : '') +
        '\nصرف ' + money(s.spend) + ' و ' + s.utm + ' أوردر UTM' +
        (fixed && pf.pre >= 0 ? '\nمغطية إعلانها بس: حسّن الرؤاس أو قلل صرفها' : '\nلسه شغالة: وقّفها أو غيّر فيها') });
  }));
  out.sort((a, b) => b.lost - a.lost);
  return { bad: out.map(x => x.camp), rows: out, total: total, unit: 'كامبين' };
}
/* An item as it stands now: a live one checked again (it reads only the sheet), the others from the last review. */
function checkNow_(it, saved, rows) {
  if (!it[3]) return { x: saved && (saved.items || []).find(y => y.key === it[0]), rows: rows[it[0]] || [] };
  try {
    const v = it[2]();
    return { x: { key: it[0], title: it[1], bad: v.bad.length, total: v.total, unit: v.unit, off: v.off || '' }, rows: v.rows || [] };
  } catch (e) { console.error('checklist ' + it[0] + ': ' + errText_(e)); return { x: { key: it[0], title: it[1], bad: 0, total: 0, unit: '', error: errText_(e) }, rows: [] }; }
}

/* EXT.live: the checks, the first update of the day and every CHECK.EVERY_MS after (force: now). */
function refreshChecklist_(force) {
  const props = PropertiesService.getDocumentProperties();
  let old = null;
  try { old = JSON.parse(props.getProperty(CHECK.KEY) || 'null'); } catch (e) { old = null; }
  if (!force && old && old.day === todayKey_() && Date.now() - (old.ms || 0) < CHECK.EVERY_MS) return;
  if (!force && DEADLINE_ && DEADLINE_ - Date.now() < 60000) return;
  const out = { day: todayKey_(), ms: Date.now(), at: nowText_(), items: [] }, health = [], oldRows = checkRows_(), rows = {};
  CHECK_SETS_ = null;
  CHECK_ITEMS.forEach(it => {
    try {
      const x = it[2]();
      out.items.push({ key: it[0], title: it[1], bad: x.bad.length, total: x.total, unit: x.unit, off: x.off || '' });
      rows[it[0]] = x.rows || [];
      health.push(checkTitle_(it) + ': ' + (x.off ? x.off : x.bad.length ? '❌ ' + x.bad.length + ' ' + x.unit + ' من ' + x.total + ' — ' + x.bad.slice(0, 15).join('، ') +
        (x.bad.length > 15 ? ' و ' + (x.bad.length - 15) + ' كمان' : '') : x.total ? '✅ ' + x.total + ' ' + x.unit + ' كلها تمام' : 'مفيش ' + (x.none || x.unit + ' شغالة')));
    } catch (e) {
      const prev = old && (old.items || []).find(y => y.key === it[0]);
      out.items.push(Object.assign({ key: it[0], title: it[1], bad: 0, total: 0, unit: '' }, prev || {}, { error: errText_(e) }));
      rows[it[0]] = oldRows[it[0]] || []; // the last campaigns it found stay, with the error
      health.push(checkTitle_(it) + ': ✗ ' + errText_(e));
    }
  });
  props.setProperty(CHECK.KEY, JSON.stringify(out));
  propSetBig_(CHECK.ROWS, JSON.stringify(rows));
  setStatus_('CHECKLIST', health.join(' — '));
}

/*
 * Open Tasks: the tasks in the tasks table of the Actions tab (G–U) that aren't خلصت (لسه or شغال فيها), read from the tab
 * itself every time Today or Analysis is drawn (not with the 3-hour review): [{text, pri, status, added, camp, late}], the
 * most urgent first, then the oldest. late = added more than ANA.LATE_DAYS days ago (red in Actions too).
 */
function checkTasks_() {
  const sh = ss_().getSheetByName(ANA.TAB), props = PropertiesService.getDocumentProperties(), n = Number(props.getProperty(ANA.ROWS_KEY) || 0);
  if (!sh || !(n > 0) || sh.getLastRow() < ANA.TOP + 2) return [];
  const today = todayKey_(), late = shiftKey_(today, -ANA.LATE_DAYS), old = ['2', '3'].indexOf(props.getProperty(ANA.LAYOUT_KEY)) < 0;
  return sh.getRange(ANA.TOP + 2, ANA.R, Math.min(n, sh.getLastRow() - ANA.TOP - 1), old ? 5 : ANA.TCOLS).getValues()
    .filter(v => String(v[0]).trim()).map(v => anaTaskOf_(v, today)).filter(t => t.status !== ANA.STATUS[2])
    .map(t => ({ text: t.text, pri: t.pri, status: t.status, added: t.added, camp: t.camp, late: t.added < late }))
    .sort((a, b) => (a.pri - b.pri) || (a.added < b.added ? -1 : a.added > b.added ? 1 : 0));
}

/* The campaigns of the last review, per check: {key: [{camp, acc, why}]} (the tab Analysis shows them). */
function checkRows_() { try { return JSON.parse(propGetBig_(CHECK.ROWS) || '{}') || {}; } catch (e) { return {}; } }
/* The last review: {day, ms, at, items} or null. */
function checkSaved_() { try { return JSON.parse(PropertiesService.getDocumentProperties().getProperty(CHECK.KEY) || 'null'); } catch (e) { return null; } }

/* Today: the checklist in column G from row r (the row the balances start on). Returns the last row used. */
function todayChecklist_(g, r) {
  let saved = null;
  try { saved = JSON.parse(PropertiesService.getDocumentProperties().getProperty(CHECK.KEY) || 'null'); } catch (e) { saved = null; }
  const C = CHECK.COL, mid = { al: 'center', va: 'middle' };
  g.set(r, C, 'CHECKLIST ✓', Object.assign({ bg: TODAY.DARK, fc: '#ffffff', b: 'bold' }, mid));
  r++;
  CHECK_ITEMS.forEach(it => {
    const x = checkNow_(it, saved, {}).x;
    const bg = !x || x.off ? CHECK.WAIT : x.bad ? CHECK.BAD : x.error ? CHECK.WAIT : CHECK.OK;
    // The title stands out (bold); the number of problems on the row under it.
    g.set(r, C, checkTitle_(it), Object.assign({ bg: bg, b: 'bold' }, mid));
    g.set(r + 1, C, !x ? 'لسه ماتراجعش' : x.off ? 'مش متظبط' : x.bad ? '❌ ' + x.bad + ' ' + x.unit : x.error ? '✗ ماتقراش' : '✅ تمام', Object.assign({ bg: bg }, mid));
    r += 2;
  });
  // Open Tasks: live from the Actions tab, red with how many aren't done (and how many are late).
  let open = null;
  try { open = checkTasks_(); } catch (e) { console.error('open tasks: ' + errText_(e)); }
  const lateN = open ? open.filter(t => t.late).length : 0, tbg = !open ? CHECK.WAIT : open.length ? CHECK.BAD : CHECK.OK;
  g.set(r, C, CHECK.TASKS, Object.assign({ bg: tbg, b: 'bold' }, mid));
  g.set(r + 1, C, !open ? '✗ ماتقراش' : open.length ? '❌ ' + open.length + ' تاسك' + (lateN ? ' (' + lateN + ' متأخر)' : '') : '✅ كله خلص', Object.assign({ bg: tbg }, mid));
  r += 2;
  if (saved && saved.at) g.set(r, C, 'آخر مراجعة ' + String(saved.at).slice(-5), Object.assign({ fc: '#6b7280' }, mid));
  return r;
}
