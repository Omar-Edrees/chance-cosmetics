/*
 * Meta numbers → hidden tabs:
 *   Meta Raw: one row per day per ad (messages accounts) or per campaign (sales accounts): spend and messages started.
 *   Meta Entities: every campaign / ad set / ad of the messages accounts and every campaign of the sales accounts,
 *   with its name, start, status, and the ad code written in the ad's name (M4, BB1, CS1...).
 * The first update of a day reads the whole window (35 days); the others read the last 3 days only (syncMeta_).
 */
const RAW_HEAD = ['Date', 'Account', 'Kind', 'Campaign ID', 'Ad set ID', 'Ad ID', 'Spend', 'Msgs'];
const ENT_HEAD = ['Level', 'ID', 'Name', 'Campaign ID', 'Ad set ID', 'Account', 'Kind', 'Start', 'Status', 'Code'];
const IDS_HEAD = ['ID', 'Type', 'Name', 'Campaign ID', 'Ad set ID', 'Account', 'Checked'];

/*
 * The ad code in an ad's name: "(BB1)" anywhere at the end, or a last part like "| M4".
 * One to four letters, an optional dash, one to three digits.
 */
function adCode_(name) {
  const s = String(name || '').trim();
  const m = s.match(/\(\s*([A-Za-z]{1,4}-?\d{1,3})\s*\)\s*$/) || s.match(/(?:^|\|)\s*([A-Za-z]{1,4}-?\d{1,3})\s*$/);
  return m ? normCode_(m[1]) : '';
}
function normCode_(c) { return String(c || '').toUpperCase().replace(/[\s-]/g, ''); }

/*
 * opt (1.3.0, 11_schedule.gs): none = the whole update (the first of a day reads the window, the others 3 days, every
 * account's campaigns). quick (⚡, every hour): the last 3 days, and the messages accounts' campaigns, ad sets and ads (their
 * names, codes and statuses); the window only while Meta Raw is empty. rest (🔄, every 3 hours): the whole window when the
 * day's first read wasn't done yet (nothing else: ⚡ read the 3 days a minute ago), and the sales accounts' campaigns.
 */
function syncMeta_(opt) {
  opt = opt || {};
  const today = todayKey_(), since = shiftKey_(today, -(MSG.WINDOW - 1)), props = docProps_();
  const empty = !readRows_(MSG.T.RAW, 1).length, fullDue = props.getProperty('META_FULL_DAY') !== today || empty;
  const full = opt.quick ? empty : fullDue;
  if (opt.rest && !full) {
    syncEntities_(['sales']);
    setStatus_('META', '✓ ' + nowText_() + ' (حسابات البيع)');
    return;
  }
  const from = full ? since : shiftKey_(today, -2);
  const range = JSON.stringify({ since: from, until: today }), fresh = [];
  msgAccounts_().forEach(acc => {
    metaAll_('act_' + acc + '/insights', { level: 'ad', time_increment: 1, time_range: range, fields: 'campaign_id,adset_id,ad_id,spend,actions' })
      .forEach(x => fresh.push([x.date_start, acc, 'msg', String(x.campaign_id), String(x.adset_id), String(x.ad_id), num_(x.spend), msgsOf_(x)]));
  });
  salesAccounts_().forEach(acc => {
    metaAll_('act_' + acc + '/insights', { level: 'campaign', time_increment: 1, time_range: range, fields: 'campaign_id,spend,actions' })
      .forEach(x => fresh.push([x.date_start, acc, 'sales', String(x.campaign_id), '', '', num_(x.spend), msgsOf_(x)]));
  });
  const kept = readRows_(MSG.T.RAW, RAW_HEAD.length).map(r => [anyToKey_(r[0])].concat(r.slice(1)))
    .filter(r => r[0] >= since && r[0] < from);
  const all = fresh.concat(kept).sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  writeRows_(MSG.T.RAW, RAW_HEAD, all, true);
  syncEntities_(opt.quick ? ['msg'] : opt.rest ? ['sales'] : ['msg', 'sales']);
  if (full) props.setProperty('META_FULL_DAY', today);
  setStatus_('META', '✓ ' + nowText_() + (full ? ' (35 يوم)' : ' (آخر 3 أيام)'));
}

