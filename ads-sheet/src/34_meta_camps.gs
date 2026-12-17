/*
 * Tab "Meta Campaigns": every Meta campaign that spent in the last 21 days, judged on Shopify ROAS (store orders from the
 * ad's UTM ÷ spend): the last 7 full days (yesterday and the 6 days before; rules.decision_days in Settings) against the 7
 * days before them and the 14 days before them (both end the day before the 7 days start, so they never overlap them).
 *
 * Simple from the outside: one row per campaign. The + next to a campaign opens its ad sets, and the + next to an ad set
 * opens its ads, with the same columns. What's open stays open when the tab is drawn again. The numbers on a row are for
 * the period chosen in B2 (writeMetaCamps_); the decision (its color) is always the 7 days against the 7 and the 14 before.
 * TikTok's campaigns under Meta's, the same way (from the sheet's own tabs).
 *
 * Each row: a decision (🔴 stop, 🟠 dropped, 🔁 bring it back, 🟢 scale, 🟡 keep, ⏳ too early, ⏸ off), the metric that
 * dropped (the one of CPM, CTR, conversion (orders ÷ link clicks) and order value that moved ROAS down the most:
 * ROAS = 1000 ÷ CPM × CTR × conversion × order value), and what to do about it.
 * Break-even ROAS: fixed per campaign (mcTarget_): its orders of the last closed month (once a day), else its account's, else
 * the store's, else its product alone; after the fixed costs (shown), and before them (in the note, and what says stop: 🔴
 * under it, 🟡 between the two, 🟢 20% above the one after them). Else the account's 14-day ROAS.
 * On top, one line per ad account (and all of them), Meta then TikTok: the period's duplication (the platform's orders
 * against Shopify's), then ROAS of the decision's days against the 7 and the 14, the campaigns that pulled
 * it down (each campaign's share of the change: its spend × (its ROAS − the account's ROAS of the 7 days) ÷ the account's
 * spend, so the shares add up to the change), and the campaigns to scale.
 *
 * Meta (read-only): spend, impressions, reach, link clicks and 3-second video plays per campaign, ad set and ad for each
 * window (reach doesn't add up, so each level is read on its own), every 3 hours and when the day changes, kept in the
 * hidden tab "Meta Campaigns Raw". Budgets every update (the ads' own statuses every half hour). Running = has an ACTIVE ad now (11_active_ads.gs).
 */
const MC = {
  TAB: 'Meta Campaigns', RAW: 'Meta Campaigns Raw', EVERY_MS: 12 * 3600000, // the windows are past days: when the day changes, and once more
  FRESH_MS: 30 * 60000, AT_KEY: 'MCAMP_AT', DAY_KEY: 'MCAMP_DAY',
  BUDGETS: 'MCAMP_BUDGETS', GROUPS: 'MCAMP_GROUPS', ACTIVE_ADS: 'ACTIVE_AD_IDS',
  DRAWN_KEY: 'MCAMP_DRAWN_AT', TICK_MIN: 9, // its own run (analysisTick, every 5 minutes): read and drawn every 10 minutes
  DAYS: 7, MAX_DAYS: 14, // the decision's days (rules.decision_days): the window '3' (its key stays 3, whatever the days)
  LEVELS: ['campaign', 'adset', 'ad'],
  FIELDS: 'spend,impressions,reach,inline_link_clicks,actions',
  DROP: 0.2, SCALE: 1.2, MIN_ORDERS: 3,
  ORDER: { '🔴': 0, '🟠': 1, '🔁': 2, '🟢': 3, '🟡': 4, '⏳': 5, '💬': 6, '⏸': 7 },
  BG: { '🔴': '#f4cccc', '🟠': '#fce5cd', '🔁': '#cfe2f3', '🟢': '#d9ead3', '🟡': '#fff2cc', '⏳': '#f3f4f6', '💬': '#e8eefc', '⏸': '#e5e7eb' },
  WORDS: {
    campaign: { '🔴': 'وقّفها', '🟠': 'وقعت', '🔁': 'رجّعها', '🟢': 'زوّد الميزانية', '🟡': 'سيبها', '⏳': 'لسه بدري', '💬': 'مسجات', '⏸': 'واقفة' },
    adset: { '🔴': 'وقّفه', '🟠': 'وقع', '🔁': 'رجّعه', '🟢': 'كسبان', '🟡': 'سيبه', '⏳': 'لسه بدري', '💬': 'مسجات', '⏸': 'واقف' },
    ad: { '🔴': 'وقّفه', '🟠': 'وقع', '🔁': 'رجّعه', '🟢': 'كسبان، ابني عليه', '🟡': 'سيبه', '⏳': 'لسه بدري', '💬': 'مسجات', '⏸': 'واقف' }
  },
};
const MC_RAW_HEADERS = ['Window', 'Level', 'Account ID', 'Campaign ID', 'Campaign', 'Ad set ID', 'Ad set', 'Ad ID', 'Ad',
  'Spend', 'Impressions', 'Reach', 'Link clicks', 'Video 3s', 'From', 'To'];

/* The decision's days: rules.decision_days (7), 2 to 14. */
function mcDays_() { const v = Math.round(cfgNum_('rules.decision_days') || MC.DAYS); return Math.min(Math.max(v, 2), MC.MAX_DAYS); }
/* Every day the tab judges on: the decision's days and the 14 before them (21). */
function mcSpan_() { return mcDays_() + 14; }
/* [window, first day (days ago), last day (days ago)]: the decision's D days, then the 7 and the 14 days before them. */
function mcWinSpec_() { const D = mcDays_(); return [['3', D, 1], ['7', D + 7, D + 1], ['14', D + 14, D + 1]]; }
/* The 3 windows for today: [{key, from, to}]. */
function mcWindows_() {
  const t = todayKey_();
  return mcWinSpec_().map(w => ({ key: w[0], from: shiftKey_(t, -w[1]), to: shiftKey_(t, -w[2]) }));
}
/* "7 أيام", "يومين", "21 يوم". */
function dayWord_(n) { return n === 1 ? 'يوم' : n === 2 ? 'يومين' : n + (n >= 3 && n <= 10 ? ' أيام' : ' يوم'); }

/* Meta, all accounts × windows × levels at once. Returns {rows (Meta Campaigns Raw), failed: [account names]}. */
function fetchMetaCamps_() { const W = mcCampReqs_(); return mcCampRows_(W, mcInsights_(W.reqs)); }
/* The requests of the windows: {reqs, what}. */
function mcCampReqs_() {
  const wins = mcWindows_(), reqs = [], what = [];
  accounts_('META').forEach(a => wins.forEach(w => MC.LEVELS.forEach(lv => {
    const ids = ['campaign_id', 'campaign_name'].concat(lv === 'campaign' ? [] : ['adset_id', 'adset_name'], lv === 'ad' ? ['ad_id', 'ad_name'] : []);
    reqs.push({ path: 'act_' + a.id + '/insights', params: { level: lv, time_range: JSON.stringify({ since: w.from, until: w.to }),
      fields: ids.join(',') + ',' + MC.FIELDS, limit: 500 } });
    what.push({ acc: a, win: w, level: lv });
  })));
  return { reqs: reqs, what: what };
}
/* Their answers (mcInsights_: a list per request, null = failed) → the raw rows, and the accounts that failed. */
function mcCampRows_(W, lists) {
  const rows = [], failed = new Set(), video = list => { const x = (list || []).find(a => a.action_type === 'video_view'); return x ? num_(x.value) : 0; };
  lists.forEach((list, i) => {
    const m = W.what[i];
    if (!list) { failed.add(m.acc.name || m.acc.id); return; }
    list.forEach(x => {
      if (!x.campaign_id || (num_(x.spend) <= 0 && num_(x.impressions) <= 0)) return;
      rows.push([m.win.key, m.level, String(m.acc.id), String(x.campaign_id), String(x.campaign_name || ''), String(x.adset_id || ''),
        String(x.adset_name || ''), String(x.ad_id || ''), String(x.ad_name || ''), num_(x.spend), num_(x.impressions), num_(x.reach),
        num_(x.inline_link_clicks), video(x.actions), m.win.from, m.win.to]);
    });
  });
  return { rows: rows, failed: Array.from(failed) };
}

/*
 * Daily budgets of the campaigns / ad sets (account currency; a lifetime budget is kept negative), and each one's own
 * status (ACTIVE / PAUSED, for the ON / OFF box): {budgets, status}. Read from each account's campaigns, ad sets and ads
 * (one list each, archived and deleted ones left out): Meta refuses "?ids=" since v26.0, which left every budget empty.
 * Every campaign and ad set of the list is kept, so a new one has its box and budget from the first update (not only
 * the ones in the raw tab, which has a campaign from the day after it started); the ads only these ids (there are many).
 */
function fetchMetaBudgets_(ids) { const B = mcBudgetReqs_(); return mcBudgetsOf_(B, mcInsights_(B.reqs), ids); }
/* noAds: the campaigns and ad sets only (their budgets and statuses); the ads' statuses are the long list (1.121.0). */
function mcBudgetReqs_(noAds) {
  const reqs = [], edges = [];
  const live = JSON.stringify(['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED',
    'PENDING_BILLING_INFO']);
  accounts_('META').forEach(a => (noAds ? ['campaigns', 'adsets'] : ['campaigns', 'adsets', 'ads']).forEach(edge => {
    reqs.push({ path: 'act_' + a.id + '/' + edge,
      params: { fields: edge === 'ads' ? 'id,status' : 'id,daily_budget,lifetime_budget,status', effective_status: live, limit: 500 } });
    edges.push(edge);
  }));
  return { reqs: reqs, edges: edges, ads: !noAds };
}
function mcBudgetsOf_(B, lists, ids) {
  const want = new Set(ids.map(String)), out = {}, status = {};
  lists.forEach((list, i) => (list || []).forEach(x => {
    if (!x || !x.id || (B.edges[i] === 'ads' && !want.has(String(x.id)))) return;
    const d = num_(x.daily_budget) / 100, l = num_(x.lifetime_budget) / 100;
    if (d > 0) out[String(x.id)] = d; else if (l > 0) out[String(x.id)] = -l;
    if (x.status) status[String(x.id)] = String(x.status);
  }));
  return { budgets: out, status: status };
}

/* Each Meta campaign's, ad set's and ad's own status, as last read (or as set from the sheet): {id: 'ACTIVE' | 'PAUSED' | …}. */
function mcStatuses_() {
  try { return JSON.parse(propGetBig_(MCP.STATUS) || '{}'); } catch (e) { return {}; }
}

/*
 * Every write to Meta (POST) goes through here, and only after a pop-up the user answers "Yes" to: ask = {title, text}.
 * No pop-up possible (no one at the sheet), or "No": nothing is sent, and the error says so (err.cancelled).
 * Throws Meta's message when it refuses.
 */
function metaPost_(path, params, ask) {
  if (!confirmAct_(ask)) { const c = new Error('اتلغى: ماوافقتش على التغيير في Meta، فمااتبعتش حاجة.'); c.cancelled = true; throw c; }
  const r = netTier_(1, () => netFetch_('meta', metaUrl_(path, {}), { method: 'post', payload: params, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + metaToken_() } }));
  let p = {};
  try { p = JSON.parse(r.getContentText()); } catch (e) { throw new Error('Meta رجعت رد مش مفهوم (HTTP ' + r.getResponseCode() + ').'); }
  if (r.getResponseCode() < 300 && !p.error) return p;
  const e = p.error || {};
  if ([10, 200, 294].indexOf(Number(e.code)) >= 0 || /permission/i.test(String(e.message || '')))
    throw new Error('التوكن مالوش صلاحية تغيير الكامبينات (ads_management). اعمل System User token فيه ads_management واربطه من المنيو: الإعدادات ← ربط توكن Meta.');
  throw new Error('Meta' + (e.code ? ' code ' + e.code : '') + ': ' + (e.error_user_msg || e.message || 'طلب فشل'));
}
/* The pop-up before a change in Meta or TikTok: true only when "Yes" was pressed. */
function confirmAct_(ask) {
  if (!ask || !ask.text) return false;
  try {
    const ui = SpreadsheetApp.getUi();
    return ui.alert(ask.title || 'تأكيد قبل التغيير', ask.text, ui.ButtonSet.YES_NO) === ui.Button.YES;
  } catch (e) { console.log('confirmAct_: ' + errText_(e)); return false; }
}

/*
 * Every write to TikTok goes through here, after the same pop-up (ask = {title, text}): nothing is sent without "Yes".
 * Returns data; throws TikTok's message when it refuses.
 */
function tiktokPost_(path, body, ask) {
  if (!confirmAct_(ask)) { const c = new Error('اتلغى: ماوافقتش على التغيير في TikTok، فمااتبعتش حاجة.'); c.cancelled = true; throw c; }
  const token = tiktokToken_();
  if (!token) throw new Error('TikTok مش متربط. من المنيو: الإعدادات ← ربط TikTok.');
  const r = netTier_(1, () => netFetch_('tiktok', TT.BASE + path, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    muteHttpExceptions: true, headers: { 'Access-Token': token } }));
  let p = {};
  try { p = JSON.parse(r.getContentText()); } catch (e) { throw new Error('TikTok رجع رد مش مفهوم (HTTP ' + r.getResponseCode() + ').'); }
  if (r.getResponseCode() < 300 && Number(p.code) === 0) return p.data || {};
  const msg = String(p.message || 'طلب فشل');
  throw new Error(/permission|scope|authori[sz]/i.test(msg)
    ? 'الأبليكيشن بتاع TikTok مالوش صلاحية تغيير الكامبينات (Campaign Management). فعّلها للأبليكيشن في TikTok for Business واربط تاني من المنيو: الإعدادات ← ربط TikTok.'
    : 'TikTok' + (p.code ? ' code ' + p.code : ' HTTP ' + r.getResponseCode()) + ': ' + msg);
}

/*
 * TikTok campaigns of the last 21 days (the rows of the TikTok table): the status of each campaign, ad group and ad
 * (ENABLE / DISABLE, for the ON / OFF box), its advertiser, and the daily budgets of the campaigns and their ad groups (a lifetime one negative,
 * like Meta). An account that fails keeps what was read before. {status, adv, budgets}.
 */
function fetchTikTokStates_() {
  const t = todayKey_(), byAcc = {};
  dupData_(shiftKey_(t, -mcSpan_()), t).TIKTOK.camps.forEach(c => { (byAcc[String(c.acc)] = byAcc[String(c.acc)] || []).push(String(c.id)); });
  const out = mcTtState_(), errors = [];
  const budget = x => {
    const b = num_(x.budget), mode = String(x.budget_mode || '');
    return !(b > 0) || /INFINITE/.test(mode) ? 0 : /TOTAL/.test(mode) ? -b : b;
  };
  accounts_('TIKTOK').forEach(acc => {
    const ids = byAcc[String(acc.id)] || [];
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        tiktokAll_('campaign/get/', { advertiser_id: acc.id, fields: ['campaign_id', 'operation_status', 'budget', 'budget_mode'],
          filtering: { campaign_ids: part }, page_size: 100 }).forEach(c => {
          const id = String(c.campaign_id);
          out.status[id] = String(c.operation_status || ''); out.adv[id] = String(acc.id);
          const b = budget(c); if (b) out.budgets[id] = b; else delete out.budgets[id];
        });
        tiktokAll_('adgroup/get/', { advertiser_id: acc.id, fields: ['adgroup_id', 'campaign_id', 'operation_status', 'budget', 'budget_mode'],
          filtering: { campaign_ids: part }, page_size: 1000 }).forEach(g => {
          const id = String(g.adgroup_id), b = budget(g);
          out.status[id] = String(g.operation_status || ''); out.adv[id] = String(acc.id);
          if (b) out.budgets[id] = b; else delete out.budgets[id];
        });
        tiktokAll_('ad/get/', { advertiser_id: acc.id, fields: ['ad_id', 'operation_status'], filtering: { campaign_ids: part }, page_size: 1000 })
          .forEach(a => { const id = String(a.ad_id); out.status[id] = String(a.operation_status || ''); out.adv[id] = String(acc.id); });
      }
    } catch (e) { errors.push((acc.name || acc.id) + ': ' + errText_(e)); }
  });
  if (errors.length) console.error('tiktok states: ' + errors.join(' | '));
  return out;
}
/* The last TikTok states read (or set from the sheet): {status: {id: 'ENABLE' | 'DISABLE'}, adv: {id: advertiser}, budgets: {id: n}}. */
function mcTtState_() {
  let x = {};
  try { x = JSON.parse(propGetBig_(MCP.TT_STATE) || '{}'); } catch (e) { x = {}; }
  return { status: x.status || {}, adv: x.adv || {}, budgets: x.budgets || {} };
}

/*
 * Installable edit trigger (a simple onEdit can't call Meta) on Meta Campaigns, one cell at a time, the row still the one
 * drawn there (its ID column), and a Yes / No pop-up first (metaPost_ / tiktokPost_): "No" puts the cell back.
 *  - ON / OFF box: turns the campaign, ad set (TikTok ad group) or ad on (ACTIVE / ENABLE) or off (PAUSED / DISABLE).
 *  - الميزانية اليومية: a new number there becomes the daily budget of that campaign or ad set (where the budget is set:
 *    the campaign with CBO, else each ad set; not a lifetime budget).
 * Done: a note on the cell and a message at the bottom. Refused: the cell goes back and the note says why. Health: "MCAMP_TOGGLE".
 */
