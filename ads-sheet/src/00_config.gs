/*
 * Generic Ads Sheet — engine v1.
 * Everything business-specific lives in the Settings / Accounts / Products tabs.
 * The code never hard-codes a business. PROFILE (00_profile.gs) only seeds empty tabs once.
 * Ad accounts and stores are read-only from here: no writes to Meta, TikTok or order sources.
 */
const APP = {
  VERSION: '1.138.0',
  T: {
    SETTINGS: 'Settings', ACCOUNTS: 'Accounts', PRODUCTS: 'Products', ADMAP: 'Ad Map',
    ADS: 'Ads Raw', ACC_RAW: 'Account Raw', ORDERS: 'Orders Raw', DAILY: 'Daily Log',
    TODAY: 'Today', CLOSING: 'Closing', INTRA: 'Intraday', HEALTH: 'Health', CATALOG: 'Catalog Raw'
  },
  UNMAPPED: '❌ صرف مش مربوط بمنتج',
  MULTI: 'صفحة كل المنتجات (MULTI)',
  UNKNOWN_PRODUCT: 'منتج مش معروف',
  UNKNOWN_PLATFORM: 'UNKNOWN',
  DIRECT: 'DIRECT', MANUAL: 'MANUAL',
  BIO: 'BIO', // Instagram link in bio (utm_content=link_in_bio): sure organic, not an ad, so outside META TOTAL
  GOOGLE: 'GOOGLE', // Google referrer with no ad UTM (search): sure organic too, outside META TOTAL like BIO
  CATALOG: 'CATALOG (كل إعلانات الكتالوج)',
  META_NO_AD: 'أوردرات Meta من غير إعلان معروف (مفيش UTM)',
  META_OUT: 'META OUT' // Meta orders from an ad account that isn't in the sheet: orders only, outside META TOTAL
};

/* Chance tabs (90_hooks.gs plugs them into the engine through EXT). */
const X = { CATALOG: 'الكتالوج', FUNNEL: 'Daily Account Funnel', ACTUAL: 'Actual ROAS', TOP: 'توب 100', GOV: 'المحافظات' };

