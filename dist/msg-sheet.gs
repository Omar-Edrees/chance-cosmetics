/*
 * ملف متجمّع تلقائيًا من msg-sheet/src — ماتعدلش فيه.
 * عدّل في الملفات الأصلية وشغّل: npm run build
 */

/* ======== 00_config.gs ======== */
/*
 * Chance — Messages Tracking sheet.
 * Messages campaigns (Meta, read-only) + manual Shopify orders (draft orders, read from the Shopify Flow sheet) + the
 * moderators' sheet (where each manual order came from: ad ID, ad code, source). Nothing is ever written to Meta or Shopify.
 */
const MSG = {
  VERSION: '1.4.1',
  TZ: 'Africa/Cairo',
  SLOW_AFTER_MS: 270000, // past this, an update leaves Monthly Plan and Msg Analysis to the next one
  WINDOW: 35, // days of Meta numbers and orders kept: covers "this month" and the last 30 days
  T: {
    CAMPS: 'Msg Campaigns', REVIEW: 'Order Review', PLAN: 'Monthly Plan', ANALYSIS: 'Msg Analysis', ORDERS: 'Manual Orders',
    SETTINGS: 'Settings', RAW: 'Meta Raw', ENT: 'Meta Entities', IDS: 'ID Map', LOG: 'Review Log'
  },
  MSG_ACTION: 'onsite_conversion.messaging_conversation_started_7d',
  PERIODS: ['Today', 'Yesterday', 'Last 3 days', 'Last 7 days', 'Last 14 days', 'This month'],
  SRC: {
    MSG: 'Msg campaign', CONV: 'Conversion ad', ORG: 'Organic', WEB: 'Website', FOLLOW: 'Follow-up / Upsell',
    PEND: 'Pending review', NOMOD: 'Not in mod sheet', OTHER: 'Other'
  },
  C: {
    DARK: '#1f2937', SEC: '#1d4ed8', CONV: '#0f766e', GRAYSEC: '#6b7280', TH: '#374151', LAB: '#f3f4f6', YEL: '#fff2cc',
    NEWTAG: '#fbbc04', GREEN: '#d9ead3', RED: '#f4cccc', BLUE: '#e8f0fe', TOT: '#e8eefc', NOTE: '#f8f9fa', HINT: '#fffbeb',
    MUTED: '#6b7280', LINK: '#174ea6', SHOP: '#1d4ed8', MOD: '#7c3aed', FINAL: '#137333'
  },
  NF: { MONEY: '#,##0', COST: '#,##0.00', PCT: '0.0%', INT: '0', RATIO: '0.00' }
};

/* [key, default, what it is]. The Settings tab is the place to change them. */
const MSG_SETTINGS = [
  ['mod.sheet_url', 'https://docs.google.com/spreadsheets/d/15sZE1_MONGOabmEpYzMcGITEYsBLIARYOad3Xy3so4M/edit', 'لينك شيت المودريتورز (new mod version)'],
  ['mod.tab', 'Sheet1', 'اسم التاب اللي فيه الأوردرات في شيت المودريتورز'],
  ['flow.sheet_url', 'https://docs.google.com/spreadsheets/d/15rkiOnnON-nobcGxq1ct5tHnocrvS79f454xkQQg6Ys/edit', 'شيت أوردرات شوبيفاي اللي Shopify Flow بيكتب فيه'],
  ['flow.tab', 'orders', 'اسم تاب الأوردرات في شيت Shopify Flow (لو مش موجود بياخد أول تاب)'],
  ['meta.msg_accounts', '1354948596094660', 'حسابات Meta اللي فيها كامبينات المسجات (مفصولة بفاصلة)'],
  ['meta.sales_accounts', '508335131173392,299886782679777,1980884485605243,3598851563712094,1443770363884823',
    'حسابات البيع (إعلانات الكونفرجن) اللي بتجيب مسجات برضه'],
  ['meta.api_version', 'v26.0', 'نسخة Graph API'],
  ['ads.sheet_url', 'https://docs.google.com/spreadsheets/d/1Atn6hJR0Hj97URPzy56kpZQMquLL2qS6b9Tpv9qmjiU/edit',
    'شيت الإعلانات (chance ads daily reporting): منه حالة كل أوردر من شوبيفاي (اتسلم، اتلغى، رجع) والإجمالي بعد التعديل'],
  ['ads.status_tab', 'Order Status', 'التاب المخفي في شيت الإعلانات اللي فيه حالة الأوردرات من شوبيفاي']
];

/* Settings: key in A, value in B. Read once per run. */
let CFG_ = null;
function cfg_() {
  if (CFG_) return CFG_;
  const out = {};
  MSG_SETTINGS.forEach(s => { out[s[0]] = s[1]; });
  const sh = SpreadsheetApp.getActive().getSheetByName(MSG.T.SETTINGS);
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => {
      const k = String(r[0] || '').trim();
      if (k && String(r[1]).trim() !== '') out[k] = String(r[1]).trim();
    });
  }
  CFG_ = out;
  return out;
}
function cfgStr_(k) { return String(cfg_()[k] === undefined ? '' : cfg_()[k]).trim(); }
function cfgList_(k) { return cfgStr_(k).split(/[,\s]+/).map(x => x.replace(/^act_/i, '').trim()).filter(x => /^\d+$/.test(x)); }
function msgAccounts_() { return cfgList_('meta.msg_accounts'); }
function salesAccounts_() { return cfgList_('meta.sales_accounts').filter(a => msgAccounts_().indexOf(a) < 0); }
/* 'msg' for a messages account, 'sales' for any other one. */
function accountKind_(acc) { return msgAccounts_().indexOf(String(acc).replace(/^act_/, '')) >= 0 ? 'msg' : 'sales'; }

/* The Settings tab: what's missing is added with its default, what's there is kept. */
function ensureSettings_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(MSG.T.SETTINGS);
  if (!sh) sh = ss.insertSheet(MSG.T.SETTINGS);
  const last = sh.getLastRow();
  const have = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).trim()) : [];
  if (last < 1 || String(sh.getRange(1, 1).getValue()) !== 'Key') {
    sh.getRange(1, 1, 1, 3).setValues([['Key', 'Value', 'What it is']]).setFontWeight('bold').setBackground(MSG.C.DARK).setFontColor('#ffffff');
  }
  const add = MSG_SETTINGS.filter(s => have.indexOf(s[0]) < 0).map(s => [s[0], s[1], s[2]]);
  fixAccountCells_(sh);
  // values are text: a list of accounts with commas typed in a number cell becomes one huge number (1.3.1)
  sh.getRange(2, 2, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
  if (add.length) sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, add.length, 3).setValues(add);
  CFG_ = null;
  return sh;
}

/*
 * An accounts list that Sheets turned into a number or into a number's text (5.08335131173392e+77, 1.35495E+15,
 * 508,335,131,...): written back as text. A whole account number is kept; anything that isn't a list of account IDs
 * (10 to 20 digits each) goes back to its default. 1.3.2: also the text forms, read before the column becomes text.
 */
function fixAccountCells_(sh) {
  const n = sh.getLastRow();
  if (n < 2) return;
  sh.getRange(2, 1, n - 1, 2).getValues().forEach((r, i) => {
    const k = String(r[0]).trim(), def = MSG_SETTINGS.filter(x => x[0] === k)[0];
    if (!def || !/^meta\..*accounts$/.test(k)) return;
    const v = r[1];
    let good = '';
    if (typeof v === 'number') good = Number.isSafeInteger(v) && v >= 1e9 ? String(v) : '';
    else {
      const t = String(v).trim(), parts = t.split(/[,\s]+/).map(x => x.replace(/^act_/i, '')).filter(Boolean);
      if (t === '' || (parts.length && parts.every(x => /^\d{10,20}$/.test(x)))) return; // already right (or empty)
    }
    sh.getRange(i + 2, 2).setNumberFormat('@').setValue(good || def[1]);
  });
}

/* ======== 01_core.gs ======== */
/* General helpers: dates (Cairo), tabs, numbers, and the grid writer every view uses. */

function ss_() { return SpreadsheetApp.getActive(); }
function docProps_() { return PropertiesService.getDocumentProperties(); }

/* Dates are keys 'yyyy-MM-dd' in Cairo time. */
function fmt_(d, pattern) { return Utilities.formatDate(d, MSG.TZ, pattern); }
function todayKey_() { return fmt_(new Date(), 'yyyy-MM-dd'); }
function nowText_() { return fmt_(new Date(), 'dd-MMM HH:mm'); }
function keyToDate_(k) { const p = String(k).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)); }
function shiftKey_(k, n) { return Utilities.formatDate(new Date(keyToDate_(k).getTime() + n * 86400000), 'UTC', 'yyyy-MM-dd'); }
function daysBetween_(a, b) { return Math.round((keyToDate_(b).getTime() - keyToDate_(a).getTime()) / 86400000); }
function monthStart_(k) { return String(k).slice(0, 8) + '01'; }
function daysInMonth_(k) { const p = String(k).split('-').map(Number); return new Date(Date.UTC(p[0], p[1], 0)).getUTCDate(); }
function shortDate_(k) { return k ? Utilities.formatDate(keyToDate_(k), 'UTC', 'dd-MMM') : ''; }
/* A cell or an ISO text → Cairo key. Dates typed as text in the moderators' sheet are month/day/year. */
function anyToKey_(v) {
  if (v instanceof Date) return fmt_(v, 'yyyy-MM-dd');
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return fmt_(new Date(s), 'yyyy-MM-dd');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
  return '';
}