function mcToggleEdit(e) {
  try {
    const rg = e && e.range;
    if (!rg || rg.getSheet().getName() !== MC.TAB || rg.getNumRows() !== 1 || rg.getNumColumns() !== 1) return;
    if (rg.getColumn() === MCP.TOGGLE_COL) mcToggle_(rg.getSheet(), rg.getRow(), rg.getValue());
    else if (rg.getColumn() === MCP.BUDGET_COL) mcBudget_(rg.getSheet(), rg.getRow(), rg.getValue());
  } catch (err) { console.log('mcToggleEdit: ' + errText_(err)); }
}
/* The row's entry drawn in the table ({id, name, acc, plat, level, adv, status, budget, own, shown}), if the row is still it. */
function mcRowEntry_(sh, row) {
  let map = {};
  try { map = JSON.parse(propGetBig_(MCP.TOGGLES) || '{}'); } catch (e) { map = {}; }
  const t = map[String(row)];
  return t && String(sh.getRange(row, MCP.ID_COL).getValue()) === String(t.id) ? { t: t, map: map } : null;
}
const MC_LEVEL_WORD = { META: { campaign: 'الكامبين', adset: 'الأد سيت', ad: 'الإعلان' }, TIKTOK: { campaign: 'الكامبين', adset: 'الأد جروب', ad: 'الإعلان' } };
function mcToast_(m, title) { try { ss_().toast(m, title, 8); } catch (e) { /* مش مهم */ } }
function mcToggle_(sh, row, value) {
  if (value !== true && value !== false) return '';
  const x = mcRowEntry_(sh, row);
  if (!x || !x.t.status) return '';
  const t = x.t, tt = t.plat === 'TIKTOK', where = tt ? 'TikTok' : 'Meta', want = tt ? (value ? 'ENABLE' : 'DISABLE') : value ? 'ACTIVE' : 'PAUSED';
  const word = (MC_LEVEL_WORD[t.plat] || MC_LEVEL_WORD.META)[t.level] || 'الكامبين', cell = sh.getRange(row, MCP.TOGGLE_COL);
  const bud = Number(t.budget) || 0;
  const ask = { title: (value ? 'تشغيل ' : 'قفل ') + word.replace(/^ال/, '') + ' في ' + where,
    text: (value ? 'هتشغّل ' : 'هتقفل ') + word + ' ده في ' + where + ' دلوقتي:' + '\n\n' + t.name + (t.camp && t.level !== 'campaign' ? '\nفي كامبين: ' + t.camp : '') +
      (t.acc ? '\nالحساب: ' + t.acc : '') + (bud ? '\nالميزانية: ' + Math.round(Math.abs(bud)).toLocaleString('en-US') + (bud < 0 ? ' (lifetime)' : ' في اليوم') : '') +
      '\n\n' + (value ? 'هيبدأ يصرف على طول.' : 'هيوقف صرف على طول.') + ' متأكد؟' };
  if (t.level === 'campaign') ask.text = ask.text.replace(word + ' ده', word + ' دي').replace('هيبدأ يصرف', 'هتبدأ تصرف').replace('هيوقف صرف', 'هتوقف صرف');
  try {
    if (tt) {
      const path = t.level === 'ad' ? 'ad/status/update/' : t.level === 'adset' ? 'adgroup/status/update/' : 'campaign/status/update/';
      const key = t.level === 'ad' ? 'ad_ids' : t.level === 'adset' ? 'adgroup_ids' : 'campaign_ids', body = { advertiser_id: t.adv, operation_status: want };
      body[key] = [String(t.id)];
      tiktokPost_(path, body, ask);
      const st = mcTtState_();
      st.status[String(t.id)] = want;
      propSetBig_(MCP.TT_STATE, JSON.stringify(st));
    } else {
      metaPost_(t.id, { status: want }, ask);
      const st = mcStatuses_();
      st[String(t.id)] = want;
      propSetBig_(MCP.STATUS, JSON.stringify(st));
    }
    t.status = want;
    propSetBig_(MCP.TOGGLES, JSON.stringify(x.map));
    const fem = t.level === 'campaign' ? 'ت' : '', msg = (value ? '✅ اتشغل' : '⏸ اتقفل') + fem + ' في ' + where + ' من الشيت ' + nowText_();
    cell.setNote(msg);
    setStatus_('MCAMP_TOGGLE', msg + ': ' + t.name);
    mcToast_(t.name, word + (value ? ' اتشغل' : ' اتقفل') + fem + (value ? ' ✅' : ' ⏸'));
    return want;
  } catch (e) {
    cell.setValue(!value);
    if (e && e.cancelled) { cell.setNote('اتلغى ' + nowText_() + ': ماوافقتش، و' + word + ' زي ما هو في ' + where + '.'); mcToast_(t.name, 'اتلغى، ماتغيرش حاجة'); return ''; }
    cell.setNote('ماتغيرش في ' + where + ': ' + errText_(e));
    setStatus_('MCAMP_TOGGLE', '✗ ' + t.name + ': ' + errText_(e));
    mcToast_(errText_(e), word + ' ماتغيرش ✗');
    return '';
  }
}
/* A new daily budget typed in الميزانية اليومية. */
function mcBudget_(sh, row, value) {
  const x = mcRowEntry_(sh, row);
  if (!x || x.t.level === 'ad') return '';
  const t = x.t, tt = t.plat === 'TIKTOK', where = tt ? 'TikTok' : 'Meta', cell = sh.getRange(row, MCP.BUDGET_COL);
  const old = Number(t.budget) || 0, back = note => { cell.setValue(t.shown === undefined ? '' : t.shown); cell.setNote(note); };
  const v = typeof value === 'number' ? value : Number(String(value).replace(/[,\s]/g, ''));
  if (!t.own || !(old > 0)) {
    back(t.sum ? 'الميزانية دي مجموع ميزانيات ' + (tt ? 'الأد جروبس' : 'الأد سيتس') + ' اللي تحتها: غيّر ميزانية كل واحد من صفه (اضغط + جنب الكامبين).'
      : old < 0 ? 'دي ميزانية lifetime (على طول عمرها): مابتتغيرش من هنا، غيّرها من ' + (tt ? 'TikTok Ads Manager' : 'Ads Manager') + '.'
        : t.level === 'adset' ? 'الأد سيت ده مالوش ميزانية لوحده: الميزانية على الكامبين (CBO)، غيّرها من صف الكامبين.' : 'مفيش ميزانية يومية هنا تتغير.');
    return '';
  }
  if (!(v > 0) || !isFinite(v)) { back('اكتب رقم أكبر من صفر (الميزانية في اليوم بالجنيه).'); return ''; }
  const nv = Math.round(v * 100) / 100;
  if (Math.abs(nv - old) < 0.005) { back(''); return ''; }
  const word = (MC_LEVEL_WORD[t.plat] || MC_LEVEL_WORD.META)[t.level] || 'الكامبين', pct = Math.round((nv / old - 1) * 100), f = n => Math.round(n).toLocaleString('en-US');
  const ask = { title: (nv > old ? 'زيادة' : 'تقليل') + ' ميزانية في ' + where,
    text: 'هتغير الميزانية اليومية بتاعة ' + word + ' في ' + where + ' دلوقتي:\n\n' + t.name + (t.camp && t.level !== 'campaign' ? '\nفي كامبين: ' + t.camp : '') +
      (t.acc ? '\nالحساب: ' + t.acc : '') + '\n\nمن ' + f(old) + ' لـ ' + f(nv) + ' في اليوم (' + (pct > 0 ? '+' : '') + pct + '%)\n\nمتأكد؟' };
  try {
    if (tt) {
      if (t.level === 'campaign') tiktokPost_('campaign/update/', { advertiser_id: t.adv, campaign_id: String(t.id), budget: nv }, ask);
      else tiktokPost_('adgroup/budget/update/', { advertiser_id: t.adv, budget: [{ adgroup_id: String(t.id), budget: nv }] }, ask);
      const st = mcTtState_();
      st.budgets[String(t.id)] = nv;
      propSetBig_(MCP.TT_STATE, JSON.stringify(st));
    } else {
      metaPost_(t.id, { daily_budget: String(Math.round(nv * 100)) }, ask);
      let b = {};
      try { b = JSON.parse(propGetBig_(MC.BUDGETS) || '{}'); } catch (e) { b = {}; }
      b[String(t.id)] = nv;
      propSetBig_(MC.BUDGETS, JSON.stringify(b));
    }
    t.budget = nv; t.shown = Math.round(nv);
    propSetBig_(MCP.TOGGLES, JSON.stringify(x.map));
    cell.setValue(Math.round(nv));
    const msg = '💰 الميزانية اتغيرت في ' + where + ' من ' + f(old) + ' لـ ' + f(nv) + ' من الشيت ' + nowText_();
    cell.setNote(msg);
    setStatus_('MCAMP_TOGGLE', msg + ': ' + t.name);
    mcToast_(t.name + ': ' + f(old) + ' ← ' + f(nv), 'الميزانية اتغيرت 💰');
    return nv;
  } catch (e) {
    if (e && e.cancelled) { back('اتلغى ' + nowText_() + ': ماوافقتش، والميزانية زي ما هي (' + f(old) + ').'); mcToast_(t.name, 'اتلغى، ماتغيرش حاجة'); return ''; }
    back('الميزانية ماتغيرتش في ' + where + ': ' + errText_(e));
    setStatus_('MCAMP_TOGGLE', '✗ ' + t.name + ': ' + errText_(e));
    mcToast_(errText_(e), 'الميزانية ماتغيرتش ✗');
    return '';
  }
}
/* The edit trigger above exists when Meta or TikTok is connected. have: the triggers' function names. */
function ensureMcToggleTrigger_(have) {
  const up = PropertiesService.getUserProperties();
  if (have.indexOf('mcToggleEdit') >= 0 || (!up.getProperty('META_TOKEN') && !up.getProperty('TIKTOK_TOKEN'))) return;
  ScriptApp.newTrigger('mcToggleEdit').forSpreadsheet(ss_()).onEdit().create();
}

/*
 * analysisTick: the windows every 3 hours and when the day changes (reads outside the lock, the raw tab inside it); budgets
 * every update (the ads' own statuses every half hour). force = the menu button: the windows too when their read is older
 * than MC.FRESH_MS (they're whole past days, so a read of a few minutes ago is still right), the ads' statuses, and the
 * other reads the same as an update (the period in B2, the others when 3 hours old; the catalog kinds once a day and the
 * new ones), so the button doesn't read it all again.
 */
function refreshMetaCamps_(force) {
  const props = PropertiesService.getDocumentProperties();
  if (accounts_('TIKTOK').length && tiktokToken_() && (force || !DEADLINE_ || DEADLINE_ - Date.now() > 60000)) {
    try { propSetBig_(MCP.TT_STATE, JSON.stringify(fetchTikTokStates_())); } catch (e) { console.error('tiktok states: ' + errText_(e)); }
  }
  if (!accounts_('META').length) return false;
  const at = Number(props.getProperty(MC.AT_KEY) || 0), today = todayKey_();
  const adsDue = force || Date.now() - Number(props.getProperty(MCP.ADS_AT) || 0) >= MCP.ADS_MS;
  const room = ms => force || !DEADLINE_ || DEADLINE_ - Date.now() > ms, day = today + '|' + mcDays_(); // a new day or new decision days: new windows
  // What's due: the windows, the periods of B2 (Hook rate, frequency and content views; the chosen one every update: its
  // numbers move all day), every campaign's spend since it started (once a day: the stopped ones that were good their whole
  // life) and the campaigns' and ad sets' budgets and statuses (every update; the ads' statuses, the long list with every
  // paused ad, every MCP.ADS_MS). All asked from Meta at once (in parallel).
  const W = (props.getProperty(MC.DAY_KEY) !== day || Date.now() - at >= (force ? MC.FRESH_MS : MC.EVERY_MS)) && room(90000) ? mcCampReqs_() : null;
  const D = room(60000) ? mcPeriodsDue_() : { due: [] }, P = D.due.length ? mcPeriodReqs_(D.due) : null;
  const L = props.getProperty(MCP.LIFE_DAY) !== today && room(60000) ? mcLifeReqs_() : null, B = mcBudgetReqs_(!adsDue);
  const groups = [W, P, L, B], lists = time_('Meta Campaigns — Meta', () => mcInsights_([].concat.apply([], groups.map(g => (g ? g.reqs : [])))));
  let at0 = 0;
  const take = g => { if (!g) return null; const x = lists.slice(at0, at0 + g.reqs.length); at0 += g.reqs.length; return x; };
  const wl = take(W), pl = take(P), ll = take(L), bl = take(B);
  if (W) {
    const got = mcCampRows_(W, wl), n = accounts_('META').length;
    if (got.failed.length < n) {
      withLock_(() => {
        const sh = ensureTab_(MC.RAW, MC_RAW_HEADERS), lost = new Set(accounts_('META').filter(a => got.failed.indexOf(a.name || a.id) >= 0).map(a => String(a.id)));
        const keep = lost.size ? rawRows_(MC.RAW, MC_RAW_HEADERS.length).filter(r => lost.has(String(r[2]))) : [];
        writeRows_(sh, got.rows.concat(keep), MC_RAW_HEADERS.length, [1, 2, 3, 4, 6, 8, 15, 16]);
        if (!props.getProperty('MCAMP_RAW_HIDDEN')) { try { sh.hideSheet(); } catch (e) { /* مش مهم */ } props.setProperty('MCAMP_RAW_HIDDEN', '1'); }
      });
      props.setProperty(MC.AT_KEY, String(Date.now()));
      props.setProperty(MC.DAY_KEY, day);
    }
    setStatus_('MCAMP', (got.failed.length ? '⚠️ ماقدرتش أقرا: ' + got.failed.join('، ') : '✓') + ' — ' + got.rows.length + ' صف من Meta');
  }
  if (P) { try { mcSavePeriods_(D, mcPeriodsOf_(P, pl)); } catch (e) { console.error('meta camps period: ' + errText_(e)); } }
  if (L) {
    try {
      const x = mcLifeOf_(L, ll);
      if (x.ok) { propSetBig_(MCP.LIFE, JSON.stringify(x.by)); props.setProperty(MCP.LIFE_DAY, today); }
    } catch (e) { console.error('meta camps life: ' + errText_(e)); }
  }
  const raw = rawRows_(MC.RAW, MC_RAW_HEADERS.length), ids = new Set();
  raw.forEach(r => { if (r[3]) ids.add(String(r[3])); if (r[5]) ids.add(String(r[5])); if (r[7]) ids.add(String(r[7])); });
  // Which ads Meta splits by product are real catalog ads, and the category of the others: every campaign with such ads once
  // a day, and a campaign with one not read yet right away.
  if (force || !DEADLINE_ || DEADLINE_ - Date.now() > 60000) {
    try {
      const cat = catalogAdIds_(), have = mcCatalogKinds_(), all = props.getProperty(MCP.KIND_DAY) !== todayKey_(), camps = new Set(), want = new Set();
      raw.forEach(r => {
        if (String(r[1]) !== 'ad' || !r[7] || !cat.has('META|' + String(r[7])) || (!all && have[String(r[7])])) return;
        camps.add(String(r[3])); want.add(String(r[7]));
      });
      const x = camps.size ? fetchMcCatalogKinds_(Array.from(camps)) : null;
      if (x && x.ok) {
        want.forEach(id => { if (!x.by[id]) x.by[id] = { none: 1 }; }); // Meta didn't say: stays CATALOG, not asked again today
        const kinds = Object.assign(have, x.by);
        Object.keys(kinds).forEach(id => { if (!ids.has(id)) delete kinds[id]; }); // the ads in Meta Campaigns Raw only (it grew forever)
        propSetBig_(MCP.KIND, JSON.stringify(kinds));
        if (all) props.setProperty(MCP.KIND_DAY, todayKey_());
      }
    } catch (e) { console.error('meta camps catalog kinds: ' + errText_(e)); }
  }
  // The stopped ones that were good their whole life get their status too (their ON / OFF box).
  try { Object.keys(JSON.parse(propGetBig_(MCP.LIFE) || '{}')).forEach(id => ids.add(String(id))); } catch (e) { /* مفيش */ }
  // Today's new campaigns, ad sets and ads (the raw tab has them from tomorrow) and every ad running now: their box and budget too.
  try {
    if (ss_().getSheetByName(APP.T.ADS)) recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, shiftKey_(todayKey_(), -1)).forEach(a => {
      if (a[1] === 'META') [a[4], a[6], a[8]].forEach(x => { if (x) ids.add(String(x)); });
    });
  } catch (e) { console.error('meta camps new ids: ' + errText_(e)); }
  propGetBig_(MC.ACTIVE_ADS).split(',').filter(Boolean).forEach(x => ids.add(String(x)));
  if (ids.size && bl.some(Boolean)) { // Meta answered (a failed read keeps the last budgets, not none)
    try {
      const b = mcBudgetsOf_(B, bl, Array.from(ids)), status = B.ads ? b.status : Object.assign(mcStatuses_(), b.status); // the ads' as last read
      propSetBig_(MC.BUDGETS, JSON.stringify(b.budgets));
      if (Object.keys(status).length) propSetBig_(MCP.STATUS, JSON.stringify(status));
      if (B.ads) props.setProperty(MCP.ADS_AT, String(Date.now()));
    } catch (e) { console.error('budgets: ' + errText_(e)); }
  }
  return true;
}
/*
 * 📊 The menu button: today's new orders and spend first (the numbers of every period come from the sheet's tabs), then
 * what Meta says (refreshMetaCamps_), then the tab. A run of its own (LIVE_AT), so the 15-minute update and the Actions
 * update don't start in the middle of it; and its locks wait for an update already writing the tabs (LOCK_UNTIL_) instead of
 * failing after a minute. Still busy then: what was read is saved, and Actions' 5-minute update draws the tab.
 */
