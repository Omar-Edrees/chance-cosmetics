/* ---------- The store's break-even ROAS (be.roas). The tab "تعادل الحسابات" isn't drawn since 1.108.0. ---------- */
/* EXT.live: be.roas تلقائي = the store's break-even of its last 3 months, written in Settings when it changes. */
function syncBeRoasCell_() {
  if (beRoasFixed_()) return;
  const q = econStoreQ_(), st = ss_().getSheetByName(APP.T.SETTINGS);
  if (!q || !st) return;
  const v = round2_(q.roas), keys = st.getRange(1, 1, st.getLastRow(), 2).getValues(), i = keys.findIndex(r => String(r[0]).trim() === 'be.roas');
  if (i < 0 || Number(keys[i][1]) === v) return;
  st.getRange(i + 1, 2).setValue(String(v));
  CFG_ = null;
}
function beRoas_(aov) {
  const x = beRoasRaw_(aov), F = beFloor_();
  if (x.v && F > 0 && x.v < F) return { v: F, src: x.src + '، وأقل من ' + F + ' فبقت ' + F + ' (be.min_roas)', raw: x.v };
  return x;
}
/*
 * The store's break-even ROAS before the floor (be.roas, for Actions and Analysis; never a campaign's), after the
 * fixed costs (econStoreQ_; pre = before them):
 * be.roas_mode ثابت = be.roas as typed; تلقائي = the store's orders of the last 3 closed months (econStoreQ_, the same steps
 * as a campaign's), written into be.roas by syncBeRoasCell_. Without the cost tab: the costs in Settings, else be.roas.
 */
function beRoasFixed_() { return /ثابت|fixed|manual/i.test(cfgStr_('be.roas_mode')); }
function beRoasRaw_(aov) {
  const manual = cfgNum_('be.roas');
  if (beRoasFixed_() && manual > 0) return { v: manual, src: 'ثابت: مكتوب في Settings (be.roas_mode)' };
  const q = econStoreQ_();
  if (q) {
    const w = econWindows_(), pct = econFixPct_();
    return { v: round2_(q.roas), pre: q.pre ? round2_(q.pre) : null, src: 'تلقائي: من أوردرات المتجر ' + econSpan_(w.Q.from, w.Q.to) + ' وتاب ' + ECON.TAB +
      (pct > 0 ? '، بعد المصاريف الثابتة (' + econPct_(pct) + ' من قيمة الأوردر المتسلّم' + (q.pre ? '، وقبلها ' + round2_(q.pre) : '') + ')' : '') };
  }
  const cogs = cfgNum_('costs.cogs_pct'), ship = cfgNum_('costs.shipping'), other = (cfgNum_('costs.other') || 0) + packPiece_(); // one packing per order
  const c = cfgNum_('rates.confirm'), d = cfgNum_('rates.delivery');
  if (cogs === null || ship === null || c === null || d === null || !aov) {
    if (manual) return { v: manual, src: 'مكتوبة يدوي في Settings (مفيش تكاليف)' };
    return { v: null, src: 'ناقص: تاب ' + ECON.TAB + ' (أو be.roas في Settings)' };
  }
  const profit = c * (d * aov * (1 - cogs) - ship - other);
  if (profit <= 0) return { v: null, src: 'خسران حتى من غير إعلانات بالتكاليف دي' };
  return { v: round2_(aov * (1 + taxRate_()) / profit), src: 'محسوبة من التكاليف ومتوسط الأوردر' };
}
