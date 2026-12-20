/*
 * Today tab = Daily Ad Closing, same shape as House of Beauty's Daily Closing, without the 14% add-on.
 * Left (A:G): one row per ad account, platform totals, grand total. Account rows = platform numbers
 * (Meta / TikTok purchases), total rows = store orders by UTM. ROAS = sales ÷ spend, AOV = sales ÷ orders.
 * Right (I:Q): 3-hour snapshots, Meta benchmark vs today, product performance today and this month.
 * The tab is redrawn from scratch on every update; nothing is typed in it by hand.
 */
const TODAY = {
  GAP_COL: 8, RIGHT_COL: 9, WIDTH: 17,
  DARK: '#1f2937', YELLOW: '#fff200', META: '#1d4ed8', TIKTOK: '#111111', META_TOTAL: '#dbe8fb', TT_TOTAL: '#e0e0e0',
  GRAND: '#00ff00', CONV_TOTAL: '#eef4fd', MSG: '#7c3aed', LABEL: '#f3f4f6', METRIC: '#e8f0fe', AVG: '#e8eefc', SPECIAL: '#fde8e8', TOTAL: '#e8eefc',
  GREEN: '#d9ead3', RED: '#f4cccc', OTHER: '#f3f4f6', CATALOG: '#fff2cc',
  MONEY: '#,##0.00', COUNT: '0', RATIO: '0.00', PCT: '0.00%',
  FUNNEL_KEY: 'TODAY_FUNNEL', BEST_KEY: 'TODAY_FUNNEL_BEST', BEST_MONTHS: 3, BEST_VERSION: 3,
  FIELDS: 'spend,impressions,clicks,inline_link_clicks,actions,action_values,video_thruplay_watched_actions',
  /* [Metric, numerator, denominator, times, format (money | pct | ratio), lower is better?, blank when the numerator is 0?].
   * ROAS, AOV and CVR first; then the funnel in order: the ad (cost, clicks, video), the site step by step. */
  METRICS: [
    ['Meta ROAS', 'purchaseValue', 'spend', 1, 'ratio', false],
    ['AOV', 'purchaseValue', 'purchases', 1, 'money', false],
    ['CVR', 'purchases', 'linkClicks', 1, 'pct', false],
    ['CPM', 'spend', 'impressions', 1000, 'money', true],
    ['CPC (all)', 'spend', 'clicks', 1, 'money', true],
    ['CPC (link)', 'spend', 'linkClicks', 1, 'money', true],
    ['CTR (all)', 'clicks', 'impressions', 1, 'pct', false],
    ['CTR (link)', 'linkClicks', 'impressions', 1, 'pct', false],
    ['Hook rate', 'videoViews', 'impressions', 1, 'pct', false, true], // no video plays = no video ads: blank, not 0%
    ['Hold rate', 'thruplays', 'videoViews', 1, 'pct', false],
    ['Cost per content view', 'spend', 'contentViews', 1, 'money', true],
    ['Link click → LPV', 'landingViews', 'linkClicks', 1, 'pct', false],
    ['Cost per LPV', 'spend', 'landingViews', 1, 'money', true],
    ['Content view → ATC', 'addsToCart', 'contentViews', 1, 'pct', false],
    ['ATC → Checkout', 'checkouts', 'addsToCart', 1, 'pct', false],
    ['Checkout → Purchase', 'purchases', 'checkouts', 1, 'pct', false],
    ['LPV → Purchase', 'purchases', 'landingViews', 1, 'pct', false]
  ]
};

/* ---------- Meta funnel for the benchmark (live hook, outside the lock) ---------- */

/* Insights rows → raw counts. Purchases = the same type as the ORDERS column (meta.purchase_actions). */
function funnelRaw_(rows) {
  const sum = k => rows.reduce((n, r) => n + num_(r[k]), 0);
  const action = types => rows.reduce((n, r) => {
    for (const t of types) { const a = (r.actions || []).find(x => x.action_type === t); if (a) return n + num_(a.value); }
    return n;
  }, 0);
  return { spend: sum('spend'), impressions: sum('impressions'), clicks: sum('clicks'), linkClicks: sum('inline_link_clicks'),
    landingViews: action(['landing_page_view', 'omni_landing_page_view']),
    contentViews: action(['offsite_conversion.fb_pixel_view_content', 'view_content', 'omni_view_content']),
    addsToCart: action(['offsite_conversion.fb_pixel_add_to_cart', 'add_to_cart', 'omni_add_to_cart']),
    checkouts: action(['offsite_conversion.fb_pixel_initiate_checkout', 'initiate_checkout', 'omni_initiated_checkout']),
    videoViews: action(['video_view']), // 3-second plays
    thruplays: rows.reduce((n, r) => n + (r.video_thruplay_watched_actions || []).reduce((x, a) => x + num_(a.value), 0), 0),
    purchases: rows.reduce((n, r) => n + metaPick_(r.actions), 0),
    purchaseValue: rows.reduce((n, r) => n + metaPick_(r.action_values), 0) };
}
function funnelAdd_(a, b) { const out = Object.assign({}, a); Object.keys(b).forEach(k => { out[k] = (out[k] || 0) + b[k]; }); return out; }

/*
 * Today's funnel per Meta account (every update), and the month totals of the 3 months before this one for all Meta
 * accounts together (once a day), for the benchmark. Stored in document properties for writeToday_.
 */