/* [key, default, Arabic description]. Empty default = must be filled or stays "ناقص". */
const SETTINGS_SPEC = [
  ['business.name', '', 'اسم البزنس'],
  ['business.currency', 'EGP', 'العملة'],
  ['business.timezone', 'Africa/Cairo', 'التوقيت'],
  ['business.store_domains', '', 'دومينات المتجر، مفصولة بفاصلة'],
  ['business.product_url_regex', '/products?/([^/]+)', 'شكل لينك صفحة المنتج (الجزء بين القوسين = اسم الصفحة)'],
  ['business.multi_url_regex', '^/?$|^/(ar|en)/?$|/collections?(/|$)|/categor|/shop/?$|/all-products', 'لينكات صفحات فيها كل المنتجات أو الرئيسية'],
  ['orders.method', 'linked_sheet', 'linked_sheet | shopify_flow_sheet | shopify_app | csv_tab | pixel | none (pixel = مشتريات البيكسل لحد ما الأوردرات الحقيقية تتربط)'],
  ['orders.sheet_url', '', 'لينك شيت الأوردرات'],
  ['orders.sheet_tab', 'Sheet1', 'اسم التاب'],
  ['orders.date_format', 'auto', 'auto | mdy | dmy | iso'],
  ['orders.product_first_line', 'TRUE', 'المنتج الأساسي = أول سطر في اسم المنتج'],
  ['orders.col.order_id', 'Order ID', 'عمود رقم الأوردر'],
  ['orders.col.date', 'Date', 'عمود التاريخ'],
  ['orders.col.phone', 'Phone', 'عمود التليفون'],
  ['orders.col.alt_phone', 'Alt Phone', 'عمود التليفون التاني'],
  ['orders.col.product', 'Product Name', 'عمود اسم المنتج'],
  ['orders.col.total', 'Order Total Cost', 'عمود قيمة الأوردر'],
  ['orders.col.city', 'City', 'عمود المحافظة'],
  ['orders.col.utm_source', 'UTM Source', 'عمود UTM Source'],
  ['orders.col.utm_campaign', 'UTM Campaign', 'عمود UTM Campaign'],
  ['orders.col.utm_content', 'UTM Content', 'عمود UTM Content (اختياري)'],
  ['orders.col.referrer', '', 'عمود الريفرر (اختياري)'],
  ['orders.col.metadata', 'Order Metadata', 'عمود فيه referrer:... (اختياري)'],
  ['orders.col.status', '', 'عمود حالة الأوردر (اختياري)'],
  ['orders.cancelled_words', 'cancelled,ملغي', 'كلمات حالة الإلغاء في المصدر'],
  ['attribution.tiktok_markers', 'tiktok,tik tok,tk,tt', 'كلمات في الـUTM تعني TikTok'],
  ['attribution.meta_markers', 'fb,facebook,ig,instagram,meta', 'كلمات في الـUTM تعني Meta'],
  ['attribution.other_utm_platform', 'META', 'UTM موجود بس مش معروف: META | UNKNOWN'],
  ['attribution.manual_account', '1354948596094660', 'الأكاونت اللي أوردرات المانيول (المسيجات) بتتحسب عليه في Daily Account Funnel و Actual ROAS'],
  ['accounts.messages_only', '1354948596094660', 'حسابات Meta اللي شغالة على كامبينات مسجات بس (Chance 26)، مفصولة بفاصلة، و - = مفيش: مفيش عنها أي مشكلة ولا أكشن (فانل ولا رؤاس ولا بنشمارك)، ومكانها 💬، ومفيش أوردرات مانيول ولا DIRECT عليها لحد ما أوردرات المسجات تتتبع. باقي الأرقام زي ما هي'],
  ['offers.keywords', 'flash sale, bundle, offer', 'جدول OFFERS & NEW TESTING في Today: اختيار الكامبينات بقى بإيدك من الليستة الصفرا تحت كل جزء. الكلمات دي اتاخدت مرة واحدة بس أول مرة، عشان الجدول مايبدأش فاضي'],
  ['checklist.utm', 'utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}&utm_term={{adset.id}}', 'التشيك ليست في Today: الـ UTMs اللي لازم تبقى في كل إعلان شغال في Meta (المسجات كمان)، كل اسم بقيمته وبأي ترتيب'],
  ['checklist.loss_limit', '2000', 'التشيك ليست في Today (بند Losing): أي كامبين شغالة دلوقتي وخسرانة أكتر من كده (جنيه) من أول الشهر قبل المصاريف الثابتة (مش جايبة فلوس إعلانها) بتطلع بالأحمر'],
  ['checklist.exclude_audience', 'refused', 'التشيك ليست في Today: الأوديانس اللي لازم تبقى Exclude في كل أد سيت شغالة في Meta (جزء من اسمها، كبير أو صغير، أو الـ ID بتاعها)'],
  ['meta.api_version', 'v26.0', 'نسخة Graph API'],
  ['meta.purchase_actions', 'offsite_conversion.fb_pixel_purchase,purchase,omni_purchase', 'أول نوع موجود بس بيتحسب'],
  ['tiktok.method', 'none', 'none | connector_tab | csv_tab — لو TikTok متربط من المنيو (الإعدادات ← ربط TikTok) بيتقري من الـ API ومش بيبص على ده'],
  ['tiktok.tab', 'TikTok Data', 'التاب اللي أداة الربط بتكتب فيه'],
  ['tiktok.col.date', 'Date', ''], ['tiktok.col.account_id', 'Advertiser ID', ''],
  ['tiktok.col.campaign', 'Campaign name', ''], ['tiktok.col.adgroup', 'Ad group name', ''],
  ['tiktok.col.ad_id', 'Ad ID', ''], ['tiktok.col.ad', 'Ad name', ''],
  ['tiktok.col.spend', 'Cost', ''], ['tiktok.col.impressions', 'Impressions', ''],
  ['tiktok.col.clicks', 'Clicks (destination)', ''], ['tiktok.col.purchases', 'Complete payment', ''],
  ['tiktok.col.landing', 'Landing page URL', ''],
  ['costs.ad_tax_pct', '0', 'ضريبة على صرف الإعلانات: 0 = مفيش (الشيت كله من غير ضريبة من 1.101.0)، ولو رجعت اكتب النسبة (0.14 = 14%)'],
  ['costs.shipping', '76.4', 'اللي بوسطة بتاخده على الأوردر اللي اتسلم (التحصيل جواه)، متوسط نوفمبر 2026 من تقرير الحسابات (205,323 ÷ 2,688)'],
  ['costs.return_shipping', '53.7', 'رسوم الرجوع: اللي بوسطة بتاخده على الأوردر اللي رجع (رفض استلام أو مرتجع)، وده كل اللي الأوردر ده بيخسره (زي شيت الحدود وتقرير ديسمبر)، من غير تغليف، والبضاعة بترجع تتباع. متوسط نوفمبر 2026 من تقرير الحسابات (11,766 ÷ 219)'],
  ['costs.return_less', '20', 'قديم: مش بيتاخد طول ما costs.return_shipping فيه رقم (كان: المرتجع بيكلّف شحنة ناقص المبلغ ده)'],
  ['costs.other', '', 'تكاليف تانية على كل شحنة (غير التغليف)، فاضي = 0'],
  ['purchasing.sheet_url', '', 'لينك شيت المشتريات (لفريق المشتريات): بيتكتب لوحده لما تدوس 🛒 من المنيو أول مرة. ممكن تحط لينك شيت تاني فاضي بدله'],
  ['costs.sheet_url', 'https://docs.google.com/spreadsheets/d/1Y2B6V4jEzQJ3TuPHo9gfAjXCZqQFuBmGfIkozv1JYL0/edit', 'لينك شيت حدود الإعلانات: تاب «تكلفة المنتجات» بيتملى منه مرة واحدة بس وهو فاضي، وبعدها ثابت مابيتغيرش. فاضي = بتلصقه بإيدك'],
  ['costs.packaging_piece', '15.4', 'تغليف الأوردر بالجنيه: باكينج واحد لكل أوردر مهما كان فيه كام قطعة، بيتحسب على الأوردر اللي اتسلّم بس (زي شيت الحدود)'],
  ['costs.collection_pct', '', 'فرق التحصيل كنسبة من قيمة الأوردر المتسلّم (0.017 أو 1.7%). فاضي = 0 زي حساب الأونر للمكسب والخسارة (تقرير نوفمبر وديسمبر). شيت الحدود بيطرح 1.7%'],
  ['rates.confirm', '', 'نسبة التأكيد الافتراضية (0.7 = 70%)'],
  ['rates.delivery', '', 'نسبة التسليم الافتراضية'],
  ['sync.refresh_days', '3', 'المزامنة اليومية بتعيد سحب آخر كام يوم'],
  ['sync.backfill_from', 'month_start', 'أول سحب يبدأ من: month_start (أول الشهر) أو تاريخ yyyy-MM-dd. فاضي = آخر sync.backfill_days يوم'],
  ['sync.backfill_days', '30', 'أول سحب كام يوم (لو sync.backfill_from فاضي)'],
  ['sync.live_minutes', '15', 'التحديث خلال اليوم كل كام دقيقة (1,5,10,15,30)'],
  ['sync.fast_off_hours', '3-15', 'كروت Today وجدول الحسابات بيتحدثوا كل 5 دقايق، إلا من الساعة دي لحد الساعة دي (من 0 لـ 23) بيتحدثوا كل 15 دقيقة بس. 0-0 = كل 5 دقايق طول اليوم'],
  ['sync.fetch_day_limit', '20000', 'حد جوجل لطلبات النت (UrlFetch) في 24 ساعة لكل الشيتات على نفس الأكونت. لما الطلبات توصل 60% منه الحاجات الإضافية بتستنى، و 85% العادية بتستنى، والأساسية (الأوردرات وصرف النهارده والأكشنز) بتفضل شغالة. 100000 لأكونت Google Workspace'],
  ['intraday.hours', '3,6,9,12,15,18,21,0', 'مواعيد لقطات اليوم (كل 3 ساعات، و 0 = 12 بالليل آخر اليوم)'],
  ['admap.multi_mode', 'separate', 'separate | split_by_orders'],
  ['rules.kill_spend_x_be', '2', 'إيقاف لو صرف كذا ضعف نقطة التعادل من غير أوردر'],
  ['rules.over_x_be', '1.2', 'فوق نقطة التعادل بالنسبة دي = Over'],
  ['rules.winner_min_orders', '5', 'أقل عدد أوردرات عشان Winner'],
  ['closing.mature_days', '7', 'ACTUAL ROAS و CPO في Closing و Actual ROAS بيتحسبوا على الأيام اللي عدّى عليها الأيام دي بس (أوردراتها خلصت شحن تقريبًا)، عشان الأيام اللي لسه في الشحن ماتنزلش الرقم'],
  ['rules.decision_days', '7', 'المؤشر (القرار) في تاب Meta Campaigns بيتحسب على آخر كام يوم كامل (من 2 لـ 14)، قدام الـ 7 والـ 14 يوم اللي قبلهم'],
  ['rules.frequency_warn', '2.5', 'تحذير تشبع'],
  ['bench.min_volume', '100', 'بعد كام أوردر المقارنة تبقى بأرقامك بدل السوق'],
  // Chance: stock, products auto-add, break-even ROAS.
  ['stock.sheet_url', '', 'لينك شيت الستوك (فاضي = نفس شيت الأوردرات)'],
  ['stock.sheet_tab', 'stock', 'التاب اللي فلو الستوك بيكتب فيه'],
  ['stock.init_tab', 'stock_init', 'تاب فيه تصدير المنتجات من شوبيفاي لأول مرة (اختياري)'],
  ['stock.low_days', '7', 'الستوك يبقى "قليل" لو هيخلص في أقل من كام يوم'],
  ['products.auto_add', 'TRUE', 'أي منتج جديد في شيت الستوك يتضاف لتاب Products لوحده'],
  ['be.roas', '', 'تعادل ROAS للمتجر كله (بعد المصاريف الثابتة)، للمتجر بس: Actions و Analysis. كل كامبين وأد سيت وإعلان ومنتج ليه تعادله هو من أوردراته، مش من الرقم ده. لو be.roas_mode تلقائي الشيت بيكتبه لوحده من أوردرات آخر 3 شهور؛ لو ثابت إنت اللي بتكتبه. ولو مفيش تكاليف خالص بيبقى التعادل لكل الصفوف'],
  ['be.roas_mode', 'تلقائي', 'be.roas: تلقائي = بيتحسب كل يوم من أوردرات المتجر في آخر 3 شهور (البضاعة والشحن والتغليف والمرتجع ونسبة التسليم والمصاريف الثابتة) ويتكتب في be.roas لوحده. ثابت = الرقم اللي إنت كاتبه في be.roas'],
  ['costs.fixed_month', '350039', 'المصاريف الثابتة في الشهر بالجنيه (مرتبات وإيجار واشتراكات، من غير التغليف لأنه محسوب على كل أوردر). الشيت بيقسمها على مبيعات المتسلّم في الشهر اللي فات، فتبقى نسبة من قيمة كل أوردر بيتسلّم (نوفمبر: حوالي 13%)، وتعادل ROAS و تعادل CPP وعمود «بعد الثابتة» في Meta Campaigns محسوبين بعدها. 0 = من غير مصاريف ثابتة'],
  ['be.min_roas', '', 'اختياري: أقل رؤاس تعادل، أي تعادل محسوب أقل من كده بيبقى الرقم ده. فاضي = من غير حد أدنى، كل كامبين بتعادلها الحقيقي (زي الأونر)'],
  ['costs.cogs_pct', '', 'تكلفة البضاعة كنسبة من سعر البيع (0.35 = 35%)']
];