function num_(v) { const n = Number(String(v === null || v === undefined ? '' : v).replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : 0; }
function div_(a, b) { return b ? a / b : ''; }
function errText_(e) { return String(e && e.message ? e.message : e).slice(0, 300); }

/* The period picked in Msg Campaigns → [from, to] keys. "Last N days" = today and the N-1 days before. */
function periodRange_(p, today) {
  switch (String(p || '').trim()) {
    case 'Today': return [today, today];
    case 'Yesterday': return [shiftKey_(today, -1), shiftKey_(today, -1)];
    case 'Last 3 days': return [shiftKey_(today, -2), today];
    case 'Last 7 days': return [shiftKey_(today, -6), today];
    case 'Last 14 days': return [shiftKey_(today, -13), today];
    default: return [monthStart_(today), today];
  }
}

function ensureTab_(name, headers, hidden) {
  let sh = ss_().getSheetByName(name);
  if (!sh) {
    sh = ss_().insertSheet(name);
    if (hidden) sh.hideSheet();
  }
  // the last header too: a column added to a data tab (Meta Entities' End, 1.4.0) gets its name in a sheet made before
  if (headers && (String(sh.getRange(1, 1).getValue()) !== headers[0] || sh.getMaxColumns() < headers.length
    || String(sh.getRange(1, headers.length).getValue()) !== headers[headers.length - 1])) {
    if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground(MSG.C.DARK).setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}
function readRows_(name, cols) {
  const sh = ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, cols).getValues().filter(r => r.some(v => v !== '' && v !== null));
}
/*
 * Replaces all data rows of a data tab (row 2 down). Every cell is written as text (@): Meta IDs have 17+ digits and a
 * number cell would round them.
 */
function writeRows_(name, headers, rows, hidden) {
  const sh = ensureTab_(name, headers, hidden), old = sh.getLastRow();
  if (rows.length) {
    if (rows.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
    sh.getRange(2, 1, rows.length, headers.length).setNumberFormat('@').setValues(rows.map(r => r.map(v => String(v === null || v === undefined ? '' : v))));
  }
  if (old > rows.length + 1) sh.getRange(rows.length + 2, 1, old - rows.length - 1, headers.length).clearContent();
  return sh;
}

function setStatus_(k, text) { docProps_().setProperty('ST_' + k, text); }
function getStatus_(k) { return docProps_().getProperty('ST_' + k) || ''; }

/*
 * A page drawn in one go: cells with their look, merges, lists (data validation), row groups.
 * g.set(r, c, value, {bg, fc, b, nf, al, wr}); rows and columns from 1.
 */
function newGrid_(width) {
  const g = { width: width, cells: [], merges: [], dv: [], groups: [], big: [] };
  g.set = (r, c, v, st) => {
    const row = g.cells[r - 1] = g.cells[r - 1] || [];
    row[c - 1] = Object.assign({ v: v === null || v === undefined ? '' : v }, st || {});
  };
  g.fill = (r, c, n, st) => { for (let i = 0; i < n; i++) g.set(r, c + i, '', st); };
  g.merge = (r, c, rows, cols) => { if (rows > 1 || cols > 1) g.merges.push([r, c, rows, cols]); };
  g.rows = () => g.cells.length;
  return g;
}
function writeGrid_(sh, g) {
  const R = Math.max(g.rows(), 1), W = g.width, old = sh.getLastRow();
  const pick = (k, dflt) => {
    const out = [];
    for (let r = 0; r < R; r++) {
      const line = [];
      for (let c = 0; c < W; c++) { const x = (g.cells[r] || [])[c]; line.push(x && x[k] !== undefined ? x[k] : dflt); }
      out.push(line);
    }
    return out;
  };
  if (R > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), R - sh.getMaxRows());
  if (W > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  const all = sh.getRange(1, 1, Math.max(old, R), Math.max(W, sh.getLastColumn(), 1));
  all.breakApart();
  all.setDataValidation(null);
  try { sh.getRange(1, 1, sh.getMaxRows(), 1).shiftRowGroupDepth(-3); } catch (e) { /* no groups */ }
  // rows a collapsed group hid stay hidden after the group goes: everything shown first, then the new groups collapse (1.3.2)
  sh.showRows(1, sh.getMaxRows());
  if (old > R) sh.getRange(R + 1, 1, old - R, Math.max(W, sh.getLastColumn(), 1)).clear();
  const rg = sh.getRange(1, 1, R, W);
  rg.setNumberFormats(pick('nf', 'General')).setValues(pick('v', '')).setBackgrounds(pick('bg', null)).setFontColors(pick('fc', '#000000'))
    .setFontWeights(pick('b', 'normal')).setHorizontalAlignments(pick('al', 'left')).setWraps(pick('wr', false))
    .setVerticalAlignments(pick('va', 'middle'));
  g.merges.forEach(m => sh.getRange(m[0], m[1], m[2], m[3]).merge());
  g.big.forEach(x => sh.getRange(x[0], x[1], 1, x[2] || 1).setFontSize(x[3]));
  g.dv.forEach(x => {
    const b = SpreadsheetApp.newDataValidation().requireValueInList(x[2].slice(0, 500), true).setAllowInvalid(x[3] !== false);
    sh.getRange(x[0], x[1], x[4] || 1, 1).setDataValidation(b.build());
  });
  // Row groups (the + on the left): [first row, rows] at depth 1, then the deeper ones inside them.
  g.groups.slice().sort((a, b) => a[2] - b[2]).forEach(x => sh.getRange(x[0], 1, x[1], 1).shiftRowGroupDepth(1));
  if (g.groups.length) {
    const pos = SpreadsheetApp.GroupControlTogglePosition;
    if (pos) sh.setRowGroupControlPosition(pos.BEFORE);
    sh.collapseAllRowGroups();
  }
}
/* Header cell look. */
function thSt_(bg) { return { bg: bg || MSG.C.TH, fc: '#ffffff', b: 'bold', al: 'center', wr: true }; }

/* ======== 02_meta.gs ======== */
/* Meta Graph API, read-only (GET only). The token is pasted once from the menu and kept in User Properties. */

function metaToken_() {
  const t = PropertiesService.getUserProperties().getProperty('META_TOKEN');
  if (!t) throw new Error('توكن Meta مش موجود. من المنيو: 💬 Messages Sheet ← 🔑 ربط توكن Meta.');
  return t;
}
function metaUrl_(path, params) {
  const q = Object.keys(params || {}).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k]))).join('&');
  return 'https://graph.facebook.com/' + (cfgStr_('meta.api_version') || 'v26.0') + '/' + path + (q ? '?' + q : '');
}
function metaFetch_(url) {
  const token = metaToken_();
  for (let a = 0; a < 3; a++) {
    const r = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } });
    const status = r.getResponseCode();
    let p;
    try { p = JSON.parse(r.getContentText()); } catch (e) { throw new Error('Meta رجعت رد مش مفهوم (HTTP ' + status + ').'); }
    if (status >= 200 && status < 300 && !p.error) return p;
    const e = p.error || {}, retry = status === 429 || status >= 500 || [1, 2, 4, 17, 32, 613].indexOf(Number(e.code)) >= 0;
    if (retry && a < 2) { Utilities.sleep((a + 1) * 1500); continue; }
    throw new Error('Meta' + (e.code ? ' code ' + e.code : '') + ': ' + (e.error_user_msg || e.message || 'طلب فشل'));
  }
}
function metaGet_(path, params) { return metaFetch_(metaUrl_(path, params)); }
/* Every page of a list. */
function metaAll_(path, params) {
  const out = [];
  let url = metaUrl_(path, Object.assign({ limit: 500 }, params || {})), guard = 0;
  while (url && guard++ < 200) {
    const p = metaFetch_(url);
    (p.data || []).forEach(x => out.push(x));
    url = p.paging && p.paging.next ? p.paging.next : null;
  }
  if (guard >= 200) throw new Error('Meta: صفحات كتير جدًا، التحديث وقف عشان مايبقاش ناقص.');
  return out;
}
/* Messages started in an insights row. */
function msgsOf_(row) {
  const a = (row.actions || []).filter(x => x.action_type === MSG.MSG_ACTION)[0];
  return a ? num_(a.value) : 0;
}

/* Menu 🔑: paste the token. */
function msgSetToken() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('ربط توكن Meta', 'الصق الأكسس توكن بتاع الأبليكيشن (نفس اللي في شيت الإعلانات).\nبيتحفظ في حسابك بس، مش في الشيت.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const t = String(a.getResponseText() || '').trim();
  if (!t || /\s/.test(t)) { ui.alert('التوكن مش صحيح.'); return; }
  PropertiesService.getUserProperties().setProperty('META_TOKEN', t);
  try {
    const me = metaGet_('me', { fields: 'id,name' });
    ui.alert('تمام ✓ التوكن شغال (' + (me.name || me.id) + '). شغّل 🔄 تحديث دلوقتي.');
  } catch (e) { ui.alert('التوكن اتحفظ بس Meta رفضته: ' + errText_(e)); }
}

/* ======== 03_meta_sync.gs ======== */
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

/* ======== 04_orders.gs ======== */
/*
 * Manual orders = Shopify draft orders (from the Shopify Flow sheet: number, time, products, total) joined by order
 * number to the moderators' sheet (Ref: platform, source, moderator, ad ID, ad code, delivery status).
 * A Ref in the moderators' sheet that the Flow sheet doesn't have yet is kept from the moderators' sheet alone.
 * The website's COD form makes draft orders too: those have an "Order Referrer" (the form writes where the visit came
 * from) and the moderators don't log them, so a draft with a referrer that isn't in the moderators' sheet is a website
 * order, not a manual one, and is left out.
 * Where each order stands (delivered, cancelled, returned) and a delivered order's amount after its edits come from
 * Shopify, through the ads sheet's hidden tab "Order Status" (the ads sheet is connected to the Shopify app).
 */
const FLOW_COLS = { num: ['Order Number', 'Name'], created: ['Created At'], products: ['Products', 'Product Name'],
  total: ['Total Price', 'Order Total Cost', 'Total'], source: ['Source Name'], id: ['Order ID'], referrer: ['Order Referrer'] };
const MOD_COLS = { date: ['Date'], ref: ['Ref'], total: ['Total'], platform: ['Platform'], source: ['Source of Order'],
  mod: ['Moderation'], status: ['delivery staut', 'delivery status', 'Status'], ids: ['Ad. ID', 'Ad ID'], code: ['كود الإعلان', 'Ad Code'] };

function sheetIdFromUrl_(url) { const m = String(url || '').match(/\/d\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : String(url || '').trim(); }
function openTab_(url, tab) {
  const ss = SpreadsheetApp.openById(sheetIdFromUrl_(url));
  return ss.getSheetByName(tab) || ss.getSheets()[0];
}
function colsOf_(head, spec) {
  const h = head.map(x => String(x).trim().toLowerCase().replace(/\s+/g, ' '));
  const out = {};
  Object.keys(spec).forEach(k => {
    out[k] = -1;
    spec[k].some(alt => { const i = h.indexOf(alt.toLowerCase()); if (i >= 0) { out[k] = i; return true; } return false; });
  });
  return out;
}
/* The last `max` rows of a tab as displayed text (IDs stay whole), with its header row. */
function tailRows_(sh, max) {
  const last = sh.getLastRow(), W = Math.max(sh.getLastColumn(), 1);
  const head = sh.getRange(1, 1, 1, W).getDisplayValues()[0];
  if (last < 2) return { head: head, rows: [] };
  const from = Math.max(2, last - max + 1);
  return { head: head, rows: sh.getRange(from, 1, last - from + 1, W).getDisplayValues() };
}
function refOf_(v) { const m = String(v || '').match(/\d{3,}/); return m ? m[0] : ''; }

/* Draft orders of the Flow sheet since `since`: [{ref, created (Date), key, products, total}]. */
function readFlow_(since) {
  const t = tailRows_(openTab_(cfgStr_('flow.sheet_url'), cfgStr_('flow.tab')), 9000), c = colsOf_(t.head, FLOW_COLS);
  if (c.num < 0 || c.created < 0) throw new Error('شيت Shopify Flow: مش لاقي عمود Order Number أو Created At.');
  const out = [];
  t.rows.forEach(r => {
    if (c.source >= 0 && !/draft/i.test(r[c.source])) return;
    const iso = String(r[c.created]).trim(), d = new Date(iso), key = anyToKey_(iso);
    if (!key || key < since || isNaN(d.getTime())) return;
    const ref = c.referrer >= 0 ? String(r[c.referrer]).trim() : '';
    out.push({ ref: refOf_(r[c.num]), created: d, key: key, id: c.id >= 0 ? String(r[c.id]).trim() : '',
      referrer: ref === '(blank)' ? '' : ref,
      products: c.products >= 0 ? String(r[c.products]).trim() : '', total: c.total >= 0 ? num_(r[c.total]) : 0 });
  });
  return out.filter(o => o.ref);
}

/* The moderators' sheet: ref → row. */
function readMod_() {
  const t = tailRows_(openTab_(cfgStr_('mod.sheet_url'), cfgStr_('mod.tab')), 4000), c = colsOf_(t.head, MOD_COLS);
  if (c.ref < 0) throw new Error('شيت المودريتورز: مش لاقي عمود Ref.');
  const get = (r, k) => (c[k] >= 0 ? String(r[c[k]] || '').trim() : '');
  const out = {};
  t.rows.forEach(r => {
    const ref = refOf_(get(r, 'ref'));
    if (!ref) return;
    out[ref] = { ref: ref, key: anyToKey_(get(r, 'date')), total: num_(get(r, 'total')), platform: get(r, 'platform'),
      source: get(r, 'source'), moderator: get(r, 'mod').split('-')[0].trim(), status: get(r, 'status'),
      ids: get(r, 'ids'), code: get(r, 'code') };
  });
  return out;
}

/* Flow draft orders + moderators' rows → one list, newest first. out.web = the COD form's drafts left out. */
function joinOrders_(flow, mod, since) {
  const seen = {}, out = [];
  out.web = 0;
  flow.forEach(f => {
    const m = mod[f.ref];
    seen[f.ref] = true;
    if (f.referrer && !m) { out.web++; return; }
    out.push(orderFrom_(f, m));
  });
  Object.keys(mod).forEach(ref => {
    const m = mod[ref];
    if (seen[ref] || !m.key || m.key < since) return;
    out.push(orderFrom_(null, m));
  });
  return out.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : (b.time || 0) - (a.time || 0) || num_(b.ref) - num_(a.ref)));
}
function orderFrom_(f, m) {
  return {
    ref: (f || m).ref, id: f ? f.id : '', key: f ? f.key : m.key, time: f ? f.created.getTime() : 0,
    when: f ? fmt_(f.created, 'dd-MMM HH:mm') : shortDate_(m.key),
    products: f ? f.products : '', total: f && f.total ? f.total : (m ? m.total : 0), inMod: !!m,
    platform: m ? m.platform : '', modSource: m ? m.source : '', moderator: m ? m.moderator : '', status: m ? m.status : '',
    ids: m ? m.ids : '', code: m ? m.code : '', cancelled: !!(m && /cancel|الغاء|إلغاء|ملغ/i.test(m.status))
  };
}

/*
 * Shopify's word on each order, from the ads sheet's "Order Status" tab: Order ID → {code, revenue}.
 * code: C = cancelled before shipping, R = shipped and came back, D = delivered and paid, S = shipped, P = not shipped yet.
 * revenue: a delivered order's amount now, only when it differs from the order's total (an edit or a refund).
 * fresh = the tab changed in the last 12 hours (the ads sheet is still reading Shopify).
 */