function refreshTodayFunnel_() {
  const accs = accounts_('META');
  if (!accs.length) return;
  const props = PropertiesService.getDocumentProperties(), today = todayKey_(), p = today.split('-').map(Number);
  const range = (a, b) => JSON.stringify({ since: a, until: b });
  let best = null;
  try { best = JSON.parse(props.getProperty(TODAY.BEST_KEY) || 'null'); } catch (e) { best = null; }
  const from = new Date(Date.UTC(p[0], p[1] - 1 - TODAY.BEST_MONTHS, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(p[0], p[1] - 1, 0)).toISOString().slice(0, 10);
  const needBest = !best || best.day !== today || best.from !== from || best.v !== TODAY.BEST_VERSION; // new day or metrics changed
  const out = { day: today, accounts: [] }, months = {}, failed = [];
  let bestOk = true, prev = null;
  try { prev = JSON.parse(props.getProperty(TODAY.FUNNEL_KEY) || 'null'); } catch (e) { prev = null; }
  // Today's numbers and the 3 months are read apart (1.137.0): the 3 months (read once a day, right after midnight, for
  // every account) failing used to mark the account ⚠️ in the benchmark though its today was read fine. Now that only
  // keeps the last 3 months and is retried next run; a today that fails keeps the account's last numbers of the same day.
  accs.forEach(acc => {
    const row = { id: acc.id, name: acc.name || acc.id };
    try {
      row.raw = funnelRaw_(metaAll_('act_' + acc.id + '/insights', { level: 'account', time_range: range(today, today), fields: TODAY.FIELDS }));
    } catch (e) {
      const old = prev && prev.day === today ? (prev.accounts || []).find(x => x.id === acc.id && x.raw) : null;
      row.error = errText_(e).split('\n')[0];
      if (old) row.raw = old.raw;
      failed.push(row.name + ' (النهارده): ' + row.error);
    }
    if (needBest) {
      try {
        metaAll_('act_' + acc.id + '/insights', { level: 'account', time_range: range(from, to), time_increment: 'monthly', fields: TODAY.FIELDS })
          .forEach(m => { const ym = String(m.date_start).slice(0, 7); months[ym] = funnelAdd_(months[ym] || {}, funnelRaw_([m])); });
      } catch (e) { bestOk = false; failed.push(row.name + ' (آخر ' + TODAY.BEST_MONTHS + ' شهور): ' + errText_(e).split('\n')[0]); }
    }
    out.accounts.push(row);
  });
  if (needBest && bestOk) props.setProperty(TODAY.BEST_KEY, JSON.stringify({ day: today, from: from, to: to, v: TODAY.BEST_VERSION, months: months }));
  props.setProperty(TODAY.FUNNEL_KEY, JSON.stringify(out));
  try { setStatus_('TODAY_BENCH', failed.length ? '⚠️ ' + failed.join('\n') : '✓ ' + accs.length + ' حساب'); } catch (e) { /* مش مهم */ }
}
function todayFunnel_() {
  const props = PropertiesService.getDocumentProperties(), read = k => { try { return JSON.parse(props.getProperty(k) || 'null'); } catch (e) { return null; } };
  return { today: read(TODAY.FUNNEL_KEY), best: read(TODAY.BEST_KEY) };
}
/* The benchmark: the 3 months as one total (all Meta accounts), so each metric is the 3 months' own number, not an average of months. */
function funnelMonthsTotal_(months) { return months.reduce((t, raw) => funnelAdd_(t, raw), {}); }
function funnelRatio_(raw, m) {
  return raw && raw[m[2]] > 0 && !(m[6] && !raw[m[1]]) ? raw[m[1]] / raw[m[2]] * m[3] : '';
}

/* ---------- Drawing ---------- */

/*
 * An in-memory page: cells with value / background / font color / bold / number format, plus merges. A cell can also wrap
 * (wr: true, for text on several lines) and sit in the middle of a tall row (va: 'middle'); only pages that use them set them.
 */
function todayGrid_() {
  const g = { rows: [], merges: [] };
  g.cell = (r, c) => {
    while (g.rows.length < r) g.rows.push([]);
    const line = g.rows[r - 1];
    if (!line[c - 1]) line[c - 1] = { v: '', bg: null, fc: '#000000', b: 'normal', nf: 'General', al: 'left' };
    return line[c - 1];
  };
  g.set = (r, c, v, style) => {
    if (style && (style.wr || style.va)) g.wraps = true;
    return Object.assign(g.cell(r, c), { v: v === null || v === undefined ? '' : v }, style || {});
  };
  g.fill = (r, c, n, style) => { for (let i = 0; i < n; i++) Object.assign(g.cell(r, c + i), style); };
  g.merge = (r, c, rows, cols) => { g.merges.push([r, c, rows, cols]); };
  return g;
}

/*
 * Draws the page in place (the tab is never cleared first, so it never shows empty). What a draw writes (1.120.0):
 * - Once a day (the first draw of the day), and when the page grew or shrank, its merges or boxes moved, or A1 isn't what it
 *   should be: everything, values and formats (number format, colors, bold, alignment, wrap), merges only when they moved.
 * - Otherwise only the rows that changed since the last draw: their formats when those changed, their values when those
 *   changed (rows close together in one go; many scattered rows: the whole page in one go). The rest stays as it is.
 * - Nothing when nothing changed, except the cells in g.live ("Last Update").
 * g.keep = {rows, cols}: the top left block another run writes (Today's cards and accounts table, 45_today_fast.gs): left as
 * it is on the sheet. Afterwards g.looked = the formats were all written (the page's fixed look: widths, frozen rows ... go
 * then), g.restyled = some formats were written, g.wrote = [[from, to] rows written], g.kept = the block was left.
 * Returns true when anything but g.live was written.
 */
const GRID = { KEY: 'GS_', SIG: 8, GAP: 2, MAX_BLOCKS: 6, CACHE_S: 21600, PART: 90000 };
function gridRowSig_(row) { return sha_(JSON.stringify(row)).slice(0, GRID.SIG); }
/*
 * The stamps are kept in the document cache (6 hours, GRID.CACHE_S), not in the properties (1.133.0): a stamp is ~80 bytes a
 * row, so Meta Campaigns' thousands of rows and the other tabs filled Google's 500 KB of properties, and every update stopped
 * ("You have exceeded the property storage quota"). A stamp gone from the cache only means the next draw writes the tab whole.
 */
function gridCache_() { try { return CacheService.getDocumentCache(); } catch (e) { return null; } }
function gridState_(name) {
  const c = gridCache_(), k = GRID.KEY + name;
  if (!c) return null;
  try {
    const n = Number(c.get(k + '_N') || 0), keys = [];
    if (!n) return null;
    for (let i = 0; i < n; i++) keys.push(k + '_' + i);
    const got = c.getAll(keys);
    let out = '';
    for (let i = 0; i < n; i++) { if (got[keys[i]] === undefined || got[keys[i]] === null) return null; out += got[keys[i]]; }
    return JSON.parse(out);
  } catch (e) { return null; }
}
function gridStateSave_(name, text) {
  const k = GRID.KEY + name, props = PropertiesService.getDocumentProperties();
  if (props.getProperty(k + '_N') !== null) { propSetBig_(k, ''); props.deleteProperty(k + '_N'); } // the properties' copy (before 1.133.0)
  const c = gridCache_();
  if (!c) return;
  const parts = {};
  let n = 0;
  for (let i = 0; i < text.length; i += GRID.PART) parts[k + '_' + (n++)] = text.slice(i, i + GRID.PART);
  parts[k + '_N'] = String(n);
  try { c.putAll(parts, GRID.CACHE_S); } catch (e) { try { c.remove(k + '_N'); } catch (e2) { /* مش مهم */ } }
}
/* The next draw of the tab writes everything again (its rows were changed or moved by something else). */
function gridReset_(name) {
  const props = PropertiesService.getDocumentProperties(), k = GRID.KEY + name;
  if (props.getProperty(k + '_N') !== null) { propSetBig_(k, ''); props.deleteProperty(k + '_N'); }
  const c = gridCache_();
  if (c) { try { c.remove(k + '_N'); } catch (e) { /* مش مهم */ } }
}
/* Rows [from..to] were written by something else: the next draw writes them again (only them). */
function gridForget_(name, from, to) {
  const st = gridState_(name);
  if (!st || !st.v) return;
  const drop = x => (String(x || '').length === 2 * GRID.SIG ? '-'.repeat(GRID.SIG) + x.slice(GRID.SIG) : ''); // its left part only (g.split)
  for (let r = from; r <= to && r <= st.v.length; r++) { st.v[r - 1] = drop(st.v[r - 1]); st.l[r - 1] = drop(st.l[r - 1]); }
  gridStateSave_(name, JSON.stringify(st));
}
/* Changed rows (0-based) → [[from, to]] 1-based, rows close together joined; too many → the whole page. */
function gridBlocks_(rows, R) {
  const out = [];
  rows.forEach(r => {
    const last = out[out.length - 1];
    if (last && r + 1 - last[1] <= GRID.GAP + 1) last[1] = r + 1; else out.push([r + 1, r + 1]);
  });
  return out.length > GRID.MAX_BLOCKS ? [[1, R]] : out;
}
/*
 * What a tab puts on after writeGrid_ (its boxes, lists, groups): due from before the page is written until it's all on
 * (1.121.0). A run Apps Script cut in between (6 minutes) left FALSE where the boxes were, and the next run, seeing the
 * page the same, never put them back: now it does. gridAfterStart_ returns whether the last run left them due.
 */
function gridAfterStart_(name) {
  const props = PropertiesService.getDocumentProperties(), due = !!props.getProperty('GA_' + name);
  if (!due) props.setProperty('GA_' + name, '1');
  return due;
}
function gridAfterDone_(name) { PropertiesService.getDocumentProperties().deleteProperty('GA_' + name); }
function writeGrid_(sh, g) {
  const R = Math.max(g.rows.length, 1), W = g.width || TODAY.WIDTH, props = PropertiesService.getDocumentProperties(), name = sh.getName();
  const pick = k => { const out = []; for (let r = 0; r < R; r++) { const line = []; for (let c = 0; c < W; c++) { const x = (g.rows[r] || [])[c]; line.push(x ? x[k] : (k === 'v' ? '' : k === 'fc' ? '#000000' : k === 'b' ? 'normal' : k === 'nf' ? 'General' : k === 'al' ? 'left' : null)); } out.push(line); } return out; };
  const v = pick('v'), live = (g.live || []).filter(x => x[0] <= R), still = v.map(r => r.slice());
  live.forEach(x => { still[x[0] - 1][x[1] - 1] = ''; });
  const look = [pick('nf'), pick('bg'), pick('fc'), pick('b'), pick('al')];
  if (g.wraps) look.push(pick('wr').map(r => r.map(x => !!x)), pick('va').map(r => r.map(x => x || 'bottom')));
  const dv = (g.dv || []).filter(x => x[0] <= R), mergeSig = sha_(JSON.stringify(g.merges)), dvSig = sha_(JSON.stringify(dv));
  const old = sh.getLastRow(), st = gridState_(name), today = todayKey_();
  const a1 = String(sh.getRange(1, 1).getValue()) === String(v[0][0]);
  // The kept block only while the page is there (a cleared tab is written whole).
  const K = g.keep && a1 && old > 0 ? { rows: Math.min(g.keep.rows, R), cols: Math.min(g.keep.cols, W) } : null;
  // A row's stamp: its left part (columns up to g.split) and the rest apart, so the kept block is left out of the comparison
  // without the rest of its rows looking changed when the block is kept one time and written another.
  const S = K ? K.cols : Math.min(g.split || 0, W);
  const sig = line => (S ? gridRowSig_(line.slice(0, S)) + gridRowSig_(line.slice(S)) : gridRowSig_(line));
  const vs = still.map(line => sig(line)), ls = still.map((line, r) => (S ? gridRowSig_(look.map(L => L[r].slice(0, S))) + gridRowSig_(look.map(L => L[r].slice(S)))
    : gridRowSig_(look.map(L => L[r]))));
  const differs = (a, b, r) => (K && r < K.rows ? String(a).slice(GRID.SIG) !== String(b || '').slice(GRID.SIG) : a !== b);
  // Writes rows [r1..r2]: the formats (fmt) and / or the values (val), around the kept block.
  const put = (r1, r2, fmt, val) => {
    const parts = K && r1 <= K.rows ? [[r1, Math.min(r2, K.rows), K.cols + 1], [K.rows + 1, r2, 1]] : [[r1, r2, 1]];
    parts.forEach(p => {
      if (p[1] < p[0] || p[2] > W) return;
      const rg = sh.getRange(p[0], p[2], p[1] - p[0] + 1, W - p[2] + 1), part = L => L.slice(p[0] - 1, p[1]).map(line => line.slice(p[2] - 1));
      if (fmt) {
        rg.setNumberFormats(part(look[0])).setBackgrounds(part(look[1])).setFontColors(part(look[2])).setFontWeights(part(look[3]))
          .setHorizontalAlignments(part(look[4]));
        if (g.wraps) rg.setWraps(part(look[5])).setVerticalAlignments(part(look[6]));
      }
      if (val) rg.setValues(part(v));
    });
  };
  const liveOut = () => live.forEach(x => { if (!(K && x[0] <= K.rows && x[1] <= K.cols)) sh.getRange(x[0], x[1]).setValue(v[x[0] - 1][x[1] - 1]); });
  // The kept block's part isn't known (another run wrote it): saved as unknown, so a draw that writes it writes it again.
  const known = list => list.map((x, r) => (K && r < K.rows ? '-'.repeat(GRID.SIG) + x.slice(GRID.SIG) : x));
  const save = () => gridStateSave_(name, JSON.stringify({ day: today, R: R, W: W, m: mergeSig, dv: dvSig, v: known(vs), l: known(ls) }));
  g.looked = false; g.restyled = false; g.wrote = []; g.kept = !!K;
  const all = !st || !st.v || st.day !== today || st.R !== R || st.W !== W || st.m !== mergeSig || st.dv !== dvSig || old > R || !a1;
  if (!all) {
    const fmtRows = [], valRows = [];
    for (let r = 0; r < R; r++) { if (differs(ls[r], st.l[r], r)) fmtRows.push(r); if (differs(vs[r], st.v[r], r)) valRows.push(r); }
    if (!fmtRows.length && !valRows.length) { liveOut(); return false; }
    const fb = gridBlocks_(fmtRows, R), vb = gridBlocks_(valRows, R);
    fb.forEach(b => put(b[0], b[1], true, false)); // formats first: a text column's '@' before its values
    vb.forEach(b => put(b[0], b[1], false, true));
    liveOut();
    g.restyled = fb.length > 0; g.wrote = fb.concat(vb);
    save();
    return true;
  }
  if (R > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), R - sh.getMaxRows());
  if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  const newMerges = !st || st.m !== mergeSig || !a1;
  if (newMerges) { sh.getRange(1, 1, Math.max(old, R), Math.max(W, sh.getLastColumn())).breakApart(); sh.setConditionalFormatRules([]); }
  put(1, R, true, true);
  liveOut();
  if (old > R) sh.getRange(R + 1, 1, old - R, Math.max(W, sh.getLastColumn())).clear();
  if (newMerges) g.merges.forEach(m => sh.getRange(m[0], m[1], m[2], m[3]).merge());
  writeGridDv_(sh, dv);
  ['GH_', 'GM_'].forEach(k => { if (props.getProperty(k + name) !== null) props.deleteProperty(k + name); }); // before 1.120.0
  g.looked = true; g.restyled = true; g.wrote = [[1, R]];
  save();
  return true;
}

/*
 * The page's boxes and lists (g.dv: [row, column, 'box' | [choices]]): the cells that had one last time lose it first, so
 * a box never stays on a row that moved.
 */
