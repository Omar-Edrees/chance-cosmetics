/* Locks, timing, dates, normalization, sheet writing. */

let LOCK_DEPTH_ = 0;
/* Apps Script stops a run at 6 minutes. Long loops check this and leave the rest for the next run. */
let DEADLINE_ = 0;
/* What rebuildViews_ left for the next update because the run was out of time (shown in the LIVE status). */
let VIEWS_LEFT_ = [];
function timeLeft_() { return !DEADLINE_ || Date.now() < DEADLINE_; }
/* More than ms left before the run's deadline (none set: always). */
function timeFor_(ms) { return !DEADLINE_ || DEADLINE_ - Date.now() > ms; }
/*
 * A menu button's run sets LOCK_UNTIL_: its locks wait for an update that's writing the tabs until then (a 15-minute
 * update can hold the lock for 2-3 minutes), not a minute each and then an error after all the reading was done.
 */
let LOCK_UNTIL_ = 0;
function lockWait_() { return LOCK_UNTIL_ ? Math.max(5000, LOCK_UNTIL_ - Date.now()) : 60000; }
function withLock_(fn, waitMs) {
  if (LOCK_DEPTH_) return fn();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || lockWait_())) throw new Error('في تحديث تاني شغال دلوقتي. استنى دقيقة وجرّب تاني.');
  LOCK_DEPTH_++;
  try { return fn(); } finally { LOCK_DEPTH_--; lock.releaseLock(); }
}
/* For triggers: skip quietly if busy (after waitMs, default 5s); the next run catches up. */
function tryLock_(fn, waitMs) {
  if (LOCK_DEPTH_) return { skipped: false, value: fn() };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || 5000)) return { skipped: true };
  LOCK_DEPTH_++;
  try { return { skipped: false, value: fn() }; } finally { LOCK_DEPTH_--; lock.releaseLock(); }
}
function time_(label, fn) {
  const t = Date.now();
  try { return fn(); } finally { console.log('⏱ ' + label + ': ' + ((Date.now() - t) / 1000).toFixed(1) + 's'); }
}

/* Dates are stored as text yyyy-MM-dd so time zones never shift them. */
const DAYKEY_CACHE_ = new Map();
function dayKey_(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  const tz = tz_(), bucket = tz + '|' + Math.floor(d.getTime() / 900000);
  let v = DAYKEY_CACHE_.get(bucket);
  if (v === undefined) { v = Utilities.formatDate(d, tz, 'yyyy-MM-dd'); DAYKEY_CACHE_.set(bucket, v); }
  return v;
}
function todayKey_() { return dayKey_(new Date()); }
function shiftKey_(key, days) {
  const p = key.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + days)).toISOString().slice(0, 10);
}
function asKey_(v) {
  if (v instanceof Date) return dayKey_(v);
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}
function nowText_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm'); }

/* Arabic-aware normalization for matching names, products and UTMs. */
function digits_(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0));
}
function norm_(v) {
  return digits_(v).toLowerCase()
    .replace(/[​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[|\\\/_\-–—:;,+()[\]{}"'.!?]+/g, ' ').replace(/\s+/g, ' ').trim();
}
/* Whole-token containment: "ab" matches "x ab y", not "xaby". */
function hasToken_(text, token) {
  if (!token) return false;
  return (' ' + text + ' ').indexOf(' ' + token + ' ') >= 0;
}
function phone10_(v) {
  const d = typeof v === 'number' ? String(Math.round(v)) : digits_(v).replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}
function num_(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }
function round2_(v) { return Math.round(v * 100) / 100; }
function sha_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8));
}

