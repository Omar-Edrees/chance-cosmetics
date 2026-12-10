/*
 * Extension for Shopify stores:
 *  - Stock: live from the Shopify app (31_shopify_stock.gs), else the Shopify Flow stock tab, else the one-time snapshot.
 *  - Orders: from the Shopify app (32_shopify_orders.gs, called by syncOrders_), the Flow sheet only until the app's first read ends.
 *  - Products tab auto-filled from the Flow stock sheet (title + handle + price) only while the app has no stock.
 *  - "المنتجات": products from best seller to least, live stock, running ✅, key numbers.
 *  - "تعادل الحسابات": each ad account day by day vs break-even, to see where the month drops.
 *  - "توب 100": best sellers, highest ROAS, most stock, selling without ads and dead stock (22_top.gs).
 *  - "المحافظات": orders, cancellation, delivery and return by governorate (25_governorates.gs).
 *  - Today: what's left in each Meta ad account, read every 15 minutes (26_balances.gs).
 *  - "Shopify": Shopify's own Analytics numbers and what their changes mean (30_shopify_tab.gs).
 *  - "Meta Campaigns": every campaign → its ad sets → its ads, judged on Shopify ROAS (34_meta_camps.gs).
 *  - Running ✅ = the product has at least one ACTIVE Meta ad now (or TikTok spend today/yesterday).
 * Read-only on Meta and Shopify.
 */

function chanceSetup_() {
  ensureTab_(X.PRODUCTS); ensureCostTab_(); ensureTab_(X.ACC_BE); ensureTab_(X.CATALOG); ensureTab_(X.FUNNEL); ensureTab_(X.ACTUAL); ensureTab_(X.TOP); ensureTab_(X.GOV);
  const tk = ['date', 'account_id', 'campaign', 'adgroup', 'ad_id', 'ad', 'spend', 'impressions', 'clicks', 'purchases', 'landing']
    .map(k => cfgStr_('tiktok.col.' + k)).filter(Boolean);
  ensureTab_(cfgStr_('tiktok.tab') || 'TikTok Data', tk);
}
function chanceLive_() {
  STOCK_ = null;
  try { syncCostTab_(false); } catch (e) { setStatus_('COST_TAB', '✗ ' + errText_(e)); }
  const props = PropertiesService.getDocumentProperties(), today = todayKey_();
  if (props.getProperty('STOCK_DAY') !== today) { // stock → Products: once a day
    props.setProperty('STOCK_DAY', today);
    try { if (autoAddProducts_()) withLock_(() => refreshAdMap_([], {}, false)); } catch (e) { setStatus_('STOCK', '✗ ' + errText_(e)); }
  }
  try { refreshActive_(); } catch (e) { setStatus_('ACTIVE', '✗ ' + errText_(e)); }
  try { refreshBalances_(); } catch (e) { setStatus_('BALANCE', '✗ ' + errText_(e)); }
}
/* slow (once a day, and 📦): the heavy period tabs, each on its own so one error doesn't stop the others; the result goes to Health. */
function chanceViews_(slow) {
  try { ensureCostTab_(); } catch (e) { console.error('cost tab: ' + errText_(e)); }
  writeCatalogTab_(); writeGovTab_(); writeCampaignMap_();
  if (!slow) return;
  const bad = [];
  [[X.PRODUCTS, () => writeProductsTab_()], [X.ACC_BE, () => writeAccountsBE_()], [X.TOP, () => writeTopTab_()]].forEach(x => {
    try { x[1](); } catch (e) { bad.push(x[0] + ': ' + errText_(e)); console.error(x[0] + ': ' + errText_(e)); }
  });
  setStatus_('DAILY_TABS', bad.length ? '✗ ' + bad.join(' — ') : '✓ اتبنوا على الفترة اللي في B4 والستوك: ' + stockByName_().status);
}
function chanceEdit_(name, a1) {
  const sh = () => ss_().getSheetByName(name);
  if (name === X.PRODUCTS && periodEdit_(sh(), a1)) writeProductsTab_();
  if (name === X.ACC_BE && a1 === 'B2') writeAccountsBE_();
  if (name === X.TOP && periodEdit_(sh(), a1)) writeTopTab_();
  if (name === X.GOV && periodEdit_(sh(), a1)) writeGovTab_();
}
function refreshProductsNow() {
  try {
    resetCaches_(); syncShopifyStock_(true); syncCostTab_(true); chanceLive_();
    withLock_(() => { rebuildViews_({ full: true, slow: true }); });
    alert_('اتحدثت المنتجات والستوك ✅\nالستوك: ' + stockByName_().status + '\nالإعلانات الشغالة: ' + getStatus_('ACTIVE'));
    ss_().setActiveSheet(tab_(X.PRODUCTS));
  } catch (e) { alert_('التحديث ماكملش:\n' + errText_(e)); }
}

/* Extension hooks the engine calls. Arrow wrappers so files load in any order.
 * views: after the core views are rebuilt (inside the lock). edit: onEdit(e). setup: inside setupAll's lock.
 * live: after ads sync, before views (outside the lock, for reads). today: the same for ⚡ (Today's own reads).
 * menu: [label, functionName]. */
const EXT = {
  views: [slow => chanceViews_(slow), () => writeShopTab_(), () => writeMetaCamps_(), () => time_('Actions & Analysis', () => writeAnalysisTab_())],
  edit: [(name, a1) => chanceEdit_(name, a1), (name, a1) => campaignMapEdit_(name, a1), (name, a1) => mcEdit_(name, a1), (name, a1, e) => anaEdit_(name, a1, e)],
  setup: [() => chanceSetup_()],
  live: [() => settingsAddMissing_(), () => syncShopifyStatus_(), () => fillGrossSales_(), () => fillOrderVariants_(), () => fillOrderBundles_(), () => checkShopifyOrders_(), () => syncShopifyStock_(false), () => syncShopifyCollections_(), () => refreshAccountNames_(), () => discoverAccounts_(), () => chanceLive_(), () => refreshTodayFunnel_(), () => refreshFunnel_(false),
    () => refreshShopTab_(false), () => refreshShopNet_(), () => refreshMetaCamps_(false), () => refreshTaskMeta_(), () => refreshPickLife_(), () => refreshChecklist_(false)],
  today: [() => refreshTodayFunnel_(), () => refreshBalances_(), () => refreshShopCards_(), () => refreshShopNet_(), () => refreshPickLife_()],
  menu: [['📦 تحديث المنتجات والستوك وتوب 100', 'refreshProductsNow'], ['📈 تحديث Daily Account Funnel و Actual ROAS', 'refreshFunnelNow'], ['📊 تحديث Meta Campaigns', 'refreshMetaCampsNow'],
    ['🗄 أرشيف Closing لشهر خلص', 'archiveClosingMonth'], ['🛍 تحديث تاب Shopify', 'refreshShopTabNow'], ['🔑 ربط أبليكيشن شوبيفاي', 'shopifyConnect'], ['🧭 تحديث تاب Actions و Analysis', 'refreshAnalysisNow']]
};