function writeGridDv_(sh, dv) {
  const props = PropertiesService.getDocumentProperties(), key = 'GV_' + sh.getName();
  let old = [];
  try { old = JSON.parse(props.getProperty(key) || '[]'); } catch (e) { old = []; }
  if (!old.length && !dv.length) return;
  old.forEach(x => { if (x[0] <= sh.getMaxRows()) sh.getRange(x[0], x[1]).setDataValidation(null); });
  dv.forEach(x => sh.getRange(x[0], x[1]).setDataValidation(gridDvRule_(x[2])));
  props.setProperty(key, JSON.stringify(dv.map(x => [x[0], x[1]])));
}
/* A box ('box') or a list to pick from ([choices], the first 500; anything else typed stays). */
function gridDvRule_(kind) {
  return kind === 'box' ? SpreadsheetApp.newDataValidation().requireCheckbox().build()
    : SpreadsheetApp.newDataValidation().requireValueInList(kind.slice(0, 500), true).setAllowInvalid(true).build();
}

/* Title bar + yellow header row. Returns the first data row. */
function todayHead_(g, r, c, width, title, headers) {
  g.set(r, c, title, { bg: TODAY.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(r, c + 1, width - 1, { bg: TODAY.DARK });
  g.merge(r, c, 1, width);
  headers.forEach((h, i) => g.set(r + 1, c + i, h, { bg: TODAY.YELLOW, b: 'bold', al: 'center' }));
  return r + 2;
}

function ratioOrBlank_(a, b, digits) { return b > 0 ? Math.round(a / b * Math.pow(10, digits)) / Math.pow(10, digits) : ''; }

/* Spend, platform purchases and purchase value per account today, from Ads Raw. */
function todayAccounts_(today) {
  const rows = { META: new Map(), TIKTOK: new Map() };
  ['META', 'TIKTOK'].forEach(p => accounts_(p).forEach(a => rows[p].set(a.id, { id: a.id, name: a.name || a.id, spend: 0, orders: 0, value: 0 })));
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, today).forEach(a => {
    if (asKey_(a[0]) !== today || !rows[a[1]]) return;
    const id = String(a[2]), m = rows[a[1]];
    if (!m.has(id)) m.set(id, { id: id, name: a[3] || id, spend: 0, orders: 0, value: 0 });
    const x = m.get(id);
    x.spend += num_(a[10]); x.orders += num_(a[13]); x.value += num_(a[14]);
  });
  return { META: Array.from(rows.META.values()), TIKTOK: Array.from(rows.TIKTOK.values()) };
}

/* Left side: the Daily Ad Closing table. */
function todayClosing_(g, today, sum, rows, gap) {
  const S = TODAY, pixel = cfgStr_('orders.method') === 'pixel';
  g.set(1, 1, (cfgStr_('business.name') || 'ADS').toUpperCase() + ' — DAILY AD CLOSING', { bg: S.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(1, 2, 6, { bg: S.DARK });
  g.merge(1, 1, 1, 7);
  const p = today.split('-').map(Number), shown = Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'dd-MMM-yyyy');
  [['Closing Date', shown], ['Status', 'LIVE — بيتحدث لوحده (نسخة الكود ' + APP.VERSION + ')'], ['Last Update', netStaleNote_() || nowText_()],
    ['Orders Source', pixel ? '⚠️ مشتريات البيكسل (مش أوردرات حقيقية)' : 'Shopify (UTM)']].forEach((x, i) => {
    g.set(3 + i, 1, x[0], { bg: S.LABEL, b: 'bold' });
    g.set(3 + i, 2, x[1], { al: 'right' });
  });
  g.live = [[5, 2]]; // Last Update: written every time, even when nothing else changed
  const totalNote = '(ACCOUNT: PLATFORM / TOTAL: SHOPIFY)';
  let r = 8 + (gap || 0); // gap: rows kept for the cards under the heading (30_shopify_tab.gs)
  ['PLATFORM', 'AD ACCOUNT NAME', 'AMOUNT SPENT', 'ORDERS ' + totalNote, 'CPP ' + totalNote, 'ROAS (ACCOUNT: META ROAS / TOTAL: SHOPIFY ROAS)',
    'AOV (ACCOUNT: META / TOTAL: SHOPIFY)']
    .forEach((h, i) => g.set(r, 1 + i, h, { bg: S.YELLOW, b: 'bold', al: 'center' }));
  r++;
  const accs = todayAccounts_(today), net = todayNetSales_(today);
  // AOV of the total rows like Shopify's: the products after their discounts, without shipping (Net Sales), ÷ the orders
  // that have it (an order not read yet waits for the next update).
  const netAov = keys => {
    const t = keys.filter(Boolean).reduce((a, k) => { const x = net.by[k] || { net: 0, n: 0 }; return { net: a.net + x.net, n: a.n + x.n }; }, { net: 0, n: 0 });
    return ratioOrBlank_(t.net, t.n, 2);
  };
  const line = (row, name, spend, orders, value, style, hasValue) => {
    g.set(row, 2, name, style);
    g.set(row, 3, Math.round(spend * 100) / 100, Object.assign({ nf: S.MONEY, al: 'right' }, style));
    g.set(row, 4, orders, Object.assign({ nf: S.COUNT, al: 'right' }, style));
    g.set(row, 5, ratioOrBlank_(spend, orders, 2), Object.assign({ nf: S.MONEY, al: 'right' }, style, style.bg ? {} : { bg: S.METRIC }));
    g.set(row, 6, hasValue ? ratioOrBlank_(value, spend, 2) : '', Object.assign({ nf: S.RATIO, al: 'right' }, style, style.bg ? {} : { bg: S.METRIC }));
    g.set(row, 7, hasValue ? ratioOrBlank_(value, orders, 2) : '', Object.assign({ nf: S.MONEY, al: 'right' }, style, style.bg ? {} : { bg: S.METRIC }));
  };
  // An account per row (col A: the platform, merged down them), its numbers from the platform itself.
  const block = (label, color, list, key) => {
    const first = r, items = list.length ? list : [{ name: '', spend: 0, orders: 0, value: 0 }];
    items.forEach(a => { line(r, a.name, a.spend, a.orders, a.value, {}, key === 'META'); r++; });
    g.set(first, 1, label, { bg: color, fc: '#ffffff', b: 'bold', al: 'center' });
    for (let i = first + 1; i < r; i++) g.cell(i, 1).bg = color;
    if (items.length > 1) g.merge(first, 1, items.length, 1);
  };
  // A total row: spend, and the store orders of the platforms in keys (Shopify: their orders and sales, AOV from Net Sales).
  const of = keys => keys.reduce((t, k) => { const x = sum.byPlatform[k]; if (x) { t.orders += x.orders; t.revenue += x.revenue; } return t; }, { orders: 0, revenue: 0 });
  const total = (label, style, spend, keys, note) => {
    const t = of(keys);
    g.set(r, 1, label, style);
    line(r, note, spend, t.orders, t.revenue, style, true);
    g.cell(r, 7).v = netAov(keys);
    r++;
  };
  // Meta's orders: by UTM, plus the orders with a trace of a Meta ad in the COD form (a campaign in the journey, or ordered
  // inside the Facebook / Instagram app: journeyPlatform_). DIRECT (no trace of an ad) has a row of its own, under GOOGLE.
  const dirNote = '';
  const metaSpend = (sum.byPlatform.META || {}).spend || 0, isMsg = a => !!a.id && isMsgAccount_(a.id);
  const msgAccs = accs.META.filter(isMsg), metaStyle = { bg: S.META_TOTAL, b: 'bold', fc: '#1d4ed8' };
  if (msgAccs.length) {
    // The messages account (accounts.messages_only, Chance 26) apart: the conversion accounts and CONVERSIONS TOTAL (their
    // spend, the orders of Meta ads), then MESSAGES with its spend only (no orders, CPP, ROAS or AOV, until the
    // chats' orders are tracked), then META TOTAL = the two accounts' spend with the orders of CONVERSIONS TOTAL.
    // The MANUAL (draft) orders keep their own row, above ORGANIC (BIO).
    const msgSpend = msgAccs.reduce((s, a) => s + a.spend, 0);
    block('META', S.META, accs.META.filter(a => !isMsg(a)), 'META');
    total('CONVERSIONS TOTAL', { bg: S.CONV_TOTAL, b: 'bold', fc: '#1d4ed8' }, metaSpend - msgSpend, ['META'], dirNote);
    g.set(r, 1, 'MESSAGES', { bg: S.MSG, fc: '#ffffff', b: 'bold', al: 'center' });
    line(r, msgAccs.map(a => a.name).join(' + ') + ' (صرف بس)', msgSpend, 0, 0, { b: 'bold' }, false);
    [4, 5, 6, 7].forEach(c => { g.cell(r, c).v = ''; });
    r++;
    total('META TOTAL', metaStyle, metaSpend, ['META'], 'الكونفرجن + صرف المسجات');
  } else {
    block('META', S.META, accs.META, 'META');
    total('META TOTAL', metaStyle, metaSpend, ['META'], dirNote);
  }
  block('TIKTOK', S.TIKTOK, accs.TIKTOK, 'TIKTOK');
  total('TIKTOK TOTAL', { bg: S.TT_TOTAL, b: 'bold' }, (sum.byPlatform.TIKTOK || {}).spend || 0, ['TIKTOK'], '');
  // Store orders with no ad source: no spend, so orders only. NO SOURCE shows only when some orders carry no data at all.
  // BIO (link in bio) is sure organic: its own row under MANUAL, not in META TOTAL. GOOGLE (Google search) the same, under BIO.
  // META OUT: orders from a Meta ad account that isn't in the sheet (no spend here), named by what they bought.
  const out = {};
  rows.forEach(x => { if (x[0] === today && x[1] === APP.META_OUT) out[x[2]] = (out[x[2]] || 0) + num_(x[8]); });
  const outNames = Object.keys(out).sort((a, b) => out[b] - out[a]).slice(0, 2).join(' / ');
  // DIRECT (from 1.117.0): orders with no trace of an ad (or that came from Facebook before and ordered later from a browser):
  // a row of its own, not in META TOTAL.
  [[APP.META_OUT, 'META (حساب مش معانا)', 'مش داخل في التوتال: ' + outNames],
    [APP.MANUAL, 'MANUAL (DRAFT)', 'أوردرات يدوي'], [APP.BIO, 'ORGANIC (BIO)', 'لينك البايو: أورجانيك أكيد'],
    [APP.GOOGLE, 'ORGANIC (GOOGLE / ChatGPT)', 'جوجل و ChatGPT: أورجانيك أكيد'],
    [APP.DIRECT, 'DIRECT (مالهاش أثر)', 'مفيش أي أثر لإعلان'],
    [APP.UNKNOWN_PLATFORM, 'NO SOURCE', 'من غير بيانات مصدر']].forEach(x => {
    const t = sum.byPlatform[x[0]] || { orders: 0, revenue: 0 };
    if ((x[0] === APP.UNKNOWN_PLATFORM || x[0] === APP.META_OUT) && !t.orders) return;
    const style = { bg: S.OTHER };
    g.set(r, 1, x[1], { bg: S.OTHER, b: 'bold' });
    g.set(r, 2, x[2], style);
    g.set(r, 3, '', style);
    g.set(r, 4, t.orders, Object.assign({ nf: S.COUNT, al: 'right' }, style));
    g.set(r, 5, '', style); g.set(r, 6, '', style);
    g.set(r, 7, netAov([x[0]]), Object.assign({ nf: S.MONEY, al: 'right' }, style));
    r++;
  });
  const grand = { bg: S.GRAND, b: 'bold' };
  g.set(r, 1, 'GRAND TOTAL', grand);
  line(r, '', sum.total.spend, sum.total.orders, sum.total.revenue, grand, true);
  // The same number as the AOV card (Shopify's own: products after discounts ÷ every store order, read this update), so the
  // two never differ; before the card is read today, the Net Sales of the orders read.
  const card = typeof shopTabCards_ === 'function' ? shopTabCards_() : null, aovCard = card && (card.cards || []).find(c => c.key === 'aov');
  const aov = aovCard && typeof aovCard.values[0] === 'number' && isFinite(aovCard.values[0]) ? Math.round(aovCard.values[0] * 100) / 100 : '';
  g.cell(r, 7).v = aov !== '' ? aov : ratioOrBlank_(net.total.net, net.total.n, 2);
  return r;
}

/*
 * Under the accounts: OFFERS & NEW TESTING, the campaigns to follow closely. They're the owner's choice, not the sheet's:
 * under each part a yellow cell with a list of the campaigns running now (Meta and TikTok, the messages account's too) picks
 * one into it, and the box in column A next to a campaign takes it out (todayPickEdit, an installable edit trigger, draws
 * this table alone again at once since 1.128.0: todayOffersRedraw_). A campaign stopped for 24 full hours (no ACTIVE ad since: TODAY_OFFERS.OFF_MS) leaves by itself.
 * Since 1.107.0 an ad set can be picked too (a test inside an old campaign), from the same list: under each campaign of more
 * than one ad set, its running ones, named "<ad set> (AD SET in <campaign>)" so typing part of a name finds it. Ads aren't.
 * The picks are kept in TODAY_PICKS: {offers, tests: [{key: 'META|id' (an ad set: 'META|adset:id', camp: its campaign's
 * id), name, acc, at, on (last time seen running, ms)}]}.
 * The first time (no TODAY_PICKS yet) they start from the campaigns the names used to pick (offers.keywords and "new
 * testing" / "new product"), so the table isn't empty; after that nothing is picked by name.
 * Each campaign a row, its name a link to its row in Meta Campaigns (MCP.LINKS, fixed in place by todayOfferRelink_), and
 * a TOTAL row under each part. Numbers of THIS MONTH only (its 1st up to today), not since each campaign started (that was
 * before 1.103.0): spend from Ads Raw (every day of the month is there), orders and sales = the Shopify orders of the
 * month whose UTM is the campaign's (like Duplication; DIRECT isn't shared out here), CPP = spend ÷ orders, Shopify ROAS =
 * sales ÷ spend, AOV = sales ÷ orders. Returns the last row.
 */
const TODAY_OFFERS = {
  TEST_RX: /new[\s_-]*test(ing)?|new[\s_-]*products?/i, OFFER: '#fde68a', TEST: '#c7d2fe', START: '2000-01-01',
  CELLS: 'TODAY_OFFER_CELLS', SIG: 'TODAY_OFFER_SIG', LINK_FC: '#1155cc',
  PICKS: 'TODAY_PICKS', PICK_CELLS: 'TODAY_PICK_CELLS', OFF_MS: 24 * 3600000,
  PARTS: [['offers', 'OFFERS'], ['tests', 'NEW TESTING']], ADD: '#fff2cc',
  // 1.128.0: the owner's picks counted (SEQ) and the last one drawn (DRAWN), for the quick draw after a pick
  // (todayOffersRedraw_); how long a pick waits for a running update (WAIT_MS), and until when after the pick the whole
  // tab may still be drawn in the same run (FULL_MS: the edit trigger has 6 minutes, and the drawing takes 2-3).
  TITLE: 'OFFERS & NEW TESTING — ', SEQ: 'TODAY_PICK_SEQ', DRAWN: 'TODAY_PICK_DRAWN', WAIT_MS: 150000, FULL_MS: 120000,
  DUE: 'TODAY_PICK_FULL_DUE', LATER_MS: 60000
};
/* The table's title on Today's day (the month, and up to today). */
function todayOffersTitle_(today) {
  const p = today.split('-').map(Number), noon = new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
  return TODAY_OFFERS.TITLE + Utilities.formatDate(noon, 'UTC', 'MMM-yyyy').toUpperCase() + ' (من أول الشهر لحد ' +
    Utilities.formatDate(noon, 'UTC', 'dd-MMM-yyyy') + ')';
}
/* How many picks / removals the owner made so far (a number that only grows). */
function todayPickSeq_() { return Number(PropertiesService.getDocumentProperties().getProperty(TODAY_OFFERS.SEQ) || 0); }
/* [label, regex] for each word of offers.keywords: spaces / _ / - in between are the same, and so is a plural (bundle = Bundles). */
function todayOfferWords_() {
  return cfgList_('offers.keywords').map(w => [w.toUpperCase(),
    new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s_-]+/g, '[\\s_-]*'), 'i')]);
}
/* Where each campaign's row is in Meta Campaigns, as drawn last: {gid, rows: {'META|id' / 'TIKTOK|id': row}}, or null. */
function todayOfferRows_() {
  try { return JSON.parse(propGetBig_(MCP.LINKS) || 'null'); } catch (e) { return null; }
}
/*
 * A cell that opens a campaign's or ad set's row in Meta Campaigns (key = todayPickKey_): a HYPERLINK, or the text when the
 * tab isn't there. alt: the ad set's campaign ('META|id'), when the ad set has no row of its own there.
 */