function ss_() { return SpreadsheetApp.getActive(); }
function tab_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('التاب مش موجود: ' + name + ' — شغّل الإعداد من المنيو.');
  return sh;
}
function ensureTab_(name, headers) {
  let sh = ss_().getSheetByName(name);
  if (!sh) sh = ss_().insertSheet(name);
  if (headers && headers.length) {
    if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
    const cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    if (cur.every(v => v === '' || v === null)) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold')
        .setBackground('#1f2937').setFontColor('#ffffff').setWrap(true);
      sh.setFrozenRows(1);
    }
  }
  return sh;
}
/* Read all data rows (row 2+) of the first `cols` columns. */
function readRows_(sh, cols) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, cols).getValues().filter(r => r.some(v => v !== '' && v !== null));
}
/*
 * Rows of a tab, read once per run: Ads Raw, Orders Raw, Ad Map... are read by many views, and each read of a big tab
 * costs seconds. Every write through writeRows_ / writeSortedBlock_ drops the copy. Don't change the rows you get.
 */
let RAW_ = {};
/* Indexes built from those rows (Ad Map, catalog ads): rebuilt only when the rows they came from were read again. */
let IDX_ = {};
function rawRows_(name, cols) {
  const k = name + '|' + cols;
  if (!RAW_[k]) { const sh = ss_().getSheetByName(name); RAW_[k] = sh ? readRows_(sh, cols) : []; }
  return RAW_[k];
}
function dropRaw_(name) { Object.keys(RAW_).forEach(k => { if (k.split('|')[0] === name) delete RAW_[k]; }); }
/*
 * Rows of a newest-first tab (Ads Raw, Orders Raw, Catalog Raw, Daily Log) down to key `since`: read from the top in
 * chunks and stop at the first older row, so "this month" never reads the whole history. A read already done down to an
 * older day is cut, not read again (Meta Campaigns asks for 10 periods of the same orders in one drawing).
 */
function recentRows_(name, cols, keyCol, keyFn, since) {
  const all = RAW_[name + '|' + cols];
  if (all) return all.filter(r => keyFn(r[keyCol - 1]) >= since);
  const k = name + '|' + cols + '|' + keyCol + '|' + since;
  if (RAW_[k]) return RAW_[k];
  const pre = name + '|' + cols + '|' + keyCol + '|', wider = Object.keys(RAW_).filter(x => x.indexOf(pre) === 0 && x.slice(pre.length) <= since)
    .sort((a, b) => (a < b ? 1 : -1))[0];
  if (wider) {
    const out = [];
    for (const x of RAW_[wider]) {
      const key = keyFn(x[keyCol - 1]);
      if (!key) continue;
      if (key < since) break;
      out.push(x);
    }
    return (RAW_[k] = out);
  }
  const sh = ss_().getSheetByName(name), out = [];
  RAW_[k] = out;
  if (!sh) return out;
  const last = sh.getLastRow();
  for (let r = 2; r <= last; r += 1000) {
    const part = sh.getRange(r, 1, Math.min(1000, last - r + 1), cols).getValues();
    for (const x of part) {
      const key = keyFn(x[keyCol - 1]);
      if (!key) continue;
      if (key < since) return out;
      out.push(x);
    }
  }
  return out;
}

/*
 * Replace all data rows. textCols: 1-based columns forced to text before writing (IDs, dates).
 * Nothing is written when the rows are the same as last time, and old rows are overwritten in place (never cleared
 * first), so a tab never shows empty while it updates. Returns true if it wrote.
 */
