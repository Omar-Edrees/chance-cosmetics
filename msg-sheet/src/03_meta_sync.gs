/*
 * Meta numbers → hidden tabs:
 *   Meta Raw: one row per day per ad (messages accounts) or per campaign (sales accounts): spend and messages started.
 *   Meta Entities: every campaign / ad set / ad of the messages accounts and every campaign of the sales accounts,
 *   with its name, start, status, the ad code written in the ad's name (M4, BB1, CS1...) and its end date (1.4.0); and a
 *   row per account with the account's name in Meta (1.4.0).
 * The first update of a day reads the whole window (35 days); the others read the last 3 days only (syncMeta_).
 */
const RAW_HEAD = ['Date', 'Account', 'Kind', 'Campaign ID', 'Ad set ID', 'Ad ID', 'Spend', 'Msgs'];
const ENT_HEAD = ['Level', 'ID', 'Name', 'Campaign ID', 'Ad set ID', 'Account', 'Kind', 'Start', 'Status', 'Code', 'End'];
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
 * account's campaigns). quick (⚡, every hour): the last 3 days and every account's campaigns (and the messages accounts'
 * ad sets and ads: names, codes, statuses); the window only while Meta Raw is empty or the accounts in Settings changed.
 * rest (🔄, every 3 hours): the whole window when the day's first read wasn't done yet (nothing else: ⚡ read the 3 days
 * a minute ago), and the sales accounts' campaigns.
 * 1.3.3: an account Meta refuses (no access, wrong ID) doesn't stop the others: its old rows are kept and it's named
 * in the status (⚠️). The window is read again whenever the accounts in Settings change, so a fixed list gets its 35 days.
 */
function syncMeta_(opt) {
  opt = opt || {};
  const today = todayKey_(), since = shiftKey_(today, -(MSG.WINDOW - 1)), props = docProps_();
  const accts = msgAccounts_().join(',') + '|' + salesAccounts_().join(',');
  if (!msgAccounts_().length && !salesAccounts_().length) throw new Error('مفيش حسابات Meta في Settings (meta.msg_accounts و meta.sales_accounts).');
  const empty = !readRows_(MSG.T.RAW, 1).length, changed = props.getProperty('META_FULL_ACCTS') !== accts;
  const fullDue = props.getProperty('META_FULL_DAY') !== today || empty || changed;
  const full = opt.quick ? empty || changed : fullDue;
  const bad = {};
  if (opt.rest && !full) {
    syncEntities_(['sales'], bad);
    setStatus_('META', metaStatus_('(حسابات البيع)', bad));
    return;
  }
  const from = full ? since : shiftKey_(today, -2);
  const range = JSON.stringify({ since: from, until: today }), fresh = [];
  const read = (acc, kind, level, fields) => {
    try {
      metaAll_('act_' + acc + '/insights', { level: level, time_increment: 1, time_range: range, fields: fields })
        .forEach(x => fresh.push([x.date_start, acc, kind, String(x.campaign_id), kind === 'msg' ? String(x.adset_id) : '',
          kind === 'msg' ? String(x.ad_id) : '', num_(x.spend), msgsOf_(x)]));
    } catch (e) { bad[acc] = errText_(e); }
  };
  msgAccounts_().forEach(acc => read(acc, 'msg', 'ad', 'campaign_id,adset_id,ad_id,spend,actions'));
  salesAccounts_().forEach(acc => read(acc, 'sales', 'campaign', 'campaign_id,spend,actions'));
  const all = msgAccounts_().concat(salesAccounts_());
  if (all.every(a => bad[a])) throw new Error(metaBadText_(bad));
  // kept: the days before this read, and for an account Meta refused this time, all its rows
  const kept = readRows_(MSG.T.RAW, RAW_HEAD.length).map(r => [anyToKey_(r[0])].concat(r.slice(1)))
    .filter(r => r[0] >= since && (r[0] < from || bad[String(r[1])]));
  writeRows_(MSG.T.RAW, RAW_HEAD, fresh.concat(kept).sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0)), true);
  syncEntities_(opt.rest ? ['sales'] : ['msg', 'sales'], bad);
  if (full) {
    props.setProperty('META_FULL_ACCTS', accts);
    if (!Object.keys(bad).length) props.setProperty('META_FULL_DAY', today); // an account refused: the window again next 🔄
  }
  setStatus_('META', metaStatus_(full ? '(35 يوم)' : '(آخر 3 أيام)', bad));
}
/* "✓ 21-Dec 18:08 (35 يوم)", with a ⚠️ line per account Meta refused. */
function metaStatus_(what, bad) {
  const b = Object.keys(bad || {});
  return '✓ ' + nowText_() + ' ' + what + (b.length ? '\n⚠️ ' + metaBadText_(bad) + ' (أرقامه من آخر قراية)' : '');
}
function metaBadText_(bad) {
  return Object.keys(bad).map(a => 'حساب ' + a + ': ' + (/#200|permission|code 200/i.test(bad[a])
    ? 'التوكن مالوش صلاحية عليه (ads_read)، أو رقم الحساب غلط في Settings' : String(bad[a]).slice(0, 120))).join('\n⚠️ ');
}
/* The line row 3 shows for Meta: ✓, or ⚠️ when an account was refused. */
function metaNote_() {
  const s = getStatus_('META') || '';
  return (/⚠️/.test(s) ? '⚠️ Meta ' : '✓ Meta ') + s;
}