function todayOfferLink_(text, key, at, alt) {
  if (!at || at.gid === null || at.gid === undefined) return text;
  const row = key && at.rows ? at.rows[key] || (alt ? at.rows[alt] : null) : null;
  return '=HYPERLINK("#gid=' + at.gid + (row ? '&range=' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.charAt(MCP.NAME_COL - 1) + row : '') + '","' + String(text).replace(/"/g, '""') + '")';
}
/* The picks: {offers: [...], tests: [...]}, or null before the first time. */
function todayPicks_() {
  try {
    const x = JSON.parse(PropertiesService.getDocumentProperties().getProperty(TODAY_OFFERS.PICKS) || 'null');
    return x && Array.isArray(x.offers) && Array.isArray(x.tests) ? x : null;
  } catch (e) { return null; }
}
function todayPicksSave_(p) { PropertiesService.getDocumentProperties().setProperty(TODAY_OFFERS.PICKS, JSON.stringify(p)); }
/* The first time: the campaigns their names used to put here (running or spent today), so the table starts as it was. */
function todayPicksSeed_(camps) {
  const words = todayOfferWords_(), now = Date.now(), out = { offers: [], tests: [] };
  camps.forEach(c => {
    const x = { key: c.plat + '|' + c.id, name: c.name, acc: String(c.acc || ''), at: nowText_(), on: now };
    if (words.some(w => w[1].test(c.name))) out.offers.push(x); else if (TODAY_OFFERS.TEST_RX.test(c.name)) out.tests.push(x);
  });
  return out;
}
/* A pick's key: 'META|id' for a campaign (as before 1.107.0), 'META|adset:id' for an ad set. c: a dupData_ node with .plat. */
function todayPickKey_(c) { return c.plat + '|' + (c.level === 'adset' ? 'adset:' : '') + c.id; }
function todayPickIsSet_(key) { return String(key).indexOf('|adset:') > 0; }
/* What a pick's row says: its name, and (TikTok) / (AD SET) after it. */
function todayPickText_(x) { return x.name + (x.key.indexOf('TIKTOK|') === 0 ? ' (TikTok)' : '') + (todayPickIsSet_(x.key) ? ' (AD SET)' : ''); }
/*
 * A campaign's name in the list to pick from: TikTok's say so, and a name two campaigns have gets its account. An ad set:
 * its name first (to search by it), then its campaign's.
 */
function todayPickLabel_(c, dupNames, accName) {
  const tt = c.plat === 'TIKTOK' ? ' (TikTok)' : '';
  if (c.level === 'adset') return c.name + ' (AD SET in ' + c.parent.name + ')' + tt;
  return c.name + tt + (dupNames.has(c.plat + '|' + c.name) ? ' — ' + accName(c.acc) : '');
}