const SHOP_CODES = { C: 'Cancelled', R: 'Returned', D: 'Delivered', S: 'Shipped', P: 'Not shipped' };
function readShopStatus_() {
  const ss = SpreadsheetApp.openById(sheetIdFromUrl_(cfgStr_('ads.sheet_url'))), sh = ss.getSheetByName(cfgStr_('ads.status_tab'));
  if (!sh) throw new Error('شيت الإعلانات: مش لاقي تاب ' + cfgStr_('ads.status_tab') + ' (الشيت لازم يكون مربوط بأبليكيشن شوبيفاي).');
  const map = {}, last = sh.getLastRow();
  let newest = '';
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 5).getValues().forEach(r => {
      const id = String(r[0]).trim(), code = String(r[3]).trim();
      if (!id || !SHOP_CODES[code]) return;
      map[id] = { code: code, revenue: r[4] === '' || r[4] === null ? null : num_(r[4]) };
      const up = r[2] instanceof Date ? r[2].toISOString() : String(r[2]);
      if (up > newest) newest = up;
    });
  }
  const t = newest ? new Date(newest).getTime() : NaN;
  return { map: map, n: Object.keys(map).length, fresh: isFinite(t) && Date.now() - t < 12 * 3600000 };
}
/*
 * Each order gets: shop (the code, or '' when Shopify's word isn't there), status (Shopify's, else the moderators'),
 * cancelled, delivered, returned, revDelivered (what a delivered order brought), gone (deleted from Shopify).
 * An order Shopify doesn't have, made more than 2 days ago while the ads sheet is reading Shopify, was deleted there.
 */
function applyShopStatus_(orders, st) {
  const old = shiftKey_(todayKey_(), -2);
  let found = 0;
  orders.forEach(o => {
    const s = st && o.id ? st.map[o.id] : null;
    o.shop = s ? s.code : '';
    o.gone = !s && !!st && st.fresh && st.n > 0 && !!o.id && o.key < old;
    if (s) {
      found++;
      o.status = SHOP_CODES[s.code];
      o.cancelled = s.code === 'C';
    } else if (o.gone) {
      o.status = 'Deleted in Shopify';
      o.cancelled = true;
    }
    o.delivered = s ? s.code === 'D' : false;
    o.returned = s ? s.code === 'R' : false;
    o.revDelivered = o.delivered ? (s.revenue === null ? num_(o.total) : s.revenue) : 0;
  });
  return found;
}

/* ======== 05_attrib.gs ======== */
/*
 * Where each manual order came from, in this order:
 *   1) the moderator's decision in Order Review (kept in the hidden tab Review Log);
 *   2) an ID in the moderators' "Ad. ID" column: ad, ad set or campaign ID, any of them is enough;
 *   3) the ad code ("كود الإعلان", e.g. M4 / BB1 / CS1) = the code at the end of the ad's name in Meta;
 *   4) the source the moderator picked: Message from client = Organic, Site = Website, follow up / Upsell = Follow-up.
 * An order from an ad with no ID or code is "Pending review", with a suggested campaign for the moderator to confirm.
 */
const STOP_WORDS = ['sheglam', 'shein', 'messages', 'message', 'massages', 'msg', 'camp', 'abo', 'cbo', 'testing', 'test',
  'sales', 'scaling', 'scailing', 'the', 'and', 'for', 'with', 'page', 'new', 'offer', 'catalog', 'all', 'product', 'products',
  'broad', 'copy', 'pcs', 'set', 'pen', 'lab', 'dpa', 'proven', 'videos', 'interests', 'retargeting'];

function toks_(s) {
  const out = [];
  String(s || '').toLowerCase().replace(/\bx\d+\b/g, ' ').replace(/[^a-z0-9؀-ۿ]+/g, ' ').split(' ').forEach(w => {
    if (w.length >= 3 && STOP_WORDS.indexOf(w) < 0 && !/^\d+$/.test(w) && out.indexOf(w) < 0) out.push(w);
  });
  return out;
}

/* The moderator's "Source of Order" → 'ad' or a final source. */
function modSourceKind_(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (/^ads?$/i.test(t) || /إعلان|اعلان/.test(t)) return 'ad';
  if (/message|msg|رسال|مسج/i.test(t)) return MSG.SRC.ORG;
  if (/^sit|site|موقع/i.test(t)) return MSG.SRC.WEB;
  if (/follow|upsell|after|متابع/i.test(t)) return MSG.SRC.FOLLOW;
  return MSG.SRC.OTHER;
}

/* Lookups built once: ads by code, campaigns spending per day. */
function attribIndex_(md) {
  const byCode = {}, day = {}, adDay = {};
  md.ent.forEach(e => { if (e.level === 'ad' && e.code) (byCode[e.code] = byCode[e.code] || []).push(e); });
  md.raw.forEach(r => {
    if (!(r.spend > 0 || r.msgs > 0)) return;
    if (r.ad_id) adDay[r.ad_id + '|' + r.date] = true;
    const d = day[r.date] = day[r.date] || {}, x = d[r.campaign_id] = d[r.campaign_id] || { id: r.campaign_id, kind: r.kind, spend: 0, msgs: 0 };
    x.spend += r.spend; x.msgs += r.msgs;
  });
  return { byCode: byCode, day: day, adDay: adDay };
}
function campaignName_(md, id) { const e = md.byId[id]; return e ? e.name : id; }
function kindOf_(md, campaignId, account) {
  const e = md.byId[campaignId];
  if (e && e.kind) return e.kind;
  return account ? accountKind_(account) : 'sales';
}
function campaignLabel_(md, id) { return campaignName_(md, id) + '  ·  ' + id; }

/* o (from joinOrders_) gets: final, campaign_id, adset_id, ad_id, adCode, how, and for a pending one a suggestion. */
function attribute_(o, md, idx, log) {
  Object.assign(o, { final: '', campaign_id: '', adset_id: '', ad_id: '', adCode: '', how: '', sugg: null, kind: '' });
  const dec = log[o.ref];
  if (dec) {
    o.how = 'review';
    if (dec.campaign_id) return setCampaign_(o, md, dec.campaign_id);
    o.final = dec.source || MSG.SRC.OTHER;
    return o;
  }
  let reason = '';
  const ids = String(o.ids || '').match(/\d{12,20}/g) || [];
  if (ids.length) {
    const found = ids.map(id => md.byId[id]).filter(Boolean)
      .sort((a, b) => ['ad', 'adset', 'campaign'].indexOf(a.level) - ['ad', 'adset', 'campaign'].indexOf(b.level))[0];
    if (found) {
      o.how = 'id';
      setCampaign_(o, md, found.campaign_id, found.account);
      if (found.level !== 'campaign') o.adset_id = found.adset_id;
      if (found.level === 'ad') { o.ad_id = found.id; o.adCode = found.code; }
      return o;
    }
    reason = 'الـ ID اللي في شيت المودريتورز مش لاقيه في Meta. ';
  }
  const code = normCode_(o.code);
  let only = null;
  if (code) {
    const ads = idx.byCode[code] || [];
    if (ads.length) {
      let camps = unique_(ads.map(a => a.campaign_id));
      if (camps.length > 1) {
        const spent = camps.filter(c => (idx.day[o.key] || {})[c] || (idx.day[shiftKey_(o.key, -1)] || {})[c]);
        if (spent.length) camps = spent;
      }
      if (camps.length === 1) {
        const mine = ads.filter(a => a.campaign_id === camps[0]);
        o.how = 'code';
        setCampaign_(o, md, camps[0], mine[0].account);
        o.adCode = code;
        const sets = unique_(mine.map(a => a.adset_id));
        if (sets.length === 1) o.adset_id = sets[0];
        if (mine.length === 1) o.ad_id = mine[0].id;
        else {
          // the same creative in several ad sets: the one that spent on the order's day
          const ran = mine.filter(a => idx.adDay[a.id + '|' + o.key]);
          if (ran.length === 1) { o.ad_id = ran[0].id; o.adset_id = ran[0].adset_id; }
        }
        return o;
      }
      only = camps;
      reason += 'الكود ' + code + ' في أكتر من كامبين. ';
    } else reason += 'الكود ' + code + ' مش موجود في أسماء الإعلانات. ';
  }
  const k = modSourceKind_(o.modSource);
  if (k && k !== 'ad' && !ids.length && !code) { o.final = k; return o; }
  // not logged by the moderators at all: still goes to Order Review with a suggestion
  o.final = o.inMod ? MSG.SRC.PEND : MSG.SRC.NOMOD;
  o.sugg = suggest_(o, md, idx, only, reason);
  return o;
}
function setCampaign_(o, md, campaignId, account) {
  o.campaign_id = String(campaignId);
  o.kind = kindOf_(md, o.campaign_id, account);
  o.final = o.kind === 'msg' ? MSG.SRC.MSG : MSG.SRC.CONV;
  return o;
}
/* Orders the moderators still have to confirm in Order Review. */
function needsReview_(o) { return (o.final === MSG.SRC.PEND || o.final === MSG.SRC.NOMOD) && !o.cancelled; }
function unique_(a) { return a.filter((x, i) => x && a.indexOf(x) === i); }

/*
 * A campaign for a pending order: the campaigns that spent on the order's day (or the day before) whose name shares
 * words with the order's products. HIGH: one campaign, 2+ words. MEDIUM: a tie or one word. LOW: no match → the
 * messages campaign with the most messages that day.
 */
function suggest_(o, md, idx, only, reason) {
  const cand = {};
  [o.key, shiftKey_(o.key, -1)].forEach(d => Object.keys(idx.day[d] || {}).forEach(id => {
    const x = idx.day[d][id];
    const c = cand[id] = cand[id] || { id: id, kind: x.kind, msgs: 0 };
    c.msgs += x.msgs;
  }));
  let list = Object.keys(cand).map(k => cand[k]);
  if (only && only.length) list = only.map(id => cand[id] || { id: id, kind: kindOf_(md, id), msgs: 0 });
  const want = toks_(o.products);
  list.forEach(c => { const t = toks_(campaignName_(md, c.id)); c.score = want.filter(w => t.indexOf(w) >= 0).length; });
  const best = Math.max.apply(null, list.map(c => c.score).concat([0]));
  const top = list.filter(c => c.score === best && best > 0).sort((a, b) => (a.kind === b.kind ? b.msgs - a.msgs : a.kind === 'msg' ? -1 : 1));
  let pick, conf, why;
  if (top.length === 1 && best >= 2) { pick = top[0]; conf = 'HIGH'; why = 'نفس المنتج، والكامبين صرفت يوم الأوردر'; }
  else if (top.length) {
    pick = top[0]; conf = 'MEDIUM';
    why = top.length > 1 ? 'المنتج في ' + top.length + ' كامبينات: اتأكد من الصح' : 'كلمة من اسم المنتج في اسم الكامبين';
  } else {
    pick = list.filter(c => c.kind === 'msg').sort((a, b) => b.msgs - a.msgs)[0] || null;
    conf = 'LOW';
    why = pick ? 'مفيش كامبين على المنتج ده، دي أكتر كامبين مسجات يومها' : 'مفيش كامبين صرفت يوم الأوردر';
  }
  return pick ? { campaign_id: pick.id, kind: pick.kind, name: campaignName_(md, pick.id), conf: conf, why: reason + why }
    : { campaign_id: '', kind: '', name: '', conf: conf, why: reason + why };
}

/* ======== 06_review.gs ======== */
/*
 * Order Review (for the moderators) and Manual Orders (every manual order with its final source).
 * A moderator's ✅ / ❌ + Correct Source in Order Review is saved to the hidden tab Review Log at the next update, and the
 * order leaves the list. Review Log is the record: the decision there wins over everything else.
 */
const LOG_HEAD = ['Order #', 'Decision', 'Source', 'Campaign ID', 'Note', 'At'];
const REVIEW = { DAYS: 7, FIRST: 6, W: 14, SUGG_COL: 14, RIGHT: ['✅', '❌'], OTHERS: ['Organic', 'Website', 'Follow-up / Upsell', 'Not sure'] }; // = MSG.SRC names
const ORDERS_FIRST = 4;
const ORDERS_HEAD = ['Order #', 'Created', 'Status', 'Platform', 'Products', 'Total', 'Mod Source', 'Ad ID / Code (Mod)', 'Final Source',
  'Ad Code', 'Ad ID', 'Campaign ID', 'Date', 'Ad set ID', 'Suggested Campaign ID', 'Cancelled', 'Kind', 'Moderator', 'Shop Code', 'Delivered',
  'Delivered Revenue'];
const ORDERS_SHOWN = 12;

function readLog_() {
  const out = {};
  readRows_(MSG.T.LOG, LOG_HEAD.length).forEach(r => {
    out[refOf_(r[0])] = { decision: String(r[1]), source: String(r[2]), campaign_id: String(r[3]).replace(/\D/g, ''), note: String(r[4]), at: anyToKey_(r[5]) };
  });
  return out;
}