function refreshMetaCampsNow() {
  try {
    const x = mcRefreshRun_();
    if (x.skipped) {
      alert_('الأرقام اتقرت من Meta واتحفظت، بس في تحديث تلقائي لسه بيكتب التابات، فتاب ' + MC.TAB + ' هيترسم لوحده خلال 5 دقايق.\n' + x.took);
      return;
    }
    alert_('اتحدث تاب ' + MC.TAB + ' ✅ في ' + x.secs + ' ثانية\n' + x.took + '\n' + getStatus_('MCAMP'));
    ss_().setActiveSheet(tab_(MC.TAB));
  } catch (e) { alert_('تاب ' + MC.TAB + ' ماتحدثش:\n' + errText_(e)); }
}
/* The 📊 button's run, without its messages: {skipped (another update was writing the tabs), secs, took}. */
function mcRefreshRun_() {
  const run = startRun_(true);
  const soft = (label, fn) => step_(run, label, () => {
    try { fn(); } catch (e) {
      const t = errText_(e);
      run.took.push(/في تحديث تاني شغال/.test(t) ? label + ': التحديث التلقائي اللي شغال دلوقتي هو اللي بيجيبه' : '✗ ' + label + ': ' + t);
    }
  });
  try {
    // Today's orders and spend wait 40 seconds at most: an update that's writing now brings them itself.
    LOCK_UNTIL_ = Date.now() + 40000;
    soft('أوردرات', () => syncOrders_());
    soft('صرف النهارده', () => syncAds_(todayKey_(), todayKey_(), true));
    LOCK_UNTIL_ = run.start + 4 * 60000;
    soft('الإعلانات الشغالة', () => { try { refreshActive_(); } catch (e) { setStatus_('ACTIVE', '✗ ' + errText_(e)); throw e; } });
    step_(run, 'Meta', () => refreshMetaCamps_(true));
    const w = step_(run, 'التاب', () => tryLock_(() => writeMetaCamps_(), lockWait_()));
    if (w.skipped) PropertiesService.getDocumentProperties().deleteProperty(ANA.AT_KEY); // Actions' update (every 5 minutes) draws it
    else PropertiesService.getDocumentProperties().setProperty(MC.DRAWN_KEY, String(run.start));
    return { skipped: !!w.skipped, secs: Math.round((Date.now() - run.start) / 1000), took: run.took.join('، ') };
  } finally { LOCK_UNTIL_ = 0; endRun_(run); }
}

function mcZero_() { return { spend: 0, imp: 0, reach: 0, clicks: 0, v3: 0, orders: 0, revenue: 0 }; }
function mcAdd_(a, b) { Object.keys(b).forEach(k => { a[k] = (a[k] || 0) + b[k]; }); return a; }
/* Raw sums → the rates (null when there's nothing to divide by). */
function mcStats_(t) {
  const r = (a, b, x) => (b > 0 ? a / b * (x || 1) : null);
  return { spend: t.spend, orders: t.orders, revenue: t.revenue, roas: r(t.revenue, t.spend), cpm: r(t.spend, t.imp, 1000),
    ctr: r(t.clicks, t.imp), hook: r(t.v3, t.imp), freq: t.reach > 0 ? t.imp / t.reach : null, cvr: r(t.orders, t.clicks), aov: r(t.revenue, t.orders) };
}

/*
 * The campaigns with their ad sets and ads: [{id, level, name, acc, w: {3, 7, 14: sums}, kids, active, product}], and the
 * windows the raw rows were read for.
 */
function mcTree_() {
  const raw = rawRows_(MC.RAW, MC_RAW_HEADERS.length), camps = new Map(), sets = new Map(), ads = new Map(), wins = {};
  const node = (map, id, level, extra) => {
    if (!map.has(id)) map.set(id, Object.assign({ id: id, level: level, name: '', w: { 3: mcZero_(), 7: mcZero_(), 14: mcZero_() }, kids: [] }, extra));
    return map.get(id);
  };
  raw.forEach(r => {
    const win = String(r[0]), lv = String(r[1]), cid = String(r[3]), sid = String(r[5]), aid = String(r[7]);
    if (!cid || !(win in { 3: 1, 7: 1, 14: 1 })) return;
    if (!wins[win]) wins[win] = { from: asKey_(r[14]) || String(r[14]), to: asKey_(r[15]) || String(r[15]) };
    const c = node(camps, cid, 'campaign', { acc: String(r[2]) });
    if (r[4]) c.name = String(r[4]);
    let n = c;
    if (lv !== 'campaign') {
      if (!sid) return;
      const s = node(sets, sid, 'adset', { camp: cid });
      if (!s.linked) { c.kids.push(s); s.linked = true; }
      if (r[6]) s.name = String(r[6]);
      n = s;
      if (lv === 'ad') {
        if (!aid) return;
        const a = node(ads, aid, 'ad', { camp: cid, set: sid });
        if (!a.linked) { s.kids.push(a); a.linked = true; }
        if (r[8]) a.name = String(r[8]);
        n = a;
      }
    }
    if (lv !== n.level) return;
    const t = n.w[win];
    t.spend += num_(r[9]); t.imp += num_(r[10]); t.reach += num_(r[11]); t.clicks += num_(r[12]); t.v3 += num_(r[13]);
  });
  // Shopify orders of each window: the order's ad, else its ad set (utm_term), else its campaign.
  const keys = Object.keys(wins), since = keys.reduce((m, k) => (wins[k].from < m ? wins[k].from : m), '9999');
  if (keys.length && ss_().getSheetByName(APP.T.ORDERS)) recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, since).forEach(o => {
    if (o[3] !== 'META') return;
    const d = asKey_(o[2]), in_ = keys.filter(k => d >= wins[k].from && d <= wins[k].to);
    if (!in_.length) return;
    const a = ads.get(String(o[14] || '')), s = a ? sets.get(a.set) : sets.get(String(o[17] || ''));
    const c = a ? camps.get(a.camp) : s ? camps.get(s.camp) : camps.get(String(o[16] || ''));
    [a, s, c].forEach(n => {
      if (n) in_.forEach(k => { const t = n.w[k]; t.orders++; t.revenue += num_(o[7]); });
    });
  });
  // Running now, and the product: each ad's from the Ad Map, an ad set's / campaign's = most spend.
  const on = new Set(propGetBig_(MC.ACTIVE_ADS).split(',').filter(Boolean)), idx = adMapIndex_(), catAds = catalogAdIds_();
  const links = mcAdLinks_(), kinds = mcCatalogKinds_();
  const weight = n => n.w[3].spend + n.w[14].spend;
  const top = list => {
    const by = {};
    list.forEach(n => { if (n.product) by[n.product] = (by[n.product] || 0) + weight(n) + 1e-9; });
    return Object.keys(by).sort((x, y) => by[y] - by[x])[0] || '';
  };
  // The page an ad set / campaign shows: its kids' (the one with the most spend), only when its product is theirs too.
  const topPage = list => {
    const p = top(list), by = {};
    list.forEach(n => { if (n.page && n.product === p) by[n.page] = (by[n.page] || 0) + weight(n) + 1e-9; });
    return Object.keys(by).sort((x, y) => by[y] - by[x])[0] || '';
  };
  camps.forEach(c => {
    c.kids.forEach(s => {
      s.kids.forEach(a => {
        a.active = on.has(a.id);
        const m = idx.get(adKey_('META', a.id, '', '', ''));
        a.product = catAds.has('META|' + a.id) ? APP.CATALOG : m ? m.product : '';
        if (a.product === APP.CATALOG || a.product === APP.MULTI) a.page = mcPageLabel_(links.get(a.id) || [], kinds[a.id], a.product === APP.CATALOG);
        // Messages: the money stays on مسجات, and the column says what the chats are about ("مسجات: Brushes").
        if (a.product === CNAME.MSG) { const t = msgTopic_(c.name, s.name, a.name); if (t) a.page = CNAME.MSG + ': ' + t; }
      });
      s.active = s.kids.some(a => a.active);
      s.product = top(s.kids);
      s.page = topPage(s.kids);
    });
    c.active = c.kids.some(s => s.active);
    c.product = top(c.kids);
    c.page = topPage(c.kids);
  });
  return { camps: Array.from(camps.values()), wins: wins };
}

/* Every Meta ad's links from the Ad Map: ad id → [links]. */
function mcAdLinks_() {
  const out = new Map();
  if (!ss_().getSheetByName(APP.T.ADMAP)) return out;
  rawRows_(APP.T.ADMAP, ADMAP_HEADERS.length).forEach(r => {
    if (r[AM.PLAT] !== 'META' || !r[AM.ID]) return;
    out.set(String(r[AM.ID]), String(r[AM.LINKS] || '').split(',').map(x => x.trim()).filter(x => x && x !== '-'));
  });
  return out;
}
function mcCatalogKinds_() {
  try { return JSON.parse(propGetBig_(MCP.KIND) || '{}'); } catch (e) { return {}; }
}

/*
 * Not every ad Meta splits by product is a catalog ad: a video or photo with the catalog's products under it (product
 * extensions) goes to its own page, often a category ("Brushes | Testing" → collections/brushes). What the المنتج column
 * says for such an ad (or one to a page with many products), from its link and kind (fetchMcCatalogKinds_):
 * a real catalog ad (Dynamic: its creative has a product set) → '' (it stays CATALOG); a collection → "كاتيجوري: <its name>"
 * (the name you gave it in Campaign Map, else Shopify's); else the product set under it → "كاتيجوري: <the set>"; else its
 * page (the home page, a page like the flash sale). '' = nothing better than what it is. catalog = Meta splits it by product.
 */