function todayOffers_(g, r, title, from, to) {
  const S = TODAY, at = todayOfferRows_(), cells = [], now = Date.now(), props = PropertiesService.getDocumentProperties();
  // Every day the sheet has, read once (the same full read Meta Campaigns does): every campaign it knows (to pick from), and
  // the numbers of this month.
  rawRows_(APP.T.ADS, ADS_HEADERS.length);
  if (ss_().getSheetByName(APP.T.ORDERS)) rawRows_(APP.T.ORDERS, ORDERS_HEADERS.length);
  // Campaigns and their ad sets (an ad set: a test inside an old campaign); ads aren't picked.
  const sets = c => c.kids.filter(k => k.level === 'adset');
  const month = dupData_(to.slice(0, 8) + '01', to), inMonth = new Map();
  ['META', 'TIKTOK'].forEach(p => month[p].camps.forEach(c => {
    inMonth.set(p + '|' + c.id, c.sum);
    sets(c).forEach(k => inMonth.set(p + '|adset:' + k.id, k.sum));
  }));
  const d = dupData_(TODAY_OFFERS.START, to), spent = new Set(), byKey = new Map(), msg = msgAccounts_();
  recentRows_(APP.T.ADS, ADS_HEADERS.length, 1, asKey_, from).forEach(a => {
    const day = asKey_(a[0]);
    if (!(day >= from && day <= to && num_(a[10]) > 0)) return;
    if (a[4]) spent.add(a[1] + '|' + a[4]);
    if (a[6]) spent.add(a[1] + '|adset:' + a[6]);
  });
  ['META', 'TIKTOK'].forEach(p => d[p].camps.forEach(c => {
    if (!c.name) return;
    byKey.set(p + '|' + c.id, Object.assign(c, { plat: p }));
    const list = sets(c);
    list.forEach(k => byKey.set(p + '|adset:' + k.id, Object.assign(k, { plat: p, acc: c.acc, parent: c, many: list.length > 1 })));
  }));
  const running = Array.from(byKey.values()).filter(c => c.on || spent.has(todayPickKey_(c))), runCamps = running.filter(c => c.level !== 'adset');

  // The picks: the first time from the names, then the owner's; one stopped for 24 full hours goes. g.pickSeq: the owner's
  // picks this drawing has (TODAY_OFFERS.DRAWN once it's on the sheet).
  const seq = todayPickSeq_();
  g.pickSeq = seq;
  let picks = todayPicks_(), changed = false;
  if (!picks) { picks = todayPicksSeed_(runCamps.filter(c => !msg.has(String(c.acc)) && (c.sum.spend > 0 || c.sum.utm > 0))); changed = true; }
  const gone = [];
  TODAY_OFFERS.PARTS.forEach(part => {
    picks[part[0]] = picks[part[0]].filter(x => {
      const c = byKey.get(x.key);
      if (c && c.on) { if (now - (x.on || 0) > 600000) { x.on = now; changed = true; } return true; }
      if (now - (x.on || 0) < TODAY_OFFERS.OFF_MS) return true;
      gone.push(x.name); changed = true;
      return false;
    });
  });
  // Not over a pick the owner made meanwhile (the edit trigger saves it while this runs): the next drawing does it then.
  if (changed && todayPickSeq_() === seq) {
    todayPicksSave_(picks);
    if (gone.length) setStatus_('TODAY_PICKS', 'اتشالت لوحدها (واقفة 24 ساعة): ' + gone.join('، '));
  }

  // This month's numbers (none this month: 0).
  const numsOf = x => { const sum = inMonth.get(x.key) || dupZero_(); return { spend: sum.spend, orders: sum.utm, rev: sum.rev }; };

  const W = 7;
  g.set(r, 1, title, { bg: S.DARK, fc: '#ffffff', b: 'bold', al: 'center' });
  g.fill(r, 2, W - 1, { bg: S.DARK });
  g.merge(r, 1, 1, W);
  r++;
  ['شيل ✓', 'CAMPAIGN / AD SET', 'AMOUNT SPENT (THIS MONTH)', 'ORDERS (SHOPIFY UTM)', 'CPP', 'SHOPIFY ROAS', 'AOV']
    .forEach((h, i) => g.set(r, 1 + i, h, { bg: S.YELLOW, b: 'bold', al: 'center', va: 'middle' }));
  r++;
  const numbers = (t, st) => {
    g.set(r, 3, Math.round(t.spend * 100) / 100, Object.assign({ nf: S.MONEY, al: 'right' }, st));
    g.set(r, 4, t.orders, Object.assign({ nf: S.COUNT, al: 'right' }, st));
    g.set(r, 5, ratioOrBlank_(t.spend, t.orders, 2), Object.assign({ nf: S.MONEY, al: 'right', bg: S.METRIC }, st));
    g.set(r, 6, ratioOrBlank_(t.rev, t.spend, 2), Object.assign({ nf: S.RATIO, al: 'right', bg: S.METRIC }, st));
    g.set(r, 7, ratioOrBlank_(t.rev, t.orders, 2), Object.assign({ nf: S.MONEY, al: 'right', bg: S.METRIC }, st));
  };
  // The list to pick from: running now or spent today, and not picked already. The campaigns by spend, each followed by
  // its running ad sets when it has more than one (a campaign of one ad set is that ad set).
  const picked = new Set(picks.offers.concat(picks.tests).map(x => x.key)), accs = accounts_('META').concat(accounts_('TIKTOK'));
  const accName = id => { const a = accs.find(x => String(x.id) === String(id)); return a ? a.name || a.id : String(id || ''); };
  const seen = {}, dupNames = new Set();
  runCamps.forEach(c => { const k = c.plat + '|' + c.name; if (seen[k]) dupNames.add(k); seen[k] = 1; });
  const bySpend = (a, b) => (b.sum.spend - a.sum.spend) || (a.name < b.name ? -1 : 1), choices = [];
  runCamps.slice().sort(bySpend).forEach(c => {
    if (!picked.has(todayPickKey_(c))) choices.push(c);
    running.filter(k => k.parent === c && k.many && !picked.has(todayPickKey_(k))).sort(bySpend).forEach(k => choices.push(k));
  });
  const labels = {};
  choices.forEach(c => {
    let label = todayPickLabel_(c, dupNames, accName);
    if (labels[label]) label += ' #' + String(c.id).slice(-4); // two ad sets of the same name in one campaign
    labels[label] = { key: todayPickKey_(c), name: c.name, acc: String(c.acc || ''), camp: c.level === 'adset' ? c.parent.id : '' };
  });
  const map = { add: {}, del: {}, labels: labels };
  g.dv = g.dv || [];

  TODAY_OFFERS.PARTS.forEach(part => {
    const list = picks[part[0]], color = part[0] === 'offers' ? TODAY_OFFERS.OFFER : TODAY_OFFERS.TEST;
    const nSets = list.filter(x => todayPickIsSet_(x.key)).length, nCamps = list.length - nSets;
    const count = (n, one) => n + ' ' + one + (n === 1 ? '' : 'S');
    g.set(r, 1, part[1] + ' (' + (nSets ? count(nCamps, 'CAMPAIGN') + ' + ' + count(nSets, 'AD SET') : count(list.length, 'CAMPAIGN')) + ')',
      { bg: color, b: 'bold', al: 'center', va: 'middle' });
    g.fill(r, 2, W - 1, { bg: color });
    g.merge(r, 1, 1, W);
    r++;
    const tot = { spend: 0, orders: 0, rev: 0 };
    list.map(x => ({ x: x, t: numsOf(x) })).sort((a, b) => b.t.spend - a.t.spend).forEach(y => {
      const x = y.x, st = { va: 'middle' }, text = todayPickText_(x), alt = x.camp ? x.key.split('|')[0] + '|' + x.camp : '';
      g.set(r, 1, false, { al: 'center', va: 'middle' });
      g.dv.push([r, 1, 'box']);
      map.del[r] = { part: part[0], key: x.key };
      cells.push({ r: r, c: 2, text: text, key: x.key, alt: alt });
      g.set(r, 2, todayOfferLink_(text, x.key, at, alt), Object.assign({ fc: TODAY_OFFERS.LINK_FC }, st));
      numbers(y.t, st);
      tot.spend += y.t.spend; tot.orders += y.t.orders; tot.rev += y.t.rev;
      r++;
    });
    if (list.length) {
      const st = { b: 'bold', va: 'middle' };
      g.set(r, 1, '', { bg: color });
      g.set(r, 2, 'TOTAL ' + part[1], Object.assign({ bg: color }, st));
      numbers(tot, st);
      r++;
    }
    // The yellow cell to pick a campaign into this part.
    g.set(r, 1, '➕', { al: 'center', va: 'middle', fc: '#6b7280' });
    if (choices.length) {
      g.set(r, 2, '', { bg: TODAY_OFFERS.ADD, va: 'middle' });
      g.dv.push([r, 2, Object.keys(labels)]);
      map.add[r] = part[0];
      g.set(r, 3, '← اختار كامبين أو أد سيت شغالة من الليستة (اكتب جزء من الاسم يدوّر) تتضاف لـ ' + part[1] + '، وعلّم ✓ جنب أي واحدة تشيلها',
        { fc: '#6b7280', va: 'middle' });
    } else g.set(r, 3, 'مفيش كامبينات ولا أد سيتس شغالة تانية تتضاف', { fc: '#6b7280', va: 'middle' });
    g.merge(r, 3, 1, W - 2);
    r++;
  });
  propSetBig_(TODAY_OFFERS.PICK_CELLS, JSON.stringify(map));
  // The link cells, for todayOfferRelink_ when Meta Campaigns is drawn after Today.
  props.setProperty(TODAY_OFFERS.CELLS, JSON.stringify(cells));
  props.setProperty(TODAY_OFFERS.SIG, sha_(JSON.stringify(cells.map(x => todayOfferLink_(x.text, x.key, at, x.alt)))));
  return r - 1;
}

/*
 * A pick or a removal typed in Today's OFFERS & NEW TESTING (row, column, value): changes TODAY_PICKS and says what
 * changed, or '' when the cell isn't one of them (or nothing changed).
 */
function todayPickApply_(row, col, value) {
  let map = null;
  try { map = JSON.parse(propGetBig_(TODAY_OFFERS.PICK_CELLS) || 'null'); } catch (e) { map = null; }
  if (!map) return '';
  const picks = todayPicks_() || { offers: [], tests: [] }, label = String(value === null || value === undefined ? '' : value).trim();
  const word = k => (TODAY_OFFERS.PARTS.find(x => x[0] === k) || [k, k])[1];
  if (col === 2 && map.add[row] && label) {
    const c = map.labels[label] || todayPickGuess_(map.labels, label), part = map.add[row];
    if (!c) return '';
    TODAY_OFFERS.PARTS.forEach(x => { picks[x[0]] = picks[x[0]].filter(y => y.key !== c.key); });
    picks[part].push(Object.assign({ key: c.key, name: c.name, acc: c.acc, at: nowText_(), on: Date.now() }, c.camp ? { camp: c.camp } : {}));
    todayPicksSave_(picks);
    todayPickSeqUp_();
    return c.name + ' اتضافت لـ ' + word(part);
  }
  if (col === 1 && map.del[row] && value === true) {
    const x = map.del[row], before = picks[x.part].length, item = picks[x.part].find(y => y.key === x.key);
    picks[x.part] = picks[x.part].filter(y => y.key !== x.key);
    if (picks[x.part].length === before) return '';
    todayPicksSave_(picks);
    todayPickSeqUp_();
    return (item ? item.name : x.key) + ' اتشالت من ' + word(x.part);
  }
  return '';
}
/*
 * Part of a name typed in the yellow cell and Enter, without picking from the list: the one name in the list that has it
 * (capitals or not), or null (none, or more than one: what it found is in Health, TODAY_PICKS).
 */
function todayPickGuess_(labels, text) {
  const t = String(text).replace(/^⏳\s*/, '').trim().toLowerCase(), hits = Object.keys(labels).filter(k => k.toLowerCase().indexOf(t) >= 0);
  if (hits.length === 1) return labels[hits[0]];
  setStatus_('TODAY_PICKS', '✗ "' + text + '" ' + (hits.length ? 'في أكتر من كامبين (' + hits.length + '): ' + hits.slice(0, 3).join('، ') +
    ' — اختار من الليستة' : 'مش في الليستة (الكامبينات والأد سيتس الشغالة بس)'));
  return null;
}
function todayPickSeqUp_() {
  const props = PropertiesService.getDocumentProperties();
  props.setProperty(TODAY_OFFERS.SEQ, String(todayPickSeq_() + 1));
}
/*
 * Installable edit trigger: a pick or a removal in Today shows in the table at once (1.128.0). Before, it waited 30 seconds at
 * most for a running update and then drew the whole of Today (a minute or more), or, the update still running, waited for
 * the next one (up to an hour). Now it waits for the running update (WAIT_MS) and draws the OFFERS & NEW TESTING table
 * alone (todayPickDraw_).
 */