/* Decisions typed in Order Review → Review Log. Returns how many were saved. */
function harvestReview_() {
  const sh = ss_().getSheetByName(MSG.T.REVIEW);
  if (!sh || sh.getLastRow() < REVIEW.FIRST) return 0;
  const rows = sh.getRange(REVIEW.FIRST, 1, sh.getLastRow() - REVIEW.FIRST + 1, REVIEW.W).getDisplayValues();
  const log = readLog_(), add = [];
  rows.forEach(r => {
    const ref = refOf_(r[0]), right = String(r[9]).trim(), correct = String(r[10]).trim(), note = String(r[11]).trim();
    if (!ref || log[ref]) return;
    let source = '', cid = '';
    if (right === '✅') {
      cid = String(r[REVIEW.SUGG_COL - 1]).replace(/\D/g, '');
      if (!cid) source = String(r[7]).split('\n')[0].trim();
    } else if (right === '❌' || correct) {
      if (!correct) return;
      const m = correct.match(/(\d{12,20})\s*$/);
      if (m) cid = m[1];
      else source = correct === 'Not sure' ? MSG.SRC.OTHER : correct;
    } else return;
    add.push([ref, right || '❌', cid ? '' : source, cid, note, todayKey_()]);
  });
  if (!add.length) return 0;
  const all = readRows_(MSG.T.LOG, LOG_HEAD.length).concat(add);
  writeRows_(MSG.T.LOG, LOG_HEAD, all, true);
  return add.length;
}

/* Campaign choices for Correct Source: the campaigns that spent in the last 14 days, messages ones first. */
function reviewChoices_(md) {
  const since = shiftKey_(todayKey_(), -13), spend = {};
  md.raw.forEach(r => { if (r.date >= since && r.spend > 0) spend[r.campaign_id] = (spend[r.campaign_id] || 0) + r.spend; });
  const ids = Object.keys(spend).sort((a, b) => (kindOf_(md, a) === kindOf_(md, b) ? spend[b] - spend[a] : kindOf_(md, a) === 'msg' ? -1 : 1));
  return ids.map(id => campaignLabel_(md, id)).concat(REVIEW.OTHERS);
}

function renderReview_(orders, md) {
  const C = MSG.C, g = newGrid_(REVIEW.W), today = todayKey_(), log = readLog_();
  // only the last REVIEW.DAYS days: older orders nobody remembers stay counted as Pending
  const pending = orders.filter(o => needsReview_(o) && o.key >= shiftKey_(today, 1 - REVIEW.DAYS));
  const recent = Object.keys(log).map(k => log[k]).filter(x => x.at >= shiftKey_(today, -29));
  const yes = recent.filter(x => x.decision === '✅').length, judged = recent.filter(x => x.decision === '✅' || x.decision === '❌').length;
  g.set(1, 1, 'ORDER REVIEW — مين جاب الأوردر ده؟', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, REVIEW.W - 1, { bg: C.DARK }); g.merge(1, 1, 1, REVIEW.W); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'دي الأوردرات اللي جاية من إعلان ومن غير Ad ID ولا كود في شيت المودريتورز، والأوردرات اللي مش متسجلة في شيت المودريتورز خالص. الشيت بيقترح الكامبين: اختار ✅ لو الاقتراح صح، أو ❌ واختار المصدر الصح من Correct Source. الأوردر بيتشال من هنا في التحديث الجاي. التاب بيعرض آخر 7 أيام بس.',
    { bg: C.HINT, wr: true, al: 'right' });
  g.fill(2, 2, REVIEW.W - 1, { bg: C.HINT }); g.merge(2, 1, 1, REVIEW.W);
  g.set(3, 1, 'Pending', { bg: C.LAB, b: 'bold' }); g.set(3, 2, pending.length, { bg: C.YEL, b: 'bold', al: 'center' });
  g.set(3, 4, 'Reviewed today', { bg: C.LAB, b: 'bold' }); g.set(3, 5, recent.filter(x => x.at === today).length, { b: 'bold', al: 'center' });
  const older = orders.filter(o => needsReview_(o) && o.key < shiftKey_(today, 1 - REVIEW.DAYS)).length;
  if (older) g.set(3, 10, '+ ' + older + ' أوردر أقدم من ' + REVIEW.DAYS + ' أيام لسه من غير مصدر (محسوبين Pending)', { fc: '#8a5a00', b: 'bold' });
  g.set(3, 7, 'Suggestion right (30 days)', { bg: C.LAB, b: 'bold' });
  g.set(3, 8, judged ? yes / judged : '—', { b: 'bold', al: 'center', nf: MSG.NF.PCT, bg: C.GREEN });
  ['Order #', 'Date / Time', 'Moderator', 'Platform', 'Products', 'Total', 'Mod Sheet Source', 'Suggested Source (السبب)', 'Confidence',
    'Right?', 'Correct Source', 'Note', 'Status', 'Suggested ID'].forEach((h, i) => g.set(5, i + 1, h, thSt_()));
  const choices = reviewChoices_(md), CONF = { HIGH: C.GREEN, MEDIUM: C.YEL, LOW: C.LAB };
  pending.forEach((o, i) => {
    const r = REVIEW.FIRST + i, s = o.sugg || {};
    g.set(r, 1, '#' + o.ref, { b: 'bold', al: 'center' });
    g.set(r, 2, o.when, { al: 'center' });
    g.set(r, 3, o.moderator, { al: 'center' });
    g.set(r, 4, o.platform, { al: 'center' });
    g.set(r, 5, productsList_(o.products), { wr: true });
    g.set(r, 6, o.total, { nf: MSG.NF.MONEY });
    g.set(r, 7, !o.inMod ? 'مش متسجل في شيت المودريتورز' : o.modSource + (o.ids || o.code ? '\n' + [o.ids, o.code].filter(Boolean).join(' ') : ''), { al: 'center', wr: true });
    g.set(r, 8, (s.name || '—') + '\n' + (s.why || ''), { wr: true });
    g.set(r, 9, s.conf || '', { al: 'center', b: 'bold', bg: CONF[s.conf] || null });
    g.set(r, 10, '', { al: 'center', bg: C.YEL });
    g.set(r, 11, '', {});
    g.set(r, 12, '', { wr: true });
    g.set(r, 13, 'Pending', { al: 'center', fc: '#8a5a00', b: 'bold' });
    g.set(r, 14, s.campaign_id || '', { fc: '#9aa0a6', nf: '@' });
  });
  if (pending.length) {
    g.dv.push([REVIEW.FIRST, 10, REVIEW.RIGHT, false, pending.length]);
    g.dv.push([REVIEW.FIRST, 11, choices, true, pending.length]);
  } else {
    g.set(REVIEW.FIRST, 1, '✓ مفيش أوردرات مستنية مراجعة', { b: 'bold', fc: C.FINAL });
    g.merge(REVIEW.FIRST, 1, 1, 6);
  }
  const sh = ensureTab_(MSG.T.REVIEW);
  writeGrid_(sh, g);
  sh.setFrozenRows(5);
  sh.hideColumns(REVIEW.SUGG_COL);
  [80, 100, 90, 90, 230, 70, 130, 280, 90, 70, 260, 180, 80].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}
/* "A x1 | B x2" → one product per line. */
function productsList_(p) { return String(p || '').split(/\s*\|\s*/).map(x => x.trim()).filter(Boolean).slice(0, 4).join('\n'); }

function renderOrders_(orders) {
  const C = MSG.C, W = ORDERS_HEAD.length, g = newGrid_(W);
  g.set(1, 1, 'MANUAL ORDERS — Moderators sheet + Shopify', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, ORDERS_SHOWN - 1, { bg: C.DARK }); g.merge(1, 1, 1, ORDERS_SHOWN); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'صف لكل أوردر مانيوال (Draft) آخر ' + MSG.WINDOW + ' يوم. الأزرق من شوبيفاي، والبنفسجي من شيت المودريتورز (بيتربطوا برقم الأوردر)، والأخضر المصدر النهائي. Status من شوبيفاي (عن طريق شيت الإعلانات)، ولو مش موجودة من شيت المودريتورز. أوردرات الموقع اللي فورم الـ COD بيعملها Draft مش هنا.',
    { bg: C.HINT, al: 'right', wr: true });
  g.fill(2, 2, ORDERS_SHOWN - 1, { bg: C.HINT }); g.merge(2, 1, 1, ORDERS_SHOWN);
  const group = [C.SHOP, C.SHOP, C.MOD, C.MOD, C.SHOP, C.SHOP, C.MOD, C.MOD, C.FINAL, C.FINAL, C.FINAL, C.FINAL];
  ORDERS_HEAD.forEach((h, i) => g.set(3, i + 1, h, thSt_(group[i] || C.TH)));
  orders.forEach((o, i) => {
    const r = ORDERS_FIRST + i, x = o.cancelled ? { fc: '#9aa0a6' } : {};
    const fin = o.final === MSG.SRC.PEND ? C.YEL : o.final === MSG.SRC.NOMOD ? C.RED : C.GREEN;
    [['#' + o.ref, { b: 'bold', al: 'center' }], [o.when, { al: 'center' }], [o.status, { al: 'center', bg: o.cancelled ? C.RED : o.delivered ? C.GREEN : null }],
      [o.platform, { al: 'center' }], [productsList_(o.products).replace(/\n/g, ' | '), {}], [o.total, { nf: MSG.NF.MONEY }],
      [o.modSource, { al: 'center' }], [[o.ids, o.code].filter(Boolean).join(' '), { al: 'center', fc: C.LINK, b: 'bold', nf: '@' }],
      [o.final, { al: 'center', bg: fin }], [o.adCode, { al: 'center', b: 'bold', fc: C.LINK }], [o.ad_id, { al: 'center', nf: '@' }],
      [o.campaign_id, { al: 'center', nf: '@' }], [o.key, { nf: '@' }], [o.adset_id, { nf: '@' }],
      [(o.final === MSG.SRC.PEND || o.final === MSG.SRC.NOMOD) && o.sugg ? o.sugg.campaign_id : '', { nf: '@' }], [o.cancelled ? 1 : '', {}], [o.kind, {}], [o.moderator, {}],
      [o.shop || '', {}], [o.delivered ? 1 : '', {}], [o.delivered ? o.revDelivered : '', {}]
    ].forEach((v, c) => g.set(r, c + 1, v[0], Object.assign({}, v[1], c < ORDERS_SHOWN ? x : {})));
  });
  const sh = ensureTab_(MSG.T.ORDERS);
  writeGrid_(sh, g);
  sh.setFrozenRows(3);
  sh.hideColumns(ORDERS_SHOWN + 1, W - ORDERS_SHOWN);
  [80, 100, 90, 90, 260, 70, 140, 170, 120, 70, 150, 150].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}

/* Manual Orders back as objects (for the views drawn on their own, e.g. when the period changes). */
function readOrdersTab_() {
  const sh = ss_().getSheetByName(MSG.T.ORDERS);
  if (!sh || sh.getLastRow() < ORDERS_FIRST) return [];
  return sh.getRange(ORDERS_FIRST, 1, sh.getLastRow() - ORDERS_FIRST + 1, ORDERS_HEAD.length).getDisplayValues()
    .filter(r => refOf_(r[0]))
    .map(r => ({ ref: refOf_(r[0]), total: num_(r[5]), final: r[8], adCode: r[9], ad_id: r[10], campaign_id: r[11], key: r[12],
      adset_id: r[13], suggested: r[14], cancelled: !!r[15], kind: r[16], shop: r[18] || '', delivered: !!r[19], revDelivered: num_(r[20]) }));
}

/* ======== 07_campaigns_tab.gs ======== */
/*
 * Msg Campaigns: every messages campaign that spent this month. The ones that spent in the period picked in B2 (Today ...
 * This month) with the period's numbers; under them, the ones that spent this month but not in the period, with the
 * month's numbers. Each with its ad sets and ads under a + (row groups); then the conversion campaigns that brought messages, then the other sources.
 * A campaign that started today is yellow with NEW. Numbers: Meta Raw; orders: Manual Orders.
 * 1.4.0: the campaign's ad account (its name in Meta) after the name, and the end date after the start date.
 */
const CAMPS = { W: 18, PERIOD_ROW: 2, PERIOD_COL: 2, HEALTH_ROW: 3, MAX_CONV: 15 };

function campaignAgg_(md, orders, from, to) {
  const agg = {}, kids = {}, add = (k, f) => { const x = agg[k] = agg[k] || { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0, del: 0, drev: 0 }; f(x); };
  md.raw.forEach(r => {
    if (r.date < from || r.date > to) return;
    const f = x => { x.spend += r.spend; x.msgs += r.msgs; };
    add('c|' + r.campaign_id, f);
    if (r.adset_id) { add('s|' + r.adset_id, f); (kids['c|' + r.campaign_id] = kids['c|' + r.campaign_id] || {})[r.adset_id] = true; }
    if (r.ad_id) { add('a|' + r.ad_id, f); (kids['s|' + r.adset_id] = kids['s|' + r.adset_id] || {})[r.ad_id] = true; }
  });
  orders.forEach(o => {
    if (o.key < from || o.key > to || o.cancelled) return;
    if ((o.final === MSG.SRC.MSG || o.final === MSG.SRC.CONV) && o.campaign_id) {
      const f = x => { x.orders += 1; x.rev += num_(o.total); if (o.delivered) { x.del += 1; x.drev += num_(o.revDelivered); } };
      add('c|' + o.campaign_id, f);
      if (o.adset_id) add('s|' + o.adset_id, f);
      if (o.ad_id) add('a|' + o.ad_id, f);
    } else if ((o.final === MSG.SRC.PEND || o.final === MSG.SRC.NOMOD) && o.suggested) add('c|' + o.suggested, x => { x.pending += 1; });
  });
  return { agg: agg, kids: kids };
}