let CFG_ = null;
function cfg_() {
  if (CFG_) return CFG_;
  const m = {};
  SETTINGS_SPEC.forEach(s => { m[s[0]] = s[1]; });
  const sh = SpreadsheetApp.getActive().getSheetByName(APP.T.SETTINGS);
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => {
      const k = String(r[0] || '').trim();
      if (k && k.charAt(0) !== '#' && r[1] !== '' && r[1] !== null) m[k] = r[1];
    });
  }
  CFG_ = m;
  return m;
}
function cfgStr_(k) { return String(cfg_()[k] === undefined ? '' : cfg_()[k]).trim(); }
function cfgNum_(k) { const s = cfgStr_(k); if (s === '') return null; const n = Number(s); return isFinite(n) ? n : null; }
function cfgList_(k) { return cfgStr_(k).split(',').map(x => x.trim()).filter(Boolean); }
function cfgBool_(k) { return /^(true|yes|1|نعم|اه)$/i.test(cfgStr_(k)); }
function tz_() { return cfgStr_('business.timezone') || 'Africa/Cairo'; }

/* Accounts tab: Platform | Account ID | Name | Purpose | Include | Brand/Page */
function accounts_(platform) {
  const sh = SpreadsheetApp.getActive().getSheetByName(APP.T.ACCOUNTS);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues()
    .filter(r => String(r[1]).trim() && r[4] !== false && String(r[4]).toUpperCase() !== 'FALSE')
    .map(r => ({ platform: String(r[0]).trim().toUpperCase(), id: String(r[1]).replace(/^act_/i, '').trim(),
      name: String(r[2] || '').trim(), purpose: String(r[3] || ''), brand: String(r[5] || '') }))
    .filter(a => !platform || a.platform === platform);
}