function todayPickEdit(e) {
  const entered = Date.now();
  try {
    const rg = e && e.range;
    if (!rg || rg.getSheet().getName() !== APP.T.TODAY || rg.getNumRows() !== 1 || rg.getNumColumns() !== 1) return;
    const what = todayPickApply_(rg.getRow(), rg.getColumn(), rg.getValue());
    if (!what) {
      // Something typed in a yellow cell that isn't a name in the list: say so there (Health says which).
      if (rg.getColumn() === 2 && String(rg.getValue() || '').trim() && todayPickAddRow_(rg.getRow())) mcToast_(getStatus_('TODAY_PICKS'), 'ماتضافتش');
      return;
    }
    if (rg.getColumn() === 2) rg.setValue('⏳ ' + what);
    try { SpreadsheetApp.flush(); } catch (err) { /* مش مهم */ }
    const seq = todayPickSeq_(), run = tryLock_(() => todayPickDraw_(seq, entered), TODAY_OFFERS.WAIT_MS);
    const took = Math.round((Date.now() - entered) / 1000) + 'ث';
    if (run.skipped) todayPickFullLater_();
    if (run.skipped) setStatus_('TODAY_PICKS', '⏳ ' + what + ' — كان في تحديث شغال، هتظهر بعد دقيقة');
    else setStatus_('TODAY_PICKS', '✓ ' + what + ' — ' + ({ table: 'الجدول اترسم لوحده', full: 'Today كله اترسم', 'table+full': 'الجدول، وبعده Today كله (جروبات الستوك)',
      drawn: 'كانت اترسمت قبلها', later: 'مع الاختيار اللي بعدها', next: 'ماكانش في وقت، هتظهر بعد دقيقة' }[run.value] || run.value) + ' في ' + took);
    mcToast_(run.skipped ? 'هتظهر في التحديث الجاي' : what, run.skipped ? what : 'Today اتحدث');
  } catch (err) {
    console.log('todayPickEdit: ' + errText_(err));
    try { setStatus_('TODAY_PICKS', '✗ الاختيار: ' + errText_(err)); } catch (e2) { /* مش مهم */ }
  }
}
/* The row is one of the yellow cells to pick into (the last drawing's). */
function todayPickAddRow_(row) {
  try { const map = JSON.parse(propGetBig_(TODAY_OFFERS.PICK_CELLS) || 'null'); return !!(map && map.add[row]); } catch (e) { return false; }
}
/*
 * Under the lock, after pick number seq: nothing when a drawing since has it (an update, or the trigger of a later pick, which
 * will draw it too); else the table alone (todayOffersRedraw_), and the whole tab only when that can't be done, or when the
 * colors' row groups under it moved (whole rows: the right side moves around them) and there's time. Returns what it did.
 */
function todayPickDraw_(seq, entered) {
  const props = PropertiesService.getDocumentProperties();
  if (Number(props.getProperty(TODAY_OFFERS.DRAWN) || 0) >= seq) return 'drawn';
  if (todayPickSeq_() > seq) return 'later';
  resetCaches_();
  let how = 'full';
  try { how = todayOffersRedraw_(); } catch (err) { console.error('today offers redraw: ' + errText_(err)); gridReset_(APP.T.TODAY); how = 'full'; }
  if (how === 'done') return 'table';
  if (how === 'groups' && (Date.now() - entered > TODAY_OFFERS.FULL_MS || todayPickSeq_() > seq)) { todayPickFullLater_(); return 'table'; }
  if (how === 'full' && Date.now() - entered > TODAY_OFFERS.FULL_MS) { todayPickFullLater_(); return 'next'; } // no time left
  writeToday_();
  return how === 'groups' ? 'table+full' : 'full';
}
/*
 * The OFFERS & NEW TESTING table drawn again where it is, alone (A:G), like the whole drawing would draw it: a row more or
 * less moves what's under it on the left (A:G: the balances, the checklist, the stock) down or up with it, the right side
 * stays. The table is found on the tab itself (todayOffersFind_), so it works with a drawing of another day or of the code
 * before this one too; not found: 'full' (draw the whole tab). Returns 'done', or 'groups' when it moved the stock table
 * and that has colors' row groups (writeToday_ puts them right).
 */
function todayOffersRedraw_() {
  const sh = ss_().getSheetByName(APP.T.TODAY), props = PropertiesService.getDocumentProperties(), today = todayKey_(), W = 7;
  const at = sh ? todayOffersFind_(sh) : null;
  if (!at) return 'full';
  const title = todayOffersTitle_(today);
  const g = todayGrid_(), from = at.from, oldTo = at.to, end = todayOffers_(g, from, title, today, today), delta = end - oldTo;
  // The old table off: its merges and its boxes / lists.
  // The stock colors' row groups are whole rows: the left side moving under them would hide balances / checklist / stock rows
  // in a closed group. Off first (rows shown, which were open kept), the whole drawing after this makes them again.
  let groups = [];
  try { groups = JSON.parse(props.getProperty(TODAY_GROUPS) || '[]'); } catch (e) { groups = []; }
  if (delta !== 0 && groups.length) todayGroupsOff_(sh, groups);
  const old = sh.getRange(from, 1, oldTo - from + 1, W);
  old.breakApart();
  old.setDataValidation(null);
  // What's under it on the left goes down / up with it.
  if (delta > 0) {
    if (sh.getLastRow() + delta > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), delta);
    sh.getRange(oldTo + 1, 1, delta, W).insertCells(SpreadsheetApp.Dimension.ROWS);
  } else if (delta < 0) sh.getRange(end + 1, 1, -delta, W).deleteCells(SpreadsheetApp.Dimension.ROWS);
  // The table: formats first (a text column's '@' before its values), then the values, merges, boxes and lists.
  const n = end - from + 1, out = { v: [], nf: [], bg: [], fc: [], b: [], al: [], va: [] };
  const empty = { v: '', nf: 'General', bg: null, fc: '#000000', b: 'normal', al: 'left', va: 'bottom' };
  for (let r = from; r <= end; r++) {
    Object.keys(out).forEach(k => out[k].push([]));
    for (let c = 1; c <= W; c++) {
      const x = (g.rows[r - 1] || [])[c - 1];
      Object.keys(out).forEach(k => out[k][out[k].length - 1].push(x && x[k] !== undefined && x[k] !== null ? x[k] : empty[k]));
    }
  }
  const rg = sh.getRange(from, 1, n, W);
  rg.setNumberFormats(out.nf).setBackgrounds(out.bg).setFontColors(out.fc).setFontWeights(out.b).setHorizontalAlignments(out.al)
    .setVerticalAlignments(out.va);
  rg.setValues(out.v);
  g.merges.forEach(m => sh.getRange(m[0], m[1], m[2], m[3]).merge());
  const dv = g.dv || [];
  dv.forEach(x => sh.getRange(x[0], x[1]).setDataValidation(gridDvRule_(x[2])));
  // The boxes' and lists' cells as writeGridDv_ keeps them: the table's new ones, and the ones under it moved with it.
  const key = 'GV_' + sh.getName();
  let gv = [];
  try { gv = JSON.parse(props.getProperty(key) || '[]'); } catch (e) { gv = []; }
  gv = gv.filter(x => !(x[1] <= W && x[0] >= from && x[0] <= oldTo)).map(x => (x[1] <= W && x[0] > oldTo ? [x[0] + delta, x[1]] : x))
    .concat(dv.map(x => [x[0], x[1]]));
  props.setProperty(key, JSON.stringify(gv));
  // The next whole drawing writes these rows' left side again (they moved), and knows this pick is on the sheet.
  gridForget_(APP.T.TODAY, from, Math.max(sh.getLastRow(), oldTo));
  props.setProperty(TODAY_OFFERS.DRAWN, String(g.pickSeq));
  return delta !== 0 && groups.length ? 'groups' : 'done';
}
/*
 * The stock colors' row groups taken off, opened first so no row stays hidden (TODAY_GROUPS: none on the sheet now). The
 * products whose group was open are kept (TODAY_GROUPS_OPEN) for todayStockGroups_ to open again.
 */
function todayGroupsOff_(sh, groups) {
  const props = PropertiesService.getDocumentProperties();
  let open = [];
  try { open = JSON.parse(props.getProperty(TODAY_GROUPS_OPEN) || '[]'); } catch (e) { open = []; }
  groups.forEach(x => {
    try {
      const grp = sh.getRowGroup(x[1], 1);
      if (!grp) return;
      if (!grp.isCollapsed() && open.indexOf(x[0]) < 0) open.push(x[0]);
      grp.expand();
      grp.remove();
    } catch (e) { /* اتشال */ }
  });
  props.setProperty(TODAY_GROUPS_OPEN, JSON.stringify(open));
  props.setProperty(TODAY_GROUPS, '[]');
}
/*
 * One-time trigger (TODAY_OFFERS.LATER_MS after a pick): the whole of Today drawn when a pick's table moved the stock
 * groups and there was no time to draw it then, or the pick waited on a running update. Busy: tries again a minute later.
 */
function todayPickFull() {
  dropTriggers_('todayPickFull');
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty('TRIGGERS_PAUSED') || !props.getProperty(TODAY_OFFERS.DUE)) return;
  const run = tryLock_(() => { resetCaches_(); writeToday_(); props.deleteProperty(TODAY_OFFERS.DUE); }, 60000);
  if (run.skipped) { runLater_('todayPickFull', TODAY_OFFERS.LATER_MS); return; }
  setStatus_('TODAY_PICKS', '✓ Today كله اترسم بعد الاختيارات (الستوك والرصيد في مكانهم)');
}
/* Today drawn whole a little later (todayPickFull). */
function todayPickFullLater_() {
  PropertiesService.getDocumentProperties().setProperty(TODAY_OFFERS.DUE, String(Date.now()));
  try { runLater_('todayPickFull', TODAY_OFFERS.LATER_MS); } catch (e) { console.error('today pick later: ' + errText_(e)); }
}
/* The table on Today: {from: its title's row, to: the row of its last ➕ (one under each part)}, or null. Column A only. */
function todayOffersFind_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return null;
  const col = sh.getRange(1, 1, last, 1).getValues().map(r => String(r[0]));
  const from = col.findIndex(v => v.indexOf(TODAY_OFFERS.TITLE) === 0) + 1;
  if (!from) return null;
  for (let r = from, n = 0; r < last; r++) if (col[r] === '➕' && ++n === TODAY_OFFERS.PARTS.length) return { from: from, to: r + 1 };
  return null;
}
/* The edit trigger above exists. have: the triggers' function names. */
function ensureTodayPickTrigger_(have) {
  if (have.indexOf('todayPickEdit') >= 0) return;
  ScriptApp.newTrigger('todayPickEdit').forSpreadsheet(ss_()).onEdit().create();
}
/*
 * After Meta Campaigns is drawn (its rows move with every draw and with the period in B2): the campaign links in Today's
 * OFFERS & NEW TESTING table pointed again at the rows they have now, only when one of them changed.
 */