function mcPageLabel_(links, kind, catalog) {
  if ((kind && kind.dpa) || (catalog && (!kind || kind.none))) return ''; // a catalog ad not read (yet) stays CATALOG
  const keys = Array.from(new Set(links.map(pageKeyOf_).filter(Boolean))), named = pageNames_(), coll = shopCollections_();
  const nice = h => String(h).replace(/[-_]+/g, ' ').replace(/\b\w/g, x => x.toUpperCase());
  const ck = keys.find(k => /^collections\/[^\/]+$/.test(k));
  if (ck) { const h = ck.split('/')[1]; return 'كاتيجوري: ' + (named[ck] || coll[h] || nice(h)); }
  if (kind && kind.set) return 'كاتيجوري: ' + kind.set;
  const k = keys.find(x => !/^products?\//.test(x));
  if (!k) return '';
  if (named[k]) return named[k];
  if (k === CMAP.HOME) return CMAP.HOME + (catalog ? ' + منتجات من الكتالوج' : '');
  return 'صفحة: ' + nice(k.split('/').pop());
}

/*
 * EXT.live, once a day: for the campaigns with ads Meta splits by product, which of their ads are real catalog ads (the
 * creative has a product set: Dynamic) and, for the others, the name of the product set shown under them:
 * {ad id: {dpa: 1 | 0, set: name or ''}}. A product set the token can't read stays ''.
 */
function fetchMcCatalogKinds_(campIds) {
  const out = {}, sets = new Set();
  const lists = mcInsights_(campIds.map(id => ({ path: id + '/ads',
    params: { fields: 'id,creative{product_set_id,creative_sourcing_spec{associated_product_set_id}}', limit: 200 } })));
  lists.forEach(list => (list || []).forEach(x => {
    if (!x || !x.id) return;
    const c = x.creative || {}, dpa = !!c.product_set_id, set = dpa ? '' : String((c.creative_sourcing_spec || {}).associated_product_set_id || '');
    out[String(x.id)] = { dpa: dpa ? 1 : 0, set: set };
    if (set) sets.add(set);
  }));
  const ids = Array.from(sets), names = {};
  if (ids.length) metaMany_(ids.map(id => ({ path: id, params: { fields: 'name' } }))).forEach((r, i) => {
    if (r.payload && r.payload.name) names[ids[i]] = String(r.payload.name);
  });
  Object.keys(out).forEach(id => { out[id].set = names[out[id].set] || ''; });
  return { ok: lists.some(Boolean), by: out };
}

/*
 * Break-even of a campaign (its ad sets and ads show the same): {v: ROAS, aov, cpa (the most a Shopify order may cost on the
 * ad spend), contrib (the same before be.min_roas), real, loss, src, parts, pre}, after the fixed costs (its delivered
 * orders' share of them, econFixPct_); pre = the same before them (what stops a row: under it, it doesn't cover its own ads).
 * ref = the account's 14-day stats (the last fallback). FIXED: worked out once a day (econRef_), never from the period in B2. The owner's way (43_unit_econ.gs, his tab
 * «تجربة» in the limits sheet): from the last closed month's mature orders,
 *  1) the campaign's own when ECON.REF_MIN or more (the delivery rate from its last 14 mature days when 20 or more there),
 *  2) else its ad account's, 3) else the whole store's;
 *  4) no orders with a status to go by: its product alone (تاب تكلفة المنتجات, or the Products tab's own numbers), then
 *     the store's costs in Settings, and be.roas only when there are no costs at all;
 *  5) the account's 14-day ROAS: not a break-even (real false), only so the decision has something to go by.
 * Never a ROAS under be.min_roas: econTarget_ raises it to that.
 */
function mcTarget_(n, prods, ref) {
  const t = econCampTarget_(n.tiktok ? 'TIKTOK' : 'META', String(n.id || ''), String(n.acc || ''));
  if (t) return t;
  const all = mcAdd_(mcAdd_(mcZero_(), n.w[3]), n.w[14]), p = prods.find(x => x.name === n.product), tax = 1 + taxRate_(), F = beFloor_();
  const e = breakEvenRaw_(p);
  if (e && e.econ) return Object.assign(econTarget_(e.contrib, e.value, 'تعادل ' + n.product + (e.est ? ' (تكلفته تقدير)' : '') + ' (القطعة لوحدها)', e.pre), { parts: e.parts });
  const aov = p && p.price ? p.price : all.orders > 0 ? all.revenue / all.orders : ref.aov;
  if (e && e.contrib > 0 && aov) return econTarget_(e.contrib, aov, 'تعادل ' + n.product);
  const b = beRoasRaw_(aov || 0);
  if (b.v && aov > 0) return econTarget_(aov * tax / b.v, aov, 'تعادل المتجر');
  if (b.v) return { v: Math.max(b.v, F), aov: aov, cpa: 0, contrib: 0, real: true, src: 'تعادل المتجر' };
  return ref.roas ? { v: Math.max(ref.roas, F), aov: aov || ref.aov, real: false, src: 'متوسط الحساب 14 يوم (مفيش تكاليف)' } : { v: null, aov: aov, src: '' };
}

/*
 * What pulled ROAS down from base to cur: the factor that fell the most (ROAS = 1000 ÷ CPM × CTR × conversion × order
 * value). {key, label, pct, text} or null when nothing fell by 10% or more.
 */
function mcWhy_(cur, base) {
  if (!cur || !base) return null;
  const ok = (a, b) => typeof a === 'number' && typeof b === 'number' && b > 0;
  const f = [];
  if (ok(cur.cpm, base.cpm) && cur.cpm > 0) f.push(['cpm', base.cpm / cur.cpm]);
  if (ok(cur.ctr, base.ctr)) f.push(['ctr', cur.ctr / base.ctr]);
  if (ok(cur.cvr, base.cvr)) f.push(['cvr', cur.cvr / base.cvr]);
  if (ok(cur.aov, base.aov)) f.push(['aov', cur.aov / base.aov]);
  if (!f.length) return null;
  f.sort((a, b) => a[1] - b[1]);
  const k = f[0][0], ratio = f[0][1];
  if (ratio > 0.9) return null;
  const down = Math.round((1 - ratio) * 100), up = Math.round((cur.cpm / base.cpm - 1) * 100);
  const warn = cfgNum_('rules.frequency_warn') || 2.5;
  if (k === 'cpm') return { key: k, label: 'CPM ↑' + up + '%', text: 'الـ CPM غلي ' + up + '%: منافسة أو الجمهور ضيق ← وسّع الجمهور أو استنى يومين، الكرياتيف مش هو المشكلة' };
  if (k === 'ctr') {
    const hook = ok(cur.hook, base.hook) && cur.hook / base.hook <= 1 - MC.DROP ? '، والـ Hook نزل ' + Math.round((1 - cur.hook / base.hook) * 100) + '%' : '';
    const freq = cur.freq && cur.freq >= warn ? '، والفريكونسي ' + round2_(cur.freq) : '';
    return { key: k, label: 'CTR ↓' + down + '%', text: 'الكرياتيف تعب: الـ CTR نزل ' + down + '%' + hook + freq + ' ← جرّب كرياتيف جديد وابني على أحسن إعلان فيها' };
  }
  if (k === 'cvr' && !(cur.cvr > 0)) return { key: k, label: 'صفر أوردرات', text: 'بتجيب كليكات بس ولا أوردر ← شوف الصفحة والسعر والعرض، تغيير الكرياتيف مش هيفرق' };
  if (k === 'cvr') return { key: k, label: 'التحويل ↓' + down + '%', text: 'الكليكات تمام بس اللي بيشتري منهم نزل ' + down + '% ← شوف الصفحة والسعر والعرض، تغيير الكرياتيف مش هيفرق' };
  return { key: k, label: 'متوسط الأوردر ↓' + down + '%', text: 'متوسط الأوردر نزل ' + down + '% ← بص على العرض أو البندل' };
}

/*
 * The break-even before the fixed costs (mcTarget_'s pre): what says stop or bring back (under it a row doesn't cover its own
 * ads); and how the reasons name it ("التعادل قبل المصاريف الثابتة 4.2" when the fixed costs make the two differ).
 */
function mcPre_(t) { return t && t.pre ? t.pre : t || {}; }
function mcPreText_(t) {
  const p = mcPre_(t);
  return 'التعادل ' + (t && t.pre && t.pre.v !== t.v ? 'قبل المصاريف الثابتة ' : '') + (typeof p.v === 'number' ? round2_(p.v) : '∞');
}

/*
 * The decision of one row: {code, word, metric, reason}. Two break-evens: before the fixed costs (Tp: under it 🔴 / 🟠, and
 * what "was good" means for 🔁) and after them (T, the one the row shows: 🟢 only 20% above it). Between them 🟡: the row
 * covers its ads and not its share of the fixed costs.
 */
function mcJudge_(n, tgt, accBase, stock) {
  const tax = 1 + taxRate_(), s3 = mcStats_(n.w[3]), s7 = mcStats_(n.w[7]), s14 = mcStats_(n.w[14]), T = tgt.v, P = mcPre_(tgt), Tp = P.v;
  const G = T || Infinity, two = !!(tgt.pre && tgt.pre.v !== T), be = mcPreText_(tgt);
  const out = (code, metric, reason) => ({ code: code, word: MC.WORDS[n.level][code], metric: metric || '', reason: reason || '' });
  const fx = v => (typeof v === 'number' ? round2_(v) : '—');
  const stop = MC.WORDS[n.level]['🔴'], back = MC.WORDS[n.level]['🔁'];
  const real = n.product && [APP.CATALOG, APP.MULTI, APP.UNMAPPED, APP.UNKNOWN_PRODUCT].indexOf(n.product) < 0;
  const empty = real && stock && n.product in stock && stock[n.product] <= 0;
  if (!Tp && (P.loss || tgt.loss)) return out(n.active ? '🔴' : '⏸', 'خسران من غير إعلان', 'الأوردر بيخسر حتى من غير إعلانات (بعد البضاعة والشحن والمرتجع)' +
    (n.active ? ' ← ' + stop + ' أو ارفع السعر أو اعمل باندل' : ''));
  if (!Tp) return out(n.active ? '⏳' : '⏸', '', 'مفيش رؤاس تعادل: الصق تاب ' + ECON.TAB + ' أو اكتب be.roas في Settings');
  const cpa = (tgt.aov || 0) * tax / Tp, killX = cfgNum_('rules.kill_spend_x_be') || 2;
  const enough = s => s.orders >= MC.MIN_ORDERS || (cpa > 0 && s.spend * tax >= killX * cpa);
  const good = s => enough(s) && s.roas >= Tp;
  if (!n.active) {
    if (empty) return out('⏸', 'الستوك 0', 'المنتج خلصان من الستوك');
    // Was it really good? The whole 21 days together (not its best window): enough orders (rules.winner_min_orders) and
    // above break-even, and the last days it spent weren't under break-even (stopped because it dropped = not a mistake).
    const all = mcStats_(mcAdd_(mcAdd_(mcZero_(), n.w[3]), n.w[14])), minO = mcGoodMin_();
    const last = s3.spend > 0 ? s3 : s7.spend > 0 ? s7 : s14, lastBad = last.spend > 0 && last.roas < Tp && (enough(last) || (cpa > 0 && last.spend * tax >= cpa));
    const nums = 'آخر ' + dayWord_(mcSpan_()) + ': صرف ' + Math.round(all.spend) + ' و ' + all.orders + ' أوردر ورؤاس ' + fx(all.roas) + '، و' + be;
    if (all.orders >= minO && all.roas >= Tp && !lastBad) {
      const cur = s3.spend > 0 ? s3 : s7, why = mcWhy_(cur, cur === s7 ? s14 : good(s7) ? s7 : s14);
      return out('🔁', why ? why.label : '', 'كانت كويسة (' + nums + ')' +
        (why && why.key === 'ctr' ? (n.level === 'ad' ? ' ← اعمل كرياتيف شبهه بهوك جديد، هو نفسه كان تعب' : ' ← ' + back + ' بكرياتيف جديد، الكرياتيف القديم كان تعب')
          : ' ← ' + back + (n.level === 'ad' ? '' : ' بميزانية صغيرة') + ' وراقب يومين'));
    }
    if (all.spend <= 0) return out('⏸', '', '');
    if (all.roas >= Tp && lastBad) return out('⏸', '', 'كانت كويسة وبعدين وقعت تحت التعادل قبل ما تقف (آخر أيام صرفتها: رؤاس ' + fx(last.roas) + ' و' + be + ')');
    if (all.roas >= Tp) return out('⏸', '', 'رؤاسها فوق التعادل بس أوردراتها قليلة يتحكم عليها (' + nums + '، ومحتاج ' + minO + ' أوردرات)');
    return out('⏸', '', 'كانت تحت التعادل (' + nums + ')');
  }
  if (empty) return out('🔴', 'الستوك 0', 'المنتج خلصان من الستوك ← ' + stop + ' أو حوّل الصرف لمنتج تاني');
  // Was good and is under break-even now: said early (after one break-even cost), it's a warning, not a stop.
  const dropped = s3.roas < Tp && (good(s7) || good(s14)) && (enough(s3) || (cpa > 0 && s3.spend * tax >= cpa));
  if (!enough(s3) && !dropped) return out('⏳', '', 'لسه صرفها قليل (' + Math.round(s3.spend) + ' جنيه و ' + s3.orders + ' أوردر في ' + dayWord_(mcDays_()) + ') ← استنى');
  if (s3.roas >= G * MC.SCALE && !(enough(s7) && s3.roas < s7.roas * (1 - MC.DROP)))
    return out('🟢', '', 'رؤاس ' + fx(s3.roas) + ' فوق التعادل ' + (two ? 'بعد المصاريف الثابتة ' : '') + fx(T) + ' بـ ' + Math.round((s3.roas / T - 1) * 100) + '%' +
      (n.level === 'ad' ? ' ← اعمل كرياتيفات شبهه' : n.level === 'campaign' || n.budget ? ' ← زوّد 20% وراقب يومين' : ''));
  if (s3.roas < Tp) {
    if (dropped) {
      const base = good(s7) ? s7 : s14, why = mcWhy_(s3, base);
      return out('🟠', why ? why.label : '', 'كانت ' + fx(base.roas) + ' ونزلت ' + fx(s3.roas) + ' (' + be + '). ' +
        (why ? why.text : 'مفيش مترك واحد نزل لوحده، نزول خفيف في كذا حاجة'));
    }
    const why = mcWhy_(s3, accBase);
    return out('🔴', !why ? '' : /[↑↓]/.test(why.label) ? why.label.replace(/[↑↓]/, m => (m === '↑' ? 'أعلى ' : 'أقل ')) + ' من الحساب' : why.label,
      'تحت التعادل في الـ ' + dayWord_(mcDays_()) + ' وقبلها (رؤاس ' + fx(s3.roas) + ' و' + be + ')' +
      (why ? '. أكتر حاجة مقارنة بالحساب: ' + why.text.split(' ←')[0] : '') + ' ← ' + stop);
  }
  const why = mcWhy_(s3, enough(s7) ? s7 : s14);
  if (s3.roas < G) return out('🟡', why ? why.label : '', 'مغطية إعلانها ومش مغطية نصيبها من المصاريف الثابتة (رؤاس ' + fx(s3.roas) + '، والتعادل قبل الثابتة ' +
    fx(Tp) + ' وبعدها ' + (T ? fx(T) : '∞') + ')' + (why ? '. ' + why.text : ''));
  return out('🟡', why ? why.label : '', 'حوالين التعادل (رؤاس ' + fx(s3.roas) + ' والتعادل ' + (two ? 'بعد المصاريف الثابتة ' : '') + fx(T) + ')' + (why ? '. ' + why.text : ''));
}

/* The fewest Shopify orders for a stopped campaign to count as "was good" (rules.winner_min_orders, 5). */
function mcGoodMin_() { return Math.max(MC.MIN_ORDERS, cfgNum_('rules.winner_min_orders') || 5); }

/*
 * The break-even a row shows for a period (s = its sums there, dupData_): {tg, be, N}. Always the row's fixed one
 * (mcTarget_: its campaign's orders of the last closed month, else its account's, else the store's), the same whatever the
 * period: only the numbers next to it change. be = false on a messages row, or when the only target is the account's
 * average (no costs). N = the period's orders with their economics (for كسبان / خسران).
 */
function mcShownTarget_(n, s) {
  const t = n.target || {}, be = !(n.verdict && n.verdict.code === '💬') && !!t.real;
  return { tg: t, be: be, N: (s && s.econN) || 0 };
}

/*
 * The stopped good ones (🔁) are shown with the numbers of mcGoodPeriod_() (الشهر ده), or their whole life when they didn't
 * spend this month (life: mcLifeLook_). Shown only when those numbers say they make money before the fixed costs
 * (1.121.0, the owner's rule): the row's own كسبان / خسران (econProfit_, the same number the row shows) above 0, however
 * little was spent. One that loses there isn't good (⏸, with the numbers), so a stopped campaign that loses money is never
 * offered back. A row with no كسبان / خسران (a break-even with no order value): its ROAS against the break-even before the
 * fixed costs. One with no numbers at all (TikTok that didn't spend this month) stays as the 21 days said.
 */
function mcRecheckGood_(list, plat, look, life) {
  list.forEach(c => {
    if (c.active || !c.verdict || c.verdict.code !== '🔁') return;
    const key = plat + '|campaign|' + c.id, m = look.get(key), month = !!(m && m.spend > 0), s = month ? m : life && life.get(key);
    if (!s || !(s.spend > 0)) return;
    const shown = mcShownTarget_(c, s), tg = shown.tg, P = mcPre_(tg), T = P.v || (P.loss ? Infinity : null);
    const pf = shown.be ? econProfit_(s, plat, tg, shown.N) : null, profit = pf && typeof pf.pre === 'number' && isFinite(pf.pre) ? pf.pre : null;
    const where = month ? mcGoodPeriod_() : 'طول عمرها', nums = 'صرف ' + Math.round(s.spend) + ' و ' + s.utm + ' أوردر ورؤاس ' + round2_(s.rev / s.spend);
    if (profit !== null) {
      if (profit > 0) return;
      c.verdict = { code: '⏸', word: MC.WORDS.campaign['⏸'], metric: '',
        reason: where + ' خسرانة قبل المصاريف الثابتة ' + econF_(profit) + ' (' + nums + ')' };
      return;
    }
    if (!T || s.rev / s.spend >= T) return;
    c.verdict = { code: '⏸', word: MC.WORDS.campaign['⏸'], metric: '',
      reason: where + ' تحت التعادل (' + nums + '، و' + (isFinite(T) ? mcPreText_(tg) : 'التعادل ∞: أوردراتها بتخسر حتى من غير إعلان') + ')' };
  });
  return list.filter(c => c.active || c.verdict.code === '🔁');
}

/* Children sorted by spend: the decision's days, then the 14 days. */
function mcBySpend_(a, b) { return (b.w[3].spend - a.w[3].spend) || (b.w[14].spend - a.w[14].spend); }

/* ---------- The tab: a period chosen in B2 (today by default), Meta then TikTok ---------- */

/*
 * PTAB: hidden, what Meta says for every period of B2 (Hook rate, frequency, content views), the chosen one every update
 * and the others every PERIOD_MS (1.121.0: 3 hours, was an hour; Google's daily limit of calls ran out), and those only
 * while the day's calls leave room for extras (netAllowed_(3)). CTAB: hidden, every period's numbers of the tab ready to write, so a new choice in B2
 * shows at once (mcApplyPeriod_). DATA: the property of 1.87 and before (one period), emptied on the first read.
 */
const MCP = {
  PERIODS: ['النهارده', 'إمبارح', 'آخر 3 أيام', 'آخر 7 أيام', 'آخر 14 يوم', 'الشهر ده'],
  DATA: 'MCAMP_PERIOD_DATA', LIFE: 'MCAMP_LIFE', LIFE_DAY: 'MCAMP_LIFE_DAY', LIFE_SHOP: 'MCAMP_LIFE_SHOP', KIND: 'MCAMP_CAT_KIND', KIND_DAY: 'MCAMP_CAT_KIND_DAY',
  // The stopped campaigns that were good show the numbers of this period (الشهر ده, from 1.119.0; آخر 14 يوم before) whatever
  // B2 says; one that didn't spend this month shows its whole life (mcLifeLook_).
  GOOD_PERIOD: 'الشهر ده', ROWS: 'MCAMP_ROWS', LINKS: 'MCAMP_LINKS',
  PTAB: 'Meta Campaigns Period', CTAB: 'Meta Campaigns Cache', CACHE: 'MCAMP_CACHE', PERIOD_MS: 3 * 3600000,
  // The ads' own statuses (their ON / OFF): every ADS_MS (1.121.0; were every update, every 10 minutes: the list has every
  // paused ad of the account). The campaigns' and ad sets' budgets and statuses, and TikTok's, still every update.
  ADS_MS: 30 * 60000, ADS_AT: 'MCAMP_ADS_AT',
  HEADERS: ['الحساب', 'المؤشر', 'الحالة', 'ON / OFF', 'الكامبين / الأد سيت / الإعلان', 'المنتج', 'الميزانية اليومية', 'الصرف', 'أوردرات المنصة', 'أوردرات شوبيفاي (UTM)',
    '+ تقديري (من جوه التطبيق)', 'الدوبليكيشن', 'Shopify ROAS', 'تعادل ROAS', 'CPP', 'تعادل CPP', 'كسبان / خسران (جنيه)', 'بعد المصاريف الثابتة (جنيه)', 'AOV', 'التحويل', 'Cost / content view', 'CPM', 'CTR', 'Hook rate', 'الفريكونسي',
    'المترك الواقع', 'السبب', 'القرار (تعمل إيه)', '➕ تاسك', 'ID'],
  BE_BG: '#ea9999', // تعادل ROAS و تعادل CPP: أحمر في كل صفوف الجدول
  TOGGLE_COL: 4, NAME_COL: 5, BUDGET_COL: 7, METRIC_COL: 26, TASK_COL: 29, ID_COL: 30,
  // The notes of a row: تعادل ROAS (14) to بعد المصاريف الثابتة (18), one range.
  NOTE_FROM: 14, NOTE_TO: 18,
  WIDTHS: [120, 30, 60, 60, 300, 140, 85, 80, 70, 80, 80, 85, 75, 70, 70, 70, 95, 95, 70, 65, 80, 65, 60, 65, 65, 110, 320, 260, 60],
  STATUS: 'MCAMP_STATUS', TOGGLES: 'MCAMP_TOGGLES', TT_STATE: 'MCAMP_TT_STATE',
  LEGEND: '🔴 وقّفها (تحت التعادل قبل المصاريف الثابتة)  🟠 وقعت (كانت كويسة ونزلت)  🟡 سيبها (حوالين التعادل، أو مغطية إعلانها بس)  🟢 زوّد (فوق التعادل بعد الثابتة بـ 20%)  🔵 رجّعها (واقفة وكانت كويسة)  ⚪ لسه بدري / واقفة / مسجات',
  /* المؤشر: a small circle of the decision's color, nothing else in the cell. */
  DOT: { '🔴': '🔴', '🟠': '🟠', '🔁': '🔵', '🟢': '🟢', '🟡': '🟡', '⏳': '⚪', '💬': '⚪', '⏸': '⚪' },
  PRI: { '🔴': 1, '🟠': 2, '🔁': 4, '🟢': 4, '🟡': 3 }
};
const MCP_PERIOD_HEADERS = ['Period', 'From', 'To', 'Read at', 'Read ms', 'Key', 'Impressions', 'Reach', 'Video 3s', 'Content views'];
const MCP_CACHE_HEADERS = ['Period', 'Row', 'Column', 'Cells'];

/* A hidden tab of this file: hidden once (whoever shows it again keeps it shown). */
function mcHide_(sh) {
  const props = PropertiesService.getDocumentProperties(), k = 'MCAMP_HIDDEN_' + sh.getName();
  if (props.getProperty(k)) return;
  try { sh.hideSheet(); } catch (e) { /* مش مهم */ }
  props.setProperty(k, '1');
}

/* The period chosen in B2 → {label, from, to}: every period but إمبارح ends today (so far). */
function mcPeriod_(choice) {
  const t = todayKey_(), P = MCP.PERIODS, i = Math.max(P.indexOf(choice), 0);
  const from = [t, shiftKey_(t, -1), shiftKey_(t, -2), shiftKey_(t, -6), shiftKey_(t, -13), t.slice(0, 8) + '01'][i];
  return { label: P[i], from: from, to: i === 1 ? from : t };
}
function mcChoice_() {
  const sh = ss_().getSheetByName(MC.TAB), v = sh ? String(sh.getRange('B2').getValue() || '').trim() : '';
  return MCP.PERIODS.indexOf(v) >= 0 ? v : MCP.PERIODS[0];
}

/*
 * Requests [{path, params}] → one list of rows per request, every page read; null for a request that failed. The first
 * pages all at once, then the next page of every request that has one at once, and so on (not one page after another).
 */
function mcInsights_(reqs) {
  if (!reqs.length) return [];
  const res = metaMany_(reqs), lists = res.map(r => (r.error ? null : (r.payload.data || []).slice()));
  let next = res.map(r => (!r.error && r.payload.paging && r.payload.paging.next) || null), guard = 0;
  while (next.some(Boolean) && guard++ < 20) {
    const idx = [];
    next.forEach((u, i) => { if (u) idx.push(i); });
    const pages = metaPages_(idx.map(i => next[i]));
    next = next.map(() => null);
    idx.forEach((i, k) => {
      const p = pages[k];
      if (!p) { lists[i] = null; return; }
      (p.data || []).forEach(x => lists[i].push(x));
      next[i] = (p.paging && p.paging.next) || null;
    });
  }
  return lists;
}
/*
 * What the sheet's own tabs don't have, for these periods, from Meta: impressions, reach (frequency), 3-second plays
 * (Hook rate) and content views (cost per content view), for every campaign, ad set and ad, all in one go:
 * {period label: {'c|id' / 'a|id': {imp, reach, v3, cv}}}, only the periods Meta answered for.
 */
function fetchMcPeriods_(pers) { const P = mcPeriodReqs_(pers); return mcPeriodsOf_(P, mcInsights_(P.reqs)); }
function mcPeriodReqs_(pers) {
  const reqs = [], what = [];
  pers.forEach(per => accounts_('META').forEach(a => MC.LEVELS.forEach(lv => {
    const ids = ['campaign_id'].concat(lv === 'campaign' ? [] : ['adset_id'], lv === 'ad' ? ['ad_id'] : []);
    reqs.push({ path: 'act_' + a.id + '/insights', params: { level: lv, time_range: JSON.stringify({ since: per.from, until: per.to }),
      fields: ids.join(',') + ',impressions,reach,actions', limit: 500 } });
    what.push({ per: per.label, lv: lv });
  })));
  return { reqs: reqs, what: what };
}
function mcPeriodsOf_(P, lists) {
  const out = {}, act = (list, types) => { const x = (list || []).find(a => types.indexOf(a.action_type) >= 0); return x ? num_(x.value) : 0; };
  lists.forEach((list, i) => {
    if (!list) return;
    const lv = P.what[i].lv, by = out[P.what[i].per] = out[P.what[i].per] || {};
    list.forEach(x => {
      const id = lv === 'campaign' ? x.campaign_id : lv === 'adset' ? x.adset_id : x.ad_id;
      if (id) by[lv.charAt(0) + '|' + id] = { imp: num_(x.impressions), reach: num_(x.reach), v3: act(x.actions, ['video_view']),
        cv: act(x.actions, ['offsite_conversion.fb_pixel_view_content', 'view_content', 'omni_view_content']) };
    });
  });
  return out;
}
/* The hidden period tab: {period label: {from, to, at, ms, by, rows}}. */
function mcPeriodData_() {
  const out = {};
  if (!ss_().getSheetByName(MCP.PTAB)) return out;
  rawRows_(MCP.PTAB, MCP_PERIOD_HEADERS.length).forEach(r => {
    const label = String(r[0]);
    if (MCP.PERIODS.indexOf(label) < 0) return;
    const p = out[label] = out[label] || { from: asKey_(r[1]) || String(r[1]), to: asKey_(r[2]) || String(r[2]), at: String(r[3]), ms: num_(r[4]), by: {}, rows: [] };
    p.rows.push(r);
    if (r[5]) p.by[String(r[5])] = { imp: num_(r[6]), reach: num_(r[7]), v3: num_(r[8]), cv: num_(r[9]) };
  });
  return out;
}
/*
 * EXT.live and the menu button: Meta's numbers of every period of B2, so any choice shows them at once: the chosen period
 * every time, the others when their read is older than an hour (or their days moved).
 */
function mcRefreshPeriods_() { const D = mcPeriodsDue_(); if (D.due.length) mcSavePeriods_(D, fetchMcPeriods_(D.due)); }
/* The periods to read now: the one in B2 always, the others when 3 hours old and the day's calls leave room for extras. */
function mcPeriodsDue_() {
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty(MCP.DATA + '_N')) { propSetBig_(MCP.DATA, ''); props.deleteProperty(MCP.DATA + '_N'); }
  const have = mcPeriodData_(), choice = mcChoice_(), now = Date.now();
  const due = MCP.PERIODS.map(mcPeriod_).filter(p => {
    const h = have[p.label], gone = !h || h.from !== p.from || h.to !== p.to;
    if (p.label === choice) return true;
    return (gone || now - h.ms >= MCP.PERIOD_MS) && netAllowed_(3);
  });
  return { due: due, have: have, now: now };
}
/* got = {period label: {key: numbers}} of the periods Meta answered for; the others keep what was read before. */
function mcSavePeriods_(D, got) {
  const at = nowText_(), rows = [], due = D.due, have = D.have, now = D.now;
  if (!Object.keys(got).length) return;
  MCP.PERIODS.forEach(label => {
    const p = due.find(x => x.label === label), by = got[label];
    if (p && by) {
      rows.push([label, p.from, p.to, at, now, '', 0, 0, 0, 0]); // read, even with nothing in it
      Object.keys(by).forEach(k => rows.push([label, p.from, p.to, at, now, k, by[k].imp, by[k].reach, by[k].v3, by[k].cv]));
    } else if (have[label]) have[label].rows.forEach(r => rows.push(r));
  });
  withLock_(() => {
    const sh = ensureTab_(MCP.PTAB, MCP_PERIOD_HEADERS);
    writeRows_(sh, rows, MCP_PERIOD_HEADERS.length, [1, 2, 3, 4, 6]);
    mcHide_(sh);
  });
}
/* The period the stopped good ones (🔁) show (MCP.GOOD_PERIOD). */
function mcGoodPeriod_() { return MCP.GOOD_PERIOD; }

