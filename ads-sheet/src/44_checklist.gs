/*
 * Today's CHECKLIST: column G, next to the balances (the left tables under OFFERS & NEW TESTING are A:F there). A cell per
 * check: green when all is right, red with the number of problems on the row under it. Checked on its own by
 * refreshChecklist_ (EXT.live) the first update of each day and every CHECK.EVERY_MS after, kept in CHECKLIST; which ones
 * are wrong goes to Health. Read-only on Meta. More checks are added to CHECK_ITEMS as the owner asks for them.
 *  - UTMs: every ACTIVE Meta ad (messages campaigns too) has the URL parameters of checklist.utm (each name with its value,
 *    in any order) in its URL parameters (url_tags) or its link. Counted by campaign: a campaign with one ad without them is
 *    one problem.
 */
const CHECK = { KEY: 'CHECKLIST', EVERY_MS: 3 * 3600000, OK: '#b7e1cd', BAD: '#f4c7c3', WAIT: '#e5e7eb', COL: 7,
  FIELDS: 'id,name,campaign_id,campaign{name},creative{url_tags,object_story_spec{link_data{link},video_data{call_to_action}},asset_feed_spec{link_urls}}' };
/* [key, title on the sheet, function → {bad: [names], total, unit}]. */
const CHECK_ITEMS = [['utm', 'UTMs', () => checkUtm_()]];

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
/* The UTMs check: {bad: [campaign names], total: campaigns checked, unit}, from the ACTIVE ads of every Meta account. */
function checkUtm_() {
  const want = utmPairs_(cfgStr_('checklist.utm')), keys = Object.keys(want), camps = {}, bad = {};
  if (!keys.length) return { bad: [], total: 0, unit: 'كامبين', off: 'checklist.utm فاضي في Settings' };
  accounts_('META').forEach(acc => {
    metaAll_('act_' + acc.id + '/ads', { fields: CHECK.FIELDS, effective_status: JSON.stringify(['ACTIVE']), limit: 200 }).forEach(ad => {
      const id = String(ad.campaign_id || ''), name = (ad.campaign || {}).name || id;
      if (!id) return;
      camps[id] = name;
      const have = {};
      adUrlTexts_(ad).forEach(t => { const p = utmPairs_(t); Object.keys(p).forEach(k => { if (!(k in have) && p[k] !== '') have[k] = p[k]; }); });
      if (keys.some(k => String(have[k] || '').replace(/\s+/g, '').toLowerCase() !== want[k].replace(/\s+/g, '').toLowerCase())) bad[id] = name;
    });
  });
  return { bad: Object.keys(bad).map(id => bad[id]), total: Object.keys(camps).length, unit: 'كامبين' };
}

/* EXT.live: the checks, the first update of the day and every CHECK.EVERY_MS after (force: now). */
function refreshChecklist_(force) {
  const props = PropertiesService.getDocumentProperties();
  let old = null;
  try { old = JSON.parse(props.getProperty(CHECK.KEY) || 'null'); } catch (e) { old = null; }
  if (!force && old && old.day === todayKey_() && Date.now() - (old.ms || 0) < CHECK.EVERY_MS) return;
  if (!force && DEADLINE_ && DEADLINE_ - Date.now() < 60000) return;
  const out = { day: todayKey_(), ms: Date.now(), at: nowText_(), items: [] }, health = [];
  CHECK_ITEMS.forEach(it => {
    try {
      const x = it[2]();
      out.items.push({ key: it[0], title: it[1], bad: x.bad.length, total: x.total, unit: x.unit, off: x.off || '' });
      health.push(it[1] + ': ' + (x.off ? x.off : x.bad.length ? '❌ ' + x.bad.length + ' ' + x.unit + ' من ' + x.total + ' — ' + x.bad.slice(0, 15).join('، ') +
        (x.bad.length > 15 ? ' و ' + (x.bad.length - 15) + ' كمان' : '') : '✅ ' + x.total + ' ' + x.unit + ' كلها تمام'));
    } catch (e) {
      const prev = old && (old.items || []).find(y => y.key === it[0]);
      out.items.push(Object.assign({ key: it[0], title: it[1], bad: 0, total: 0, unit: '' }, prev || {}, { error: errText_(e) }));
      health.push(it[1] + ': ✗ ' + errText_(e));
    }
  });
  props.setProperty(CHECK.KEY, JSON.stringify(out));
  setStatus_('CHECKLIST', health.join(' — '));
}

/* Today: the checklist in column G from row r (the row the balances start on). Returns the last row used. */
function todayChecklist_(g, r) {
  let saved = null;
  try { saved = JSON.parse(PropertiesService.getDocumentProperties().getProperty(CHECK.KEY) || 'null'); } catch (e) { saved = null; }
  const C = CHECK.COL, mid = { al: 'center', va: 'middle' };
  g.set(r, C, 'CHECKLIST ✓', Object.assign({ bg: TODAY.DARK, fc: '#ffffff', b: 'bold' }, mid));
  r++;
  CHECK_ITEMS.forEach(it => {
    const x = saved && (saved.items || []).find(y => y.key === it[0]);
    const bg = !x || x.off ? CHECK.WAIT : x.bad ? CHECK.BAD : x.error ? CHECK.WAIT : CHECK.OK;
    // The title stands out (bold); the number of problems on the row under it.
    g.set(r, C, it[1], Object.assign({ bg: bg, b: 'bold' }, mid));
    g.set(r + 1, C, !x ? 'لسه ماتراجعش' : x.off ? 'مش متظبط' : x.bad ? '❌ ' + x.bad + ' ' + x.unit : x.error ? '✗ ماتقراش' : '✅ تمام', Object.assign({ bg: bg }, mid));
    r += 2;
  });
  if (saved && saved.at) g.set(r, C, 'آخر مراجعة ' + String(saved.at).slice(-5), Object.assign({ fc: '#6b7280' }, mid));
  return r;
}