function todayOfferRelink_() {
  const props = PropertiesService.getDocumentProperties(), sh = ss_().getSheetByName(APP.T.TODAY);
  if (!sh) return;
  let cells = [];
  try { cells = JSON.parse(props.getProperty(TODAY_OFFERS.CELLS) || '[]'); } catch (e) { cells = []; }
  if (!cells.length) return;
  const at = todayOfferRows_(), links = cells.map(x => todayOfferLink_(x.text, x.key, at, x.alt)), sig = sha_(JSON.stringify(links));
  if (props.getProperty(TODAY_OFFERS.SIG) === sig) return;
  cells.forEach((x, i) => {
    if (x.r > sh.getLastRow()) return;
    const cell = sh.getRange(x.r, x.c);
    if (links[i].charAt(0) === '=') cell.setFormula(links[i]); else cell.setValue(links[i]);
  });
  props.setProperty(TODAY_OFFERS.SIG, sig);
}

/*
 * Net Sales (32_shopify_orders.gs: products after discounts, no shipping) of the day's store orders: {by: {platform: {net, n}},
 * total: {net, n}}, n = the orders that have it. Platforms as in Daily Log; the outside account's orders (META OUT) aren't in the total.
 */
function todayNetSales_(day) {
  const out = { by: {}, total: { net: 0, n: 0 } };
  if (!ss_().getSheetByName(APP.T.ORDERS)) return out;
  const net = grossSalesMap_(true), known = metaIdsOf_();
  recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, day).forEach(o => {
    if (asKey_(o[2]) !== day || !net.has(String(o[0]))) return;
    const k = outsideMeta_(o, known) ? APP.META_OUT : o[3], v = net.get(String(o[0])), x = out.by[k] = out.by[k] || { net: 0, n: 0 };
    x.net += v; x.n++;
    if (k !== APP.META_OUT) { out.total.net += v; out.total.n++; }
  });
  return out;
}

/* 3-hour snapshots: spend and store orders of the day so far at each hour in intraday.hours. Meta's: UTM and the form's trace (from 1.117.0 without DIRECT). */
function todaySlots_(g, r, today) {
  const S = TODAY, c = S.RIGHT_COL;
  r = todayHead_(g, r, c, 9, '3-HOUR PERFORMANCE CHECK — DAY TO DATE', ['TIME', 'META SPEND', 'ORDERS (META)', 'CPP (META)',
    'SHOPIFY ROAS (META)', 'TIKTOK SPEND', 'TIKTOK ORDERS', 'TIKTOK CPP', 'SHOPIFY ROAS (TIKTOK)']);
  const snaps = {}, intra = ss_().getSheetByName(APP.T.INTRA);
  if (intra) readRows_(intra, INTRA_HEADERS.length).forEach(x => {
    if (asKey_(x[0]) === today) snaps[intraSlot_(x[1]) + '|' + x[2]] = { spend: num_(x[3]), orders: num_(x[4]), revenue: x[6] === '' ? null : num_(x[6]) };
  });
  cfgList_('intraday.hours').map(Number).forEach(h => {
    const slot = (h === 0 ? 24 : h) + ':00', label = (h % 12 === 0 ? 12 : h % 12) + ':00 ' + (h > 0 && h < 12 ? 'AM' : h === 12 ? 'PM' : h === 0 ? 'AM' : 'PM');
    g.set(r, c, label, { b: 'bold', al: 'center' });
    ['META', 'TIKTOK'].forEach((p, i) => {
      let s = snaps[slot + '|' + p] || (snaps[slot + '|الإجمالي'] ? { spend: 0, orders: 0, revenue: 0 } : null);
      const at = c + 1 + i * 4;
      if (!s) return;
      g.set(r, at, Math.round(s.spend * 100) / 100, { nf: S.MONEY, al: 'right' });
      g.set(r, at + 1, s.orders, { nf: S.COUNT, al: 'right' });
      g.set(r, at + 2, ratioOrBlank_(s.spend, s.orders, 2), { nf: S.MONEY, al: 'right' });
      g.set(r, at + 3, s.revenue === null ? '' : ratioOrBlank_(s.revenue, s.spend, 2), { nf: S.RATIO, al: 'right' });
    });
    r++;
  });
  return r;
}

/* Meta benchmark: each metric's best month of the last 3 vs each Meta account today. Worse = red, better = green. */
function todayBenchmark_(g, r, today, shown) {
  const S = TODAY, c = S.RIGHT_COL, f = todayFunnel_(), accs = (f.today && f.today.day === today ? f.today.accounts : [])
    .concat(accounts_('META').filter(a => !(f.today && f.today.day === today && f.today.accounts.some(x => x.id === a.id)))
      .map(a => ({ id: a.id, name: a.name || a.id })));
  const months = f.best && f.best.months ? Object.keys(f.best.months).map(k => f.best.months[k]) : [], width = Math.max(2 + accs.length, 2);
  const total = months.length ? funnelMonthsTotal_(months) : null;
  const mon = k => Utilities.formatDate(new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 15)), 'UTC', 'MMM-yyyy');
  const span = f.best && f.best.from && f.best.to ? ' (' + mon(f.best.from) + ' → ' + mon(f.best.to) + ')' : '';
  r = todayHead_(g, r, c, width, 'META BENCHMARK vs TODAY | ' + shown,
    ['METRIC', 'LAST ' + S.BEST_MONTHS + ' MONTHS' + span].concat(accs.map(a => (a.error ? '⚠️ ' : '') + (isMsgAccount_(a.id) ? '💬 ' : '') + a.name)));
  S.METRICS.forEach(m => {
    const v3 = total ? funnelRatio_(total, m) : '', base = typeof v3 === 'number' && isFinite(v3) && v3 > 0 ? v3 : '', nf = { money: S.MONEY, pct: S.PCT, ratio: S.RATIO }[m[4]];
    g.set(r, c, m[0], { b: 'bold' });
    g.set(r, c + 1, base === '' ? '—' : base, { nf: nf, bg: S.AVG, al: 'center' });
    accs.forEach((a, i) => {
      const v = funnelRatio_(a.raw, m);
      let bg = null;
      if (v !== '' && base !== '' && v !== base && !isMsgAccount_(a.id)) bg = (m[5] ? v < base : v > base) ? S.GREEN : S.RED; // messages: not judged
      g.set(r, c + 2 + i, v === '' ? '—' : v, { nf: nf, bg: bg, al: 'center' });
    });
    r++;
  });
  return r;
}

/*
 * Meta orders since `from` (not from an account outside the sheet): its ad, the ad's product, the products ordered and
 * the order's total. all: every store order (DIRECT, MANUAL, TikTok ...: key = the platform) but the outside account's.
 */
function todayOrders_(from, all) {
  const osh = ss_().getSheetByName(APP.T.ORDERS), out = [];
  if (!osh) return out;
  const idx = adMapIndex_(), catAds = catalogAdIds_(), known = metaIdsOf_();
  recentRows_(APP.T.ORDERS, ORDERS_HEADERS.length, 2, sortKey_, from).forEach(o => {
    const d = asKey_(o[2]);
    if (!d || d < from || !(all || o[3] === 'META') || outsideMeta_(o, known)) return;
    const items = [];
    lineItems_(o[6]).forEach(li => {
      const name = productNameOf_(li.title), it = items.find(x => x.name === name);
      if (it) it.qty += li.qty; else items.push({ name: name, qty: li.qty });
    });
    out.push({ id: String(o[0]), d: d, ad: String(o[14] || ''), key: o[3] === 'META' ? orderAdProduct_(o, idx, catAds) : o[3], total: num_(o[7]),
      items: items.length ? items : [{ name: String(o[5] || APP.UNKNOWN_PRODUCT), qty: 1 }] });
  });
  return out;
}
/*
 * [[ordered product, orders]] for a list of orders. Each order counts once: on `prefer` (the ad's product) when the order
 * has it, else on the product with the most pieces. Other products in those orders show next to the name ("+ 3 منتجات تانية").
 */
function orderedList_(orders, prefer) {
  const n = {}, more = {};
  orders.forEach(o => {
    const main = o.items.some(i => i.name === prefer) ? prefer : o.items.reduce((a, b) => (b.qty > a.qty ? b : a)).name;
    n[main] = (n[main] || 0) + 1;
    more[main] = more[main] || [];
    o.items.forEach(i => { if (i.name !== main && more[main].indexOf(i.name) < 0) more[main].push(i.name); });
  });
  const label = (name, m) => name + (m.length === 1 ? ' + ' + m[0] : m.length === 2 ? ' + منتجين تانيين' : m.length ? ' + ' + m.length + ' منتجات تانية' : '');
  return Object.keys(n).sort((a, b) => ((b === prefer) - (a === prefer)) || (n[b] - n[a]) || (a < b ? -1 : 1)).map(i => [label(i, more[i]), n[i]]);
}
/*
 * The store orders of GRAND TOTAL (every order but the outside account's: Meta ads, DIRECT, MANUAL, TikTok ...) as pieces
 * per product: catalog ads' orders together in CATALOG, every other order's pieces each on its own product. Sales: the
 * order's total split over its products by their price in Products (by pieces when one has no price). Then the totals:
 * pieces, orders, sales, spend (Meta + TikTok), AOV and ROAS. A product's AOV: its share of the sales ÷ the orders that
 * have it (what it brings in an order, not the whole basket, so other products in the order don't count).
 */