function writeRows_(sh, rows, cols, textCols) {
  dropRaw_(sh.getName());
  const last = sh.getLastRow(), props = PropertiesService.getDocumentProperties(), key = 'WH_' + sh.getName();
  const hash = sha_(cols + '|' + JSON.stringify(rows));
  if (props.getProperty(key) === hash && last === (rows.length ? rows.length + 1 : Math.min(last, 1))) return false;
  if (rows.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  (textCols || []).forEach(c => sh.getRange(2, c, Math.max(rows.length, 1), 1).setNumberFormat('@'));
  if (rows.length) sh.getRange(2, 1, rows.length, cols).setValues(rows);
  if (last > rows.length + 1) sh.getRange(rows.length + 2, 1, last - rows.length - 1, cols).clearContent();
  props.setProperty(key, hash);
  return true;
}

/* Sortable text of a key cell: yyyy-MM-dd, or yyyy-MM-dd HH:mm for a date-time. */
function sortKey_(v) {
  if (v instanceof Date) return isNaN(v) ? '' : Utilities.formatDate(v, tz_(), 'yyyy-MM-dd HH:mm');
  return String(v === null || v === undefined ? '' : v).trim();
}
/*
 * A tab sorted newest first by column keyCol (1-based, its text from keyFn): replace only the rows whose key is in [lo..hi].
 * block(oldRows) gets the rows now in that range and returns the new ones (sorted the same way). Rows are inserted
 * or deleted around the block, so an update of today reads and writes today only, not months of history.
 * A tab that isn't sorted yet (old versions) is rewritten whole once, through block(all rows in range) + the rest.
 */
function writeSortedBlock_(sh, cols, keyCol, keyFn, lo, hi, block, textCols, sortFn) {
  dropRaw_(sh.getName());
  PropertiesService.getDocumentProperties().deleteProperty('WH_' + sh.getName());
  const last = sh.getLastRow();
  const keys = last >= 2 ? sh.getRange(2, keyCol, last - 1, 1).getValues().map(r => keyFn(r[0])) : [];
  const inRange = k => k >= lo && k <= hi;
  if (!keys.every((k, i) => k && (i === 0 || keys[i - 1] >= k))) {
    const all = readRows_(sh, cols).filter(r => keyFn(r[keyCol - 1])), k = r => keyFn(r[keyCol - 1]);
    const out = block(all.filter(r => inRange(k(r)))).concat(all.filter(r => !inRange(k(r))));
    if (sortFn) out.sort(sortFn);
    writeRows_(sh, out, cols, textCols);
    return out.length;
  }
  let a = 0;
  while (a < keys.length && keys[a] > hi) a++;
  let e = a;
  while (e < keys.length && keys[e] >= lo) e++;
  const start = 2 + a, L = e - a, old = L ? sh.getRange(start, 1, L, cols).getValues() : [];
  const out = block(old), N = out.length;
  if (N > L) {
    sh.insertRowsAfter(start + L - 1, N - L);
    sh.getRange(start, 1, N, cols).setFontWeight('normal').setBackground(null).setFontColor('#000000'); // not the header's look
  }
  if (N < L) {
    if (sh.getMaxRows() - (L - N) >= 2) sh.deleteRows(start + N, L - N);
    else sh.getRange(start + N, 1, L - N, cols).clearContent();
  }
  if (N) {
    (textCols || []).forEach(c => sh.getRange(start, c, N, 1).setNumberFormat('@'));
    sh.getRange(start, 1, N, cols).setValues(out);
  }
  return keys.length - L + N;
}
/*
 * Google keeps 500 KB of a file's properties (PropertiesService) and refuses any write past that ("You have exceeded the
 * property storage quota"), which stopped ⚡ (1.131.0). propsGuard_ runs at the start of every update: past PROPS.HIGH (or
 * force, after that error) it drops what the sheet makes again by itself, in this order, until under PROPS.LOW:
 *   1. pieces of a big value (propSetBig_) left over past its _N,
 *   2. the drawings' stamps (GS_ / BS_ / WH_: the next drawing writes the tab whole once),
 *   3. the catalog kinds of Meta Campaigns (MCAMP_CAT_KIND: read again from Meta, the ads running now only),
 *   4. any other value in pieces bigger than PROPS.BIG (all are reads or drawings made again), the biggest first.
 * What it takes and the biggest ones are in Health (مساحة الإعدادات المخفية), so what grows is known.
 */
const PROPS = {
  LIMIT: 500 * 1024, HIGH: 380 * 1024, LOW: 250 * 1024, BIG: 8 * 1024,
  WITH: { MCAMP_LIFE: ['MCAMP_LIFE_DAY'], MCAMP_CAT_KIND: ['MCAMP_CAT_KIND_DAY'], MCAMP_STATUS: ['MCAMP_ADS_AT'], SHOP_COLLECTIONS: ['SHOP_COLLECTIONS_DAY'] }
};
function propBytes_(s) {
  s = String(s);
  let n = s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) n += c > 2047 ? 2 : 1; }
  return n;
}
function propsQuotaErr_(e) { return /property storage quota/i.test(String(e && e.message ? e.message : e)); }
function propsGuard_(force) {
  const props = PropertiesService.getDocumentProperties(), all = props.getProperties();
  const size = k => propBytes_(k) + propBytes_(all[k]);
  let total = Object.keys(all).reduce((t, k) => t + size(k), 0);
  const before = total, dropped = [];
  const drop = k => { if (!(k in all)) return; total -= size(k); props.deleteProperty(k); delete all[k]; dropped.push(k); };
  const fam = k => k.replace(/_(\d+|N)$/, '');
  const tiers = [
    () => Object.keys(all).forEach(k => {
      const m = /^(.*)_(\d+)$/.exec(k);
      if (m && (m[1] + '_N') in all && Number(m[2]) >= Number(all[m[1] + '_N'])) drop(k);
    }),
    () => Object.keys(all).filter(k => /^(GS_|BS_|WH_)/.test(k)).forEach(drop),
    () => Object.keys(all).filter(k => fam(k) === 'MCAMP_CAT_KIND').forEach(drop),
    // 4. Every other big value kept in pieces (propSetBig_): all of them are reads or drawings the next update makes again;
    //    the day it was read goes with it, so it's read again today, not tomorrow.
    () => {
      const famSize = {};
      Object.keys(all).forEach(k => { famSize[fam(k)] = (famSize[fam(k)] || 0) + size(k); });
      Object.keys(famSize).filter(f => (f + '_N') in all && famSize[f] > PROPS.BIG).sort((a, b) => famSize[b] - famSize[a]).forEach(f => {
        if (!force && total <= PROPS.LOW) return;
        Object.keys(all).filter(k => fam(k) === f).forEach(drop);
        (PROPS.WITH[f] || []).forEach(drop);
      });
    }
  ];
  if (force || total > PROPS.HIGH) for (let i = 0; i < tiers.length && (force || total > PROPS.LOW); i++) tiers[i]();
  const fams = {};
  Object.keys(all).forEach(k => { fams[fam(k)] = (fams[fam(k)] || 0) + size(k); });
  const top = Object.keys(fams).sort((a, b) => fams[b] - fams[a]).slice(0, 5).map(k => k + ': ' + Math.round(fams[k] / 1024) + 'KB');
  const kb = n => Math.round(n / 1024) + 'KB';
  try {
    setStatus_('PROPS', (total > PROPS.HIGH ? '⚠️ ' : '✓ ') + kb(total) + ' من ' + kb(PROPS.LIMIT) +
      (dropped.length ? '\nاتمسح ' + dropped.length + ' (كان ' + kb(before) + '): بيتعمل تاني لوحده' : '') + '\nالأكبر:\n' + top.join('\n'));
  } catch (e) { console.error('props status: ' + errText_(e)); }
  return { before: before, total: total, dropped: dropped.length };
}
function setStatus_(key, msg) { PropertiesService.getDocumentProperties().setProperty('STATUS_' + key, nowText_() + '  ' + msg); }
function getStatus_(key) { return PropertiesService.getDocumentProperties().getProperty('STATUS_' + key) || 'لسه ما اشتغلش'; }
function alert_(msg) { try { SpreadsheetApp.getUi().alert(String(msg)); } catch (e) { console.log(String(msg)); } }
function errText_(e) {
  const props = PropertiesService.getUserProperties();
  let t = String(e && e.message ? e.message : e);
  ['META_TOKEN', 'TIKTOK_TOKEN', 'TIKTOK_APP_SECRET'].forEach(k => { const tok = props.getProperty(k); if (tok) t = t.split(tok).join('[مخفي]'); });
  return t;
}
function resetCaches_() { IDX_ = {}; CFG_ = null; PRODUCTS_ = null; KNOWN_PRODUCTS_ = null; RAW_ = {}; PAGE_NAMES_ = null; SHOP_CATALOG_ = null; CAMP_TARGET_ = {}; AT_CAT_ = null; MSG_TOPIC_ = {}; ECON_ = {}; }