/*
 * The stopped good Meta campaigns (🔁) that didn't spend in mcGoodPeriod_(): their whole life as a row's sums (spend since
 * they started from Meta, their Shopify orders and sales from the sheet), so the row has numbers to judge by. Map like a
 * period's look ('META|campaign|id' → sums); the rest of the sums 0.
 */
function mcLifeLook_(camps, look) {
  const out = new Map();
  let life = {};
  try { life = JSON.parse(propGetBig_(MCP.LIFE) || '{}'); } catch (e) { life = {}; }
  const need = camps.filter(c => !c.active && c.verdict && c.verdict.code === '🔁' && !((look.get('META|campaign|' + c.id) || {}).spend > 0) && life[c.id]);
  if (!need.length) return out;
  const shop = mcLifeShop_();
  need.forEach(c => {
    const L = life[c.id], S = shop[c.id] || { orders: 0, revenue: 0 };
    if (L.spend > 0) out.set('META|campaign|' + c.id, Object.assign(dupZero_(), { spend: L.spend, utm: S.orders, rev: S.revenue }));
  });
  return out;
}

/* Every Meta campaign's spend since it started (once a day): {id: {name, acc, spend}}, for the stopped ones that were good. */
function fetchMcLife_() { const L = mcLifeReqs_(); return mcLifeOf_(L, mcInsights_(L.reqs)); }
function mcLifeReqs_() {
  const accs = accounts_('META');
  return { accs: accs, reqs: accs.map(a => ({ path: 'act_' + a.id + '/insights',
    params: { level: 'campaign', date_preset: 'maximum', fields: 'campaign_id,campaign_name,spend', limit: 500 } })) };
}
function mcLifeOf_(L, lists) {
  const out = {};
  lists.forEach((list, i) => (list || []).forEach(x => {
    if (x.campaign_id) out[x.campaign_id] = { name: String(x.campaign_name || ''), acc: String(L.accs[i].id), spend: num_(x.spend) };
  }));
  return { ok: lists.some(Boolean), by: out };
}
/*
 * Shopify orders and sales of every Meta campaign since the first order in the sheet: {campaign id: {orders, revenue}}.
 * The orders older than ECON.RECENT_DAYS days are counted once a day (the whole Orders Raw and Ads Raw: the slowest reads of
 * the tab) and kept (MCP.LIFE_SHOP), again when Orders Raw was read whole again (ORDERS_HASH) or their number changed;
 * the newer ones (the rows an update rewrites, and read already for the break-even) are added every time.
 */
function mcLifeShop_() {
  const out = {}, osh = ss_().getSheetByName(APP.T.ORDERS);
  if (!osh) return out;
  const today = todayKey_(), cut = shiftKey_(today, -ECON.RECENT_DAYS), adCamp = new Map();
  const add = (by, o) => {
    if (o[3] !== 'META') return;
    const c = adCamp.get(String(o[14] || '')) || String(o[16] || '');
    if (!c) return;
    const x = by[c] = by[c] || [0, 0];
    x[0]++; x[1] += num_(o[7]);
  };
  const mapAds = rows => rows.forEach(a => { if (a[8] && a[4] && !adCamp.has(String(a[8]))) adCamp.set(String(a[8]), String(a[4])); });
  if (ss_().getSheetByName(APP.T.ADMAP)) rawRows_(APP.T.ADMAP, ADMAP_HEADERS.length).forEach(r => { if (r[AM.ID] && r[21]) adCamp.set(String(r[AM.ID]), String(r[21])); });
  const hasAds = !!ss_().getSheetByName(APP.T.ADS);
  if (hasAds) mapAds(recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, shiftKey_(today, -60)));
  const recent = recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, cut), older = Math.max(0, osh.getLastRow() - 1 - recent.length);
  const sig = today + '|' + older + '|' + (PropertiesService.getDocumentProperties().getProperty('ORDERS_HASH') || '');
  let kept = null;
  try { kept = JSON.parse(propGetBig_(MCP.LIFE_SHOP) || 'null'); } catch (e) { kept = null; }
  if (!kept || kept.sig !== sig) {
    if (hasAds) mapAds(rawRows_(APP.T.ADS, ADS_HEADERS.length));
    kept = { sig: sig, by: {} };
    if (older) rawRows_(APP.T.ORDERS, ORDERS_HEADERS.length).forEach(o => { const d = asKey_(o[2]); if (d && d < cut) add(kept.by, o); });
    try { propSetBig_(MCP.LIFE_SHOP, JSON.stringify(kept)); } catch (e) { console.error('life shop: ' + errText_(e)); }
  }
  const by = JSON.parse(JSON.stringify(kept.by));
  recent.forEach(o => { const d = asKey_(o[2]); if (d && d >= cut) add(by, o); });
  Object.keys(by).forEach(c => { out[c] = { orders: by[c][0], revenue: by[c][1] }; });
  return out;
}

/*
 * TikTok's campaigns, ad sets and ads like Meta's tree (mcTree_), from the sheet's own tabs (Ads Raw and the orders by UTM):
 * the decision's days against the 7 and the 14 before them, running = spent today or yesterday, and the product from the Ad Map.
 * No reach or video plays from TikTok here, so no Hook rate or frequency.
 */
function mcTikTok_() {
  const t = todayKey_(), span = dupData_(shiftKey_(t, -mcSpan_()), t).TIKTOK, sums = {};
  mcWinSpec_().forEach(w => {
    const walk = n => { sums[w[0] + '|' + n.key] = n.sum; n.kids.forEach(walk); };
    dupData_(shiftKey_(t, -w[1]), shiftKey_(t, -w[2])).TIKTOK.camps.forEach(walk);
  });
  const idx = adMapIndex_(), toW = s => ({ spend: s ? s.spend : 0, imp: s ? s.imp : 0, reach: 0, clicks: s ? s.clicks : 0, v3: 0, orders: s ? s.utm : 0,
    revenue: s ? s.rev : 0 });
  const top = list => {
    const by = {};
    list.forEach(n => { if (n.product) by[n.product] = (by[n.product] || 0) + n.w[3].spend + n.w[14].spend + 1e-9; });
    return Object.keys(by).sort((x, y) => by[y] - by[x])[0] || '';
  };
  const node = (n, acc) => {
    const x = { id: n.id, level: n.level, name: n.name, acc: acc, active: n.on, kids: [], tiktok: true,
      w: { 3: toW(sums['3|' + n.key]), 7: toW(sums['7|' + n.key]), 14: toW(sums['14|' + n.key]) } };
    x.kids = n.kids.map(k => node(k, acc));
    if (n.level === 'ad') { const m = idx.get(adKey_('TIKTOK', n.id, '', '', '')); x.product = m ? m.product : ''; } else x.product = top(x.kids);
    return x;
  };
  return span.camps.map(c => node(c, c.acc));
}

/*
 * What the period has that the tree doesn't (a campaign, ad set or ad newer than the 3 full days the decision reads): a
 * running one is added with ⏳ (too early to judge), and under a campaign already there, any that spent or brought an
 * order in the period too. d = the period's nodes (dupData_).
 */
function mcMergeNew_(list, dupList, acc, top) {
  const have = new Map(list.map(n => [String(n.id), n])), idx = adMapIndex_();
  const make = (d, plat) => {
    const n = { id: d.id, level: d.level, name: d.name, acc: acc, active: d.on, kids: [], fresh: true,
      w: { 3: mcZero_(), 7: mcZero_(), 14: mcZero_() }, target: { v: null } };
    n.kids = d.kids.filter(k => k.on || k.sum.spend > 0 || k.sum.utm > 0).map(k => make(k, plat));
    const m = d.level === 'ad' ? idx.get(adKey_(plat, d.id, '', '', '')) : null;
    n.product = m ? m.product : n.kids.map(k => k.product).find(Boolean) || '';
    n.verdict = { code: '⏳', word: MC.WORDS[d.level]['⏳'], metric: '', reason: 'جديدة: مالهاش ' + dayWord_(mcDays_()) + ' كاملين لسه ← استنى' };
    return n;
  };
  dupList.forEach(d => {
    const n = have.get(String(d.id));
    if (n) { mcMergeNew_(n.kids, d.kids, acc, false); return; }
    if (top && !d.on) return; // a new campaign only while it runs
    if (!top && !(d.on || d.sum.spend > 0 || d.sum.utm > 0)) return;
    list.push(make(d, 'META'));
  });
}

/*
 * The budgets of the rows mcMergeNew_ added (a campaign or ad set newer than the 3 full days): its own, and a campaign
 * without one shows its running ad sets' together (grey), the new ones counted too.
 */
function mcNewBudgets_(c, budgets) {
  const own = id => budgets[String(id)] || 0;
  let added = !!c.fresh;
  c.kids.forEach(s => { if (s.fresh) { s.budget = own(s.id); added = true; } });
  if (!added || own(c.id)) { if (c.fresh) c.budget = own(c.id); return; }
  const sum = c.kids.filter(s => s.active && s.budget > 0).reduce((x, s) => x + s.budget, 0);
  c.budget = sum; c.budgetSum = sum > 0;
}

/* The verdict of every row of a tree (campaigns → ad sets → ads), against its account's 14 days. */
function mcJudgeAll_(camps, prods, stock, budgets, msg) {
  const accSum = list => {
    const w = { 3: mcZero_(), 7: mcZero_(), 14: mcZero_() };
    list.forEach(c => [3, 7, 14].forEach(k => mcAdd_(w[k], Object.assign({}, c.w[k], { reach: 0 }))));
    return w;
  };
  const byAcc = {}, refOf = {};
  camps.forEach(c => { (byAcc[c.acc] = byAcc[c.acc] || []).push(c); });
  Object.keys(byAcc).forEach(id => { refOf[id] = mcStats_(accSum(byAcc[id])[14]); });
  const judge = (n, acc, tg) => {
    n.budget = budgets[n.id] || 0;
    const ref = refOf[acc];
    n.target = tg || mcTarget_(n, prods, ref); // an ad set or ad: its campaign's break-even
    // A messages-only account (accounts.messages_only): its ads bring chats, not store orders, so Shopify ROAS doesn't judge them.
    n.verdict = msg.has(String(acc)) ? { code: '💬', word: MC.WORDS[n.level]['💬'], metric: '',
      reason: 'حساب مسجات: الأوردرات بتيجي من الشات ومش متتبعة، فمش بيتحكم عليها بـ Shopify ROAS' } : mcJudge_(n, n.target, ref, stock);
  };
  camps.forEach(c => {
    judge(c, c.acc);
    c.kids.sort(mcBySpend_).forEach(s => { judge(s, c.acc, c.target); s.kids.sort(mcBySpend_).forEach(a => judge(a, c.acc, c.target)); });
    if (!c.budget) { const sum = c.kids.filter(s => s.active && s.budget > 0).reduce((x, s) => x + s.budget, 0); c.budget = sum; c.budgetSum = sum > 0; }
  });
  camps.sort((a, b) => (MC.ORDER[a.verdict.code] - MC.ORDER[b.verdict.code]) || mcBySpend_(a, b));
  return { byAcc: byAcc, accSum: accSum };
}