function renderCampaigns_(md, orders) {
  const C = MSG.C, W = CAMPS.W, g = newGrid_(W), today = todayKey_(), sh = ensureTab_(MSG.T.CAMPS);
  let period = sh.getLastRow() >= CAMPS.PERIOD_ROW ? String(sh.getRange(CAMPS.PERIOD_ROW, CAMPS.PERIOD_COL).getValue()).trim() : '';
  if (MSG.PERIODS.indexOf(period) < 0) period = 'This month';
  const pr = periodRange_(period, today), from = pr[0], to = pr[1], A = campaignAgg_(md, orders, from, to), agg = A.agg;
  const z = { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0, del: 0, drev: 0 }, get = k => agg[k] || z, name = id => campaignName_(md, id);

  // --- header
  g.set(1, 1, 'CHANCE — MESSAGES CAMPAIGNS', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, W - 1, { bg: C.DARK }); g.merge(1, 1, 1, W); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'Breakdown', { bg: C.LAB, b: 'bold' });
  g.set(2, 2, period, { bg: C.BLUE, b: 'bold' });
  g.dv.push([2, 2, MSG.PERIODS, false]);
  g.set(2, 3, 'Last Update', { bg: C.LAB, b: 'bold' });
  g.set(2, 4, (getStatus_('LAST') || '—') + '   ·   v' + MSG.VERSION, {}); g.merge(2, 4, 1, 3);
  g.set(2, 8, 'NEW (أصفر) = كامبين طالعة النهارده   ·   ' + shortDate_(from) + (from === to ? '' : ' → ' + shortDate_(to)), { bg: C.YEL, b: 'bold', al: 'center' });
  healthCells_(g);
  g.fill(2, 9, W - 8, { bg: C.YEL }); g.merge(2, 8, 1, W - 7);

  // --- campaigns of the messages accounts that spent
  const all = msgCampaigns_(md);
  // spent in the period: a stopped campaign whose old ads still bring a few messages is under ⏸ with its month (1.3.3)
  const camps = all.filter(e => get('c|' + e.id).spend > 0)
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : get('c|' + b.id).spend - get('c|' + a.id).spend));
  const tot = sumOf_(camps.map(e => get('c|' + e.id)));
  const avgCpm = div_(tot.spend, tot.msgs), avgCpo = div_(tot.spend, tot.orders);
  const inRange = orders.filter(o => o.key >= from && o.key <= to && !o.cancelled);
  const notReviewed = orders.filter(o => needsReview_(o) && o.key >= from && o.key <= to).length; // the period's, like the other cards (1.3.1)

  // --- KPI cards
  const cards = [['SPEND', tot.spend, MSG.NF.MONEY, 1, 2], ['MESSAGES', tot.msgs, MSG.NF.MONEY, 3, 1], ['COST / MSG', avgCpm, MSG.NF.COST, 4, 1],
    ['MANUAL ORDERS', inRange.length, MSG.NF.INT, 5, 2], ['FROM MSG CAMPAIGNS', tot.orders, MSG.NF.INT, 7, 2], ['COST / ORDER', avgCpo, MSG.NF.MONEY, 9, 2],
    ['MSG → ORDER', div_(tot.orders, tot.msgs), MSG.NF.PCT, 11, 2], ['NOT REVIEWED', notReviewed, MSG.NF.INT, 13, 2],
    ['ROAS', div_(tot.rev, tot.spend), MSG.NF.RATIO, 15, 2], ['DELIVERED ROAS', div_(tot.drev, tot.spend), MSG.NF.RATIO, 17, 2]];
  cards.forEach(k => {
    g.set(4, k[3], k[0], { bg: C.LAB, b: 'bold', al: 'center' }); g.fill(4, k[3] + 1, k[4] - 1, { bg: C.LAB }); g.merge(4, k[3], 1, k[4]);
    g.set(5, k[3], k[1] === '' ? '—' : k[1], { b: 'bold', al: 'center', nf: k[2], bg: k[0] === 'NOT REVIEWED' && k[1] ? C.YEL : null });
    g.merge(5, k[3], 1, k[4]); g.big.push([5, k[3], k[4], 18]);
  });

  // --- message campaigns: the ones that spent in the period, then the rest of the month's (their month numbers)
  let r = 7;
  g.set(r, 1, 'MESSAGE CAMPAIGNS — كل كامبين صرفت الشهر ده', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.SEC }); g.merge(r, 1, 1, W);
  r++;
  ['Ad Code', 'Campaign  ›  Ad set  ›  Ad', 'Account', 'ID', 'Start Date', 'End Date', 'Days', 'Spend', 'Msgs', 'Cost / Msg', 'Orders ✔', 'Pending', 'Msg → Order',
    'Cost / Order', 'ROAS (orders)', 'Delivered', 'Delivered ROAS', 'Status'].forEach((h, i) => g.set(r, i + 1, h, thSt_(i === 15 || i === 16 ? MSG.C.FINAL : null)));
  r++;
  const line = (lvl, e, x, isNew, avg) => {
    const bg = isNew ? C.YEL : lvl === 0 ? null : lvl === 1 ? '#f8fafd' : null, pre = ['', '↳ ', '      ↳ '][lvl];
    const cpm = div_(x.spend, x.msgs), cpo = div_(x.spend, x.orders);
    const good = (v, a) => (lvl || v === '' || a === '' ? bg : v <= a ? C.GREEN : C.RED);
    const cells = [
      [lvl === 2 ? e.code : '', { al: 'center', b: 'bold', fc: C.LINK }], [pre + e.name + (isNew ? '   NEW' : ''), { b: lvl === 0 ? 'bold' : 'normal' }],
      [lvl === 0 ? accountName_(md, e.account) : '', { fc: '#555555', nf: '@' }],
      [e.id, { al: 'center', nf: '@', fc: '#555555' }], [shortDate_(e.start), { al: 'center' }], [endText_(e), { al: 'center', fc: e.end ? null : C.MUTED }],
      [daysOf_(e, today), { al: 'center' }],
      [x.spend, { nf: MSG.NF.MONEY, b: lvl === 0 ? 'bold' : 'normal' }], [x.msgs, { nf: MSG.NF.MONEY }], [cpm === '' ? '—' : cpm, { nf: MSG.NF.COST, bg: good(cpm, avg.cpm) }],
      [x.orders, { b: 'bold' }], [x.pending || '', { bg: x.pending ? C.YEL : bg }], [x.msgs ? x.orders / x.msgs : '—', { nf: MSG.NF.PCT }],
      [cpo === '' ? '—' : cpo, { nf: MSG.NF.MONEY, bg: good(cpo, avg.cpo) }], [x.spend && x.rev ? x.rev / x.spend : '—', { nf: MSG.NF.RATIO }],
      [x.del || (x.orders ? 0 : ''), { al: 'center', b: lvl === 0 ? 'bold' : 'normal' }], [x.spend && x.drev ? x.drev / x.spend : (x.orders ? 0 : '—'), { nf: MSG.NF.RATIO }],
      [statusText_(e.status), { al: 'center', fc: /ACTIVE/.test(e.status) && !/_/.test(e.status) ? C.FINAL : C.MUTED, b: 'bold' }]
    ];
    cells.forEach((v, c) => g.set(r, c + 1, v[0], Object.assign({ bg: bg }, v[1], v[1].bg !== undefined ? { bg: v[1].bg } : {})));
    r++;
  };
  // a campaign line, its ad sets under one +, and each ad set's ads under another
  const block = (c, Ax, avg) => {
    const gx = k => Ax.agg[k] || z;
    line(0, c, gx('c|' + c.id), c.start === today, avg);
    const first = r;
    Object.keys(Ax.kids['c|' + c.id] || {}).sort((a, b) => gx('s|' + b).spend - gx('s|' + a).spend).forEach(sid => {
      line(1, md.byId[sid] || { id: sid, name: sid, start: '', status: '', end: '' }, gx('s|' + sid), false, avg);
      const adFirst = r;
      Object.keys(Ax.kids['s|' + sid] || {}).sort((a, b) => gx('a|' + b).spend - gx('a|' + a).spend).forEach(aid => {
        line(2, md.byId[aid] || { id: aid, name: aid, start: '', status: '', code: '', end: '' }, gx('a|' + aid), false, avg);
      });
      if (r > adFirst) g.groups.push([adFirst, r - adFirst, 2]);
    });
    if (r > first) g.groups.push([first, r - first, 1]);
  };
  const tb = { bg: C.TOT, b: 'bold' };
  const totalRow = (label, t, cpmAvg, cpoAvg) => {
    g.fill(r, 1, W, tb);
    g.set(r, 2, label, tb);
    [[8, t.spend, MSG.NF.MONEY], [9, t.msgs, MSG.NF.MONEY], [10, cpmAvg, MSG.NF.COST], [11, t.orders, MSG.NF.INT], [12, t.pending || '', MSG.NF.INT],
      [13, div_(t.orders, t.msgs), MSG.NF.PCT], [14, cpoAvg, MSG.NF.MONEY], [15, div_(t.rev, t.spend), MSG.NF.RATIO], [16, t.del, MSG.NF.INT],
      [17, div_(t.drev, t.spend), MSG.NF.RATIO]]
      .forEach(x => g.set(r, x[0], x[1] === '' ? '—' : x[1], Object.assign({ nf: x[2] }, tb)));
    r++;
  };
  camps.forEach(c => block(c, A, { cpm: avgCpm, cpo: avgCpo }));
  const m0 = monthStart_(today), monthOnly = from === m0 && to === today ? [] : (() => {
    const M = campaignAgg_(md, orders, m0, today), gm = k => M.agg[k] || z, shown = {};
    camps.forEach(c => { shown[c.id] = true; });
    const list = all.filter(e => !shown[e.id] && gm('c|' + e.id).spend > 0)
      .sort((a, b) => gm('c|' + b.id).spend - gm('c|' + a.id).spend);
    return list.map(e => ({ e: e, M: M }));
  })();
  if (!camps.length && !monthOnly.length) { g.set(r, 2, 'مفيش كامبين مسجات صرفت في الفترة دي', { fc: C.MUTED }); r++; }
  if (camps.length || !monthOnly.length) totalRow('TOTAL — ' + camps.length + ' campaigns  (' + period + ')', tot, avgCpm, avgCpo);
  if (monthOnly.length) {
    const M = monthOnly[0].M, mt = sumOf_(monthOnly.map(x => M.agg['c|' + x.e.id]));
    const mAvg = { cpm: div_(mt.spend, mt.msgs), cpo: div_(mt.spend, mt.orders) };
    g.set(r, 1, '⏸ كامبينات صرفت الشهر ده ومصرفتش في ' + period + ' (' + monthOnly.length + ')  ·  أرقامها للشهر كله: ' + shortDate_(m0) + ' → ' + shortDate_(today),
      { bg: '#4b5563', fc: '#ffffff', b: 'bold', al: 'right' });
    g.fill(r, 2, W - 1, { bg: '#4b5563' }); g.merge(r, 1, 1, W);
    r++;
    monthOnly.forEach(x => block(x.e, M, mAvg));
    totalRow('TOTAL — ' + monthOnly.length + ' campaigns  (This month)', mt, mAvg.cpm, mAvg.cpo);
  }
  const inMonth = {};
  monthOnly.forEach(x => { inMonth[x.e.id] = true; });
  const idle = md.ent.filter(e => e.level === 'campaign' && e.kind === 'msg' && e.status === 'ACTIVE' && !(get('c|' + e.id).spend > 0) && !inMonth[e.id]).length;
  if (idle) {
    g.set(r, 1, '▸ ' + idle + ' كامبين تانية حالتها ACTIVE في Meta بس ماصرفتش في الفترة دي، فمش محسوبة شغالة', { fc: C.MUTED, al: 'right', bg: C.NOTE });
    g.fill(r, 2, W - 1, { bg: C.NOTE }); g.merge(r, 1, 1, W); r++;
  }

  // --- conversion ads that bring messages
  r++;
  g.set(r, 1, 'CONVERSION ADS THAT ALSO BRING MESSAGES  (Sales accounts)', { bg: C.CONV, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.CONV }); g.merge(r, 1, 1, W);
  r++;
  ['', 'Campaign', 'Account', 'ID', 'Start Date', 'End Date', 'Days', 'Spend', 'Msgs', '', 'Orders ✔', 'Pending', 'Msg → Order', '', '', 'Delivered', '', 'Status']
    .forEach((h, i) => g.set(r, i + 1, h, thSt_(i === 15 ? MSG.C.FINAL : null)));
  r++;
  const conv = salesCampaigns_(md).filter(e => get('c|' + e.id).msgs > 0)
    .sort((a, b) => get('c|' + b.id).msgs - get('c|' + a.id).msgs);
  const ctot = { spend: 0, msgs: 0, orders: 0, pending: 0, del: 0 };
  conv.forEach((e, i) => {
    const x = get('c|' + e.id);
    ctot.spend += x.spend; ctot.msgs += x.msgs; ctot.orders += x.orders; ctot.pending += x.pending; ctot.del += x.del;
    if (i >= CAMPS.MAX_CONV) return;
    [[2, e.name, {}], [3, accountName_(md, e.account), { fc: '#555555', nf: '@' }], [4, e.id, { al: 'center', nf: '@', fc: '#555555' }],
      [5, shortDate_(e.start), { al: 'center' }], [6, endText_(e), { al: 'center', fc: e.end ? null : C.MUTED }], [7, daysOf_(e, today), { al: 'center' }],
      [8, x.spend, { nf: MSG.NF.MONEY }], [9, x.msgs, { nf: MSG.NF.MONEY }], [11, x.orders, { b: 'bold' }], [12, x.pending || '', { bg: x.pending ? C.YEL : null }],
      [13, x.orders / x.msgs, { nf: MSG.NF.PCT }], [16, x.orders ? x.del : '', { al: 'center' }],
      [18, statusText_(e.status), { al: 'center', b: 'bold', fc: e.status === 'ACTIVE' ? C.FINAL : C.MUTED }]]
      .forEach(v => g.set(r, v[0], v[1], v[2]));
    r++;
  });
  if (conv.length > CAMPS.MAX_CONV) {
    g.set(r, 2, '+ ' + (conv.length - CAMPS.MAX_CONV) + ' campaigns more', { fc: C.MUTED }); r++;
  }
  g.fill(r, 1, W, tb);
  g.set(r, 2, 'TOTAL — conversion ads', tb);
  [[8, ctot.spend, MSG.NF.MONEY], [9, ctot.msgs, MSG.NF.MONEY], [11, ctot.orders, MSG.NF.INT], [12, ctot.pending || '', MSG.NF.INT],
    [13, div_(ctot.orders, ctot.msgs), MSG.NF.PCT], [16, ctot.del, MSG.NF.INT]].forEach(x => g.set(r, x[0], x[1] === '' ? '—' : x[1], Object.assign({ nf: x[2] }, tb)));
  r += 2;

  // --- other sources
  g.set(r, 1, 'ALL MANUAL ORDERS BY SOURCE', { bg: C.GRAYSEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.GRAYSEC }); g.merge(r, 1, 1, W);
  r++;
  for (let c = 1; c <= W; c++) g.set(r, c, c === 2 ? 'Source' : c === 11 ? 'Orders' : c === 13 ? 'Share' : '', thSt_());
  r++;
  [MSG.SRC.MSG, MSG.SRC.CONV, MSG.SRC.ORG, MSG.SRC.WEB, MSG.SRC.FOLLOW, MSG.SRC.PEND, MSG.SRC.NOMOD, MSG.SRC.OTHER].forEach(s => {
    const n = inRange.filter(o => o.final === s).length;
    if (!n && s !== MSG.SRC.ORG) return;
    g.set(r, 2, s, { b: 'bold', bg: s === MSG.SRC.PEND ? C.YEL : null });
    g.set(r, 11, n, { b: 'bold' });
    g.set(r, 13, div_(n, inRange.length), { nf: MSG.NF.PCT });
    r++;
  });

  writeGrid_(sh, g);
  sh.setFrozenRows(2);
  [60, 330, 140, 150, 84, 84, 50, 80, 64, 70, 70, 64, 74, 80, 70, 74, 80, 100].forEach((w, i) => sh.setColumnWidth(i + 1, w));
}
/* The ad account's name in Meta (Meta Entities), or its number until the name is read (1.4.0), as text (@): a number cell showed 1.35495E+15. */
function accountName_(md, acc) {
  const a = String(acc || '').replace(/^act_/, '');
  return (md.accName || {})[a] || a;
}
/* End Date (1.4.0): the date Meta has, Ongoing when Meta has none, empty for a campaign Meta no longer lists. */
function endText_(e) {
  return e.end ? shortDate_(e.end) : e.start ? 'Ongoing' : '';
}
/* Days running: from the start to today, or to the end date when it has passed (1.4.0). */
function daysOf_(e, today) {
  if (!e.start) return '';
  return daysBetween_(e.start, e.end && e.end < today ? e.end : today);
}
/*
 * The messages accounts' campaigns: Meta Entities, plus any campaign that has numbers in Meta Raw but isn't listed there
 * (Meta leaves archived and deleted campaigns out of the list), so no spend of the month is left out.
 */