/*
 * Meta accounts that run messages campaigns only (accounts.messages_only, Chance 26): their ads bring chats, not website
 * orders, and those aren't tracked yet, so a low funnel or Shopify ROAS there is expected. They are never shown as a problem
 * or an action (Actions, Analysis, Meta Campaigns, the colors in Today's benchmark and the Daily Account Funnel, تعادل
 * الحسابات), and no MANUAL or DIRECT order is put on them (17_account_funnel.gs). Every other number stays as it was:
 * their spend, and the business's totals, funnel and benchmark with them.
 */
function msgAccounts_() { return new Set(cfgList_('accounts.messages_only').map(x => x.replace(/^act_/i, '').trim()).filter(x => /^\d+$/.test(x))); }
function isMsgAccount_(id) { return msgAccounts_().has(String(id || '').replace(/^act_/i, '').trim()); }
const MSG_TAG = '💬 مسجات';

/* Products tab: Product | SKU | Landing slugs | Name codes | Order aliases | Price | Cost | Shipping | Other cost | Confirm rate | Delivery rate | Active */
const PRODUCT_HEADERS = ['Product', 'SKU', 'Landing slugs', 'Name codes', 'Order aliases', 'Price', 'Cost',
  'Shipping', 'Other cost', 'Confirm rate', 'Delivery rate', 'Active'];
