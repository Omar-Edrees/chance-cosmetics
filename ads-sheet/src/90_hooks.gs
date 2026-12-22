/*
 * Extension for Shopify stores:
 *  - Stock: live from the Shopify app (31_shopify_stock.gs), else the Shopify Flow stock tab, else the one-time snapshot.
 *  - Orders: from the Shopify app (32_shopify_orders.gs, called by syncOrders_), the Flow sheet only until the app's first read ends.
 *  - Products tab auto-filled from the Flow stock sheet (title + handle + price) only while the app has no stock.
 *  - "توب 100": best sellers, highest ROAS, most stock, selling without ads and dead stock (22_top.gs).
 *  - "المحافظات": orders, cancellation, delivery and return by governorate (25_governorates.gs).
 *  - Today: what's left in each Meta ad account, read by the quick run every hour (26_balances.gs).
 *  - "Shopify": Shopify's own Analytics numbers and what their changes mean (30_shopify_tab.gs).
 *  - "Meta Campaigns": every campaign → its ad sets → its ads, judged on Shopify ROAS (34_meta_camps.gs).
 *  - Running ✅ = the product has at least one ACTIVE Meta ad now (or TikTok spend today/yesterday).
 * Read-only on Meta and Shopify.
 * Since 1.108.0 the tabs nothing read aren't drawn any more: "المنتجات", "تعادل الحسابات" (and in the engine Product
 * Performance, Tests, Benchmarks); "TikTok Data" only while TikTok isn't connected by its API and reads a tab.
 */

function chanceSetup_() {
  ensureCostTab_(); ensureTab_(X.CATALOG); ensureTab_(X.FUNNEL); ensureTab_(X.ACTUAL); ensureTab_(X.TOP); ensureTab_(X.GOV);
  const tk = ['date', 'account_id', 'campaign', 'adgroup', 'ad_id', 'ad', 'spend', 'impressions', 'clicks', 'purchases', 'landing']
    .map(k => cfgStr_('tiktok.col.' + k)).filter(Boolean);
  if (!tiktokToken_() && /^(connector_tab|csv_tab)$/.test(cfgStr_('tiktok.method'))) ensureTab_(cfgStr_('tiktok.tab') || 'TikTok Data', tk);
}
function chanceLive_() {
  STOCK_ = null;
  try { syncCostTab_(false); } catch (e) { setStatus_('COST_TAB', '✗ ' + errText_(e)); }
  const props = PropertiesService.getDocumentProperties(), today = todayKey_();
  if (props.getProperty('STOCK_DAY') !== today) { // stock → Products: once a day
    props.setProperty('STOCK_DAY', today);
    try { if (autoAddProducts_()) withLock_(() => refreshAdMap_([], {}, false)); } catch (e) { setStatus_('STOCK', '✗ ' + errText_(e)); }
  }
  try { netTier_(1, () => refreshActive_()); } catch (e) { setStatus_('ACTIVE', '✗ ' + errText_(e)); } // which campaigns run: essential
  try { refreshBalances_(); } catch (e) { setStatus_('BALANCE', '✗ ' + errText_(e)); }
}
/* slow (once a day, and 📦): the heavy period tabs, each on its own so one error doesn't stop the others; the result goes to Health. */
function chanceViews_(slow) {
  try { ensureCostTab_(); } catch (e) { console.error('cost tab: ' + errText_(e)); }
  writeCatalogTab_(); writeGovTab_(); writeCampaignMap_();
  if (!slow) return;
  const bad = [];
  [[X.TOP, () => writeTopTab_()]].forEach(x => {
    try { x[1](); } catch (e) { bad.push(x[0] + ': ' + errText_(e)); console.error(x[0] + ': ' + errText_(e)); }
  });
  setStatus_('DAILY_TABS', bad.length ? '✗ ' + bad.join(' — ') : '✓ اتبنى على الفترة اللي في B4 والستوك: ' + stockByName_().status);
}
function chanceEdit_(name, a1) {
  const sh = () => ss_().getSheetByName(name);
  if (name === X.TOP && periodEdit_(sh(), a1)) writeTopTab_();
  if (name === X.GOV && periodEdit_(sh(), a1)) writeGovTab_();
}
function refreshProductsNow() {
  try {
    resetCaches_(); syncShopifyStock_(true); syncCostTab_(true); chanceLive_();
    withLock_(() => { rebuildViews_({ full: true, slow: true }); });
    alert_('اتحدث الستوك وتوب 100 ✅\nالستوك: ' + stockByName_().status + '\nالإعلانات الشغالة: ' + getStatus_('ACTIVE'));
    ss_().setActiveSheet(tab_(X.TOP));
  } catch (e) { alert_('التحديث ماكملش:\n' + errText_(e)); }
}