function todayProducts_(g, r, title, from, to, rows, orders, bundles) {
  const S = TODAY, c = S.RIGHT_COL, by = {}, tot = { units: 0, orders: 0, revenue: 0, spend: 0 }, price = {}, mine = [];
  products_().forEach(p => { if (p.price > 0) price[p.name] = p.price; });
  rows.forEach(x => { if ((x[1] === 'META' || x[1] === 'TIKTOK') && x[0] >= from && x[0] <= to) tot.spend += num_(x[3]); });
  // inOrders: how many orders have the product; its AOV = its sales ÷ those orders
  const add = (n, units, revenue) => {
    const t = by[n] = by[n] || { units: 0, revenue: 0, inOrders: 0 };
    t.units += units; t.revenue += revenue; t.inOrders++;
  };
  orders.forEach(o => {
    if (o.d < from || o.d > to) return;
    const units = o.items.reduce((a, i) => a + i.qty, 0);
    tot.units += units; tot.orders++; tot.revenue += o.total;
    if (o.key === APP.CATALOG) { add(APP.CATALOG, units, o.total); return; }
    mine.push(o);
    const priced = o.items.every(i => price[i.name]), w = i => (priced ? price[i.name] : 1) * i.qty;
    const sum = o.items.reduce((a, i) => a + w(i), 0);
    o.items.forEach(i => add(i.name, i.qty, sum > 0 ? o.total * w(i) / sum : 0));
  });
  const along = boughtWith_(mine, bundles || new Map());
  r = todayHead_(g, r, c, 9, title, ['PRODUCT', 'PIECES', 'ALL ORDERS', 'REVENUE', 'SPEND', 'AOV', 'SHOPIFY ROAS', 'BOUGHT WITH (MOST)', 'BUNDLE']);
  const money = v => Math.round(v * 100) / 100;
  const line = (name, t, style0) => {
    const style = Object.assign({ va: 'middle' }, style0); // a row can be several lines tall (BOUGHT WITH)
    const num = (col, v, nf) => g.set(r, col, v, Object.assign({ nf: nf, al: 'right' }, style));
    g.set(r, c, name, style);
    num(c + 1, t.units, S.COUNT); num(c + 3, money(t.revenue), S.MONEY);
    if (t.orders !== undefined) {
      num(c + 2, t.orders, S.COUNT); num(c + 4, money(t.spend), S.MONEY); num(c + 5, ratioOrBlank_(t.revenue, t.orders, 2), S.MONEY);
      num(c + 6, ratioOrBlank_(t.revenue, t.spend, 2), S.RATIO);
    } else num(c + 5, ratioOrBlank_(t.revenue, t.inOrders, 2), S.MONEY);
    // BOUGHT WITH: each product on a row of its own (never one tall cell, which would stretch the tables on the left), and
    // the product's own cells merged down those rows.
    const lines = along[name] ? along[name].lines : [], n = Math.max(lines.length, 1);
    lines.forEach((x, i) => g.set(r + i, c + 7, x, Object.assign({}, style, { b: style.b === 'bold' && !i ? 'bold' : 'normal' })));
    if (along[name]) g.set(r, c + 8, along[name].bundle, Object.assign({ wr: n > 1 }, style)); // one row: never taller than the others
    if (n > 1) {
      for (let i = 1; i < n; i++) [0, 1, 2, 3, 4, 5, 6, 8].forEach(k => { g.set(r + i, c + k, '', style.bg ? { bg: style.bg } : {}); });
      [0, 1, 2, 3, 4, 5, 6, 8].forEach(k => g.merge(r, c + k, n, 1));
    }
    r += n;
  };
  if (by[APP.CATALOG]) line(APP.CATALOG, by[APP.CATALOG], { bg: S.CATALOG, b: 'bold' });
  Object.keys(by).filter(n => n !== APP.CATALOG)
    .sort((a, b) => (by[b].units - by[a].units) || (by[b].revenue - by[a].revenue) || (a < b ? -1 : 1))
    .forEach(n => line(n, by[n], {}));
  if (!tot.orders) { g.set(r, c, 'مفيش أوردرات في الفترة دي', { fc: '#6b7280' }); r++; }
  line('TOTAL', tot, { bg: S.TOTAL, b: 'bold' });
  return r;
}

/*
 * Product → { lines, text, bundle } over the orders of its row (catalog orders aren't on a product row): the products most
 * often in the same orders, one a line ("• Gloss: 12 (منهم 10 باندل)" = in 12 of its orders, 10 of them in one Shopify bundle
 * with it), and how many of its orders had it alone (lines: each on a row of its own in Today; text: the same, one cell);
 * bundle = the Shopify bundle it was most often bought in, a link to its page (bundles: orderBundlesMap_).
 */
function boughtWith_(orders, bundles) {
  const per = {}, urls = bundleUrls_(), out = {};
  orders.forEach(o => {
    const groups = bundles.get(o.id) || [], names = o.items.map(i => i.name);
    names.forEach(n => {
      const t = per[n] = per[n] || { orders: 0, alone: 0, with: {}, inBundle: {}, bundles: {} };
      t.orders++;
      if (names.length === 1) t.alone++;
      const mineB = groups.filter(b => b.items.indexOf(n) >= 0);
      mineB.forEach(b => { const x = t.bundles[b.id] = t.bundles[b.id] || { title: b.title, n: 0 }; x.n++; });
      names.forEach(m => {
        if (m === n) return;
        t.with[m] = (t.with[m] || 0) + 1;
        if (mineB.some(b => b.items.indexOf(m) >= 0)) t.inBundle[m] = (t.inBundle[m] || 0) + 1;
      });
    });
  });
  Object.keys(per).forEach(n => {
    const t = per[n], top = Object.keys(t.with).sort((a, b) => (t.with[b] - t.with[a]) || (a < b ? -1 : 1)).slice(0, 3);
    // One product a line, under each other (a cell with a lot in it is never one long line), then how often it was alone.
    const parts = top.map(m => '• ' + m + ': ' + t.with[m] + (t.inBundle[m] ? ' (منهم ' + t.inBundle[m] + ' باندل)' : ''));
    parts.push(top.length ? 'لوحده في ' + t.alone + ' من ' + t.orders + ' أوردر' : 'لوحده دايمًا (' + t.orders + ' أوردر)');
    const best = Object.keys(t.bundles).sort((a, b) => t.bundles[b].n - t.bundles[a].n)[0];
    let bundle = '';
    if (best) {
      const label = t.bundles[best].title + ' (' + t.bundles[best].n + ' أوردر)', url = urls[best];
      bundle = url ? '=HYPERLINK("' + url.replace(/"/g, '%22') + '","' + label.replace(/"/g, '""') + '")' : label;
    }
    out[n] = { lines: parts, text: parts.join('\n'), bundle: bundle };
  });
  return out;
}

/*
 * opt.keepTop (the 15-minute update): Today's top (A1:G up to GRAND TOTAL: cards, problem cards, accounts table) is left as
 * the 5-minute run wrote it, while that run drew it less than TODAY_FAST.KEEP_MS ago and it is the same shape. TODAY_KEPT_
 * says it was left (the update doesn't count as having read the top then).
 */
let TODAY_KEPT_ = false;
function writeToday_(opt) {
  opt = opt || {};
  TODAY_KEPT_ = false;
  if (takeIntraday_()) { try { takeIntraAds_(); } catch (e) { console.error('intraday ads: ' + errText_(e)); } }
  const sh = ensureTab_(APP.T.TODAY), today = todayKey_(), rows = dailyRows_(), sum = summarize_(rows, today, today), g = todayGrid_();
  const p = today.split('-').map(Number), noon = new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
  const shown = Utilities.formatDate(noon, 'UTC', 'dd-MMM-yyyy'), month = Utilities.formatDate(noon, 'UTC', 'MMM-yyyy');
  const gap = todayCardRows_(), cards = gap && todayCardsReady_(), view = cards ? todayCardCells_(g) : gap ? todayCardNote_(g) : null;
  let left = todayClosing_(g, today, sum, rows, gap) + 2;
  const topShape = todayTopShape_(g, today, left - 2, gap, cards); // for the 5-minute run (45_today_fast.gs)
  let offers = false; // the picks this drawing has are on the sheet after it (TODAY_OFFERS.DRAWN)
  try { left = todayOffers_(g, left, todayOffersTitle_(today), today, today) + 2; offers = true; } catch (e) { console.error('today offers: ' + errText_(e)); }
  try { todayChecklist_(g, left); } catch (e) { console.error('today checklist: ' + errText_(e)); } // column G, next to the balances
  todayCampaignWarning_(g, todayStockCover_(g, todayBalances_(g, left, today) + 1, today) + 1);
  let r = todaySlots_(g, 1, today) + 1;
  r = todayBenchmark_(g, r, today, shown) + 1;
  const orders = todayOrders_(today.slice(0, 8) + '01', true), bundles = orderBundlesMap_();
  r = todayProducts_(g, r, 'PRODUCT PERFORMANCE — TODAY | ' + shown, today, today, rows, orders, bundles) + 1;
  todayProducts_(g, r, 'PRODUCT PERFORMANCE — THIS MONTH | ' + month, today.slice(0, 8) + '01', today, rows, orders, bundles);
  todayProblemCells_(g); // the problem cards, top right of Closing Date (40_today_problems.gs)
  todayMakeRoom_(g);
  const props = PropertiesService.getDocumentProperties();
  const keep = !!opt.keepTop && props.getProperty(TODAY_FAST.SHAPE_KEY) === topShape && sh.getLastRow() >= left - 2 &&
    Date.now() - Number(props.getProperty(TODAY_FAST.AT_KEY) || 0) < TODAY_FAST.KEEP_MS;
  g.split = 7; // the top's columns, stamped apart (writeGrid_)
  if (keep) g.keep = { rows: left - 2, cols: 7 };
  else if (props.getProperty(TODAY_FAST.SHAPE_KEY) !== topShape) gridReset_(APP.T.TODAY); // the table's shape changed: rows moved
  const drew = writeGrid_(sh, g);
  TODAY_KEPT_ = !!g.kept;
  props.setProperty(TODAY_FAST.SHAPE_KEY, topShape);
  if (offers) props.setProperty(TODAY_OFFERS.DRAWN, String(g.pickSeq));
  try { todayStockGroups_(sh, g); } catch (e) { console.error('today groups: ' + errText_(e)); }
  props.deleteProperty(TODAY_OFFERS.DUE); // a pick's later whole drawing (todayPickFull) isn't needed now
  // The problem cards are rich text the page can't hold: written again when their rows were written (or anything on them changed).
  const cardsHit = !g.kept && g.wrote.some(b => b[0] <= TPROB.LAST_ROW && b[1] >= TPROB.ROW);
  try { todayProblemLinks_(sh, cardsHit); } catch (e) { setStatus_('TODAY_CARDS', '✗ كروت المشاكل: ' + errText_(e)); }
  if (cards && drew && !g.kept) todayCardCharts_(sh, view); // and only when something on them changed (their own stamp)
  if (!g.looked) return; // the fixed look below: once a day, or when the page moved
  sh.setFrozenRows(0);
  [[1, 150], [2, 210], [3, 120], [4, 130], [5, 130], [6, 130], [7, 130], [8, 24], [9, 300], [10, 260]].forEach(w => sh.setColumnWidth(w[0], w[1]));
  for (let col = 11; col <= TODAY.WIDTH; col++) sh.setColumnWidth(col, 125);
  sh.setColumnWidth(TODAY.RIGHT_COL + 7, 380); sh.setColumnWidth(TODAY.RIGHT_COL + 8, 240); // BOUGHT WITH and BUNDLE in the product tables
  sh.getRange(8 + gap, 1, 1, 7).setWrap(true);
  sh.getRange(1, 1, 6, 9).setFontSize(10); // the cards were cells here before (1.45): back to normal
  todayProblemRows_(sh);
  if (cards) todayCardModeRule_(sh);
}
