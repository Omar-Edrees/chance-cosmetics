/*
 * Chance — Messages Tracking sheet.
 * Messages campaigns (Meta, read-only) + manual Shopify orders (draft orders, read from the Shopify Flow sheet) + the
 * moderators' sheet (where each manual order came from: ad ID, ad code, source). Nothing is ever written to Meta or Shopify.
 */
const MSG = {
  VERSION: '1.3.2',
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