/*
 * Stopped Meta campaigns whose whole life was above break-even (spend since they started from Meta, orders from the
 * sheet), that aren't 🔁 already: they get 🔁 too, so a campaign stopped by mistake isn't forgotten.
 */
function mcLifeGood_(camps, prods) {
  let life = {};
  try { life = JSON.parse(propGetBig_(MCP.LIFE) || '{}'); } catch (e) { life = {}; }
  if (!Object.keys(life).length) return [];
  const shop = mcLifeShop_(), seen = new Map(camps.map(c => [String(c.id), c])), out = [], msg = msgAccounts_(), minO = mcGoodMin_(), tax = 1 + taxRate_();
  Object.keys(life).forEach(id => {
    const L = life[id], S = shop[id];
    if (!S || !(L.spend > 0) || S.orders < minO || msg.has(String(L.acc))) return;
    const have = seen.get(String(id));
    if (have && (have.active || have.verdict.code === '🔁')) return;
    const n = have || { id: id, level: 'campaign', name: L.name, acc: L.acc, active: false, kids: [], product: '', w: { 3: mcZero_(), 7: mcZero_(), 14: mcZero_() } };
    const roas = S.revenue / L.spend, tgt = n.target && mcPre_(n.target).v ? n.target : mcTarget_(Object.assign({}, n, { w: { 3: { spend: 0, orders: S.orders, revenue: S.revenue },
      7: mcZero_(), 14: mcZero_() } }), prods, { roas: null, aov: S.revenue / S.orders });
    const Tp = mcPre_(tgt).v; // stopped by mistake = it covered its own ads (before the fixed costs), like 🔁 of the 21 days
    if (!Tp || roas < Tp) return;
    // Good its whole life but its last 21 days under break-even (enough spend to say so): it was stopped for a reason.
    let recent = '';
    if (have) {
      const all = mcStats_(mcAdd_(mcAdd_(mcZero_(), have.w[3]), have.w[14])), cpa = (tgt.aov || 0) * tax / Tp;
      if (all.spend > 0 && all.roas < Tp && (all.orders >= MC.MIN_ORDERS || (cpa > 0 && all.spend * tax >= cpa))) return;
      if (all.spend > 0) recent = '، وآخر ' + dayWord_(mcSpan_()) + ' صرفت ' + Math.round(all.spend) + (all.orders ? ' وجابت ' + all.orders + ' أوردر' : ' من غير أوردرات (لسه قليل يتحكم عليه)');
    }
    n.target = tgt;
    n.verdict = { code: '🔁', word: MC.WORDS.campaign['🔁'], metric: '', life: true,
      reason: 'كانت كويسة على طول عمرها (رؤاس ' + round2_(roas) + ' و' + mcPreText_(tgt) + '، صرف ' + Math.round(L.spend) + ' و ' + S.orders + ' أوردر' + recent + ') ← رجّعها بميزانية صغيرة وراقب يومين' };
    if (!have) out.push(n); // one of the 21 days' campaigns is in the table already: its verdict changed in place
  });
  return out.sort((a, b) => (life[b.id] ? life[b.id].spend : 0) - (life[a.id] ? life[a.id].spend : 0));
}

/*
 * EXT.views: the tab. On top the period (B2) and what the colors mean, then a line per Meta account and under them per
 * TikTok account (each with all of them first): the period's platform orders, Shopify orders and duplication, then its
 * 3 days against the 7 and the 14. Then Meta: the campaigns running now, the worst first, each with its ad sets and ads under
 * a +; under them the stopped ones that were good (the last 7 or 14 days, or their whole life), to bring back. Then TikTok
 * the same way. Every number of a row is for the period: spend, the platform's orders, Shopify's by UTM and the estimate
 * (orders with a trace of a Meta ad and no ad known: ordered inside the app), the duplication, Shopify ROAS, AOV, conversion (Shopify orders ÷ link clicks), cost per content view, CPM,
 * CTR, Hook rate and frequency (cost per content view, Hook rate and frequency read from Meta for every period, mcRefreshPeriods_).
 * المؤشر (a small colored circle), the metric that dropped, the reason and what to do are the decision of the 3 days
 * against the 7 and 14 before them (mcJudge_). Every period's numbers go to a hidden cache tab too, for B2 (mcApplyPeriod_).
 * ➕ makes the row a task in Actions.
 * When the rows change, the old rows from the table down are deleted (every group with them) and the groups are made again,
 * with the ones that were open opened again.
 */