function msgCampaigns_(md) {
  const out = md.ent.filter(e => e.level === 'campaign' && e.kind === 'msg'), have = {};
  out.forEach(e => { have[e.id] = true; });
  md.raw.forEach(r => {
    if (r.kind !== 'msg' || have[r.campaign_id]) return;
    have[r.campaign_id] = true;
    const k = md.byId[r.campaign_id];
    out.push({ level: 'campaign', id: r.campaign_id, name: k ? k.name : r.campaign_id + '  (مش ظاهرة في Meta: متأرشفة أو ممسوحة)',
      campaign_id: r.campaign_id, adset_id: '', account: r.account, kind: 'msg', start: '', status: '', code: '', end: '' });
  });
  return out;
}
/*
 * The sales accounts' campaigns: Meta Entities, plus any campaign with numbers in Meta Raw that isn't listed there yet
 * (its name comes with the next read), so a conversion campaign that brought messages is never left out (1.3.3).
 */
function salesCampaigns_(md) {
  const out = md.ent.filter(e => e.level === 'campaign' && e.kind === 'sales'), have = {};
  out.forEach(e => { have[e.id] = true; });
  md.raw.forEach(r => {
    if (r.kind !== 'sales' || have[r.campaign_id]) return;
    have[r.campaign_id] = true;
    out.push({ level: 'campaign', id: r.campaign_id, name: r.campaign_id + '  (الاسم بيتقري في التحديث الجاي)', campaign_id: r.campaign_id,
      adset_id: '', account: r.account, kind: 'sales', start: '', status: '', code: '', end: '' });
  });
  return out;
}
/* Totals of a list of campaign numbers. */
function sumOf_(list) {
  const t = { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0, del: 0, drev: 0 };
  list.forEach(x => { if (x) Object.keys(t).forEach(k => { t[k] += x[k] || 0; }); });
  return t;
}
/*
 * Row 3: how the last update went, one line per part (Meta, orders, Shopify status, orders with no ad ID / code).
 * Red when a part failed, yellow for a warning, green when all is well.
 */
function healthLook_() {
  const text = getStatus_('NOTES') || 'لسه مفيش تحديث: من القايمة 💬 Messages Sheet ← 🔄 تحديث دلوقتي';
  const bg = /✗/.test(text) ? MSG.C.RED : /⚠️/.test(text) || !getStatus_('NOTES') ? MSG.C.YEL : MSG.C.GREEN;
  return { text: 'آخر تحديث:\n' + text, bg: bg };
}
function healthCells_(g) {
  const h = healthLook_(), W = CAMPS.W;
  g.set(CAMPS.HEALTH_ROW, 1, h.text, { bg: h.bg, wr: true, al: 'right', va: 'top' });
  g.fill(CAMPS.HEALTH_ROW, 2, W - 1, { bg: h.bg }); g.merge(CAMPS.HEALTH_ROW, 1, 1, W);
}
/* After the update: the health row again, with this update's lines. */
function drawHealth_() {
  const sh = ss_().getSheetByName(MSG.T.CAMPS);
  if (!sh || sh.getLastRow() < CAMPS.HEALTH_ROW) return;
  const h = healthLook_();
  sh.getRange(CAMPS.HEALTH_ROW, 1).setValue(h.text);
  sh.getRange(CAMPS.HEALTH_ROW, 1, 1, CAMPS.W).setBackground(h.bg);
}
function statusText_(s) {
  const t = String(s || '');
  if (t === 'ACTIVE') return '● ACTIVE';
  return t ? t.replace(/_/g, ' ') : '';
}

/* ======== 08_plan.gs ======== */
/*
 * Monthly Plan: the budget of the month, its weekly split, and the tests / campaigns planned.
 * You type the yellow cells (budget, weekly plan) and the plan rows (product, type, budget / day, start, linked campaign,
 * result, notes). The gray columns and the actual numbers are filled by every update. The layout is drawn once, so what
 * you type is never wiped.
 */
const PLAN = { FIRST: 16, ROWS: 40, W: 12, WEEK_COLS: [3, 5, 7, 9, 11], TYPES: ['Messages', 'Conversion', 'Setup'],
  RESULTS: ['⏳ RUNNING', '✅ WINNER', '❌ LOSER', 'PLANNED'] };

