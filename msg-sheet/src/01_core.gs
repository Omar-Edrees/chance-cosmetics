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