function writeMetaCamps_() {
  const hasMeta = !!ss_().getSheetByName(MC.RAW), hasTT = accounts_('TIKTOK').length > 0;
  if (!hasMeta && !hasTT) return;
  try { dupDropTab_(); } catch (e) { console.error('duplication tab: ' + errText_(e)); }
  const tree = hasMeta ? mcTree_() : { camps: [], wins: {} }, W = MCP.HEADERS.length, prods = products_(), stock = stockByName_().by;
  const accs = accounts_('META').concat(accounts_('TIKTOK')), msg = msgAccounts_();
  let budgets = {};
  try { budgets = JSON.parse(propGetBig_(MC.BUDGETS) || '{}'); } catch (e) { budgets = {}; }
  const accName = id => { const a = accs.find(x => String(x.id) === String(id)); return a ? a.name || a.id : id; };
  const meta = mcJudgeAll_(tree.camps, prods, stock, budgets, msg);
  MC_LAST_ = { camps: tree.camps }; // for the Actions and Analysis tabs
  const ttState = mcTtState_(), tt = hasTT ? mcTikTok_() : [], ttJ = mcJudgeAll_(tt, prods, stock, ttState.budgets, new Set());
  // Every period of B2 at once: the chosen one is drawn, and all of them wait in a hidden tab so a new choice shows at once.
  // The rows are the same for every period (new ones that spent or brought an order in any of them), so they never move.
  const choice = mcChoice_(), ci = MCP.PERIODS.indexOf(choice), pers = MCP.PERIODS.map(mcPeriod_), dups = pers.map(p => dupData_(p.from, p.to));
  dups.forEach(dup => dup.META.camps.forEach(d => {
    const c = tree.camps.find(x => String(x.id) === String(d.id));
    if (!c) mcMergeNew_(tree.camps, [d], d.acc, true); else mcMergeNew_(c.kids, d.kids, c.acc, false);
  }));
  tree.camps.forEach(c => mcNewBudgets_(c, budgets));
  // The new rows get their campaign's break-even too (a new campaign: its ad account's, else the whole store's).
  const fill = (n, tg) => { if (n.fresh) n.target = tg; n.kids.forEach(k => fill(k, tg)); };
  tree.camps.forEach(c => fill(c, c.fresh ? mcTarget_(c, prods, { roas: null, aov: null }) : c.target));
  const looks = dups.map(dup => {
    const look = new Map();
    ['META', 'TIKTOK'].forEach(p => { const walk = n => { look.set(p + '|' + n.level + '|' + n.id, n.sum); n.kids.forEach(walk); }; dup[p].camps.forEach(walk); });
    return look;
  });
  // The stopped good ones are shown with the numbers of this month (or their whole life when they didn't spend this month):
  // losing money there before the fixed costs = not good (mcRecheckGood_).
  const gi = MCP.PERIODS.indexOf(mcGoodPeriod_()), lifeAll = hasMeta ? mcLifeGood_(tree.camps, prods) : [];
  const lifeLook = hasMeta ? mcLifeLook_(tree.camps.concat(lifeAll), looks[gi]) : new Map();
  const lifeGood = hasMeta ? mcRecheckGood_(lifeAll, 'META', looks[gi], lifeLook) : [];
  mcRecheckGood_(tree.camps, 'META', looks[gi], lifeLook); mcRecheckGood_(tt, 'TIKTOK', looks[gi]);
  const pall = mcPeriodData_(), pdataOf = pi => { const x = pall[pers[pi].label]; return x && x.from === pers[pi].from && x.to === pers[pi].to ? x : null; };

  const g = todayGrid_(), wins = tree.wins, props = PropertiesService.getDocumentProperties(), readAt = Number(props.getProperty(MC.AT_KEY) || 0);
  const day = k => { const p = String(k || '').split('-').map(Number); return p.length === 3 ? Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'd MMM') : ''; };
  const span = k => (wins[k] ? day(wins[k].from) + ' لـ ' + day(wins[k].to) : '');
  const fx = (v, d) => (typeof v === 'number' && isFinite(v) ? Math.round(v * Math.pow(10, d)) / Math.pow(10, d) : '');
  const ratio = (a, b, x) => (b > 0 ? a / b * (x || 1) : null);
  const dupBg = d => (d >= DUP.HIGH ? '#f4cccc' : d <= -DUP.HIGH ? '#fff2cc' : '#d9ead3');
  const dark = { bg: '#1f2937', fc: '#ffffff', b: 'bold' };
  g.width = W;
  const dw = dayWord_(mcDays_());
  g.set(1, 1, 'META & TIKTOK CAMPAIGNS — أرقام الفترة اللي في B2، والمؤشر (اللون) حكم آخر ' + dw + ' (' + span(3) + ') قدام الـ 7 (' + span(7) + ') والـ 14 يوم (' + span(14) + ') اللي قبلهم بـ Shopify ROAS' +
    (readAt ? ' | قراية Meta: ' + Utilities.formatDate(new Date(readAt), tz_(), 'yyyy-MM-dd HH:mm') : ''), dark);
  g.fill(1, 2, W - 1, { bg: '#1f2937' });
  g.merge(1, 1, 1, W);
  g.set(2, 1, 'الفترة', { bg: '#f3f4f6', b: 'bold' });
  g.set(2, 2, choice, { bg: '#fff2cc', b: 'bold', al: 'center' });
  g.merge(2, 2, 1, 3);
  g.merge(2, 5, 1, 2);
  g.set(2, 7, MCP.LEGEND, { fc: '#374151', b: 'bold' });
  g.merge(2, 7, 1, W - 6);
  g.merge(3, 1, 1, W);

  // The accounts cards: Meta, then TikTok. A line per account (and all of them): the period's duplication first, then
  // ROAS of the decision's days against the 7 and the 14, who pulled it down and what to scale.
  let r = 5;
  const cardHead = { bg: '#e8eefc', b: 'bold', al: 'center', wr: true, va: 'middle' }, pcards = [], cardRows = [];
  const cardHeader = (word, plat) => {
    g.set(r, 1, 'حسابات ' + word, cardHead); g.fill(r, 2, 3, cardHead);
    g.set(r, 5, 'أوردرات ' + word + ' (الفترة)', cardHead);
    g.set(r, 6, 'أوردرات شوبيفاي (الفترة' + (plat === 'META' ? '، UTM + تقديري)' : '، UTM)'), cardHead);
    g.set(r, 7, 'الدوبليكيشن', cardHead);
    g.set(r, 8, 'الرؤاس', cardHead);
    ['صرف ' + dw, 'أوردرات ' + dw, 'رؤاس ' + dw, 'رؤاس الـ 7 أيام قبلها', 'رؤاس الـ 14 يوم قبلها'].forEach((h, i) => g.set(r, 9 + i, h, cardHead));
    g.set(r, 14, 'التغيير عن الـ 7', cardHead); g.set(r, 15, 'اللي موقّع الرؤاس', cardHead); g.fill(r, 16, 6, cardHead);
    g.merge(r, 15, 1, 7);
    g.set(r, 22, 'تقدر تزوّد على', cardHead); g.fill(r, 23, 1, cardHead);
    g.merge(r, 22, 1, 2);
    r++;
  };
  const card = (label, camps, J, plat, ids) => {
    const w = J.accSum(camps), s3 = mcStats_(w[3]), s7 = mcStats_(w[7]), s14 = mcStats_(w[14]);
    const R = typeof s7.roas === 'number' ? s7.roas : s14.roas, S = s3.spend;
    const ch = typeof s3.roas === 'number' && R > 0 ? s3.roas / R - 1 : null;
    const isMsg = camps.length > 0 && camps.every(c => msg.has(String(c.acc)));
    const state = isMsg ? MSG_TAG : ch === null ? '' : ch <= -0.1 ? '📉 نازل' : ch >= 0.1 ? '📈 طالع' : '➖ ثابت';
    const drag = !isMsg && typeof R === 'number' && S > 0 ? camps.filter(c => c.w[3].spend > 0)
      .map(c => ({ c: c, v: c.w[3].spend * ((mcStats_(c.w[3]).roas || 0) - R) / S })).filter(x => x.v <= -0.01).sort((a, b) => a.v - b.v).slice(0, 3) : [];
    const up = camps.filter(c => c.verdict.code === '🟢').sort((a, b) => mcStats_(b.w[3]).roas - mcStats_(a.w[3]).roas);
    const back = camps.filter(c => c.verdict.code === '🔁');
    // At most 3 a list (one stopped good one among them when there is one), each campaign on a row of its own: the card's
    // other cells merged down those rows (like BOUGHT WITH in Today), so a card is never one tall row pushing the table down.
    const nUp = Math.min(up.length, back.length ? 2 : 3);
    const scale = up.slice(0, nUp).map(c => c.name + ' (' + round2_(mcStats_(c.w[3]).roas) + ')').concat(back.slice(0, 3 - nUp).map(c => '🔁 ' + c.name));
    const pulled = isMsg ? ['كامبينات مسجات: مش بيتحكم عليها بـ Shopify ROAS'] : drag.length ? drag.map(x => x.c.name + ' (' + (Math.round(x.v * 100) / 100) + ')')
      : [ch !== null && ch < 0 ? 'نزول خفيف في كذا كامبين' : '—'];
    const n = Math.max(pulled.length, scale.length, 1), mid = { va: 'middle' };
    g.set(r, 1, label, { b: 'bold', va: 'middle' });
    g.merge(r, 1, n, 4);
    cardRows.push(r);
    pcards.push({ r: r, plat: plat, ids: ids, isMsg: isMsg }); // the period's duplication (5 to 7): paint
    if (n > 1) for (let k = 5; k <= 14; k++) g.merge(r, k, n, 1);
    g.set(r, 8, state, { al: 'center', va: 'middle', bg: isMsg ? MC.BG['💬'] : ch === null ? null : ch <= -0.1 ? '#f4cccc' : ch >= 0.1 ? '#d9ead3' : null });
    [S, s3.orders, s3.roas, s7.roas, s14.roas].forEach((v, i) => g.set(r, 9 + i, typeof v === 'number' ? (i < 2 ? Math.round(v) : round2_(v)) : '',
      { nf: i < 2 ? '#,##0' : '0.00', al: 'center', va: 'middle' }));
    g.set(r, 14, ch === null ? '' : Math.round(ch * 1000) / 1000, { nf: '+0%;-0%;0%', al: 'center', va: 'middle', fc: ch === null || isMsg ? '#000000' : ch < 0 ? '#cc0000' : '#38761d', b: 'bold' });
    for (let i = 0; i < n; i++) {
      g.set(r + i, 15, pulled[i] || '', mid); g.merge(r + i, 15, 1, 7);
      g.set(r + i, 22, scale[i] || (i ? '' : '—'), mid); g.merge(r + i, 22, 1, 2);
    }
    r += n;
  };
  const cards = (plat, word, camps, J) => {
    cardHeader(word, plat);
    const ids = Object.keys(J.byAcc).sort((a, b) => String(accName(a)).localeCompare(String(accName(b))));
    if (ids.length > 1) card('كل حسابات ' + word, camps, J, plat, null);
    ids.forEach(id => card(accName(id), J.byAcc[id], J, plat, new Set([String(id)])));
    if (!camps.length) { g.set(r, 1, 'مفيش كامبينات ' + word + ' صرفت في آخر ' + dayWord_(mcSpan_()) + (plat === 'META' ? '، أو لسه ماتقريتش من Meta' : ''), { fc: '#6b7280' }); r++; }
  };
  cards('META', 'Meta', tree.camps, meta);
  if (hasTT) cards('TIKTOK', 'TikTok', tt, ttJ);
  r++;

  // The tables: a band, the header, the running campaigns with their ad sets and ads under them, then the stopped good ones.
  const head = r - 1, first = r, ids = [], tasks = [], prows = [], toggles = {}, statuses = mcStatuses_();
  const optOf = m => (/^CPM/.test(m) ? 'CPM' : /^CTR/.test(m) ? 'CTR' : /^التحويل/.test(m) ? 'التحويل' : /^متوسط الأوردر/.test(m) ? 'AOV' : /^صفر/.test(m) ? 'الأوردرات في اليوم' : 'Shopify ROAS');
  const band = (text, bg) => { g.set(r, 1, text, { bg: bg, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: bg }); g.merge(r, 1, 1, W); ids.push(['#' + r, 0, 0]); r++; };
  const header = () => { MCP.HEADERS.forEach((h, i) => g.set(r, 1 + i, h, { bg: '#fff200', b: 'bold', al: 'center', wr: true, va: 'middle' })); ids.push(['#' + r, 0, 0]); r++; };
  const line = (n, depth, plat, camp, fixed) => {
    const v = n.verdict, st = depth === 0 ? { b: 'bold', bg: '#f9fafb', va: 'middle' } : depth === 1 ? { va: 'middle' } : { fc: '#4b5563', va: 'middle' };
    const parts = String(v.reason || '').split(' ← '), why = parts[0], todo = parts.length > 1 ? parts.slice(1).join(' ← ') : v.word;
    g.set(r, 1, depth === 0 ? accName(n.acc) : '', st);
    g.set(r, 2, MCP.DOT[v.code] || '', Object.assign({}, st, { b: 'normal', al: 'center' }));
    g.set(r, 3, n.active ? 'شغالة' : 'واقفة', Object.assign({}, st, { al: 'center', fc: n.active ? '#38761d' : '#6b7280' }));
    // ON / OFF: a box where Meta / TikTok gave the row's own status (ticked = ACTIVE / ENABLE); clicking it changes it there (mcToggleEdit).
    // Every level (campaign, ad set / ad group, ad); TikTok: ENABLE / DISABLE, and its advertiser to send the change to.
    // The row's entry also says whether its daily budget can be typed over (own: set on this row, daily) for mcBudget_.
    const status = plat === 'META' ? statuses[String(n.id)] : ttState.status[String(n.id)], on = ['ACTIVE', 'PAUSED', 'ENABLE', 'DISABLE'].indexOf(status) >= 0;
    const bud = depth < 2 ? n.budget || budgets[String(n.id)] || 0 : 0, own = depth < 2 && !n.budgetSum && bud > 0;
    if (on) g.set(r, MCP.TOGGLE_COL, status === 'ACTIVE' || status === 'ENABLE', { al: 'center', va: 'middle' });
    else g.set(r, MCP.TOGGLE_COL, '', st);
    toggles[r] = { id: String(n.id), name: n.name || String(n.id), acc: accName(n.acc), plat: plat, level: n.level || ['campaign', 'adset', 'ad'][depth],
      status: on ? status : '', budget: bud, own: own, sum: !!n.budgetSum };
    if (depth) toggles[r].camp = camp || '';
    if (plat !== 'META') toggles[r].adv = ttState.adv[String(n.id)] || String(n.acc);
    g.set(r, MCP.NAME_COL, (depth === 1 ? '↳ ' : depth === 2 ? '        • ' : '') + (n.name || n.id), st);
    g.set(r, 6, n.page ? n.page : n.product === APP.UNMAPPED ? '❌ مش معروف' : n.product === APP.MULTI ? 'صفحة فيها كذا منتج' : n.product || '', st);
    // The daily budget now (not the period's): the campaign's (CBO), else its running ad sets' together (grey); an ad set's own.
    g.set(r, MCP.BUDGET_COL, bud ? Math.round(Math.abs(bud)) : '', Object.assign({}, st, { al: 'center', nf: bud < 0 ? '#,##0" lifetime"' : '#,##0' },
      n.budgetSum ? { fc: '#6b7280' } : {}, toggles[r].own ? { bg: '#fffbe6' } : {}));
    toggles[r].shown = bud ? Math.round(Math.abs(bud)) : '';
    prows.push({ r: r, n: n, plat: plat, st: st, fixed: fixed }); // the period's numbers (8 to 25): paint
    g.set(r, MCP.METRIC_COL, v.metric, Object.assign({}, st, { al: 'center', wr: true }, v.metric ? { bg: '#f4cccc', b: 'bold' } : {}));
    g.set(r, MCP.METRIC_COL + 1, why, Object.assign({}, st, { wr: true }));
    g.set(r, MCP.METRIC_COL + 2, todo, Object.assign({}, st, { wr: true, b: 'bold' }));
    g.set(r, MCP.TASK_COL, false, { al: 'center', va: 'middle' });
    g.set(r, MCP.ID_COL, n.id, { fc: '#9ca3af', nf: '@' });
    tasks.push({ row: r, text: todo + '\n' + (n.name || n.id), pri: MCP.PRI[v.code] || 3, camp: camp, opt: optOf(v.metric), note: why });
    ids.push([plat + '|' + n.level + '|' + n.id, depth, n.kids ? n.kids.length : 0]);
    r++;
  };
  const D = mcDays_(), sortLook = looks[D >= 11 ? 4 : D >= 5 ? 3 : 2]; // the period of B2 nearest the decision's days
  const table = (plat, label, camps, extra, life) => {
    const run = camps.filter(c => c.active), good = camps.filter(c => !c.active && c.verdict.code === '🔁').concat(extra || []);
    band(label + ' — الكامبينات الشغالة دلوقتي (' + run.length + ')', plat === 'META' ? '#1d4ed8' : '#111827');
    header();
    // fixed: the period whose numbers a row shows whatever B2 says (the stopped good ones: the last 14 days).
    const draw = (c, fixed) => { line(c, 0, plat, c.name, fixed); c.kids.forEach(s => { line(s, 1, plat, c.name, fixed); s.kids.forEach(a => line(a, 2, plat, c.name, fixed)); }); };
    // The order doesn't follow B2 (the rows stay put when it changes): the decision, then the most spend in its days.
    run.sort((a, b) => (MC.ORDER[a.verdict.code] - MC.ORDER[b.verdict.code]) ||
      ((sortLook.get(plat + '|campaign|' + b.id) || dupZero_()).spend - (sortLook.get(plat + '|campaign|' + a.id) || dupZero_()).spend)).forEach(c => draw(c));
    if (!run.length) { g.set(r, 1, 'مفيش كامبينات ' + label + ' شغالة دلوقتي', { fc: '#6b7280' }); g.merge(r, 1, 1, W); ids.push(['#' + r, 0, 0]); r++; }
    band('🔁 ' + label + ' — واقفة ورؤاسها كان كويس (آخر ' + dayWord_(mcSpan_()) + ' مع بعض ومن ' + mcGoodMin_() + ' أوردرات' + (plat === 'META' ? '، أو طول عمرها' : '') + '، وكسبانة قبل المصاريف الثابتة في أرقامها اللي تحت): لو وقفتها بالغلط رجّعها (' + good.length + ') — أرقامها (الصرف والأوردرات والرؤاس والتعادل وكسبان / خسران) مجموع ' + mcGoodPeriod_() +
      ' كله، مش الفترة اللي في B2' + (plat === 'META' ? '؛ واللي ماصرفتش الشهر ده أرقامها طول عمرها (الصرف والأوردرات والمبيعات)' : ''), '#0e7490');
    // One that spent this month: that month's numbers (with its ad sets and ads). One that didn't: its whole life, the
    // campaign's row only (its ad sets' lives aren't read), and the reason says so.
    good.forEach(c => {
      if (life && life.has(plat + '|campaign|' + c.id)) {
        if (!/^طول عمرها/.test(String(c.verdict.reason || ''))) c.verdict = Object.assign({}, c.verdict, { reason: 'طول عمرها، لأنها ماصرفتش ' + mcGoodPeriod_() + ': ' + c.verdict.reason });
        line(c, 0, plat, c.name, life);
      } else draw(c, MCP.PERIODS.indexOf(mcGoodPeriod_()));
    });
    if (!good.length) { g.set(r, 1, 'مفيش', { fc: '#6b7280' }); g.merge(r, 1, 1, W); ids.push(['#' + r, 0, 0]); r++; }
    g.set(r, 1, ''); ids.push(['#' + r, 0, 0]); r++;
  };
  if (hasMeta) table('META', 'META', tree.camps, lifeGood, lifeLook);
  if (hasTT) table('TIKTOK', 'TIKTOK', tt);
  // At the bottom: every campaign of the month as a bar, كسبان / خسران (49_profit_chart.gs, worked out once a day).
  try { r = pchDraw_(g, r, W, ids); } catch (e) { console.error('profit chart: ' + errText_(e)); }

  // Everything that changes with B2, for period pi: put(row, column, value, style). The dates (row 2), the note (row 3),
  // the cards' duplication and every row's numbers. Each row's cells are next to each other (mcApplyPeriod_ writes them so).
  const cardCells = (c, dup, put) => {
    const st = { al: 'center', va: 'middle' }, P = dup[c.plat], M = c.plat === 'META';
    if (c.isMsg) { [5, 6, 7].forEach(k => put(c.r, k, '—', Object.assign({ fc: '#6b7280' }, st))); return; }
    let pix = 0, shop = 0;
    const add = (s, sign) => { pix += sign * s.pixel; shop += sign * (s.utm + (M ? s.direct : 0)); };
    // All of them = the platform's total (like Today's META TOTAL), without the messages account.
    if (c.ids) P.camps.forEach(x => { if (c.ids.has(String(x.acc))) add(x.sum, 1); });
    else { add(P.all, 1); P.camps.forEach(x => { if (M && msg.has(String(x.acc))) add(x.sum, -1); }); }
    const dupR = dupRate_(pix, shop);
    put(c.r, 5, Math.round(pix), Object.assign({ nf: '#,##0' }, st));
    put(c.r, 6, fx(shop, 1), Object.assign({ nf: '#,##0' }, st));
    if (dupR !== null) put(c.r, 7, fx(dupR, 3), Object.assign({ nf: '+0%;-0%;0%', b: 'bold', bg: dupBg(dupR) }, st));
    else put(c.r, 7, '', Object.assign({ nf: '@' }, st));
  };
  const rowCells = (x, look, pd, put) => {
    const n = x.n, plat = x.plat, s = look.get(plat + '|' + n.level + '|' + n.id) || dupZero_(), m = plat === 'META' && pd ? pd.by[n.level.charAt(0) + '|' + n.id] : null;
    const num = (c, val, nf, extra) => put(x.r, c, val, Object.assign({}, x.st, { nf: nf, al: 'center' }, extra || {}));
    const shop = s.utm + (plat === 'META' ? s.direct : 0), dupR = dupRate_(s.pixel, shop);
    num(8, Math.round(s.spend), '#,##0');
    num(9, s.pixel, '0');
    num(10, s.utm, '0');
    num(11, plat === 'META' ? fx(s.direct, 1) : '', '0.0');
    if (dupR !== null) num(12, fx(dupR, 3), '+0%;-0%;0%', { b: 'bold', bg: dupBg(dupR) });
    else num(12, '', '@');
    // The break-even (mcShownTarget_), after the fixed costs (13 to 16; the notes on 14 and 16: the same before them and
    // how, short), and what the period left after the ads: كسبان / خسران before the fixed costs (17), after them (18).
    // كسبان = what the period's orders leave − the spend (with the tax, if any): the UTM ones and the estimate (ordered inside the app, its
    // share), each order by where it stands now (econLeft_: delivered, returned, cancelled, open at the row's rates), its own
    // value and goods (an order without them: the row's break-even); after the fixed costs, − their share of them
    // (econFixLeft_). A break-even with no order value to go by (be.roas typed by hand, no orders) has no تعادل CPP and no
    // كسبان: blank, not 0. ROAS and CPP stay on the UTM orders. Green = above the break-even after the fixed costs, yellow =
    // above it before them only (covers its ads, not its share of the fixed costs), red = under both.
    const shown = mcShownTarget_(n, s), tg = shown.tg, be = shown.be, N = shown.N, P = mcPre_(tg);
    const roas = ratio(s.rev, s.spend), T = tg.v, cpp = ratio(s.spend, s.utm), own = be ? econOwnCpa_(tg, s) : null;
    const cpa = own ? own.cpa || null : tg.cpa > 0 ? tg.cpa : null, cpaPre = own ? own.pre : P.cpa > 0 ? P.cpa : null;
    const green = { bg: '#d9ead3' }, amber = { bg: '#fff2cc' }, red = { bg: '#f4cccc' }, tone = (ok, okPre) => (ok ? green : okPre ? amber : red);
    if (tg.real) x.notes[14] = econNoteRoas_(tg);
    if (be) x.notes[16] = econNoteCpp_(tg, own);
    num(13, fx(roas, 2), '0.00', typeof roas === 'number' && (T || P.v) ? tone(T && roas >= T, P.v && roas >= P.v) : {});
    // تعادل ROAS و تعادل CPP: عمودين أحمر على طول في كل صفوف الجدول (مش العناوين)، عشان يتشافوا من أول نظرة جنب الأرقام.
    num(14, be && T ? fx(T, 2) : be && tg.loss ? '∞' : '', '0.00', { bg: MCP.BE_BG });
    num(15, fx(cpp, 0), '#,##0', be && typeof cpp === 'number' && (cpa || cpaPre || tg.loss) ? tone(cpa && cpp <= cpa, cpaPre && cpp <= cpaPre) : {});
    num(16, be && (cpa || tg.loss) ? fx(cpa || 0, 0) : '', '#,##0', { bg: MCP.BE_BG });
    const pf = be ? econProfit_(s, plat, tg, N) : null, profit = pf ? pf.pre : null, after = pf ? pf.post : null;
    const lines = [];
    if (pf && N > 0) lines.push('كسبان / خسران = كل أوردر بحالته دلوقتي − الصرف' + (econFixPct_() > 0 ? '، قبل المصاريف الثابتة' : ''), N + ' أوردر UTM: ' + s.stD + ' اتسلّم، ' + s.stR + ' رجع، ' +
      s.stC + ' اتلغى، ' + s.stO + ' لسه مفتوح');
    if (pf && pf.dirAll >= 0.05) lines.push('فيه التقديري: ' + Math.round(pf.dirAll * 10) / 10 + ' أوردر من جوه التطبيق من غير إعلان معروف بيسيبوا ' + econF_(pf.dirPre) + ' (بنصيب الصف منهم)',
      'من غير التقديري: ' + econF_(profit - pf.dirPre));
    // In profit only thanks to the estimate (its UTM orders alone lose): orange, and the note says so. On the be.min_roas
    // floor the row can leave money and still be under the ROAS you want: orange too.
    const byEst = pf && profit >= 0 && pf.dirPre > 0 && profit - pf.dirPre < 0, byEstF = pf && after >= 0 && pf.dirPost > 0 && after - pf.dirPost < 0;
    const short = pf && profit >= 0 && tg.floor && typeof roas === 'number' && roas < T, shortLine = 'كسبان، بس الرؤاس ' + round2_(roas) + ' تحت الحد الأدنى ' + T + ' (be.min_roas في Settings)';
    if (byEst) lines.push('كسبان بالتقديري بس: أوردرات الـ UTM لوحدها خسرانة ' + econF_(pf.dirPre - profit));
    if (short) lines.push(shortLine);
    x.notes[17] = econRtl_(lines);
    if (pf) {
      const pct = econFixPct_(), fl = [pct > 0 ? 'بعد المصاريف الثابتة = كسبان / خسران ' + econF_(profit) + ' − نصيب الأوردرات منها ' + econF_(profit - after)
        : 'من غير مصاريف ثابتة (costs.fixed_month في Settings فاضي)'];
      if (pct > 0) fl.push('كل أوردر بيتسلّم بيشيل ' + econPct_(pct) + ' من قيمته، واللي لسه مفتوح بنسبة تسليم الصف');
      if (byEstF) fl.push('كسبان بالتقديري بس: أوردرات الـ UTM لوحدها خسرانة ' + econF_(pf.dirPost - after));
      if (short && after >= 0) fl.push(shortLine);
      x.notes[18] = econRtl_(fl);
    }
    const sign = (v, warn) => (typeof v === 'number' ? Object.assign({ b: 'bold' }, warn ? { fc: '#b45f06' } : v >= 0 ? { fc: '#38761d' } : { fc: '#cc0000' }) : {});
    num(17, fx(profit, 0), '#,##0;-#,##0', sign(profit, byEst || short));
    num(18, fx(after, 0), '#,##0;-#,##0', sign(after, byEstF || (short && after >= 0)));
    num(19, fx(ratio(s.rev, s.utm), 0), '#,##0');
    num(20, fx(ratio(s.utm, s.clicks), 4), '0.00%');
    num(21, m ? fx(ratio(s.spend, m.cv), 2) : '', '#,##0.00');
    num(22, fx(ratio(s.spend, s.imp, 1000), 1), '#,##0.0');
    num(23, fx(ratio(s.clicks, s.imp), 4), '0.00%');
    num(24, m && m.v3 > 0 ? fx(ratio(m.v3, m.imp), 4) : '', '0.0%'); // no video plays = a photo / carousel: no Hook rate, not 0%
    num(25, m ? fx(ratio(m.imp, m.reach), 2) : '', '0.00');
  };
  const warn = econWarn_(), noteCols = [];
  for (let c = MCP.NOTE_FROM; c <= MCP.NOTE_TO; c++) noteCols.push(c);
  const paint = (pi, put, note) => {
    const per = pers[pi], pd = pdataOf(pi), ew = econWindows_(), fixPct = econFixPct_();
    put(2, 5, (per.from === per.to ? per.from : 'من ' + per.from + ' لـ ' + per.to) + (per.to === todayKey_() ? ' (لحد دلوقتي)' : ''), { fc: '#374151' });
    put(3, 1, (warn ? warn + ' ' : '') + 'الصرف وأوردرات المنصة والكليكات من الشيت، وأوردرات شوبيفاي بالـ UTM (أوردر الإعلان، وإلا الأد سيت، وإلا الكامبين)، و "تقديري" = الأوردرات اللي اتطلبت من جوه تطبيق فيسبوك أو إنستجرام ومن غير إعلان معروف، متوزعة على الإعلانات اللي صرفت على نفس المنتج في نفس اليوم بنسبة صرفها. أوردرات DIRECT اللي مالهاش أي أثر لإعلان مش داخلة هنا خالص. ' +
      'الدوبليكيشن = (أوردرات المنصة − شوبيفاي بالتقديري) ÷ أوردرات المنصة: 100 في المنصة و 80 في شوبيفاي = 20%، ودوبليكيشن كل الحسابات من غير حساب المسجات. Shopify ROAS و AOV والتحويل بأوردرات الـ UTM. ' +
      'تعادل ROAS و تعادل CPP ثابتين: مابيتغيروش مع الفترة اللي في B2، بيتحسبوا مرة في اليوم بطريقة شيت الحدود من أوردرات الشهر اللي فات اللي حالتها بانت (' + econSpan_(ew.M.from, ew.M.to) + '): أوردرات الكامبين نفسها لو ' + ECON.REF_MIN + ' أو أكتر، وإلا أوردرات حساب الإعلان، وإلا المتجر كله، والأد سيتس والإعلانات زي الكامبين بتاعتهم. ' +
      'التعادل للمتسلّم = متوسط الأوردر المتسلّم − البضاعة − شحن بوسطة − التغليف (' + packPiece_() + ' للأوردر المتسلّم) − نصيبه من المرتجع (اللي رجع ÷ اللي اتسلّم × رسوم الرجوع)' +
      (fixPct ? ' − نصيبه من المصاريف الثابتة (' + econPct_(fixPct) + ' من قيمته: costs.fixed_month ÷ مبيعات المتسلّم في ' + (ECON_.fixInfo ? ECON_.fixInfo.month : 'الشهر اللي فات') + ')' : '') +
      '، × نسبة التسليم = تعادل CPP (أقصى تكلفة للأوردر المسجّل في شوبيفاي)، وتعادل ROAS = متوسط الأوردر المسجّل ÷ تعادل CPP' + (taxRate_() ? ' بالضريبة' : '') + (beFloor_() ? '، وماينزلش عن ' + beFloor_() + ' (be.min_roas)' : '') +
      '. الكامبين اللي بتاخد تعادل الحساب أو المتجر: تعادل CPP بتاعها = متوسط أوردراتها في الفترة ÷ تعادل ROAS. ' + (fixPct ? 'العمودين بعد المصاريف الثابتة، واللي قبلها وحسبته في نوت كل خانة. ' : 'الحسبة في نوت كل خانة. ') +
      'CPP = الصرف' + (taxRate_() ? ' (من غير الضريبة)' : '') + ' ÷ أوردرات شوبيفاي (UTM). Shopify ROAS و CPP: أخضر لو أحسن من التعادل' + (fixPct ? '، أصفر لو مغطي الإعلان بس (أحسن من التعادل قبل المصاريف الثابتة)' : '') + '، أحمر لو أوحش. ' +
      'كسبان / خسران = اللي أوردرات شوبيفاي بتاعة الفترة بتسيبه قبل الإعلان، كل أوردر بحالته دلوقتي (اتسلّم: اللي سابه فعلًا، رجع: − رسوم الرجوع، اتلغى: 0، لسه مفتوح: بنسب الصف)، الـ UTM والتقديري (بنصيب الصف منه) − الصرف' + (taxRate_() ? ' بالضريبة' : '') +
      '، قبل المصاريف الثابتة، و«بعد المصاريف الثابتة» = نفسه − نصيب الأوردرات منها (المتسلّم بنسبته من قيمته، واللي لسه مفتوح بنسبة تسليم الصف)، وبرتقاني لو كسبان بالتقديري بس. Hook rate والفريكونسي و Cost / content view من Meta للفترة دي' +
      (pd ? ' (آخر قراية ' + pd.at + ')' : ' (لسه ماتقروش للفترة دي: في التحديث الجاي أو 📊 تحديث Meta Campaigns من المنيو)') + '. ' +
      'اضغط + جنب الكامبين تشوف الأد سيتس، و + جنب الأد سيت تشوف الإعلانات. علّم ➕ جنب أي صف يبقى تاسك في تاب Actions.', warn ? { fc: '#991b1b', bg: '#fde2e2', b: 'bold' } : { fc: '#374151' });
    pcards.forEach(c => cardCells(c, dups[pi], put));
    prows.forEach(x => {
      const k = typeof x.fixed === 'number' && x.fixed >= 0 ? x.fixed : pi;
      x.notes = {};
      if (x.fixed instanceof Map) rowCells(x, x.fixed, null, put); // a stopped good one's whole life (mcLifeLook_)
      else rowCells(x, looks[k], k === pi ? pd : pdataOf(k), put);
      if (note) note(x.r, noteCols.map(c => x.notes[c] || ''));
    });
  };
  const drawNotes = new Map();
  paint(ci, (row, col, v, style) => g.set(row, col, v, style), (row, text) => drawNotes.set(row, text));
  // Every period, ready to write: a line per row and period, its cells from the first column [value, format, background, color, bold].
  const cache = [];
  pers.forEach((p, pi) => {
    const byRow = new Map();
    paint(pi, (row, col, v, style) => {
      const s = Object.assign({ bg: null, fc: '#000000', b: 'normal', nf: 'General' }, style || {});
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row).push([col, v === null || v === undefined ? '' : v, s.nf, s.bg, s.fc, s.b]);
    }, (row, texts) => cache.push([pi, row, 'note', JSON.stringify(texts)]));
    byRow.forEach((cells, row) => { cells.sort((a, b) => a[0] - b[0]); cache.push([pi, row, cells[0][0], JSON.stringify(cells.map(x => x.slice(1)))]); });
  });

  // Draw: when the rows changed, or the + / − on the sheet aren't what was drawn last time, every row from the table down is
  // deleted (and every group with it) and the groups are made again from zero, so they can never pile up on old ones.
  const sh = ensureTab_(MC.TAB), sig = sha_(JSON.stringify([first, ids.map(x => x[0] + '/' + x[1])]));
  let old = null;
  try { old = JSON.parse(props.getProperty(MC.GROUPS) || 'null'); } catch (e) { old = null; }
  const ok = mcGroupsOk_(sh, head, first, ids);
  const same = old && old.sig === sig && sh.getLastRow() > 0 && ok;
  const open = new Set();
  if (!same) {
    if (old && sh.getLastRow() >= old.first && (ok || mcGroupsOk_(sh, old.first - 1, old.first, old.ids))) { // what was open, unless the groups were broken
      old.ids.forEach((x, i) => {
        if (!x[2] || x[1] > 1) return;
        try { const grp = sh.getRowGroup(old.first + i + 1, x[1] + 1); if (grp && !grp.isCollapsed()) open.add(x[0]); } catch (e) { /* مفيش جروب */ }
      });
    }
    mcUngroupAbove_(sh, first);
    if (sh.getMaxRows() >= first) sh.deleteRows(first, sh.getMaxRows() - first + 1);
    sh.insertRowsAfter(first - 1, ids.length + 50);
    props.deleteProperty(MC.GROUPS);
    gridReset_(MC.TAB);
  }
  propSetBig_(MCP.ROWS, JSON.stringify(tasks));
  propSetBig_(MCP.TOGGLES, JSON.stringify(toggles));
  // Each campaign's and ad set's row, for the links in Today's OFFERS & NEW TESTING table (fixed in place there at once):
  // 'META|id' for a campaign, 'META|adset:id' for an ad set (todayPickKey_).
  const campRows = {};
  ids.forEach((x, i) => {
    const k = String(x[0]).split('|'), id = k.slice(2).join('|');
    if (k[1] === 'campaign') campRows[k[0] + '|' + id] = first + i; else if (k[1] === 'adset') campRows[k[0] + '|adset:' + id] = first + i;
  });
  propSetBig_(MCP.LINKS, JSON.stringify({ gid: sh.getSheetId(), rows: campRows }));
  try { todayOfferRelink_(); } catch (e) { console.error('today offer links: ' + errText_(e)); }
  const after = gridAfterStart_(MC.TAB), drew = writeGrid_(sh, g);
  // The notes of each row (of the period shown; the other periods' notes are in the cache, for B2): تعادل ROAS and تعادل
  // CPP before the fixed costs and how, short; كسبان / خسران and بعد المصاريف الثابتة: what's in them.
  if (drew) try {
    const last = prows.reduce((m, x) => Math.max(m, x.r), 0);
    if (last >= first) {
      const notes = Array.from({ length: last - first + 1 }, () => noteCols.map(() => ''));
      drawNotes.forEach((texts, row) => { if (row >= first && row <= last) notes[row - first] = texts; });
      sh.getRange(first, MCP.NOTE_FROM, notes.length, noteCols.length).setNotes(notes);
    }
  } catch (e) { console.error('be notes: ' + errText_(e)); }
  if (g.looked) sh.getRange('B2').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(MCP.PERIODS, true).setAllowInvalid(false).build());
  const csh = ensureTab_(MCP.CTAB, MCP_CACHE_HEADERS);
  writeRows_(csh, cache, MCP_CACHE_HEADERS.length, [4]);
  mcHide_(csh);
  props.setProperty(MCP.CACHE, JSON.stringify({ day: todayKey_(), sig: sig }));
  // The widths and the ID column hidden: with the page's whole look (once a day, or when the page moved; 1.120.0).
  if (g.looked) {
    MCP.WIDTHS.forEach((w, i) => sh.setColumnWidth(i + 1, w));
    sh.showColumns(MCP.NAME_COL, MCP.ID_COL - MCP.NAME_COL); // the ID column moved: the old one is a column with numbers now
    sh.hideColumns(MCP.ID_COL);
  }
  // Each card's name bigger than the numbers next to it (the rest of column A back to normal: rows move between draws).
  if (g.restyled) try {
    sh.getRange(5, 1, Math.max(sh.getLastRow() - 4, 1), 1).setFontSize(10);
    cardRows.forEach(x => sh.getRange(x, 1).setFontSize(12));
  } catch (e) { console.error('card titles: ' + errText_(e)); }
  if (!drew && same && !after) { gridAfterDone_(MC.TAB); return; }
  if (!same) {
    try { sh.setRowGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE); } catch (e) { /* قديم */ }
    ids.forEach((x, i) => {
      if (x[1] > 1 || !x[2]) return;
      let k = i + 1;
      while (k < ids.length && ids[k][1] > x[1]) k++;
      if (k > i + 1) sh.getRange(first + i + 1, 1, k - i - 1, 1).shiftRowGroupDepth(1);
    });
    if (ids.some(x => x[1] > 0)) {
      sh.collapseAllRowGroups();
      ids.forEach((x, i) => { if (open.has(x[0]) && x[2]) { try { sh.getRowGroup(first + i + 1, x[1] + 1).expand(); } catch (e) { /* اتغير */ } } });
    }
    props.setProperty(MC.GROUPS, JSON.stringify({ sig: sig, first: first, ids: ids }));
  }
  // The ➕ boxes (every campaign / ad set / ad row) and the ON / OFF boxes (where Meta / TikTok gave the row's status): a
  // checkbox rule on those cells and none on the others, one call per column for the whole table (a call per row was the
  // slowest part of the drawing: hundreds of rows). The values are the grid's (➕ unticked, ON / OFF the status).
  if (sh.getMaxRows() >= first) {
    const box = SpreadsheetApp.newDataValidation().requireCheckbox().build(), n = sh.getMaxRows() - first + 1, task = new Set(tasks.map(t => t.row));
    const col = has => Array.from({ length: n }, (_, i) => [has(first + i) ? box : null]);
    sh.getRange(first, MCP.TASK_COL, n, 1).setDataValidations(col(row => task.has(row)));
    sh.getRange(first, MCP.TOGGLE_COL, n, 1).setDataValidations(col(row => !!(toggles[row] && toggles[row].status)));
  }
  sh.getRange(3, 1, 1, W).setWrap(true);
  // Freezing the first 4 columns fails while a title merged across the whole width crosses them: then nothing is frozen.
  try { sh.setFrozenColumns(MCP.NAME_COL); } catch (e) { /* عنوان مدموج على العرض كله */ }
  gridAfterDone_(MC.TAB);
}