/*
 * The campaigns (and for the messages accounts their ad sets and ads) of the kinds given; the other kind's rows are kept,
 * and so are the rows of an account Meta refuses (written in bad).
 */
function syncEntities_(kinds, bad) {
  kinds = kinds || ['msg', 'sales'];
  bad = bad || {};
  const rows = [], failed = {};
  const each = (acc, fn) => {
    const mine = [];
    try { fn(mine); mine.forEach(r => rows.push(r)); } catch (e) { failed[acc] = true; bad[acc] = bad[acc] || errText_(e); }
  };
  // every account's name in Meta, for the Account column of Msg Campaigns: read whatever the kinds (1.4.1: 🔄 reads
  // the sales accounts only, so the messages account had no name until the next ⚡). A name Meta refuses: the old one stays.
  const named = {};
  msgAccounts_().concat(salesAccounts_()).forEach(acc => {
    try {
      const a = metaGet_('act_' + acc, { fields: 'name' });
      rows.push(['account', acc, a.name || acc, '', '', acc, accountKind_(acc), '', '', '', '']);
      named[acc] = true;
    } catch (e) { /* the account's other reads say what's wrong */ }
  });
  // campaigns: stop_time, ad sets: end_time (1.4.0); empty = no end date in Meta (Ongoing)
  const campaigns = (acc, kind, out) => metaAll_('act_' + acc + '/campaigns', { fields: 'id,name,start_time,stop_time,created_time,effective_status' })
    .forEach(c => out.push(['campaign', c.id, c.name, c.id, '', acc, kind, anyToKey_(c.start_time || c.created_time), c.effective_status, '', anyToKey_(c.stop_time)]));
  if (kinds.indexOf('msg') >= 0) msgAccounts_().forEach(acc => each(acc, out => {
    campaigns(acc, 'msg', out);
    metaAll_('act_' + acc + '/adsets', { fields: 'id,name,campaign_id,start_time,end_time,created_time,effective_status' })
      .forEach(s => out.push(['adset', s.id, s.name, s.campaign_id, s.id, acc, 'msg', anyToKey_(s.start_time || s.created_time), s.effective_status, '', anyToKey_(s.end_time)]));
    metaAll_('act_' + acc + '/ads', { fields: 'id,name,campaign_id,adset_id,created_time,effective_status' })
      .forEach(a => out.push(['ad', a.id, a.name, a.campaign_id, a.adset_id, acc, 'msg', anyToKey_(a.created_time), a.effective_status, adCode_(a.name), '']));
  }));
  if (kinds.indexOf('sales') >= 0) salesAccounts_().forEach(acc => each(acc, out => {
    campaigns(acc, 'sales', out);
  }));
  const keep = readRows_(MSG.T.ENT, ENT_HEAD.length).filter(r => (String(r[0]) === 'account' ? !named[String(r[1])]
    : kinds.indexOf(String(r[6])) < 0 || failed[String(r[5])]));
  writeRows_(MSG.T.ENT, ENT_HEAD, rows.map(r => r.map(v => (v === undefined || v === null ? '' : String(v)))).concat(keep), true);
}

/* Everything the views need from the hidden tabs, read once. */
function metaData_() {
  const ent = readRows_(MSG.T.ENT, ENT_HEAD.length).map(r => ({
    level: String(r[0]), id: String(r[1]), name: String(r[2]), campaign_id: String(r[3]), adset_id: String(r[4]),
    account: String(r[5]), kind: String(r[6]), start: anyToKey_(r[7]), status: String(r[8]), code: String(r[9]), end: anyToKey_(r[10])
  }));
  const byId = {}, accName = {}, sets = {};
  ent.forEach(e => {
    byId[e.id] = e;
    if (e.level === 'account') accName[e.id] = e.name;
    if (e.level === 'adset') (sets[e.campaign_id] = sets[e.campaign_id] || []).push(e);
  });
  // End date (1.4.0): a campaign with none of its own ends when its last ad set ends (when every ad set has one);
  // an ad ends with its ad set
  ent.forEach(e => {
    if (e.end) return;
    const s = sets[e.id] || [];
    if (e.level === 'campaign' && s.length && s.every(x => x.end)) e.end = s.map(x => x.end).sort().pop();
    if (e.level === 'ad' && byId[e.adset_id]) e.end = byId[e.adset_id].end;
  });
  readRows_(MSG.T.IDS, IDS_HEAD.length).forEach(r => {
    const id = String(r[0]), type = String(r[1]);
    if (byId[id] || !/^(ad|adset|campaign)$/.test(type)) return;
    byId[id] = { level: type, id: id, name: String(r[2]), campaign_id: String(r[3]), adset_id: String(r[4]), account: String(r[5]),
      kind: accountKind_(r[5]), start: '', status: '', code: type === 'ad' ? adCode_(r[2]) : '', end: '' };
  });
  const raw = readRows_(MSG.T.RAW, RAW_HEAD.length).map(r => ({
    date: anyToKey_(r[0]), account: String(r[1]), kind: String(r[2]), campaign_id: String(r[3]), adset_id: String(r[4]),
    ad_id: String(r[5]), spend: num_(r[6]), msgs: num_(r[7])
  }));
  return { ent: ent, byId: byId, raw: raw, accName: accName };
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