let PRODUCTS_ = null;
function products_() {
  if (PRODUCTS_) return PRODUCTS_;
  const sh = SpreadsheetApp.getActive().getSheetByName(APP.T.PRODUCTS), out = [];
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, PRODUCT_HEADERS.length).getValues().forEach(r => {
      const name = String(r[0] || '').trim();
      if (!name || String(r[11]).toUpperCase() === 'FALSE') return;
      const list = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
      const n = v => (v === '' || v === null || !isFinite(Number(v)) ? null : Number(v));
      out.push({ name: name, sku: String(r[1] || ''), slugs: list(r[2]).map(s => s.toLowerCase()),
        codes: list(r[3]).map(norm_), aliases: list(r[4]).map(norm_), price: n(r[5]), cost: n(r[6]),
        shipping: n(r[7]), other: n(r[8]), confirm: n(r[9]), delivery: n(r[10]) });
    });
  }
  PRODUCTS_ = out;
  return out;
}

/*
 * Break-even cost per PLACED order (with the ad tax): what one order of the product leaves before ads.
 * From the hidden tab "تكلفة المنتجات", the shipping and the store's rates (econProduct_ in 43_unit_econ.gs); only without
 * them the Products tab's own numbers, the old way: confirm × (delivery × (price − cost) − shipping − other). Missing input → null, shown as "ناقص".
 */
function breakEven_(p) {
  const x = breakEvenRaw_(p);
  if (!x) return null;
  if (!(x.contrib > 0) || !(x.value > 0)) return x.contrib;
  // Never a break-even ROAS under be.min_roas: the most an order may cost is its value × tax ÷ that.
  const F = beFloor_();
  return F > 0 ? Math.min(x.contrib, x.value * (1 + taxRate_()) / F) : x.contrib;
}
/*
 * What one order of the product leaves before ads, after its share of the fixed costs, and its value: {contrib, pre (the
 * same before the fixed costs), value, econ (from تكلفة المنتجات), est}, or null.
 */
function breakEvenRaw_(p) {
  if (!p) return null;
  const pick = (v, k) => (v !== null && v !== undefined ? v : cfgNum_(k));
  const ship = pick(p.shipping, 'costs.shipping'), other = (pick(p.other, 'costs.other') || 0) + packPiece_();
  const confirm = pick(p.confirm, 'rates.confirm'), delivery = pick(p.delivery, 'rates.delivery');
  // The cost tab's way first (the customer's shipping fee, the returns, one packing per order); the Products tab's old
  // numbers only when the store's economics aren't there.
  const x = econProduct_(p);
  if (x) return { contrib: x.contrib, pre: x.pre, value: x.value, econ: true, est: x.est, parts: x.parts };
  if (p.price !== null && p.cost !== null && ship !== null && confirm !== null && delivery !== null)
    return { contrib: confirm * (delivery * (p.price - p.cost) - ship - other), value: p.price, econ: false, est: false };
  return null;
}
/* The lowest break-even ROAS there may be (be.min_roas; empty from 1.105.0); 0 = none. */
function beFloor_() { const v = cfgNum_('be.min_roas'); return v > 0 ? v : 0; }
/* A product's break-even ROAS (on the spend without tax), never under be.min_roas, or null (no costs, or it loses with no ads). */
function beRoasOf_(p) {
  const x = breakEvenRaw_(p);
  if (!x || !(x.contrib > 0) || !(x.value > 0)) return null;
  return Math.max(x.value * (1 + taxRate_()) / x.contrib, beFloor_());
}