/*
 * B2 changed: every number of the new period is in the hidden cache tab (drawn with the tab), so it's written right away,
 * a few ranges and no reads from Meta or the big tabs (the edit trigger has 30 seconds). false = the cache isn't for the
 * tab as it is now (a new day, or the rows changed since): then the tab is drawn from zero.
 */
function mcApplyPeriod_() {
  const props = PropertiesService.getDocumentProperties(), sh = ss_().getSheetByName(MC.TAB), csh = ss_().getSheetByName(MCP.CTAB);
  let meta = null, grp = null;
  try { meta = JSON.parse(props.getProperty(MCP.CACHE) || 'null'); grp = JSON.parse(props.getProperty(MC.GROUPS) || 'null'); } catch (e) { return false; }
  const pi = MCP.PERIODS.indexOf(mcChoice_());
  if (!sh || !csh || !meta || !grp || meta.sig !== grp.sig || meta.day !== todayKey_() || pi < 0 || csh.getLastRow() < 2) return false;
  const all = csh.getRange(2, 1, csh.getLastRow() - 1, MCP_CACHE_HEADERS.length).getValues().filter(x => x[0] !== '' && Number(x[0]) === pi);
  const notes = all.filter(x => x[2] === 'note'), rows = all.filter(x => x[2] !== 'note')
    .map(x => ({ r: Number(x[1]), c: Number(x[2]), cells: JSON.parse(String(x[3])) })).sort((a, b) => a.r - b.r);
  if (!rows.length) return false;
  for (let i = 0; i < rows.length;) {
    let k = i + 1;
    while (k < rows.length && rows[k].r === rows[k - 1].r + 1 && rows[k].c === rows[i].c && rows[k].cells.length === rows[i].cells.length) k++;
    const block = rows.slice(i, k), pick = j => block.map(x => x.cells.map(y => y[j]));
    sh.getRange(block[0].r, block[0].c, block.length, block[0].cells.length).setNumberFormats(pick(1)).setValues(pick(0))
      .setBackgrounds(pick(2)).setFontColors(pick(3)).setFontWeights(pick(4));
    i = k;
  }
  // The notes of this period, on each row's تعادل ROAS to بعد المصاريف الثابتة (a cache of 1.105 and before: تعادل ROAS only).
  if (notes.length) {
    try {
      const w = MCP.NOTE_TO - MCP.NOTE_FROM + 1, rs = notes.map(x => Number(x[1])), lo = Math.min.apply(null, rs), hi = Math.max.apply(null, rs);
      const col = Array.from({ length: hi - lo + 1 }, () => new Array(w).fill(''));
      notes.forEach(x => {
        let a = null;
        try { a = JSON.parse(String(x[3] || '')); } catch (e) { a = null; }
        if (!Array.isArray(a)) a = [String(x[3] || '')];
        col[Number(x[1]) - lo] = Array.from({ length: w }, (_, i) => String(a[i] || ''));
      });
      sh.getRange(lo, MCP.NOTE_FROM, col.length, w).setNotes(col);
    } catch (e) { console.error('be notes: ' + errText_(e)); }
  }
  gridReset_(MC.TAB); // the next draw writes the whole page again
  return true;
}

/*
 * EXT.edit: the period in B2 shows at once, every number of it (Hook rate, frequency and cost per content view too), from
 * the cache of the last drawing (mcApplyPeriod_), else the tab is drawn again; ➕ next to a row makes it a task in Actions
 * (what to do and the campaign, the campaign and the metric to optimize filled in).
 */
function mcEdit_(name, a1) {
  if (name !== MC.TAB) return;
  if (a1 === 'B2') { if (!mcApplyPeriod_()) writeMetaCamps_(); return; }
  const m = String(a1).match(/^([A-Z]+)(\d+)$/);
  if (!m || m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) !== MCP.TASK_COL) return;
  const sh = tab_(MC.TAB), row = Number(m[2]);
  if (sh.getRange(row, MCP.TASK_COL).getValue() !== true) return;
  let rows = [];
  try { rows = JSON.parse(propGetBig_(MCP.ROWS) || '[]'); } catch (e) { rows = []; }
  const t = rows.find(x => x.row === row);
  if (!t) return;
  anaAddTask_([t.text, ANA.PRI[t.pri] || ANA.PRI[3], ANA.STATUS[0], todayKey_(), t.note || '', t.camp || '', '', t.opt || '']);
  sh.getRange(row, MCP.NAME_COL, 1, MCP.TASK_COL - MCP.NAME_COL).setBackground('#e5e7eb');
}

/* A row's group depth (how many + / − it's inside), 0 when it can't be read. */
function mcDepth_(sh, row) { try { return sh.getRowGroupDepth(row) || 0; } catch (e) { return 0; } }

/*
 * The + / − on the sheet are what the table needs: the header and every campaign at depth 0, an ad set at 1, an ad at 2,
 * nothing under the table. Checked on a few rows (the header, the first row of each depth, the last row and the one after).
 */
function mcGroupsOk_(sh, head, first, ids) {
  const want = [[head, 0]], seen = {};
  ids.forEach((x, i) => { if (!seen[x[1]]) { seen[x[1]] = 1; want.push([first + i, x[1]]); } });
  if (ids.length) want.push([first + ids.length - 1, ids[ids.length - 1][1]]);
  if (first + ids.length <= sh.getMaxRows()) want.push([first + ids.length, 0]);
  return want.every(x => mcDepth_(sh, x[0]) === x[1]);
}

/* Takes off every group that touches the rows above the table (the rows from the table down are deleted, groups and all). */
function mcUngroupAbove_(sh, first) {
  for (let r = 1; r < first && r <= sh.getMaxRows(); r++) {
    for (let d = mcDepth_(sh, r), n = 0; d > 0 && n < 8; d = mcDepth_(sh, r), n++) {
      try { sh.getRowGroup(r, d).remove(); } catch (e) { break; }
    }
  }
}