/* The campaigns (and for the messages accounts their ad sets and ads) of the kinds given; the other kind's rows are kept. */
function syncEntities_(kinds) {
  kinds = kinds || ['msg', 'sales'];
  const rows = [];
  if (kinds.indexOf('msg') >= 0) msgAccounts_().forEach(acc => {
    metaAll_('act_' + acc + '/campaigns', { fields: 'id,name,start_time,created_time,effective_status' })
      .forEach(c => rows.push(['campaign', c.id, c.name, c.id, '', acc, 'msg', anyToKey_(c.start_time || c.created_time), c.effective_status, '']));
    metaAll_('act_' + acc + '/adsets', { fields: 'id,name,campaign_id,start_time,created_time,effective_status' })
      .forEach(s => rows.push(['adset', s.id, s.name, s.campaign_id, s.id, acc, 'msg', anyToKey_(s.start_time || s.created_time), s.effective_status, '']));
    metaAll_('act_' + acc + '/ads', { fields: 'id,name,campaign_id,adset_id,created_time,effective_status' })
      .forEach(a => rows.push(['ad', a.id, a.name, a.campaign_id, a.adset_id, acc, 'msg', anyToKey_(a.created_time), a.effective_status, adCode_(a.name)]));
  });
  if (kinds.indexOf('sales') >= 0) salesAccounts_().forEach(acc => {
    metaAll_('act_' + acc + '/campaigns', { fields: 'id,name,start_time,created_time,effective_status' })
      .forEach(c => rows.push(['campaign', c.id, c.name, c.id, '', acc, 'sales', anyToKey_(c.start_time || c.created_time), c.effective_status, '']));
  });
  const keep = readRows_(MSG.T.ENT, ENT_HEAD.length).filter(r => kinds.indexOf(String(r[6])) < 0);
  writeRows_(MSG.T.ENT, ENT_HEAD, rows.map(r => r.map(v => (v === undefined || v === null ? '' : String(v)))).concat(keep), true);
}

/* Everything the views need from the hidden tabs, read once. */
function metaData_() {
  const ent = readRows_(MSG.T.ENT, ENT_HEAD.length).map(r => ({
    level: String(r[0]), id: String(r[1]), name: String(r[2]), campaign_id: String(r[3]), adset_id: String(r[4]),
    account: String(r[5]), kind: String(r[6]), start: anyToKey_(r[7]), status: String(r[8]), code: String(r[9])
  }));
  const byId = {};
  ent.forEach(e => { byId[e.id] = e; });
  readRows_(MSG.T.IDS, IDS_HEAD.length).forEach(r => {
    const id = String(r[0]), type = String(r[1]);
    if (byId[id] || !/^(ad|adset|campaign)$/.test(type)) return;
    byId[id] = { level: type, id: id, name: String(r[2]), campaign_id: String(r[3]), adset_id: String(r[4]), account: String(r[5]),
      kind: accountKind_(r[5]), start: '', status: '', code: type === 'ad' ? adCode_(r[2]) : '' };
  });
  const raw = readRows_(MSG.T.RAW, RAW_HEAD.length).map(r => ({
    date: anyToKey_(r[0]), account: String(r[1]), kind: String(r[2]), campaign_id: String(r[3]), adset_id: String(r[4]),
    ad_id: String(r[5]), spend: num_(r[6]), msgs: num_(r[7])
  }));
  return { ent: ent, byId: byId, raw: raw };
}

/*
 * IDs the moderators wrote that aren't in Meta Entities (a sales account's ad, an old ad...): asked from Meta one by one
 * (type, name, parents) and kept in the hidden tab ID Map. An ID Meta doesn't know is asked again the next day.
 */
function resolveIds_(ids, byId) {
  const today = todayKey_();
  const have = {};
  readRows_(MSG.T.IDS, IDS_HEAD.length).forEach(r => { have[String(r[0])] = r; });
  const ask = ids.filter(id => !byId[id] && (!have[id] || (String(have[id][1]) === 'unknown' && anyToKey_(have[id][6]) !== today))).slice(0, 60);
  if (!ask.length) return 0;
  ask.forEach(id => {
    let row;
    try {
      const meta = metaGet_(id, { metadata: 1, fields: 'id,name' }), type = String((meta.metadata || {}).type || '');
      if (type === 'ad') {
        const a = metaGet_(id, { fields: 'name,campaign_id,adset_id,account_id' });
        row = [id, 'ad', a.name, a.campaign_id, a.adset_id, a.account_id, today];
      } else if (type === 'adset') {
        const a = metaGet_(id, { fields: 'name,campaign_id,account_id' });
        row = [id, 'adset', a.name, a.campaign_id, id, a.account_id, today];
      } else if (type === 'campaign') {
        const a = metaGet_(id, { fields: 'name,account_id' });
        row = [id, 'campaign', a.name, id, '', a.account_id, today];
      } else row = [id, 'unknown', '', '', '', '', today];
    } catch (e) { row = [id, 'unknown', errText_(e).slice(0, 80), '', '', '', today]; }
    have[id] = row.map(v => (v === undefined || v === null ? '' : String(v)));
  });
  writeRows_(MSG.T.IDS, IDS_HEAD, Object.keys(have).map(k => have[k]), true);
  return ask.length;
}