/* Extension hooks the engine calls. Arrow wrappers so files load in any order.
 * views: after the core views are rebuilt (inside the lock). edit: onEdit(e). setup: inside setupAll's lock.
 * live: after ads sync, before views (outside the lock, for reads). today: the same for ⚡ (Today's own reads).
 * menu: [label, functionName]. */
/* EXT.views by name, in the same order (the LIVE status lists the ones an update left for the next one). */
const VIEW_NAMES = ['توب 100', 'Shopify', 'Meta Campaigns', 'Actions و Analysis'];
/* Not drawn by liveTick: Meta Campaigns by the quick run, Actions & Analysis by 🔄 (47_schedule.gs). */
const OWN_RUN_VIEWS = ['Meta Campaigns', 'Actions و Analysis'];
const EXT = {
  views: [slow => chanceViews_(slow), () => writeShopTab_(), () => writeMetaCamps_(), () => time_('Actions & Analysis', () => writeAnalysisTab_())],
  edit: [(name, a1) => chanceEdit_(name, a1), (name, a1) => campaignMapEdit_(name, a1), (name, a1) => mcEdit_(name, a1), (name, a1, e) => anaEdit_(name, a1, e)],
  setup: [() => chanceSetup_()],
  // Each with its tier of Google's daily calls (46_net_guard.gs): 1 = the numbers quick decisions are taken on (an order's
  // status and where it came from, Today's numbers per account, which campaigns run), 2 = the rest, 3 = extras that wait
  // first when the day's calls run low.
  // {name (🔄's part, Health), fn, fast: the quick run reads it too, so 🔄 doesn't (47_schedule.gs)}.
  live: [
    { name: 'الإعدادات', fn: () => settingsAddMissing_() },
    { name: 'حالة الأوردرات', fn: () => netTier_(1, () => syncShopifyStatus_()) },
    { name: 'الجروس سيلز', fn: () => fillGrossSales_() },
    { name: 'ألوان الأوردرات', fn: () => fillOrderVariants_() },
    { name: 'باندلز الأوردرات', fn: () => fillOrderBundles_() },
    { name: 'مصدر الأوردرات', fn: () => netTier_(1, () => fillOrderJourney_()) },
    { name: 'مطابقة الأوردرات', fn: () => checkShopifyOrders_() },
    { name: 'الستوك', fn: () => syncShopifyStock_(false) },
    { name: 'الكوليكشنز', fn: () => netTier_(3, () => syncShopifyCollections_()) },
    { name: 'أسامي الحسابات', fn: () => netTier_(3, () => refreshAccountNames_()) },
    { name: 'حسابات جديدة', fn: () => netTier_(3, () => discoverAccounts_()) },
    { name: 'المنتجات والتكلفة', fn: () => chanceLive_() },
    { name: 'فانل النهارده', fn: () => netTier_(1, () => refreshTodayFunnel_()), fast: true },
    { name: 'Daily Account Funnel', fn: () => refreshFunnel_(false) },
    { name: 'تاب Shopify (قراية)', fn: () => netTier_(3, () => refreshShopTab_(false)) },
    { name: 'NET SALES', fn: () => refreshShopNet_(), fast: true },
    { name: 'التاسكات', fn: () => netTier_(3, () => refreshTaskMeta_()) },
    { name: 'الشيك ليست', fn: () => netTier_(3, () => refreshChecklist_(false)) },
    { name: 'رؤاس التعادل', fn: () => syncBeRoasCell_() }
  ],
  today: [() => netTier_(1, () => refreshTodayFunnel_()), () => refreshBalances_(), () => netTier_(1, () => refreshShopCards_()), () => refreshShopNet_()],
  menu: [['📦 تحديث الستوك وتوب 100', 'refreshProductsNow'], ['📈 تحديث Daily Account Funnel و Actual ROAS', 'refreshFunnelNow'], ['📊 تحديث Meta Campaigns', 'refreshMetaCampsNow'],
    ['🗄 أرشيف Closing لشهر خلص', 'archiveClosingMonth'], ['🛍 تحديث تاب Shopify', 'refreshShopTabNow'], ['🔑 ربط شوبيفاي عن طريق السيستم', 'shopifyProxyConnect'], ['🧭 تحديث تاب Actions و Analysis', 'refreshAnalysisNow'], ['🛒 شيت المشتريات (عمل / تحديث)', 'purchasingNow']]
};