function setupPlan_() {
  const sh = ensureTab_(MSG.T.PLAN);
  if (String(sh.getRange(1, 1).getValue()).trim()) return sh; // already drawn: keep what's typed
  const C = MSG.C, g = newGrid_(PLAN.W), lab = { bg: C.LAB, b: 'bold' }, inp = { bg: C.YEL, b: 'bold', nf: MSG.NF.MONEY };
  g.set(1, 1, 'MESSAGES PLAN', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' }); g.fill(1, 2, PLAN.W - 1, { bg: C.DARK }); g.merge(1, 1, 1, PLAN.W);
  g.big.push([1, 1, 1, 14]);
  g.set(2, 1, 'اكتب البلان أول الشهر في الخانات الصفرا والصفوف تحت. الأعمدة الرمادي والأرقام الفعلية بتتملي لوحدها. أول الشهر الجديد: اعمل نسخة من التاب ده (Duplicate) للأرشيف وامسح الصفوف.',
    { bg: C.HINT, al: 'right', wr: true });
  g.fill(2, 2, PLAN.W - 1, { bg: C.HINT }); g.merge(2, 1, 1, PLAN.W);
  g.set(4, 1, 'BUDGET', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(4, 2, PLAN.W - 1, { bg: C.SEC }); g.merge(4, 1, 1, PLAN.W);
  [[5, 1, 'Planned budget'], [5, 4, 'Days passed'], [5, 7, 'Daily avg (plan)'], [5, 10, 'Remaining / day'],
    [6, 1, 'Spent so far'], [6, 4, 'Spent %'], [6, 7, 'Actual / day'], [7, 1, 'Pace']].forEach(x => { g.set(x[0], x[1], x[2], lab); g.set(x[0], x[1] + 1, '', lab); g.merge(x[0], x[1], 1, 2); });
  g.set(5, 3, '', inp);
  g.merge(7, 3, 1, PLAN.W - 2);
  g.set(9, 1, 'WEEKLY SPLIT', { bg: '#4b5563', fc: '#ffffff', b: 'bold' }); g.fill(9, 2, PLAN.W - 1, { bg: '#4b5563' }); g.merge(9, 1, 1, PLAN.W);
  g.set(10, 1, '', thSt_()); g.set(10, 2, 'Week', thSt_());
  g.set(11, 2, 'Planned', lab); g.set(12, 2, 'Actual', lab);
  PLAN.WEEK_COLS.forEach(c => {
    g.set(10, c, '', thSt_()); g.set(10, c + 1, '', thSt_()); g.merge(10, c, 1, 2);
    g.set(11, c, '', inp); g.set(11, c + 1, '', inp); g.merge(11, c, 1, 2);
    g.set(12, c, '', { nf: MSG.NF.MONEY }); g.merge(12, c, 1, 2);
  });
  g.set(14, 1, 'TESTS & CAMPAIGNS PLAN', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(14, 2, PLAN.W - 1, { bg: C.SEC }); g.merge(14, 1, 1, PLAN.W);
  ['#', 'Product', 'Type', 'Budget / day', 'Start', 'Linked Campaign', 'Spend', 'Cost / Msg', 'Orders', 'Cost / Order', 'Result', 'Decision / Notes']
    .forEach((h, i) => g.set(15, i + 1, h, thSt_(i >= 6 && i <= 9 ? '#6b7280' : MSG.C.TH)));
  for (let i = 0; i < PLAN.ROWS; i++) {
    const r = PLAN.FIRST + i;
    g.set(r, 1, i + 1, { al: 'center', b: 'bold' });
    g.set(r, 4, '', { nf: MSG.NF.MONEY }); g.set(r, 5, '', { nf: 'dd-MMM', al: 'center' });
    [7, 8, 9, 10].forEach(c => g.set(r, c, '', { bg: C.LAB, nf: c === 8 ? MSG.NF.COST : MSG.NF.MONEY }));
    g.set(r, 11, '', { al: 'center' });
  }
  g.dv.push([PLAN.FIRST, 3, PLAN.TYPES, true, PLAN.ROWS]);
  g.dv.push([PLAN.FIRST, 11, PLAN.RESULTS, true, PLAN.ROWS]);
  writeGrid_(sh, g);
  sh.setFrozenRows(2);
  [34, 230, 100, 84, 80, 300, 80, 74, 64, 84, 110, 240].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  return sh;
}

/* Fills the actual numbers. */
function renderPlan_(md, orders) {
  const sh = setupPlan_(), C = MSG.C, today = todayKey_(), m0 = monthStart_(today), dim = daysInMonth_(today), day = Number(today.slice(8, 10));
  const monthName = Utilities.formatDate(keyToDate_(today), 'UTC', 'MMMM yyyy');
  sh.getRange(1, 1).setValue('MESSAGES PLAN — ' + monthName.toUpperCase());
  const spentOn = (from, to, cid) => md.raw.reduce((t, r) => (r.date >= from && r.date <= to && (cid ? r.campaign_id === cid : r.kind === 'msg') ? t + r.spend : t), 0);
  const budget = num_(sh.getRange(5, 3).getValue()), spent = spentOn(m0, today);
  const leftDays = dim - day;
  sh.getRange(5, 6).setValue(day + ' / ' + dim + '  (' + Math.round(day / dim * 100) + '%)');
  sh.getRange(5, 9).setValue(budget ? budget / dim : '').setNumberFormat(MSG.NF.MONEY);
  sh.getRange(5, 12).setValue(budget && leftDays > 0 ? Math.max(0, budget - spent) / leftDays : '').setNumberFormat(MSG.NF.MONEY);
  sh.getRange(6, 3).setValue(spent).setNumberFormat(MSG.NF.MONEY);
  const pct = budget ? spent / budget : '', time = day / dim;
  sh.getRange(6, 6).setValue(pct).setNumberFormat(MSG.NF.PCT).setBackground(pct === '' ? null : pct < time - 0.1 || pct > time + 0.1 ? C.RED : C.GREEN);
  sh.getRange(6, 9).setValue(spent / day).setNumberFormat(MSG.NF.MONEY);
  let pace = 'اكتب الميزانية في الخانة الصفرا', bg = C.LAB;
  if (budget) {
    const p = Math.round(pct * 100) + '% من الميزانية في ' + Math.round(time * 100) + '% من الشهر';
    if (pct < time - 0.1) { pace = '⚠️ الصرف أبطأ من البلان: ' + p; bg = C.RED; }
    else if (pct > time + 0.1) { pace = '⚠️ الصرف أسرع من البلان: ' + p; bg = C.RED; }
    else { pace = '✓ ماشي على البلان: ' + p; bg = C.GREEN; }
  }
  sh.getRange(7, 3).setValue(pace).setBackground(bg).setFontWeight('bold').setHorizontalAlignment('right');
  // weeks: 1–7, 8–14, 15–21, 22–28, 29–end
  PLAN.WEEK_COLS.forEach((c, i) => {
    const a = i * 7 + 1, b = i === 4 ? dim : a + 6;
    sh.getRange(10, c).setValue('W' + (i + 1) + '  ' + a + '–' + b);
    if (a > dim) { sh.getRange(12, c).setValue(''); return; }
    const from = m0.slice(0, 8) + ('0' + a).slice(-2), to = m0.slice(0, 8) + ('0' + b).slice(-2);
    if (from > today) { sh.getRange(12, c).setValue('').setBackground(C.LAB); return; }
    const s = spentOn(from, to < today ? to : today), plan = num_(sh.getRange(11, c).getValue());
    sh.getRange(12, c).setValue(s).setNumberFormat(MSG.NF.MONEY).setBackground(plan ? (s > plan * 1.1 || (to <= today && s < plan * 0.9) ? C.RED : C.GREEN) : null);
  });
  // plan rows
  const rows = sh.getRange(PLAN.FIRST, 1, PLAN.ROWS, PLAN.W).getValues(), shown = sh.getRange(PLAN.FIRST, 6, PLAN.ROWS, 1).getDisplayValues();
  const out = rows.map((r, i) => {
    const m = String(shown[i][0]).match(/(\d{12,20})\s*$/);
    if (!m) return ['', '', '', ''];
    const cid = m[1], start = anyToKey_(r[4]), from = start && start > m0 ? start : m0;
    let sp = 0, ms = 0;
    md.raw.forEach(x => { if (x.campaign_id === cid && x.date >= from && x.date <= today) { sp += x.spend; ms += x.msgs; } });
    const n = orders.filter(o => o.campaign_id === cid && !o.cancelled && o.key >= from && o.key <= today &&
      (o.final === MSG.SRC.MSG || o.final === MSG.SRC.CONV)).length;
    return [sp, ms ? sp / ms : '—', n, n ? sp / n : '—'];
  });
  sh.getRange(PLAN.FIRST, 7, PLAN.ROWS, 4).setValues(out);
  // the campaigns to link: this month's, messages ones first
  const spend = {};
  md.raw.forEach(x => { if (x.date >= shiftKey_(today, -30) && x.spend > 0) spend[x.campaign_id] = (spend[x.campaign_id] || 0) + x.spend; });
  const labels = Object.keys(spend).sort((a, b) => (kindOf_(md, a) === kindOf_(md, b) ? spend[b] - spend[a] : kindOf_(md, a) === 'msg' ? -1 : 1))
    .map(id => campaignLabel_(md, id));
  if (labels.length) {
    sh.getRange(PLAN.FIRST, 6, PLAN.ROWS, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(labels.slice(0, 500), true).setAllowInvalid(true).build());
  }
}

/* ======== 09_analysis.gs ======== */
/*
 * Msg Analysis (last 30 days): campaign ranking with what to do next, the daily messages and cost per message, and the
 * manual orders by source week by week, each table with its chart.
 */
const ANALYSIS = { W: 10, DAYS: 30 };

/*
 * What to do with a campaign, against the average of the messages campaigns:
 * TOO EARLY (under 3 days or 30 messages), STOP (cost / order twice the average, or no order after 3 average orders'
 * spend), SCALE (cheaper orders and normal messages), FIX CREATIVE (messages 25% dearer), FIX FUNNEL (cheap messages
 * that don't close), else KEEP.
 */
function verdict_(x, avg) {
  if (x.days < 3 || x.msgs < 30) return 'TOO EARLY';
  const cpm = x.spend / x.msgs, conv = x.orders / x.msgs, cpo = x.orders ? x.spend / x.orders : Infinity;
  if ((x.orders && avg.cpo && cpo >= 2 * avg.cpo) || (!x.orders && avg.cpo && x.spend >= 3 * avg.cpo)) return 'STOP';
  if (avg.cpo && cpo <= 0.9 * avg.cpo && cpm <= 1.1 * avg.cpm) return 'SCALE';
  if (cpm > 1.25 * avg.cpm) return 'FIX CREATIVE';
  if (cpm <= avg.cpm && conv < 0.8 * avg.conv) return 'FIX FUNNEL';
  return 'KEEP';
}

function renderAnalysis_(md, orders) {
  const C = MSG.C, W = ANALYSIS.W, g = newGrid_(W), today = todayKey_(), from = shiftKey_(today, -(ANALYSIS.DAYS - 1));
  const A = campaignAgg_(md, orders, from, today), get = k => A.agg[k] || { spend: 0, msgs: 0, orders: 0, rev: 0, pending: 0 };
  g.set(1, 1, 'MESSAGES ANALYSIS — last ' + ANALYSIS.DAYS + ' days', { bg: C.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, W - 1, { bg: C.DARK }); g.merge(1, 1, 1, W); g.big.push([1, 1, 1, 14]);
  g.set(2, 1, shortDate_(from) + ' → ' + shortDate_(today) + '   ·   الألوان مقارنة بمتوسط كامبينات المسجات', { fc: C.MUTED });
  g.merge(2, 1, 1, W);

  // ranking
  const camps = msgCampaigns_(md).filter(e => get('c|' + e.id).spend > 0) // archived ones too (1.3.3)
    .sort((a, b) => get('c|' + b.id).spend - get('c|' + a.id).spend);
  const t = camps.reduce((s, e) => { const x = get('c|' + e.id); s.spend += x.spend; s.msgs += x.msgs; s.orders += x.orders; return s; }, { spend: 0, msgs: 0, orders: 0 });
  const avg = { cpm: t.msgs ? t.spend / t.msgs : 0, conv: t.msgs ? t.orders / t.msgs : 0, cpo: t.orders ? t.spend / t.orders : 0 };
  let r = 4;
  g.set(r, 1, 'CAMPAIGN RANKING — what to do next', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, W - 1, { bg: C.SEC }); g.merge(r, 1, 1, W);
  r++;
  ['Campaign', 'Campaign ID', 'Best Ad (code)', 'Spend', 'Msgs', 'Cost / Msg', 'Msg → Order', 'Cost / Order', 'Days to 1st order', 'Verdict']
    .forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  r++;
  const VCOL = { 'SCALE': C.GREEN, 'KEEP': C.BLUE, 'FIX FUNNEL': C.YEL, 'FIX CREATIVE': C.YEL, 'STOP': C.RED, 'TOO EARLY': C.LAB };
  camps.forEach(e => {
    const x = get('c|' + e.id), mine = orders.filter(o => o.campaign_id === e.id && !o.cancelled && (o.final === MSG.SRC.MSG || o.final === MSG.SRC.CONV));
    const byCode = {};
    mine.forEach(o => { if (o.adCode) byCode[o.adCode] = (byCode[o.adCode] || 0) + 1; });
    let best = Object.keys(byCode).sort((a, b) => byCode[b] - byCode[a])[0] || '';
    if (!best) {
      const ads = md.ent.filter(a => a.level === 'ad' && a.campaign_id === e.id && a.code).sort((a, b) => get('a|' + b.id).msgs - get('a|' + a.id).msgs);
      best = ads.length && get('a|' + ads[0].id).msgs ? ads[0].code : '—';
    }
    const first = mine.map(o => o.key).sort()[0], days = e.start ? daysBetween_(e.start, today) : 99;
    const cpm = div_(x.spend, x.msgs), conv = div_(x.orders, x.msgs), cpo = div_(x.spend, x.orders), v = verdict_(Object.assign({ days: days }, x), avg);
    [[e.name, { b: 'bold' }], [e.id, { al: 'center', nf: '@', fc: '#555555' }], [best, { al: 'center', b: 'bold', fc: C.LINK }],
      [x.spend, { nf: MSG.NF.MONEY }], [x.msgs, { nf: MSG.NF.MONEY }],
      [cpm === '' ? '—' : cpm, { nf: MSG.NF.COST, bg: cpm === '' ? null : cpm <= avg.cpm ? C.GREEN : C.RED }],
      [conv === '' ? '—' : conv, { nf: MSG.NF.PCT, bg: conv === '' ? null : conv >= avg.conv ? C.GREEN : C.RED }],
      [cpo === '' ? '—' : cpo, { nf: MSG.NF.MONEY, bg: cpo === '' || !avg.cpo ? null : cpo <= avg.cpo ? C.GREEN : C.RED }],
      [first && e.start ? Math.max(0, daysBetween_(e.start, first)) : '—', { al: 'center' }], [v, { al: 'center', b: 'bold', bg: VCOL[v] }]]
      .forEach((c, i) => g.set(r, i + 1, c[0], c[1]));
    r++;
  });
  g.set(r, 1, 'SCALE = أوردرات أرخص من المتوسط · FIX FUNNEL = مسجات رخيصة بس قليل منها بيتقفل، يعني المشكلة في الرد · FIX CREATIVE = المسجات نفسها غالية · STOP = تكلفة الأوردر ضعف المتوسط أو مفيش أوردرات · TOO EARLY = أقل من 3 أيام أو 30 مسج',
    { fc: C.MUTED, wr: true, al: 'right' });
  g.merge(r, 1, 1, W);
  r += 2;

  // daily
  const dailyTop = r;
  g.set(r, 1, 'DAILY — messages campaigns', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, 5, { bg: C.SEC }); g.merge(r, 1, 1, 6);
  r++;
  ['Date', 'Spend', 'Msgs', 'Cost / Msg', 'Orders', 'Cost / Order'].forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  const dailyHead = r;
  r++;
  for (let i = ANALYSIS.DAYS - 1; i >= 0; i--) {
    const d = shiftKey_(today, -i);
    let sp = 0, ms = 0;
    md.raw.forEach(x => { if (x.date === d && x.kind === 'msg') { sp += x.spend; ms += x.msgs; } });
    const n = orders.filter(o => o.key === d && !o.cancelled && o.final === MSG.SRC.MSG).length;
    [[Utilities.formatDate(keyToDate_(d), 'UTC', 'dd-MMM'), { al: 'center', nf: '@' }], [sp, { nf: MSG.NF.MONEY }], [ms, { nf: MSG.NF.MONEY }],
      [ms ? sp / ms : 0, { nf: MSG.NF.COST }], [n, {}], [n ? sp / n : 0, { nf: MSG.NF.MONEY }]].forEach((c, j) => g.set(r, j + 1, c[0], c[1]));
    r++;
  }
  const dailyEnd = r - 1;
  r++;

  // weekly by source
  const SRCS = [MSG.SRC.MSG, MSG.SRC.CONV, MSG.SRC.ORG, MSG.SRC.WEB, MSG.SRC.FOLLOW, MSG.SRC.PEND, MSG.SRC.OTHER];
  g.set(r, 1, 'MANUAL ORDERS BY SOURCE — per week', { bg: C.SEC, fc: '#ffffff', b: 'bold' }); g.fill(r, 2, SRCS.length, { bg: C.SEC }); g.merge(r, 1, 1, SRCS.length + 1);
  r++;
  ['Week'].concat(SRCS).forEach((h, i) => g.set(r, i + 1, h, thSt_()));
  const weekHead = r;
  r++;
  for (let w = 4; w >= 0; w--) {
    const a = shiftKey_(today, -(w * 7 + 6)), b = shiftKey_(today, -w * 7);
    g.set(r, 1, Utilities.formatDate(keyToDate_(a), 'UTC', 'dd-MMM') + ' → ' + Utilities.formatDate(keyToDate_(b), 'UTC', 'dd-MMM'), { nf: '@' });
    SRCS.forEach((s, i) => g.set(r, i + 2, orders.filter(o => o.key >= a && o.key <= b && !o.cancelled &&
      (o.final === s || (s === MSG.SRC.PEND && o.final === MSG.SRC.NOMOD))).length, {}));
    r++;
  }
  const weekEnd = r - 1;

  const sh = ensureTab_(MSG.T.ANALYSIS);
  writeGrid_(sh, g);
  [320, 150, 110, 90, 80, 90, 90, 90, 100, 110].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  // charts (drawn again every update)
  if (typeof Charts === 'undefined') return;
  sh.getCharts().forEach(c => sh.removeChart(c));
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.COMBO)
    .addRange(sh.getRange(dailyHead, 1, dailyEnd - dailyHead + 1, 1)).addRange(sh.getRange(dailyHead, 3, dailyEnd - dailyHead + 1, 2))
    .setOption('title', 'Daily messages & cost per message').setOption('seriesType', 'bars')
    .setOption('series', { 0: { type: 'bars', targetAxisIndex: 0, color: '#93b4f5' }, 1: { type: 'line', targetAxisIndex: 1, color: '#e37400' } })
    .setOption('width', 760).setOption('height', 320).setPosition(dailyTop, 8, 0, 0).build());
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.COLUMN).addRange(sh.getRange(weekHead, 1, weekEnd - weekHead + 1, SRCS.length + 1))
    .setOption('title', 'Manual orders by source — per week').setOption('isStacked', true)
    .setOption('colors', ['#1d4ed8', '#0f766e', '#f9ab00', '#34a853', '#9aa0a6', '#f4cccc', '#d7aefb'])
    .setOption('width', 760).setOption('height', 320).setPosition(weekHead, SRCS.length + 3, 0, 0).build());
}

/* ======== 10_menu.gs ======== */
/* Menu, first setup, the update's parts, and redrawing Msg Campaigns when the period changes. */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('💬 Messages Sheet')
    .addItem('⚡ تحديث سريع (Msg Campaigns والأوردرات)', 'msgQuickNow')
    .addItem('🔄 تحديث الباقي', 'msgUpdateNow')
    .addItem('🔑 ربط توكن Meta', 'msgSetToken')
    .addSeparator()
    .addItem('⚙️ الإعداد أول مرة (التابات + التحديث كل ساعة)', 'msgSetup')
    .addToUi();
}

/* The tabs in their order, Settings filled, the hourly trigger, then a first update of everything. */
function msgSetup() {
  ensureSettings_();
  [MSG.T.CAMPS, MSG.T.REVIEW, MSG.T.PLAN, MSG.T.ANALYSIS, MSG.T.ORDERS].forEach(t => ensureTab_(t));
  setupPlan_();
  ensureTab_(MSG.T.RAW, RAW_HEAD, true); ensureTab_(MSG.T.ENT, ENT_HEAD, true);
  ensureTab_(MSG.T.IDS, IDS_HEAD, true); ensureTab_(MSG.T.LOG, LOG_HEAD, true);
  ScriptApp.getProjectTriggers().filter(t => ['msgHourly', 'msgFastRetry', 'msgRestStep'].indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('msgHourly').timeBased().everyHours(1).create();
  docProps_().deleteProperty(MSG_REST.KEY);
  try { ss_().toast('التحديث الأول شغال…', '💬 Messages Sheet', 10); } catch (e) { /* no UI */ }
  runUpdate_();
  docProps_().setProperty(MSG_REST.AT_KEY, String(Date.now()));
}

/*
 * 🔄 The rest now (11_schedule.gs): Meta's whole window when due and the sales accounts' campaigns, Monthly Plan and Msg
 * Analysis. A toast, not an alert: an alert holds the run until OK is pressed, and that wait counts in Apps Script's 6
 * minutes. What every part did is in row 3 of Msg Campaigns.
 */
function msgUpdateNow() {
  try { ss_().toast('تحديث الباقي شغال… النتيجة في السطر التالت في Msg Campaigns', '💬 Messages Sheet', 10); } catch (e) { /* no UI */ }
  msgDropTriggers_('msgRestStep');
  msgRestBegin_();
  const r = msgRestRun_(true);
  try {
    ss_().toast(!r ? 'في تحديث شغال دلوقتي، والباقي هيبدأ لوحده بعد دقيقتين' : r.bad.length ? 'في جزء وقع: بص على السطر التالت في Msg Campaigns'
      : r.finished ? '✓ الباقي اتحدث كله' : '✓ اتحدث جزء، والباقي بيكمل لوحده خلال دقايق', '💬 Messages Sheet', 10);
  } catch (e) { /* no UI */ }
}
/* ⚡ The quick update now: the same as every hour. */
function msgQuickNow() {
  try { ss_().toast('التحديث السريع شغال…', '💬 Messages Sheet', 10); } catch (e) { /* no UI */ }
  const r = msgFastRun_(true);
  try {
    ss_().toast(!r ? 'في تحديث شغال دلوقتي، استنى دقيقة وجرّب تاني' : /✗/.test(r.notes) ? 'في جزء وقع: بص على السطر التالت في Msg Campaigns'
      : '✓ اتحدث في ' + r.secs + ' ثانية', '💬 Messages Sheet', 10);
  } catch (e) { /* no UI */ }
}

/* Review decisions typed in Order Review → Review Log. */
function msgReviewPart_(notes) {
  const saved = harvestReview_();
  if (saved) notes.push('✓ اتحفظ ' + saved + ' مراجعة من Order Review');
}
/*
 * The manual orders of the window (Flow + moderators + Shopify's status), the new IDs asked from Meta, where each came
 * from, then Manual Orders and Order Review. Returns Meta's data for the tabs drawn after.
 */
function msgOrdersPart_(notes, lap) {
  lap = lap || (() => {});
  const since = shiftKey_(todayKey_(), -(MSG.WINDOW - 1));
  let orders = null;
  try {
    const flow = readFlow_(since), mod = readMod_();
    orders = joinOrders_(flow, mod, since);
    notes.push('✓ ' + orders.length + ' أوردر مانيوال آخر ' + MSG.WINDOW + ' يوم' + (orders.web ? ' (و ' + orders.web + ' أوردر موقع من فورم الـ COD اتشالوا)' : ''));
  } catch (e) { notes.push('✗ الأوردرات: ' + errText_(e) + ' (الأوردرات من آخر قراية)'); }
  lap('Flow والمودريتورز');
  if (orders) {
    try {
      const st = readShopStatus_(), found = applyShopStatus_(orders, st);
      notes.push((st.fresh ? '✓' : '✗') + ' حالة الأوردرات من شوبيفاي: ' + found + ' من ' + orders.filter(o => o.id).length +
        (st.fresh ? '' : ' (شيت الإعلانات ماقراش شوبيفاي من أكتر من 12 ساعة)'));
    } catch (e) {
      applyShopStatus_(orders, null);
      notes.push('✗ حالة الأوردرات من شوبيفاي: ' + errText_(e) + ' (الإلغاء من شيت المودريتورز، والمتسلم مش محسوب)');
    }
  }
  lap('حالة شوبيفاي');
  let md = metaData_();
  if (orders) {
    const ids = [];
    orders.forEach(o => (String(o.ids || '').match(/\d{12,20}/g) || []).forEach(id => { if (!md.byId[id] && ids.indexOf(id) < 0) ids.push(id); }));
    try { if (ids.length && resolveIds_(ids, md.byId)) md = metaData_(); } catch (e) { notes.push('✗ IDs: ' + errText_(e)); }
    const idx = attribIndex_(md), log = readLog_();
    orders.forEach(o => attribute_(o, md, idx, log));
    const m0 = monthStart_(todayKey_()), ad = orders.filter(o => o.key >= m0 && !o.cancelled && modSourceKind_(o.modSource) === 'ad');
    const bare = ad.filter(o => !String(o.ids || '').match(/\d{12,20}/) && !normCode_(o.code)).length;
    const notMod = orders.filter(o => o.key >= m0 && !o.cancelled && !o.inMod).length;
    if (bare) notes.push('⚠️ الشهر ده: ' + bare + ' أوردر من ' + ad.length + ' جايين من إعلان من غير Ad ID ولا كود الإعلان في شيت المودريتورز (الكامبين بتاعهم تخمين لحد ما يتراجعوا في Order Review)');
    if (notMod) notes.push('⚠️ الشهر ده: ' + notMod + ' أوردر مانيوال في شوبيفاي مش متسجلين في شيت المودريتورز');
    lap('نسبة الأوردرات للكامبينات');
    renderOrders_(orders);
    renderReview_(orders, md);
    lap('Manual Orders و Order Review');
  }
  return md;
}

/*
 * Everything in one run: the first setup (and what tests and an old trigger call). The hourly ⚡ and the 3-hourly 🔄
 * (11_schedule.gs) do the same in two. A part that fails (Meta down, a sheet not shared) is reported and the rest still
 * runs on what's there.
 */
function runUpdate_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'في تحديث شغال دلوقتي، استنى دقيقة.';
  const notes = [], t0 = Date.now(), took = {};
  let at = t0;
  const lap = k => { const n = Date.now(); took[k] = (took[k] || 0) + (n - at); at = n; };
  try {
    CFG_ = null;
    ensureSettings_();
    msgReviewPart_(notes);
    lap('Order Review');
    try { syncMeta_(); notes.push(metaNote_()); } catch (e) { notes.push('✗ Meta: ' + errText_(e) + ' (الأرقام من آخر قراية)'); }
    lap('Meta');
    const md = msgOrdersPart_(notes, lap), shown = readOrdersTab_();
    setStatus_('LAST', nowText_());
    renderCampaigns_(md, shown);
    lap('Msg Campaigns');
    // Apps Script stops a run at 6 minutes: past 4.5, the two slow tabs wait for the next update.
    if (Date.now() - t0 < MSG.SLOW_AFTER_MS) {
      renderPlan_(md, shown);
      lap('Monthly Plan');
      renderAnalysis_(md, shown);
      lap('Msg Analysis');
      notes.push('✓ التابات اتحدثت ' + nowText_());
    } else notes.push('⚠️ الوقت قرب يخلص: Monthly Plan و Msg Analysis هيتحدثوا في التحديث الجاي');
  } catch (e) {
    notes.push('✗ ' + errText_(e));
  } finally {
    const secs = Math.round((Date.now() - t0) / 1000), slow = Object.keys(took).sort((a, b) => took[b] - took[a])[0];
    notes.push((secs > 240 ? '⚠️ ' : '⏱ ') + 'التحديث خد ' + secs + ' ثانية' + (slow ? '، وأبطأ جزء ' + slow + ' (' + Math.round(took[slow] / 1000) + ' ثانية)' : ''));
    msgNotes_('', notes);
    try { drawHealth_(); } catch (e) { /* the next update draws it */ }
    lock.releaseLock();
  }
  return notes.join('\n');
}

/* Simple trigger: a new period in Msg Campaigns (B2) redraws that tab from what's already in the sheet. */
function onEdit(e) {
  try {
    const sh = e && e.range && e.range.getSheet();
    if (!sh || sh.getName() !== MSG.T.CAMPS || e.range.getRow() !== CAMPS.PERIOD_ROW || e.range.getColumn() !== CAMPS.PERIOD_COL) return;
    renderCampaigns_(metaData_(), readOrdersTab_());
  } catch (err) { /* the next hourly update redraws it */ }
}

/* ======== 11_schedule.gs ======== */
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
