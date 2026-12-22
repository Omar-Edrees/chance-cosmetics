const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { FakeSpreadsheet } = require('./fake-google');

/* نفس ID شيت الأوردرات اللي في 00_profile.gs */
const ORDERS_ID = '15rkiOnnON-nobcGxq1ct5tHnocrvS79f454xkQQg6Ys';
const A1 = '1354948596094660', A2 = '1443770363884823', A3 = '1980884485605243';
/* أسامي الحسابات في Meta */
const NAMES = { [A1]: 'Chance 26', [A2]: 'Chance Golden Era', [A3]: 'chance store . egy3' };
const ORDER_HEAD = ['Order ID', 'Created At', 'Products', 'Total Price', 'Phone', 'City', 'UTM Source', 'UTM Campaign', 'UTM Content'];
const STOCK_HEAD = ['Product ID', 'Variant ID', 'Product', 'Variant', 'SKU', 'Handle', 'Stock', 'Price'];

/* أي builder من جوجل (تنسيق شرطي، Data validation): كل دالة بترجع نفسه، و build بيرجع اللي اتكتب */
function builder() {
  const calls = [];
  const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => calls.slice() : (...a) => { calls.push([k, a]); return b; }) });
  return b;
}

/* شيت وهمي + Meta وهمية. ads: صفوف insights على مستوى الإعلان لكل حساب. */
function env(options) {
  const opt = options || {};
  const doc = {}, user = { META_TOKEN: 'TOKEN' }, alerts = [], requests = [];
  const store = o => ({ getProperty: k => (k in o ? o[k] : null), setProperty: (k, v) => { o[k] = v; }, deleteProperty: k => { delete o[k]; },
    setProperties: m => { Object.keys(m).forEach(k => { o[k] = String(m[k]); }); }, getProperties: () => Object.assign({}, o) });
  const active = new FakeSpreadsheet('Chance Ads');
  active.setActiveSheet = () => {};
  const source = new FakeSpreadsheet('Chance orders', ORDERS_ID);
  source.getSpreadsheetTimeZone = () => 'Africa/Cairo';
  source.addSheet('orders', [opt.orderHead || ORDER_HEAD].concat(opt.orders || []));
  source.addSheet('stock', [STOCK_HEAD].concat(opt.stock || []));
  const ads = opt.ads || {}, creatives = opt.creatives || {}, activeAds = opt.activeAds || {};
  const reply = url => {
    requests.push(url);
    const id = (url.match(/act_(\d+)/) || [])[1];
    if (/\/insights\?/.test(url) && /date_preset=maximum/.test(url)) { // Meta Campaigns: صرف كل كامبين من أول ما بدأت
      const by = {};
      (ads[id] || []).forEach(r => { const x = by[r.campaign_id] = by[r.campaign_id] || { campaign_id: r.campaign_id, campaign_name: r.campaign_name, spend: 0 }; x.spend += Number(r.spend); });
      Object.keys(opt.lifeSpend || {}).forEach(k => { if (by[k]) by[k].spend = opt.lifeSpend[k]; });
      return { data: Object.keys(by).map(k => Object.assign({}, by[k], { spend: String(by[k].spend) })) };
    }
    if (/\/insights\?/.test(url) && /reach/.test(url)) { // Meta Campaigns: كل مستوى لوحده في الفترة، صف لكل كامبين / أد سيت / إعلان
      const t = JSON.parse(decodeURIComponent(url.match(/time_range=([^&]+)/)[1])), level = url.match(/level=(\w+)/)[1], by = {};
      (ads[id] || []).filter(r => r.date_start >= t.since && r.date_start <= t.until).forEach(r => {
        const k = level === 'campaign' ? r.campaign_id : level === 'adset' ? r.adset_id : r.ad_id;
        const x = by[k] = by[k] || { campaign_id: r.campaign_id, campaign_name: r.campaign_name, spend: 0, impressions: 0, reach: 0, inline_link_clicks: 0, v3: 0 };
        if (level !== 'campaign') Object.assign(x, { adset_id: r.adset_id, adset_name: r.adset_name });
        if (level === 'ad') Object.assign(x, { ad_id: r.ad_id, ad_name: r.ad_name });
        x.spend += Number(r.spend); x.impressions += Number(r.impressions); x.reach += Number(r.reach || Number(r.impressions) / 2);
        x.inline_link_clicks += Number(r.inline_link_clicks); x.v3 += Number(r.v3 || 0);
      });
      const data = Object.keys(by).map(k => { const x = by[k]; return Object.assign({}, x, { spend: String(x.spend), impressions: String(x.impressions),
        reach: String(x.reach), inline_link_clicks: String(x.inline_link_clicks), actions: [{ action_type: 'video_view', value: String(x.v3) }], v3: undefined }); });
      // pageAds: Meta بتقسم صفوف الإعلانات على صفحتين (paging.next)
      if (opt.pageAds && level === 'ad' && data.length > 1) return /after=P2/.test(url) ? { data: data.slice(1) } : { data: data.slice(0, 1), paging: { next: url + '&after=P2' } };
      return { data: data };
    }
    if (/\/v[\d.]+\/\?ids=/.test(url)) return { error: { code: 100, message: 'The ids query parameter is deprecated in v26.0+.' } }; // زي Meta
    if (/\/act_\d+\/adsets\?/.test(url) && /attribution_spec/.test(url)) return { data: (opt.checkSets || {})[id] || [] }; // التشيك ليست: الأوديانس والأتريبيوشن
    if (/\/act_\d+\/(campaigns|adsets)\?/.test(url)) { // ميزانيات الكامبينات والأد سيتس: من قايمة كل حساب
      const camp = /\/campaigns\?/.test(url);
      return { data: Object.keys(opt.budgets || {}).filter(x => (x.charAt(0) === 'C') === camp).map(x => Object.assign({ id: x }, opt.budgets[x])) };
    }
    if (/\/insights\?/.test(url) && /filtering=/.test(url) && !/breakdowns=product_id/.test(url)) { // Today: صرف الكامبينات المختارة من أول ما بدأت لحد إمبارح
      const t = JSON.parse(decodeURIComponent(url.match(/time_range=([^&]+)/)[1])), want = JSON.parse(decodeURIComponent(url.match(/filtering=([^&]+)/)[1]))[0].value, by = {};
      (ads[id] || []).filter(r => r.date_start >= t.since && r.date_start <= t.until && want.indexOf(r.campaign_id) >= 0)
        .forEach(r => { by[r.campaign_id] = (by[r.campaign_id] || 0) + Number(r.spend); });
      return { data: Object.keys(by).map(k => ({ campaign_id: k, spend: String(by[k]) })) };
    }
    if (/\/insights\?/.test(url) && /breakdowns=product_id/.test(url)) { // كتالوج: الصرف لكل منتج
      const t = JSON.parse(decodeURIComponent(url.match(/time_range=([^&]+)/)[1]));
      const f = url.match(/filtering=([^&]+)/), only = f ? JSON.parse(decodeURIComponent(f[1]))[0].value : null; // شيت المشتريات: إعلانات الكتالوج بس
      return { data: ((opt.catalog || {})[id] || []).filter(r => r.date_start >= t.since && r.date_start <= t.until && (!only || only.includes(r.ad_id))) };
    }
    if (/\/insights\?/.test(url) && /level=ad&/.test(url)) { // strictRange: زي Meta بالظبط، الفترة اللي اتطلبت بس
      const t = JSON.parse(decodeURIComponent(url.match(/time_range=([^&]+)/)[1]));
      return { data: (ads[id] || []).filter(r => !opt.strictRange || (r.date_start >= t.since && r.date_start <= t.until)) };
    }
    if (/\/insights\?/.test(url) && !/time_increment/.test(url)) { // تاب Today: الفانل لكل حساب في فترة
      const t = JSON.parse(decodeURIComponent(url.match(/time_range=([^&]+)/)[1])), mine = (ads[id] || []).filter(r => r.date_start >= t.since && r.date_start <= t.until);
      if (!mine.length) return { data: [] };
      const n = mine.length, act = (k, v) => ({ action_type: k, value: String(v * n) });
      return { data: [{ spend: String(mine.reduce((x, r) => x + Number(r.spend), 0)), impressions: String(1000 * n), clicks: String(50 * n),
        inline_link_clicks: String(20 * n), actions: [act('landing_page_view', 15), act('offsite_conversion.fb_pixel_view_content', 10),
          act('offsite_conversion.fb_pixel_purchase', 2), act('offsite_conversion.fb_pixel_add_to_cart', 4),
          act('offsite_conversion.fb_pixel_initiate_checkout', 3)], action_values: [act('offsite_conversion.fb_pixel_purchase', 900)] }] };
    }
    if (/\/insights\?/.test(url)) { // مستوى الحساب يوم بيوم، أو شهر بشهر (time_increment=monthly)
      const byDay = {}, monthly = /time_increment=monthly/.test(url), tr = url.match(/time_range=([^&]+)/);
      const t = tr ? JSON.parse(decodeURIComponent(tr[1])) : { since: '', until: '9999' };
      (ads[id] || []).filter(r => !monthly || (r.date_start >= t.since && r.date_start <= t.until)).forEach(r => {
        const k = monthly ? r.date_start.slice(0, 8) + '01' : r.date_start, x = byDay[k] = byDay[k] || { spend: 0, buys: 0, imp: 0 };
        x.spend += Number(r.spend); x.buys += 2; x.imp += 1000;
      });
      return { data: Object.keys(byDay).map(d => ({ date_start: d, spend: String(byDay[d].spend), impressions: String(byDay[d].imp),
        actions: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: String(byDay[d].buys) }] })) };
    }
    const campAds = (url.match(/\/v[\d.]+\/([^\/?]+)\/ads\?/) || [])[1]; // Meta Campaigns: إعلانات كامبين والكرياتيف بتاعها
    if (campAds && !id && opt.campAds) return { data: opt.campAds[campAds] || [] };
    if (/\/ads\?/.test(url) && /url_tags/.test(url)) return { data: (opt.utmAds || {})[id] || [] }; // التشيك ليست: الـ UTMs في كل إعلان شغال
    if (/\/ads\?/.test(url) && /fields=id%2Cstatus&/.test(url)) return { data: Object.keys(opt.adStatus || {}).map(x => ({ id: x, status: opt.adStatus[x] })) }; // حالة كل إعلان
    if (/\/ads\?/.test(url) && /preview_shareable_link/.test(url)) return { data: (activeAds[id] || []).map(x => ({ id: x, campaign_id: 'C1', name: 'Ad ' + x, preview_shareable_link: 'https://fb.me/p' + x })) }; // شيت المشتريات: لينك المعاينة
    if (/\/ads\?/.test(url)) return { data: (activeAds[id] || []).map(x => ({ id: x, campaign_id: 'C1' })) };
    const adId = (url.match(/\/v[\d.]+\/(\d+)\?/) || [])[1];
    if (adId && creatives[adId]) return { creative: { object_story_spec: { link_data: { link: creatives[adId] } } } };
    const obj = (url.match(/\/v[\d.]+\/(\d+)\?/) || [])[1];
    if (obj && (opt.objects || {})[obj]) return opt.objects[obj];
    if (obj && !id) throw new Error('Meta code 100: Unsupported get request');
    if (id && /fields=account_status/.test(url)) { // رصيد الحساب
      const x = (opt.accInfo || {})[id] || {};
      if (x.noFunding && /funding_source_details/.test(url)) return { error: { code: 200, message: 'Permissions error' } };
      return Object.assign({ id: 'act_' + id, account_status: 1 }, x);
    }
    return { id: 'act_' + id, name: (opt.names || NAMES)[id] };
  };
  const shop = url => { // صفحة منتج في المتجر: /products/<handle>.js
    const m = url.match(/\/products\/([^/?]+)\.js$/), p = m && (opt.shop || {})[decodeURIComponent(m[1])];
    return p ? { code: 200, body: p } : { code: 404, body: {} };
  };
  const response = url => {
    if (!/graph\.facebook\.com/.test(url)) { requests.push(url); const r = shop(url); return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body) }; }
    const body = reply(url); return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
  };
  const triggers = [], cache = {};
  const trigger = fn => { const b = { timeBased: () => b, everyMinutes: () => b, everyHours: () => b, after: () => b, atHour: () => b, nearMinute: () => b, everyDays: () => b, forSpreadsheet: () => b, onEdit: () => b,
    inTimezone: () => b, create: () => { const t = { getHandlerFunction: () => fn }; triggers.push(t); return t; } }; return b; };
  const c = load('ads-sheet', {
    SpreadsheetApp: {
      getActive: () => active, openById: id => { if (id !== ORDERS_ID) throw new Error('not found ' + id); return source; },
      newDataValidation: builder, newConditionalFormatRule: builder, ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      BorderStyle: { SOLID_THICK: 'SOLID_THICK' },
      newTextStyle: () => { const st = {}, b = { build: () => st }; ['Bold', 'FontSize', 'ForegroundColor', 'Underline'].forEach(k => { b['set' + k] = v => { st[k] = v; return b; }; }); return b; },
      newRichTextValue: () => { const rt = { text: '', runs: [], link: null }, b = { build: () => rt, setText: t => { rt.text = t; return b; },
        setTextStyle: (from, to, st) => { rt.runs.push({ from, to, st }); return b; }, setLinkUrl: (from, to, url) => { rt.link = url; (rt.links = rt.links || []).push([from, to, url]); return b; } }; return b; },
      GroupControlTogglePosition: { BEFORE: 'BEFORE', AFTER: 'AFTER' }, Dimension: { ROWS: 'ROWS', COLUMNS: 'COLUMNS' },
      getUi: () => ({ alert: m => { alerts.push(m); } }),
    },
    PropertiesService: { getDocumentProperties: () => store(doc), getUserProperties: () => store(user) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    UrlFetchApp: { fetch: url => response(url), fetchAll: reqs => reqs.map(r => response(r.url)) },
    Charts: { ChartType: { LINE: 'LINE', COLUMN: 'COLUMN', BAR: 'BAR', PIE: 'PIE', COMBO: 'COMBO' }, ChartHiddenDimensionStrategy: { SHOW_BOTH: 'SHOW_BOTH' } },
    ScriptApp: { getProjectTriggers: () => triggers.slice(), deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1), newTrigger: trigger },
    CacheService: { getDocumentCache: () => ({ get: k => (k in cache ? cache[k] : null), getAll: ks => { const o = {}; ks.forEach(k => { if (k in cache) o[k] = cache[k]; }); return o; },
      put: (k, v) => { cache[k] = String(v); }, putAll: m => { Object.keys(m).forEach(k => { cache[k] = String(m[k]); }); }, remove: k => { delete cache[k]; } }) },
  });
  // The real archive (12k old orders) only where a test asks for it; opt.archive = [orders] gives a small one.
  if (opt.archive !== true) { const arch = typeof opt.archive === 'function' ? opt.archive(c) : opt.archive || []; c.archiveOrders_ = () => arch; }
  // The real stock read from Shopify (23_stock_snapshot.gs) only where a test asks for it; opt.snapshot = {title: units} gives a small one.
  if (opt.snapshot !== true) { const snap = opt.snapshot || {}; c.stockSnapshot_ = () => Object.assign({}, snap); }
  // A1 is Chance 26, the messages account in Settings (accounts.messages_only); the tests use it as a normal account unless opt.msg.
  if (!opt.msg) c.msgAccounts_ = () => new Set();
  // المصاريف الثابتة (costs.fixed_month) افتراضيها 350039؛ أرقام التيستات محسوبة بإيد من غيرها، إلا لو opt.fixed.
  if (!opt.fixed) c.econFixMonth_ = () => 0;
  return { c, ss: active, source, doc, user, alerts, requests, triggers };
}

const adRow = (date, adId, spend, ad) => ({ date_start: date, campaign_id: 'C1', campaign_name: 'Camp', adset_id: 'S1', adset_name: 'Set',
  ad_id: adId, ad_name: ad || 'Ad ' + adId, spend: String(spend), impressions: '1000', inline_link_clicks: '20',
  actions: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: '2' }],
  action_values: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: '900' }] });

/* سطور نوت عربي، كل سطر بيتقري من اليمين للشمال (econRtl_) */
const rtl = lines => lines.map(l => '\u200F\u202B' + l + '\u202C').join('\n');

/* البلوك اللي عنوانه title في تاب: صفوفه بعد صف العناوين لحد أول صف فاضي */
function block(sheet, title) {
  const v = sheet.getDataRange().getValues(), i = v.findIndex(r => r[0] === title || String(r[0]).indexOf(title) === 0);
  assert.ok(i >= 0, 'مش لاقي البلوك: ' + title);
  const out = [];
  for (let r = i + 2; r < v.length && v[r].some(x => x !== ''); r++) out.push(v[r]);
  return out;
}

/* بلوك من writeSideBlocks_: العنوان في أي عمود، والبلوك عرضه قد عناوين الأعمدة اللي تحته. */
function sideBlock(sheet, title) {
  const v = sheet.getDataRange().getValues();
  for (let i = 0; i < v.length - 1; i++) {
    const c = v[i].findIndex(x => String(x).indexOf(title) === 0);
    if (c < 0) continue;
    let w = 0;
    while (c + w < v[i + 1].length && v[i + 1][c + w] !== '') w++;
    const out = [];
    for (let r = i + 2; r < v.length && v[r].slice(c, c + w).some(x => x !== ''); r++) out.push(v[r].slice(c, c + w));
    return out;
  }
  assert.fail('مش لاقي البلوك: ' + title);
}

/*
 * جدول PRODUCT PERFORMANCE في Today من بعد صف العناوين (index head): صف لكل منتج لحد TOTAL. سطور BOUGHT WITH كل واحد في صف
 * لوحده تحت المنتج (وخانات المنتج مدموجة عليهم)، فهنا بيتجمعوا تاني نص واحد في خانة 15.
 */
function prodRows(v, head) {
  const out = [];
  for (let r = head + 1; r < v.length; r++) {
    if (v[r][8] !== '') { out.push(v[r].slice()); if (v[r][8] === 'TOTAL') break; continue; }
    const last = out[out.length - 1];
    if (last && v[r][15] !== '') last[15] = last[15] + '\n' + v[r][15];
  }
  return out;
}

function scenario() {
  const probe = env();
  const today = probe.c.todayKey_(), yest = probe.c.shiftKey_(today, -1);
  const iso = (day, hm) => day + 'T' + hm + ':00+03:00'; // اليوم كله بتوقيت القاهرة (مفيش توقيت صيفي في الاختبار ده)
  const e = env({
    ads: { [A1]: [adRow(today, '111', 600), adRow(today, '222', 400), adRow(yest, '111', 300)], [A2]: [adRow(today, '333', 100)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil?utm_source=fb', 222: 'https://chance-cosmetics.com/collections/all',
      333: 'https://chance-cosmetics.com/products/blush' },
    activeAds: { [A1]: ['111'] },
    orders: [
      ['#1001', iso(today, '10:00'), 'Lip Oil x2 | Blush x1', 750, '01001234567', 'Cairo', 'fb', 'Camp', ''],
      ['#1002', iso(today, '11:30'), 'Lip Oil x1', 300, '01001234568', 'Giza', 'facebook', 'Camp', ''],
      ['#1003', iso(today, '12:00'), 'Blush x1', 250, '01001234569', 'Alex', 'tiktok', 'TT', ''],
      ['#1004', iso(yest, '20:00'), 'Lip Oil x1', 300, '01001234560', 'Cairo', '', '', ''],
    ],
    stock: [
      ['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300],
      ['P2', 'V2', 'Blush', 'Pink', 'BL1', 'blush', 5, 250],
      ['P2', 'V3', 'Blush', 'Peach', 'BL2', 'blush', 0, 250],
    ],
  });
  e.c.setupAll();
  e.c.liveTick(); // أول مرة: المنتجات بتتضاف من شيت الستوك
  e.c.liveTick(); // التانية: الأوردرات بتتربط بالمنتجات اللي اتضافت
  return Object.assign(e, { today, yest });
}

test('الإعداد بيعمل التابات من البروفايل ومابيمسحش حاجة', () => {
  const e = env();
  e.c.setupAll();
  const names = e.ss.getSheets().map(s => s.getName());
  ['Settings', 'Accounts', 'Products', 'Ad Map', 'Today', 'Closing', 'توب 100', 'TikTok Data']
    .forEach(n => assert.ok(names.includes(n), 'ناقص تاب ' + n));
  // التابات اللي مفيش حاجة بتقراها مابقتش بتتعمل (1.108.0)
  ['المنتجات', 'تعادل الحسابات', 'Product Performance', 'Tests', 'Benchmarks']
    .forEach(n => assert.ok(!names.includes(n), 'تاب ' + n + ' مابقاش بيتعمل'));
  const settings = e.ss.getSheetByName('Settings').getDataRange().getValues();
  assert.equal(settings.find(r => r[0] === 'business.name')[1], 'Chance Cosmetics');
  assert.ok(settings.some(r => r[0] === 'stock.sheet_tab'), 'إعدادات الستوك موجودة');
  assert.equal(e.ss.getSheetByName('Accounts').getLastRow(), 5);
  e.ss.getSheetByName('Accounts').getRange(2, 3).setValue('اسم اتغير');
  e.c.setupAll();
  assert.equal(e.ss.getSheetByName('Accounts').getRange(2, 3).getValue(), 'اسم اتغير');
});

/* صف في تاب Today بالعنوان اللي في عمود col */
function todayRow(e, label, col) {
  return e.ss.getSheetByName('Today').getDataRange().getValues().find(r => r[(col || 1) - 1] === label);
}
/* خانة في Settings (بتتضاف لو مش موجودة) */
/* The 15-minute update, then Meta Campaigns and Actions & Analysis' own run (analysisTick, every 5 minutes) right after it. */
function liveAll(e, arg) {
  e.c.liveTick(arg);
  delete e.doc.MCAMP_DRAWN_AT; delete e.doc.ANA_AT;
  e.c.analysisTick();
}

function setCfg(e, key, value) {
  const st = e.ss.getSheetByName('Settings'), i = st.getDataRange().getValues().findIndex(r => r[0] === key);
  if (i >= 0) st.getRange(i + 1, 2).setValue(value); else st.appendRow([key, value, '']);
  e.c.resetCaches_();
}

test('Today: صف لكل حساب بأرقام المنصة، والإجماليات من أوردرات الموقع، ومن غير 14%', () => {
  const e = scenario(), tab = e.ss.getSheetByName('Today');
  assert.match(String(tab.getRange(1, 1).getValue()), /CHANCE COSMETICS — DAILY AD CLOSING/);
  assert.deepEqual(tab.getRange(8, 1, 1, 7).getValues()[0].map(h => String(h).split(' ')[0]),
    ['PLATFORM', 'AD', 'AMOUNT', 'ORDERS', 'CPP', 'ROAS', 'AOV']);
  const all = tab.getDataRange().getValues().map(r => r.slice(0, 7));
  assert.ok(!all.flat().some(v => /14%|ضريبة/.test(String(v))), 'مفيش 14% في الجدول');
  const acc1 = all.find(r => r[1] === 'Chance 26'), acc2 = all.find(r => r[1] === 'Chance Golden Era'), acc3 = all.find(r => r[1] === 'chance store . egy3');
  // AOV للحساب من Meta (قيمة المشتريات ÷ المشتريات)، وللتوتال من شوبيفاي (المبيعات ÷ الأوردرات)
  assert.deepEqual(acc1.slice(2), [1000, 4, 250, 1.8, 450]);
  assert.deepEqual(acc2.slice(2), [100, 2, 50, 9, 450]);
  assert.deepEqual(acc3.slice(2), [0, 0, '', '', '']);
  assert.equal(all[8][0], 'META');
  const meta = all.find(r => r[0] === 'META TOTAL'), tt = all.find(r => r[0] === 'TIKTOK TOTAL'), grand = all.find(r => r[0] === 'GRAND TOTAL');
  // AOV التوتال زي شوبيفاي: Net Sales (المنتجات بعد الخصم من غير الشحن)، ولسه مااتقراش من شوبيفاي: فاضي
  assert.deepEqual(meta.slice(2), [1100, 2, 550, 0.95, '']);
  assert.deepEqual(tt.slice(2), [0, 1, 0, '', '']);
  assert.deepEqual(grand.slice(2), [1100, 3, 366.67, 1.18, '']);
  assert.ok(all.some(r => r[0] === 'TIKTOK' && r[1] === 'TikTok' && r[6] === ''), 'TikTok مفيهوش قيمة مشتريات: AOV فاضي');
  assert.equal(tab.getDataRange().getValues().find(r => r[8] === 'TIME') !== undefined, true, 'الجداول اللي على اليمين بتبدأ من عمود I');
  assert.match(String(e.c.getStatus_('LIVE')), /✓ OK/);
  // Net Sales من شوبيفاي: أوردر 1001 و 1002 (Meta) و 1003 (TikTok)، و 1004 بتاع إمبارح مش داخل
  const H = ['Order ID', 'Created At', 'Total Price', 'Products', 'UTM Source', 'UTM Campaign', 'UTM Content', 'UTM ID', 'UTM Term', 'Attr UTM Source',
    'Attr UTM Campaign', 'Attr UTM Content', 'Attr UTM ID', 'Attr UTM Term', 'Order Referrer', 'Source Name', 'City', 'Gross Sales', 'Net Sales', 'Variants'];
  const so = (id, net) => { const r = H.map(() => ''); r[0] = id; r[18] = net; return r; };
  e.ss.addSheet('Shopify Orders', [H, so('#1001', 700), so('#1002', 250), so('#1003', 200), so('#1004', 9999)]);
  e.c.resetCaches_();
  e.c.withLock_(() => e.c.rebuildViews_({ full: true }));
  const v2 = tab.getDataRange().getValues().map(r => r.slice(0, 7)), aov = l => v2.find(r => r[0] === l)[6];
  assert.deepEqual([aov('META TOTAL'), aov('TIKTOK TOTAL'), aov('GRAND TOTAL'), v2.find(r => r[1] === 'Chance 26')[6]], [475, 200, 383.33, 450],
    'التوتال من Net Sales ÷ الأوردرات، والحساب لسه من Meta');
});

test('Today: لقطات الـ 3 ساعات من تاب Intraday، مع CPP و Shopify ROAS، وأوردرات DIRECT (مالهاش أثر) مش مع Meta', () => {
  const e = scenario();
  // اللقطات بتتاخد من الساعة الحقيقية: التاب يبقى بلقطة 3 بس، عشان الاختبار مايتأثرش بساعة تشغيله
  const intra = e.ss.getSheetByName('Intraday');
  e.c.writeRows_(intra, [], 7, []);
  e.doc.INTRA_LAST = 'x'; e.c.takeIntraday_ = () => false;
  e.ss.getSheetByName('Intraday').appendRow([e.today, '15:00', 'META', 500, 2, 250, 1000]);
  e.ss.getSheetByName('Intraday').appendRow([e.today, '15:00', 'DIRECT', 0, 1, '', 250]);
  e.ss.getSheetByName('Intraday').appendRow([e.today, '15:00', 'الإجمالي', 500, 3, 166.67, 1250]);
  e.c.writeToday_();
  const values = e.ss.getSheetByName('Today').getDataRange().getValues();
  const head = values.find(r => r[8] === 'TIME');
  assert.deepEqual(head.slice(8, 17), ['TIME', 'META SPEND', 'ORDERS (META)', 'CPP (META)', 'SHOPIFY ROAS (META)', 'TIKTOK SPEND', 'TIKTOK ORDERS', 'TIKTOK CPP', 'SHOPIFY ROAS (TIKTOK)']);
  assert.deepEqual(values.filter(r => /^\d+:00 [AP]M$/.test(r[8])).map(r => r[8]), ['3:00 AM', '6:00 AM', '9:00 AM', '12:00 PM', '3:00 PM', '6:00 PM', '9:00 PM', '12:00 AM'], 'كل 3 ساعات على مدار اليوم');
  assert.deepEqual(todayRow(e, '3:00 PM', 9).slice(8, 17), ['3:00 PM', 500, 2, 250, 2, 0, 0, '', '']);
  assert.deepEqual(todayRow(e, '6:00 PM', 9).slice(9, 17), ['', '', '', '', '', '', '', '']);
  // صفوف قديمة: الشيت كان بيحوّل "18:00" لوقت (تاريخ 1899)، وبتتقري برضه
  e.ss.getSheetByName('Intraday').appendRow([e.today, e.c.makeDate('1899-12-30T18:00:00+02:00'), 'META', 800, 4, 200, 2400]);
  e.c.writeToday_();
  assert.deepEqual(todayRow(e, '6:00 PM', 9).slice(8, 13), ['6:00 PM', 800, 4, 200, 3]);
});

test('Today: بنشمارك Meta، أرقام التلات شهور اللي فاتوا مع بعض مقابل كل حساب النهارده، بترتيب الفانل', () => {
  const probe = env(), today = probe.c.todayKey_(), p = today.split('-').map(Number);
  const day = i => new Date(Date.UTC(p[0], p[1] - 1 - i, 10)).toISOString().slice(0, 10);
  // كل صف = 1000 ظهور و 2 شراية: CPM الشهر = الصرف، وتكلفة الشراية = الصرف ÷ 2
  const e = env({ ads: { [A1]: [adRow(today, '111', 600), adRow(day(1), '111', 300), adRow(day(2), '111', 200), adRow(day(3), '111', 500),
    adRow(day(4), '111', 50)] } });
  e.c.setupAll();
  e.c.liveTick();
  const values = e.ss.getSheetByName('Today').getDataRange().getValues();
  const head = values.find(r => r[8] === 'METRIC');
  const mon = i => e.c.Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1 - i, 15)), 'UTC', 'MMM-yyyy');
  assert.deepEqual(head.slice(8, 13), ['METRIC', 'LAST 3 MONTHS (' + mon(3) + ' → ' + mon(1) + ')', 'Chance 26', 'Chance Golden Era', 'chance store . egy3']);
  const metrics = values.map(r => r[8]), first = metrics.indexOf('METRIC') + 1;
  assert.deepEqual(metrics.slice(first, first + 18), ['Meta ROAS', 'AOV', 'CVR', 'CPM', 'CPC (all)', 'CPC (link)', 'CTR (all)', 'CTR (link)',
    'Hook rate', 'Hold rate', 'Cost per content view', 'Link click → LPV', 'Cost per LPV', 'Content view → ATC', 'ATC → Checkout',
    'Checkout → Purchase', 'LPV → Purchase', '']);
  const row = l => values.find(r => r[8] === l).slice(8, 13);
  // التلات شهور مع بعض: صرف 1000 ÷ 3000 ظهور = CPM 333.33 (من غير الشهر الرابع، 50)؛ والنهارده 600 أسوأ
  assert.deepEqual(row('CPM'), ['CPM', 1000 / 3, 600, '—', '—']);
  assert.deepEqual(row('AOV'), ['AOV', '—', 450, '—', '—']);
  assert.deepEqual(row('Meta ROAS'), ['Meta ROAS', '—', 1.5, '—', '—']);
  assert.deepEqual(row('Checkout → Purchase'), ['Checkout → Purchase', '—', 2 / 3, '—', '—']);
  assert.deepEqual(row('Hook rate'), ['Hook rate', '—', '—', '—', '—'], 'مفيش فيديو: فاضي مش 0%');
  const t = e.requests.filter(u => /time_increment=monthly/.test(u) && /level=account/.test(u) && /video_thruplay/.test(u))
    .map(u => JSON.parse(decodeURIComponent(u.match(/time_range=([^&]+)/)[1])));
  assert.ok(t.some(x => x.since === day(3).slice(0, 8) + '01' && x.until === e.c.shiftKey_(today.slice(0, 8) + '01', -1)), 'التلات شهور اللي قبل الشهر ده');
  const cpm = values.find(r => r[8] === 'CPM');
  assert.equal(e.ss.getSheetByName('Today').attr(values.indexOf(cpm) + 1, 11).bg, '#f4cccc');
  // Hook و Hold من الفيديو: 3 ثواني ÷ الظهور، و ThruPlay ÷ 3 ثواني
  const raw = e.c.funnelRaw_([{ impressions: '1000', actions: [{ action_type: 'video_view', value: '300' }], video_thruplay_watched_actions: [{ action_type: 'video_view', value: '60' }] }]);
  assert.deepEqual([raw.videoViews, raw.thruplays], [300, 60]);
  assert.deepEqual([e.c.funnelRatio_(raw, ['Hook rate', 'videoViews', 'impressions', 1, 'pct', false, true]),
    e.c.funnelRatio_(raw, ['Hold rate', 'thruplays', 'videoViews', 1, 'pct', false])], [0.3, 0.2]);
  // مش أحسن شهر ولا متوسط الشهور: مجموع التلات شهور (17 شراية ÷ 20 تشيك أوت)
  const tot = e.c.funnelMonthsTotal_([{ checkouts: 10, purchases: 12 }, { checkouts: 10, purchases: 5 }]);
  assert.equal(e.c.funnelRatio_(tot, ['Checkout → Purchase', 'purchases', 'checkouts', 1, 'pct', false]), 17 / 20);
});

test('Today: أداء المنتجات بالقطع والمبيعات و AOV لكل منتج (مبيعاته ÷ الأوردرات اللي فيها)، والإجمالي فيه القطع والأوردرات والصرف و AOV و ROAS', () => {
  const e = scenario(), values = e.ss.getSheetByName('Today').getDataRange().getValues();
  const titles = values.map(r => String(r[8])).filter(t => /^PRODUCT PERFORMANCE/.test(t));
  assert.equal(titles.length, 2);
  const heads = values.filter(r => r[8] === 'PRODUCT');
  assert.equal(heads.length, 2);
  heads.forEach(h => assert.deepEqual(h.slice(8, 17), ['PRODUCT', 'PIECES', 'ALL ORDERS', 'REVENUE', 'SPEND', 'AOV', 'SHOPIFY ROAS', 'BOUGHT WITH (MOST)', 'BUNDLE']));
  // كل قطعة على منتجها، ومبيعات الأوردر 1001 (750) متقسمة بسعر Lip Oil (300) و Blush (250). أوردر TikTok داخل.
  // AOV المنتج = مبيعاته ÷ الأوردرات اللي فيها، مش الأوردر كله: Lip Oil 829.41 على أوردرين = 414.71.
  const i = values.findIndex(r => r[8] === 'PRODUCT');
  assert.deepEqual(prodRows(values, i).map(r => r.slice(8, 15)), [
    ['Lip Oil', 3, '', 829.41, '', 414.71, ''],
    ['Blush', 2, '', 470.59, '', 235.29, ''],
    ['TOTAL', 5, 3, 1300, 1100, 433.33, 1.18],
  ]);
  // بيتطلب مع إيه: كل منتج اتطلب مع التاني في الأوردر 1001، وفي أوردر تاني لوحده. مفيش باندل.
  assert.deepEqual(prodRows(values, i).map(r => r.slice(15, 17)), [['• Blush: 1\nلوحده في 1 من 2 أوردر', ''], ['• Lip Oil: 1\nلوحده في 1 من 2 أوردر', ''], ['', '']]);
  // كل سطر في BOUGHT WITH في صف لوحده (مفيش خانة طويلة تكبّر الجداول اللي على الشمال)، وخانات المنتج مدموجة على صفوفه
  assert.deepEqual(values.slice(i + 1, i + 3).map(r => [r[8], r[15]]), [['Lip Oil', '• Blush: 1'], ['', 'لوحده في 1 من 2 أوردر']]);
  const today = e.ss.getSheetByName('Today');
  assert.notEqual(today.attr(i + 2, 16).wr, true, 'BOUGHT WITH مابيلفش');
  assert.ok(today.merges.some(m => m[0] === i + 2 && m[1] === 9 && m[2] === 2 && m[3] === 1), 'اسم المنتج مدموج على صفين');
});

test('ربط الإعلانات بالمنتجات من لينك صفحة المنتج، والكوليكشن مش مربوط طول ما دومين المتجر فاضي', () => {
  const e = scenario();
  const spend = n => e.c.dailyRows_().filter(r => r[0] === e.today && r[1] === 'META' && r[2] === n).reduce((a, r) => a + r[3], 0);
  assert.equal(spend('Lip Oil'), 600);
  assert.equal(spend('Blush'), 100);
  // business.store_domains فاضي في البروفايل، فلينك الكوليكشن مابيتعرفش MULTI
  assert.equal(spend('❌ صرف مش مربوط بمنتج'), 400);
  const map = e.ss.getSheetByName('Ad Map').getDataRange().getValues().slice(1);
  assert.equal(map.find(r => r[0] === '111')[9], 'LINK');
  assert.equal(map.find(r => r[0] === '222')[9], 'NONE');
});

/* Closing: صف بالاسم اللي في عمود A (اليوم "Sat 07-Nov"، أو WEEK 1 TOTAL، أو MONTH TOTAL) كأوبجكت بعناوين الأعمدة. */
function closingRow(sheet, label) {
  const v = sheet.getDataRange().getValues(), head = v.find(r => r[0] === 'DATE'), r = v.find(x => x[0] === label);
  assert.ok(head && r, 'مش لاقي في Closing: ' + label);
  const o = {};
  head.forEach((h, i) => { if (!(h in o)) o[h] = r[i]; }); // الجدول الأساسي بس (ROAS BREAKDOWN جنبه فيه عناوين زيه)
  return o;
}
function dayLabel(c, key) {
  const p = key.split('-').map(Number);
  return c.Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'EEE dd-MMM');
}

test('Closing: يوم بيوم والأسبوع والشهر من نفس الأرقام، والشهر ده بس', () => {
  const e = scenario(), sh = e.ss.getSheetByName('Closing'), v = sh.getDataRange().getValues();
  assert.equal(sh.getLastColumn(), 36, 'الجدول (22) وعمود فاضي و ROAS BREAKDOWN (13)، ومفيش أعمدة زيادة');
  const day = closingRow(sh, dayLabel(e.c, e.today)), month = closingRow(sh, 'MONTH TOTAL');
  assert.equal(day['TOTAL SPEND'], 1100);
  assert.equal(day['TOTAL ORDERS'], 3);
  assert.equal(day['TOTAL UNITS'], 5, 'Lip Oil x2 | Blush x1 + Lip Oil x1 + Blush x1');
  assert.equal(day.UPO, 1.67);
  assert.equal(day.CPL, 367);
  const sameMonth = e.yest.slice(0, 7) === e.today.slice(0, 7);
  assert.equal(month['TOTAL SPEND'], sameMonth ? 1400 : 1100);
  assert.equal(month['TOTAL ORDERS'], sameMonth ? 4 : 3);
  assert.equal(v.filter(r => /^WEEK \d TOTAL$/.test(r[0])).length, 4, '4 أسابيع زي House of Beauty');
  const days = e.c.closingDays_(e.today.slice(0, 7));
  assert.ok(v.some(r => r[0] === dayLabel(e.c, e.today.slice(0, 8) + days)), 'آخر يوم في الشهر موجود');
  const next = e.c.shiftKey_(e.today, 1);
  if (next.slice(0, 7) === e.today.slice(0, 7)) assert.equal(closingRow(sh, dayLabel(e.c, next))['TOTAL SPEND'], '', 'الأيام اللي لسه ماجتش فاضية');
  assert.deepEqual(v.find(r => r[0] === 'DATE').slice(0, 22), ['DATE', 'TOTAL SPEND', 'TOTAL ORDERS', 'ROAS', 'ACTUAL ROAS', 'AOV', 'GROSS SALES', 'NET SALES', 'REVENUE', 'NET PROFIT', 'TOTAL UNITS', 'UPO',
    'TOTAL ORDERS', 'CANCEL RATE', 'CONFIRMATION RATE', 'IN SHIPPING', 'DELIVERY RATE', 'DELIVERED ORDERS', 'OVERALL DELIVERY RATE', 'CPL', 'CPO', 'CROSS-SELL REVENUE']);
});

test('Closing: الأعمدة اللي على يمين الجدول من الشكل القديم بتتمسح', () => {
  const e = scenario(), sh = e.ss.getSheetByName('Closing');
  sh.getRange(10, 37, 1, 2).setValues([['AOV قديم', 1313.4]]);
  e.c.liveTick();
  assert.equal(sh.getLastColumn(), 36);
});

test('Closing: ROAS BREAKDOWN جنب الجدول: الإعلانات من غير المسجات، وبعدين Meta كونفرجن و TikTok بصرفهم وأوردراتهم ورؤاسهم، والمسجات صرف بس، والمانيول والأورجانيك و DIRECT أوردرات بس', () => {
  const e = scenario(), sh = e.ss.getSheetByName('Closing');
  e.c.msgAccounts_ = () => new Set([A1]); // A1 = حساب المسجات (Chance 26)
  e.c.writeClosing_();
  const v = sh.getDataRange().getValues();
  assert.equal(v[0][23], 'ROAS BREAKDOWN', 'عنوان الجدول التاني في نفس صف عنوان الجدول الأساسي، بعد عمود فاضي');
  const head = v.findIndex(r => r[0] === 'DATE');
  assert.deepEqual(v[head - 1].slice(23, 36), ['ADS TOTAL (META + TIKTOK, NO MESSAGES)', '', '', 'META (CONVERSION)', '', '', 'MESSAGES (SPEND ONLY)',
    'TIKTOK', '', '', 'MANUAL (DRAFT)', 'ORGANIC', 'DIRECT (NO TRACE)'], 'اسم كل جزء في صف الأسبوع فوق أعمدته');
  assert.deepEqual(v[head].slice(22, 36), ['', 'TOTAL SPEND', 'TOTAL ORDERS', 'ROAS', 'SPEND', 'ORDERS', 'ROAS', 'SPEND', 'SPEND', 'ORDERS', 'ROAS', 'ORDERS', 'ORDERS', 'ORDERS'],
    'المسجات صرف بس: من غير أوردرات ولا رؤاس');
  const row = label => v.find(r => r[0] === label).slice(23, 36);
  // النهارده: A1 حساب المسجات (1000)، A2 حساب Meta (100). #1001 (750) و #1002 (300) من Meta، #1003 (250) من TikTok
  // ADS TOTAL = Meta (100، أوردرين بـ 1050) + TikTok (أوردر بـ 250)، من غير صرف المسجات (1000)
  assert.deepEqual(row(dayLabel(e.c, e.today)), [100, 3, 13, 100, 2, 10.5, 1000, 0, 1, '', 0, 0, 0]);
  const day = closingRow(sh, dayLabel(e.c, e.today)), d = row(dayLabel(e.c, e.today));
  assert.equal(d[0] + d[6], day['TOTAL SPEND'], 'صرف الإعلانات + صرف المسجات = TOTAL SPEND');
  const m = row('MONTH TOTAL'), month = closingRow(sh, 'MONTH TOTAL');
  assert.equal(m[0] + m[6], month['TOTAL SPEND']);
  assert.equal(m[0], m[3] + m[7], 'صرف الإعلانات = Meta (من غير المسجات) + TikTok');
  assert.equal(m[1] + m[10] + m[11] + m[12], month['TOTAL ORDERS'], 'أوردرات الإعلانات + المانيول + الأورجانيك + DIRECT = TOTAL ORDERS');
  const next = e.c.shiftKey_(e.today, 1);
  if (next.slice(0, 7) === e.today.slice(0, 7)) assert.deepEqual(row(dayLabel(e.c, next)), Array(13).fill(''), 'الأيام اللي لسه ماجتش فاضية');
});

test('Closing: المتأكد والمتسلم و REVENUE الفعلي والكروس سيل من حالة شوبيفاي، والأيام بعد آخر قراية فاضية', () => {
  const probe = env(), today = probe.c.todayKey_(), month = today.slice(0, 7), d1 = month + '-01', d2 = month + '-02', B = '(blank)';
  const flow = (id, day, total, products) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T10:00:00+03:00', B, B, B, B, B, '', '', '', '', products, 'web'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: [adRow(d1, '111', 1000), adRow(d2, '111', 500)] },
    orders: [flow(1, d1, 500, 'Lip Oil x1'), flow(2, d1, 300, 'Lip Oil x1'), flow(3, d1, 200, 'Blush x1'), flow(4, d1, 400, 'Blush x1'), flow(6, d1, 100, 'Blush x1'), flow(5, d2, 600, 'Blush x1')] });
  const st = { 1: { code: 'D', revenue: 800, cross: 300, units: 3 }, 2: { code: 'D', revenue: null, cross: 0, units: null }, 3: { code: 'R', revenue: null },
    4: { code: 'C', revenue: null }, 6: { code: 'S', revenue: null } };
  e.c.orderStatus_ = id => st[String(id).split('/').pop()] || null;
  e.c.orderStatusDay_ = () => d1;
  e.c.matureDays_ = () => 0; // ACTUAL ROAS و CPO على كل يوم ليه حالة (العادي 7 أيام بعد آخر قراية)
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const sh = e.ss.getSheetByName('Closing'), a = closingRow(sh, dayLabel(e.c, d1));
  assert.deepEqual([a['TOTAL SPEND'], a['TOTAL ORDERS'], a.ROAS, a.AOV, a['TOTAL UNITS'], a['IN SHIPPING'], a['DELIVERED ORDERS'], a.REVENUE,
    a['ACTUAL ROAS'], a.CPO, a['CROSS-SELL REVENUE'], a.CPL], [1000, 5, 1.5, '', 7, 1, 2, 1100, 1.1, 500, 300, 200],
  'المتسلم: أوردر 1 (اتزود عليه 300 بعد ما اتعمل) وأوردر 2؛ والقطع من شوبيفاي لأوردر 1؛ و AOV فاضي لحد ما NET SALES يتقري من شوبيفاي');
  // 5 أوردرات: 1 اتلغى، و 4 اتشحنوا (2 اتسلموا و 1 رجع و 1 في الشحن)
  assert.deepEqual([a['CANCEL RATE'], a['CONFIRMATION RATE'], a['DELIVERY RATE'], a['OVERALL DELIVERY RATE']], [0.2, 0.8, 0.5, 0.4],
    'الإلغاء والتأكيد من كل الأوردرات، والتسليم من المتأكد، والتسليم الكلي من كل الأوردرات');
  if (today >= d2) {
    const b = closingRow(sh, dayLabel(e.c, d2));
    assert.deepEqual([b['TOTAL ORDERS'], b['CONFIRMATION RATE'], b['CANCEL RATE'], b.REVENUE, b['ACTUAL ROAS']], [1, '', '', '', ''], 'بعد آخر قراية للحالة: فاضي');
    const w = closingRow(sh, 'WEEK 1 TOTAL');
    assert.deepEqual([w['TOTAL SPEND'], w['ACTUAL ROAS'], w.CPO], [1500, 1.1, 500], 'ACTUAL ROAS و CPO للأسبوع على صرف الأيام اللي ليها حالة بس');
    assert.deepEqual([w['TOTAL ORDERS'], w['CONFIRMATION RATE'], w['OVERALL DELIVERY RATE']], [6, 0.8, 0.4], 'نسب الأسبوع على أوردرات الأيام اللي ليها حالة بس (5 مش 6)');
  }  // العادي: 7 أيام بعد آخر قراية للحالة، فيوم 1 لسه ماعداش عليه 7 أيام: ACTUAL ROAS و CPO فاضيين، والمتسلم ظاهر
  e.c.matureDays_ = () => 7;
  e.c.writeClosing_();
  const m = closingRow(sh, dayLabel(e.c, d1));
  assert.deepEqual([m['DELIVERED ORDERS'], m['ACTUAL ROAS'], m.CPO], [2, '', ''], 'يوم لسه ماعداش عليه 7 أيام');
});

test('Closing: الشهر اللي خلص بيتنقل مرة واحدة لتاب أرشيف ثابت، بعد ما التحديث اليومي يسحب آخر يوم فيه', () => {
  const probe = env(), today = probe.c.todayKey_(), prev = probe.c.closingPrevMonth_(today.slice(0, 7)), last = prev + '-' + probe.c.closingDays_(prev);
  const B = '(blank)', name = probe.c.closingArchiveName_(prev);
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: [adRow(prev + '-03', '111', 900), adRow(today, '111', 100)] },
    orders: [['gid://shopify/Order/1', ' #1', ' N', B, 450, ' ' + prev + '-03T10:00:00+03:00', B, B, B, B, B, '', '', '', '', 'Lip Oil x2', 'web']] });
  e.doc.SYNCED_THROUGH = e.c.shiftKey_(last, -1);
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  assert.equal(e.ss.getSheetByName(name), null, 'لسه التحديث اليومي ماسحبش آخر يوم في الشهر');
  e.doc.SYNCED_THROUGH = last;
  e.c.liveTick();
  const arch = e.ss.getSheetByName(name);
  assert.ok(arch, 'اتعمل تاب ' + name);
  const m = closingRow(arch, 'MONTH TOTAL');
  assert.deepEqual([m['TOTAL SPEND'], m['TOTAL ORDERS'], m['TOTAL UNITS']], [900, 1, 2]);
  assert.match(String(arch.getRange(1, 1).getValue()), /CLOSING ARCHIVE/);
  assert.equal(e.doc.CLOSING_ARCHIVED, prev);
  assert.equal(closingRow(e.ss.getSheetByName('Closing'), 'MONTH TOTAL')['TOTAL SPEND'], 100, 'Closing فيه الشهر ده بس');
  arch.getRange(1, 1).setValue('اتلمس');
  e.c.liveTick();
  assert.equal(arch.getRange(1, 1).getValue(), 'اتلمس', 'شهر الشيت مش عنده صرفه من أوله: الأرشيف مابيتكتبش تاني لوحده');
});

test('صرف حساب ناقص من الشيت (اتضاف بعد ما صرف): بيتلاقي بمقارنة Meta ويتسحب لوحده، والأرشيف و Actual ROAS بنفس الأرقام', () => {
  const probe = env(), today = probe.c.todayKey_(), prev = probe.c.closingPrevMonth_(today.slice(0, 7)), last = prev + '-' + probe.c.closingDays_(prev);
  const B = '(blank)', name = probe.c.closingArchiveName_(prev);
  const flow = (id, day, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T10:00:00+03:00', B, B, B, B, B, '', '', '', '', 'Lip Oil x1', 'web'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), strictRange: true,
    ads: { [A1]: [adRow(prev + '-01', '111', 1000), adRow(prev + '-10', '111', 2000), adRow(today, '111', 100)], [A2]: [adRow(prev + '-05', '333', 5000)] },
    orders: [flow(1, prev + '-05', 9000), flow(2, prev + '-06', 6000), flow(3, prev + '-07', 1000)] });
  const st = { 1: { code: 'D', revenue: null }, 2: { code: 'D', revenue: 5000 }, 3: { code: 'S', revenue: null } };
  e.c.orderStatus_ = id => st[String(id).split('/').pop()] || null;
  e.c.setupAll();
  e.doc.SHOPIFY_STATUS_DAY = e.c.shiftKey_(today, -1); // حالة الأوردرات مقرية لحد إمبارح (مش لحد اليوم الثابت في الكود)
  const pullAll = () => { for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep(); assert.equal(e.doc.BACKFILL, undefined, 'السحب خلص'); };
  delete e.doc.BACKFILL;
  e.c.startBackfill_(prev + '-01', e.c.shiftKey_(today, -1));
  pullAll();
  // زي chancestore.egy 2: الحساب اتضاف بعد ما الشهر خلص، فصرفه في الشهر اللي فات مش في الشيت، وأوردراته جوه
  const ads = e.ss.getSheetByName('Ads Raw');
  e.c.writeRows_(ads, ads.getDataRange().getValues().slice(1).filter(r => String(r[2]) !== A2), 15, [1]);
  e.c.resetCaches_();
  e.doc.SYNCED_THROUGH = last;
  // المقارنة اليومية والفانل اتعملوا قبل كده (زي الشيت لما الكود الجديد اتلصق): الزرار بس هو اللي يشغلها تاني دلوقتي
  e.doc.SPEND_CHECK_DAY = today; e.doc.FUNNEL_AT = String(Date.now()); delete e.doc.FUNNEL_DUE;
  e.c.liveTick(); e.c.liveTick();
  assert.equal(closingRow(e.ss.getSheetByName(name), 'MONTH TOTAL')['TOTAL SPEND'], 3000, 'الأرشيف من غير صرف الحساب الناقص');
  pullAll(); // الأيام اللي بعد آخر يوم اتسحب (catchUpGap_)
  e.c.refreshNow(); // 🔄 تحديث كامل: بيشغل المقارنة على طول، من غير ما يستنى الفانل
  assert.match(e.alerts.join('\n'), /مطابقة الصرف مع Meta: .*بيتسحب تاني في الخلفية/);
  assert.match(e.c.getStatus_('SPEND_CHECK'), /بيتسحب تاني في الخلفية: ⏳ Chance Golden Era .*: Meta 5,000 والشيت 0/);
  assert.ok(JSON.parse(e.doc.BACKFILL).units.every(u => u[0] === A2 && u[1] >= prev + '-01' && u[2] <= last), 'الحساب ده بس، الشهر ده بس');
  pullAll();
  e.c.liveTick(); // بعد السحب: الأرشيف و Actual ROAS بيتحدثوا لوحدهم في التحديث اللي بعده، حتى بالليل
  const m = closingRow(e.ss.getSheetByName(name), 'MONTH TOTAL');
  assert.deepEqual([m['TOTAL SPEND'], m['TOTAL ORDERS'], m['CONFIRMATION RATE'], m['IN SHIPPING'], m['DELIVERY RATE'], m['DELIVERED ORDERS'], m['OVERALL DELIVERY RATE'],
    m.REVENUE, m['ACTUAL ROAS'], m.CPO], [8000, 3, 1, 1, 0.6667, 2, 0.6667, 14000, 1.75, 4000], 'الأرشيف اتكتب تاني لوحده بالصرف كله');
  const v = e.ss.getSheetByName('Actual ROAS').getDataRange().getValues(), k = v.findIndex(r => r[0] === 'كل الحسابات (البيزنس كله)');
  const row = v.find((r, i) => i > k && r[0] === probe.c.funnelMonthName_(prev));
  assert.deepEqual([row[1], row[2], row[6], row[9], row[11], row[10], row[12], row[14], row[15], row[16]],
    [m['TOTAL SPEND'], m['TOTAL ORDERS'], m['CONFIRMATION RATE'], m['IN SHIPPING'], m['DELIVERY RATE'], m['DELIVERED ORDERS'], m['OVERALL DELIVERY RATE'], m.REVENUE, m['ACTUAL ROAS'], m.CPO],
    'Actual ROAS للشهر ده = الأرشيف بالظبط');
  e.c.refreshNow();
  assert.match(e.c.getStatus_('SPEND_CHECK'), /✓ صرف كل حساب في الشيت = صرف Meta/);
  e.c.liveTick();
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /مطابقة الصرف مع Meta .*✓ صرف كل حساب/);
});

test('المنتجات بتتضاف لتاب Products من شيت الستوك، وتاب المنتجات مابقاش بيتعمل', () => {
  const e = scenario();
  assert.equal(e.ss.getSheetByName('المنتجات'), null, 'تاب المنتجات مابقاش بيتعمل (1.108.0)');
  assert.equal(e.ss.getSheetByName('تعادل الحسابات'), null, 'ولا تعادل الحسابات');
  const products = e.ss.getSheetByName('Products').getDataRange().getValues();
  assert.deepEqual(products.slice(1).map(r => [r[0], r[2], r[5]]).sort(), [['Blush', 'blush', 250], ['Lip Oil', 'lip-oil', 300]]);
});

test('Meta بتتقري بس: مفيش أي طلب كتابة', () => {
  const e = scenario();
  assert.ok(e.requests.length > 0);
  e.requests.filter(u => !/\/products\/[^/]+\.js$/.test(u)).forEach(u => assert.match(u, /^https:\/\/graph\.facebook\.com\//));
});

test('نقطة التعادل للأوردر (COD)', () => {
  const e = env();
  e.c.setupAll();
  const p = { price: 300, cost: 100, shipping: 50, other: 10, confirm: 0.8, delivery: 0.75 };
  // التغليف 15.4 على الأوردر (costs.packaging_piece) مع التكاليف التانية
  assert.equal(Math.round(e.c.breakEven_(p) * 100) / 100, Math.round(0.8 * (0.75 * 200 - 50 - 10 - 15.4) * 100) / 100);
  assert.equal(e.c.breakEven_(Object.assign({}, p, { cost: null })), null);
  // من 1.105.0 مفيش حد أدنى بالافتراضي: المنتج بتعادله هو (300 ÷ 290 = 1.03)
  const rich = Object.assign({}, p, { cost: 10, shipping: 0, other: 0, confirm: 1, delivery: 1 });
  assert.equal(e.c.cfgStr_('be.min_roas'), '');
  assert.equal(Math.round(e.c.beRoasOf_(rich) * 100) / 100, Math.round(300 / (290 - 15.4) * 100) / 100);
  // لو be.min_roas مكتوب (4): أقصى تكلفة للأوردر = السعر ÷ 4 (من غير ضريبة من 1.101.0)
  const S = e.ss.getSheetByName('Settings');
  S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === 'be.min_roas') + 1, 2).setValue('4'); e.c.resetCaches_();
  assert.equal(Math.round(e.c.breakEven_(rich) * 100) / 100, Math.round(300 / 4 * 100) / 100);
  assert.equal(e.c.beRoasOf_(rich), 4);
  // ومنتج تعادله فوق 4 بيفضل برقمه هو: 300 ÷ 59.68
  assert.equal(Math.round(e.c.beRoasOf_(p) * 100) / 100, Math.round(300 / (0.8 * (150 - 75.4)) * 100) / 100);
});

test('أسامي الحسابات من Meta، والاسم اللي اتكتب بالإيد بيفضل', () => {
  const e = env();
  e.c.setupAll();
  const acc = e.ss.getSheetByName('Accounts');
  acc.getRange(3, 3).setValue('حسابي');
  e.c.refreshAccountNames_();
  assert.deepEqual(acc.getRange(2, 3, 4, 1).getValues().map(r => r[0]), ['Chance 26', 'حسابي', 'chance store . egy3', 'TikTok']);
  // الاسم اتغير في Meta: الاسم اللي الشيت كتبه بيتغير معاه، والمكتوب بالإيد لأ (مرة في اليوم)
  e.doc.ACC_NAMES_DAY = '';
  NAMES[A1] = 'Chance 26 New';
  try { e.c.refreshAccountNames_(); } finally { NAMES[A1] = 'Chance 26'; }
  assert.equal(acc.getRange(2, 3).getValue(), 'Chance 26 New');
  assert.equal(acc.getRange(3, 3).getValue(), 'حسابي');
});

/* شيت الأوردرات زي ما Shopify Flow بيكتبه، ومعاه أعمدة فورم الكاش أون ديليفري */
const FLOW_HEAD = ['Order ID', 'Order Number', 'Customer Name', 'Customer Email', 'Total Price', 'Created At', 'UTM Source', 'UTM Medium',
  'UTM Campaign', 'UTM Content', 'UTM Term', 'Attr UTM Source', 'Attr UTM Campaign', 'Attr UTM Content', 'Order Referrer', 'Products', 'Source Name',
  'Attr UTM ID', 'Attr UTM Term'];

test('أوردرات Flow: "(blank)" فاضي، والمصدر من بيانات الفورم، والمنتجات من عمود Products، وعناوين الأعمدة بتتكتب لوحدها', () => {
  const AD = '120256366885940102', probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00';
  const B = '(blank)', flow = (id, hm, total, a, products, src) => ['gid://shopify/Order/' + id, ' #' + id, ' Name', B, total, at(hm), B, B, B, B, B]
    .concat(a, products === undefined ? [] : [products, src || '4655075']);
  const e = env({ orderHead: FLOW_HEAD.slice(0, 11), ads: { [A1]: [adRow(today, AD, 600)] },
    creatives: { [AD]: 'https://chance-cosmetics.com/products/lip-oil' },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]],
    orders: [
      flow(1, '10:00', 434, ['facebook', '120256366878570102', AD, 'Instagram'], 'Lip Oil x1'),
      flow(2, '10:30', 907, ['Black F | CBO', 'Reels | Product Show', 'fb', 'Facebook'], 'Lip Oil x1 | Blush x1'),
      flow(3, '11:00', 1513, [B, B, B, 'Direct(Chancestoreegy)'], 'Blush x1'),
      flow(4, '11:30', 534, ['', '', '', ''], 'Lip Oil x2', 'shopify_draft_order'),
      flow(5, '12:00', 300, []), // صف قديم من قبل تعديل Flow: مفيش ولا عمود من الجديد
    ] });
  e.c.setupAll();
  e.c.liveTick();
  e.c.liveTick();
  assert.deepEqual(e.source.getSheetByName('orders').getRange(1, 1, 1, 19).getValues()[0], FLOW_HEAD);
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  const by = id => raw.find(r => r[0] === 'gid://shopify/Order/' + id);
  assert.deepEqual([1, 2, 3, 4, 5].map(id => by(id)[3]), ['META', 'META', 'DIRECT', 'MANUAL', 'UNKNOWN']);
  assert.equal(by(1)[14], AD);
  assert.equal(by(2)[5], 'Lip Oil');
  const meta = todayRow(e, 'META TOTAL'), grand = todayRow(e, 'GRAND TOTAL');
  assert.deepEqual(meta.slice(2, 6), [600, 2, 300, 2.24], 'META TOTAL من غير أوردر DIRECT (مالوش أثر لإعلان)');
  assert.deepEqual(['MANUAL (DRAFT)', 'DIRECT (مالهاش أثر)', 'NO SOURCE'].map(l => todayRow(e, l)[3]), [1, 1, 1]);
  const labels = e.ss.getSheetByName('Today').getDataRange().getValues().map(r => r[0]);
  assert.deepEqual(labels.slice(labels.indexOf('TIKTOK TOTAL'), labels.indexOf('GRAND TOTAL') + 1),
    ['TIKTOK TOTAL', 'MANUAL (DRAFT)', 'ORGANIC (BIO)', 'ORGANIC (GOOGLE / ChatGPT)', 'DIRECT (مالهاش أثر)', 'NO SOURCE', 'GRAND TOTAL'], 'البايو تحت المانيول، وجوجل تحته، و DIRECT صف لوحده تحت جوجل');
  assert.equal(todayRow(e, 'ORGANIC (BIO)')[3], 0);
  assert.equal(grand[3], 5);
});

test('الكتالوج: Today فيه صف CATALOG واحد بصرفه وأوردراته، وتاب الكتالوج فيه تقسيمه على المنتجات (وإعلان صفحة المنتج اللي عليه كاروسيل كتالوج بيفضل على منتجه)', () => {
  const probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00', B = '(blank)';
  const flow = (id, hm, total, a, products) => ['gid://shopify/Order/' + id, ' #' + id, ' Name', B, total, at(hm), B, B, B, B, B].concat(a, [products, '4655075']);
  const cat = (adId, name, spend, buys) => ({ date_start: today, ad_id: adId, product_id: '5056' + spend + ', ' + name, spend: String(spend),
    actions: buys ? [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: String(buys) }] : [] });
  const e = env({ orderHead: FLOW_HEAD,
    ads: { [A1]: [adRow(today, '111', 600), adRow(today, '222', 400)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil?utm_source=fb', 222: 'https://chance-cosmetics.com/collections/all' },
    shop: { 'lip-oil': { title: 'Lip Oil', handle: 'lip-oil', price: 30000 } },
    // 111 رايح لصفحة Lip Oil و Meta بتقسم جزء من صرفه على منتجات (Product extensions): إعلان Lip Oil، مش كتالوج.
    catalog: { [A1]: [cat('222', 'Lip Oil', 150, 1), cat('222', 'Blush - Pink', 200), cat('222', 'Satin Collection', 30), cat('222', 'Mascara', 0.5),
      cat('111', 'Lip Oil', 90), cat('111', 'Mascara', 20)] },
    activeAds: { [A1]: ['111', '222'] },
    orders: [ // UTM بالأسامي: Source = اسم الكامبين، Campaign = اسم الإعلان
      flow(1, '10:00', 300, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Lip Oil x1 | Blush x2'),
      flow(2, '10:30', 250, ['Camp', 'Ad 222', 'ig', 'Instagram'], 'Blush x1'),
    ] });
  e.c.setupAll();
  // الدومين مكتوب بـ https و / زي الشيت الحقيقي
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('https://www.chance-cosmetics.com/');
  e.c.liveTick();
  e.c.liveTick();
  const products = e.ss.getSheetByName('Products').getDataRange().getValues().slice(1);
  assert.deepEqual(products.map(r => [r[0], r[2], r[5]]), [['Lip Oil', 'lip-oil', 300]]);
  const map = e.ss.getSheetByName('Ad Map').getDataRange().getValues().slice(1);
  assert.equal(map.find(r => r[0] === '111')[9], 'LINK');
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  assert.deepEqual(raw.map(r => r[14]).sort(), ['111', '222'], 'الأوردر اتربط بالإعلان من اسم الكامبين والإعلان');

  const between = (v, col, from, to) => { const i = v.findIndex(r => r[col] === from); return v.slice(i + 1, v.findIndex((r, j) => j > i && r[col] === to) + 1); };
  const v = e.ss.getSheetByName('Today').getDataRange().getValues();
  // Today: قطع أوردرات الكتالوج كلها في صف واحد، والباقي كل قطعة على منتجها (Blush مالوش سعر: المبيعات بالقطع)
  assert.deepEqual(between(v, 8, 'PRODUCT', 'TOTAL').filter(r => r[8] !== '').map(r => r.slice(8, 15)), [
    ['CATALOG (كل إعلانات الكتالوج)', 1, '', 250, '', 250, ''],
    ['Blush', 2, '', 200, '', 200, ''],
    ['Lip Oil', 1, '', 100, '', 100, ''],
    ['TOTAL', 4, 2, 550, 1000, 275, 0.55],
  ]);
  const t = e.ss.getSheetByName('الكتالوج').getDataRange().getValues();
  // تاب الكتالوج: كل كامبين، وأوردراتها رايحة على أنهي منتجات. الأوردر بيتعد مرة واحدة، على منتج الإعلان لو فيه.
  assert.deepEqual(between(t, 7, 'CAMPAIGN', 'TOTAL').map(r => r.slice(7, 13)), [
    ['Camp', 'Lip Oil / CATALOG (كل إعلانات الكتالوج)', 2, 2, 'Lip Oil + Blush', 1],
    ['', '', '', '', 'Blush', 1],
    ['TOTAL', '', '', 2, '', 2],
  ]);
  assert.ok(t.some(r => /^CAMPAIGNS — THIS MONTH/.test(String(r[7]))));
  assert.deepEqual(between(t, 0, 'PRODUCT', 'TOTAL CATALOG').map(r => r.slice(0, 6)), [
    ['Blush', 1, 200, 200, 1.25, 0],
    ['Lip Oil', 0, 150, '', 0, 1],
    ['Satin Collection', 0, 30, '', 0, 0],
    ['منتجات تانية من الكتالوج (صرف صغير)', 0, 0.5, '', 0, 0],
    ['صرف Meta ماقسمتهوش على منتجات', 0, 19.5, '', 0, ''],
    ['TOTAL CATALOG', 1, 400, 400, 0.63, 1],
  ]);
  assert.match(String(t[0][0]), /^CATALOG — TODAY/);
  assert.ok(t.some(r => /^CATALOG — THIS MONTH/.test(String(r[0]))));
  const log = e.ss.getSheetByName('Daily Log').getDataRange().getValues().slice(1).filter(r => r[1] === 'META');
  assert.deepEqual(log.filter(r => r[3] > 0).map(r => [r[2], r[3]]).sort(), [['CATALOG (كل إعلانات الكتالوج)', 400], ['Lip Oil', 600]],
    'صرف إعلان صفحة Lip Oil كله على Lip Oil');
  assert.ok(/✓/.test(e.ss.getSheetByName('Health').getDataRange().getValues().find(r => r[0] === 'صرف الكتالوج')[1]), 'Health: صرف الكتالوج ✓');
});

/* شيت المشتريات: شيت لوحده بيتعمل من 🛒، والسلايسر الوهمي بيسجل الرينج */
function purchBookFake(e) {
  const made = [];
  const book = name => {
    const b = new FakeSpreadsheet(name);
    b.getUrl = () => 'https://docs.google.com/spreadsheets/d/' + b.getId() + 'xxxxxxxxxxxxxxxxxxxx/edit';
    b.insertSheet('Sheet1');
    b.sheets.forEach(s => { s.getSlicers = () => s.slicers || []; });
    const ins = b.insertSheet.bind(b);
    b.insertSheet = (n, i) => {
      const s = ins(n, i);
      s.getSlicers = () => s.slicers || [];
      s.insertSlicer = (range, row, col) => { const sl = { range, row, col, setRange: r => { sl.range = r; }, setTitle: t => { sl.title = t; }, setColumnFilterCriteria: (c, f) => { sl.col0 = c; } };
        (s.slicers = s.slicers || []).push(sl); return sl; };
      return s;
    };
    made.push(b);
    return b;
  };
  const orig = e.c.SpreadsheetApp.openById;
  e.c.SpreadsheetApp.create = name => book(name);
  e.c.SpreadsheetApp.openById = id => { const b = made.find(x => id.indexOf(x.getId()) === 0); return b || orig(id); };
  return made;
}

test('شيت المشتريات: 🛒 بيعمله، والكامبينز على منتجات دايركت بس (من غير الكتالوج)، والأكثر مبيعًا بالقطع وصرفه دايركت + كتالوج', () => {
  const probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00', B = '(blank)';
  const flow = (id, hm, total, a, products) => ['gid://shopify/Order/' + id, ' #' + id, ' Name', B, total, at(hm), B, B, B, B, B].concat(a, [products, '4655075']);
  const cat = (adId, name, spend) => ({ date_start: today, ad_id: adId, product_id: '5056' + spend + ', ' + name, spend: String(spend), actions: [] });
  const e = env({ orderHead: FLOW_HEAD,
    ads: { [A1]: [adRow(today, '111', 600), adRow(today, '222', 400)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil?utm_source=fb', 222: 'https://chance-cosmetics.com/collections/all' },
    shop: { 'lip-oil': { title: 'Lip Oil', handle: 'lip-oil', price: 30000 } },
    catalog: { [A1]: [cat('222', 'Lip Oil', 150), cat('222', 'Blush - Pink', 200), cat('222', 'Satin Collection', 30), cat('222', 'Lip Oil - Red', 3)] },
    activeAds: { [A1]: ['111', '222'] },
    orders: [
      flow(1, '10:00', 300, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Lip Oil x1 | Blush x2'),
      flow(2, '10:30', 250, ['Camp', 'Ad 222', 'ig', 'Instagram'], 'Blush x1'),
      flow(3, '11:00', 900, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Lip Oil x3'),
    ] });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = () => st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys().indexOf('business.store_domains') + 1, 2).setValue('https://www.chance-cosmetics.com/');
  assert.ok(keys().includes('purchasing.sheet_url'), 'خانة لينك شيت المشتريات في Settings');
  e.c.liveTick(); e.c.liveTick();
  e.c.orderStatus_ = id => (String(id).split('/').pop() === '3' ? { code: 'C', revenue: null } : null); // الأوردر 3 اتلغى
  const made = purchBookFake(e);
  // من غير لينك: 🔄 مابيعملش حاجة
  assert.equal(e.c.purchasingSync_(), null);
  assert.equal(made.length, 0);
  e.c.purchasingNow();
  assert.equal(made.length, 1, '🛒 عمل الشيت');
  assert.match(e.alerts.pop(), /اتعمل شيت المشتريات ✅[\s\S]*Share/);
  assert.match(String(st.getRange(keys().indexOf('purchasing.sheet_url') + 1, 2).getValue()), /^https:\/\/docs\.google\.com\/spreadsheets\/d\//, 'اللينك اتكتب في Settings');
  const book = made[0], rows = n => book.getSheetByName(n).getDataRange().getValues();
  assert.deepEqual(book.getSheets().map(s => s.getName()), ['الكامبينز', 'الأكثر مبيعًا', 'الألوان', 'بيانات الألوان'], 'Sheet1 بقى الكامبينز');
  const c = rows('الكامبينز');
  assert.match(String(c[0][0]), /^الكامبينز على منتجات دايركت — /);
  assert.deepEqual(c[2], ['الحالة دلوقتي', 'الكامبين', 'المنتج', 'الإعلانات الشغالة (لينك المعاينة)', 'لينك المنتج على شوبيفاي', 'الصرف الشهر ده', 'الأوردرات (أكيد + تقديري)', 'ROAS', 'الستوك المتوفر', 'عدد الألوان الناقصة']);
  // إعلان 222 كتالوج: مش هنا. الأوردر 3 اتلغى: مش محسوب.
  assert.deepEqual(c.slice(3), [
    ['شغالة 🟢', 'Camp', 'Lip Oil', 'Ad 111', 'https://chance-cosmetics.com/products/lip-oil', 600, 1, 0.5, '', ''],
    ['TOTAL', '1 كامبين', '', '', '', 600, 1, 0.5, '', '']]);
  // اسم الإعلان الشغال لينك بيفتح معاينته (إعلان 222 كتالوج: مش هنا)
  assert.deepEqual(book.getSheetByName('الكامبينز').attr(4, 4).rich.links, [[0, 6, 'https://fb.me/p111']]);
  assert.equal(book.getSheetByName('الكامبينز').attr(4, 4).wr, true);
  const t = rows('الأكثر مبيعًا');
  assert.deepEqual(t[2].slice(2, 5), ['القطع المتباعة الشهر ده', 'منها من الإعلانات', 'منها أورجانيك']);
  // Lip Oil عليه سعر و Blush لا: الأوردر 1 بيتقسم بالقطع. الصرف: Lip Oil 600 دايركت + 153 كتالوج (ومعاه الـ 3 الصغيرين من Lip Oil - Red، اتقروا
  // من Meta للشهر كله)، Blush 200 كتالوج. قطعتين Blush جم من إعلان Lip Oil: من إعلانات تانية. القطعة اللي من الكتالوج من إعلاناتها.
  // ROAS الإعلانات = مبيعات القطع اللي جت من إعلانات المنتج ÷ الصرف. Satin Collection مش منتج، وصرف Meta اللي ماتقسمش: تحت TOTAL.
  assert.deepEqual(t.slice(3), [
    [1, 'Blush', 3, 3, 0, 450, 200, 1.25, '', ''],
    [2, 'Lip Oil', 1, 1, 0, 100, 753, 0.13, '', ''],
    ['', 'TOTAL', 4, 4, 0, 550, 953, 0.37, '', ''],
    ['', 'صرف مش على المنتجات دي (هوم، كوليكشن، براند، مسجات، منتجات مااتباعتش)', '', '', '', '', 47, '', '', '']]);
  assert.match(String(t[1][0]), /نصيبه من الكتالوج \(من Meta\)/);
  // الكامبين اتقفلت: لسه ظاهرة (صرفت الشهر ده)، رمادي
  e.doc.ACTIVE_CAMPAIGNS = '{}';
  e.c.purchasingSync_();
  assert.equal(rows('الكامبينز')[3][0], 'مقفولة');
  assert.equal(book.getSheetByName('الكامبينز').attr(4, 2).fc, '#6b7280');
  assert.match(e.doc.STATUS_PURCH, /✓ 1 كامبين، 2 منتج/);
});

test('شيت المشتريات: تاب الألوان، كل ألوان المنتج اللي اتباع الشهر ده من الأكتر للأقل والستوك، وخانة بحث باسم المنتج (أو أكتر) بتفضل زي ما هي', () => {
  const probe = env(), today = probe.c.todayKey_();
  const variant = (id, handle, product, title, qty) => ({ id: 'gid://shopify/ProductVariant/' + id, title, inventoryQuantity: qty, product: { handle, title: product } });
  const variants = [variant(11, 'lip-oil', 'Lip Oil', 'Red', 2), variant(12, 'lip-oil', 'Lip Oil', 'Pink', 15), variant(13, 'lip-oil', 'Lip Oil', 'Nude', 0),
    variant(21, 'blush', 'Blush', 'Default Title', 1), variant(31, 'brush', 'Brush', 'Default Title', 9)];
  const line = (title, qty, v) => ({ title, quantity: qty, currentQuantity: qty, variant: { id: 'gid://shopify/ProductVariant/' + v } });
  const order = (id, lines, x) => Object.assign({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T08:00:00Z', sourceName: 'web',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [], lineItems: { nodes: lines }, customerJourneySummary: { lastVisit: null } }, x || {});
  const created = [order(1, [line('Lip Oil', 3, 11), line('Lip Oil', 5, 12)]), order(2, [line('Lip Oil', 3, 11)]), order(3, [line('Blush', 1, 21)]),
    order(4, [line('Lip Oil', 9, 13)])];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  fakeShopify(e, [], { created, variants });
  e.c.orderStatus_ = id => (String(id).split('/').pop() === '4' ? { code: 'R', revenue: null } : null); // الأوردر 4 رجع
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick(); e.c.liveTick();
  const made = purchBookFake(e);
  e.c.purchasingNow();
  const book = made[0], sh = book.getSheetByName('الألوان'), ds = book.getSheetByName('بيانات الألوان'), v = () => sh.getDataRange().getValues();
  // الصفوف في تاب مخفي: Lip Oil (11 قطعة) قبل Blush. Nude مااتباعش (أوردره رجع) بس ظاهر في الآخر. Brush مااتباعش خالص: مش ظاهر.
  assert.equal(ds.isSheetHidden(), true, 'تاب البيانات مخفي');
  assert.deepEqual(ds.getDataRange().getValues(), [['المنتج', 'اللون / النوع', 'القطع', 'الستوك'],
    ['Lip Oil', 'Red', 6, 2], ['Lip Oil', 'Pink', 5, 15], ['Lip Oil', 'Nude', 0, 0], ['Blush', '— (نوع واحد)', 1, 1]]);
  // خانة البحث فوق الجدول، والجدول معادلة FILTER على اللي مكتوب فيها
  assert.deepEqual(v()[2], ['🔎 اكتب اسم المنتج:', '', '', 'مثال: concealer, lip']);
  assert.deepEqual(v()[3], ['المنتج', 'اللون / النوع', 'القطع المتباعة الشهر ده', 'الستوك دلوقتي']);
  assert.ok((sh.merges || []).some(m => m.join() === '3,2,1,2'), 'خانة البحث B3:C3');
  assert.equal(sh.getRange(5, 1).getFormula(), "=IF(LEN(TRIM($B$3))=0, FILTER('بيانات الألوان'!A2:D5, 'بيانات الألوان'!A2:A5<>\"\"), " +
    "IFERROR(FILTER('بيانات الألوان'!A2:D5, BYROW('بيانات الألوان'!A2:A5, LAMBDA(x, SUMPRODUCT((TRIM(SPLIT($B$3, \",،\" & CHAR(10)))<>\"\")*" +
    "ISNUMBER(SEARCH(TRIM(SPLIT($B$3, \",،\" & CHAR(10))), x)))>0))), \"مفيش منتج بالاسم ده: اكتب جزء من الاسم بس، أو امسح الخانة\"))");
  assert.equal(sh.cfRules.length, 1, 'الستوك صفر أحمر (تنسيق شرطي)');
  // الأكثر مبيعًا: الستوك المتوفر = كل ألوان المنتج دلوقتي (Lip Oil: 2 + 15 + 0)
  assert.deepEqual(book.getSheetByName('الأكثر مبيعًا').getDataRange().getValues().slice(3, 5).map(r => [r[1], r[8]]), [['Lip Oil', 17], ['Blush', 1]]);
  assert.equal(sh.cfRules[0].map(x => x[0]).join(), 'whenFormulaSatisfied,setFontColor,setRanges');
  // اللي اتكتب في خانة البحث بيفضل بعد التحديث، وسلايسر النسخة القديمة بيتشال
  sh.getRange(3, 2).setValue('lip, blush');
  sh.slicers = [{ remove: () => { sh.slicers = []; } }];
  e.c.purchasingSync_();
  assert.equal(sh.getRange(3, 2).getValue(), 'lip, blush');
  assert.equal(sh.slicers.length, 0, 'السلايسر القديم اتشال');
  assert.equal(book.getSheets().length, 4, 'مااتعملش تاب تاني');
});

test('شيت المشتريات: الستوك المتوفر متلون بيكفي كام يوم (أحمر أقل من 10، أصفر لـ 15، أخضر أكتر)، وعدد الألوان الناقصة 🔴 للون خلص وجاب 10 أوردرات أو أكتر في آخر 3 شهور', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const variant = (id, handle, product, title, qty) => ({ id: 'gid://shopify/ProductVariant/' + id, title, inventoryQuantity: qty, product: { handle, title: product } });
  const variants = [variant(11, 'lip-oil', 'Lip Oil', 'Red', 0), variant(12, 'lip-oil', 'Lip Oil', 'Pink', 0), variant(13, 'lip-oil', 'Lip Oil', 'Nude', 40),
    variant(21, 'blush', 'Blush', 'Default Title', 100), variant(31, 'mask', 'Mask', 'Default Title', 2)];
  const line = (title, qty, v) => ({ title, quantity: qty, currentQuantity: qty, variant: { id: 'gid://shopify/ProductVariant/' + v } });
  let id = 1;
  const order = (day, lines) => ({ id: 'gid://shopify/Order/' + id++, createdAt: day + 'T08:00:00Z', sourceName: 'web',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [], lineItems: { nodes: lines }, customerJourneySummary: { lastVisit: null } });
  const created = [];
  for (let i = 0; i < 10; i++) created.push(order(d(2), [line('Lip Oil', 1, 11)])); // Red: 10 أوردرات وخلص → 🔴
  for (let i = 0; i < 3; i++) created.push(order(d(3), [line('Lip Oil', 1, 12)])); // Pink: 3 أوردرات بس وخلص → مش محسوب
  created.push(order(d(1), [line('Lip Oil', 5, 13), line('Blush', 1, 21)]), order(d(1), [line('Mask', 5, 31)]));
  created.push(order(today, [line('Lip Oil', 1, 13), line('Blush', 1, 21), line('Mask', 1, 31)])); // النهارده: عشان يظهروا في الشهر ده
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  fakeShopify(e, [], { created, variants });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick(); e.c.liveTick();
  const made = purchBookFake(e);
  e.c.purchasingNow();
  const sh = made[0].getSheetByName('الأكثر مبيعًا'), v = sh.getDataRange().getValues();
  assert.deepEqual(v[2].slice(8), ['الستوك المتوفر', 'عدد الألوان الناقصة']);
  const row = n => v.findIndex(r => r[1] === n);
  // Lip Oil: 18 قطعة في آخر 5 أيام = 3.6 في اليوم، والستوك 40 = 11 يوم: أصفر، و 🔴 واحدة (Red)
  assert.deepEqual(v[row('Lip Oil')].slice(8), [40, '🔴']);
  assert.equal(sh.attr(row('Lip Oil') + 1, 9).bg, '#fff2cc');
  // Blush: نوع واحد، 500 يوم: أخضر من غير 🔴. Mask: 5 قطع في 5 أيام والستوك 2 = يومين: أحمر
  assert.deepEqual(v[row('Blush')].slice(8), [100, '']);
  assert.equal(sh.attr(row('Blush') + 1, 9).bg, '#b7e1cd');
  assert.equal(sh.attr(row('Mask') + 1, 9).bg, '#f4c7c3');
  assert.match(String(v[1][0]), /أحمر أقل من 10 أيام، أصفر من 10 لـ 15 يوم، أخضر أكتر/);
});

test('شيت المشتريات: صرف صفحة الباندل بيتقسم على المنتجات اللي جواه (والهدية مابتاخدش صرف ولا مبيعات)، وقطع الباندل من إعلاناته', () => {
  const probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00', B = '(blank)';
  const flow = (id, hm, total, a, products) => ['gid://shopify/Order/' + id, ' #' + id, ' Name', B, total, at(hm), B, B, B, B, B].concat(a, [products, '4655075']);
  const e = env({ orderHead: FLOW_HEAD,
    ads: { [A1]: [adRow(today, '333', 500)] },
    creatives: { 333: 'https://chance-cosmetics.com/products/glow-set' },
    shop: { 'glow-set': { title: 'Glow Set + free Brush', handle: 'glow-set', price: 40000 } },
    activeAds: { [A1]: ['333'] },
    orders: [
      flow(1, '10:00', 400, ['Camp', 'Ad 333', 'fb', 'Facebook'], 'Lip Oil x1 | Brush x1'), // الباندل: Lip Oil و Brush هدية
      flow(2, '11:00', 100, [B, B, B, 'Google'], 'Brush x1'),
    ] });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  e.c.liveTick(); e.c.liveTick();
  // تاب Shopify Orders: الأوردر 1 فيه الباندل
  const src = require('fs').readFileSync(require('path').join(__dirname, '../ads-sheet/src/32_shopify_orders.gs'), 'utf8');
  const H = JSON.parse(src.match(/HEADERS: (\[[^\]]+\])/)[1].replace(/'/g, '"')), so = e.ss.getSheetByName('Shopify Orders') || e.ss.insertSheet('Shopify Orders'), row = new Array(H.length).fill('');
  so.getRange(1, 1, 1, H.length).setValues([H]);
  row[0] = 'gid://shopify/Order/1'; row[H.indexOf('Bundles')] = '99~Glow Set + free Brush~Lip Oil~Brush';
  so.getRange(2, 1, 1, H.length).setValues([row]);
  e.c.resetCaches_();
  const made = purchBookFake(e);
  e.c.purchasingNow();
  const t = made[0].getSheetByName('الأكثر مبيعًا').getDataRange().getValues();
  // الـ 500 كلهم على Lip Oil (Brush هدية)، والـ 400 كلهم مبيعات Lip Oil. Brush: قطعة من الباندل (من إعلاناته) وقطعة من جوجل.
  assert.deepEqual(t.slice(3), [
    [1, 'Brush', 2, 1, 1, 100, 0, '', '', ''],
    [2, 'Lip Oil', 1, 1, 0, 400, 500, 0.8, '', ''],
    ['', 'TOTAL', 3, 2, 1, 500, 500, 0.8, '', '']]);
});

test('شيت المشتريات: التقديري (من جوه التطبيق من غير إعلان) في أوردرات الإعلانات، والكامبين من UTM ID، وإعلان منتج تاني مش أورجانيك', () => {
  const probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00', B = '(blank)', D = 'Direct(Chancestoreegy)';
  const flow = (id, hm, total, a, products, x) => ['gid://shopify/Order/' + id, ' #' + id, ' Name', B, total, at(hm), B, B, B, B, B].concat(a, [products, '4655075'], x || ['', '', '-']);
  const blush = Object.assign(adRow(today, '333', 100), { campaign_id: 'C2', campaign_name: 'Blush Camp', adset_id: 'S2', adset_name: 'Set 2' });
  const e = env({ orderHead: FLOW_HEAD.concat(['Journey']),
    ads: { [A1]: [adRow(today, '111', 600), blush] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil', 333: 'https://chance-cosmetics.com/products/blush' },
    shop: { 'lip-oil': { title: 'Lip Oil', handle: 'lip-oil', price: 30000 }, blush: { title: 'Blush', handle: 'blush', price: 15000 } },
    activeAds: { [A1]: ['111'] }, // كامبين Blush اتقفلت
    orders: [
      flow(1, '10:00', 300, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Lip Oil x1'), // أكيد: إعلان 111
      flow(2, '10:30', 150, ['facebook', B, B, 'Facebook'], 'Blush x1', ['C2', '', '-']), // أكيد: الكامبين بس (UTM ID)
      flow(3, '11:00', 200, [B, B, B, D], 'Lip Oil x1', ['', '', 'ua=FB']), // تقديري: Lip Oil عليه صرف النهارده
      flow(4, '11:30', 100, [B, B, B, D], 'Serum x1', ['', '', 'ua=IG']), // تقديري: Serum مالوش صرف، بيتقسم على كل اللي صرف
      flow(5, '12:00', 300, [B, B, B, 'Google'], 'Lip Oil x1'), // أورجانيك
      flow(6, '12:30', 450, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Lip Oil x1 | Blush x1'), // Blush جت من إعلان Lip Oil
    ] });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  e.c.liveTick(); e.c.liveTick();
  const made = purchBookFake(e);
  e.c.purchasingNow();
  const rows = n => made[0].getSheetByName(n).getDataRange().getValues();
  // الكامبينز: Lip Oil = 1 + 1 (تقديري كله ليه) + 600/700 من Serum + 1 = 3.9، و Blush = 1 من UTM ID + 100/700 = 1.1. المبيعات معاهم بنفس النصيب.
  assert.deepEqual(rows('الكامبينز').slice(3), [
    ['شغالة 🟢', 'Camp', 'Lip Oil', 'Ad 111', 'https://chance-cosmetics.com/products/lip-oil', 600, 3.9, 1.73, '', ''],
    ['مقفولة', 'Blush Camp', 'Blush', '', 'https://chance-cosmetics.com/products/blush', 100, 1.1, 1.64, '', ''],
    ['TOTAL', '2 كامبين', '', '', '', 700, 5, 1.71, '', '']]);
  // الأكثر مبيعًا: Lip Oil 3 من إعلاناته (منها 1 تقديري) و 1 جوجل. Blush: 1 من كامبينه و 1 من إعلان Lip Oil. Serum: تقديري بس مالوش صرف: من إعلانات تانية.
  const t = rows('الأكثر مبيعًا');
  assert.deepEqual(t.slice(3), [
    [1, 'Lip Oil', 4, 3, 1, 1100, 600, 1.33, '', ''],
    [2, 'Blush', 2, 2, 0, 300, 100, 1.5, '', ''],
    [3, 'Serum', 1, 1, 0, 100, 0, '', '', ''],
    ['', 'TOTAL', 7, 6, 1, 1500, 700, 1.36, '', '']]);
  assert.match(String(t[1][0]), /من الإعلانات = الأكيد \+ التقديري \(1 قطعة الشهر ده\) \+ اللي جه من إعلانات تانية/);
});

test('صرف الكتالوج بيتسحب على 7 أيام في المرة، ولو Meta قالت فترة أصغر بيتقسم لحد يوم واحد', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const e = env({ ads: { [A1]: [adRow(today, '222', 100)] } });
  e.c.setupAll();
  const ranges = [], old = e.c.metaAll_;
  e.c.metaAll_ = (path, params) => {
    if (!/breakdowns/.test(JSON.stringify(params || {}))) return old(path, params);
    const r = JSON.parse(params.time_range);
    ranges.push(r.since + '>' + r.until);
    if (r.since !== r.until && r.since < d(13)) throw new Error('Meta code 100: Please try a smaller date range');
    return [{ date_start: r.until, ad_id: '222', product_id: '1, Lip Oil', spend: '10', actions: [] }];
  };
  const rows = e.c.fetchMetaCatalog_(d(15), d(0));
  assert.deepEqual(ranges.slice(0, 1), [d(15) + '>' + d(9)], 'أول 7 أيام');
  assert.ok(ranges.indexOf(d(15) + '>' + d(15)) >= 0, 'اتقسم لحد يوم واحد');
  assert.ok(ranges.indexOf(d(8) + '>' + d(2)) >= 0 && ranges.indexOf(d(1) + '>' + d(0)) >= 0);
  assert.ok(rows.length >= 3);
});

test('صرف الكتالوج: ألوان المنتج الواحد (أكتر من product ID بنفس الاسم) بتتجمع ومابيضيعش منها حاجة (1.142.0)', () => {
  const probe = env(), today = probe.c.todayKey_();
  const e = env({ ads: { [A1]: [adRow(today, '222', 100)] } });
  e.c.setupAll();
  const old = e.c.metaAll_;
  e.c.metaAll_ = (path, params) => {
    if (!/breakdowns/.test(JSON.stringify(params || {}))) return old(path, params);
    return [
      { date_start: today, ad_id: '222', product_id: '1, Lip Oil', spend: '40', actions: [] },
      { date_start: today, ad_id: '222', product_id: '2, Lip Oil', spend: '25', actions: [] },
      { date_start: today, ad_id: '222', product_id: '3, Lip Oil', spend: '3', actions: [] },
      { date_start: today, ad_id: '222', product_id: '4, Blush', spend: '2', actions: [] },
      { date_start: today, ad_id: '222', product_id: '5, Serum', spend: '1.5', actions: [] }];
  };
  const rows = e.c.fetchMetaCatalog_(today, today).filter(r => r[2] === A1); // كل حساب بيرجع نفس الصفوف هنا
  const lip = rows.filter(r => r[4] === 'Lip Oil');
  assert.equal(lip.length, 1, 'صف واحد للمنتج');
  assert.equal(lip[0][5], 68, 'الألوان التلاتة مع بعض');
  const other = rows.find(r => r[4] === 'منتجات تانية من الكتالوج (صرف صغير)');
  assert.equal(other[5], 3.5, 'الصغير لكل منتج بعد التجميع');
  assert.equal(rows.reduce((t, r) => t + r[5], 0), 71.5, 'كل الصرف موجود');
});

test('أيام ناقصة في الصرف بتتسحب لوحدها، والتحديث التلقائي بيتشغل لو مش شغال', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const e = env({ ads: { [A1]: [adRow(d(12), '111', 100), adRow(today, '111', 50)] } });
  e.c.setupAll();
  e.c.fullSync_(14); // زي أول سحب قديم: أيام لحد قبل 12 يوم بس
  const acc = e.ss.getSheetByName('Account Raw');
  e.c.writeRows_(acc, acc.getDataRange().getValues().slice(1).filter(r => r[0] === d(12)), 6, [1, 3]);
  delete e.doc.SYNCED_THROUGH;
  e.c.liveTick();
  const names = e.triggers.map(t => t.getHandlerFunction()).sort();
  assert.deepEqual(names, ['backfillStep', 'dailySync', 'fastTick', 'mcToggleEdit', 'todayPickEdit'],
    'Meta متوصلة: الـ ON / OFF في Meta Campaigns ليه تريجر، واختيار كامبينات OFFERS & NEW TESTING في Today كمان، والتحديث السريع كل ساعة');
  const job = JSON.parse(e.doc.BACKFILL);
  // أول مرة: الشهر كله تاني عشان صرف الكتالوج يتقسم، أو من أول يوم ناقص لو قبل كده
  const monthStart = today.slice(0, 8) + '01';
  assert.equal(job.since, monthStart < d(12) ? monthStart : d(12));
  assert.equal(job.until, d(1));
  // بعد كده: من أول يوم ناقص بس
  delete e.doc.BACKFILL; delete e.doc.SYNCED_THROUGH;
  e.c.liveTick();
  assert.equal(JSON.parse(e.doc.BACKFILL).since, d(12));
  e.c.pauseTriggers();
  e.triggers.splice(0, e.triggers.length);
  e.c.liveTick();
  assert.deepEqual(e.triggers.map(t => t.getHandlerFunction()), [], 'اتوقف من المنيو: مايتشغلش لوحده');
});

test('أول سحب: الجزء اللي بيقع كل مرة بيتقسم أيام، وبعدين بيتساب، ومابيقفش السحب', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const e = env({ ads: { [A1]: [adRow(d(3), '111', 100)] } });
  e.c.setupAll();
  e.doc.BACKFILL = JSON.stringify({ units: [[A1, d(4), d(2)]], done: 0, tries: 3, since: d(4), until: d(2) });
  e.c.backfillStep(); // المحاولة الرابعة: الجزء بيتقسم 3 أيام، وبعدين بيكمل عادي
  assert.equal(e.doc.BACKFILL, undefined, 'خلص');
  assert.ok(e.ss.getSheetByName('Ads Raw').getDataRange().getValues().some(r => r[0] === d(3) && r[10] === 100));
  e.doc.BACKFILL = JSON.stringify({ units: [[A1, d(4), d(4)], [A1, d(3), d(3)]], done: 0, tries: 3, since: d(4), until: d(3) });
  e.c.backfillStep(); // يوم واحد بيقع للمرة الرابعة: بيتساب والباقي بيكمل
  assert.equal(e.doc.BACKFILL, undefined);
});

test('أوردرات من كامبين مش في أي حساب متسجل: الشيت بيسأل Meta عن الحساب ويضيفه ويسحب صرفه', () => {
  const probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00', B = '(blank)';
  const A4 = '555000111222333', CAMP = '120256366878570102';
  const e = env({ orderHead: FLOW_HEAD, names: Object.assign({}, NAMES, { [A4]: 'Chance New' }),
    objects: { [CAMP]: { id: CAMP, account_id: A4 } },
    orders: [['gid://shopify/Order/9', ' #9', ' N', B, 434, at('10:00'), B, B, B, B, B, 'facebook', CAMP, '120256366885940102', 'Instagram', 'Lip Oil x1', '4655075']] });
  e.c.setupAll();
  e.c.liveTick();
  const acc = e.ss.getSheetByName('Accounts').getDataRange().getValues().slice(1);
  assert.ok(acc.some(r => r[0] === 'META' && r[1] === A4 && r[2] === 'Chance New' && r[4] === true));
  assert.ok(JSON.parse(e.doc.BACKFILL).units.every(u => u[0] === A4), 'صرف الحساب الجديد بيتسحب من أول يوم الشيت عنده صرف');
  assert.match(e.c.getStatus_('ACC_DISCOVER'), /اتضاف 555000111222333/);
});

test('أوردرات من حساب Meta مش معانا: صف لوحدها برا META TOTAL، وعمود ORDERS بيعد كل أوردر مرة واحدة', () => {
  const probe = env(), today = probe.c.todayKey_(), at = hm => ' ' + today + 'T' + hm + ':00+03:00', B = '(blank)';
  const flow = (id, hm, total, a, products) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, at(hm), B, B, B, B, B].concat(a, [products, '4655075']);
  const e = env({ orderHead: FLOW_HEAD,
    ads: { [A1]: [adRow(today, '111', 600)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil' },
    shop: { 'lip-oil': { title: 'Lip Oil', handle: 'lip-oil', price: 30000 } },
    orders: [
      flow(1, '10:00', 300, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Lip Oil x1'),
      flow(2, '10:30', 900, ['Camp', 'Ad 111', 'fb', 'Facebook'], 'Blush x1 | Mascara x2 | Primer x1 | Blush x1'),
      flow(3, '11:00', 400, ['facebook', '120256366878570102', '120256366885940102', 'Instagram'], 'Marshmallow x2'),
    ] });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  e.c.liveTick();
  e.c.liveTick();
  const v = e.ss.getSheetByName('Today').getDataRange().getValues(), row = l => v.find(r => r[0] === l);
  assert.deepEqual(row('META TOTAL').slice(2, 4), [600, 2], 'META TOTAL من غير أوردر الحساب التاني');
  assert.deepEqual(row('META (حساب مش معانا)').slice(1, 4), ['مش داخل في التوتال: Marshmallow', '', 1]);
  assert.equal(row('GRAND TOTAL')[3], 2, 'أوردرات الحساب التاني برا GRAND TOTAL');
  const i = v.findIndex(r => r[8] === 'PRODUCT');
  // أوردر 2 جه من إعلان Lip Oil ومافيهوش Lip Oil: كل قطعة على منتجها
  assert.deepEqual(prodRows(v, i).map(r => r.slice(8, 15)), [
    ['Blush', 2, '', 360, '', 360, ''], ['Mascara', 2, '', 360, '', 360, ''], ['Lip Oil', 1, '', 300, '', 300, ''],
    ['Primer', 1, '', 180, '', 180, ''], ['TOTAL', 6, 2, 1200, 600, 600, 2]]);
  const t = e.ss.getSheetByName('الكتالوج').getDataRange().getValues(), j = t.findIndex(r => r[7] === 'CAMPAIGN');
  assert.deepEqual(t.slice(j + 1, j + 4).map(r => [r[7], r[10], r[11], r[12]]), [
    ['Camp', 2, 'Lip Oil', 1],
    ['', '', 'Blush + منتجين تانيين', 1], // مفيش Lip Oil في الأوردر: على المنتج اللي فيه قطع أكتر
    ['TOTAL', 2, '', 2],
  ]);
});

test('التحديث التلقائي مابيشتغلش فوق تحديث تاني لسه شغال، وزرار 🔄 بيكمّل', () => {
  const e = env();
  e.c.setupAll();
  e.doc.LIVE_AT = String(Date.now() - 60000);
  e.c.liveTick(); // من التريجر
  assert.doesNotMatch(e.c.getStatus_('LIVE'), /OK|اتأجل/, 'اتساب للتحديث اللي شغال');
  e.c.liveTick(true); // من الزرار
  assert.match(e.c.getStatus_('LIVE'), /✓ OK/);
  assert.equal(e.doc.LIVE_AT, undefined, 'العلامة بتتشال بعد ما يخلص');
});

test('كل 5 دقايق: الكروت وجدول الحسابات بس بيتحدثوا في Today، وباقي التاب زي ما هو', () => {
  const probe = env(), today = probe.c.todayKey_(), iso = hm => today + 'T' + hm + ':00+03:00';
  const ads = { [A1]: [adRow(today, '111', 600)], [A2]: [adRow(today, '333', 100)] };
  const e = env({ ads, orders: [['#1001', iso('10:00'), 'Lip Oil x1', 300, '01001234567', 'Cairo', 'fb', 'Camp', '']] });
  e.c.setupAll();
  e.c.liveTick();
  setCfg(e, 'sync.fast_off_hours', '0-0'); // كل 5 دقايق طول اليوم، مهما كانت الساعة وقت التيست
  assert.ok(e.triggers.map(t => t.getHandlerFunction()).includes('fastTick'), 'التريجر بتاع كل ساعة اتعمل (1.122.0)');
  const tab = e.ss.getSheetByName('Today'), status = () => e.c.getStatus_('TODAY_FAST');
  const before = status();
  // لسه متحدث من أقل من 3 دقايق (التحديث اللي كل 15 دقيقة): مفيش حاجة
  e.c.todayTick();
  assert.equal(status(), before, 'الأرقام لسه جديدة');
  // صرف وأوردر جداد، وعلامات برا الجدول عشان نتأكد إنها ماتكتبش
  ads[A1][0].spend = '650';
  e.source.getSheetByName('orders').appendRow(['#1002', iso('11:00'), 'Lip Oil x1', 300, '01001234568', 'Giza', 'facebook', 'Camp', '']);
  const grand = tab.getDataRange().getValues().findIndex(r => r[0] === 'GRAND TOTAL') + 1;
  tab.getRange(1, 9).setValue('MARK RIGHT'); tab.getRange(grand + 2, 1).setValue('MARK UNDER'); tab.getRange(2, 3).setValue('MARK CARD');
  e.doc.TODAY_TOP_AT = String(Date.now() - 4 * 60000);
  e.c.todayTick();
  assert.match(status(), /✓ \d+ث — أوردرات \d+ث، صرف \d+ث، كروت \d+ث، رسم \d+ث$/);
  assert.equal(todayRow(e, 'Chance 26', 2)[2], 650, 'صرف الحساب اتحدث');
  assert.deepEqual(todayRow(e, 'META TOTAL').slice(2, 4), [750, 2], 'والأوردر الجديد في META TOTAL');
  assert.equal(todayRow(e, 'GRAND TOTAL')[3], 2);
  assert.deepEqual([tab.getRange(1, 9).getValue(), tab.getRange(grand + 2, 1).getValue(), tab.getRange(2, 3).getValue()],
    ['MARK RIGHT', 'MARK UNDER', 'MARK CARD'], 'اللي برا الكروت وجدول الحسابات ماتكتبش');
  assert.equal(e.doc.LIVE_AT, undefined, 'العلامة بتتشال بعد ما يخلص');
  assert.ok(Date.now() - Number(e.doc.TODAY_TOP_AT) < 60000);
  // شكل الجدول اتغير عن آخر رسمة كاملة (حساب جديد، صف جديد، يوم جديد): التاب كله بيترسم
  e.doc.TODAY_TOP_SHAPE = 'x'; e.doc.TODAY_TOP_AT = '0';
  e.c.todayTick();
  assert.match(status(), /✓ \d+ث \(اترسم Today كله\)/);
  assert.notEqual(tab.getRange(1, 9).getValue(), 'MARK RIGHT', 'التاب كله اترسم');
  assert.notEqual(e.doc.TODAY_TOP_SHAPE, 'x', 'والشكل الجديد اتحفظ');
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /التحديث السريع ⚡ \(كل ساعة\)/);
});

test('تحديث الـ 5 دقايق بيستنى التحديث اللي شغال، واللي كل 15 دقيقة و Actions بيستنوه بدل ما يسيبوا دورهم', () => {
  const e = env();
  e.c.setupAll();
  e.c.liveTick();
  setCfg(e, 'sync.fast_off_hours', '0-0');
  const status = () => e.c.getStatus_('TODAY_FAST'), live = () => e.c.getStatus_('LIVE');
  // تحديث تاني شغال ومابيخلصش: الـ 5 دقايق بيستنى شوية وبعدين بيسيب دوره
  e.doc.TODAY_TOP_AT = '0';
  e.doc.LIVE_AT = String(Date.now() - 60000);
  let waits = 0;
  e.c.Utilities.sleep = () => { waits++; };
  const before = status();
  e.c.todayTick();
  assert.equal(status(), before, 'ماشتغلش فوق التحديث التاني');
  assert.equal(waits, 9, 'استنى الأول (TODAY_FAST.WAIT_STEPS مرة)');
  // التحديث التاني خلص وهو مستني: بيشتغل
  e.c.Utilities.sleep = () => { delete e.doc.LIVE_AT; };
  e.c.todayTick();
  assert.match(status(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  ✓/);
  // اللي كل 15 دقيقة لقى تحديث الـ 5 دقايق شغال: بيستناه ويكمّل
  e.doc.LIVE_AT = e.doc.LIVE_FAST = String(Date.now() - 20000);
  e.c.setStatus_('LIVE', '');
  e.c.liveTick();
  assert.match(live(), /✓ OK/, 'استنى تحديث الـ 5 دقايق وكمّل');
  // ولو مش هو اللي شغال (🔄 مثلًا): بيسيب دوره زي الأول
  e.c.Utilities.sleep = () => {};
  e.doc.LIVE_AT = String(Date.now() - 20000); delete e.doc.LIVE_FAST;
  e.c.setStatus_('LIVE', '');
  e.c.liveTick();
  assert.doesNotMatch(live(), /OK/);
  // Meta Campaigns و Actions و Analysis (من 1.112.0): تحديثهم لوحده ومابيستناش اللي كل 15 دقيقة (التابات بتترسم جوه القفل)
  let drew = 0, mc = 0;
  const draw = e.c.writeAnalysisTab_, drawMc = e.c.writeMetaCamps_;
  e.c.writeAnalysisTab_ = () => { drew++; return draw(); };
  e.c.writeMetaCamps_ = () => { mc++; return drawMc(); };
  e.doc.ANA_AT = '0'; delete e.doc.MCAMP_DRAWN_AT;
  e.c.analysisTick();
  assert.deepEqual([mc, drew], [1, 1], 'تحديث تاني شغال: برضه اترسموا');
  assert.match(e.c.getStatus_('MC_TICK'), /✓ \d+ث — Meta \d+ث، Meta Campaigns \d+ث، Actions و Analysis \d+ث/);
  e.c.analysisTick();
  assert.deepEqual([mc, drew], [1, 1], 'لسه مترسمين: مفيش حاجة');
  e.doc.MCAMP_DRAWN_AT = String(Date.now() - 9 * 60000);
  e.c.analysisTick();
  assert.deepEqual([mc, drew], [2, 1], 'Meta Campaigns كل 10 دقايق، و Actions لما تبقى أقدم من 14 دقيقة');
  // ⏸ بيوقفه، والتشغيل بيرجّعه
  e.c.pauseTriggers();
  assert.ok(!e.triggers.some(t => t.getHandlerFunction() === 'fastTick'));
  e.c.installTriggers();
  assert.equal(e.triggers.filter(t => t.getHandlerFunction() === 'fastTick').length, 1, 'من 1.122.0: التحديث السريع كل ساعة');
  assert.ok(!e.triggers.some(t => ['todayTick', 'liveTick', 'analysisTick'].indexOf(t.getHandlerFunction()) >= 0), 'ومفيش تريجرات كل 5 و 15 دقيقة');
});

test('من 3 الفجر لـ 3 العصر الكروت وجدول الحسابات بيتحدثوا كل 15 دقيقة بس، وباقي اليوم كل 5 دقايق', () => {
  const e = env(), c = e.c, at = hm => c.Utilities.parseDate('2026-12-13 ' + hm, 'Africa/Cairo', 'yyyy-MM-dd HH:mm');
  c.setupAll();
  c.liveTick();
  const off = hm => c.todayFastOff_(at(hm));
  assert.deepEqual(['02:59', '03:00', '09:30', '14:59', '15:00', '23:00'].map(off), [false, true, true, true, false, false], 'الافتراضي 3-15');
  setCfg(e, 'sync.fast_off_hours', '22-6');
  assert.deepEqual(['21:59', '22:00', '05:59', '06:00'].map(off), [false, true, true, false], 'بيعدي نص الليل');
  setCfg(e, 'sync.fast_off_hours', '0-0');
  assert.equal(off('10:00'), false, '0-0: كل 5 دقايق طول اليوم');
  // في الساعات دي التحديث بيشتغل كل 15 دقيقة بس (من 1.120.0 هو بس اللي بيرسمهم)، و Health بتقول كده
  const h = Number(c.Utilities.formatDate(new Date(), 'Africa/Cairo', 'H'));
  setCfg(e, 'sync.fast_off_hours', h + '-' + ((h + 1) % 24));
  e.doc.TODAY_TOP_AT = String(Date.now() - 10 * 60000); // اترسموا من 10 دقايق
  const n = e.requests.length;
  c.todayTick();
  assert.match(c.getStatus_('TODAY_FAST'), /⏸ من \d+-\d+ بيتحدثوا كل 15 دقيقة بس/);
  assert.equal(e.requests.length, n, 'ماقراش حاجة');
  assert.equal(e.doc.LIVE_AT, undefined);
  // عدّى ربع ساعة: بيرسمهم حتى في الساعات دي
  e.doc.TODAY_TOP_AT = String(Date.now() - 15 * 60000);
  c.todayTick();
  assert.match(c.getStatus_('TODAY_FAST'), /✓ \d+ث/, 'رسمهم');
  e.doc.TODAY_TOP_AT = '0';
  setCfg(e, 'sync.fast_off_hours', '0-0');
  c.todayTick();
  assert.match(c.getStatus_('TODAY_FAST'), /✓ \d+ث/, 'وبعد الساعات دي بيرجع يشتغل');
});

test('الأوردرات: التحديث بيقرا الجديد بس من شيت الأوردرات، والقراية الكاملة مرة في اليوم', () => {
  const probe = env(), today = probe.c.todayKey_(), yest = probe.c.shiftKey_(today, -1);
  const iso = (day, m) => day + 'T' + String(10 + Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00+03:00';
  const old = Array.from({ length: 650 }, (_, i) => ['#' + (1000 + i), iso(yest, i % 600), 'Lip Oil x1', 300, '', 'Cairo', 'fb', 'Camp', '']);
  const e = env({ ads: { [A1]: [adRow(today, '111', 600)] }, orders: old });
  e.c.setupAll();
  e.c.liveTick(); // أول مرة: الشيت كله
  const raw = () => e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  assert.equal(raw().length, 650);
  const flow = e.source.getSheetByName('orders');
  flow.getRange(2, 4).setValue(999); // أوردر قديم اتعدل (برا آخر 600 صف)
  flow.appendRow(['#2000', today + 'T09:00:00+03:00', 'Lip Oil x1', 300, '', 'Cairo', 'fb', 'Camp', '']);
  e.c.liveTick();
  assert.equal(raw().length, 651, 'الأوردر الجديد اتضاف');
  assert.equal(raw().find(r => r[0] === '#1000')[7], 300, 'الصفوف القديمة ماتقريتش تاني');
  assert.equal(raw()[0][0], '#2000', 'الأحدث فوق');
  e.c.dailySync(); // مرة في اليوم: الشيت كله
  assert.equal(raw().find(r => r[0] === '#1000')[7], 999);
  assert.equal(raw().length, 651);
});

test('التحديث مابيكتبش تاني حاجة ماتغيرتش، و Today مابيتمسحش', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const e = env({ strictRange: true, ads: { [A1]: [adRow(d(10), '111', 100), adRow(d(5), '111', 200), adRow(today, '111', 600), adRow(today, '222', 50)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil', 222: 'https://chance-cosmetics.com/products/lip-oil' } });
  e.c.setupAll();
  e.c.fullSync_(14);
  e.c.liveTick();
  const w = n => e.ss.getSheetByName(n).writes;
  const before = { today: w('Today'), ads: w('Ads Raw'), map: w('Ad Map') };
  const ads = e.ss.getSheetByName('Ads Raw').getDataRange().getValues();
  assert.equal(ads.length, 5);
  e.c.liveTick();
  assert.ok(w('Today') - before.today <= 1, 'Today: خانة Last Update بس');
  assert.equal(w('Ad Map'), before.map, 'Ad Map ماتغيرش');
  assert.ok(w('Ads Raw') - before.ads <= 2 * 15, 'Ads Raw: صفوف النهارده بس');
  assert.deepEqual(e.ss.getSheetByName('Ads Raw').getDataRange().getValues(), ads, 'الأيام القديمة زي ما هي');
  const v = e.ss.getSheetByName('Today').getDataRange().getValues();
  assert.equal(v.find(r => r[0] === 'META TOTAL')[2], 650);
  const daily = e.ss.getSheetByName('Daily Log').getDataRange().getValues().slice(1);
  assert.deepEqual(daily.map(r => [r[0], r[3]]), [[today, 650], [d(5), 200], [d(10), 100]]);
});

test('الرسم (1.120.0): الصفوف اللي اتغيرت بس، والتنسيق كله مرة في اليوم، والتحديث العادي مابيكتبش الكروت وجدول الحسابات', () => {
  const probe = env(), today = probe.c.todayKey_();
  const ads = { [A1]: [adRow(today, '111', 600)], [A2]: [adRow(today, '333', 100)] };
  const e = env({ ads });
  e.c.setupAll();
  e.c.liveTick();
  const tab = e.ss.getSheetByName('Today'), proto = Object.getPrototypeOf(tab.getRange(1, 1)), log = [];
  const spy = name => { const f = proto[name]; proto[name] = function (x) { if (this.sheet === tab) log.push([name, this.row, this.rows, this.col]); return f.call(this, x); }; return () => { proto[name] = f; }; };
  const undo = ['setValues', 'setBackgrounds', 'setNumberFormats'].map(spy);
  try {
    // 1) صفحة صغيرة على الجنب: الصفوف اللي اتغيرت بس، والتنسيق ماتكتبش تاني
    const g1 = () => { const g = e.c.todayGrid_(); g.width = 4; for (let r = 1; r <= 30; r++) g.set(r, 1, 'row ' + r, { bg: '#eeeeee' }); return g; };
    const sh = e.ss.insertSheet('Grid Test'), sp = Object.getPrototypeOf(sh.getRange(1, 1)), w = [];
    const sv = sp.setValues, sb = sp.setBackgrounds;
    sp.setValues = function (x) { if (this.sheet === sh) w.push(['v', this.row, this.rows]); return sv.call(this, x); };
    sp.setBackgrounds = function (x) { if (this.sheet === sh) w.push(['bg', this.row, this.rows]); return sb.call(this, x); };
    let g = g1();
    assert.equal(e.c.writeGrid_(sh, g), true);
    assert.ok(g.looked, 'أول مرة: كله، بالتنسيق');
    w.length = 0; g = g1();
    assert.equal(e.c.writeGrid_(sh, g), false, 'مفيش حاجة اتغيرت: مفيش كتابة');
    assert.deepEqual(w, []);
    g = g1(); g.set(12, 2, 650);
    w.length = 0;
    assert.equal(e.c.writeGrid_(sh, g), true);
    assert.deepEqual(w, [['v', 12, 1]], 'صف 12 بس، قيم بس من غير التنسيق');
    assert.equal(sh.getRange(12, 2).getValue(), 650);
    assert.ok(!g.looked && !g.restyled);
    g = g1(); g.set(12, 2, 650); g.set(20, 3, 'x', { bg: '#ff0000' });
    w.length = 0;
    e.c.writeGrid_(sh, g);
    assert.deepEqual(w, [['bg', 20, 1], ['v', 20, 1]], 'صف اتغير لونه: تنسيقه وقيمه هو بس');
    assert.ok(g.restyled && !g.looked);
    // يوم جديد: الصفحة كلها بالتنسيق تاني (لو حاجة اتغيرت أو اتحركت بإيد حد)
    const st = e.c.gridState_('Grid Test'); st.day = '2000-01-01'; e.c.gridStateSave_('Grid Test', JSON.stringify(st));
    g = g1(); g.set(12, 2, 650); g.set(20, 3, 'x', { bg: '#ff0000' });
    w.length = 0;
    e.c.writeGrid_(sh, g);
    assert.deepEqual(w, [['bg', 1, 30], ['v', 1, 30]], 'أول رسمة في اليوم: كله');
    assert.ok(g.looked);
    sp.setValues = sv; sp.setBackgrounds = sb;
    // 2) Today: تحديث الـ 5 دقايق رسم الكروت وجدول الحسابات من شوية، فالتحديث العادي بيسيبهم زي ما هم
    setCfg(e, 'sync.fast_off_hours', '0-0');
    e.doc.TODAY_TOP_AT = '0';
    e.c.todayTick();
    const grand = tab.getDataRange().getValues().findIndex(r => r[0] === 'GRAND TOTAL') + 1;
    tab.getRange(grand, 2).setValue('MARK TOP');
    ads[A1][0].spend = '650';
    log.length = 0;
    e.c.liveTick();
    assert.equal(tab.getRange(grand, 2).getValue(), 'MARK TOP', 'التحديث العادي ماكتبش في جدول الحسابات');
    assert.ok(!log.some(x => x[1] <= grand && x[3] === 1), 'ولا خانة في A:G لحد GRAND TOTAL');
    assert.notEqual(e.c.getStatus_('LIVE'), '');
    // التحديث السريع وقف (مارسمش من أكتر من 70 دقيقة، 1.122.0): التحديث العادي بيرسمهم بداله
    e.doc.TODAY_TOP_AT = String(Date.now() - 71 * 60000);
    e.doc.ADS_TODAY_AT = String(Date.now() - 71 * 60000); // وصرف النهارده اللي قراه من 71 دقيقة
    e.c.liveTick();
    assert.equal(todayRow(e, 'Chance 26', 2)[2], 650, 'التحديث العادي رسم الجدول لما الـ 5 دقايق وقف');
    assert.ok(Date.now() - Number(e.doc.TODAY_TOP_AT) < 60000, 'وعدّها إنه قراه');
  } finally { undo.forEach(f => f()); }
});

test('⚡ التحديث السريع (1.122.0): الأوردرات والصرف وكروت شوبيفاي والفانل والرصيد و Meta Campaigns، من غير الكتالوج، والكل في Today', () => {
  const probe = env(), today = probe.c.todayKey_();
  const rows = [adRow(today, '111', 600)];
  const e = env({ ads: { [A1]: rows }, creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil' } });
  e.c.setupAll();
  e.c.liveTick();
  rows[0].spend = '850';
  e.requests.length = 0;
  let mc = 0;
  const drawMc = e.c.writeMetaCamps_;
  e.c.writeMetaCamps_ = () => { mc++; return drawMc(); };
  e.c.quickRefresh();
  const v = e.ss.getSheetByName('Today').getDataRange().getValues();
  assert.equal(v.find(r => r[0] === 'META TOTAL')[2], 850);
  assert.ok(!e.requests.some(u => /breakdowns=product_id/.test(u)), 'مفيش كتالوج');
  assert.ok(e.requests.some(u => /\/ads\?/.test(u)), 'الإعلانات الشغالة (ON / OFF في Meta Campaigns)');
  assert.ok(e.requests.some(u => /level=account/.test(u) && !/time_increment/.test(u)), 'فانل النهارده لكل أكاونت');
  assert.ok(e.requests.some(u => /funding_source_details|balance/.test(u)), 'رصيد الأكاونتات');
  assert.equal(mc, 1, 'تاب Meta Campaigns اترسم');
  const msg = e.alerts.pop();
  assert.match(msg, /اتحدث في \d+ ثانية ✅/);
  assert.match(msg, /أوردرات \d+ث\n صرف|أوردرات \d+ث\nصرف/);
  assert.match(e.c.getStatus_('FAST'), /✓ \d+ث — أوردرات/);
});

test('أوردرات قبل تعديل Flow: المصدر والمنتجات من ORDER_PATCH', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)';
  const at = ' ' + today + 'T10:00:00+03:00';
  const e = env({ orderHead: FLOW_HEAD, orders: [
    ['gid://shopify/Order/7318352855330', ' #41878', ' N', B, 434, at, B, B, B, B, B, '', '', '', '', '', ''], // صف قديم: الأعمدة الجديدة فاضية
    ['gid://shopify/Order/7318361276706', ' #41880', ' N', B, 500, at, B, B, B, B, B, '', '', '', '', '', ''],
    ['gid://shopify/Order/7318469673250', ' #41885', ' N', B, 900, at, B, B, B, B, B, 'x', '', '', '', 'Lip Oil x1', '4655075'], // عنده بيانات: مايتغيرش
  ] });
  e.c.setupAll();
  e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1), o = id => raw.find(r => r[0] === id);
  assert.deepEqual(o('gid://shopify/Order/7318352855330').slice(3, 6), ['META', 'utm', 'Sheglam Marshmallow Puff Lip Blur Pen']);
  assert.deepEqual(o('gid://shopify/Order/7318361276706').slice(3, 6), ['MANUAL', 'draft_order', 'SHEGLAM Camera On Blurring Setting Powder Balm']);
  assert.equal(o('gid://shopify/Order/7318469673250')[5], 'Lip Oil');
  const v = e.ss.getSheetByName('Today').getDataRange().getValues();
  assert.equal(v.find(r => r[0] === 'META (حساب مش معانا)')[3], 1);
  assert.ok(!v.some(r => r[0] === 'NO SOURCE'));
});

test('لينك البايو أورجانيك أكيد (BIO) تحت المانيول ومش في META TOTAL، و ChatGPT أورجانيك (مع جوجل)', () => {
  const probe = env(), today = probe.c.todayKey_(), at = ' ' + today + 'T10:00:00+03:00', B = '(blank)';
  const row = (id, a, src) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, at, B, B, B, B, B].concat(a, ['Lip Oil x1', src || '4655075']);
  const e = env({ orderHead: FLOW_HEAD, orders: [
    row(1, ['ig', B, 'link_in_bio', 'Instagram']),
    row(2, ['chatgpt.com', B, B, 'Direct(Chancestoreegy)'], 'shopify_draft_order'),
    row(3, ['Camp', 'Ad 1', 'fb', 'Facebook']),
    row(4, ['ig', B, 'link_in_bio', 'Instagram'], 'shopify_draft_order'),
  ] });
  e.c.setupAll();
  e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1), p = id => raw.find(r => r[0] === 'gid://shopify/Order/' + id).slice(3, 5);
  assert.deepEqual(p(1), ['BIO', 'link_in_bio']);
  assert.deepEqual(p(2), ['GOOGLE', 'search_ai'], 'utm_source = chatgpt.com: أورجانيك زي جوجل');
  assert.deepEqual(p(3), ['META', 'utm']);
  assert.deepEqual(p(4), ['BIO', 'link_in_bio'], 'البايو قبل الـ Draft');
  const meta = todayRow(e, 'META TOTAL'), bio = todayRow(e, 'ORGANIC (BIO)'), manual = todayRow(e, 'MANUAL (DRAFT)');
  assert.equal(meta[3], 1, 'META TOTAL = أوردر Meta بس، من غير البايو و ChatGPT');
  assert.equal(todayRow(e, 'ORGANIC (GOOGLE / ChatGPT)')[3], 1);
  assert.equal(bio[3], 2);
  assert.equal(manual[3], 0);
  assert.equal(todayRow(e, 'GRAND TOTAL')[3], 4, 'البايو داخل في GRAND TOTAL');
  const labels = e.ss.getSheetByName('Today').getDataRange().getValues().map(r => r[0]);
  assert.equal(labels.indexOf('ORGANIC (BIO)'), labels.indexOf('MANUAL (DRAFT)') + 1, 'صف البايو تحت المانيول على طول');
});

test('جوجل أورجانيك أكيد (GOOGLE) تحت البايو ومش في META TOTAL، والإعلان اللي في الـ UTM يكسب', () => {
  const probe = env(), today = probe.c.todayKey_(), at = ' ' + today + 'T10:00:00+03:00', B = '(blank)';
  const row = (id, a, src) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, at, B, B, B, B, B].concat(a, ['Lip Oil x1', src || '4655075']);
  const e = env({ orderHead: FLOW_HEAD, orders: [
    row(1, [B, B, B, 'Google']),
    row(2, [B, B, B, 'https://www.google.com/'], 'web'),
    row(3, ['Camp', 'Ad 1', 'fb', 'Google']),
    row(4, [B, B, B, 'Google'], 'shopify_draft_order'),
    row(5, ['ig', B, 'link_in_bio', 'Instagram']),
    row(6, [B, B, B, 'Direct(Chancestoreegy)']),
    row(7, [B, B, B, 'https://googleads.g.doubleclick.net/']),
  ] });
  e.c.setupAll();
  e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1), p = id => raw.find(r => r[0] === 'gid://shopify/Order/' + id).slice(3, 5);
  assert.deepEqual(p(1), ['GOOGLE', 'google']);
  assert.deepEqual(p(2), ['GOOGLE', 'google'], 'لينك جوجل كامل');
  assert.deepEqual(p(3), ['META', 'utm'], 'الـ UTM بتاع الإعلان قبل ريفرر جوجل');
  assert.deepEqual(p(4), ['GOOGLE', 'google'], 'جوجل قبل الـ Draft');
  assert.deepEqual(p(5), ['BIO', 'link_in_bio']);
  assert.deepEqual(p(6), ['DIRECT', 'referrer']);
  assert.deepEqual(p(7), ['DIRECT', 'no_utm'], 'doubleclick مش جوجل سيرش');
  const meta = todayRow(e, 'META TOTAL'), google = todayRow(e, 'ORGANIC (GOOGLE / ChatGPT)');
  assert.equal(meta[3], 1, 'META TOTAL = أوردر Meta بس، من غير جوجل والبايو و DIRECT');
  assert.equal(google[3], 3);
  assert.equal(google[1], 'جوجل و ChatGPT: أورجانيك أكيد');
  assert.equal(todayRow(e, 'DIRECT (مالهاش أثر)')[3], 2);
  assert.equal(todayRow(e, 'GRAND TOTAL')[3], 7, 'جوجل داخل في GRAND TOTAL');
  const labels = e.ss.getSheetByName('Today').getDataRange().getValues().map(r => r[0]);
  assert.equal(labels.indexOf('ORGANIC (GOOGLE / ChatGPT)'), labels.indexOf('ORGANIC (BIO)') + 1, 'صف جوجل تحت البايو على طول');
});

test('كامبين اسمها اتغير: الأوردر بيتربط بالإعلان من رقم الـ Ad set (utm_term)', () => {
  const probe = env(), today = probe.c.todayKey_(), at = ' ' + today + 'T10:00:00+03:00', B = '(blank)';
  const ad = (id, set, name, spend) => Object.assign(adRow(today, id, spend, name), { campaign_id: 'C9', campaign_name: 'Scaling | Sheglam page', adset_id: set });
  const e = env({ orderHead: FLOW_HEAD,
    ads: { [A1]: [ad('901', '777000111222333', 'Renamed ad', 300), ad('902', '777000111222333', 'Other', 100), ad('903', '888000111222333', 'New Sales Ad - Copy 3', 50)] },
    creatives: { 901: 'https://chance-cosmetics.com/products/lip-oil', 902: 'https://chance-cosmetics.com/products/lip-oil', 903: 'https://chance-cosmetics.com/products/lip-oil' },
    orders: [
      ['gid://shopify/Order/1', ' #1', ' N', B, 300, at, B, B, B, B, B, 'All Aug | Sheglam page', 'New Sales Ad - Copy 3', 'fb', 'Facebook', 'Lip Oil x1', '4655075', 'C9', '777000111222333'],
      ['gid://shopify/Order/2', ' #2', ' N', B, 300, at, B, B, B, B, B, 'All Aug | Sheglam page', 'New Sales Ad - Copy 3', 'fb', 'Facebook', 'Lip Oil x1', '4655075', 'C9', '888000111222333'],
      ['gid://shopify/Order/3', ' #3', ' N', B, 300, at, B, B, B, B, B, '', '', '', 'Facebook', 'Lip Oil x1', '4655075', '', ''],
    ] });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues(), ad14 = id => raw.find(r => r[0] === 'gid://shopify/Order/' + id)[14];
  assert.equal(raw[0][17], 'Ad set ID (UTM)');
  assert.equal(ad14(1), '901', 'الاسم مش موجود: الإعلان اللي صرف أكتر في الـ Ad set');
  assert.equal(ad14(2), '903', 'اسم الإعلان موجود في الـ Ad set');
  assert.equal(ad14(3), '', 'مفيش UTM خالص');
});

test('Daily Account Funnel: الشهور مجموع، والبيزنس كله الأول، وأوردرات Shopify وعليها CPP و AOV و ROAS', () => {
  const probe = env(), today = probe.c.todayKey_(), p = today.split('-').map(Number);
  const ym = i => new Date(Date.UTC(p[0], p[1] - 1 - i, 1)).toISOString().slice(0, 7);
  const e = env({ ads: { [A1]: [adRow(today, '111', 300), adRow(ym(1) + '-10', '111', 3000), adRow(ym(2) + '-10', '111', 600)],
    [A2]: [adRow(today, '222', 100)] },
    orders: [['#1', today + 'T10:00:00+03:00', 'Lip Oil x1', 500, '', 'Cairo', 'Camp', 'Ad 111', 'fb'],
      ['#2', today + 'T11:00:00+03:00', 'Lip Oil x1', 250, '', 'Cairo', 'Camp', 'Ad 111', 'fb']] });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick(); // التانية: الأوردرات بتتربط بالإعلانات اللي اتسحبت
  e.c.refreshFunnelNow();
  const v = e.ss.getSheetByName('Daily Account Funnel').getDataRange().getValues();
  assert.match(String(v[0][0]), /^DAILY ACCOUNT FUNNEL/);
  assert.deepEqual(v[2].slice(0, 7), ['DATE', 'SPEND', 'SHOPIFY ORDERS', 'CPP', 'AOV', 'SHOPIFY ROAS', 'META ORDERS']);
  const k = v.findIndex(r => r[0] === 'كل الحسابات (البيزنس كله)');
  assert.equal(k, 4, 'البيزنس كله أول قسم تحت البنشمارك');
  assert.deepEqual(v[k + 1].slice(1, 7), [400, 2, 200, 375, 1.875, 4], 'الشهر ده: صرف 400، أوردرين Shopify بـ 750، و 4 مشتريات Meta');
  const i = v.findIndex(r => /4660|Chance 26/.test(String(r[0]))), rows = v.slice(i + 1, i + 7);
  assert.match(rows[0][0], /لحد النهارده/);
  assert.deepEqual(rows[0].slice(1, 7), [300, 2, 150, 375, 2.5, 2]);
  assert.deepEqual([rows[1][1], rows[1][2], rows[1][3], rows[1][6]], [3000, '', '', 2], 'شهر قبل شيت الأوردرات: Shopify فاضي');
  assert.match(rows[4][0], /^آخر 3 شهور/);
  assert.deepEqual([rows[4][1], rows[4][6]], [3600, 4]);
  assert.deepEqual(rows[5].slice(1, 4), [300, 2, 150], 'النهارده');
  // البنشمارك = آخر 3 شهور مع بعض للبيزنس كله (نفس صف "آخر 3 شهور" في قسم البيزنس)، مش أحسن شهر ولا متوسط الشهور
  assert.match(String(v[3][1]), /^آخر 3 شهور /);
  const biz3 = v[k + 5];
  assert.match(String(biz3[0]), /^آخر 3 شهور/);
  assert.deepEqual(v[3].slice(2), biz3.slice(2).map(x => (typeof x === 'number' && x > 0 ? Math.round(x * 10000) / 10000 : '')));
  assert.equal(v[3][3], '', 'CPP: مفيش أوردرات في الشهور اللي فاتت');
  assert.equal(v[3][6], 4, 'META ORDERS: مجموع التلات شهور');
  assert.equal(v[3][7], 1800, 'CPM من مجموع التلات شهور: (3000 + 600) ÷ 2000 ظهور × 1000، مش أقل شهر (600)');
  assert.match(e.c.getStatus_('FUNNEL'), /✓/);
});

test('Daily Account Funnel: المانيول على Chance 26، واللي اتطلب من جوه تطبيق فيسبوك على الأكاونت اللي بيصرف على المنتج، و DIRECT في البيزنس بس، و Meta من غير إعلان بآخر 4 أرقام', () => {
  const probe = env(), today = probe.c.todayKey_(), at = ' ' + today + 'T10:00:00+03:00', B = '(blank)', OLD = '120250000000000297';
  const flow = (id, total, a, products, src, j) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, at, B, B, B, B, B].concat(a, [products, src || '4655075', j || '-']);
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17).concat(['Journey']),
    ads: { [A1]: [adRow(today, '111', 300)], [A2]: [adRow(today, '222', 100)], [A3]: [adRow(today, OLD, 50)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil', 222: 'https://chance-cosmetics.com/products/blush' },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 40, 250],
      ['P3', 'V3', 'Mask', 'Default Title', 'MA', 'mask', 40, 200]],
    orders: [flow(1, 200, [B, B, B, 'Direct(Chancestoreegy)'], 'Blush x1', '', 'ua=FB;fbc=1'), // إعلانات Blush على Golden Era
      flow(2, 300, [B, B, B, 'Direct(Chancestoreegy)'], 'Mask x2 | Lip Oil x1', '', 'ua=IG'), // Mask مالوش صرف: Lip Oil على Chance 26
      flow(3, 400, [B, B, B, 'Direct(Chancestoreegy)'], 'Serum x1', '', 'ua=FB'), // محدش بيصرف على Serum: البيزنس كله بس
      flow(6, 700, [B, B, B, 'Direct(Chancestoreegy)'], 'Blush x1', '', 'ua=web;fbc=1'), // DIRECT (فيسبوك قديم ومن متصفح): البيزنس كله بس
      flow(4, 500, [B, B, B, B], 'Mask x1', 'shopify_draft_order'), // مانيول (مسيجات): Chance 26
      flow(5, 600, ['facebook', '120250999999990297', '120250999999990297', 'Facebook'], 'Mask x1')] }); // كامبين قديمة آخرها 0297: egy3
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  e.c.refreshFunnelNow();
  const v = e.ss.getSheetByName('Daily Account Funnel').getDataRange().getValues();
  const month = re => v[v.findIndex(r => re.test(String(r[0]))) + 1].slice(1, 6).map(x => Math.round(x * 100) / 100);
  assert.deepEqual(month(/^كل الحسابات/), [450, 6, 75, 450, 6]);
  assert.deepEqual(month(/Chance 26/), [300, 2, 150, 400, 2.67], 'Lip Oil من جوه إنستجرام + المانيول');
  assert.deepEqual(month(/Golden Era/), [100, 1, 100, 200, 2]);
  assert.deepEqual(month(/egy3/), [50, 1, 50, 600, 12]);
});

test('أرشيف الأوردرات القديمة: بيدخل Orders Raw ثابت، و Flow بيكسب، والحساب بييجي معاه', () => {
  const probe = env(), today = probe.c.todayKey_(), p = today.split('-').map(Number);
  const ym = i => new Date(Date.UTC(p[0], p[1] - 1 - i, 1)).toISOString().slice(0, 7);
  const old = (n, day, acc, extra) => c => Object.assign({ id: 'gid://shopify/Order/' + n, dt: c.makeDate(day + 'T12:00:00Z'), utms: ['fb', '120247502496020297', '120247502496080297'],
    ids: ['120247502496020297', '120247502496010297'], referrer: 'https://facebook.com/', source: 'web', total: 1000, raw: 'Lip Oil x1', cancelled: false, acc: acc }, extra || {});
  const arch = [old(1, ym(1) + '-01', A1), old(2, ym(1) + '-13', 'OUT'), old(3, ym(1) + '-14', '', { utms: ['ig', 'Lip Oil | CBO | 4/8', 'Ad'], ids: ['', ''] }),
    old(4, ym(1) + '-15', A1, { total: 1 })];
  const e = env({ archive: c => arch.map(f => f(c)), ads: { [A1]: [adRow(today, '111', 300), adRow(ym(1) + '-10', '111', 3000)], [A2]: [adRow(today, '222', 100)] },
    orderHead: FLOW_HEAD, orders: [['gid://shopify/Order/4', ' #4', ' N', '(blank)', 700, ' ' + today + 'T10:00:00+03:00', '(blank)', '(blank)', '(blank)', '(blank)', '(blank)', '', '', '', '', 'Lip Oil x1', '4655075']] });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1), o = n => raw.find(r => r[0] === 'gid://shopify/Order/' + n);
  assert.equal(raw.length, 4, 'التلاتة القدام + أوردر Flow');
  assert.equal(o(1)[2], ym(1) + '-01');
  assert.deepEqual(o(1).slice(3, 6), ['META', 'utm', 'Lip Oil']);
  assert.equal(o(4)[7], 700, 'أوردر في Flow وفي الأرشيف: صف Flow هو اللي بيتحسب');
  assert.equal(o(4)[2], today);
  assert.equal(e.c.outsideMeta_(o(1), new Set()), false, 'كامبين قديمة مش في Ads Raw بس حسابها معانا');
  assert.equal(e.c.outsideMeta_(o(2), new Set()), true, 'حساب مش معانا');
  assert.equal(e.c.outsideMeta_(o(3), new Set()), false, 'من غير IDs');
  e.c.refreshFunnelNow();
  const v = e.ss.getSheetByName('Daily Account Funnel').getDataRange().getValues();
  const i = v.findIndex(r => /Chance 26/.test(String(r[0]))), month1 = v[i + 2];
  assert.deepEqual(month1.slice(1, 5), [3000, 1, 3000, 1000], 'الشهر اللي فات: أوردر الأرشيف بتاع الحساب، و CPP على صرف Meta بتاع الشهر كله');
  assert.ok(Math.abs(month1[5] - 1 / 3) < 0.001, 'ROAS');
  const k = v.findIndex(r => r[0] === 'كل الحسابات (البيزنس كله)');
  assert.ok(k > 0);
  assert.equal(v[k + 1][2], 1, 'الشهر ده: أوردر Flow مش من Meta (DIRECT) داخل في البيزنس كله');
  assert.equal(v[k + 2][2], 2, 'البيزنس كله: أوردرات Meta القديمة (من غير اللي حسابها مش معانا)');
  assert.deepEqual(v[3].slice(2, 4), [2, 1500], 'البنشمارك: آخر 3 شهور مع بعض للبيزنس كله، والأوردرات كل أوردرات شوبيفاي ماعدا الحساب اللي مش معانا');
});

test('ملف الأرشيف الحقيقي بيتقري صح ومافيهوش بيانات عملاء', () => {
  const c = load('ads-sheet'), a = c.archiveOrders_();
  assert.equal(a.length, 12349);
  assert.ok(a.every((o, i) => /^gid:\/\/shopify\/Order\/\d{13}$/.test(o.id) && (!i || o.id > a[i - 1].id)), 'IDs مترتبة ومن غير تكرار');
  assert.ok(a.every(o => o.dt.toISOString() >= '2026-06-30T21:00' && o.dt.toISOString() <= '2026-10-13T09:48'));
  assert.ok(a.every(o => o.total >= 0 && isFinite(o.total)));
  assert.ok(a.filter(o => o.raw).length > 12300, 'المنتجات');
  assert.ok(a.filter(o => o.acc && o.acc !== 'OUT').length > 4000, 'حساب الإعلان من رقم الكامبين');
  assert.equal(c.archiveAccOf_(a[0].id), a[0].acc);
  const text = require('vm').runInContext('ORDER_ARCHIVE_DATA + JSON.stringify(ORDER_ARCHIVE_SRC) + JSON.stringify(ORDER_ARCHIVE_PROD)', c);
  assert.ok(text.length > 400000);
  assert.ok(!/(^|\D)01[0125]\d{8}(\D|$)/.test(text), 'مفيش أرقام تليفونات');
});

test('أوردر Meta من كامبين قديمة لحساب معانا مش META OUT (آخر 4 أرقام في الـ ID)', () => {
  const c = env().c, known = new Set(['120250000000010297', '23860000000000793']);
  const o = (camp, set) => ['x', '', '', 'META', '', '', '', '', '', '', '', 'facebook', camp, '', '', false, camp, set];
  assert.equal(c.outsideMeta_(o('120240000000020297', '120240000000030297'), known), false, 'حساب egy3 بكامبين مش في Ads Raw');
  assert.equal(c.outsideMeta_(o('120256366878570102', '120256366881430102'), known), true, 'الحساب اللي مش معانا');
});

test('PRODUCT PERFORMANCE: أوردرات DIRECT والمانيول (Draft) داخلة في القطع والإجمالي', () => {
  const AD = '120256366885940102', probe = env(), today = probe.c.todayKey_(), at = ' ' + today + 'T10:00:00+03:00', B = '(blank)';
  const flow = (id, a, products) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, at, B, B, B, B, B].concat(a, [products, '4655075']);
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: [adRow(today, AD, 600)] },
    creatives: { [AD]: 'https://chance-cosmetics.com/products/lip-oil' },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 40, 300]],
    orders: [flow(1, ['facebook', '120256366878570102', AD, 'Facebook'], 'Lip Oil x1'),
      flow(2, [B, B, B, 'Direct(Chancestoreegy)'], 'Lip Oil x1'), flow(3, [B, B, B, 'Direct(Chancestoreegy)'], 'Blush x1'),
      flow(4, [B, B, B, B], 'Blush x2').slice(0, 16).concat(['shopify_draft_order'])] });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const v = e.ss.getSheetByName('Today').getDataRange().getValues(), i = v.findIndex(r => /^PRODUCT PERFORMANCE — TODAY/.test(String(r[8])));
  assert.deepEqual(prodRows(v, i + 1).map(r => r.slice(8, 15)), [
    ['Blush', 3, '', 1000, '', 500, ''], ['Lip Oil', 2, '', 1000, '', 500, ''], ['TOTAL', 5, 4, 2000, 600, 500, 3.33]],
    'أوردر Meta + أوردر DIRECT لنفس المنتج، وأوردر Draft داخل');
  const cl = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, today));
  assert.deepEqual([cl['TOTAL SPEND'], cl['TOTAL ORDERS'], cl.ROAS, cl['TOTAL UNITS']], [600, 4, 3.33, 5], 'Closing: كل الأوردرات (Meta و DIRECT والمانيول)، و ROAS عليها');
  const side = () => e.ss.getSheetByName('Closing').getDataRange().getValues().find(r => r[0] === dayLabel(e.c, today)).slice(23, 36);
  assert.deepEqual(side(), [600, 1, 0.83, 600, 1, 0.83, 0, 0, 0, '', 1, 0, 2], 'ROAS BREAKDOWN: Meta في META، والمانيول (Draft) و DIRECT (مالوش أثر) كل واحد لوحده وبره ADS TOTAL');
  e.c.msgAccounts_ = () => new Set([A1]);
  e.c.writeClosing_();
  assert.deepEqual(side(), [0, 1, '', 0, 1, '', 600, 0, 0, '', 1, 0, 2], 'لو A1 حساب المسجات: صرفه بس في MESSAGES، مش في META ولا ADS TOTAL، ومن غير أوردرات ولا رؤاس');
});

test('Actual ROAS: الإلغاء والتأكيد والمرتجع والمتسلم والمبيعات الفعلية، بنفس تقسيمة الفانل', () => {
  const probe = env(), today = probe.c.todayKey_(), p = today.split('-').map(Number);
  const ym = i => new Date(Date.UTC(p[0], p[1] - 1 - i, 1)).toISOString().slice(0, 7);
  const old = (n, day, acc, extra) => c => Object.assign({ id: 'gid://shopify/Order/' + n, dt: c.makeDate(day + 'T12:00:00Z'), utms: ['fb', '120247502496020297', '1'],
    ids: ['120247502496020297', '120247502496010297'], referrer: 'https://facebook.com/', source: 'web', total: 1000, raw: 'Lip Oil x1', cancelled: false, acc: acc }, extra || {});
  const arch = [old(1, ym(1) + '-01', A1), old(2, ym(1) + '-02', 'OUT'), old(3, ym(1) + '-03', '', { utms: ['ig', 'Lip Oil | CBO', 'Ad'], ids: ['', ''] }),
    old(7, ym(1) + '-06', '', { utms: ['ig', 'Lip Oil | CBO', 'Ad'], ids: ['', ''] }),
    old(5, ym(1) + '-04', A1), old(6, ym(1) + '-05', A1, { total: 400 })];
  const e = env({ archive: c => arch.map(f => f(c)), ads: { [A1]: [adRow(today, '111', 300), adRow(ym(1) + '-10', '111', 3000)], [A2]: [adRow(today, '222', 100)] },
    orderHead: FLOW_HEAD, orders: [['gid://shopify/Order/9', ' #9', ' N', '(blank)', 700, ' ' + today + 'T10:00:00+03:00', '(blank)', '(blank)', '(blank)', '(blank)', '(blank)', '', '', '', '', 'Lip Oil x1', '4655075']] });
  const st = { 1: { code: 'D', revenue: null }, 3: { code: 'R', revenue: null }, 5: { code: 'C', revenue: null }, 6: { code: 'D', revenue: 350 }, 7: { code: 'S', revenue: null } };
  e.c.orderStatus_ = id => st[String(id).split('/').pop()] || null;
  e.doc.SHOPIFY_STATUS_DAY = e.c.shiftKey_(today, -1); // حالة الأوردرات مقرية لحد إمبارح، فالشهر اللي فات كله عدّى عليه 7 أيام
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  e.c.refreshFunnelNow();
  const v = e.ss.getSheetByName('Actual ROAS').getDataRange().getValues();
  assert.deepEqual(v[2], ['DATE', 'SPEND', 'TOTAL ORDERS', 'CANCELLED', 'CANCEL RATE', 'CONFIRMED', 'CONFIRMATION RATE', 'RETURNED', 'RETURN RATE', 'IN SHIPPING',
    'DELIVERED', 'DELIVERY RATE', 'OVERALL DELIVERY RATE', 'AOV', 'REVENUE', 'ROAS', 'CPO']);
  const k = v.findIndex(r => r[0] === 'كل الحسابات (البيزنس كله)');
  assert.ok(k > 0);
  // بعد كل عدد نسبته: الإلغاء والتأكيد من كل الأوردرات، والمرتجع والمتسلم من المتأكد، وبعدها المتسلم من كل الأوردرات
  assert.deepEqual(v[k + 2].slice(1), [3000, 5, 1, 0.2, 4, 0.8, 1, 0.25, 1, 2, 0.5, 0.4, 675, 1350, 0.45, 1500], 'الشهر اللي فات للبيزنس: 5 أوردرات (من غير الأكاونت اللي مش معانا)، منهم 1 في الشحن');
  const i = v.findIndex(r => /Chance 26/.test(String(r[0])));
  assert.deepEqual(v[i + 2].slice(1, 13), [3000, 3, 1, 0.3333, 2, 0.6667, 0, 0, 0, 2, 1, 0.6667], 'Chance 26: أوردراته بس');
});

test('توب 100: الأكثر مبيعًا والأعلى ROAS والستوك واللي بيتباع من غير إعلانات والرواكد، والمتلغي والمرتجع مش محسوبين', () => {
  const AD = '120256366885940102', probe = env(), today = probe.c.todayKey_(), at = ' ' + today + 'T10:00:00+03:00', B = '(blank)';
  const flow = (id, a, products) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, at, B, B, B, B, B].concat(a, [products, '4655075']);
  const fb = ['facebook', '120256366878570102', AD, 'Facebook'], direct = [B, B, B, 'Direct(Chancestoreegy)'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: [adRow(today, AD, 600)] },
    creatives: { [AD]: 'https://chance-cosmetics.com/products/lip-oil' },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 5, 250],
      ['P3', 'V3', 'Serum', 'Default Title', 'SE', 'serum', 70, 400], ['P4', 'V4', 'Mask', 'Default Title', 'MA', 'mask', 9, 200]],
    orders: [flow(1, fb, 'Lip Oil x2'), flow(2, fb, 'Lip Oil x1 | Blush x1'), flow(3, direct, 'Blush x2'), flow(4, direct, 'Blush x5'),
      flow(5, direct, 'Mask x1'), flow(6, direct, 'Serum x9')] });
  e.c.orderStatus_ = id => ({ 4: { code: 'C', revenue: null }, 6: { code: 'R', revenue: null } })[String(id).split('/').pop()] || null;
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const sh = e.ss.getSheetByName('توب 100'), cols = (t, n) => sideBlock(sh, t).map(r => r.slice(0, n));
  // التاب اتبنى لوحده في التحديث، على آخر 30 يوم لحد امبارح (الأوردرات كلها النهارده، فمفيش مبيعات لسه)
  assert.equal(sh.getRange('B4').getValue(), 'آخر 30 يوم (لحد امبارح)');
  assert.deepEqual([sh.getRange('B2').getValue(), sh.getRange('B3').getValue()], [e.c.shiftKey_(today, -30), e.c.shiftKey_(today, -1)]);
  assert.deepEqual(sideBlock(sh, '1) الأكثر مبيعًا').map(r => r[1]), ['مفيش منتجات هنا في الفترة دي']);
  sh.getRange('B4').setValue('الشهر ده (لحد النهارده)');
  e.c.writeTopTab_();
  assert.equal(sh.getDataRange().getValues()[4].filter(x => /^\d\) /.test(String(x))).length, 5, 'الجداول الخمسة جنب بعض في صف 5');
  assert.deepEqual(cols('1) الأكثر مبيعًا', 5), [[1, 'Lip Oil', 3, 2, 40], [2, 'Blush', 3, 2, 5], [3, 'Mask', 1, 1, 9]], 'أوردر 4 اتلغى و 6 رجع');
  assert.deepEqual(cols('2) الأعلى Shopify ROAS', 8), [[1, 'Lip Oil', 600, 2, 1000, 1.67, 300, 40]], 'أوردرين Meta (أوردرات DIRECT كانت لمنتجات تانية)');
  assert.deepEqual(cols('3) أعلى ستوك', 4), [[1, 'Serum', 70, 0], [2, 'Lip Oil', 40, 3], [3, 'Mask', 9, 1], [4, 'Blush', 5, 3]]);
  assert.deepEqual(cols('4) بيتباع من غير إعلانات', 5), [[1, 'Blush', 3, 2, 5], [2, 'Mask', 1, 1, 9]]);
  assert.deepEqual(cols('5) الرواكد', 4), [[1, 'Serum', 70, 0], [2, 'Mask', 9, 1], [3, 'Lip Oil', 40, 3], [4, 'Blush', 5, 3]]);
  assert.deepEqual(sideBlock(sh, '5) الرواكد').map(r => r[4]), ['مااتباعش', today, today, today], 'أوردر Serum الوحيد رجع: مااتباعش');
  // تغيير الفترة بيشتغل في onEdit، ومن غير إذن مايقدرش يفتح شيت الستوك: بياخد آخر ستوك اتقرا
  e.c.readStock_ = () => ({ byHandle: {}, rows: 0, error: 'مفيش إذن' });
  sh.getRange('B2').setValue(today);
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  assert.equal(sh.getRange('B4').getValue(), 'تواريخ ثابتة (اللي مكتوبة في من وإلى)', 'تاريخ مكتوب بالإيد = فترة ثابتة');
  assert.deepEqual([sh.getRange('B2').getValue(), sh.getRange('B3').getValue()], [today, today]);
  assert.match(String(sh.getRange('D2').getValue()), /^✓ 4 منتج من فلو الستوك \(آخر قراية /);
  assert.deepEqual(cols('3) أعلى ستوك', 3), [[1, 'Serum', 70], [2, 'Lip Oil', 40], [3, 'Mask', 9], [4, 'Blush', 5]]);
  assert.match(String(sideBlock(sh, '1) الأكثر مبيعًا')[0]), /Lip Oil/);
});

test('الفترة بتتحرك لوحدها كل يوم، وتاب توب 100 بيتبني مرة في اليوم (بعد الساعة 1 بالليل) ونتيجته في Health', () => {
  const e = env(), c = e.c, d = '2026-12-09', pr = (m, day) => JSON.parse(JSON.stringify(c.periodRange_(m, day)));
  assert.deepEqual(pr('آخر 7 أيام (لحد امبارح)', d), { from: '2026-12-02', to: '2026-12-08' });
  assert.deepEqual(pr('آخر 30 يوم (لحد امبارح)', d), { from: '2026-11-09', to: '2026-12-08' });
  assert.deepEqual(pr('آخر 90 يوم (لحد امبارح)', d), { from: '2026-09-10', to: '2026-12-08' });
  assert.deepEqual(pr('الشهر ده (لحد النهارده)', d), { from: '2026-12-01', to: '2026-12-09' });
  assert.deepEqual(pr('الشهر اللي فات', d), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(pr('الشهر اللي فات', '2026-03-01'), { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(pr('تواريخ ثابتة (اللي مكتوبة في من وإلى)', d), null);
  // أول مرة: على طول. بعدها: مش تاني في نفس اليوم، وفي يوم جديد من الساعة 1
  delete e.doc.SLOW_VIEWS_AT;
  assert.equal(c.slowViewsDue_(), true);
  e.doc.SLOW_VIEWS_AT = String(Date.now() - 60000);
  assert.equal(c.slowViewsDue_(), c.dayKey_(c.makeDate(Date.now() - 60000)) !== c.todayKey_() && Number(c.Utilities.formatDate(new Date(), 'Africa/Cairo', 'H')) >= 1);
  e.doc.SLOW_VIEWS_AT = String(Date.now() - 30 * 3600000);
  assert.equal(c.slowViewsDue_(), Number(c.Utilities.formatDate(new Date(), 'Africa/Cairo', 'H')) >= 1, 'امبارح أو قبله: النهارده من الساعة 1');
  // التحديث بيبنيهم، ونتيجتهم في Health
  c.setupAll();
  delete e.doc.SLOW_VIEWS_AT;
  c.liveTick(); c.liveTick();
  assert.match(c.getStatus_('DAILY_TABS'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  ✓ اتبنى على الفترة اللي في B4/);
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /تاب توب 100 \(كل يوم\) .*✓ اتبنى/);
  // فترة ثابتة (مكتوبة بالإيد) بتفضل زي ما هي، والمتحركة بتتكتب من جديد كل مرة
  const top = e.ss.getSheetByName('توب 100');
  top.getRange('B4').setValue('تواريخ ثابتة (اللي مكتوبة في من وإلى)'); top.getRange('B2:B3').setValues([['2026-10-01'], ['2026-10-29']]);
  c.writeTopTab_();
  assert.deepEqual([top.getRange('B2').getValue(), top.getRange('B3').getValue()], ['2026-10-01', '2026-10-29']);
  top.getRange('B4').setValue('آخر 7 أيام (لحد امبارح)');
  c.onEdit({ range: { getSheet: () => top, getA1Notation: () => 'B4' } });
  assert.deepEqual([top.getRange('B2').getValue(), top.getRange('B3').getValue()], [c.shiftKey_(c.todayKey_(), -7), c.shiftKey_(c.todayKey_(), -1)]);
  // خانة غلط في B4 بترجع للافتراضي
  top.getRange('B4').setValue('أي كلام');
  c.writeTopTab_();
  assert.equal(top.getRange('B4').getValue(), 'آخر 30 يوم (لحد امبارح)');
});

test('الستوك الثابت من شوبيفاي: بيملا اللي فلو الستوك ماكتبهوش، والفلو بيكسب، والتحذير ظاهر', () => {
  const e = env({ snapshot: { 'Lip Oil': 999, 'Serum': 70, 'Old Mask': 0 },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 5, 250]] });
  e.c.setupAll();
  const s = e.c.stockByName_();
  assert.deepEqual([s.by['Lip Oil'], s.by.Blush, s.by.Serum, s.by['Old Mask']], [40, 5, 70, 0], 'Lip Oil و Blush من الفلو، والباقي من الصورة');
  assert.match(s.status, /^✓ 2 منتج من فلو الستوك، والباقي ستوك ثابت من شوبيفاي لحد /);
  const none = env({ stock: [], snapshot: { 'Lip Oil': 12 } });
  none.c.setupAll();
  const t = none.c.stockByName_();
  assert.equal(t.by['Lip Oil'], 12);
  assert.match(t.status, /^⚠️ ستوك ثابت من شوبيفاي لحد .* مابيتحدثش لوحده \(مفيش صفوف في تاب stock\)$/);
});

test('ملف الستوك الثابت الحقيقي بيتقري صح', () => {
  const c = load('ads-sheet'), snap = c.stockSnapshot_();
  assert.ok(Object.keys(snap).length > 2000);
  assert.equal(snap['Sheglam Marshmallow Puff Lip Blur Pen'], 759);
  assert.ok(Object.values(snap).every(v => Number.isInteger(v) && v >= 0));
});

test('المحافظات: الأوردرات والإلغاء والتوصيل والمرتجع لكل محافظة، من غير الأكاونت اللي مش معانا', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)', at = ' ' + today + 'T10:00:00+03:00';
  const flow = id => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, at, B, B, B, B, B, B, B, B, 'Direct(Chancestoreegy)', 'Lip Oil x1', '4655075'];
  const old = (n, acc) => c => ({ id: 'gid://shopify/Order/' + n, dt: c.makeDate(probe.c.shiftKey_(today, -10) + 'T12:00:00Z'), utms: ['fb', '120247502496020297', '1'],
    ids: ['120247502496020297', '120247502496010297'], referrer: 'https://facebook.com/', source: 'web', total: 400, raw: 'Lip Oil x1', cancelled: false, acc: acc });
  const arch = [1, 2, 3, 4, 5, 6].map(n => old(n, A1)).concat([old(7, 'OUT')]);
  const e = env({ archive: c => arch.map(f => f(c)), orderHead: FLOW_HEAD, orders: [flow(9)] });
  const st = { 1: 'C', 2: 'D', 3: 'D', 4: 'R', 5: 'S', 6: 'D', 7: 'D' }, gov = { 1: 'الجيزة', 2: 'الجيزة', 3: 'الجيزة', 4: 'الجيزة', 5: 'القاهرة', 6: 'القاهرة', 7: 'القاهرة' };
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.orderGov_ = id => gov[String(id).split('/').pop()] || '';
  e.c.setupAll();
  e.c.liveTick();
  const sh = e.ss.getSheetByName('المحافظات'), rows = t => sideBlock(sh, t);
  assert.equal(sh.getDataRange().getValues()[4].filter(x => /^\d\) /.test(String(x))).length, 4, 'الجداول الأربعة جنب بعض في صف 5');
  assert.deepEqual([sh.getRange('B4').getValue(), sh.getRange('B2').getValue(), sh.getRange('B3').getValue()],
    ['آخر 90 يوم (لحد امبارح)', e.c.shiftKey_(today, -90), e.c.shiftKey_(today, -1)], 'الفترة: آخر 90 يوم لحد امبارح، وبتتحرك لوحدها');
  assert.deepEqual(rows('1) الأوردرات').map(r => [r[0], r[1], r[5]]), [['الجيزة', 0, 4], ['القاهرة', 0, 2], ['مش معروفة', 1, 0], ['الإجمالي', 1, 6]],
    'أوردر 7 من الأكاونت اللي مش معانا مش محسوب، وأوردر 9 الجديد مالوش محافظة وبتاع النهارده (في عمود النهارده، مش في الفترة)');
  assert.deepEqual(rows('2) نسبة الإلغاء').map(r => r.slice(0, 6)), [['الجيزة', 4, 1, 0.25, 0, 0], ['القاهرة', 2, 0, 0, 0, 0], ['مش معروفة', 0, 0, '', 0, 0], ['الإجمالي', 6, 1, 1 / 6, 0, 0]]);
  assert.deepEqual(rows('3) نسبة التوصيل').map(r => r.slice(0, 6)), [['الجيزة', 3, 2, 2 / 3, 0, 0.5], ['القاهرة', 2, 1, 1, 1, 0.5], ['مش معروفة', 0, 0, '', 0, ''], ['الإجمالي', 5, 3, 0.75, 1, 0.5]]);
  assert.deepEqual(rows('4) نسبة المرتجع').map(r => r.slice(0, 4)), [['الجيزة', 3, 1, 1 / 3], ['القاهرة', 2, 0, 0], ['مش معروفة', 0, 0, ''], ['الإجمالي', 5, 1, 0.25]]);
  // عمود المحافظة في شيت الأوردرات بيتقري لو الأوردر مش في الملف
  assert.equal(e.c.govOf_(['x', '', '', '', '', '', '', '', 'Giza']), 'الجيزة');
  assert.equal(e.c.govOf_(['x', '', '', '', '', '', '', '', 'محافظة الاسكندرية']), 'الإسكندرية');
});

test('رصيد الأكاونتات في Today: المشحون ويكفي كام يوم، والكارت وحد الصرف، والتوكن اللي مايشوفش طريقة الدفع', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const e = env({
    ads: { [A1]: [adRow(d(1), '111', 300), adRow(d(2), '111', 300), adRow(d(3), '111', 300)], [A2]: [adRow(d(1), '222', 600)] },
    accInfo: {
      [A1]: { is_prepay_account: true, balance: '0', amount_spent: '5000000', spend_cap: '0', currency: 'EGP',
        funding_source_details: { id: '1', type: 20, display_string: 'Available balance (EGP1,250.50)' } },
      [A2]: { is_prepay_account: false, balance: '35000', amount_spent: '60000', spend_cap: '100000', account_status: 3,
        funding_source_details: { id: '2', type: 1, display_string: 'Visa *4242' } },
      [A3]: { is_prepay_account: true, noFunding: true }
    } });
  e.c.setupAll();
  e.c.liveTick();
  const v = e.ss.getSheetByName('Today').getDataRange().getValues(), i = v.findIndex(r => /^رصيد الأكاونتات من Meta و TikTok — آخر قراية /.test(String(r[0])));
  assert.ok(i > 0, 'الجدول تحت GRAND TOTAL');
  const rows = v.slice(i + 2, i + 5).map(r => r.slice(0, 6));
  assert.deepEqual(rows[0], ['Chance 26', 1250.5, 4.1, '', 'مفيش حد', 'شغال'], 'مشحون: 1250.5 ÷ 300 في اليوم');
  assert.deepEqual(rows[1], ['Chance Golden Era', 'كارت (بيتخصم لوحده)', 2, 350, 400, '⚠️ عليه فلوس ماتدفعتش'], 'كارت: فاضل 400 على حد الصرف ÷ 200 في اليوم');
  assert.deepEqual(rows[2].slice(1, 6), ['Meta مابتدّيش رصيد الشحن للتوكن ده', '', '', 'مفيش حد', 'شغال']);
  assert.deepEqual(v[i + 5].slice(0, 2), ['TikTok', 'TikTok مش متربط — من المنيو: الإعدادات ← ربط TikTok'], 'TikTok تحت Meta، ولسه مش متربط');
  e.requests.filter(u => /fields=account_status/.test(u)).forEach(u => assert.match(u, /^https:\/\/graph\.facebook\.com\/v[\d.]+\/act_\d+\?fields=/));
});

test('Today: الستوك يكفي كام يوم، جزء للمنتجات اللي عليها إعلانات وجزء للي من غير إعلانات بتتباع وقرّبت تخلص، و اطلب كام (إعلان المنتج اللي عليه كاروسيل كتالوج بيتحسب على المنتج)', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  const flow = (id, day, products) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, B, B, B, 'Direct(Chancestoreegy)', products, '4655075'];
  // 111 رايح لصفحة Lip Oil، و Meta بتقسم صرفه على منتجات الكتالوج كمان (كاروسيل تحت الفيديو): يفضل على Lip Oil.
  const cat = (adId, name, spend) => ({ date_start: today, ad_id: adId, product_id: '5056' + spend + ', ' + name, spend: String(spend), actions: [] });
  const e = env({ orderHead: FLOW_HEAD, ads: { [A1]: [adRow(today, '111', 100), adRow(today, '222', 100)] }, activeAds: { [A1]: ['111', '222'] },
    catalog: { [A1]: [cat('111', 'Lip Oil', 60), cat('111', 'Mask', 40)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil', 222: 'https://chance-cosmetics.com/products/eye-pen' },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 12, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 5, 250],
      ['P3', 'V3', 'Mask', 'Default Title', 'MA', 'mask', 70, 200], ['P4', 'V4', 'Serum', 'Default Title', 'SE', 'serum', 3, 400],
      ['P5', 'V5', 'Eye Pen', 'Default Title', 'EP', 'eye-pen', 30, 150], ['P6', 'V6', 'Dress', 'Default Title', 'DR', 'dress', 0, 900],
      ['P7', 'V7', 'Brush', 'Default Title', 'BR', 'brush', 1, 90]],
    orders: [flow(1, d(1), 'Lip Oil x2'), flow(2, d(3), 'Lip Oil x3'), flow(3, d(2), 'Blush x5'), flow(4, d(1), 'Mask x1'),
      flow(5, d(6), 'Mask x20'), flow(6, d(1), 'Serum x5'), flow(7, today, 'Blush x10'), flow(8, d(2), 'Dress x1'), flow(9, d(2), 'Brush x2')] });
  e.c.orderStatus_ = id => (String(id).split('/').pop() === '6' ? { code: 'C', revenue: null } : null);
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const sh = e.ss.getSheetByName('Today'), v = sh.getDataRange().getValues(), i = v.findIndex(r => /^الستوك يكفي كام يوم/.test(String(r[0])));
  assert.ok(i > v.findIndex(r => /^رصيد الأكاونتات من Meta/.test(String(r[0]))), 'تحت رصيد الأكاونتات');
  assert.deepEqual(v[i + 1].slice(0, 6), ['المنتج', 'ألوان بتخلص 🔴', 'الستوك', 'بيتباع في اليوم', 'يكفي كام يوم', 'اطلب كام (لـ 30 يوم)']);
  // اطلب كام = اللي يكفي 30 يوم ناقص الستوك. Blush من غير إعلانات بس بيتباع قطعة في اليوم وفاضله 5 أيام. Mask كتير، و Serum أوردره اتلغى،
  // و Dress خلص ومالوش إعلانات، و Brush بيتباع أقل من قطعة في اليوم، فمش ظاهرين. أوردرات النهارده والأقدم من 5 أيام مش محسوبة.
  assert.deepEqual(v.slice(i + 2, i + 8).map(r => r.slice(0, 6)), [
    ['منتجات عليها إعلانات شغالة', '', '', '', '', ''],
    ['Lip Oil', '', 12, 1, 12, 18], ['Eye Pen', '', 30, 0, '— مااتباعش', ''],
    ['منتجات من غير إعلانات — بتتباع 1 قطعة في اليوم أو أكتر وفاضلها 10 أيام أو أقل', '', '', '', '', ''],
    ['Blush', '', 5, 1, 5, 25], ['', '', '', '', '', '']]);
  assert.deepEqual([sh.attr(i + 4, 5).bg, sh.attr(i + 5, 5).bg, sh.attr(i + 7, 5).bg], ['#fff2cc', null, '#f4cccc']);
});

test('Today: نقطة حمرا جنب المنتج لكل لون بيتباع وقرّب يخلص (أو خلص)، وتحت + جنب المنتج صف لكل لون، والأوردرات القديمة بتاخد ألوانها من شوبيفاي', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const variant = (id, handle, product, title, qty) => ({ id: 'gid://shopify/ProductVariant/' + id, title, inventoryQuantity: qty, product: { handle, title: product } });
  const variants = [variant(11, 'lip-oil', 'Lip Oil', 'Red', 2), variant(12, 'lip-oil', 'Lip Oil', 'Pink', 15), variant(13, 'lip-oil', 'Lip Oil', 'Nude', 0),
    variant(14, 'lip-oil', 'Lip Oil', 'Coral', 3), variant(21, 'blush', 'Blush', 'Default Title', 1)];
  const line = (title, qty, v) => ({ title, quantity: qty, currentQuantity: qty, variant: { id: 'gid://shopify/ProductVariant/' + v } });
  const order = (id, day, lines, x) => Object.assign({ id: 'gid://shopify/Order/' + id, createdAt: day + 'T10:00:00Z', sourceName: 'web',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [], lineItems: { nodes: lines }, customerJourneySummary: { lastVisit: null } }, x || {});
  // Red: 5 قطع في 5 أيام وفاضل 2 = يومين. Nude خلص. Pink يكفي 15 يوم. Coral أوردره اتلغى. Blush نوع واحد: مالوش نقط.
  const created = [order(1, d(1), [line('Lip Oil', 3, 11), line('Lip Oil', 5, 12)]), order(2, d(2), [line('Lip Oil', 2, 11), line('Lip Oil', 1, 13)]),
    order(3, d(3), [line('Lip Oil', 4, 14)], { cancelledAt: d(3) + 'T11:00:00Z' }), order(4, d(2), [line('Blush', 5, 21)]), order(5, today, [line('Lip Oil', 9, 12)])];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  const opt = { created, variants };
  fakeShopify(e, [], opt);
  e.c.orderStatus_ = id => (String(id).split('/').pop() === '3' ? { code: 'C', revenue: null } : null);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick(); e.c.liveTick();
  const tab = e.ss.getSheetByName('Shopify Orders'), V = tab.getDataRange().getValues()[0].indexOf('Variants');
  assert.ok(V > 0);
  assert.equal(tab.getDataRange().getValues().find(r => r[0] === 'gid://shopify/Order/1')[V], '11 x3 | 12 x5');
  assert.deepEqual(e.ss.getSheetByName('Shopify Stock').getDataRange().getValues().slice(1).map(r => r[6]).sort(), ['Coral', 'Default Title', 'Nude', 'Pink', 'Red']);
  const look = () => {
    const v = e.ss.getSheetByName('Today').getDataRange().getValues(), i = v.findIndex(r => /^الستوك يكفي كام يوم/.test(String(r[0])));
    const at = v.findIndex((r, k) => k > i && r[0] === 'Lip Oil');
    return { lip: v[at], row: at + 1, kids: n => v.slice(at + 1, at + 1 + n), blush: v.find((r, k) => k > i && r[0] === 'Blush') };
  };
  const todaySh = () => e.ss.getSheetByName('Today');
  let t = look();
  assert.deepEqual(t.lip.slice(0, 5), ['Lip Oil', '🔴🔴', 20, 2.2, 9]);
  // صف لكل لون تحت المنتج: الستوك، وبيتباع في اليوم، ويكفي كام يوم أو نفد، واطلب كام
  assert.deepEqual(t.kids(2).map(r => r.slice(0, 6)), [['   ↳ Nude', '🔴', 0, 0.2, 'نفد', 6], ['   ↳ Red', '🔴', 2, 1, 2, 28]]);
  assert.ok(t.kids(2).every(r => r.slice(6).every(x => x === '')), 'الجداول اللي على اليمين مش في صفوف الألوان');
  // جروب مقفول، والـ + على صف المنتج
  const sh = todaySh(), grp = sh.getRowGroup(t.row + 1, 1);
  assert.deepEqual([sh.getRowGroupDepth(t.row), grp.start, grp.end, grp.isCollapsed(), sh.groupControl], [0, t.row + 1, t.row + 2, true, 'BEFORE']);
  assert.equal(t.blush[1], '', 'منتج بنوع واحد مالوش نقط');
  assert.equal(sh.getRowGroupDepth(t.row + 4), 0, 'Blush مالوش جروب');
  grp.expand(); // فتحته
  e.c.liveTick();
  assert.equal(todaySh().getRowGroup(t.row + 1, 1).isCollapsed(), false, 'التحديث مابيقفلش اللي مفتوح');
  // أوردر اتقرا قبل عمود الألوان: بيتقري تاني من شوبيفاي بألوانه
  const rowAt = tab.getDataRange().getValues().findIndex(r => r[0] === 'gid://shopify/Order/1') + 1;
  tab.getRange(rowAt, V + 1).setValue('');
  opt.editedNow = { 'gid://shopify/Order/1': [line('Lip Oil', 3, 11), line('Lip Oil', 4, 14)] };
  e.c.liveTick();
  assert.equal(tab.getRange(rowAt, V + 1).getValue(), '11 x3 | 14 x4');
  assert.match(e.doc.STATUS_SHOP_VARIANTS, /✓ 1 أوردر$/);
  t = look();
  assert.equal(t.lip[1], '🔴🔴🔴', 'Coral بقى بيتباع (4 قطع) وفاضل 3');
  assert.deepEqual(t.kids(3).map(r => r[0]), ['   ↳ Nude', '   ↳ Red', '   ↳ Coral']);
  const g2 = todaySh().getRowGroup(t.row + 1, 1);
  assert.deepEqual([g2.start, g2.end, g2.isCollapsed(), todaySh().getRowGroupDepth(t.row + 4)], [t.row + 1, t.row + 3, false, 0],
    'الجروب اتعمل تاني على 3 صفوف وفضل مفتوح، من غير جروبات فوق بعض');
});

test('Today: الجداول اللي على اليمين بتنزل تحت صفوف الألوان (الجروب بيخبي الصف كله)', () => {
  const c = env().c, g = c.todayGrid_();
  g.set(1, 1, 'L1'); g.set(2, 1, 'L2'); g.set(1, 8, 'R1'); g.set(2, 8, 'R2'); g.set(3, 8, 'R3'); g.merge(3, 8, 1, 7);
  g.live = [[2, 9]];
  g.groups = [{ name: 'Lip Oil', row: 2, n: 2 }];
  c.todayMakeRoom_(g);
  const at = (r, col) => (g.rows[r - 1] && g.rows[r - 1][col - 1] ? g.rows[r - 1][col - 1].v : '');
  assert.deepEqual([at(1, 8), at(2, 8), at(3, 8), at(4, 8), at(5, 8), at(2, 1)], ['R1', '', '', 'R2', 'R3', 'L2']);
  assert.equal(JSON.stringify([g.merges[0], g.live[0]]), '[[5,8,1,7],[4,9]]');
});

/* ---------- الربط بأبليكيشن شوبيفاي (29_shopify_api.gs) ---------- */

/* شوبيفاي وهمي: صفحة الموافقة بترجع code، و access_token بيدّي مفتاح أو بيجدده، و graphql بيرجع الأوردرات اللي اتغيرت. */
function fakeShopify(e, orders, opt) {
  const o = opt || {}, calls = [], old = e.c.UrlFetchApp;
  e.c.HtmlService = { createHtmlOutput: h => ({ html: h, setTitle() { return this; }, setWidth() { return this; }, setHeight() { return this; } }) };
  e.c.UrlFetchApp = {
    fetchAll: old.fetchAll,
    fetch: (url, p) => {
      if (!/chance-eg\.myshopify\.com/.test(url)) return old.fetch(url, p);
      calls.push({ url, p });
      const json = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
      if (/oauth\/access_token$/.test(url)) {
        if (p.payload.grant_type === 'refresh_token') return json(200, { access_token: 'TOKEN2', expires_in: 3600, refresh_token: 'R2', refresh_token_expires_in: 7776000 });
        return p.payload.code === 'GOOD' ? json(200, { access_token: 'TOKEN1', scope: 'read_orders', expires_in: 3600, refresh_token: 'R1', refresh_token_expires_in: 7776000 })
          : json(400, { error: 'invalid_request' });
      }
      if (/graphql\.json$/.test(url) && /shopifyqlQuery/.test(JSON.parse(p.payload).query)) { // تقارير شوبيفاي (ShopifyQL)
        const q = JSON.parse(p.payload).variables.q, t = (o.ql && o.ql(q)) || { columns: [], rows: [] };
        return json(200, { data: { shopifyqlQuery: { tableData: { columns: t.columns.map(n => ({ name: n, dataType: 'STRING' })), rows: t.rows }, parseErrors: [] } } });
      }
      if (/graphql\.json$/.test(url) && /productVariants/.test(JSON.parse(p.payload).query)) { // الستوك
        if (o.stockError) return json(403, { errors: 'no read_inventory' });
        const v = o.variants || [], page = Number(JSON.parse(p.payload).variables.after || 0), size = o.variantPage || 250;
        return json(200, { data: { productVariants: { nodes: v.slice(page * size, page * size + size),
          pageInfo: { hasNextPage: (page + 1) * size < v.length, endCursor: String(page + 1) } } } });
      }
      if (/graphql\.json$/.test(url) && /agreements/.test(JSON.parse(p.payload).query)) { // الجروس سيلز وقت الأوردر
        // اتمسح من شوبيفاي (o.deleted) = null، ومن غير جروس معروف = أوردر من غير اتفاق بيع.
        // o.gross[id] = سطور الأوردر وقت ما اتعمل، أو { agreements: [[السبب, السطور], …] } لأوردر اتعدل أو اترجع
        const sale = x => ({ lineType: x[0], totalAmount: { shopMoney: { amount: String(x[1]) } }, totalDiscountAmountBeforeTaxes: { shopMoney: { amount: String(x[2]) } } });
        const agr = g => (Array.isArray(g) ? [['ORDER', g]] : g.agreements).map(a => ({ reason: a[0], sales: { nodes: a[1].map(sale) } }));
        return json(200, { data: { nodes: JSON.parse(p.payload).variables.ids.map(id => ((o.deleted || []).indexOf(id) >= 0 ? null : (o.gross || {})[id]
          ? { id, agreements: { nodes: agr(o.gross[id]) } } : { id, agreements: { nodes: [] } })) } });
      }
      if (/graphql\.json$/.test(url) && /nodes\(ids/.test(JSON.parse(p.payload).query) && /currentQuantity/.test(JSON.parse(p.payload).query)) { // أوردرات اتعدلت
        return json(200, { data: { nodes: JSON.parse(p.payload).variables.ids.map(id => ((o.editedNow || {})[id]
          ? { id, cancelledAt: null, lineItems: { nodes: o.editedNow[id], pageInfo: { hasNextPage: false } } } : null)) } });
      }
      if (/graphql\.json$/.test(url) && /onlineStoreUrl/.test(JSON.parse(p.payload).query)) { // صفحة الباندل
        return json(200, { data: { nodes: JSON.parse(p.payload).variables.ids.map(id => (o.productUrls || {})[id] || null) } });
      }
      if (/graphql\.json$/.test(url) && /nodes\(ids/.test(JSON.parse(p.payload).query) && /customAttributes/.test(JSON.parse(p.payload).query)) { // علامات الفورم للأوردرات القديمة
        return json(200, { data: { nodes: JSON.parse(p.payload).variables.ids.map(id => { const x = (o.created || []).find(c => c.id === id); return x ? { id, customAttributes: x.customAttributes || [] } : null; }) } });
      }
      if (/graphql\.json$/.test(url) && /nodes\(ids/.test(JSON.parse(p.payload).query)) { // عنوان الشحن (المحافظة بس)
        if (o.addrError) return json(403, { errors: 'not approved to access the ShippingAddress' });
        return json(200, { data: { nodes: JSON.parse(p.payload).variables.ids.map(id => (o.provinces || {})[id] ? { id, shippingAddress: { province: o.provinces[id] } } : { id, shippingAddress: null }) } });
      }
      const live = () => (o.created || []).filter(x => (o.deleted || []).indexOf(x.id) < 0);
      if (/graphql\.json$/.test(url) && /ordersCount/.test(JSON.parse(p.payload).query)) { // مطابقة العدد، يوم يوم
        const out = {}, re = /(d\d+):ordersCount\(query:"created_at:>='([^']+)' created_at:<'([^']+)'"/g;
        let m;
        while ((m = re.exec(JSON.parse(p.payload).query))) out[m[1]] = { count: live().filter(x => x.createdAt >= m[2] && x.createdAt < m[3]).length + ((o.extraCount || {})[m[2]] || 0) };
        return json(200, { data: out });
      }
      if (/graphql\.json$/.test(url) && /nodes\{id\}/.test(JSON.parse(p.payload).query)) { // أرقام أوردرات يوم
        const m = JSON.parse(p.payload).variables.q.match(/'([^']+)'.*'([^']+)'/);
        return json(200, { data: { orders: { nodes: live().filter(x => x.createdAt >= m[1] && x.createdAt < m[2]).map(x => ({ id: x.id })),
          pageInfo: { hasNextPage: false, endCursor: null } } } });
      }
      if (/graphql\.json$/.test(url) && /collections\(first/.test(JSON.parse(p.payload).query)) { // الكوليكشنز
        return json(200, { data: { collections: { nodes: o.collections || [], pageInfo: { hasNextPage: false, endCursor: null } } } });
      }
      if (/graphql\.json$/.test(url) && /productVariantsCount/.test(JSON.parse(p.payload).query)) {
        return json(200, { data: { productVariantsCount: { count: (o.variants || []).length + (o.extraVariants || 0) } } });
      }
      if (/graphql\.json$/.test(url) && /^created_at/.test(JSON.parse(p.payload).variables.q || '')) { // الأوردرات نفسها
        if (o.ordersError) return json(403, { errors: 'no access' });
        const body = JSON.parse(p.payload), since = body.variables.q.match(/'(.*)'/)[1], size = o.createdPage || 40;
        const list = live().filter(x => x.createdAt >= since).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
        const page = Number(body.variables.after || 0);
        return json(200, { data: { orders: { nodes: list.slice(page * size, page * size + size),
          pageInfo: { hasNextPage: (page + 1) * size < list.length, endCursor: String(page + 1) } } } });
      }
      if (/graphql\.json$/.test(url)) {
        const body = JSON.parse(p.payload), page = Number(body.variables.after || 0), size = o.pageSize || 100;
        const nodes = orders.slice(page * size, page * size + size);
        return json(200, { data: { orders: { nodes, pageInfo: { hasNextPage: (page + 1) * size < orders.length, endCursor: String(page + 1) } } } });
      }
      return json(404, {});
    }
  };
  return calls;
}
function signed(c, params, secret) {
  const msg = Object.keys(params).sort().map(k => k + '=' + params[k]).join('&');
  return Object.assign({}, params, { hmac: require('crypto').createHmac('sha256', secret).update(msg).digest('hex') });
}
const shopOrder = (n, day, extra) => Object.assign({ id: 'gid://shopify/Order/' + n, createdAt: day + 'T10:00:00Z', updatedAt: day + 'T12:00:00Z',
  cancelledAt: null, displayFinancialStatus: 'PENDING', returnStatus: 'NO_RETURN', subtotalLineItemsQuantity: 1,
  originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, currentTotalPriceSet: { shopMoney: { amount: '500.0' } }, fulfillments: [] }, extra || {});

test('شوبيفاي: حالة الأوردر من بياناته (زي الملف الثابت)', () => {
  const c = env().c, s = x => c.shopifyStatusCode_(shopOrder(1, '2026-11-01', x));
  const done = [{ status: 'SUCCESS', displayStatus: 'DELIVERED' }], shipped = [{ status: 'SUCCESS', displayStatus: 'FULFILLED' }];
  assert.equal(s({ cancelledAt: '2026-11-01T13:00:00Z', displayFinancialStatus: 'VOIDED' }), 'C', 'اتلغى قبل الشحن');
  assert.equal(s({ cancelledAt: '2026-11-02T13:00:00Z', fulfillments: shipped }), 'R', 'اتلغى بعد الشحن');
  assert.equal(s({ returnStatus: 'RETURNED', fulfillments: [{ status: 'SUCCESS', displayStatus: 'NOT_DELIVERED' }] }), 'R', 'رجع');
  assert.equal(s({ displayFinancialStatus: 'PAID', fulfillments: done }), 'D', 'اتسلم واتحصّل');
  assert.equal(s({ displayFinancialStatus: 'PAID', fulfillments: [{ status: 'CANCELLED', displayStatus: 'CANCELED' }] }), 'D', 'متحصّل وشحنته القديمة اتلغت');
  assert.equal(s({ fulfillments: shipped }), 'S', 'في الشحن');
  assert.equal(s({ returnStatus: 'IN_PROGRESS', fulfillments: shipped }), 'S', 'مرتجع لسه ماخلصش');
  assert.equal(s({}), 'P', 'لسه مااتشحنش');
  // رجّعت جزء أو بدّلت، واحتفظت بالباقي ودفعته: متسلّم بالمبلغ اللي اتدفع (مش مرتجع)
  const kept = { returnStatus: 'RETURNED', displayFinancialStatus: 'PAID', fulfillments: done, subtotalLineItemsQuantity: 11,
    currentSubtotalLineItemsQuantity: 8, currentTotalPriceSet: { shopMoney: { amount: '2718.0' } }, originalTotalPriceSet: { shopMoney: { amount: '3216.0' } } };
  assert.equal(s(kept), 'D', 'احتفظت بـ 8 قطع ودفعت');
  assert.deepEqual(Array.from(c.shopifyStatusRow_(shopOrder(3, '2026-11-01', kept)).slice(3)), ['D', 2718, '', 8], 'بالمبلغ اللي اتدفع، و8 قطع');
  assert.equal(s(Object.assign({}, kept, { currentSubtotalLineItemsQuantity: 0, currentTotalPriceSet: { shopMoney: { amount: '85.0' } } })), 'R',
    'رجّعت كله ودفعت الشحن بس: مرتجع');
  assert.equal(s(Object.assign({}, kept, { displayFinancialStatus: 'PENDING' })), 'R', 'مادفعتش: مرتجع');
  const row = c.shopifyStatusRow_(shopOrder(2, '2026-11-01', { displayFinancialStatus: 'PAID', fulfillments: done, subtotalLineItemsQuantity: 3,
    currentTotalPriceSet: { shopMoney: { amount: '820.0' } } }));
  assert.deepEqual(Array.from(row.slice(3)), ['D', 820, 320, 3], 'المتسلم: المبيعات الحالية، والكروس سيل 320، و3 قطع');
});

test('شوبيفاي: صفحة الرجوع بتتأكد من state و HMAC وبتاخد مفتاح بيتجدد لوحده', () => {
  const e = env(), calls = fakeShopify(e, []);
  Object.assign(e.user, { SHOPIFY_CLIENT_ID: 'CID', SHOPIFY_CLIENT_SECRET: 'SECRET', SHOPIFY_STATE: 'ST1' });
  const base = { code: 'GOOD', shop: 'chance-eg.myshopify.com', state: 'ST1', timestamp: '1794066000', host: 'abc' };
  assert.match(e.c.doGet({ parameter: signed(e.c, base, 'WRONG') }).html, /توقيع شوبيفاي مش مطابق/);
  assert.match(e.c.doGet({ parameter: signed(e.c, Object.assign({}, base, { state: 'X' }), 'SECRET') }).html, /قديم أو مش من الشيت/);
  assert.match(e.c.doGet({ parameter: signed(e.c, Object.assign({}, base, { shop: 'other.myshopify.com' }), 'SECRET') }).html, /مش متجر الشيت/);
  assert.equal(e.user.SHOPIFY_TOKEN, undefined, 'مفيش مفتاح من غير state و HMAC صح');
  assert.match(e.c.doGet({ parameter: signed(e.c, base, 'SECRET') }).html, /اتربط ✅/);
  assert.equal(e.user.SHOPIFY_TOKEN, 'TOKEN1');
  assert.equal(e.user.SHOPIFY_REFRESH, 'R1');
  assert.equal(e.user.SHOPIFY_STATE, undefined, 'الـ state مابيتستخدمش مرتين');
  const ex = calls.find(x => /access_token$/.test(x.url));
  assert.equal(ex.p.payload.expiring, '1', 'مفتاح بيخلص (Shopify بيرفض المفتاح اللي مابيخلصش)');
  e.user.SHOPIFY_TOKEN_EXP = String(Date.now() + 60000); // فاضل دقيقة
  assert.equal(e.c.shopifyToken_(), 'TOKEN2', 'اتجدد قبل ما يخلص');
  assert.equal(e.user.SHOPIFY_REFRESH, 'R2');
  assert.match(e.c.doGet({ parameter: {} }).html, /ابدأ الربط من منيو الشيت/);
});

test('شوبيفاي عن طريق السيستم: الشيت بيبعت نفس الأسئلة للسيستم، ومابيرجعش ياخد مفتاح لوحده', () => {
  const e = env(), today = e.c.todayKey_();
  fakeShopify(e, [shopOrder(1, today, { updatedAt: today + 'T08:00:00Z' })]);
  const inner = e.c.UrlFetchApp.fetch, proxied = [], direct = [];
  let systemKey = '', connected = true;
  e.c.UrlFetchApp.fetch = (url, p) => {
    const json = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
    if (url === 'https://bpfgfingtesfqvmpdjae.supabase.co/functions/v1/shopify-proxy') {
      proxied.push(p);
      if (!systemKey) return json(401, { proxy_error: 'no_key', message: 'مش متحطة' });
      if (p.headers['x-sheet-key'] !== systemKey) return json(401, { proxy_error: 'bad_key', message: 'مش زيها' });
      if (!connected) return json(502, { proxy_error: 'not_connected', message: 'السيستم مش مربوط بشوبيفاي دلوقتي.' });
      if (/\{shop\{name\}\}/.test(JSON.parse(p.payload).query)) return json(200, { data: { shop: { name: 'Chance' } } });
      return inner('https://chance-eg.myshopify.com/admin/api/2026-10/graphql.json', { method: 'post', payload: p.payload });
    }
    if (/myshopify\.com/.test(url)) direct.push(p);
    return inner(url, p);
  };
  const asked = [], dialogs = [];
  e.c.SpreadsheetApp.getUi = () => ({ alert: (a, b) => { asked.push([a, b].join('\n')); }, ButtonSet: { OK: 'OK' }, showModalDialog: h => dialogs.push(h.html) });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'OLD', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000), SHOPIFY_REFRESH: 'R0', SHOPIFY_CLIENT_ID: 'CID', SHOPIFY_CLIENT_SECRET: 'SECRET' });

  e.c.shopifyProxyConnect(); // السيستم لسه مايعرفش كلمة السر
  const key = e.user.SHOPIFY_PROXY_KEY;
  assert.match(key, /^[0-9a-f]{64}$/, 'كلمة سر طويلة');
  assert.ok(dialogs[0].indexOf(key) >= 0 && /chance-ads\.pages\.dev\/health/.test(dialogs[0]), 'بيوريه كلمة السر وفين يحطها');
  assert.equal(e.user.SHOPIFY_PROXY_ON, undefined, 'مااتحولش قبل ما السيستم يعرفها');
  assert.equal(e.user.SHOPIFY_TOKEN, 'OLD', 'والمفتاح القديم لسه شغال لحد كده');

  systemKey = key; connected = false;
  e.c.shopifyProxyConnect(); // السيستم عرفها، بس مش مربوط بشوبيفاي
  assert.equal(e.user.SHOPIFY_PROXY_KEY, key, 'نفس كلمة السر، مااتغيرتش');
  assert.equal(e.user.SHOPIFY_PROXY_ON, '1');
  assert.match(asked.pop(), /كلمة السر تمام[\s\S]*shopify-auth\?start=1/, 'بيقوله يربط السيستم');
  ['SHOPIFY_TOKEN', 'SHOPIFY_REFRESH', 'SHOPIFY_CLIENT_SECRET'].forEach(k => assert.equal(e.user[k], undefined, k + ' اتشال'));
  assert.throws(() => e.c.shopifyGql_('{orders(first:1){nodes{id}}}'), /السيستم \(502\): السيستم مش مربوط/);

  connected = true;
  e.c.shopifyProxyConnect();
  assert.match(asked.pop(), /اتربط ✅[\s\S]*Chance/);
  const n = direct.length;
  assert.ok(e.c.syncShopifyStatus_() > 0, 'الأوردرات اتقرت عن طريق السيستم');
  assert.equal(direct.length, n, 'ولا طلب راح لشوبيفاي على طول');
  assert.ok(proxied.every(p => p.headers['x-sheet-key'] === key));
  assert.equal(e.c.shopifyOn_(), true);

  // صفحة الرجوع القديمة: حتى لو جه كود سليم، الشيت مابياخدش مفتاح (كان هيلغي مفتاح السيستم).
  Object.assign(e.user, { SHOPIFY_CLIENT_SECRET: 'SECRET', SHOPIFY_STATE: 'ST1' });
  const html = e.c.doGet({ parameter: signed(e.c, { code: 'GOOD', shop: 'chance-eg.myshopify.com', state: 'ST1', timestamp: '1', host: 'h' }, 'SECRET') }).html;
  assert.match(html, /عن طريق السيستم/);
  assert.equal(e.user.SHOPIFY_TOKEN, undefined);
});

test('شوبيفاي: كل تحديث بيقرا الأوردرات اللي اتغيرت، و Closing و Actual ROAS بياخدوا منها', () => {
  const probe = env(), today = probe.c.todayKey_(), d1 = today.slice(0, 8) + '01', B = '(blank)';
  const flow = (id, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + d1 + 'T10:00:00+03:00', B, B, B, B, B, '', '', '', '', 'Lip Oil x1', 'web'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: [adRow(d1, '111', 1000)] }, orders: [flow(1, 500), flow(2, 300), flow(3, 200)] });
  const done = [{ status: 'SUCCESS', displayStatus: 'DELIVERED' }];
  const calls = fakeShopify(e, [
    shopOrder(1, d1, { displayFinancialStatus: 'PAID', fulfillments: done, subtotalLineItemsQuantity: 2, currentTotalPriceSet: { shopMoney: { amount: '800.0' } },
      updatedAt: today + 'T08:00:00Z' }),
    shopOrder(2, d1, { fulfillments: [{ status: 'SUCCESS', displayStatus: 'FULFILLED' }], updatedAt: today + 'T08:30:00Z' }),
    shopOrder(3, d1, { cancelledAt: d1 + 'T11:00:00Z', updatedAt: today + 'T09:00:00Z' })], { pageSize: 2 });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const q = calls.filter(x => /graphql/.test(x.url)).map(x => JSON.parse(x.p.payload)).filter(x => /updated_at/.test(x.variables.q || ''));
  assert.match(q[0].variables.q, /^updated_at:>='2026-11-07T15:00:00Z'$/, 'أول قراية من قبل الملف الثابت بشوية');
  assert.equal(calls.find(x => /graphql/.test(x.url)).p.headers['X-Shopify-Access-Token'], 'TOKEN1');
  assert.ok(q.every(x => /^query/.test(x.query)), 'قراية بس');
  assert.equal(e.doc.SHOPIFY_SINCE, today + 'T09:00:00Z', 'المرة الجاية من آخر تغيير اتقرا');
  assert.equal(e.doc.SHOPIFY_STATUS_DAY, today);
  const st = e.ss.getSheetByName('Order Status');
  assert.ok(st && st.hidden, 'تاب مخفي');
  const a = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, d1));
  assert.deepEqual([a['TOTAL ORDERS'], a['CONFIRMATION RATE'], a['DELIVERY RATE'], a['DELIVERED ORDERS'], a.REVENUE, a['CROSS-SELL REVENUE'], a['TOTAL UNITS']],
    [3, 0.6667, 0.5, 1, 800, 300, 4], 'أوردر 1 اتسلم واتزود عليه 300 (قطعتين)، وأوردر 2 في الشحن، وأوردر 3 اتلغى');
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /حالة الأوردرات من شوبيفاي \(الأبليكيشن\) .*✓/);
});

test('الستوك من أبليكيشن شوبيفاي: حي، بيكسب الفلو والصورة الثابتة، وبيتقري كل نص ساعة، والمتمسح بيروح', () => {
  const variant = (id, handle, title, qty, tracks) => ({ id: 'gid://shopify/ProductVariant/' + id, inventoryQuantity: qty,
    product: { handle, title, tracksInventory: tracks !== false } });
  const variants = [variant(1, 'lip-oil', 'Lip Oil', 7), variant(2, 'lip-oil', 'Lip Oil', -2), variant(3, 'blush', 'Blush', 3),
    variant(4, 'gift-card', 'Gift Card', 0, false), variant(5, 'serum', 'Serum', 0)];
  const archived = variant(6, 'old-blush', 'Blush', 50);
  archived.product.status = 'ARCHIVED';
  variants.push(archived);
  const e = env({ snapshot: { 'Lip Oil': 999, 'Serum': 70, 'Old Mask': 4 },
    stock: [['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 40, 250]] });
  const calls = fakeShopify(e, [], { variants, variantPage: 2 });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick();
  const reads = () => calls.filter(x => /productVariants\(/.test(String((x.p || {}).payload))).length;
  assert.equal(reads(), 3, '6 أنواع، 2 في الصفحة');
  const sh = e.ss.getSheetByName('Shopify Stock');
  assert.ok(sh && sh.hidden, 'تاب مخفي');
  assert.equal(sh.getDataRange().getValues().length - 1, 4, 'Gift Card مابيتتبعش ستوكه، والمنتج المؤرشف مش محسوب');
  const s = e.c.stockByName_();
  assert.deepEqual([s.by['Lip Oil'], s.by.Blush, s.by.Serum, s.by['Old Mask'], s.by['Gift Card']], [7, 3, 0, undefined, undefined],
    'الأبليكيشن بيكسب الفلو والصورة، والنوع اللي تحت الصفر = 0، واللي مش في شوبيفاي مالوش ستوك (الصورة الثابتة مابتتاخدش)');
  assert.match(s.status, /^✓ ستوك حي من أبليكيشن شوبيفاي: 3 منتج، آخر قراية \d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.equal(s.at, e.doc.STOCK_APP_AT);
  const today = e.ss.getSheetByName('Today').getDataRange().getValues().find(r => /^الستوك يكفي كام يوم/.test(String(r[0])));
  assert.match(String(today[0]), /الستوك: \d{4}-\d\d-\d\d \d\d:\d\d$/, 'وقت آخر قراية في عنوان الجدول');
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /الستوك من شوبيفاي \(الأبليكيشن\) .*✓ 3 منتج/);
  // التحديث الجاي قبل نص ساعة مابيقراش تاني
  e.c.liveTick();
  assert.equal(reads(), 3);
  // 📦 بيقرا على طول، والنوع اللي اتمسح من شوبيفاي بيروح
  variants.splice(2, 1);
  variants[0].inventoryQuantity = 5;
  variants.pop(); // المؤرشف
  let flowReads = 0;
  const readFlow = e.c.readStock_;
  e.c.readStock_ = () => { flowReads++; return readFlow(); };
  e.c.refreshProductsNow();
  assert.equal(flowReads, 0, 'تاب الستوك في شيت الفلو مابيتقريش خالص لما الأبليكيشن فيه الستوك');
  assert.equal(reads(), 5);
  const t = e.c.stockByName_();
  assert.deepEqual([t.by['Lip Oil'], t.by.Blush], [5, undefined], 'Blush اتمسح من شوبيفاي، وشيت الفلو مابيتفتحش خالص');
  // من غير إذن (onEdit) بيقرا التاب بس
  e.c.UrlFetchApp = { fetch: () => { throw new Error('مفيش إذن'); } };
  e.c.resetCaches_(); e.c.STOCK_ = null;
  assert.equal(e.c.stockByName_().by['Lip Oil'], 5);
});

test('الستوك من أبليكيشن شوبيفاي: لو شوبيفاي رفض، الغلط في Health والشيت شغال بالفلو والصورة', () => {
  const e = env({ snapshot: { 'Lip Oil': 12 }, stock: [] });
  fakeShopify(e, [], { stockError: true });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick();
  assert.equal(e.c.stockByName_().by['Lip Oil'], 12);
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /الستوك من شوبيفاي \(الأبليكيشن\) .*✗ شوبيفاي رفض الطلب \(403\)/);
});

test('الأوردرات من أبليكيشن شوبيفاي: بتحل محل شيت الفلو، بالـ UTM من الفورم والزيارة، والمحافظة، من غير بيانات عملاء', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)';
  const attrs = m => Object.keys(m).map(k => ({ key: k, value: m[k] }));
  const order = (id, hm, x) => Object.assign({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T' + hm + ':00Z', sourceName: '4655075',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [], lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1 }] },
    customerJourneySummary: { lastVisit: null } }, x);
  const created = [
    order(1, '06:00', { customAttributes: attrs({ 'الاسم': 'X', 'رقم التليفون': '+2010', utm_source: 'facebook', utm_campaign: '120256366878574660',
      utm_content: '120256366885944660', utm_id: '120256366878574660', utm_term: '120256366881434660', 'Order Referrer': 'Facebook', 'المحافظة': 'الدقهلية' }),
      lineItems: { nodes: [{ title: 'Lip Oil', quantity: 2 }, { title: 'Blush', quantity: 1 }] } }),
    order(2, '06:30', { sourceName: 'shopify_draft_order', originalTotalPriceSet: { shopMoney: { amount: '300.0' } } }),
    order(3, '07:00', { sourceName: 'web', customerJourneySummary: { lastVisit: { referrerUrl: 'https://l.instagram.com/', utmParameters: null } } }),
    order(4, '07:30', { customAttributes: attrs({ 'Order Referrer': 'Direct(Chancestoreegy)', 'المحافظة': 'القاهرة' }) })];
  // شيت الفلو فيه أوردر تاني خالص: لو اتقرا هيبان
  const flowRow = ['gid://shopify/Order/99', ' #99', ' N', B, 900, ' ' + today + 'T10:00:00+03:00', B, B, B, B, B, B, B, B, B, 'Mask x1', 'web'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [flowRow] });
  const opt = { created, createdPage: 3, provinces: { 'gid://shopify/Order/1': 'Dakahlia', 'gid://shopify/Order/2': 'Giza' } };
  const calls = fakeShopify(e, [], opt);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick();
  const sh = e.ss.getSheetByName('Shopify Orders');
  assert.ok(sh && sh.hidden, 'تاب مخفي');
  const tab = sh.getDataRange().getValues();
  assert.ok(!tab.flat().some(v => /\+2010|^X$/.test(String(v))), 'مفيش اسم ولا تليفون');
  assert.equal(e.doc.SHOP_ORDERS_READY, '1');
  assert.match(calls.filter(x => /"q":"created_at/.test(String((x.p || {}).payload)))[0].p.payload, /2026-10-13T09:00:00Z/, 'أول قراية من آخر الأرشيف');
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1), by = id => raw.find(r => r[0] === 'gid://shopify/Order/' + id);
  assert.equal(by(99), undefined, 'شيت الفلو مابقاش بيتقري');
  assert.deepEqual([by(1)[3], by(1)[6], by(1)[7], by(1)[8], by(1)[16], by(1)[17]],
    ['META', 'Lip Oil x2 | Blush x1', 500, 'Dakahlia', '120256366878574660', '120256366881434660']);
  assert.deepEqual([by(2)[3], by(3)[3], by(4)[3]], ['MANUAL', 'META', 'DIRECT']);
  assert.deepEqual([by(2)[8], by(3)[8], by(4)[8]], ['Giza', '', 'القاهرة'], 'المحافظة من عنوان الشحن، وإلا من الفورم');
  assert.equal(raw.filter(r => /Order\/[1-4]$/.test(r[0])).length, 4);
  const health = e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n');
  assert.match(health, /مصدر الأوردرات أبليكيشن شوبيفاي ✓/);
  assert.match(health, /الأوردرات من شوبيفاي \(الأبليكيشن\) .*✓ 4 أوردر اتقرا/);
  assert.match(health, /مطابقة الأوردرات مع شوبيفاي .*✓ آخر 7 أيام/);
  assert.match(health, /محافظة الأوردرات .*✓ المحافظة من عنوان الشحن/);
  // لو شوبيفاي عنده أوردر الشيت مافيهوش، Health بيقول
  const y = e.c.shiftKey_(today, -1), yUtc = e.c.Utilities.parseDate(y + ' 00:00', 'Africa/Cairo', 'yyyy-MM-dd HH:mm').toISOString().replace(/\.\d+Z$/, 'Z');
  opt.extraCount = { [yUtc]: 1 };
  e.c.checkShopifyOrders_();
  assert.match(e.doc.STATUS_SHOP_ORDERS_CHECK, /⚠️ مش متطابق: .* شوبيفاي 1 والشيت 0/);
  delete opt.extraCount;
  // التحديث الجاي بيرجع 6 ساعات بس، والأوردر الجديد بيتضاف تحت، واللي اتغير بيتكتب تاني مكانه
  created.push(order(5, '08:00', { customAttributes: attrs({ utm_source: 'tiktok', utm_campaign: 'Camp' }) }));
  created[2].customerJourneySummary.lastVisit.utmParameters = { source: 'facebook', campaign: 'Spring', content: '', term: '' };
  e.c.liveTick();
  const last = calls.filter(x => /"q":"created_at/.test(String((x.p || {}).payload))).pop();
  assert.match(last.p.payload, new RegExp(today + 'T01:30:00Z'), 'آخر أوردر 7:30 ناقص 6 ساعات');
  const tab2 = e.ss.getSheetByName('Shopify Orders').getDataRange().getValues().slice(1);
  assert.deepEqual(tab2.map(r => r[0].split('/').pop()), ['1', '2', '3', '4', '5'], 'من الأقدم للأحدث، من غير تكرار');
  assert.equal(tab2[2][4], 'facebook', 'زيارة أوردر 3 بقت جاهزة');
  const raw2 = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  assert.equal(raw2.find(r => r[0] === 'gid://shopify/Order/5')[3], 'TIKTOK');
  // المحافظات من الأبليكيشن (أوردر 1 من حساب مش في الشيت، فمش في تاب المحافظات)
  e.c.writeGovTab_();
  const gov = e.ss.getSheetByName('المحافظات').getDataRange().getValues().map(r => r.join(' ')).join('\n');
  assert.match(gov, /\nالقاهرة 1 /);
  assert.match(gov, /المحافظة من أبليكيشن شوبيفاي مع كل تحديث/);
});

test('الأوردرات من أبليكيشن شوبيفاي: لو شوبيفاي مابيدّيش عنوان الشحن، المحافظة من الفورم والأوردرات ماتقفش', () => {
  const probe = env(), today = probe.c.todayKey_();
  const created = [{ id: 'gid://shopify/Order/1', createdAt: today + 'T06:00:00Z', sourceName: '4655075', originalTotalPriceSet: { shopMoney: { amount: '500.0' } },
    customAttributes: [{ key: 'المحافظة', value: 'الجيزة' }, { key: 'Order Referrer', value: 'Direct(Chancestoreegy)' }],
    lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1 }] }, customerJourneySummary: { lastVisit: null } }];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  fakeShopify(e, [], { created, addrError: true });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  assert.deepEqual(raw.map(r => [r[0], r[3], r[8]]), [['gid://shopify/Order/1', 'DIRECT', 'الجيزة']]);
  assert.equal(e.doc.SHOP_ORDERS_NO_ADDR, today, 'مابيسألش تاني لحد بكره');
  assert.match(e.doc.STATUS_SHOP_ORDERS_ADDR, /⚠️ شوبيفاي مابيدّيش الأبليكيشن عنوان الشحن/);
});

test('الأوردرات من أبليكيشن شوبيفاي: أوردر فيه أكتر من 30 منتج، وغلط عابر في العنوان مابيمسحش المحافظة، والتاب لو اتمسح بيتقري من الأول', () => {
  const probe = env(), today = probe.c.todayKey_();
  const big = { id: 'gid://shopify/Order/1', createdAt: today + 'T06:00:00Z', sourceName: 'web', originalTotalPriceSet: { shopMoney: { amount: '9000.0' } },
    customAttributes: [], lineItems: { nodes: Array.from({ length: 30 }, (_, i) => ({ title: 'P' + i, quantity: 1 })), pageInfo: { hasNextPage: true, endCursor: 'c30' } },
    customerJourneySummary: { lastVisit: null } };
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  const opt = { created: [big], provinces: { 'gid://shopify/Order/1': 'Cairo' } };
  const calls = fakeShopify(e, [], opt), fetch0 = e.c.UrlFetchApp.fetch;
  e.c.UrlFetchApp.fetch = (url, p) => {
    if (/graphql/.test(url) && /order\(id/.test(JSON.parse(p.payload).query)) {
      calls.push({ url, p });
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: { order: { lineItems: {
        nodes: [{ title: 'P30', quantity: 2 }, { title: 'P31', quantity: 1 }], pageInfo: { hasNextPage: false } } } } }) };
    }
    if (opt.addrDown && /graphql/.test(url) && /nodes\(ids/.test(JSON.parse(p.payload).query)) return { getResponseCode: () => 502, getContentText: () => 'Bad gateway' };
    return fetch0(url, p);
  };
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick();
  const row = () => e.ss.getSheetByName('Shopify Orders').getDataRange().getValues()[1];
  assert.equal(row()[3].split(' | ').length, 32, 'كل المنتجات الـ 32');
  assert.match(row()[3], /P30 x2 \| P31 x1$/);
  assert.equal(row()[16], 'Cairo');
  // الطلب الجاي العنوان وقع (502): المحافظة اللي اتقرت بتفضل، وبيسأل تاني المرة الجاية
  opt.addrDown = true;
  e.c.liveTick();
  assert.equal(row()[16], 'Cairo');
  assert.equal(e.doc.SHOP_ORDERS_NO_ADDR, undefined);
  assert.match(e.doc.STATUS_SHOP_ORDERS_ADDR, /هيتقري تاني/);
  // التاب اتمسح: بيتقري من أول الأرشيف تاني
  const t0 = e.ss.getSheetByName('Shopify Orders');
  t0.getRange(2, 1, t0.getLastRow() - 1, t0.getLastColumn()).clearContent(); // التاب اتفضى
  e.c.liveTick();
  const q = calls.filter(x => /"q":"created_at/.test(String((x.p || {}).payload))).pop();
  assert.match(q.p.payload, /2026-10-13T09:00:00Z/);
  assert.equal(e.ss.getSheetByName('Shopify Orders').getDataRange().getValues().length, 2);
});

test('الأوردرات من أبليكيشن شوبيفاي: لو القراية الأولى ماخلصتش أو شوبيفاي رفض، الأوردرات بتفضل من شيت الفلو', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)';
  const flowRow = ['gid://shopify/Order/99', ' #99', ' N', B, 900, ' ' + today + 'T10:00:00+03:00', B, B, B, B, B, B, B, B, B, 'Mask x1', 'web'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [flowRow] });
  fakeShopify(e, [], { ordersError: true });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick();
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  assert.ok(raw.some(r => r[0] === 'gid://shopify/Order/99'));
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'),
    /الأوردرات من شوبيفاي \(الأبليكيشن\) .*✗ شوبيفاي رفض الطلب \(403\).*الأوردرات لسه من شيت الفلو/);
});

test('شوبيفاي: من غير ربط، التحديث مابيكلمش شوبيفاي خالص', () => {
  const e = env(), calls = fakeShopify(e, []);
  e.c.setupAll(); e.c.liveTick();
  assert.equal(calls.length, 0);
  assert.equal(e.ss.getSheetByName('Order Status'), null);
});

/* ---------- تاب Shopify (30_shopify_tab.gs) ---------- */

test('تاب Shopify: التشخيص بيقول معنى التغيير في الزيارات والأوردرات ومتوسط الأوردر', () => {
  const c = env().c, t = x => Object.assign(c.shopTabZero_(), x);
  const base = { sessions: 1000, atc: 80, checkout: 40, done: 20, orders: 20, value: 20000, total: 20000 };
  const d = (a, b) => Array.from(c.shopTabDiagnose_(t(Object.assign({}, base, a)), t(Object.assign({}, base, b))));
  assert.match(d({}, {})[0], /^الزيارات والأوردرات زي ما هم/);
  assert.match(d({}, {})[1], /^متوسط الأوردر زي ما هو/);
  assert.match(d({ sessions: 1200, done: 24, orders: 24, value: 24000 }, {})[0], /^الزيارات زادت 20% والأوردرات زادت معاها 20%: نمو طبيعي/);
  const weak = d({ sessions: 1300, done: 20, orders: 20, atc: 80 }, {});
  assert.match(weak[0], /^الزيارات زادت 30% والأوردرات مازادتش، فالتحويل قل 23%: الزيارات الجديدة ضعيفة/);
  assert.match(weak[0], /أكتر خطوة وقعت: الإضافة للسلة/, 'نفس عدد الإضافات على زيارات أكتر');
  assert.match(d({ done: 14, orders: 14, value: 14000, checkout: 40 }, {})[0], /^الزيارات زي ما هي والأوردرات قلت 30%: المشكلة في الموقع نفسه.*أكتر خطوة وقعت: إتمام الطلب/);
  assert.match(d({ sessions: 700, done: 14, orders: 14, value: 14000 }, {})[0], /^الزيارات قلت 30% والأوردرات قلت معاها 30%: المشكلة في الترافيك/);
  assert.match(d({ sessions: 700 }, {})[0], /^الزيارات قلت 30% بس الأوردرات ماقلتش، فالتحويل زاد 43%: زيارات أقل بس أحسن/);
  assert.match(d({ value: 16000 }, {})[1], /^متوسط الأوردر قل 20%: منتج أرخص/);
  assert.match(d({ value: 24000 }, {})[1], /^متوسط الأوردر زاد 20%: الباندل أو الأبسيل/);
  assert.match(d({ total: 12000, reversals: 8000 }, { reversals: 1000 })[1], /بسبب مرتجعات وإلغاء اتسجلوا النهارده/);
  assert.match(d({ sessions: 100 }, {})[0], /^لسه بدري/, 'أرقام قليلة');
  const cut = c.shopTabCut_({ D: { 3: t({ sessions: 10 }), 4: t({ sessions: 60 }), 5: t({ sessions: 99 }) } }, 'D', 4, 0.5);
  assert.equal(cut.sessions, 40, 'الساعات اللي قبل الساعة دي كاملة، والساعة دي بنسبة اللي فات منها');
});

test('تاب Shopify: بيتقري من شوبيفاي مع التحديث ويترسم: النهارده، والمنتجات الخلصانة، والكليكات، ويوم بيوم، والساعات، والعملاء', () => {
  const probe = env(), today = probe.c.todayKey_(), y = probe.c.shiftKey_(today, -1), w = probe.c.shiftKey_(today, -7);
  const at0 = k => new Date(k + 'T00:00:00+02:00').toISOString(); // أول ساعة في اليوم بتوقيت القاهرة
  const SET = '120251308872640297';
  const e = env({ ads: { [A1]: [Object.assign(adRow(today, '111', 1000), { adset_id: SET })] },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 0, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 9, 250]] });
  const queries = [];
  const ql = q => {
    queries.push(q);
    const S = ['hour', 'sessions', 'sessions_with_cart_additions', 'sessions_that_reached_checkout', 'sessions_that_completed_checkout', 'bounce_rate'];
    if (/^FROM sessions .*TIMESERIES hour/.test(q)) return { columns: S, rows: [[at0(today), '1000', '80', '40', '20', '0.5'], [at0(y), '800', '64', '32', '20', '0.5'], [at0(w), '1000', '80', '40', '20', '0.5']] };
    if (/^FROM sales .*TIMESERIES hour/.test(q)) return { columns: ['hour', 'orders', 'gross_sales', 'discounts', 'sales_reversals', 'total_sales'],
      rows: [[at0(today), '20', '21000', '-1000', '-500', '19500'], [at0(y), '20', '20000', '0', '0', '20000'], [at0(w), '20', '20000', '0', '0', '20000']] };
    if (/landing_page_path/.test(q)) return { columns: ['landing_page_path', 'sessions'], rows: /SINCE (\S+) UNTIL \1/.test(q)
      ? [['/ar/products/lip-oil', '50'], ['/products/blush', '30']] : [['/ar/products/lip-oil', '300'], ['/products/blush', '200']] };
    if (/new_or_returning_customer TIMESERIES day/.test(q)) return { columns: ['day', 'new_or_returning_customer', 'orders', 'total_sales'],
      rows: [[y, 'New', '15', '15000'], [y, 'Returning', '5', '5000'], [y, '', '1', '-100']] };
    if (/new_or_returning_customer/.test(q)) return { columns: ['new_or_returning_customer', 'orders', 'total_sales'], rows: [['New', '12', '15000'], ['Returning', '8', '4500']] };
    if (/^FROM sessions .*TIMESERIES day/.test(q) && !/utm_term/.test(q)) return { columns: ['day'].concat(S.slice(1)), rows: [[y, '800', '64', '32', '20', '0.5']] };
    if (/^FROM sales .*TIMESERIES day/.test(q)) return { columns: ['day', 'orders', 'gross_sales', 'discounts', 'sales_reversals', 'total_sales'], rows: [[y, '20', '20000', '0', '0', '20000']] };
    if (/day_of_week/.test(q)) return { columns: ['day_of_week', 'hour_of_day', 'orders'], rows: [['5', '20', '12'], ['0', '9', '3']] }; // السبت 8 بالليل، الاتنين 9 الصبح
    if (/utm_term/.test(q)) return { columns: ['day', 'utm_term', 'sessions'], rows: [[today, SET, '300'], [today, '120256366881430102', '999'], [today, '', '500']] };
    if (/session_device_type/.test(q)) return { columns: ['session_device_type', 'sessions'], rows: [['mobile', '900'], ['other', '100']] };
    if (/session_region/.test(q)) return { columns: ['session_region', 'sessions'], rows: [['Cairo Governorate', '600'], ['', '100']] };
    if (/order_referrer/.test(q)) return { columns: ['order_referrer_source', 'order_referrer_name', 'orders', 'total_sales'], rows: [['', '', '90', '9000'], ['social', 'facebook', '10', '1000']] };
    return { columns: [], rows: [] };
  };
  fakeShopify(e, [], { ql: ql });
  const all = e.c.UrlFetchApp.fetchAll;
  const hourly = () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: [{ hourly_stats_aggregated_by_advertiser_time_zone: '00:00:00 - 00:59:59', spend: '100' }] }) });
  e.c.UrlFetchApp.fetchAll = reqs => all(reqs).map((r, i) => (/hourly_stats/.test(reqs[i].url) ? hourly() : /fields=outbound_clicks/.test(reqs[i].url) // الكليكات من Meta
    ? { getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: reqs[i].url.indexOf('act_' + A1) >= 0
      ? [{ date_start: today, outbound_clicks: [{ action_type: 'outbound_click', value: '400' }] }] : [] }) } : r));
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  const api = [], probApi = [];
  let chartId = 500;
  e.c.Sheets = { Spreadsheets: { batchUpdate: (body, id) => { // Sheets API (الخدمة المتقدمة): كروت Scorecard في Today
    // كروت المشاكل (40_today_problems.gs، ليها لون خلفية) في probApi، وكروت شوبيفاي في api
    const isProb = r => !!(((r.addChart && r.addChart.chart.spec) || (r.updateChartSpec && r.updateChartSpec.spec) || {}).backgroundColorStyle);
    (body.requests.some(isProb) ? probApi : api).push(body.requests);
    const today = e.ss.getSheetByName('Today');
    return { replies: body.requests.map(r => {
      if (!r.addChart) return {};
      const ch = { getChartId: () => ch.id, id: ++chartId, spec: r.addChart.chart.spec };
      (today.charts = today.charts || []).push(ch);
      return { addChart: { chart: { chartId: ch.id } } };
    }) };
  } } };
  e.c.setupAll();
  e.c.liveTick();
  const sh = e.ss.getSheetByName('Shopify'), data = e.ss.getSheetByName('Shopify Data');
  assert.ok(sh && data && !data.hidden, 'التاب اتعمل، وداتا الرسوم في تاب ظاهر (الرسوم بتطلع فاضية من تاب مخفي)');
  const sessionQs = queries.filter(q => /^FROM sessions /.test(q));
  assert.ok(sessionQs.length >= 6, 'كل قرايات الزيارات اتعملت');
  sessionQs.forEach(q => assert.match(q, /WHERE (.* AND )?human_or_bot_session = 'human' /, 'الزيارات من غير البوتات، زي شوبيفاي: ' + q));
  assert.ok(queries.length >= 12 && queries.every(q => /^FROM /.test(q)), 'تقارير بس');
  const v = sh.getDataRange().getValues(), at = t => { for (let r = 0; r < v.length; r++) { const c = v[r].indexOf(t); if (c >= 0) return [r, c]; } return null; };
  const card = t => { const p = at(t); return [v[p[0] + 1][p[1]], v[p[0] + 2][p[1]], v[p[0] + 3][p[1]]]; };
  assert.equal(card('Sessions')[0], 1000);
  assert.match(card('Sessions')[1], /^إمبارح: /);
  assert.equal(card('Orders')[0], 20);
  assert.equal(card('AOV')[0], 1000, '(21000 − 1000) ÷ 20');
  assert.equal(card('Conversion rate')[0], 0.02);
  assert.ok(v.some(r => /^قدام إمبارح: الزيارات/.test(String(r[0]))), 'سطر التشخيص');
  const dv = data.getDataRange().getValues(), blockOf = h => { const c = dv[0].indexOf(h); const out = []; for (let r = 1; r < dv.length && dv[r][c] !== ''; r++) out.push(dv[r].slice(c, c + 3)); return out; };
  assert.deepEqual(blockOf('المنتج'), [['Lip Oil', 50, 300]], 'Lip Oil خلص، و Blush لسه فيه ستوك');
  const days = blockOf('اليوم'), t0 = days[days.length - 1], y0 = days[days.length - 2];
  assert.deepEqual(t0, ['النهارده', 1000, 19500]);
  assert.deepEqual(y0, [Number(y.slice(8, 10)) + '/' + Number(y.slice(5, 7)), 800, 20000]);
  const ci = dv[0].indexOf('الأكاونتات كلها');
  assert.equal(dv[14][ci], 0.75, 'النهارده: 300 زيارة من الـ Ad set اللي في Ads Raw ÷ 400 كليك، والحساب اللي مش معانا مش محسوب');
  assert.deepEqual(blockOf('الشهر').length, 4);
  const charts = sh.getCharts(), title = ch => (ch.calls.find(x => x[0] === 'setOption' && x[1][0] === 'title') || [0, []])[1][1];
  assert.equal(charts.length, 13);
  assert.ok(charts.every(ch => !ch.calls.some(x => x[0] === 'setOption' && x[1][0] === 'chartArea')), 'من غير chartArea: جوجل بيرسم برا البوكس');
  assert.ok(charts.every(ch => ch.calls.some(x => x[0] === 'setHiddenDimensionStrategy' && x[1][0] === 'SHOW_BOTH')), 'الرسوم بتعرض الداتا حتى لو صفوفها مخفية');
  assert.match(title(charts[0]), /^زيارات على منتجات خلصانة/);
  assert.match(title(charts[2]), /^Sessions over time/);
  const pos = charts.map(ch => ch.calls.find(x => x[0] === 'setPosition')[1].slice(0, 2));
  assert.deepEqual([pos[0][1], pos[1][1], pos[0][0] === pos[1][0]], [1, 25, true], 'رسمتين في الصف');
  const heatAt = at('السبت');
  assert.equal(v[heatAt[0]][4 + 20], 3, 'السبت 8 بالليل: 12 أوردر ÷ 4 أسابيع');
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /تاب Shopify .*✓ اتقرا/);
  const tv = e.ss.getSheetByName('Today').getDataRange().getValues();
  assert.match(String(tv[0][0]), /DAILY AD CLOSING/, 'Today زي ما هو من فوق');
  assert.deepEqual(tv.slice(7, 15).map(r => r.slice(0, 2)), [['Ad spend (Meta)', 1000], ['Sessions', 1000], ['Total sales', 19500], ['Orders', 20],
    ['Conversion rate', 0.02], ['AOV', 1000], ['Bounce rate', 0.5], ['Gross sales', 21000]],
    'أرقام الكروت في الخلايا اللي تحتها، من صف 8 (صرف Meta بالساعة 300 متأخر، فالكارت بياخد صرف النهارده اللحظي من Ads Raw: 1000). Gross sales قبل الخصم والمرتجعات');
  assert.deepEqual(tv.slice(14, 15).map(r => r.slice(2, 3)), [[20000]], 'Gross sales إمبارح لحد نفس الساعة');
  assert.equal(tv[17][0], 'PLATFORM', 'جدول الأكاونتات تحت الكروت بـ 10 صفوف');
  assert.equal(api.length, 1);
  const adds = api[0].filter(r => r.addChart).map(r => r.addChart.chart);
  assert.equal(adds.length, 8, '8 كروت');
  assert.deepEqual(Array.from(adds.map(a => a.spec.title)), ['Ad spend (Meta)', 'Sessions', 'Total sales', 'Orders', 'Conversion rate', 'AOV', 'Bounce rate',
    'Gross sales']);
  const sc = adds[1].spec.scorecardChart, src = x => x.sourceRange.sources[0];
  assert.equal(src(adds[7].spec.scorecardChart.keyValueData).startRowIndex, 14, 'Gross sales: النهارده من B15');
  assert.deepEqual([src(sc.keyValueData).startRowIndex, src(sc.keyValueData).startColumnIndex, src(sc.baselineValueData).startColumnIndex], [8, 1, 2],
    'Sessions: النهارده من B9 وإمبارح من C9');
  assert.equal(sc.baselineValueFormat.comparisonType, 'PERCENTAGE_DIFFERENCE');
  const wd = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'][new Date(e.c.todayKey_() + 'T12:00:00Z').getUTCDay()];
  assert.equal(adds[1].spec.subtitle.indexOf('\u200F\u202B' + wd + ' اللي فات: 1,000'), 0, 'نفس يوم النهارده الأسبوع اللي فات');
  const cpos = adds.map(a => a.position.overlayPosition);
  assert.deepEqual([cpos[0].anchorCell.rowIndex, cpos[0].anchorCell.columnIndex, cpos[3].offsetXPixels, cpos[4].offsetYPixels], [7, 0, 654, 102], '4 في الصف تحت عنوان الجدول');
  assert.equal(String(v[3][0]), 'Sessions', 'تاب Shopify من غير كارت الصرف ومن غير عنوان');
  assert.ok(!at('Gross sales'), 'كارت Gross sales في Today بس');
  assert.ok(!v.some(r => /^النهارده لحد/.test(String(r[0]))), 'مفيش عنوان فوق الكروت');
  const n = queries.length;
  e.c.liveTick();
  assert.equal(queries.length - n, 6, 'التحديث الجاي بيقرا النهارده بس (و Total sales والشحن يوم بيوم لـ NET SALES في Closing)، والباقي كل 3 ساعات');
  assert.equal(sh.getCharts()[0], charts[0], 'الرسوم مااتعملتش تاني: الداتا تحتها بتتحدث لوحدها');
  const later = api.slice(1).reduce((a, x) => a.concat(x), []);
  assert.ok(later.every(r => r.updateChartSpec), 'التحديث بيغير أرقام الكروت بس، مكانها وحجمها زي ما هم');
  const td = e.ss.getSheetByName('Today');
  td.charts = td.charts.slice(1); // حد مسح كارت الصرف
  e.doc.TODAY_CARD_CHARTS_SIG = 'x'; e.c.gridReset_('Today');
  e.doc.TODAY_TOP_AT = '0'; // تحديث الـ 5 دقايق مارسمش الكروت من بدري: التحديث العادي بيرسمها بداله
  e.c.liveTick();
  assert.deepEqual(Array.from(api[api.length - 1].filter(r => r.addChart).map(r => r.addChart.chart.spec.title)), ['Ad spend (Meta)'], 'الكارت اللي اتمسح بيرجع لوحده');
  // الكروت بالشهر: الاختيار في B7، وتريجر التعديل بيقلب الكروت على طول من الأرقام المتخزنة
  assert.equal(tv[6][1], 'النهارده', 'الاختيار في B7، والأول النهارده');
  assert.ok(e.triggers.some(t => t.getHandlerFunction() === 'todayCardsEdit'), 'تريجر التعديل اتعمل لوحده');
  const sameMonth = y.slice(0, 7) === today.slice(0, 7), months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const p = today.split('-').map(Number), last = months[new Date(Date.UTC(p[0], p[1] - 2, 1)).getUTCMonth()];
  const n0 = queries.length;
  td.getRange(7, 2).setValue('الشهر ده');
  e.c.todayCardsEdit({ range: td.getRange(7, 2) });
  assert.equal(queries.length, n0, 'التبديل مابيقراش حاجة من شوبيفاي');
  const mv = td.getDataRange().getValues(), row = t => mv.find(r => r[0] === t);
  assert.equal(row('Sessions')[1], 1000 + (sameMonth ? 800 : 0), 'من أول الشهر: الأيام اللي فاتت من الجزء اللي بيتقري كل 3 ساعات + النهارده لحد دلوقتي');
  assert.equal(row('Orders')[1], 20 + (sameMonth ? 20 : 0));
  assert.equal(row('Gross sales')[1], 21000 + (sameMonth ? 20000 : 0));
  assert.equal(row('Ad spend (Meta)')[1], 1000, 'صرف الشهر: أيام Meta اللي فاتت (مفيش صرف قبل النهارده هنا) + النهارده اللحظي');
  assert.match(String(mv[6][2]), new RegExp('^من أول ' + months[p[1] - 1] + ' لحد دلوقتي. التغيير عن ' + last + ' (كله|لحد ' + Math.min(p[2], 31) + ')'));
  const ups = api[api.length - 1].filter(r => r.updateChartSpec).map(r => r.updateChartSpec.spec);
  assert.equal(ups.length, 8, 'الكروت كلها اتحدثت مكانها');
  assert.match(ups[1].scorecardChart.baselineValueFormat.description, new RegExp('عن ' + last));
  td.getRange(7, 2).setValue('النهارده');
  e.c.todayCardsEdit({ range: td.getRange(7, 2) });
  assert.equal(td.getDataRange().getValues().find(r => r[0] === 'Sessions')[1], 1000, 'ورجعت للنهارده');
  assert.equal(api[api.length - 1].filter(r => r.updateChartSpec)[1].updateChartSpec.spec.scorecardChart.baselineValueFormat.description, 'عن إمبارح');
  td.getRange(7, 2).setValue('الشهر ده');
  e.c.gridReset_('Today'); e.doc.TODAY_TOP_AT = '0';
  e.c.liveTick();
  assert.equal(e.ss.getSheetByName('Today').getDataRange().getValues().find(r => r[0] === 'Sessions')[1], 1000 + (sameMonth ? 800 : 0), 'التحديث الجاي بيفضل على الشهر');
  // كل 5 دقايق: الكروت (شوبيفاي بالساعة وصرف Meta بالساعة) وجدول الحسابات بس، من غير ما التاب كله يترسم
  setCfg(e, 'sync.fast_off_hours', '0-0');
  const q5 = queries.length, a5 = api.length;
  e.doc.TODAY_TOP_AT = '0';
  e.c.todayTick();
  assert.match(e.c.getStatus_('TODAY_FAST'), /✓ \d+ث — أوردرات/, 'من غير ما التاب كله يترسم');
  assert.equal(queries.length - q5, 2, 'من شوبيفاي الزيارات والمبيعات بالساعة بس');
  assert.ok(api.slice(a5).every(reqs => reqs.every(r => r.updateChartSpec)), 'الكروت مكانها، أرقامها بس اللي بتتغير');
  const t5 = e.ss.getSheetByName('Today').getDataRange().getValues();
  assert.equal(t5.find(r => r[0] === 'Sessions')[1], 1000 + (sameMonth ? 800 : 0), 'وعلى الشهر زي ما هو مختار');
  assert.equal(t5[6][1], 'الشهر ده');
  assert.equal(t5[17][0], 'PLATFORM', 'جدول الأكاونتات مكانه');
});

test('Today: من غير خدمة Google Sheets API، مكان الكروت فيه سطر بيقول تعمل إيه', () => {
  const e = env();
  fakeShopify(e, []);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick();
  const tv = e.ss.getSheetByName('Today').getDataRange().getValues();
  assert.match(String(tv[7][0]), /فعّل Google Sheets API/);
  assert.equal(tv[9][0], 'PLATFORM');
});

test('ربط الإعلانات: إعلان معمول من بوست (اللينك مش متاح) بيتربط بالمنتج من اسمه الكامل في نص الإعلان، والإعلان الجديد اللي لسه ماصرفش بيتحسب على منتجه في الستوك', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  const flow = (id, day, products) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, B, B, B, 'Direct(Chancestoreegy)', products, '4655075'];
  const post = body => ({ creative: { body, effective_object_story_id: '107_109' } });
  const e = env({ orderHead: FLOW_HEAD, ads: { [A1]: [adRow(today, '444', 200, 'MB video 05'), adRow(today, '666', 50, 'Offer'), adRow(today, '777', 30, 'Lips')] },
    activeAds: { [A1]: ['444', '555', '666'] },
    creatives: { 555: 'https://chance-cosmetics.com/products/eye-pen' },
    objects: {
      444: post('شفايف ناعمة زي المارشميلو 😍\nمع Sheglam Marshmallow Puff Lip Pen متوفر بدرجاته دلوقتي'),
      666: post('عروض Black Friday على منتجات SHEGLAM كلها'), // مفيش اسم منتج: يفضل مش مربوط
      777: post('Sheglam Marshmallow Puff Lip Pen Set و Sheglam Marshmallow Puff Lip Pen'), // الاسم الأطول بيكسب لو الاتنين جوه بعض
    },
    stock: [['P1', 'V1', 'Sheglam Marshmallow Puff Lip Pen', 'Default Title', 'MP', 'marshmallow-pen', 20, 350],
      ['P2', 'V2', 'Eye Pen', 'Default Title', 'EP', 'eye-pen', 30, 150],
      ['P3', 'V3', 'Sheglam Marshmallow Puff Lip Pen Set', 'Default Title', 'MS', 'marshmallow-set', 9, 900]],
    orders: [flow(1, d(1), 'Sheglam Marshmallow Puff Lip Pen x5'), flow(2, d(2), 'Sheglam Marshmallow Puff Lip Pen x5')] });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const map = e.ss.getSheetByName('Ad Map').getDataRange().getValues(), head = map[0], row = id => map.find(r => r[0] === id);
  assert.equal(head[20], 'Ad text');
  const r444 = row('444');
  assert.deepEqual([r444[9], r444[11], r444[12]], ['TEXT', 'Sheglam Marshmallow Puff Lip Pen', '✅']);
  assert.match(r444[20], /Sheglam Marshmallow Puff Lip Pen/);
  assert.deepEqual([row('666')[9], row('666')[12]], ['NONE', '❌']);
  assert.equal(row('777')[11], 'Sheglam Marshmallow Puff Lip Pen Set');
  const spend = n => e.c.dailyRows_().filter(r => r[0] === today && r[1] === 'META' && r[2] === n).reduce((a, r) => a + r[3], 0);
  assert.equal(spend('Sheglam Marshmallow Puff Lip Pen'), 200);
  // 555 شغال ولسه ماصرفش (مش في Ad Map): منتجه من اللينك، فبيظهر في "عليها إعلانات"
  assert.equal(row('555'), undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(e.c.activeMap_())), { 'Sheglam Marshmallow Puff Lip Pen': 1, 'Eye Pen': 1, '❌ صرف مش مربوط بمنتج': 1 });
  const v = e.ss.getSheetByName('Today').getDataRange().getValues(), i = v.findIndex(r => r[0] === 'منتجات عليها إعلانات شغالة');
  assert.deepEqual(v.slice(i + 1, i + 3).map(r => r[0]), ['Sheglam Marshmallow Puff Lip Pen', 'Eye Pen']);
  // المرة الجاية مابيقراش لينك 555 تاني
  const before = e.requests.filter(u => /\/555\?/.test(u)).length;
  e.c.refreshActive_();
  assert.equal(e.requests.filter(u => /\/555\?/.test(u)).length, before);
});

test('الأوردرات من أبليكيشن شوبيفاي: القطع اللي اتشالت من الأوردر بعد ما اتعمل مش متباعة، والأوردر اللي اتعدل بعد ما اتقرا بيتصلح', () => {
  const probe = env(), today = probe.c.todayKey_();
  const order = (id, hm, lines, x) => Object.assign({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T' + hm + ':00Z', sourceName: 'web',
    cancelledAt: null, originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [], lineItems: { nodes: lines },
    customerJourneySummary: { lastVisit: null } }, x || {});
  const created = [
    order(1, '06:00', [{ title: 'Lip Oil', quantity: 2, currentQuantity: 1 }, { title: 'Blush', quantity: 1, currentQuantity: 0 }]),
    order(2, '06:30', [{ title: 'Lip Oil', quantity: 1, currentQuantity: 0 }], { cancelledAt: today + 'T07:00:00Z' }),
    // أوردر 3 من امبارح: برا الـ 6 ساعات اللي القراية بترجعهم، فالتعديل مابيوصلش غير من حالة الأوردر
    order(3, '07:00', [{ title: 'Lip Oil', quantity: 1, currentQuantity: 1 }], { createdAt: probe.c.shiftKey_(today, -1) + 'T07:00:00Z' })];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  const opt = { created, editedNow: { 'gid://shopify/Order/3': [{ title: 'Lip Oil', quantity: 1, currentQuantity: 0 }, { title: 'Mask', quantity: 2, currentQuantity: 2 }] } };
  fakeShopify(e, [shopOrder(3, today, { edited: true, updatedAt: today + 'T09:00:00Z' })], opt);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const tab = e.ss.getSheetByName('Shopify Orders').getDataRange().getValues().slice(1), items = id => tab.find(r => r[0] === 'gid://shopify/Order/' + id)[3];
  assert.equal(items(1), 'Lip Oil x1', 'قطعة Lip Oil و Blush اتشالوا');
  assert.equal(items(2), 'Lip Oil x1', 'الملغي بيفضل باللي اتطلب');
  assert.equal(items(3), 'Mask x2', 'اتعدل بعد ما اتقرا');
  const raw = e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1);
  assert.equal(raw.find(r => r[0] === 'gid://shopify/Order/3')[6], 'Mask x2');
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /الأوردرات اللي اتعدلت في شوبيفاي .*✓ 1 أوردر اتعدل في شوبيفاي/);
  assert.equal(e.doc.SHOP_ORDERS_EDITED, undefined, 'الطابور فضي');
});

test('Campaign Map: كامبينات الشهر ده بس، الصفحة اللي محدش سمّاها بتاخد اسمها من لينكها، والاختيار بيتطبق على كل إعلانات الكامبين والأيام اللي فاتت', () => {
  const probe = env(), today = probe.c.todayKey_(), m0 = today.slice(0, 8) + '01', lastMonth = probe.c.shiftKey_(m0, -3), B = '(blank)';
  const ad = (date, adId, spend, campId, camp) => Object.assign(adRow(date, adId, spend), { campaign_id: campId, campaign_name: camp });
  const flow = (id, products, adId) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + today + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', products, '4655075'];
  const ads = { [A1]: [ad(today, '111', 300, 'C1', 'Lip Oil | Testing'), ad(today, '1200000000222', 200, 'C2', 'Home Wear | Testing'),
    ad(today, '1200000000333', 150, 'C3', 'Flash Sale'), ad(m0, '334', 50, 'C3', 'Flash Sale'), ad(lastMonth, '999', 70, 'C9', 'Old Campaign')] };
  const creatives = { 111: 'https://chance-cosmetics.com/products/lip-oil', 1200000000222: 'https://chance-cosmetics.com/collections/cloths?sort_by=manual',
    1200000000333: 'https://chance-cosmetics.com/ar/pages/flash-sale', 334: 'https://chance-cosmetics.com/ar/pages/flash-sale', 999: 'https://chance-cosmetics.com/pages/old' };
  const e = env({ orderHead: FLOW_HEAD, ads, creatives, activeAds: { [A1]: ['111', '1200000000222', '1200000000333'] },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]],
    orders: [flow(1, 'Lip Oil x1', '1200000000222'), flow(2, 'Lip Oil x1', '1200000000333')] });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  e.c.liveTick(); e.c.liveTick();
  const sh = e.ss.getSheetByName('Campaign Map'), tab = () => sh.getDataRange().getValues();
  const camps = () => tab().slice(4).filter(r => r[9]).map(r => r.slice(0, 10));
  const pages = () => tab().slice(4).filter(r => r[11]).map(r => r.slice(11, 16));
  let v = tab();
  assert.deepEqual(v[3].slice(0, 10), ['الحالة', 'الكامبين', 'الحساب', 'إعلانات شغالة دلوقتي', 'صرف النهارده', 'صرف الشهر', 'رايحة فين', 'الشيت شايفها تبع', 'تبع إيه؟ (اختار أو اكتب)', 'Campaign ID']);
  // الشهر ده بس (Old Campaign مش موجودة). الصفحات اللي محدش سمّاها: اسمها من لينكها (مفيش كوليكشنز من شوبيفاي هنا)، فمفيش حاجة مش معروفة
  assert.deepEqual(camps().map(r => [r[0], r[1], r[5], r[6], r[7]]), [
    ['✅', 'Lip Oil | Testing', 300, 'products/lip-oil', 'Lip Oil'],
    ['✅', 'Home Wear | Testing', 200, 'collections/cloths', 'Cloths'],
    ['✅', 'Flash Sale', 200, 'pages/flash-sale', 'Flash Sale']]);
  assert.match(v[2][0], /❌ 0 .*⚠️ 0 .*✅ 3/);
  // جدول الصفحات: الصفحات اللي مش صفحة منتج بس
  assert.deepEqual(pages(), [['collections/cloths', '', '', 1, 200], ['pages/flash-sale', '', '', 1, 200]]);
  assert.equal(e.ss.getSheetByName('Ad Map').hidden, true, 'تاب الإعلانات اتخبت');
  // مفيش تحذير في Today: كل الكامبينات الشغالة معروفة
  const col = () => e.ss.getSheetByName('Today').getDataRange().getValues().map(r => String(r[0]));
  const w = col().findIndex(x => /^✅ كل الكامبينات الشغالة مربوطة بمنتجاتها/.test(x));
  assert.ok(w > col().findIndex(x => /^الستوك يكفي كام يوم/.test(x)), 'تحت جدول الستوك');
  const map = () => e.ss.getSheetByName('Ad Map').getDataRange().getValues(), row = id => map().find(r => r[0] === id);
  assert.deepEqual([row('1200000000333')[9], row('1200000000333')[11], row('1200000000222')[11]], ['PAGE', 'Flash Sale', 'Cloths']);
  // كامبين: Home Wear اسم من عندك. صفحة: لينك الفلاش سيل كامل (بالدومين والـ /ar و ?) في أول سطر فاضي، واسمها Flash Sale.
  const at = name => 5 + camps().findIndex(r => r[1] === name);
  sh.getRange(at('Home Wear | Testing'), 9).setValue('Home Wear');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'I' + at('Home Wear | Testing') } });
  assert.equal(sh.getRange(at('Home Wear | Testing'), 1).getValue(), '⏳');
  const empty = 5 + pages().length;
  sh.getRange(empty, 12).setValue('https://www.chance-cosmetics.com/ar/pages/flash-sale?utm_source=x');
  sh.getRange(empty, 13).setValue('Flash Sale');
  e.c.liveTick();
  assert.ok(camps().every(r => r[0] === '✅'), JSON.stringify(camps()));
  assert.equal(camps().find(r => r[1] === 'Home Wear | Testing')[8], 'Home Wear', 'اللي اتكتب فضل زي ما هو');
  assert.equal(camps().find(r => r[1] === 'Flash Sale')[7], 'Flash Sale');
  assert.deepEqual(pages().map(r => [r[0], r[1]]), [['collections/cloths', ''], ['pages/flash-sale', 'Flash Sale']]);
  assert.deepEqual([row('1200000000333')[9], row('334')[11], row('1200000000222')[11]], ['PAGE', 'Flash Sale', 'Home Wear']);
  // الصرف والأوردرات على الاسم، والأيام اللي فاتت كمان
  const daily = (n, d, i) => e.c.dailyRows_().filter(r => r[0] === d && r[1] === 'META' && r[2] === n).reduce((a, r) => a + r[i], 0);
  assert.deepEqual([daily('Flash Sale', today, 3), daily('Home Wear', today, 3), daily('Lip Oil', today, 3)], [m0 === today ? 200 : 150, 200, 300]);
  if (m0 !== today) assert.equal(daily('Flash Sale', m0, 3), 50);
  assert.deepEqual([daily('Home Wear', today, 8), daily('Flash Sale', today, 8)], [1, 1]);
  assert.ok(col().some(x => /^✅ كل الكامبينات الشغالة مربوطة بمنتجاتها/.test(x)));
  // الأسامي دي مش منتجات: مش في جدول الستوك
  const i = col().indexOf('منتجات عليها إعلانات شغالة');
  assert.deepEqual(col().slice(i + 1, i + 3), ['Lip Oil', 'منتجات من غير إعلانات — بتتباع 1 قطعة في اليوم أو أكتر وفاضلها 10 أيام أو أقل']);
  // كامبين جديدة رايحة لنفس الصفحة: بتتربط لوحدها
  ads[A1].push(ad(today, '1200000000444', 80, 'C4', 'Flash Sale 2'));
  creatives['1200000000444'] = 'https://chance-cosmetics.com/pages/flash-sale';
  e.c.liveTick();
  assert.deepEqual(camps().find(r => r[1] === 'Flash Sale 2').slice(0, 2), ['✅', 'Flash Sale 2']);
  assert.equal(row('1200000000444')[11], 'Flash Sale');
  // تفريغ الخانة بيشيل الاختيار: يرجع لاسم الكوليكشن من لينكه
  sh.getRange(at('Home Wear | Testing'), 9).setValue('');
  e.c.liveTick();
  assert.equal(row('1200000000222')[11], 'Cloths');
});

test('Campaign Map: لينك الصفحة بأي شكل هو نفس الصفحة، والكوليكشنز من شوبيفاي في الاختيارات', () => {
  const e = env();
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chancestoreegy.com');
  e.c.resetCaches_();
  const k = e.c.pageKeyOf_;
  assert.deepEqual([k('https://chancestoreegy.com/ar/pages/flash-sale?x=1'), k('chancestoreegy.com/pages/flash-sale/'), k('/pages/flash-sale'),
    k('pages/flash-sale'), k('http://chancestoreegy.com/'), k('https://www.chancestoreegy.com/ar'), k('https://fb.com/messenger_doc/'),
    k('https://chancestoreegy.com/collections/Makeup?filter=1')],
    ['pages/flash-sale', 'pages/flash-sale', 'pages/flash-sale', 'pages/flash-sale', 'الصفحة الرئيسية', 'الصفحة الرئيسية', '', 'collections/makeup']);
  fakeShopify(e, [], { collections: [{ handle: 'cloths', title: 'Home Wear' }, { handle: 'makeup', title: 'Makeup' }] });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  assert.equal(e.c.syncShopifyCollections_(), 2);
  assert.deepEqual(JSON.parse(JSON.stringify(e.c.shopCollections_())), { cloths: 'Home Wear', makeup: 'Makeup' });
  assert.equal(e.c.syncShopifyCollections_(), 0, 'مرة في اليوم');
});

test('Closing: GROSS SALES (المنتجات قبل الخصم ومن غير الشحن، وقت الأوردر) و NET SALES (Total sales بتاع شوبيفاي من غير الشحن) قبل REVENUE', () => {
  const probe = env(), today = probe.c.todayKey_();
  const order = (id, hm, total) => ({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T' + hm + ':00Z', sourceName: 'web', cancelledAt: null,
    originalTotalPriceSet: { shopMoney: { amount: String(total) } }, customAttributes: [], lineItems: { nodes: [{ title: 'Lip Oil', quantity: 2, currentQuantity: 2 }] },
    customerJourneySummary: { lastVisit: null } });
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  // أوردر 1: قطعتين 349 بخصم 49 وشحن 85 = 734. أوردر 2: قطعة 449 من غير خصم وشحن 85 = 534.
  const opt = { created: [order(1, '06:00', 734), order(2, '07:00', 534)],
    gross: { 'gid://shopify/Order/1': [['PRODUCT', 324.5, 24.5], ['PRODUCT', 324.5, 24.5], ['SHIPPING', 85, 0]],
      'gid://shopify/Order/2': [['PRODUCT', 449, 0], ['SHIPPING', 85, 0]] } };
  // Total sales بتاع شوبيفاي النهارده 1268 (الأوردرين بالشحن)، ومرتجع 200 من أوردر قديم اتسجل النهارده: 1068، والشحن 170
  const qls = [];
  opt.ql = q => {
    qls.push(q);
    return /^FROM sales SHOW total_sales, shipping_charges TIMESERIES day/.test(q)
      ? { columns: ['day', 'total_sales', 'shipping_charges'], rows: [[today, '1068', '170']] } : null;
  };
  fakeShopify(e, [], opt);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const tab = e.ss.getSheetByName('Shopify Orders').getDataRange().getValues();
  assert.equal(tab[0][17], 'Gross Sales');
  assert.deepEqual(tab.slice(1).map(r => r[17]), [698, 449]);
  assert.equal(tab[0][18], 'Net Sales');
  assert.deepEqual(tab.slice(1).map(r => r[18]), [649, 449]);
  const day = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, today));
  // NET SALES = Total sales من غير الشحن = 1068 − 170. و AOV زي شوبيفاي: المنتجات بعد الخصم من غير الشحن ÷ الأوردرات = 1098 ÷ 2
  assert.deepEqual([day['GROSS SALES'], day['NET SALES'], day.ROAS, day.AOV], [1147, 898, '', 549]);
  const p = today.split('-').map(Number), from = new Date(Date.UTC(p[0], p[1] - 4, 1)).toISOString().slice(0, 10);
  assert.ok(qls.includes('FROM sales SHOW total_sales, shipping_charges TIMESERIES day SINCE ' + from + ' UNTIL ' + today + ' LIMIT 1000'), 'من أول الشهر من 3 شهور');
  const month = closingRow(e.ss.getSheetByName('Closing'), 'MONTH TOTAL');
  assert.equal(month['NET SALES'], 898, 'الأيام اللي فاتت من الشهر رقمها 0 من شوبيفاي');
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /NET SALES في Closing .*✓/);
  assert.match(e.ss.getSheetByName('Health').getDataRange().getValues().map(r => r.join(' ')).join('\n'), /الجروس سيلز من شوبيفاي .*✓ 2 أوردر/);
  // أوردر جديد لسه ماتقراش الجروس بتاعه: اليوم يبان فاضي مش ناقص
  opt.created.push(order(3, '08:00', 300));
  e.c.syncOrders_();
  e.c.resetCaches_();
  e.c.writeClosing_();
  const late = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, today));
  assert.deepEqual([late['GROSS SALES'], late['NET SALES']], ['', 898], 'NET SALES من شوبيفاي نفسه، مش من الأوردرات اللي اتقرت');
});

test('Closing: GROSS SALES بعد تعديل الأوردر (المنتج اللي اتزود بيتحسب، واللي اتشال لأ)، والإلغاء مابيغيروش، والأوردر اللي اتعدل بعد ما اتقرا بيتقري تاني', () => {
  const probe = env(), today = probe.c.todayKey_();
  const order = (id, hm, total) => ({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T' + hm + ':00Z', sourceName: 'web', cancelledAt: null,
    originalTotalPriceSet: { shopMoney: { amount: String(total) } }, customAttributes: [], lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1, currentQuantity: 1 }] },
    customerJourneySummary: { lastVisit: null } });
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  // أوردر 1: طلب بـ 500، والتيم شال المنتج وحط بداله منتج بـ 300 (شوبيفاي بيحسب جروس 800). أوردر 2: 400 واتلغى (REFUND).
  const opt = { created: [order(1, '06:00', 585), order(2, '07:00', 485)],
    gross: { 'gid://shopify/Order/1': { agreements: [['ORDER', [['PRODUCT', 500, 0], ['SHIPPING', 85, 0]]], ['ORDER_EDIT', [['PRODUCT', -500, 0], ['PRODUCT', 270, 30]]]] },
      'gid://shopify/Order/2': { agreements: [['ORDER', [['PRODUCT', 400, 0], ['SHIPPING', 85, 0]]], ['REFUND', [['PRODUCT', -400, 0], ['SHIPPING', -85, 0]]]] } } };
  fakeShopify(e, [], opt);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  const cells = () => e.ss.getSheetByName('Shopify Orders').getDataRange().getValues().slice(1).map(r => [r[0].split('/').pop(), r[17], r[18]]);
  assert.deepEqual(cells(), [['1', 300, 270], ['2', 400, 400]]);
  const day = () => closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, today));
  assert.equal(day()['GROSS SALES'], 700);
  // أوردر 2 اتعدل بعد ما اتقرا: اتزود عليه منتج بـ 250، وشوبيفاي بيقول إنه اتعدل
  opt.gross['gid://shopify/Order/2'] = { agreements: [['ORDER', [['PRODUCT', 400, 0]]], ['ORDER_EDIT', [['PRODUCT', 250, 0]]]] };
  opt.editedNow = { 'gid://shopify/Order/2': [{ title: 'Lip Oil', quantity: 1, currentQuantity: 1 }, { title: 'Mask', quantity: 1, currentQuantity: 1 }] };
  e.c.queueEditedOrders_(['gid://shopify/Order/2']);
  e.c.fixEditedOrders_();
  assert.deepEqual(cells()[1], ['2', '', ''], 'اتفضى عشان يتقري تاني');
  e.c.fillGrossSales_();
  assert.deepEqual(cells()[1], ['2', 650, 650]);
  e.c.resetCaches_();
  e.c.writeClosing_();
  assert.equal(day()['GROSS SALES'], 950);
});

test('الجروس سيلز اللي اتقرا قبل ما التعديلات تتحسب بيتقري تاني مرة واحدة (آخر 59 يوم بس)', () => {
  const probe = env(), today = probe.c.todayKey_();
  const order = (id, hm) => ({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T' + hm + ':00Z', sourceName: 'web', cancelledAt: null,
    originalTotalPriceSet: { shopMoney: { amount: '585' } }, customAttributes: [], lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1, currentQuantity: 1 }] },
    customerJourneySummary: { lastVisit: null } });
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  const opt = { created: [order(1, '06:00')], gross: { 'gid://shopify/Order/1': [['PRODUCT', 500, 0], ['SHIPPING', 85, 0]] } };
  fakeShopify(e, [], opt);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick();
  const sh = e.ss.getSheetByName('Shopify Orders'), G = 18; // عمود Gross Sales
  assert.equal(sh.getRange(2, G).getValue(), 500);
  // زي شيت اتقرا قبل 1.86.0: الأوردر ده اتعدل، وأوردر قديم (أكتر من 59 يوم) رقمه بيفضل زي ما هو
  sh.appendRow(['gid://shopify/Order/9', '2026-01-01T10:00:00Z', 100, 'Mask x1', '', '', '', '', '', '', '', '', '', '', '', 'web', '', 77, 77, '-', '-']);
  opt.gross['gid://shopify/Order/1'] = { agreements: [['ORDER', [['PRODUCT', 500, 0]]], ['ORDER_EDIT', [['PRODUCT', 200, 0]]]] };
  delete e.doc.SHOP_GROSS_V;
  e.c.fillGrossSales_();
  assert.equal(sh.getRange(2, G).getValue(), 700);
  assert.equal(sh.getRange(3, G).getValue(), 77, 'القديم مااتمسحش');
  assert.equal(e.doc.SHOP_GROSS_V, '2');
});

test('أوردر اتمسح من شوبيفاي: بيتشال من الشيت كله، و GROSS SALES اليوم مايفضلش فاضي، ومطابقة آخر 7 أيام بتلاقي اللي اتمسح بعد كده', () => {
  const probe = env(), today = probe.c.todayKey_(), y = probe.c.shiftKey_(today, -2);
  const order = (id, day, hm, total) => ({ id: 'gid://shopify/Order/' + id, createdAt: day + 'T' + hm + ':00Z', sourceName: 'web', cancelledAt: null,
    originalTotalPriceSet: { shopMoney: { amount: String(total) } }, customAttributes: [], lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1, currentQuantity: 1 }] },
    customerJourneySummary: { lastVisit: null } });
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  const g = n => [['PRODUCT', n, 0], ['SHIPPING', 85, 0]];
  const opt = { created: [order(1, today, '06:00', 385), order(2, today, '07:00', 2454), order(3, y, '08:00', 485), order(4, y, '09:00', 585)],
    gross: { 'gid://shopify/Order/1': g(300), 'gid://shopify/Order/3': g(400), 'gid://shopify/Order/4': g(500) } };
  fakeShopify(e, [], opt);
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  e.c.liveTick();
  // أوردر 2 اتمسح من شوبيفاي قبل ما الجروس بتاعه يتقري
  opt.deleted = ['gid://shopify/Order/2'];
  e.c.liveTick(); e.c.liveTick();
  const ids = () => e.ss.getSheetByName('Shopify Orders').getDataRange().getValues().slice(1).map(r => r[0].split('/').pop()).sort();
  assert.deepEqual(ids(), ['1', '3', '4'], 'اتشال من تاب Shopify Orders');
  const raw = () => e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1).map(r => r[0].split('/').pop()).sort();
  assert.deepEqual(raw(), ['1', '3', '4'], 'واتشال من Orders Raw');
  const day = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, today));
  assert.deepEqual([day['TOTAL ORDERS'], day['GROSS SALES']], [1, 300]);
  // أوردر 4 اتمسح بعد ما الجروس بتاعه اتقرا: مطابقة آخر 7 أيام بتلاقيه
  opt.deleted.push('gid://shopify/Order/4');
  e.c.checkShopifyOrders_();
  assert.match(e.doc.STATUS_SHOP_ORDERS_CHECK, /1 أوردر اتمسح من شوبيفاي واتشال من الشيت/);
  e.c.liveTick();
  assert.deepEqual(raw(), ['1', '3']);
  e.c.checkShopifyOrders_();
  assert.match(e.doc.STATUS_SHOP_ORDERS_CHECK, /✓ آخر 7 أيام/);
  // أول يومين في الشهر: اليوم ده في الشهر اللي فات ومش في Closing
  if (y.slice(0, 7) === today.slice(0, 7)) {
    const past = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, y));
    assert.deepEqual([past['TOTAL ORDERS'], past['GROSS SALES']], [1, 400]);
  }
});

test('Meta Campaigns: الكامبين وتحتها الأد سيتس وتحتها الإعلانات، والقرار بـ Shopify ROAS لآخر 3 أيام قدام الـ 7 والـ 14، والمترك الواقع، واللي مفتوح بيفضل مفتوح', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  const ad = (n, camp, set, adId, spend, o) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: set, adset_name: 'Set ' + set, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: String((o || {}).clicks || 20), v3: (o || {}).v3 || 300 });
  const flow = (id, n, adId) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + d(n) + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const rows = [], orders = [];
  let oid = 1;
  for (let n = 1; n <= 17; n++) {
    rows.push(ad(n, 'C1', 'S1', '1200000000111', 100)); orders.push(flow(oid++, n, '1200000000111')); // كسبانة طول الوقت: رؤاس 4
    rows.push(ad(n, 'C4', 'S4', '1200000000411', 200)); // بتصرف من غير أوردرات
    if (n <= 3) rows.push(ad(n, 'C2', 'S2', '1200000000211', 100, { clicks: 8, v3: 100 })); // الـ CTR وقع في آخر 3 أيام
    if (n >= 4 && n <= 10) { rows.push(ad(n, 'C2', 'S2', '1200000000211', 100)); orders.push(flow(oid++, n, '1200000000211')); }
    if (n >= 11) { rows.push(ad(n, 'C3', 'S3', '1200000000311', 100)); orders.push(flow(oid++, n, '1200000000311')); } // كانت كويسة ووقفت
  }
  rows.push(ad(3, 'C3', 'S3', '1200000000311', 100));
  // C7: واقفة، وآخر مرة صرفت من غير أوردرات (يوم 15: قبل آخر 14 يوم)، بس طول عمرها رؤاسها كويس (أوردرات قديمة).
  // لو كانت صرفت جوه الفترة اللي الواقفة بتتعرض بيها من غير أوردرات، تبقى خسرانة فيها وماتظهرش (1.121.0)
  rows.push(ad(15, 'C7', 'S7', '1200000000711', 100));
  [25, 26, 27, 28, 29].forEach(n => orders.push(flow(oid++, n, '1200000000711'))); // 5 أوردرات: أقل حاجة عشان "كانت كويسة"
  // C8: واقفة، كانت كويسة في الأول (أيام 14 لـ 17) ووقعت تحت التعادل قبل ما تقف (أيام 4 لـ 9 من غير أوردرات): مش كويسة
  for (let n = 4; n <= 17; n++) { rows.push(ad(n, 'C8', 'S8', '1200000000811', 100)); if (n >= 14) [0, 1].forEach(() => orders.push(flow(oid++, n, '1200000000811'))); }
  // C9: واقفة، 3 أوردرات بس في 17 يوم برؤاس عالي: قليلة يتحكم عليها
  [5, 6, 7].forEach(n => { rows.push(ad(n, 'C9', 'S9', '1200000000911', 50)); orders.push(flow(oid++, n, '1200000000911')); });
  rows.push(ad(2, 'C2', 'S2', '1200000000212', 30, { clicks: 8, v3: 100 })); orders.push(flow(oid++, 2, '1200000000211'));
  const ads = { [A1]: rows, [A2]: [ad(1, 'C5', 'S5', '1200000000511', 50)] };
  const active = { [A1]: ['1200000000111', '1200000000211', '1200000000212', '1200000000411'], [A2]: ['1200000000511'] };
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads, orders,
    activeAds: active, budgets: { C1: { daily_budget: '50000' }, S4: { daily_budget: '20000' } },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.mcGoodPeriod_ = () => 'آخر 14 يوم'; // الاختبار مكتوب بأيام قبل النهارده: الشهر ده بيتغير مع تاريخ التشغيل
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('be.roas') + 1, 2).setValue(2);
  st.getRange(keys.indexOf('be.min_roas') + 1, 2).setValue(0); // من غير أقل تعادل 4، عشان الأرقام الصغيرة دي
  st.getRange(keys.indexOf('rules.decision_days') + 1, 2).setValue(3); // الأرقام دي مبنية على قرار آخر 3 أيام (الافتراضي 7)
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns');
  assert.ok(sh, 'التاب اتعمل');
  assert.equal(e.ss.getSheetByName('Meta Campaigns Raw').hidden, true, 'تاب الأرقام الخام مخفي');
  // الميزانيات من قايمة كامبينات وأد سيتس كل حساب (Meta بقت بترفض ?ids= من v26.0)
  assert.deepEqual(JSON.parse(e.c.propGetBig_('MCAMP_BUDGETS')), { C1: 500, S4: 200 });
  const v = () => sh.getDataRange().getValues(), head = () => v().findIndex(r => r[0] === 'الحساب' && r[4] === 'الكامبين / الأد سيت / الإعلان');
  const rowOf = name => v().findIndex((r, i) => i > head() && String(r[4]).trim().replace(/^[↳•]\s*/, '') === name) + 1;
  const sig = name => v()[rowOf(name) - 1][1];
  // الترتيب: الحساب، المؤشر (دايرة صغيرة بلون القرار بس)، الحالة، ON / OFF، الكامبين، المنتج، الميزانية اليومية، الصرف، أوردرات المنصة وشوبيفاي والتقديري والدوبليكيشن، الرؤاس ...، والآخر المترك والسبب والقرار و ➕
  assert.deepEqual(v()[head()].slice(0, 29), ['الحساب', 'المؤشر', 'الحالة', 'ON / OFF', 'الكامبين / الأد سيت / الإعلان', 'المنتج', 'الميزانية اليومية', 'الصرف', 'أوردرات المنصة',
    'أوردرات شوبيفاي (UTM)', '+ تقديري (من جوه التطبيق)', 'الدوبليكيشن', 'Shopify ROAS', 'تعادل ROAS', 'CPP', 'تعادل CPP', 'كسبان / خسران (جنيه)', 'بعد المصاريف الثابتة (جنيه)', 'AOV', 'التحويل', 'Cost / content view', 'CPM', 'CTR',
    'Hook rate', 'الفريكونسي', 'المترك الواقع', 'السبب', 'القرار (تعمل إيه)', '➕ تاسك']);
  assert.equal(v()[head() - 1][0], 'META — الكامبينات الشغالة دلوقتي (4)');
  // الشغالة بس، اللي محتاجة قرار الأول، والمؤشر دايرة بلون القرار من غير كلام ومن غير ما الخانة تتلون
  const camps = () => v().filter((r, i) => i > head() && /^Camp /.test(String(r[4])));
  assert.deepEqual(camps().slice(0, 4).map(r => [r[1], r[2], r[4]]), [['🔴', 'شغالة', 'Camp C4'], ['🟠', 'شغالة', 'Camp C2'], ['🟢', 'شغالة', 'Camp C1'], ['⚪', 'شغالة', 'Camp C5']]);
  assert.equal(sh.attr(rowOf('Camp C4'), 2).bg, '#f9fafb', 'لون الصف نفسه، مش أحمر');
  const C2 = v()[rowOf('Camp C2') - 1];
  assert.deepEqual([C2[0], C2[25]], ['Chance 26', 'CTR ↓60%']);
  assert.match(C2[26], /^كانت 4 ونزلت 1\.21 .*الكرياتيف تعب: الـ CTR نزل 60%، والـ Hook نزل 67%$/);
  assert.equal(C2[27], 'جرّب كرياتيف جديد وابني على أحسن إعلان فيها');
  assert.equal(v()[rowOf('Camp C4') - 1][27], 'وقّفها');
  // الواقفة اللي رؤاسها كان كويس تحت لوحدها: C3 (آخر 14 يوم) و C7 (طول عمرها)
  const stopBand = v().findIndex(r => /^🔁 META — واقفة ورؤاسها كان كويس/.test(String(r[0])));
  assert.ok(stopBand > rowOf('Camp C5'));
  assert.ok(rowOf('Camp C3') > stopBand && rowOf('Camp C7') > stopBand);
  assert.deepEqual([sig('Camp C3'), sig('Camp C7')], ['🔵', '🔵']);
  assert.match(v()[rowOf('Camp C3') - 1][26], /^كانت كويسة \(آخر 17 يوم: صرف 800 و 7 أوردر ورؤاس 3\.5، والتعادل 2\)$/);
  assert.match(v()[rowOf('Camp C7') - 1][26], /^طول عمرها، لأنها ماصرفتش آخر 14 يوم: كانت كويسة على طول عمرها \(رؤاس 20 والتعادل 2، صرف 100 و 5 أوردر، وآخر 17 يوم صرفت 100 من غير أوردرات \(لسه قليل يتحكم عليه\)\)$/);
  assert.equal(v().filter(r => String(r[4]).trim() === 'Camp C7').length, 1, 'مرة واحدة بس');
  // C8 وقعت قبل ما تقف، و C9 أوردراتها قليلة: مش تحت الواقفة الكويسة
  assert.ok(rowOf('Camp C8') === 0 || rowOf('Camp C8') < stopBand);
  assert.ok(rowOf('Camp C9') === 0 || rowOf('Camp C9') < stopBand);
  const tree = e.c.mcTree_(), prods = e.c.products_();
  e.c.mcJudgeAll_(tree.camps, prods, {}, {}, new Set());
  const verdict = id => tree.camps.find(c => c.id === id).verdict;
  assert.deepEqual([verdict('C8').code, verdict('C9').code], ['⏸', '⏸']);
  assert.match(verdict('C8').reason, /^كانت كويسة وبعدين وقعت تحت التعادل قبل ما تقف/);
  assert.match(verdict('C9').reason, /أوردراتها قليلة يتحكم عليها .*ومحتاج 5 أوردرات\)$/);
  assert.equal(v()[rowOf('Camp C7') - 1][27], 'رجّعها بميزانية صغيرة وراقب يومين');
  // الواقفة أرقامها مجموع آخر 14 يوم مهما كانت الفترة في B2 (النهارده دلوقتي): C3 صرفت 100 في أيام 3 و 11 و 12 و 13 وجابت 3 أوردرات
  assert.match(v()[stopBand][0], /أرقامها \(الصرف والأوردرات والرؤاس والتعادل وكسبان \/ خسران\) مجموع آخر 14 يوم كله، مش الفترة اللي في B2؛ واللي ماصرفتش الشهر ده أرقامها طول عمرها/);
  assert.deepEqual([v()[rowOf('Camp C3') - 1][7], v()[rowOf('Camp C3') - 1][9]], [400, 3]);
  assert.deepEqual([v()[rowOf('Camp C1') - 1][7], v()[rowOf('Camp C1') - 1][9]], [0, 0], 'الشغالة بأرقام الفترة (النهارده)');
  // أرقام الفترة: النهارده مفيش صرف، فـ آخر 14 يوم من B2
  assert.equal(v()[1][1], 'النهارده');
  sh.getRange('B2').setValue('آخر 14 يوم');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  let C1 = v()[rowOf('Camp C1') - 1];
  // 13 يوم × 100، و 13 أوردر بـ 400، والبيكسل 2 في اليوم: الدوبليكيشن = (26 − 13) ÷ 26 = 50%
  // والتعادل (be.roas = 2): تعادل CPP = 400 ÷ 2 = 200، و CPP = 1300 ÷ 13 = 100، والكسبان = 13 × (400 ÷ 2) − 1300 = 1300 (من غير ضريبة)
  assert.deepEqual(C1.slice(7, 20), [1300, 26, 13, 0, 0.5, 4, 2, 100, 200, 1300, 1300, 400, 0.05]);
  // تعادل ROAS و تعادل CPP أحمر في كل صفوف الجدول (الكامبين والأد سيت والإعلان)، والعناوين لأ
  [rowOf('Camp C1'), rowOf('Set S2'), rowOf('Ad 1200000000211'), rowOf('Camp C3')].forEach(r => assert.deepEqual([sh.attr(r, 14).bg, sh.attr(r, 16).bg], ['#ea9999', '#ea9999'], 'صف ' + r));
  assert.equal(sh.attr(head() + 1, 14).bg, '#fff200', 'العنوان أصفر زي ما هو');
  assert.deepEqual([C1[21], C1[22]], [100, 0.02], 'CPM و CTR من الشيت');
  // على طول من غير ما يستنى تحديث: كل الفترات اتقرت من Meta قبل كده، والأرقام جاهزة في تاب مخفي
  assert.deepEqual([C1[23], C1[24]], [0.3, 2], 'Hook والفريكونسي من Meta للفترة على طول');
  assert.equal(e.ss.getSheetByName('Meta Campaigns Cache').hidden, true);
  assert.equal(e.ss.getSheetByName('Meta Campaigns Period').hidden, true);
  assert.equal(v()[1][4], 'من ' + d(13) + ' لـ ' + today + ' (لحد دلوقتي)');
  // نفس اللي هيترسم من الأول بالظبط
  const fast = v().map(r => r.slice(0, 29));
  e.c.resetCaches_(); e.c.withLock_(() => e.c.writeMetaCamps_());
  assert.deepEqual(v().map(r => r.slice(0, 29)), fast, 'التبديل السريع = الرسم الكامل');
  // لو الكاش مش للصفوف دي (أو يوم جديد) بيترسم من الأول
  e.doc.MCAMP_CACHE = JSON.stringify({ day: '2000-01-01', sig: 'x' });
  sh.getRange('B2').setValue('إمبارح');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  assert.equal(v()[1][4], d(1));
  assert.equal(JSON.parse(e.doc.MCAMP_CACHE).day, today, 'اترسم من الأول والكاش اتعمل تاني');
  assert.deepEqual([v()[rowOf('Camp C3') - 1][7], v()[rowOf('Camp C3') - 1][9], v()[rowOf('Camp C1') - 1][7]], [400, 3, 100], 'إمبارح: الواقفة لسه 14 يوم، والشغالة إمبارح');
  sh.getRange('B2').setValue('آخر 14 يوم');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  liveAll(e);
  C1 = v()[rowOf('Camp C1') - 1];
  assert.deepEqual([C1[23], C1[24]], [0.3, 2], 'Hook والفريكونسي من Meta للفترة');
  // تحت كل كامبين أد سيتسها وتحت كل أد سيت إعلاناته، مقفولين
  const c2 = rowOf('Camp C2');
  assert.deepEqual(v().slice(c2 - 1, c2 + 3).map(r => r[4].trim()), ['Camp C2', '↳ Set S2', '• Ad 1200000000211', '• Ad 1200000000212']);
  assert.equal(sh.depth[c2] || 0, 0); assert.equal(sh.depth[c2 + 1], 1); assert.equal(sh.depth[c2 + 2], 2);
  assert.equal(sh.getRowGroup(c2 + 1, 1).isCollapsed(), true, 'مقفولة');
  // الكارت: مين موقّع الرؤس ومين تزوّد عليه
  const card = name => v().find(r => r[0] === name), cardAt = name => v().findIndex(r => r[0] === name) + 1;
  assert.ok(card('كل حسابات Meta') && card('Chance 26'));
  assert.match(String(card('Chance 26')[14]), /^Camp C4 \(/);
  // كل كامبين في صف لوحده (مش خانة طويلة بتطوّل الصف)، وباقي خانات الكارت مدموجة على صفوفه
  const c26 = cardAt('Chance 26');
  assert.deepEqual(v().slice(c26 - 1, c26 + 3).map(r => [r[0], r[14], r[21]]), [['Chance 26', 'Camp C4 (-0.84)', 'Camp C1 (4)'],
    ['', 'Camp C2 (-0.16)', '🔁 Camp C3'], ['', 'Camp C3 (-0.14)', '🔁 Camp C7'], ['Chance Golden Era', '—', '—']], 'أكتر 3 بس في كل ليستة');
  assert.equal(v()[c26][0], '', 'الصف التاني بتاع نفس الكارت');
  const merged = (r, c) => (sh.merges || []).find(m => m[0] === r && m[1] === c);
  assert.deepEqual([merged(c26, 1), merged(c26, 9), merged(c26 + 1, 22)], [[c26, 1, 3, 4], [c26, 9, 3, 1], [c26 + 1, 22, 1, 2]]);
  assert.equal(sh.attr(c26, 21).wr, false, 'من غير خانة بتلف');
  // وفي أوله الدوبليكيشن للفترة اللي في B2: أوردرات Meta، وشوبيفاي، والنسبة
  const ch = v().find(r => r[0] === 'حسابات Meta');
  assert.deepEqual(ch.slice(4, 8), ['أوردرات Meta (الفترة)', 'أوردرات شوبيفاي (الفترة، UTM + تقديري)', 'الدوبليكيشن', 'الرؤاس']);
  const hi = v().findIndex(r => r[0] === 'حسابات Meta'), accRows = v().slice(hi + 1).filter(r => r[0] && r[0] !== 'كل حسابات Meta').slice(0, 2);
  assert.equal(v()[hi + 1][0], 'كل حسابات Meta');
  assert.equal(v()[hi + 1][4], accRows[0][4] + accRows[1][4], 'كل الحسابات = مجموعهم');
  assert.ok(card('Chance 26')[4] > 0 && typeof card('Chance 26')[6] === 'number');
  // ➕ جنب كامبين: بتبقى تاسك في Actions (تعمل إيه واسم الكامبين، والكامبين والأوبتيمايز على متكتبين)
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const c4 = rowOf('Camp C4');
  sh.getRange(c4, 29).setValue(true);
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'AC' + c4 } });
  const tasks = e.ss.getSheetByName('Actions').getDataRange().getValues().map(r => r.slice(6, 14)).filter(r => /^وقّفها\nCamp C4$/.test(r[0]));
  assert.equal(tasks.length, 1);
  assert.deepEqual([tasks[0][1], tasks[0][2], tasks[0][5], tasks[0][7]], ['🔴 عاجل', 'لسه', 'Camp C4', 'الأوردرات في اليوم']);
  // تاب Actions بياخد قرارات الكامبينات: وقّف (عاجل)، ووقعت (مهم)، وزوّد ورجّع (فرصة)
  // كل أكشن: تعمل إيه (B)، والكامبين في خانة لوحدها (C)، وليه بالأرقام (D)
  const an = e.ss.getSheetByName('Actions').getDataRange().getValues(), act = (re, camp) => an.find(r => re.test(String(r[1])) && camp.test(String(r[2])));
  assert.doesNotMatch(String(an[1][0]), /⚠️/, 'كل الأجزاء اتحسبت');
  const drop = an.find(r => r[2] === 'Camp C2 (Chance 26)' && /^كامبين كانت كويسة ونزلت تحت التعادل \(CTR ↓60%\)\n• /.test(String(r[3])));
  assert.equal(drop[0], '🟠 مهم', 'Camp C2 وقعت');
  assert.equal(act(/^زوّد ميزانيتها 20% وراقب يومين:/, /^Camp C1 /)[0], '🟢 فرصة');
  // C3 و C7 واقفين وكانوا كويسين: أكشن واحد متجمع، كل كامبين في صف لوحده
  const back = an.findIndex(r => /^2 كامبينات واقفة وكانت كويسة\nرجّع بميزانية صغيرة$/.test(String(r[1])));
  assert.equal(an[back][0], '🟢 فرصة');
  assert.deepEqual(an.slice(back, back + 2).map(r => r[2]).sort(), ['Camp C3 (Chance 26)', 'Camp C7 (Chance 26)']);
  // تفتح الكامبين، وكامبين جديدة تيجي: اللي فتحته يفضل مفتوح
  sh.getRowGroup(c2 + 1, 1).expand();
  ads[A1].push(ad(1, 'C6', 'S6', '1200000000611', 40)); active[A1].push('1200000000611'); // كامبين جديدة شغالة
  e.doc.MCAMP_AT = '0';
  liveAll(e);
  const c2b = rowOf('Camp C2'), c1 = rowOf('Camp C1');
  assert.ok(rowOf('Camp C6') > 0);
  assert.equal(sh.getRowGroup(c2b + 1, 1).isCollapsed(), false, 'C2 لسه مفتوحة');
  assert.equal(sh.getRowGroup(c1 + 1, 1).isCollapsed(), true, 'C1 مقفولة');
  assert.equal(sh.getRowGroup(c2b + 2, 2).isCollapsed(), true, 'إعلانات الأد سيت مقفولة');
  // الجروبات اتكومت فوق بعض (8 مستويات من أول الجدول لآخره، وجروب فوق الجدول كمان): بتتعمل من الأول
  const h = head() + 1, n = v().length;
  for (let r = h - 3; r <= n + 30; r++) sh.depth[r] = 8;
  liveAll(e);
  const c2c = rowOf('Camp C2');
  assert.equal(sh.getRowGroupDepth(head() - 1), 0, 'مفيش جروب فوق الجدول');
  assert.equal(sh.getRowGroupDepth(head() + 1), 0, 'الهيدر برا الجروبات');
  assert.equal(sh.getRowGroupDepth(c2c), 0); assert.equal(sh.getRowGroupDepth(c2c + 1), 1); assert.equal(sh.getRowGroupDepth(c2c + 2), 2);
  assert.equal(Math.max(...Array.from(sh.depth, x => x || 0)), 2, 'أقصى عمق 2');
  assert.ok(camps().every(r => sh.getRowGroupDepth(rowOf(r[4])) === 0), 'كل الكامبينات باينة من بره');
  assert.equal(sh.getRowGroup(c2c + 1, 1).isCollapsed(), true, 'بعد التصليح كله مقفول');
  // وتحديث تاني من غير تغيير مابيلمسش الجروبات
  const before = sh.depth.slice();
  liveAll(e);
  assert.deepEqual(sh.depth, before);
});

test('Meta Campaigns: إعلان Meta بتقسم صرفه على المنتجات بس رايح على كاتيجوري بيتكتب الكاتيجوري، والكتالوج الحقيقي (Dynamic) بس اللي كتالوج', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  const cat = (n, adId, name, spend) => ({ date_start: d(n), ad_id: adId, product_id: '5056' + spend + ', ' + name, spend: String(spend), actions: [] });
  const rows = [], split = [];
  [1, 2, 3].forEach(n => ['1200000000811', '1200000000911', '1200000000999'].forEach((id, i) => {
    rows.push(ad(n, ['C8', 'C9', 'CA'][i], id, 100)); split.push(cat(n, id, 'Brush Kit', 60), cat(n, id, 'Lip Oil', 40));
  }));
  const e = env({ ads: { [A1]: rows }, catalog: { [A1]: split },
    activeAds: { [A1]: ['1200000000811', '1200000000911', '1200000000999'] },
    // الفرش: فيديو عليه منتجات من مجموعة "Brushes" ورايح على كاتيجوري الفرش. الويدينج: فيديو رايح على الرئيسية وعليه مجموعة "Wedding Offers".
    // CA: إعلان كتالوج حقيقي (Dynamic: الكرياتيف نفسه عليه product set).
    creatives: { 1200000000811: 'https://chancestoreegy.com/collections/brushes', 1200000000911: 'http://chancestoreegy.com/', 1200000000999: 'http://chancestoreegy.com/' },
    campAds: { C8: [{ id: '1200000000811', creative: { creative_sourcing_spec: { associated_product_set_id: '777' } } }],
      C9: [{ id: '1200000000911', creative: { creative_sourcing_spec: { associated_product_set_id: '778' } } }],
      CA: [{ id: '1200000000999', creative: { product_set_id: '999' } }] },
    objects: { 777: { id: '777', name: 'Brushes' }, 778: { id: '778', name: 'Wedding Offers' } } });
  e.c.setupAll();
  const pull = () => { for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep(); };
  delete e.doc.BACKFILL;
  e.c.startBackfill_(d(3), d(1));
  pull();
  e.c.liveTick(); e.c.liveTick();
  e.c.refreshMetaCampsNow();
  const v = e.ss.getSheetByName('Meta Campaigns').getDataRange().getValues(), prod = name => (v.find(r => String(r[4]).trim() === name) || [])[5];
  assert.equal(prod('Camp C8'), 'كاتيجوري: Brushes', 'رايحة على كاتيجوري الفرش');
  assert.equal(prod('Camp C9'), 'كاتيجوري: Wedding Offers', 'رايحة على الرئيسية وعليها مجموعة Wedding Offers');
  assert.equal(prod('Camp CA'), 'CATALOG (كل إعلانات الكتالوج)', 'الكتالوج الحقيقي بيفضل كتالوج');
  assert.deepEqual(Object.keys(JSON.parse(e.c.propGetBig_('MCAMP_CAT_KIND'))).sort(), ['1200000000811', '1200000000911', '1200000000999']);
});

test('Meta Campaigns: تغيير الفترة في B2 بيحط أرقامها على طول من الكاش بس، من غير تحديث ولا رسم', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (n, spend) => Object.assign(adRow(d(n), '1200000000811', spend), { campaign_id: 'C8', campaign_name: 'Camp C8',
    adset_id: 'SC8', adset_name: 'Set C8', ad_name: 'Ad 811', impressions: '1000', inline_link_clicks: '20' });
  const now = ad(0, 100), rows = [ad(1, 100), ad(2, 100), now];
  const e = env({ ads: { [A1]: rows }, activeAds: { [A1]: ['1200000000811'] },
    creatives: { 1200000000811: 'https://chance-cosmetics.com/products/lip-oil' } });
  e.c.setupAll();
  const pull = () => { for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep(); };
  delete e.doc.BACKFILL;
  e.c.startBackfill_(d(3), d(1));
  pull();
  liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = () => sh.getDataRange().getValues();
  const spend = () => v()[v().findIndex(r => String(r[4]).trim() === 'Camp C8')][7];
  assert.equal(spend(), 100, 'النهارده');
  now.spend = '250'; // صرفت أكتر من آخر رسمة
  sh.getRange('B2').setValue('آخر 3 أيام');
  const edit = { range: { getColumn: () => 2, getRow: () => 2, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => 'آخر 3 أيام' } };
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  assert.equal(spend(), 300, 'على طول من الكاش: أرقام آخر رسمة');
  e.c.mcToggleEdit(edit);
  assert.equal(spend(), 300, 'التريجر التاني مابيعملش تحديث كامل');
  assert.equal(e.doc.LIVE_AT, undefined, 'مفيش تحديث اتعمل');
});

test('Meta Campaigns: زرار ON / OFF قبل اسم الكامبين بيشغّل ويقفل الكامبين في Meta على طول، والميزانية اليومية قبل الصرف', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  const rows = [];
  [1, 2, 3].forEach(n => { rows.push(ad(n, 'C8', '1200000000811', 100), ad(n, 'C9', '1200000000911', 100)); });
  // C8 ميزانيتها على الكامبين (CBO)، و C9 ميزانيتها على الأد سيت
  const e = env({ ads: { [A1]: rows }, activeAds: { [A1]: ['1200000000811', '1200000000911'] },
    creatives: { 1200000000811: 'https://chance-cosmetics.com/products/lip-oil', 1200000000911: 'https://chance-cosmetics.com/products/lip-oil' },
    budgets: { C8: { daily_budget: '30000', status: 'ACTIVE' }, C9: { status: 'ACTIVE' }, SC9: { daily_budget: '15000', status: 'ACTIVE' } },
    adStatus: { 1200000000911: 'ACTIVE' } });
  e.c.setupAll();
  const pull = () => { for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep(); };
  delete e.doc.BACKFILL;
  e.c.startBackfill_(d(3), d(1));
  pull();
  e.c.liveTick(); e.c.liveTick();
  e.c.refreshMetaCampsNow();
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = () => sh.getDataRange().getValues();
  const rowOf = name => v().findIndex(r => String(r[4]).trim() === name) + 1;
  assert.deepEqual(JSON.parse(e.c.propGetBig_('MCAMP_STATUS')), { C8: 'ACTIVE', C9: 'ACTIVE', SC9: 'ACTIVE', 1200000000911: 'ACTIVE' });
  // الميزانية اليومية دلوقتي: C8 على الكامبين 300، و C9 مجموع الأد سيتس 150 (رمادي)، والأد سيت بتاعها 150
  const c8 = rowOf('Camp C8'), c9 = rowOf('Camp C9');
  assert.deepEqual([v()[c8 - 1][3], v()[c8 - 1][6], v()[c9 - 1][3], v()[c9 - 1][6]], [true, 300, true, 150]);
  assert.equal(sh.attr(c9, 7).fc, '#6b7280', 'مجموع ميزانيات الأد سيتس رمادي');
  assert.equal(v()[c9][6], 150, 'الأد سيت بميزانيته');
  assert.deepEqual([v()[c9][3], v()[c9 + 1][3]], [true, true], 'الأد سيت والإعلان ليهم زرار كمان');
  assert.equal(v()[rowOf('Camp C8')][3], '', 'أد سيت Meta ماقالتش حالته: من غير زرار');
  // دوسة على الزرار: POST لـ Meta بالحالة الجديدة
  const posts = [], old = e.c.UrlFetchApp.fetch;
  let refuse = null;
  e.c.UrlFetchApp.fetch = (url, p) => {
    if (!p || p.method !== 'post') return old(url, p);
    posts.push([url.split('?')[0].split('/').pop(), p.payload.status || 'budget:' + p.payload.daily_budget]);
    return refuse ? { getResponseCode: () => 400, getContentText: () => JSON.stringify({ error: refuse }) }
      : { getResponseCode: () => 200, getContentText: () => '{"success":true}' };
  };
  // قبل أي تغيير في Meta بوب اب: Yes بس اللي بيبعت
  const asked = [];
  let say = 'YES';
  e.c.SpreadsheetApp.getUi = () => ({ alert: (title, text, b) => { asked.push([title, text, b]); return say; }, ButtonSet: { YES_NO: 'YES_NO' }, Button: { YES: 'YES', NO: 'NO' } });
  const click = (row, value) => {
    sh.getRange(row, 4).setValue(value);
    e.c.mcToggleEdit({ range: { getColumn: () => 4, getRow: () => row, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => value } });
  };
  say = 'NO';
  click(c8, false);
  assert.deepEqual(posts, [], 'No: مفيش حاجة اتبعتت');
  assert.equal(sh.getRange(c8, 4).getValue(), true, 'المربع رجع متعلّم');
  assert.match(sh.attr(c8, 4).note, /^اتلغى /);
  assert.deepEqual(asked[0].slice(0, 1).concat(asked[0][2]), ['قفل كامبين في Meta', 'YES_NO']);
  assert.match(asked[0][1], /^هتقفل الكامبين دي في Meta دلوقتي:\n\nCamp C8\nالحساب: .+\nالميزانية: 300 في اليوم\n\nهتوقف صرف على طول\. متأكد؟$/);
  // من غير بوب اب (مفيش حد فاتح الشيت): مفيش حاجة بتتبعت
  e.c.SpreadsheetApp.getUi = () => { throw new Error('Cannot call SpreadsheetApp.getUi() from this context'); };
  click(c8, false);
  assert.deepEqual(posts, []);
  e.c.SpreadsheetApp.getUi = () => ({ alert: (title, text, b) => { asked.push([title, text, b]); return say; }, ButtonSet: { YES_NO: 'YES_NO' }, Button: { YES: 'YES', NO: 'NO' } });
  say = 'YES';
  click(c8, false);
  assert.deepEqual(posts, [['C8', 'PAUSED']]);
  assert.equal(JSON.parse(e.c.propGetBig_('MCAMP_STATUS')).C8, 'PAUSED');
  assert.match(sh.attr(c8, 4).note, /^⏸ اتقفلت في Meta من الشيت/);
  click(c8, true);
  assert.deepEqual(posts[1], ['C8', 'ACTIVE']);
  assert.equal(asked[asked.length - 1][0], 'تشغيل كامبين في Meta');
  // Meta رفضت (التوكن ads_read بس): الزرار بيرجع زي ما كان، والسبب في النوت
  refuse = { code: 200, message: 'Requires ads_management permission' };
  click(c9, false);
  assert.deepEqual(posts[2], ['C9', 'PAUSED']);
  assert.equal(sh.getRange(c9, 4).getValue(), true, 'رجع متعلّم');
  assert.match(sh.attr(c9, 4).note, /ads_management/);
  assert.equal(JSON.parse(e.c.propGetBig_('MCAMP_STATUS')).C9, 'ACTIVE');
  // الأد سيت والإعلان: نفس الزرار ونفس البوب اب
  refuse = null;
  click(c9 + 1, false);
  assert.deepEqual(posts[3], ['SC9', 'PAUSED']);
  assert.equal(asked[asked.length - 1][0], 'قفل أد سيت في Meta');
  assert.match(asked[asked.length - 1][1], /^هتقفل الأد سيت ده في Meta دلوقتي:\n\nSet C9\nفي كامبين: Camp C9\n/);
  assert.equal(JSON.parse(e.c.propGetBig_('MCAMP_STATUS')).SC9, 'PAUSED');
  click(c9 + 2, false);
  assert.deepEqual(posts[4], ['1200000000911', 'PAUSED']);
  assert.equal(asked[asked.length - 1][0], 'قفل إعلان في Meta');
  // الميزانية: تكتب رقم جديد في الخانة، بوب اب بالقديم والجديد، وبعدين daily_budget بالقرش
  const budget = (row, value) => {
    sh.getRange(row, 7).setValue(value);
    e.c.mcToggleEdit({ range: { getColumn: () => 7, getRow: () => row, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => value } });
  };
  say = 'NO';
  budget(c8, 400);
  assert.equal(posts.length, 5, 'No: مفيش حاجة اتبعتت');
  assert.equal(sh.getRange(c8, 7).getValue(), 300, 'الميزانية رجعت');
  assert.match(asked[asked.length - 1][1], /^هتغير الميزانية اليومية بتاعة الكامبين في Meta دلوقتي:\n\nCamp C8\nالحساب: .+\n\nمن 300 لـ 400 في اليوم \(\+33%\)\n\nمتأكد؟$/);
  assert.equal(asked[asked.length - 1][0], 'زيادة ميزانية في Meta');
  say = 'YES';
  budget(c8, 400);
  assert.deepEqual(posts[5], ['C8', 'budget:40000']);
  assert.equal(sh.getRange(c8, 7).getValue(), 400);
  assert.equal(JSON.parse(e.c.propGetBig_('MCAMP_BUDGETS')).C8, 400);
  assert.match(sh.attr(c8, 7).note, /^💰 الميزانية اتغيرت في Meta من 300 لـ 400/);
  budget(c9 + 1, 120);
  assert.deepEqual(posts[6], ['SC9', 'budget:12000'], 'ميزانية الأد سيت');
  assert.equal(asked[asked.length - 1][0], 'تقليل ميزانية في Meta');
  // ميزانية الكامبين اللي هي مجموع الأد سيتس: مابتتغيرش من صف الكامبين
  budget(c9, 500);
  assert.equal(posts.length, 7);
  assert.equal(sh.getRange(c9, 7).getValue(), 150);
  assert.match(sh.attr(c9, 7).note, /مجموع ميزانيات الأد سيتس/);
  // رقم مش مفهوم: بيرجع
  budget(c8, 'كتير');
  assert.equal(posts.length, 7);
  assert.equal(sh.getRange(c8, 7).getValue(), 400);
  // الإعلان مالوش ميزانية: ولا حاجة
  budget(c9 + 2, 50);
  assert.equal(posts.length, 7);
  // الصف اتغير (الكامبين مش في الصف ده): مفيش حاجة بتتبعت
  sh.getRange(c9, 30).setValue('OTHER');
  click(c9, false);
  assert.equal(posts.length, 7);
  // عمود تاني غير الزرار: ولا حاجة
  e.c.mcToggleEdit({ range: { getColumn: () => 5, getRow: () => c8, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => false } });
  assert.equal(posts.length, 7);
});

test('Meta Campaigns: الكامبين اللي بدأت النهارده ليها مربع ON / OFF وميزانية يومية بتتغير من أول تحديث (مش من بكره)', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (day, camp, adId, spend) => Object.assign(adRow(day, adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  // C8 قديمة، و C5 (CBO) و C6 (الميزانية على الأد سيت) بدأوا النهارده
  const rows = [1, 2, 3].map(n => ad(d(n), 'C8', '1200000000811', 100)).concat([ad(today, 'C5', '1200000000511', 50), ad(today, 'C6', '1200000000611', 40)]);
  const e = env({ ads: { [A1]: rows }, activeAds: { [A1]: ['1200000000811', '1200000000511', '1200000000611'] },
    creatives: { 1200000000811: 'https://chance-cosmetics.com/products/lip-oil', 1200000000511: 'https://chance-cosmetics.com/products/lip-oil',
      1200000000611: 'https://chance-cosmetics.com/products/lip-oil' },
    budgets: { C8: { daily_budget: '30000', status: 'ACTIVE' }, C5: { daily_budget: '50000', status: 'ACTIVE' }, C6: { status: 'ACTIVE' },
      SC6: { daily_budget: '20000', status: 'ACTIVE' } },
    adStatus: { 1200000000511: 'ACTIVE', 1200000000611: 'ACTIVE' } });
  e.c.setupAll();
  delete e.doc.BACKFILL;
  e.c.startBackfill_(d(3), d(1));
  for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep();
  e.c.liveTick(); e.c.liveTick();
  e.c.refreshMetaCampsNow();
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = () => sh.getDataRange().getValues();
  const rowOf = name => v().findIndex(r => String(r[4]).trim() === name) + 1;
  const c5 = rowOf('Camp C5'), c6 = rowOf('Camp C6');
  assert.ok(c5 > 0 && c6 > 0, 'الجداد ظاهرين');
  assert.equal(v()[c5 - 1][1], '⚪', 'لسه بدري');
  assert.deepEqual([v()[c5 - 1][3], v()[c5 - 1][6]], [true, 500], 'C5: المربع والميزانية بتاعتها');
  assert.deepEqual([v()[c6 - 1][3], v()[c6 - 1][6]], [true, 200], 'C6: المربع ومجموع الأد سيتس');
  assert.equal(sh.attr(c6, 7).fc, '#6b7280', 'المجموع رمادي');
  assert.deepEqual([v()[c6][3], v()[c6][6]], [true, 200], 'الأد سيت الجديد بمربعه وميزانيته');
  assert.equal(sh.attr(c5, 7).bg, '#fffbe6', 'ميزانية C5 بتتغير من الخانة');
  // الدوسة على المربع والميزانية بتوصل لـ Meta بعد Yes
  const posts = [], old = e.c.UrlFetchApp.fetch;
  e.c.UrlFetchApp.fetch = (url, p) => {
    if (!p || p.method !== 'post') return old(url, p);
    posts.push([url.split('?')[0].split('/').pop(), p.payload.status || 'budget:' + p.payload.daily_budget]);
    return { getResponseCode: () => 200, getContentText: () => '{"success":true}' };
  };
  e.c.SpreadsheetApp.getUi = () => ({ alert: () => 'YES', ButtonSet: { YES_NO: 'YES_NO' }, Button: { YES: 'YES', NO: 'NO' } });
  const edit = (row, col, value) => {
    sh.getRange(row, col).setValue(value);
    e.c.mcToggleEdit({ range: { getColumn: () => col, getRow: () => row, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => value } });
  };
  edit(c5, 4, false);
  edit(c5, 7, 650);
  edit(c6 + 1, 7, 250);
  assert.deepEqual(posts, [['C5', 'PAUSED'], ['C5', 'budget:65000'], ['SC6', 'budget:25000']]);
});

/* TikTok API وهمي: report/integrated/get (صفحتين) و ad/get، وتبادل الكود بالتوكن. */
function fakeTikTok(e, opt) {
  const o = opt || {}, calls = [], old = e.c.UrlFetchApp.fetch;
  const ok = data => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ code: 0, message: 'OK', data }) });
  e.c.UrlFetchApp.fetch = (url, p) => {
    if (!/business-api\.tiktok\.com/.test(url)) return old(url, p);
    const q = {};
    (url.split('?')[1] || '').split('&').filter(Boolean).forEach(kv => { const [k, v] = kv.split('='); q[k] = decodeURIComponent(v); });
    calls.push({ url, q, p });
    if (/oauth2\/access_token/.test(url)) {
      const b = JSON.parse(p.payload);
      if (b.auth_code !== 'CODE1') return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ code: 40104, message: 'auth_code is invalid' }) };
      return ok({ access_token: 'TTTOKEN', advertiser_ids: ['7433928103325794321'], scope: [4, 6] });
    }
    assert.equal(p.headers['Access-Token'], 'TTTOKEN');
    if (o.fail) return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ code: 40001, message: 'No permission to operate advertiser' }) };
    if (/report\/integrated\/get/.test(url)) {
      const rows = (o.rows || []).filter(r => r.day >= q.start_date && r.day <= q.end_date).map(r => ({
        dimensions: { ad_id: r.ad, stat_time_day: r.day + ' 00:00:00' },
        metrics: { spend: String(r.spend), impressions: r.spend ? '500' : '0', clicks: r.spend ? '12' : '0', complete_payment: String(r.buys || 0),
          campaign_id: 'TC1', campaign_name: 'TT Camp', adgroup_id: 'TG1', adgroup_name: 'TT Group', ad_name: 'TT ' + r.ad } }));
      const page = Number(q.page), half = Math.ceil(rows.length / 2) || 1;
      return ok({ list: rows.slice((page - 1) * half, page * half), page_info: { page, total_page: rows.length > 1 ? 2 : 1 } });
    }
    if (/advertiser\/info\//.test(url)) {
      assert.deepEqual(JSON.parse(q.fields), ['advertiser_id', 'name', 'balance', 'currency', 'status']);
      return ok({ list: JSON.parse(q.advertiser_ids).map(id => ({ advertiser_id: id, name: 'TT', balance: o.balance === undefined ? 450.75 : o.balance,
        currency: 'EGP', status: o.status || 'STATUS_ENABLE' })) });
    }
    if (/\/(campaign|adgroup|ad)\/status\/update\/|\/campaign\/update\/|\/adgroup\/budget\/update\//.test(url)) { // الكتابة: ON / OFF والميزانية
      const b = JSON.parse(p.payload);
      (o.posts = o.posts || []).push(Object.assign({ path: url.split('open_api/v1.3/')[1] }, b));
      return o.refuse ? { getResponseCode: () => 200, getContentText: () => JSON.stringify({ code: 40001, message: o.refuse }) } : ok({});
    }
    if (/\/ad\/get\//.test(url) && JSON.parse(q.filtering).campaign_ids) { // حالة الإعلانات
      const ids = JSON.parse(q.filtering).campaign_ids;
      return ok({ list: (o.ads || []).filter(x => ids.indexOf(x.campaign_id) >= 0), page_info: { page: 1, total_page: 1 } });
    }
    if (/\/(campaign|adgroup)\/get\//.test(url)) { // الحالة والميزانيات
      const camp = /\/campaign\/get\//.test(url), ids = JSON.parse(q.filtering).campaign_ids;
      const list = (camp ? o.camps : o.groups) || [];
      return ok({ list: list.filter(x => ids.indexOf(x.campaign_id) >= 0), page_info: { page: 1, total_page: 1 } });
    }
    if (/\/ad\/get\//.test(url)) {
      const ids = JSON.parse(q.filtering).ad_ids;
      return ok({ list: ids.map(id => ({ ad_id: id, landing_page_url: (o.links || {})[id] || '' })), page_info: { page: 1, total_page: 1 } });
    }
    throw new Error('TikTok mock: ' + url);
  };
  return calls;
}

test('TikTok API: بعد الربط من المنيو، الصرف بيتقري من TikTok لكل إعلان يوم بيوم، والإعلان بيتربط بمنتجه من لينكه', () => {
  const e = scenario(), today = e.today, yest = e.yest;
  const calls = fakeTikTok(e, { rows: [{ day: today, ad: '9001', spend: 150.5, buys: 2 }, { day: yest, ad: '9001', spend: 80 }, { day: today, ad: '9002', spend: 0 }],
    links: { 9001: 'https://chance-cosmetics.com/products/blush?utm_source=tiktok' } });
  // الربط: App ID، Secret، واللينك اللي تيك توك بيفتحه بعد الموافقة
  const answers = ['7709597261936017429', 'SECRET1', 'https://www.profitlens.site/integrations/tiktok?auth_code=CODE1&code=CODE1&state=x'];
  const ui = { prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => answers.shift() }), alert: m => e.alerts.push(m),
    ButtonSet: { OK_CANCEL: 'OK_CANCEL' }, Button: { OK: 'OK' } };
  e.c.SpreadsheetApp.getUi = () => ui;
  e.c.tiktokConnect();
  assert.equal(e.user.TIKTOK_TOKEN, 'TTTOKEN');
  assert.equal(e.user.TIKTOK_APP_SECRET, 'SECRET1');
  assert.match(e.alerts[e.alerts.length - 1], /اتربط TikTok ✅[\s\S]*كل حسابات TikTok/);
  const ex = calls.find(c => /oauth2/.test(c.url));
  assert.deepEqual(JSON.parse(ex.p.payload), { app_id: '7709597261936017429', secret: 'SECRET1', auth_code: 'CODE1' });

  e.c.syncAds_(yest, today);
  const tk = e.ss.getSheetByName('Ads Raw').getDataRange().getValues().filter(r => r[1] === 'TIKTOK');
  assert.deepEqual(tk.map(r => [r[0], r[2], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[13]]).sort(), [
    [today, '7433928103325794321', 'TC1', 'TT Camp', 'TG1', 'TT Group', '9001', 'TT 9001', 150.5, 2],
    [yest, '7433928103325794321', 'TC1', 'TT Camp', 'TG1', 'TT Group', '9001', 'TT 9001', 80, 0]].sort(), 'من غير صف الإعلان اللي مالوش أرقام');
  const rep = calls.find(c => /report\/integrated/.test(c.url));
  assert.equal(rep.q.data_level, 'AUCTION_AD');
  assert.deepEqual(JSON.parse(rep.q.dimensions), ['ad_id', 'stat_time_day']);
  const acc = e.ss.getSheetByName('Account Raw').getDataRange().getValues().filter(r => r[1] === 'TIKTOK');
  assert.deepEqual(acc.map(r => [r[0], r[4], r[5]]).sort(), [[today, 150.5, 2], [yest, 80, 0]].sort());
  const map = e.ss.getSheetByName('Ad Map').getDataRange().getValues().slice(1).find(r => r[0] === '9001');
  assert.match(String(map[7]), /products\/blush/);
  assert.equal(map[11], 'Blush');
  assert.match(e.c.getStatus_('TIKTOK'), /✓ 2 صف/);
});

test('TikTok API: لو الحساب مالوش إذن، صفوفه القديمة بتفضل، و Meta بتتحدث عادي، والسبب في Health', () => {
  const e = scenario(), today = e.today;
  e.user.TIKTOK_TOKEN = 'TTTOKEN';
  fakeTikTok(e, { rows: [{ day: today, ad: '9001', spend: 100 }] });
  e.c.syncAds_(today, today);
  fakeTikTok(e, { fail: true });
  e.c.syncAds_(today, today);
  const raw = e.ss.getSheetByName('Ads Raw').getDataRange().getValues();
  assert.ok(raw.some(r => r[1] === 'TIKTOK' && r[8] === '9001' && r[10] === 100), 'الصف القديم فضل');
  assert.ok(raw.some(r => r[1] === 'META' && r[0] === today), 'Meta اتحدثت');
  assert.match(e.c.getStatus_('TIKTOK'), /✗ .*No permission[\s\S]*Advertiser authorization URL/);
});

test('رصيد TikTok في Today تحت Meta: الرصيد المتاح ويكفي كام يوم بصرف آخر 3 أيام، والحالة، والغلط لو الإذن اتشال', () => {
  const e = scenario(), d = n => e.c.shiftKey_(e.today, -n);
  e.user.TIKTOK_TOKEN = 'TTTOKEN';
  const opt = { rows: [{ day: d(1), ad: '9001', spend: 100 }, { day: d(2), ad: '9001', spend: 200 }, { day: d(3), ad: '9001', spend: 150 }, { day: d(4), ad: '9001', spend: 900 }] };
  const calls = fakeTikTok(e, opt);
  e.c.syncAds_(d(4), e.today);
  // Meta الوهمية بترجع كل الأيام مهما كانت الفترة، فـ liveTick كان هيمسح أيام TikTok اللي فاتت: الرصيد والعرض بس.
  const tick = () => { e.c.refreshBalances_(); e.c.withLock_(() => e.c.rebuildViews_({ full: true })); };
  tick();
  const row = () => {
    const v = e.ss.getSheetByName('Today').getDataRange().getValues(), i = v.findIndex(r => /^رصيد الأكاونتات من Meta و TikTok/.test(String(r[0])));
    return v.find((r, k) => k > i && r[0] === 'TikTok').slice(0, 6);
  };
  assert.deepEqual(row(), ['TikTok', 450.75, 3, '', '', 'شغال'], '450.75 ÷ 150 في اليوم (آخر 3 أيام كاملة)');
  assert.ok(calls.some(c => /advertiser\/info\//.test(c.url) && JSON.parse(c.q.advertiser_ids)[0] === '7433928103325794321'));
  opt.balance = 90; opt.status = 'STATUS_LIMIT';
  tick();
  assert.deepEqual(row(), ['TikTok', 90, 0.6, '', '', '⚠️ مقيّد']);
  opt.fail = true;
  tick();
  assert.match(String(row()[1]), /^✗ TikTok code 40001: No permission/);
});

test('الرصيد: تحديث من حساب جوجل مالوش توكن Meta مابيكتبش «توكن ميتا مش موجود» مكان الرصيد، وبيسيب آخر قراية ووقتها، والسبب في Health', () => {
  const e = scenario();
  e.c.refreshBalances_();
  const before = JSON.parse(e.doc.ACC_BALANCE);
  assert.ok(Object.keys(before.acc).length && Object.values(before.acc).every(x => !x.error), 'القراية الأولى سليمة');
  delete e.user.META_TOKEN;
  e.c.refreshBalances_();
  const after = JSON.parse(e.doc.ACC_BALANCE);
  assert.deepEqual(after.acc, before.acc, 'الرصيد فضل زي ما هو');
  assert.equal(after.at, before.at, 'ووقت القراية كمان');
  assert.match(e.c.getStatus_('BALANCE_USER'), /مش مربوط بتوكن Meta/);
  e.c.withLock_(() => e.c.rebuildViews_({ full: true }));
  const v = e.ss.getSheetByName('Today').getDataRange().getValues().map(r => r.join(' '));
  assert.ok(!v.some(r => /توكن ميتا مش موجود/.test(r)), 'مفيش غلط التوكن في Today');
});

test('META BENCHMARK: فشل قراية آخر 3 شهور مابيعلّمش الحساب ⚠️ وبيسيب الـ 3 شهور القديمة، وفشل النهارده بيسيب آخر أرقام نفس اليوم، والسبب في Health', () => {
  const e = scenario();
  e.c.refreshTodayFunnel_();
  const first = JSON.parse(e.doc.TODAY_FUNNEL), best = JSON.parse(e.doc.TODAY_FUNNEL_BEST);
  assert.ok(first.accounts.length && first.accounts.every(a => !a.error && a.raw));
  const real = e.c.metaAll_;
  e.doc.TODAY_FUNNEL_BEST = JSON.stringify(Object.assign({}, best, { day: 'امبارح' })); // يوم جديد: الـ 3 شهور تتقري تاني
  e.c.metaAll_ = (path, q) => { if (q && q.time_increment === 'monthly') throw new Error('Meta code 80000: rate limit'); return real(path, q); };
  e.c.refreshTodayFunnel_();
  let now = JSON.parse(e.doc.TODAY_FUNNEL);
  assert.ok(now.accounts.every(a => !a.error && a.raw), 'مفيش ⚠️ على الحسابات');
  assert.deepEqual(JSON.parse(e.doc.TODAY_FUNNEL_BEST).months, best.months, 'الـ 3 شهور القديمة فضلت');
  assert.match(e.c.getStatus_('TODAY_BENCH'), /⚠️[\s\S]*آخر 3 شهور[\s\S]*80000/);
  e.c.metaAll_ = (path, q) => { if (q && !q.time_increment) throw new Error('Meta code 17: User request limit reached'); return real(path, q); };
  e.c.refreshTodayFunnel_();
  now = JSON.parse(e.doc.TODAY_FUNNEL);
  assert.ok(now.accounts.every(a => /code 17/.test(a.error)), 'الحساب متعلّم');
  assert.deepEqual(now.accounts.map(a => a.raw), first.accounts.map(a => a.raw), 'بآخر أرقام نفس اليوم');
  assert.match(e.c.getStatus_('TODAY_BENCH'), /\(النهارده\): Meta code 17/);
  e.c.metaAll_ = real;
  e.c.refreshTodayFunnel_();
  assert.match(e.c.getStatus_('TODAY_BENCH'), /^.*✓/);
});

test('Meta Campaigns فيه الدوبليكيشن: أوردرات المنصة قدام شوبيفاي بالـ UTM واللي اتطلب من جوه التطبيق متوزع تقديري (و DIRECT مالوش أثر بره)، لكل كامبين وأد سيت وإعلان، و TikTok تحت Meta، وتاب Duplication القديم اتشال', () => {
  const probe = env(), today = probe.c.todayKey_(), yest = probe.c.shiftKey_(today, -1), B = '(blank)';
  const flow = (id, day, products, x) => {
    const r = ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 500, ' ' + day + 'T10:00:00+03:00', B, B, B, B, B, B, B, B, B, products, '4655075', B, B];
    Object.keys(x || {}).forEach(k => { r[k] = x[k]; });
    return r;
  };
  const fb = (camp, content) => ({ 6: 'facebook', 8: camp, 9: content || B });
  const c2 = row => Object.assign(row, { campaign_id: 'C2', campaign_name: 'Camp 2', adset_id: 'S2', adset_name: 'Set 2' });
  const e = env({ orderHead: FLOW_HEAD.concat(['Journey']), activeAds: { [A1]: ['111'] },
    ads: { [A1]: [adRow(today, '111', 600), adRow(today, '222', 400), c2(adRow(today, '333', 100)), adRow(yest, '111', 300)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil', 222: 'https://chance-cosmetics.com/products/lip-oil', 333: 'https://chance-cosmetics.com/products/blush' },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300], ['P2', 'V2', 'Blush', 'Default Title', 'BL', 'blush', 40, 250]],
    orders: [flow(1, today, 'Lip Oil x1', fb('Camp', '111')), flow(2, today, 'Lip Oil x1', fb('Camp', '222')), flow(3, today, 'Blush x1', fb('Camp 2')),
      flow(4, today, 'Lip Oil x1', { 14: 'Direct(Chancestoreegy)', 19: 'ua=FB' }), flow(5, today, 'Mask x1', { 14: 'Direct(Chancestoreegy)', 19: 'ua=IG;fbc=1' }),
      flow(10, today, 'Lip Oil x1', { 14: 'Direct(Chancestoreegy)', 19: 'ua=web;fbc=1' }), // DIRECT: فيسبوك قديم ومن متصفح، مش في Meta
      flow(6, today, 'Blush x1', { 16: 'shopify_draft_order' }), flow(7, today, 'Blush x1', { 6: 'instagram', 9: 'link_in_bio' }),
      flow(8, yest, 'Lip Oil x1', fb('Camp', '111')), flow(9, today, 'Blush x1', { 6: 'tiktok', 8: 'TT Camp' })] });
  e.user.TIKTOK_TOKEN = 'TTTOKEN';
  fakeTikTok(e, { rows: [{ day: today, ad: '9001', spend: 150, buys: 3 }] });
  e.c.setupAll();
  liveAll(e); liveAll(e);
  assert.equal(e.ss.getSheetByName('Duplication'), null, 'تاب Duplication اتشال: أرقامه في Meta Campaigns');
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = () => sh.getDataRange().getValues();
  assert.deepEqual([v()[1][0], v()[1][1], v()[1][4]], ['الفترة', 'النهارده', today + ' (لحد دلوقتي)']);
  const mi = v().findIndex(r => /^META — الكامبينات الشغالة/.test(String(r[0]))), ti = v().findIndex(r => /^TIKTOK — الكامبينات الشغالة/.test(String(r[0])));
  assert.ok(mi > 0 && ti > mi, 'TikTok تحت Meta');
  const at = (from, name) => v().findIndex((r, i) => i > from && String(r[4]).trim() === name);
  assert.equal(e.ss.getSheetByName('Today').getDataRange().getValues().find(r => r[0] === 'META TOTAL')[3], 5, 'META TOTAL: 3 بالـ UTM + 2 من جوه التطبيق، من غير DIRECT');
  // الكامبين الشغالة: أوردر Lip Oil اللي من جوه فيسبوك على 111 و 222 بالصرف (0.6 و 0.4)، و Mask مفيش إعلان عليه فعلى كل اللي صرفوا النهارده (1000 من 1100)
  // الصرف، أوردرات المنصة، شوبيفاي بالـ UTM، التقديري، الدوبليكيشن = (4 − 3.9) ÷ 4 (من أوردرات المنصة)
  const c1 = at(mi, 'Camp');
  assert.deepEqual(v()[c1].slice(7, 12), [1000, 4, 2, 1.9, 0.023]);
  assert.deepEqual([v()[c1][0], v()[c1][2]], ['Chance 26', 'شغالة']);
  assert.deepEqual([v()[at(mi, '• Ad 111')].slice(7, 11), v()[at(mi, '• Ad 222')].slice(7, 11)], [[600, 2, 1, 1.1], [400, 2, 1, 0.8]]);
  assert.equal(at(mi, 'Camp 2'), -1, 'Camp 2 واقفة ومالهاش رؤاس كويس: مش هنا');
  // TikTok: 3 من المنصة، وأوردر واحد من شوبيفاي اتربط بالكامبين من اسمها في الـ UTM، ومن غير تقديري
  const tt = at(ti, 'TT Camp');
  assert.deepEqual(v()[tt].slice(7, 12), [150, 3, 1, '', 0.667], 'الدوبليكيشن = (3 − 1) ÷ 3');
  assert.equal(sh.attr(tt + 1, 12).bg, '#f4cccc', 'المنصة بتعد أكتر بـ 20%');
  // الكارت اللي فوق: Meta وتحته TikTok، والدوبليكيشن في أوله: Meta 6 من المنصة (الكامبينتين) قدام 3 بالـ UTM و 2 من جوه التطبيق (زي META TOTAL)
  const hm = v().findIndex(r => r[0] === 'حسابات Meta'), ht = v().findIndex(r => r[0] === 'حسابات TikTok');
  assert.ok(hm > 0 && ht > hm && ht < mi, 'كارت TikTok تحت كارت Meta وفوق الجداول');
  assert.deepEqual(v()[hm + 1].slice(0, 7), ['Chance 26', '', '', '', 6, 5, 0.167], 'الدوبليكيشن = (6 − 5) ÷ 6');
  assert.equal(sh.attr(hm + 2, 7).bg, '#d9ead3', 'أقل من 20%: أخضر');
  assert.deepEqual(v()[ht].slice(4, 7), ['أوردرات TikTok (الفترة)', 'أوردرات شوبيفاي (الفترة، UTM)', 'الدوبليكيشن']);
  assert.deepEqual(v()[ht + 1].slice(4, 7), [3, 1, 0.667]);
  // الفترة من القايمة في B2
  sh.getRange('B2').setValue('آخر 7 أيام');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  assert.deepEqual(v()[at(mi, 'Camp')].slice(7, 10), [1300, 6, 3], 'إمبارح داخل: إعلان 111 (2) وأوردر 8');
});

test('Meta Campaigns: نفس زرار ON / OFF لكامبينات TikTok (بوب اب الأول، وبعدين campaign/status/update)، والميزانية اليومية من TikTok', () => {
  const probe = env(), today = probe.c.todayKey_();
  const e = env({ orderHead: FLOW_HEAD, orders: [], ads: { [A1]: [] } });
  e.user.TIKTOK_TOKEN = 'TTTOKEN';
  const o = { rows: [{ day: today, ad: '9001', spend: 150, buys: 3 }],
    camps: [{ campaign_id: 'TC1', operation_status: 'ENABLE', budget: 0, budget_mode: 'BUDGET_MODE_INFINITE' }],
    groups: [{ adgroup_id: 'TG1', campaign_id: 'TC1', operation_status: 'ENABLE', budget: 250, budget_mode: 'BUDGET_MODE_DAY' }],
    ads: [{ ad_id: '9001', campaign_id: 'TC1', operation_status: 'ENABLE' }] };
  fakeTikTok(e, o);
  e.c.setupAll();
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = () => sh.getDataRange().getValues();
  const ti = v().findIndex(r => /^TIKTOK — الكامبينات الشغالة/.test(String(r[0])));
  const tt = v().findIndex((r, i) => i > ti && String(r[4]).trim() === 'TT Camp') + 1;
  assert.ok(ti > 0 && tt > 0, 'كامبين TikTok في الجدول');
  const adv = JSON.parse(e.c.propGetBig_('MCAMP_TT_STATE')).adv.TC1;
  assert.ok(adv, 'الحساب بتاعها اتعرف');
  // الميزانية على الأد جروب: الكامبين مجموعها رمادي، والأد جروب ميزانيته
  assert.deepEqual([v()[tt - 1][3], v()[tt - 1][6], v()[tt][6]], [true, 250, 250]);
  assert.equal(sh.attr(tt, 7).fc, '#6b7280');
  const asked = [];
  let say = 'NO';
  e.c.SpreadsheetApp.getUi = () => ({ alert: (title, text, b) => { asked.push([title, text, b]); return say; }, ButtonSet: { YES_NO: 'YES_NO' }, Button: { YES: 'YES', NO: 'NO' } });
  const click = value => {
    sh.getRange(tt, 4).setValue(value);
    e.c.mcToggleEdit({ range: { getColumn: () => 4, getRow: () => tt, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => value } });
  };
  click(false);
  assert.equal(o.posts, undefined, 'No: مفيش حاجة اتبعتت لـ TikTok');
  assert.equal(sh.getRange(tt, 4).getValue(), true);
  assert.match(asked[0][1], /^هتقفل الكامبين دي في TikTok دلوقتي:\n\nTT Camp\n.*\nالميزانية: 250 في اليوم\n\nهتوقف صرف على طول\. متأكد؟$/);
  say = 'YES';
  click(false);
  assert.deepEqual(o.posts, [{ path: 'campaign/status/update/', advertiser_id: adv, campaign_ids: ['TC1'], operation_status: 'DISABLE' }]);
  assert.match(sh.attr(tt, 4).note, /^⏸ اتقفلت في TikTok من الشيت/);
  assert.equal(JSON.parse(e.c.propGetBig_('MCAMP_TT_STATE')).status.TC1, 'DISABLE');
  // TikTok رفض (الأبليكيشن مالوش صلاحية): المربع بيرجع والسبب في النوت
  o.refuse = 'No permission to operate campaign';
  click(true);
  assert.deepEqual(o.posts[1], { path: 'campaign/status/update/', advertiser_id: adv, campaign_ids: ['TC1'], operation_status: 'ENABLE' });
  assert.equal(sh.getRange(tt, 4).getValue(), false);
  assert.match(sh.attr(tt, 4).note, /Campaign Management/);
  // الأد جروب والإعلان: نفس الزرار، و adgroup/status/update و ad/status/update
  delete o.refuse;
  assert.deepEqual([v()[tt][3], v()[tt + 1][3]], [true, true]);
  const tick = (row, value) => {
    sh.getRange(row, 4).setValue(value);
    e.c.mcToggleEdit({ range: { getColumn: () => 4, getRow: () => row, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => value } });
  };
  tick(tt + 1, false);
  assert.deepEqual(o.posts[2], { path: 'adgroup/status/update/', advertiser_id: adv, adgroup_ids: ['TG1'], operation_status: 'DISABLE' });
  assert.equal(asked[asked.length - 1][0], 'قفل أد جروب في TikTok');
  tick(tt + 2, false);
  assert.deepEqual(o.posts[3], { path: 'ad/status/update/', advertiser_id: adv, ad_ids: ['9001'], operation_status: 'DISABLE' });
  // الميزانية على الأد جروب: adgroup/budget/update، ومن صف الكامبين (مجموعهم) مابتتغيرش
  const budget = (row, value) => {
    sh.getRange(row, 7).setValue(value);
    e.c.mcToggleEdit({ range: { getColumn: () => 7, getRow: () => row, getSheet: () => sh, getNumRows: () => 1, getNumColumns: () => 1, getValue: () => value } });
  };
  budget(tt + 1, 300);
  assert.deepEqual(o.posts[4], { path: 'adgroup/budget/update/', advertiser_id: adv, budget: [{ adgroup_id: 'TG1', budget: 300 }] });
  assert.match(asked[asked.length - 1][1], /^هتغير الميزانية اليومية بتاعة الأد جروب في TikTok دلوقتي:\n\nTT Group\nفي كامبين: TT Camp\n.*\n\nمن 250 لـ 300 في اليوم \(\+20%\)/);
  assert.equal(JSON.parse(e.c.propGetBig_('MCAMP_TT_STATE')).budgets.TG1, 300);
  budget(tt, 900);
  assert.equal(o.posts.length, 5);
  assert.match(sh.attr(tt, 7).note, /مجموع ميزانيات الأد جروبس/);
});

test('Actions و Analysis: المهم بس في Actions بالأولوية، والتاسكات بقبل وبعد، والجداول الصغيرة فوق في Analysis والتفاصيل تحت + (والستوك + على كل منتج)', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const variant = (id, handle, product, title, qty) => ({ id: 'gid://shopify/ProductVariant/' + id, title, inventoryQuantity: qty, product: { handle, title: product } });
  const variants = [variant(11, 'lip-oil', 'Lip Oil', 'Red', 2), variant(12, 'lip-oil', 'Lip Oil', 'Pink', 40), variant(13, 'lip-oil', 'Lip Oil', 'Nude', 0),
    variant(21, 'blush', 'Blush', 'Default Title', 50)];
  const line = (title, qty, v) => ({ title, quantity: qty, currentQuantity: qty, variant: { id: 'gid://shopify/ProductVariant/' + v } });
  const order = (id, day, lines, x) => Object.assign({ id: 'gid://shopify/Order/' + id, createdAt: day + 'T10:00:00Z', sourceName: 'web',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [{ key: 'user_agent', value: 'Mozilla/5.0 [FBAN/FBIOS;FBAV/450.0]' }], /* من جوه تطبيق فيسبوك: Meta */ lineItems: { nodes: lines }, customerJourneySummary: { lastVisit: null } }, x || {});
  const created = [];
  let id = 1;
  for (let n = 1; n <= 12; n++) created.push(order(id++, d(n), [line('Lip Oil', 1, 11), line('Lip Oil', 1, 13)]), order(id++, d(n), [line('Blush', 1, 21)]));
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [], activeAds: { [A1]: ['111'] },
    ads: { [A1]: [adRow(today, '111', 600), adRow(d(1), '111', 900), adRow(d(2), '111', 900), adRow(d(3), '111', 900), adRow(d(5), '111', 300)] },
    creatives: { 111: 'https://chance-cosmetics.com/products/lip-oil' } });
  fakeShopify(e, [], { created, variants });
  e.c.orderStatus_ = x => (Number(String(x).split('/').pop()) % 4 === 0 ? { code: 'C', revenue: null } : { code: 'D', revenue: null });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick(); e.c.liveTick();
  e.doc.ACTIVE_PRODUCTS = JSON.stringify({ 'Lip Oil': 1 }); // عليه إعلان شغال
  e.c.refreshFunnel_(true); // الفانل مابيتقريش من 3 لـ 9 الصبح لوحده
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const sh = e.ss.getSheetByName('Actions'), an = e.ss.getSheetByName('Analysis');
  assert.ok(sh && an, 'تابين: Actions و Analysis');
  assert.doesNotMatch(String(sh.getRange('A2').getValue()), /⚠️/, 'كل الأجزاء اتحسبت');
  const v = () => sh.getDataRange().getValues(), find = (col, re) => v().findIndex(r => re.test(String(r[col])));
  // Actions: الأكشنز (A) والتاسكات (G) جنب بعض، والمهم بس
  assert.deepEqual([v()[3][0], v()[3][6]].map(x => x.split(' — ')[0].split(' (')[0]), ['الأكشنز', 'التاسكات']);
  assert.deepEqual(v()[4].slice(0, 21), ['الأولوية', 'المشكلة وتعمل إيه', 'الكامبين / المنتج', 'ليه (بالأرقام)', '➕ تاسك', '', 'التاسك', 'الأولوية', 'الحالة', 'اتضافت يوم', 'ملاحظات',
    'الكامبين', 'المتريكس اللي تظهر (اختار كذا واحد)', 'الأوبتيمايز على', 'اتعملت يوم', 'قبل: آخر 3 أيام', 'قبل: آخر 7 أيام', 'خلال اليوم', 'بعد: 3 أيام', 'بعد: 7 أيام', 'النتيجة']);
  // أقسام بنفس ترتيب كروت Today، وكل قسم عنوانه بعدد مشاكله
  const bands = v().map((r, i) => [i, String(r[0])]).filter(x => /\(\d+ (مشكلة|فرصة)|^📝/.test(x[1]));
  assert.deepEqual(bands.map(x => x[1].split('   ')[0]), ['الستوك والمنتجات', 'الكامبينات والدوبليكيشن', 'الحسابات والـ 3 ساعات', 'الفانل والموقع',
    'الإلغاء والمحافظات', '🟢 Scaling', '📝 تاسكاتك اللي لسه']);
  assert.equal(bands[0][1], 'الستوك والمنتجات   (1 مشكلة، منهم 1 عاجل)');
  assert.equal(v()[bands[1][0] + 1][0], 'مفيش مشاكل هنا دلوقتي ✅', 'قسم فاضي بيقول كده');
  // الستوك: Lip Oil عليه إعلان، Nude خلص و Red يكفي يومين، وكانوا بيتباعوا 12 قطعة في الشهر: عاجل
  // تعمل إيه (B)، والمنتج في خانة لوحده (C)، وليه بالأرقام نقط تحت بعض (D)
  const s0 = bands[0][0] + 1;
  assert.deepEqual(v()[s0].slice(0, 5), ['🔴 عاجل', 'اطلب ستوك بالترتيب ده:\n• Nude: 30 قطعة\n• Red: 28 قطعة\nولحد ما يوصل، شيل الألوان الخلصانة من الإعلانات', 'Lip Oil',
    '1 لون خلص و 1 لون قرّب يخلص، وعليه 1 إعلان شغال\n• Nude: نفد، اتباع 12 في 30 يوم\n• Red: يكفي 2 يوم، اتباع 12 في 30 يوم', false]);
  // الفانل (CPM غلي) راقب بس: مش في الأكشنز، في تاب Analysis
  // العدد بيتغير مع التاريخ (البنشمارك آخر 3 شهور، وأيام الاختبار ممكن تقع فيها)، فالمهم إن الفانل في قايمة تتراقب في Analysis
  assert.ok(v().some(r => /^🟡 \d+ حاجة تتراقب بس \(من غير أكشن دلوقتي\): في تاب Analysis$/.test(String(r[0]))));
  const watch = an.getDataRange().getValues().findIndex(r => /^🟡 تتراقب بس \(\d+\)$/.test(String(r[0])));
  assert.ok(watch > 0 && an.getDataRange().getValues().slice(watch + 3, watch + 8).some(r => r[0] === 'الفانل'), 'الفانل في تتراقب بس');
  assert.equal(find(1, /CPM/), -1);
  // كارت الستوك في Today بيودّي على القسم ده في Actions
  assert.equal(e.c.todayProblems_().rows.stock, s0);
  // Analysis: الجداول الصغيرة فوق جنب بعض
  const a = () => an.getDataRange().getValues(), at = (col, re) => a().findIndex(r => re.test(String(r[col])));
  assert.deepEqual([a()[3][0], a()[3][6], a()[3][12]].map(x => x.split(' (')[0]), ['النهارده بسرعة', 'الحسابات — Shopify ROAS', 'المشاكل المهمة']);
  assert.deepEqual(a()[4].slice(6, 11), ['الحساب', 'النهارده', 'آخر 3 أيام', 'آخر 7 أيام', 'الشهر كله']);
  assert.deepEqual(a()[5].slice(12, 15), ['🔴 عاجل', '1 لون خلص و 1 لون قرّب يخلص، وعليه 1 إعلان شغال:\nLip Oil', 'الستوك']);
  assert.equal(a()[5][6], 'البيزنس كله (زي Closing)');
  const cn = at(0, /^الإلغاء \(7 أيام\)$/);
  assert.deepEqual(a()[cn].slice(0, 4).map(x => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)), ['الإلغاء (7 أيام)', 0.214, 0.3, '-8.6 نقطة']);
  // التفاصيل تحت، كل جزء تحت + مقفول، والستوك + جنب كل منتج على ألوانه
  // العنوان قصير وكبير على صفين، والـ + على التاني، وتحته سطر بيقول فيه إيه
  const st = at(0, /^📦 الستوك \(1 منتج\)$/) + 1, lip = at(0, /^Lip Oil \(2 لون\)$/), R = i => i + 1;
  assert.match(a()[st + 1][0], /^المنتجات اللي عليها إعلانات أو بتتباع كتير/);
  assert.deepEqual(a()[lip + 1].slice(0, 5), ['   ↳ Nude', 0, 7, 12, 'نفد']);
  assert.equal(a()[lip + 1][7], 30, 'اطلب كام');
  assert.deepEqual([an.getRowGroupDepth(R(st - 1)), an.getRowGroupDepth(R(st)), an.getRowGroupDepth(R(st + 1)), an.getRowGroupDepth(R(lip)), an.getRowGroupDepth(R(lip + 1))], [0, 0, 1, 1, 2]);
  assert.equal(an.getRowGroup(R(st + 1), 1).isCollapsed(), true, 'مقفول');
  assert.equal(an.getRowGroupDepth(R(at(0, /^النهارده بسرعة/) + 2)), 0, 'الجداول الصغيرة بره الجروبات');
  // اللي اتفتح بيفضل مفتوح مع التحديث
  an.getRowGroup(R(st + 1), 1).expand();
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  assert.equal(an.getRowGroup(R(at(0, /^📦 الستوك/) + 2), 1).isCollapsed(), false);
  const roas = at(0, /^الشهر لحد النهارده$/);
  assert.equal(a()[roas - 1][2], 'Chance 26');
  assert.equal(a()[roas + 1][0], e.c.anaDay_(today) + ' (لحد دلوقتي)');

  // تاسك مكتوب بإيدي بأولوية عاجل على الكامبين: بيدخل في الأكشنز (قسم التاسكات)، وتاريخ إضافته بيتكتب لوحده
  const day = k => Number(k.slice(8, 10)) + '/' + Number(k.slice(5, 7));
  sh.getRange('G6').setValue('اعمل كرييتيف جديد لـ Lip Oil');
  sh.getRange('H6').setValue('🔴 عاجل');
  sh.getRange('L6:N6').setValues([['Camp', 'الصرف، CPM', 'CTR']]);
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const task = find(1, /^اعمل كرييتيف جديد لـ Lip Oil$/);
  assert.deepEqual(v()[task].slice(0, 4), ['🔴 عاجل', 'اعمل كرييتيف جديد لـ Lip Oil', 'Camp', 'مكتوبة بإيدك يوم ' + today]);
  assert.ok(task > find(0, /^📝 تاسكاتك اللي لسه/), 'تحت عنوان التاسكات');
  assert.deepEqual(v()[5].slice(6, 10), ['اعمل كرييتيف جديد لـ Lip Oil', '🔴 عاجل', 'لسه', today]);
  // قبل (الحالة لسه): آخر 3 أيام كاملة (900 في اليوم، 1000 ظهور و 20 كليك في اليوم) وآخر 7، والمتريكس اللي اخترتها + اللي بنعمل عليه أوبتيمايز
  assert.equal(v()[5][15], day(d(3)) + ' → ' + day(d(1)) + '\nالصرف في اليوم: 900\nCPM: 900\nCTR: 2.00%');
  assert.equal(v()[5][16], day(d(7)) + ' → ' + day(d(1)) + '\nالصرف في اليوم: 429\nCPM: 750\nCTR: 2.00%');
  assert.deepEqual(v()[5].slice(17, 21), ['لما الحالة تبقى خلصت', 'لما الحالة تبقى خلصت', 'لما الحالة تبقى خلصت', '']);
  // المتريكس: كل واحد تختاره من القايمة بينزل تحت اللي قبله، وتختاره تاني يتشال
  const pick = (value, old) => { sh.getRange('M6').setValue(value); e.c.onEdit({ value: value, oldValue: old, range: { getSheet: () => sh, getA1Notation: () => 'M6' } }); return sh.getRange('M6').getValue(); };
  assert.equal(pick('Shopify ROAS', 'الصرف، CPM'), 'الصرف في اليوم\nCPM\nShopify ROAS');
  assert.equal(pick('CPP', 'الصرف في اليوم\nCPM\nShopify ROAS'), 'الصرف في اليوم\nCPM\nShopify ROAS\nCPP');
  assert.equal(pick('CPM', 'الصرف في اليوم\nCPM\nShopify ROAS\nCPP'), 'الصرف في اليوم\nShopify ROAS\nCPP', 'اختارته تاني: اتشال');
  assert.equal(pick('CTR', ''), 'CTR', 'الخانة كانت فاضية');
  assert.equal(pick('CTR، CPC', 'CTR'), 'CTR\nCPC', 'كتبت كذا واحد: بيتكتبوا تحت بعض');
  assert.equal(pick('CPM، CTR، CPC، Hook rate', 'CTR\nCPC'), 'CTR\nCPC\nCPM\nHook rate', 'مجموعة من القايمة: بتتضاف');
  assert.equal(pick('كل المتريكس', 'CTR'), 'كل المتريكس');
  assert.equal(pick('الفريكونسي', 'كل المتريكس').split('\n').length, 12, 'من كل المتريكس: اتشال واحد');
  assert.equal(pick('الصرف، CPM', 'x'), 'الصرف في اليوم\nCPM');
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  assert.equal(v()[5][15], day(d(3)) + ' → ' + day(d(1)) + '\nالصرف في اليوم: 900\nCPM: 900\nCTR: 2.00%', 'المتريكس تحت بعض بنفس الترتيب');
  assert.notEqual(sh.attr(6, 7).bg, '#dc2626', 'لسه متضاف النهارده: مش أحمر');
  // الحالة خلصت: "اتعملت يوم" النهارده، والتاسك بيروح تاب Completed Tasks، والبعد بيبدأ لايف من النهارده
  sh.getRange('I6').setValue('خلصت');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'I6' } });
  // الصف كله بيتنقل على طول لـ Completed Tasks (من غير ما يستنى التحديث)، ومفيش حاجة منه بتفضل في جدول التاسكات
  assert.deepEqual(e.ss.getSheetByName('Completed Tasks').getRange('A3:I3').getValues()[0].slice(0, 9),
    ['اعمل كرييتيف جديد لـ Lip Oil', '🔴 عاجل', 'خلصت', today, '', 'Camp', 'الصرف في اليوم\nCPM', 'CTR', today]);
  assert.ok(sh.getRange('G6:U6').getValues()[0].every(x => x === ''), 'الصف فضي كله');
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  assert.match(String(e.ss.getSheetByName('Completed Tasks').getRange('L3').getValue()), new RegExp('^' + day(today) + ' \\(النهارده لحد دلوقتي\\)\\nالصرف في اليوم: [\\d,]+\\nCPM: 600\\n'), 'خلال اليوم: يوم ما اتعملت لحد دلوقتي');
  assert.equal(find(1, /^اعمل كرييتيف جديد/), -1, 'خلصت: خرجت من الأكشنز');
  assert.equal(find(6, /^اعمل كرييتيف جديد/), -1, 'وخرجت من جدول التاسكات');
  const doneTab = e.ss.getSheetByName('Completed Tasks'), dv = () => doneTab.getDataRange().getValues();
  assert.match(String(dv()[0][0]), /^COMPLETED TASKS — التاسكات اللي خلصت \(1\)/);
  assert.deepEqual(dv()[2].slice(0, 4), ['اعمل كرييتيف جديد لـ Lip Oil', '🔴 عاجل', 'خلصت', today]);
  assert.match(String(dv()[2][12]), new RegExp('^' + day(today) + ' → النهارده \\(يوم 1 من 3\\)\\nالصرف في اليوم: '));
  assert.equal(dv()[2][14], 'CTR\n3 أيام: 0% زي ما هو (لسه)\n7 أيام: 0% زي ما هو (لسه)');
  // ترجع لسه من تاب Completed Tasks: ترجع جدول التاسكات
  doneTab.getRange('C3').setValue('لسه');
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  assert.equal(v()[5][6], 'اعمل كرييتيف جديد لـ Lip Oil');
  assert.equal(dv()[2][0], 'لسه مفيش تاسكات خلصت');
  // ➕ على أكشن الستوك: بيبقى تاسك (اسمه الأكشن واسم المنتج) في أول صف فاضي، ويستخبى من الأكشنز
  const stock = find(1, /^اطلب ستوك بالترتيب/);
  sh.getRange(stock + 1, 5).setValue(true);
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'E' + (stock + 1) } });
  assert.deepEqual(v()[6].slice(6, 10).concat(v()[6].slice(11, 14)), ['اطلب ستوك\nLip Oil', '🔴 عاجل', 'لسه', today, 'Lip Oil', '', 'الأوردرات في اليوم']);
  assert.equal(v()[6][10], 'Nude: 30\nRed: 28', 'الملاحظة: كل حاجة في سطر');
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  assert.equal(find(1, /^اطلب ستوك بالترتيب/), -1, 'استخبى من الأكشنز');
  assert.ok(find(1, /^اطلب ستوك\nLip Oil$/) > find(0, /^📝 تاسكاتك اللي لسه/), 'وبقى تاسك');
  // تاسك بقاله أكتر من يوم ولسه: الصف كله أحمر والكلام أبيض
  sh.getRange('J7').setValue(d(3));
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const old3 = v().findIndex(r => r[9] === d(3)) + 1;
  assert.deepEqual([sh.attr(old3, 7).bg, sh.attr(old3, 7).fc, sh.attr(old3, 12).bg], ['#dc2626', '#ffffff', '#dc2626']);
  // التاب القديم (Analysis & Actions) بيتغير اسمه لـ Actions واللي مكتوب فيه بيفضل
  sh.setName('Analysis & Actions');
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  assert.equal(e.ss.getSheetByName('Analysis & Actions'), null);
  assert.ok(e.ss.getSheetByName('Actions').getRange('G6:G7').getValues().some(r => r[0] === 'اطلب ستوك\nLip Oil'));
  // التاب بتاع 1.79: المهام في G:K وقبل وبعد في L:O. المهام بتفضل، وكل صف في قبل وبعد بيبقى تاسك خلصت يومها (في Completed Tasks)
  delete e.doc.ANA_LAYOUT;
  sh.getRange(6, 7, Number(e.doc.ANA_ROWS), 15).clearContent();
  sh.getRange('G6:K6').setValues([['تاسك قديم', '🟠 مهم', 'لسه', d(2), '']]);
  sh.getRange('L6:O6').setValues([['وقفت الكامبين الخسرانة', d(3), 'الصرف في اليوم', 'Camp']]);
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const old = dv().find(r => r[0] === 'وقفت الكامبين الخسرانة');
  assert.deepEqual(old.slice(0, 9), ['وقفت الكامبين الخسرانة', '🟡 راقب', 'خلصت', d(3), 'من جدول قبل وبعد القديم', 'Camp', '', 'الصرف في اليوم', d(3)]);
  // قبل: 300 في 3 أيام (100 في اليوم)، بعد: 900 في اليوم، و 3 أيام خلصوا
  assert.match(String(old[11]), new RegExp('^' + day(d(3)) + ' \\(يوم ما اتعملت\\)\\nالصرف في اليوم: 900'), 'خلال اليوم: اليوم نفسه كامل');
  assert.match(String(old[14]), /^الصرف في اليوم\n3 أيام: \+800% زاد\n7 أيام: .* \(لسه\)$/);
  assert.ok(v().some(r => r[6] === 'تاسك قديم' && r[7] === '🟠 مهم'));
  // الصف كله مربوط ببعضه: تاسك تخلص والتاسكات اللي تحتها بتطلع بصفوفها كاملة، ومفيش كامبين ولا أرقام من تاسك تانية بتفضل
  const T = () => sh.getRange(6, 7, Number(e.doc.ANA_ROWS), 15).getValues(), draw = () => e.c.withLock_(() => e.c.writeAnalysisTab_());
  sh.getRange(6, 7, Number(e.doc.ANA_ROWS), 15).clearContent();
  sh.getRange('G6:N8').setValues([['تاسك 1', '🔴 عاجل', 'لسه', today, '', 'Camp', 'CTR', 'CTR'], ['تاسك 2', '🔴 عاجل', 'لسه', today, '', '', '', ''],
    ['تاسك 3', '🔴 عاجل', 'لسه', today, '', 'Camp', 'CPM', 'CPM']]);
  draw();
  const t1 = T()[0];
  assert.deepEqual([T()[0][0], T()[1][0], T()[2][0]], ['تاسك 1', 'تاسك 2', 'تاسك 3']);
  sh.getRange('I6').setValue('خلصت');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'I6' } });
  assert.deepEqual(T()[0], ['تاسك 2', '🔴 عاجل', 'لسه', today, '', '', '', '', '', 'اختار الكامبين', '', '', '', '', ''], 'تاسك 2 طلعت بصفها كله، من غير كامبين تاسك 1 ولا أرقامها');
  assert.equal(T()[1][0], 'تاسك 3');
  assert.equal(T()[1][5], 'Camp');
  assert.ok(T()[2].every(x => x === ''), 'آخر صف فضي');
  assert.ok(dv().some(r => r[0] === 'تاسك 1' && r[5] === 'Camp' && r[9] === t1[9]), 'تاسك 1 في Completed Tasks بأرقامها');
  draw();
  assert.deepEqual([T()[0][0], T()[1][0], T()[2][0]], ['تاسك 2', 'تاسك 3', '']);
  assert.ok(dv().some(r => r[0] === 'تاسك 1'));
  // مسحت اسم التاسك: الصف كله بيتمسح، مش الاسم بس
  sh.getRange('G7').setValue('');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'G7' } });
  assert.ok(T()[1].every(x => x === ''), 'صف تاسك 3 اتمسح كله');
  // حاجة فاضلة في صف فاضي (من غير اسم تاسك): التحديث اللي بعده بيمسحها حتى لو الرسمة ماتغيرتش
  draw();
  sh.getRange('L9').setValue('Camp');
  sh.getRange('P9').setValue('أرقام قديمة');
  draw();
  assert.deepEqual([sh.getRange('L9').getValue(), sh.getRange('P9').getValue()], ['', '']);
  // ➕ في صف فيه حاجات قديمة: التاسك الجديدة بتاخد الصف كله
  sh.getRange('L7:P7').setValues([['Camp', 'CPM', 'CPM', d(2), 'قديم']]);
  e.c.anaAddTask_(['تاسك جديدة', '🟠 مهم', 'لسه', today, '', '', '', '']);
  assert.deepEqual(T()[1].slice(0, 10), ['تاسك جديدة', '🟠 مهم', 'لسه', today, '', '', '', '', '', '']);
});

test('Analysis: كل 3 ساعات لوحدها قدام نفس الوقت في الأسبوع اللي فات، والكامبين اللي صرفت فيها من غير أوردرات، ولقطات الكامبينات بتتاخد مع لقطة Today', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const attrs = m => Object.keys(m).map(k => ({ key: k, value: m[k] }));
  const fb = { customAttributes: attrs({ utm_source: 'facebook', utm_campaign: 'Camp', utm_content: '111', 'Order Referrer': 'Facebook' }) };
  const order = (id, day, hm) => Object.assign({ id: 'gid://shopify/Order/' + id, createdAt: day + 'T' + hm + ':00Z', sourceName: 'web',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1 }] }, customerJourneySummary: { lastVisit: null } }, fb);
  // كل يوم من الأسبوع اللي فات: 4 أوردرات بين 9 و 12 الضهر (8 الصبح UTC = 10 بتوقيت القاهرة) على صرف 1000 = رؤاس 2. النهارده: أوردر واحد.
  const created = [order(1, today, '08:00')];
  let id = 2;
  for (let n = 2; n <= 8; n++) for (let k = 0; k < 4; k++) created.push(order(id++, d(n), '08:0' + k));
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [], ads: { [A1]: [adRow(today, '111', 1000)] } });
  fakeShopify(e, [], { created });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick(); e.c.liveTick();
  const intra = e.ss.getSheetByName('Intraday') || e.ss.insertSheet('Intraday');
  const rows = [['Date', 'Slot', 'Platform', 'Spend', 'Orders', 'CPP', 'Revenue']];
  for (let n = 0; n <= 8; n++) rows.push([d(n), '9:00', 'META', 0, 0, '', 0], [d(n), '12:00', 'META', 1000, 0, '', 0]);
  intra.getRange(1, 1, rows.length, 7).setValues(rows);
  const snaps = e.ss.getSheetByName('Intraday Ads') || e.ss.insertSheet('Intraday Ads');
  snaps.getRange(1, 1, Math.max(snaps.getLastRow(), 3), 7).clearContent();
  snaps.getRange(1, 1, 3, 7).setValues([['Date', 'Slot', 'Platform', 'Account ID', 'Campaign ID', 'Campaign', 'Spend'],
    [today, '9:00', 'META', A1, 'C1', 'Camp', 100], [today, '12:00', 'META', A1, 'C1', 'Camp', 900]]);
  e.c.resetCaches_();
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const v = e.ss.getSheetByName('Analysis').getDataRange().getValues();
  // الجدول الصغير فوق: الوقت، والصرف، والرؤاس قدام المعتاد
  assert.deepEqual(v.find(r => r[6] === '9 الصبح → 12 الضهر').slice(6, 10), ['9 الصبح → 12 الضهر', 1000, 0.5, 2]);
  // التفاصيل تحت: الأوردرات والكامبينات اللي صرفت في الوقت ده
  const at = v.findIndex(r => r[0] === '9 الصبح → 12 الضهر');
  assert.deepEqual([v[at].slice(0, 5), v[at][6]], [['9 الصبح → 12 الضهر', 1000, 1, 0.5, 2], '• Camp\n     صرف 800 وجاب 1 أوردر']);
  assert.deepEqual(v.find(r => r[13] === 'النهارده من 9 الصبح لـ 12 الضهر: الرؤاس 0.5 والمعتاد 2').slice(12, 14), ['🟠 مهم', 'النهارده من 9 الصبح لـ 12 الضهر: الرؤاس 0.5 والمعتاد 2'],
    'في المشاكل المهمة');
  const act = e.ss.getSheetByName('Actions').getDataRange().getValues().find(r => /^راجع الكامبين دي في الوقت ده/.test(String(r[1])));
  assert.equal(act[0], '🟠 مهم');
  assert.equal(act[2], 'Camp', 'اسم الكامبين في خانة لوحده');
  assert.match(act[3], /\n• صرف 1,000 وجاب 1 أوردر\nأكتر كامبينات صرفت:\n• Camp\n     صرف 800 وجاب 1 أوردر/);
  // لقطة الكامبينات بتتاخد مع لقطة Today: صرف كل كامبين لحد الساعة دي
  e.c.takeIntraAds_();
  const got = snaps.getDataRange().getValues().slice(1).filter(r => r[0] === today && r[1] !== '9:00' && r[1] !== '12:00');
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].slice(2, 7), ['META', A1, 'C1', 'Camp', 1000]);
});

test('Actions: الحاجات اللي من نوع واحد وأولوية واحدة بتبقى أكشن واحد، والراقب ماينضمش للمهم', () => {
  const e = env(), f = (id, pri, impact, name) => ({ id: id, kind: 'bad', pri: pri, area: 'الكامبينات', title: 'كامبين ' + name + ': تحت التعادل', detail: 'صرف ' + impact,
    action: 'وقّف كامبين ' + name, impact: impact, metric: 'Shopify ROAS', scope: name });
  const out = e.c.anaMerge_([f('camp-stop|1', 1, 500, 'A'), f('camp-stop|2', 1, 900, 'B'), f('camp-stop|3', 1, 100, 'C'), f('win|x', 3, 50, 'W'), f('win|y', 2, 70, 'V')]);
  assert.equal(out.length, 3);
  assert.deepEqual([out[0].pri, out[0].title, out[0].action, out[0].impact], [1, '3 كامبينات شغالة تحت التعادل', 'وقّف:\n• B\n• A\n• C', 1500]);
  assert.equal(out[0].detail, '• B\n• A\n• C', 'كل اسم في سطر لوحده');
  // في تاب Actions كل كامبين في صف لوحده بـ ➕ تحت عنوان الأكشن، والتاسك اسمه الأكشن واسم الكامبين
  assert.equal(JSON.stringify([out[0].head, out[0].subs.map(x => x.label)]), JSON.stringify(['3 كامبينات شغالة تحت التعادل', ['B', 'A', 'C']]));
  assert.equal(e.c.anaTaskText_(out[0].subs[0], out[0].verb), 'وقّف\nB');
  assert.equal(JSON.stringify(['task', 'camp', 'opt'].map(k => e.c.anaFindRow_(9, out[0].subs[0], out[0].verb)[k])), JSON.stringify(['وقّف\nB', 'B', 'Shopify ROAS']));
  assert.equal(JSON.stringify(out.slice(1).map(x => [x.id, x.pri])), JSON.stringify([['win|y', 2], ['win|x', 3]]), 'كل أولوية لوحدها');
});

test('الأرقام موحدة: رؤاس البيزنس في Daily Account Funnel = Closing (صرف Meta + TikTok)، و AOV في GRAND TOTAL = كارت AOV', () => {
  const probe = env(), today = probe.c.todayKey_();
  const e = env({ ads: { [A1]: [adRow(today, '111', 300)], [A2]: [adRow(today, '222', 100)] },
    orders: [['#1', today + 'T10:00:00+03:00', 'Lip Oil x1', 500, '', 'Cairo', 'Camp', 'Ad 111', 'fb'],
      ['#2', today + 'T11:00:00+03:00', 'Lip Oil x1', 250, '', 'Cairo', 'Camp', 'Ad 111', 'fb']] });
  e.user.TIKTOK_TOKEN = 'TTTOKEN';
  fakeTikTok(e, { rows: [{ day: today, ad: '9001', spend: 150, buys: 3 }] });
  e.c.setupAll();
  e.c.liveTick(); e.c.liveTick();
  e.c.refreshFunnelNow();
  const f = e.ss.getSheetByName('Daily Account Funnel').getDataRange().getValues(), k = f.findIndex(r => r[0] === 'كل الحسابات (البيزنس كله)');
  const month = f[k + 1], head = f[2], col = n => month[head.indexOf(n)];
  // 750 مبيعات ÷ (300 + 100 Meta + 150 TikTok)
  assert.equal(Math.round(col('SHOPIFY ROAS') * 1000) / 1000, Math.round(750 / 550 * 1000) / 1000);
  assert.equal(col('CPP'), 275);
  const closing = closingRow(e.ss.getSheetByName('Closing'), 'MONTH TOTAL');
  assert.equal(Math.round(closing.ROAS * 100) / 100, Math.round(col('SHOPIFY ROAS') * 100) / 100, 'نفس رقم Closing');
  // AOV في GRAND TOTAL هو نفس كارت AOV (رقم شوبيفاي نفسه)
  e.doc.SHOPTAB_CARDS = JSON.stringify({ day: today, at: '12:00', cards: [{ key: 'aov', title: 'AOV', values: [333.333, 300, 280], pct: false, up: true }] });
  e.c.withLock_(() => e.c.writeToday_());
  assert.equal(todayRow(e, 'GRAND TOTAL')[6], 333.33);
});

test('حساب المسجات (Chance 26، accounts.messages_only): مش بيطلع في المشاكل ولا الأكشنز، ومفيش أوردرات مانيول عليه، وباقي الأرقام زي ما هي', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20', v3: 300 });
  const flow = (id, n, adId) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + d(n) + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const msgRows = [], webRows = [], orders = [];
  for (let n = 0; n <= 17; n++) {
    msgRows.push(ad(n, 'M1', '1300000000111', 500)); // كامبين مسجات: بتصرف ومفيش أوردرات موقع
    webRows.push(ad(n, 'W1', '1400000000111', 100)); orders.push(flow(n + 1, n, '1400000000111'));
  }
  // الشهر اللي فات: عشان البنشمارك يبقى فيه أرقام والألوان تظهر
  const p = today.split('-').map(Number), last = new Date(Date.UTC(p[0], p[1] - 2, 10)).toISOString().slice(0, 10);
  msgRows.push(Object.assign(ad(0, 'M1', '1300000000111', 900), { date_start: last }));
  webRows.push(Object.assign(ad(0, 'W1', '1400000000111', 300), { date_start: last }));
  // أوردر درافت (مانيول) النهارده: مش بيتحط على حساب المسجات لحد ما التراكنج يشتغل
  orders.push(['gid://shopify/Order/999', ' #999', ' N', B, 700, ' ' + today + 'T12:00:00+03:00', B, B, B, B, B, '', '', '', '', 'Lip Oil x1', 'shopify_draft_order']);
  const e = env({ msg: true, orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: msgRows, [A2]: webRows }, orders,
    activeAds: { [A1]: ['1300000000111'], [A2]: ['1400000000111'] }, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  assert.deepEqual(Array.from(e.c.msgAccounts_()), [A1], 'Chance 26 من الأول');
  st.getRange(keys.indexOf('be.roas') + 1, 2).setValue(2);
  st.getRange(keys.indexOf('be.min_roas') + 1, 2).setValue(0); // من غير أقل تعادل 4، عشان الأرقام الصغيرة دي
  liveAll(e); liveAll(e);
  e.c.refreshFunnelNow();

  // Meta Campaigns: 💬 مسجات بدل وقّفها، وكارت كل الحسابات من غيره
  const mcTab = e.ss.getSheetByName('Meta Campaigns'), mc = mcTab.getDataRange().getValues();
  const camp = name => mc.findIndex(r => r[4] === name);
  assert.equal(mc[camp('Camp M1')][1], '⚪', 'المؤشر دايرة رمادي للمسجات');
  assert.match(mc[camp('Camp M1')][26], /حساب مسجات/);
  assert.equal(mc[camp('Camp W1')][1], '🟢', 'W1 كسبانة: أخضر');
  assert.ok(mc.some(r => r[0] === 'كل حسابات Meta'), 'كارت كل الحسابات زي ما هو، بالحسابين');
  assert.deepEqual(mc.find(r => r[0] === 'Chance 26').slice(4, 8), ['—', '—', '—', '💬 مسجات'], 'مفيش دوبليكيشن لحساب المسجات');
  const allM = mc.find(r => r[0] === 'كل حسابات Meta'), webAcc = mc.find((r, i) => i > mc.indexOf(allM) && r[0] !== 'Chance 26' && r[0] !== '' && r[4] !== '');
  assert.deepEqual(allM.slice(4, 7), webAcc.slice(4, 7), 'دوبليكيشن كل الحسابات من غير المسجات');

  // Actions و Analysis: مفيش أي حاجة عن الكامبين ولا الحساب
  const acts = e.ss.getSheetByName('Actions').getDataRange().getValues().map(r => r.join(' ')).join('\n');
  assert.ok(!/Camp M1/.test(acts), 'مفيش وقّف الكامبين');
  assert.ok(!/Chance 26/.test(acts), 'مفيش الرؤاس نزل أو الفانل وقع في الحساب');

  // Today: عمود الحساب في البنشمارك عليه 💬 ومن غير ألوان
  const tv = e.ss.getSheetByName('Today').getDataRange().getValues(), head = tv.find(r => r[8] === 'METRIC');
  const col = head.indexOf('💬 Chance 26');
  assert.ok(col > 0, 'عمود الحساب عليه 💬');
  const cpm = tv.findIndex(r => r[8] === 'CPM');
  assert.equal(e.ss.getSheetByName('Today').attr(cpm + 1, col + 1).bg, null, 'من غير أحمر ولا أخضر');

  // Daily Account Funnel: البيزنس كله زي ما هو بالحسابين، وقسم المسجات مكتوب عليه ومن غير ألوان ومن غير أوردرات
  const f = e.ss.getSheetByName('Daily Account Funnel'), fv = f.getDataRange().getValues();
  const biz = fv.findIndex(r => r[0] === 'كل الحسابات (البيزنس كله)');
  assert.ok(biz > 0);
  const inMonth = [...Array(18).keys()].filter(n => d(n).slice(0, 7) === today.slice(0, 7)).length;
  assert.equal(fv[biz + 1][1], 600 * inMonth, 'صرف الشهر في البيزنس كله من الحسابين زي الأول');
  assert.equal(fv[biz + 1][2], inMonth + 1, 'البيزنس كله فيه كل الأوردرات، والدرافت معاهم');
  const sec = fv.findIndex(r => /^Chance 26 .*💬 مسجات بس/.test(String(r[0])));
  assert.ok(sec > biz);
  assert.ok(!(fv[sec + 1][2] > 0), 'مفيش أوردرات (ولا الدرافت) على حساب المسجات');
  const colors = [e.c.funnelColor_(1, 1, true, 0.2), e.c.funnelColor_(1.1, 1, true, 0.2), e.c.funnelColor_(2, 1, true, 0.2)], next = fv.findIndex((r, i) => i > sec && r[0] !== '' && fv[i][1] === '' && i > sec + 1);
  let colored = 0, checked = 0;
  for (let r = sec + 2; r <= (next > 0 ? next : fv.length); r++) for (let c = 3; c <= fv[0].length; c++) { checked++; if (colors.indexOf(f.attr(r, c).bg) >= 0) colored++; }
  assert.ok(checked > 20);
  assert.equal(colored, 0, 'قسم المسجات من غير أخضر ولا أصفر ولا أحمر');
  const web = fv.findIndex(r => /^chance store \. egy3$|^Chance Golden Era$/.test(String(r[0])));
  let webColored = 0;
  for (let r = web + 2; r < web + 25; r++) for (let c = 3; c <= fv[0].length; c++) if (colors.indexOf(f.attr(r, c).bg) >= 0) webColored++;
  assert.ok(webColored > 0, 'حساب الموقع ليه ألوان عادي');

  // Today: حسابات الكونفرجن وتوتالها، وتحتها حساب المسجات بصرفه بس (من غير أوردرات ولا رواز)، وبعدين META TOTAL = صرف الاتنين
  // وأوردرات الكونفرجن. المانيول في صفه لوحده فوق ORGANIC (BIO)
  const row = l => todayRow(e, l).slice(2, 6);
  assert.deepEqual([row('CONVERSIONS TOTAL'), row('MESSAGES'), row('META TOTAL')], [[100, 1, 100, 4], [500, '', '', ''], [600, 1, 600, 0.67]]);
  assert.equal(todayRow(e, 'MESSAGES')[6], '', 'مفيش AOV للمسجات');
  assert.equal(todayRow(e, 'MESSAGES')[1], 'Chance 26 (صرف بس)');
  assert.equal(todayRow(e, 'MANUAL (DRAFT)')[3], 1, 'المانيول في صفه لوحده');
  const labs = e.ss.getSheetByName('Today').getDataRange().getValues().map(r => r[0]);
  assert.equal(labs.indexOf('ORGANIC (BIO)') - labs.indexOf('MANUAL (DRAFT)'), 1, 'المانيول فوق ORGANIC (BIO) على طول');
  assert.equal(todayRow(e, 'GRAND TOTAL')[3], 2);

  // صرفه لسه في Closing
  const closing = closingRow(e.ss.getSheetByName('Closing'), dayLabel(e.c, today));
  assert.equal(closing['TOTAL SPEND'], 600);

  // - = مفيش حساب مسجات
  st.getRange(keys.indexOf('accounts.messages_only') + 1, 2).setValue('-');
  e.c.resetCaches_();
  assert.equal(e.c.msgAccounts_().size, 0);
});

test('Today: 6 كروت مشاكل فوق (C2:F4، 2 في الصف): عدد المشاكل من تاب Actions لكل نوع بالأحمر الباهت، والفاضي رمادي، و Scaling بالأخضر، والكارت لينك لقسمه في Actions', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20', v3: 300 });
  const flow = (id, n, adId) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + d(n) + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const rows = [], orders = [];
  for (let n = 1; n <= 17; n++) {
    rows.push(ad(n, 'C1', '1200000000111', 100)); orders.push(flow(n, n, '1200000000111')); // كسبانة: رؤاس 4
    rows.push(ad(n, 'C4', '1200000000411', 200)); // بتصرف من غير أوردرات: وقّفها
  }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders, activeAds: { [A1]: ['1200000000111', '1200000000411'] },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  fakeShopify(e, [], {});
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('be.roas') + 1, 2).setValue(2);
  st.getRange(keys.indexOf('be.min_roas') + 1, 2).setValue(0); // من غير أقل تعادل 4، عشان الأرقام الصغيرة دي
  // الكروت القديمة (10 رسومات scorecard لحد 1.80) بتتشال مرة واحدة
  const t0 = e.ss.getSheetByName('Today'), oldChart = { getChartId: () => 501 }, otherChart = { getChartId: () => 777 };
  t0.charts = [oldChart, otherChart];
  e.doc.TODAY_PROBLEM_CHARTS = JSON.stringify({ camps: 501 });
  liveAll(e); liveAll(e);
  assert.deepEqual(t0.charts, [otherChart], 'الرسمة القديمة اتشالت، والباقي زي ما هو');
  assert.equal(e.doc.TODAY_PROBLEM_CHARTS, undefined);

  const saved = e.c.todayProblems_();
  assert.ok(saved, 'العدد اتحسب مع تاب Actions');
  const acts = e.ss.getSheetByName('Actions').getDataRange().getValues();
  const at = saved.rows.camps, campRows = [];
  for (let i = at; i < acts.length && !/^الحسابات والـ 3 ساعات/.test(String(acts[i][0])); i++) if (acts[i][4] === false) campRows.push(acts[i]);
  assert.match(String(acts[at - 1][0]), /^الكامبينات والدوبليكيشن   \(\d+ مشكلة/, 'الكارت بيودّي على عنوان قسمه في Actions');
  assert.ok(campRows.length >= 1, 'فيه كامبين توقفها في Actions');
  assert.equal(saved.cards.camps.n, campRows.length, 'كارت الكامبينات = مشاكل الكامبينات والدوبليكيشن اللي في Actions');
  assert.ok(saved.cards.camps.urgent >= 1);
  assert.ok(saved.cards.scale.n >= 1, 'C1 كسبانة: فرصة');
  // 6 كروت: كل كارت خانتين جنب بعض (C:D و E:F)، 2 في الصف، من C2 لـ F4
  const t = e.ss.getSheetByName('Today'), tv = t.getDataRange().getValues();
  const keysOrder = ['stock', 'camps', 'acc', 'funnel', 'cancel', 'scale'];
  const cell = i => [2 + Math.floor(i / 2), 3 + (i % 2) * 2];
  const titles = keysOrder.map((k, i) => String(tv[cell(i)[0] - 1][cell(i)[1] - 1]).split('\n')[0]);
  assert.deepEqual(titles, ['الستوك والمنتجات', 'الكامبينات والدوبليكيشن', 'الحسابات والـ 3 ساعات', 'الفانل والموقع', 'الإلغاء والمحافظات', '🟢 Scaling']);
  const camps = t.attr(2, 5);
  assert.equal(tv[1][4], 'الكامبينات والدوبليكيشن\n' + saved.cards.camps.n + ' مشكلة، منهم ' + saved.cards.camps.urgent + ' عاجل');
  assert.equal(camps.bg, '#fde2e2', 'فيه مشاكل: أحمر باهت');
  // العنوان أكبر من السطر اللي تحته، والكارت كله لينك لقسمه في Actions
  const rt = camps.rich;
  assert.deepEqual(rt.runs.map(x => x.st.FontSize), [14, 11]);
  assert.equal(rt.link, '#gid=' + e.ss.getSheetByName('Actions').getSheetId() + '&range=A' + saved.rows.camps);
  assert.equal(t.attr(4, 5).bg, '#c9ecd2', 'Scaling أخضر');
  const zero = keysOrder.findIndex(k => k !== 'scale' && saved.cards[k].n === 0);
  assert.ok(zero >= 0, 'فيه نوع من غير مشاكل');
  assert.equal(t.attr(cell(zero)[0], cell(zero)[1]).bg, '#f3f4f6', 'مفيش مشاكل: رمادي');
  assert.match(String(tv[cell(zero)[0] - 1][cell(zero)[1] - 1]), /\nمفيش ✅$/);
});

/* تاب Shopify Stock زي اللي الأبليكيشن بيكتبه: [handle, title, price] لكل منتج (منتجات حقيقية من متجر Chance) */
const REAL_CATALOG = [
  ['sheglam-boldline-eyeliner-gel', 'sheglam Boldline Eyeliner Gel', 250],
  ['sheglam-boldline-longwear-multi-function-gel-liner-set', 'Sheglam Boldline Longwear Multi-Function Gel Liner Set', 600],
  ['sheglam-boldline-gel-liner-sharpener', 'SHEGLAM Boldline Gel Liner Sharpener', 120],
  ['2-sheglam-boldline-eyeliner-gel-free-sheglam-boldline-gel-liner-sharpener', '2 sheglam Boldline Eyeliner Gel + free Sheglam Boldline Gel Liner Sharpener', 450],
  ['2-sheglam-marshmallow-puff-lip-blur-pen-1-boldline-eyeliner-gel-bundle', '2 Sheglam Marshmallow Puff Lip Blur Pen + 1 Boldline Eyeliner Gel bundle', 700],
  ['sheglam-pore-no-more-primer', 'SHEGLAM Pore No More Primer', 380],
  ['elizavecca-witch-piggy-hell-pore-control-hyaluronic-acid-97-50ml', 'Elizavecca Witch Piggy Hell Pore Control Hyaluronic Acid 97% 50Ml', 300],
  ['sheglam-camera-on-smooth', 'SHEGLAM Camera On Smooth And Blur Primer', 400],
  ['sheglam-snatch-n-glow-stick', 'SHEGLAM Snatch n Glow Stick', 330],
  ['bundle-m3-full-eye-look', 'نظرة ساحرة', 900],
  ['bundle-daily-look', 'باندل لوك يومي جاهز | 6 قطع', 1200]
];
function withCatalog(e) {
  const sh = e.ss.insertSheet('Shopify Stock');
  sh.getRange(1, 1, 1, 7).setValues([['Variant ID', 'Handle', 'Product', 'Stock', 'Read', 'Price', 'Variant']]);
  sh.getRange(2, 1, REAL_CATALOG.length, 7).setValues(REAL_CATALOG.map((x, i) => ['gid://shopify/ProductVariant/' + (i + 1), x[0], x[1], 10, '1', x[2], 'Default Title']));
  e.c.resetCaches_();
}

test('اسم الكامبين: المنتج من أسامي منتجات المتجر، والمسجات والأويرنس من الكلمة، والكتالوج مالوش دعوة', () => {
  const e = env();
  e.c.setupAll();
  withCatalog(e);
  const t = n => { const x = e.c.campaignTarget_(n); return x.kind === 'PRODUCT' ? x.title : x.kind === 'MANY' ? 'MANY' : x.kind; };
  assert.equal(t('Sheglam Boldline Eyeliner Gel | ABO | 19-11'), 'sheglam Boldline Eyeliner Gel', 'الاسم كله في الكامبين، والباندلز اللي فيها نفس الاسم مش هي');
  assert.equal(t('Sheglam Pore no More | ABO | 19 -11'), 'SHEGLAM Pore No More Primer', 'جزء من اسم المنتج (من غير Primer)');
  assert.equal(t('2 sheglam Boldline Eyeliner Gel + free Sheglam Boldline Gel Liner Sharpener | CBO'), '2 sheglam Boldline Eyeliner Gel + free Sheglam Boldline Gel Liner Sharpener',
    'الباندل نفسه: الاسم الأطول اللي فيه الباقي');
  assert.equal(t('نظرة ساحرة | ABO'), 'نظرة ساحرة', 'اسم عربي');
  assert.equal(t('Sheglam Boldline | ABO'), 'MANY', 'كذا منتج ومفيش واحد أساسي: مايتحكمش');
  assert.equal(t('Lip Oil | Messages | 20-11'), 'MSG');
  assert.equal(t('MSG - Sheglam Boldline Eyeliner Gel'), 'MSG', 'المسجات قبل المنتج');
  assert.equal(t('Sheglam Pore no More | msgs'), 'MSG');
  assert.equal(t('كامبين مسجات | Blush'), 'MSG');
  assert.equal(t('Brand Awareness | Nov'), 'AWARE');
  assert.equal(t('Catalog | All Product | Black Friday'), '', 'الكتالوج بقواعده');
  assert.equal(t('Message Bottle Gift | ABO'), 'MSG', 'كلمة Message لوحدها = مسجات');
  assert.equal(t('Sale 19-11 | ABO'), '', 'مفيش منتج');
  // الشهور اللي فاتت: اسم الكامبين بيقرر بس لو مفيش أي دليل تاني (عشان الإعلان مايفضلش مش معروف)
  e.c.addCatalogProducts_([e.c.campaignTarget_('Sheglam Pore no More | ABO')]); // الشيت بيضيفه لـ Products قبل ما يقرر
  assert.deepEqual([e.c.decideProduct_([], 'Sheglam Pore no More | ABO', '', '', '', false).source, e.c.decideProduct_([], 'Sheglam Pore no More | ABO', '', '', '', false).product],
    ['NAME', 'SHEGLAM Pore No More Primer']);
  assert.deepEqual([e.c.decideProduct_([], 'Sheglam Pore no More | ABO', '', '', '', true).source, e.c.decideProduct_([], 'Sheglam Pore no More | ABO', '', '', '', true).product],
    ['NAME', 'SHEGLAM Pore No More Primer']);
});

test('ربط الكامبينات من الاسم: الشهر ده بس، والمنتج بيتضاف لـ Products، والمسجات والأويرنس، واللينك لو قال حاجة تانية ⚠️', () => {
  const probe = env(), today = probe.c.todayKey_();
  const ad = (adId, camp, spend) => Object.assign(adRow(today, adId, spend), { campaign_id: 'C' + adId, campaign_name: camp, adset_id: 'S' + adId, ad_name: 'Ad ' + adId });
  const e = env({ ads: { [A1]: [ad('501', 'Sheglam Boldline Eyeliner Gel | ABO | 19-11', 300), ad('502', 'Sheglam Pore no More | ABO | 19 -11', 200),
    ad('503', 'Lip Oil | Messages', 150), ad('504', 'Awareness | Brand', 100), ad('505', 'SHEGLAM Pore No More Primer | CBO', 120), ad('506', 'Sheglam Boldline | ABO', 90)] },
    creatives: { 505: 'https://chance-cosmetics.com/products/sheglam-boldline-eyeliner-gel' } });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  withCatalog(e);
  e.c.liveTick();
  e.c.liveTick();
  const am = e.ss.getSheetByName('Ad Map').getDataRange().getValues(), H = am[0], row = id => am.find(r => String(r[0]) === id);
  const col = h => H.indexOf(h), got = id => [row(id)[col('Final product')], row(id)[col('Source')], row(id)[col('Status')]];
  assert.deepEqual(got('501'), ['sheglam Boldline Eyeliner Gel', 'NAME', '✅']);
  assert.deepEqual(got('502'), ['SHEGLAM Pore No More Primer', 'NAME', '✅']);
  assert.deepEqual(got('503'), ['مسجات', 'NAME', '✅']);
  assert.deepEqual(got('504'), ['Awareness', 'NAME', '✅']);
  assert.deepEqual(got('505'), ['sheglam Boldline Eyeliner Gel', 'CONFLICT', '⚠️'], 'اللينك بيكسب، بس ⚠️');
  assert.match(row('505')[col('Note')], /اسم الكامبين بيقول SHEGLAM Pore No More Primer/);
  assert.deepEqual(got('506'), ['sheglam Boldline Eyeliner Gel', 'GUESS', '⚠️'], 'كذا منتج: اللي عليه إعلانات كاقتراح، ومحتاجة منك');
  assert.match(row('506')[col('Note')], /ممكن يكون/);
  // المنتجين اتضافوا لتاب Products بصفحتهم وسعرهم
  const prods = e.ss.getSheetByName('Products').getDataRange().getValues();
  const p = n => prods.find(r => r[0] === n);
  assert.deepEqual([p('sheglam Boldline Eyeliner Gel')[2], p('sheglam Boldline Eyeliner Gel')[5]], ['sheglam-boldline-eyeliner-gel', 250]);
  assert.ok(p('SHEGLAM Pore No More Primer'));
  assert.ok(!p('SHEGLAM Snatch n Glow Stick'), 'المنتجات اللي مالهاش كامبين مابتتضافش');
  // Campaign Map
  const cm = e.ss.getSheetByName('Campaign Map').getDataRange().getValues(), c = n => cm.find(r => r[1] === n);
  assert.equal(c('Sheglam Boldline Eyeliner Gel | ABO | 19-11')[0], '✅');
  assert.equal(c('Sheglam Pore no More | ABO | 19 -11')[7], 'SHEGLAM Pore No More Primer');
  assert.equal(c('Lip Oil | Messages')[7], 'مسجات');
  assert.equal(c('SHEGLAM Pore No More Primer | CBO')[0], '⚠️');
  assert.match(c('SHEGLAM Pore No More Primer | CBO')[7], /⚠️ اللينك رايح لـ sheglam Boldline Eyeliner Gel/);
  assert.equal(c('Sheglam Boldline | ABO')[0], '⚠️');
  // الاختيارات: كل منتجات المتجر من تاب مخفي
  const list = e.ss.getSheetByName('Campaign Choices');
  assert.ok(list && list.hidden);
  assert.ok(list.getDataRange().getValues().map(r => r[0]).indexOf('SHEGLAM Snatch n Glow Stick') >= 0);
  // اختيار منتج من المتجر مش في Products: بيتضاف ويتطبق
  const r = cm.findIndex(x => x[1] === 'Sheglam Boldline | ABO') + 1;
  e.ss.getSheetByName('Campaign Map').getRange(r, 9).setValue('SHEGLAM Boldline Gel Liner Sharpener');
  e.c.resetCaches_();
  e.c.liveTick();
  assert.ok(e.ss.getSheetByName('Products').getDataRange().getValues().some(x => x[0] === 'SHEGLAM Boldline Gel Liner Sharpener'));
  const am2 = e.ss.getSheetByName('Ad Map').getDataRange().getValues();
  assert.equal(am2.find(x => String(x[0]) === '506')[col('Final product')], 'SHEGLAM Boldline Gel Liner Sharpener');
});

test('اسم الكامبين: كامبينات Meta الحقيقية بتاعت نوفمبر قدام منتجات المتجر الحقيقية', () => {
  const titles = ['SHEGLAM Camera On Smooth And Blur Primer|sheglam-camera-on-smooth', 'SHEGLAM Camera On Blurring Waterproof Setting Spray 60ml|sheglam-camera-on-blurring-waterproof-setting-spray-60ml',
    'SHEGLAM Camera On Blurring Setting Powder Balm|sheglam-camera-on-blurring-setting-powder-balm', 'Sheglam Camera On Primer & Setting Spray|sheglam-camera-on-primer-setting-spray',
    'Sheglam Camera On Primer & Setting Spray & Powder|sheglam-camera-on-primer-setting-spray-powder', 'باندل لوك يومي جاهز | 6 قطع|bundle-daily-look',
    'SHEGLAM Insta-Party Glitter Liner|sheglam-insta-party-glitter-liner', 'SHEGLAM Insta-Ready Face Powder DUO|sheglam-insta-ready-face-powder-duo',
    'Insta Ready Powder Puff 3 Pieces|insta-ready-powder-puff-3-pieces', 'SHEGLAM Insta-Ready Ultra Setting powder|sheglam-insta-ready-ultra',
    'SHEGLAM Insta-Ready Sunset Blur Setting Powder|sheglam-insta-ready-sunset-blur-setting-powder', 'SHEGLAM All-In-One 24k Multi-Effect Mascara|sheglam-all-in-one-24k-multi-effect-mascara-1',
    'SHEGLAM All-In-One Volume and Length Mascara-Washable Black 2 In 1|sheglam-all-in-one-volume-length-mascara-2', 'Bio Balance Gold and Peptide 24k Super Serum 30ml|bio-balance-gold-and-peptide-24k-super-serum-30ml',
    'SHEGLAM True Stain Liquid Lip Liner|sheglam-true-stain-liquid-lip-liner', 'SHEGLAM Glass Lock Air Gloss|sheglam-glass-lock-air-gloss',
    'Sheglam Glazed Truffle Please 8-Pan Palette|sheglam-glazed-truffle-please-8-pan-palette', 'Sheglam Glazed & Locked Glossy Lip Tint|sheglam-glazed-locked-glossy-lip-tint',
    'Dr.Melaxin Peel Shot Exfoliant Black Rice Ampoule - 80ml|dr-melaxin-peel-shot-exfoliant-black-rice-ampoule-80ml',
    'Dr. Melaxin Peel Shot Exfoliating White Rice Ampoule 80ml|dr-melaxin-peel-shot-exfoliating-white-rice-ampoule-80ml',
    'Shein Muge Leen Thanks For The Love Lip Set 12 Pcs|shein-muge-leen-thanks-for-the-love-lip-set-12-pcs', 'Sheglam Air Plush Lip and Cheek Cream|sheglam-air-plush-lip-and-cheek-cream-1',
    'Sheglam Marshmallow Puff Lip Blur Pen|sheglam-marshmallow-puff-lip-blur-pen-1', 'Sheglam Marshmallow Puff Lip Blur Pen bundle|sheglam-marshmallow-puff-lip-blur-pen-bundle',
    'EVA RECIPE SHOWER CREAM MARSHMALLOW 370ML|eva-recipe-shower-cream-marshmallow-370ml', 'ItS SKIN Secret Solution Wedding Dress Pure Cream 100ml|it-s-skin-secret-solution-wedding-dress-pure-cream-100ml',
    'Tola Hair Oil Replacement 150ml (Offer 1+1)|tola-hair-oil-replacement-150ml-offer-1-1', 'KIKO MILANO Lumiverse infinite retouches flashes mascara|kiko-milano-lumiverse-infinite-retouches-flashes-mascara',
    'Sheglam Cutie Paw Blush Stamp|sheglam-cutie-paw-blush-stamp', 'SHEGLAM Buttery Bliss Blush Stick|sheglam-buttery-bliss-blush-stick',
    'Sheglam Buttery Bliss Blush Stick Set|sheglam-buttery-bliss-blush-stick-set', 'SHEGLAM Pore No More Primer|sheglam-pore-no-more-primer',
    'Sheglam Boldline Longwear Multi-Function Gel Liner Set|sheglam-boldline-longwear-multi-function-gel-liner-set', 'sheglam Boldline Eyeliner Gel|sheglam-boldline-eyeliner-gel',
    'SHEGLAM Boldline Gel Liner Sharpener|sheglam-boldline-gel-liner-sharpener'];
  const e = env();
  e.c.setupAll();
  const sh = e.ss.insertSheet('Shopify Stock');
  sh.getRange(1, 1, 1, 7).setValues([['Variant ID', 'Handle', 'Product', 'Stock', 'Read', 'Price', 'Variant']]);
  sh.getRange(2, 1, titles.length, 7).setValues(titles.map((x, i) => ['v' + i, x.split('|').pop(), x.split('|').slice(0, -1).join('|'), 5, '1', 100, 'Default Title']));
  e.c.resetCaches_();
  const t = n => { const x = e.c.campaignTarget_(n); return x.kind === 'PRODUCT' ? x.title : x.kind === 'MANY' ? 'MANY: ' + x.many.join(' / ') : x.kind; };
  const cases = [
    ['LAB v3 | Marshmallow | MB proven videos | Broad | Purchase', ''],
    ['Catalog | All Product | Black Friday', ''],
    ['Scaling | Catalog | Sheglam page | CBO | 10/9', ''],
    ['Scailing | Black F Wedding Offers | CBO | 10/10', ''],
    ['Camera on powder | Catalog | CBO | 30\\9', ''],
    ['Scaling | Sheglam Air Plush Lip and Cheek Cream | CBO | 2/6', 'Sheglam Air Plush Lip and Cheek Cream'],
    ['Insta-Ready Sunset Blur Setting Powder | Testing | ABO | 4-11-2026', 'SHEGLAM Insta-Ready Sunset Blur Setting Powder'],
    ['Sheglam Camera On Blurring Setting Powder Balm | ABO | 30/10', 'SHEGLAM Camera On Blurring Setting Powder Balm'],
    ['Flash Sale | Testing | ABO | 9-11', ''],
    ['LAB PB | Camera On Powder Balm | AR | Arab creators | Broad | Purchase', 'SHEGLAM Camera On Blurring Setting Powder Balm'],
    ['All-In-One 24k Multi-Effect Mascara | Testing | ABO | 4-11-2026', 'SHEGLAM All-In-One 24k Multi-Effect Mascara'],
    ['Sheglam True Stain Liquid Lip Liner | Testing | CBO | 4-11-2026', 'SHEGLAM True Stain Liquid Lip Liner'],
    ['Boldline Longwear Gel Liner Set  | ABO  | 30-10', 'Sheglam Boldline Longwear Multi-Function Gel Liner Set'], // كلمات الاسم كلها في المنتج
    ['Scaling | SHEGLAM Glass Lock Air Gloss | Scaling  | ABO | 30-10', 'SHEGLAM Glass Lock Air Gloss'],
    ['Dr. Melaxin Peel Shot Exfoliating White Rice Ampoule 80ml | Testing | Sales | ABO | 20/10/2026', 'Dr. Melaxin Peel Shot Exfoliating White Rice Ampoule 80ml'],
    ['Life Time - 30 Nov | Catalog | Sheglam page | CBO | 15/11', ''],
    ['Bundles Offer | Sales | ABO | 17-11', ''],
    ['Korean Product | Testing | Catalog | ABO | 15-11', ''],
    ['Clothes | Catalog | ABO | 15-11', ''],
    ['Home Wear | Testing | CBO | 11-11', ''],
    ['Sheglam Cutie Paw Blush Stamp | Testing | Messages | ABO | 20/10/2026', 'MSG'],
    ['Shein Muge Leen Thanks For The Love Lip Set 12 Pcs | Testing | Sales | ABO | 18/10/2026 - Copy', 'Shein Muge Leen Thanks For The Love Lip Set 12 Pcs'],
    ['Home Wear |Testing  ABO | 20/10/2026', ''],
    ['Flash Sale | Live Time | End 15 Nov', ''],
    ['Sheglam Glazed &amp; Locked Glossy Lip Tint | Testing | ABO | 8-11', 'Sheglam Glazed & Locked Glossy Lip Tint'],
    ['Bundles Offer | Sales | ABO | 20-11', ''],
    ['lingerie | Testing | ABO | 15-11', ''],
    ['Moisturizing Bundle  | Messages | ABO | 17-11', 'MSG'],
    ['Eye Bundle | Messages | ABO | 16-11', 'MSG'],
    ['SHEGLAM Pore No More Primer | Testing | Messages | ABO | 19/11/2026', 'MSG'],
    ['Sheglam Buttery Bliss Blush Stick Set | Testing |Messages | ABO | 19/11/2026', 'MSG'],
    ['Flash Sale | Retargeting | ABO | 9-11', ''],
    ['Instagram | Profile Vidits', 'AWARE'], // زيارات البروفايل مش للموقع
    ['Routine Bundle | Messages | ABO |17-11', 'MSG'],
    ['lingerie | Testing | ABO | 15-11 - Copy', ''],
    ['Bundle Offer  | Messages | ABO |17-11 - Copy', 'MSG']];
  const wrong = cases.filter(c => t(c[0]) !== c[1]).map(c => c[0] + ' → ' + t(c[0]) + ' (المفروض ' + (c[1] || 'ولا حاجة') + ')');
  assert.deepEqual(wrong, []);
  // اللينك: صفحة منتج هي اللي بتكسب، وصفحة تانية في المتجر هي الصفحة مهما الاسم قال
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chancestoreegy.com');
  e.c.resetCaches_();
  e.c.addCatalogProducts_(['Scaling | Sheglam Air Plush Lip and Cheek Cream | CBO | 2/6', 'Insta-Ready Sunset Blur Setting Powder | Testing'].map(n => e.c.campaignTarget_(n)));
  const d = (links, name) => { const x = e.c.decideProduct_(links, name, '', '', '', true); return [x.source, x.product]; };
  assert.deepEqual(d(['https://chancestoreegy.com/products/sheglam-air-plush-lip-and-cheek-cream-1'], 'Scaling | Sheglam Air Plush Lip and Cheek Cream | CBO | 2/6'),
    ['LINK', 'Sheglam Air Plush Lip and Cheek Cream']);
  assert.deepEqual(d(['https://chancestoreegy.com/products/sheglam-air-plush-lip-and-cheek-cream-1'], 'Insta-Ready Sunset Blur Setting Powder | Testing'),
    ['CONFLICT', 'Sheglam Air Plush Lip and Cheek Cream']);
  assert.notEqual(d(['https://chancestoreegy.com/ar/pages/flash-sale'], 'Insta-Ready Sunset Blur Setting Powder | Testing')[0], 'NAME', 'صفحة الفلاش سيل مش المنتج');
  assert.deepEqual(d([], 'Insta-Ready Sunset Blur Setting Powder | Testing'), ['NAME', 'SHEGLAM Insta-Ready Sunset Blur Setting Powder'], 'من غير لينك: الاسم');
  assert.deepEqual(d(['https://fb.com/messenger_doc/'], 'Eye Bundle | Messages | ABO | 16-11'), ['NAME', 'مسجات']);
});

test('PRODUCT PERFORMANCE: بيتطلب مع إيه أكتر، ولو في باندل شوبيفاي لينك الباندل', () => {
  const probe = env(), today = probe.c.todayKey_();
  const B1 = { title: 'Lip liner and gloss compo', productId: 'gid://shopify/Product/777' };
  const line = (title, v, group) => ({ title, quantity: 1, currentQuantity: 1, variant: { id: 'gid://shopify/ProductVariant/' + v }, lineItemGroup: group || null });
  const order = (id, lines) => ({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T08:00:00Z', sourceName: 'web',
    originalTotalPriceSet: { shopMoney: { amount: '500.0' } }, customAttributes: [], lineItems: { nodes: lines }, customerJourneySummary: { lastVisit: null } });
  const created = [order(1, [line('True Stain Liner', 1, B1), line('Glass Gloss', 2, B1), line('Blush', 3)]),
    order(2, [line('True Stain Liner', 1, B1), line('Glass Gloss', 2, B1)]), order(3, [line('True Stain Liner', 1)]), order(4, [line('Glass Gloss', 2), line('Blush', 3)])];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [] });
  fakeShopify(e, [], { created, productUrls: { 'gid://shopify/Product/777': { id: 'gid://shopify/Product/777', handle: 'lip-compo', onlineStoreUrl: null } } });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  e.c.liveTick(); e.c.liveTick(); e.c.liveTick();
  const tab = e.ss.getSheetByName('Shopify Orders').getDataRange().getValues(), BU = tab[0].indexOf('Bundles');
  assert.equal(tab.find(r => r[0] === 'gid://shopify/Order/1')[BU], '777~Lip liner and gloss compo~True Stain Liner~Glass Gloss');
  assert.equal(tab.find(r => r[0] === 'gid://shopify/Order/3')[BU], '-');
  const rg = e.ss.getSheetByName('Today').getDataRange(), v = rg.getValues(), f = rg.getFormulas();
  const i = v.findIndex(r => /^PRODUCT PERFORMANCE — TODAY/.test(String(r[8])));
  // لينك الباندل معادلة HYPERLINK (اسم الباندل ولينكه)، من غير لينك لو الصفحة مش معروفة
  // سطور BOUGHT WITH كل واحد في صف لوحده تحت المنتج
  const row = n => { const k = v.findIndex((r, j) => j > i && r[8] === n), lines = [v[k][15]];
    for (let j = k + 1; v[j][8] === '' && v[j][15] !== ''; j++) lines.push(v[j][15]);
    return [lines.join('\n'), f[k][16] || v[k][16]]; };
  assert.deepEqual(row('True Stain Liner'), ['• Glass Gloss: 2 (منهم 2 باندل)\n• Blush: 1\nلوحده في 1 من 3 أوردر',
    '=HYPERLINK("https://chance-cosmetics.com/products/lip-compo","Lip liner and gloss compo (2 أوردر)")']);
  assert.deepEqual(row('Glass Gloss'), ['• Blush: 2\n• True Stain Liner: 2 (منهم 2 باندل)\nلوحده في 0 من 3 أوردر',
    '=HYPERLINK("https://chance-cosmetics.com/products/lip-compo","Lip liner and gloss compo (2 أوردر)")']);
  assert.deepEqual(row('Blush'), ['• Glass Gloss: 2\n• True Stain Liner: 1\nلوحده في 0 من 2 أوردر', ''], 'Blush مش في الباندل');
});

test('Today: Chance 26 (حساب المسجات) لوحده تحت CONVERSIONS TOTAL، وتحت الحسابات جدول العروض و NEW TESTING بأرقام الشهر ده بس (مش طول عمر الكامبين)، وكل كامبين لينك لصفها في Meta Campaigns', () => {
  const probe = env(), today = probe.c.todayKey_(), old = probe.c.shiftKey_(today, -5), B = '(blank)';
  // الشهر ده بس: اللي قبل أول الشهر مش داخل (و old ممكن يبقى في الشهر اللي فات لو النهارده أول 5 أيام في الشهر)
  const first = today.slice(0, 8) + '01', prev = probe.c.shiftKey_(first, -2), k = old >= first ? 1 : 0;
  const ad = (acc, camp, name, adId, spend, day) => Object.assign(adRow(day || today, adId, spend), { campaign_id: camp, campaign_name: name, adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, adId, total, day) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + (day || today) + 'T10:00:00+03:00', B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const e = env({ msg: true, orderHead: FLOW_HEAD.slice(0, 17),
    ads: { [A1]: [ad(A1, 'M1', 'Messages | Flash Sale', '1200000000101', 100)],
      [A2]: [ad(A2, 'F1', 'Flash Sale | 25-11', '1200000000511', 300), ad(A2, 'F1', 'Flash Sale | 25-11', '1200000000511', 100, old),
        ad(A2, 'F1', 'Flash Sale | 25-11', '1200000000511', 1000, prev), ad(A2, 'F2', 'FLASH-SALE Blush', '1200000000512', 100),
        ad(A2, 'B1', 'Bundle Offer | ABO', '1200000000521', 200), ad(A2, 'B2', 'Old Bundle', '1200000000522', 70, old),
        ad(A2, 'B3', 'Bundle Running', '1200000000523', 50, old), ad(A2, 'T1', 'Lip Oil | New Testing', '1200000000531', 150),
        ad(A2, 'T2', 'Lip Oil | new test 2', '1200000000532', 50), ad(A2, 'T3', 'Blush | New Product', '1200000000541', 80), ad(A2, 'X1', 'Lip Oil | ABO', '1200000000551', 500)] },
    activeAds: { [A2]: ['1200000000511', '1200000000512', '1200000000521', '1200000000523', '1200000000531', '1200000000532', '1200000000541', '1200000000551'] },
    orders: [flow(1, '1200000000511', 400), flow(2, '1200000000512', 600), flow(3, '1200000000531', 500), flow(4, '1200000000511', 300, old),
      flow(5, '1200000000511', 900, prev)] });
  e.c.setupAll(); liveAll(e); liveAll(e);
  // Chance 26 (حساب المسجات) لوحده تحت CONVERSIONS TOTAL: صرفه بس، و META TOTAL صرف الاتنين
  const tv = e.ss.getSheetByName('Today').getDataRange().getValues(), lab = tv.map(r => r[0]);
  const conv = lab.indexOf('CONVERSIONS TOTAL'), msgAt = lab.indexOf('MESSAGES'), metaAt = lab.indexOf('META TOTAL');
  assert.deepEqual([msgAt - conv, metaAt - msgAt], [1, 1], 'CONVERSIONS TOTAL وتحته MESSAGES وتحته META TOTAL');
  assert.deepEqual(tv[msgAt].slice(1, 7), ['Chance 26 (صرف بس)', 100, '', '', '', '']);
  assert.ok(!tv.slice(0, conv).some(r => r[1] === 'Chance 26'), 'مش مع حسابات الكونفرجن');
  assert.equal(tv[conv][2] + 100, tv[metaAt][2], 'META TOTAL = الكونفرجن + المسجات');
  const read = () => { const rg = e.ss.getSheetByName('Today').getDataRange(), v = rg.getValues(), f = rg.getFormulas();
    return { v, f, at: v.findIndex(r => /^OFFERS & NEW TESTING — [A-Z]{3}-\d{4} \(من أول الشهر لحد /.test(String(r[0]))) }; };
  const { v, f, at } = read();
  assert.ok(at > v.findIndex(r => r[0] === 'GRAND TOTAL'), 'تحت جدول الحسابات');
  assert.deepEqual(v[at + 1].slice(0, 7), ['شيل ✓', 'CAMPAIGN / AD SET', 'AMOUNT SPENT (THIS MONTH)', 'ORDERS (SHOPIFY UTM)', 'CPP', 'SHOPIFY ROAS', 'AOV']);
  assert.ok(String(v[at][0]).indexOf(e.c.todayKey_().slice(0, 4)) > 0, 'الشهر في العنوان');
  // أول مرة بس: الكامبينات اللي الأسامي كانت بتجيبها (الشغالة أو اللي صرفت النهارده)، وحساب المسجات مش داخل. B2 واقفة وماصرفتش النهارده
  assert.equal(v[at + 2][0], 'OFFERS (4 CAMPAIGNS)');
  // كل كامبين صف لوحده بالأكتر صرفًا، وخانة ✓ تشيلها، واسمها لينك لصفها في Meta Campaigns. الصرف والأوردرات من أول الشهر بس
  // (F1: 300 النهارده + 100 من 5 أيام لو في الشهر ده؛ الـ 1000 والأوردر بـ 900 بتوع الشهر اللي فات مش داخلين)
  const mc = e.ss.getSheetByName('Meta Campaigns'), mv = mc.getDataRange().getValues(), gid = mc.getSheetId();
  const rowOf = id => mv.findIndex(r => String(r[29]) === id) + 1;
  assert.ok(rowOf('F1') > 0 && rowOf('F2') > 0, 'الكامبينات في Meta Campaigns');
  assert.equal(f[at + 3][1], '=HYPERLINK("#gid=' + gid + '&range=E' + rowOf('F1') + '","Flash Sale | 25-11")');
  assert.deepEqual(v[at + 3].slice(0, 7), k ? [false, v[at + 3][1], 400, 2, 200, 1.75, 350] : [false, v[at + 3][1], 300, 1, 300, 1.33, 400]);
  assert.deepEqual(v[at + 4].slice(2, 4), [200, 0], 'Bundle Offer | ABO');
  assert.deepEqual(v[at + 5].slice(2, 7), [100, 1, 100, 6, 600], 'FLASH-SALE Blush');
  assert.match(f[at + 6][1], /"Bundle Running"\)$/);
  assert.equal(v[at + 6][2], 50 * k, 'صرفها كله من 5 أيام');
  // التوتال: مجموع الكامبينات (750 صرف، 3 أوردرات بـ 1300)
  assert.deepEqual(v[at + 7].slice(1, 7), k ? ['TOTAL OFFERS', 750, 3, 250, 1.73, 433.33] : ['TOTAL OFFERS', 600, 2, 300, 1.67, 500]);
  // الخانة الصفرا: ليستة الكامبينات الشغالة اللي مش مختارة (حساب المسجات كمان)
  assert.equal(v[at + 8][0], '➕');
  const cells = () => JSON.parse(e.c.propGetBig_('TODAY_PICK_CELLS'));
  assert.deepEqual(Object.keys(cells().labels).sort(), ['Lip Oil | ABO', 'Messages | Flash Sale']);
  assert.equal(cells().add[at + 9], 'offers');
  assert.ok(JSON.parse(e.doc.GV_Today).some(x => x[0] === at + 9 && x[1] === 2), 'الليستة على الخانة الصفرا');
  assert.ok(JSON.parse(e.doc.GV_Today).some(x => x[0] === at + 4 && x[1] === 1), 'وخانة ✓ جنب كل كامبين');
  // NEW TESTING: كل كامبين لوحدها، والتوتال
  assert.equal(v[at + 9][0], 'NEW TESTING (3 CAMPAIGNS)');
  assert.equal(f[at + 10][1], '=HYPERLINK("#gid=' + gid + '&range=E' + rowOf('T1') + '","Lip Oil | New Testing")');
  assert.deepEqual(v[at + 10].slice(2, 4), [150, 1]);
  const blush = at + 11;
  assert.equal(f[blush][1], '=HYPERLINK("#gid=' + gid + '&range=E' + rowOf('T3') + '","Blush | New Product")');
  assert.deepEqual(v[at + 13].slice(1, 4), ['TOTAL NEW TESTING', 280, 1]);
  // صفوف Meta Campaigns بتتغير (الفترة في B2): اللينك بيتظبط على طول من غير ما Today يترسم
  const T3 = rowOf('T3');
  mc.getRange('B2').setValue('آخر 7 أيام');
  e.c.resetCaches_(); e.c.withLock_(() => e.c.writeMetaCamps_());
  const T3now = mc.getDataRange().getValues().findIndex(r => String(r[29]) === 'T3') + 1;
  assert.ok(T3now > 0);
  assert.equal(e.ss.getSheetByName('Today').getRange(blush + 1, 2).getFormula(), '=HYPERLINK("#gid=' + gid + '&range=E' + T3now + '","Blush | New Product")', 'T3 كان في صف ' + T3);
  e.c.propSetBig_('MCAMP_LINKS', JSON.stringify({ gid: gid, rows: { 'META|T3': 99 } }));
  e.c.todayOfferRelink_();
  const tf = e.ss.getSheetByName('Today').getRange(1, 1, blush + 1, 2).getFormulas();
  assert.equal(tf[blush][1], '=HYPERLINK("#gid=' + gid + '&range=E99","Blush | New Product")');
  assert.equal(tf[at + 3][1], '=HYPERLINK("#gid=' + gid + '","Flash Sale | 25-11")');

  // اختيار من الليستة: الكامبين بتتضاف للجزء ده وToday بيترسم على طول (تريجر التعديل)
  const td = e.ss.getSheetByName('Today'), edit = (r, c, val) => { td.getRange(r, c).setValue(val); e.c.todayPickEdit({ range: td.getRange(r, c) }); };
  e.c.propSetBig_('MCAMP_LINKS', '');
  edit(at + 9, 2, 'Lip Oil | ABO');
  let x = read();
  assert.equal(x.v[x.at + 2][0], 'OFFERS (5 CAMPAIGNS)');
  assert.equal(x.v[x.at + 3][1], 'Lip Oil | ABO', 'الأكتر صرفًا الأول (500)');
  assert.deepEqual(Object.keys(cells().labels), ['Messages | Flash Sale'], 'اتشالت من الليستة');
  // الكامبين في جزء واحد بس: لو اتختارت في التاني بتتنقل
  const addTests = Number(Object.keys(cells().add).find(r => cells().add[r] === 'tests'));
  edit(addTests, 2, 'Messages | Flash Sale');
  x = read();
  assert.equal(x.v[x.at + 2][0], 'OFFERS (5 CAMPAIGNS)');
  assert.ok(x.v.some(r => r[1] === 'Messages | Flash Sale'), 'حساب المسجات ينفع يتختار');
  // ✓ جنب كامبين: بتتشال
  const f2 = x.v.findIndex(r => r[1] === 'FLASH-SALE Blush') + 1;
  edit(f2, 1, true);
  x = read();
  assert.equal(x.v[x.at + 2][0], 'OFFERS (4 CAMPAIGNS)');
  assert.ok(!x.v.some(r => r[1] === 'FLASH-SALE Blush'));
  assert.ok(Object.keys(cells().labels).includes('FLASH-SALE Blush'), 'ورجعت الليستة');
  // واقفة 24 ساعة كاملة (مفيش إعلان شغال من ساعتها): بتتشال لوحدها. أقل من كده بتفضل
  const picks = JSON.parse(e.doc.TODAY_PICKS), H = 3600000;
  picks.offers.push({ key: 'META|B2', name: 'Old Bundle', acc: A2, at: '', on: Date.now() - 25 * H });
  picks.tests.push({ key: 'META|B9', name: 'Stopped Today', acc: A2, at: '', on: Date.now() - 23 * H });
  e.doc.TODAY_PICKS = JSON.stringify(picks);
  e.c.resetCaches_(); e.c.withLock_(() => e.c.writeToday_());
  x = read();
  assert.ok(!x.v.some(r => r[1] === 'Old Bundle'), 'واقفة 25 ساعة: اتشالت');
  assert.ok(x.v.some(r => r[1] === 'Stopped Today'), 'واقفة 23 ساعة: لسه');
  assert.match(e.doc.STATUS_TODAY_PICKS, /اتشالت لوحدها \(واقفة 24 ساعة\): Old Bundle$/);
  // الشغالة مابتتشالش مهما كان وقت اختيارها
  assert.ok(x.v.some(r => r[1] === 'Bundle Running'));
});

test('Today OFFERS & NEW TESTING: الأد سيت تتختار من نفس الليستة (تيست جوه كامبين قديمة)، تحت الكامبين بتاعتها، وأرقامها لوحدها', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)';
  const ad = (camp, name, set, setName, adId, spend) => Object.assign(adRow(today, adId, spend), { campaign_id: camp, campaign_name: name, adset_id: set, adset_name: setName, ad_name: 'Ad ' + adId });
  const flow = (id, adId, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + today + 'T10:00:00+03:00', B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17),
    ads: { [A2]: [ad('O1', 'Old Campaign', 'SA', 'Main Set', '1200000000601', 300), ad('O1', 'Old Campaign', 'SB', 'Lip Oil Test', '1200000000602', 100),
      ad('C2', 'Solo', 'SC', 'Solo Set', '1200000000603', 50)] },
    activeAds: { [A2]: ['1200000000601', '1200000000602', '1200000000603'] },
    orders: [flow(1, '1200000000602', 500)] });
  e.c.setupAll(); liveAll(e); liveAll(e);
  const cells = () => JSON.parse(e.c.propGetBig_('TODAY_PICK_CELLS'));
  // الكامبين بالأكتر صرفًا، وتحتها الأد سيتس الشغالة بتاعتها بالأكتر صرفًا. الكامبين اللي فيها أد سيت واحدة: الكامبين بس
  assert.deepEqual(Object.keys(cells().labels), ['Old Campaign', 'Main Set (AD SET in Old Campaign)', 'Lip Oil Test (AD SET in Old Campaign)', 'Solo']);
  const td = e.ss.getSheetByName('Today'), edit = (r, c, val) => { td.getRange(r, c).setValue(val); e.c.todayPickEdit({ range: td.getRange(r, c) }); };
  const addTests = Number(Object.keys(cells().add).find(r => cells().add[r] === 'tests'));
  edit(addTests, 2, 'Lip Oil Test (AD SET in Old Campaign)');
  const rg = td.getDataRange(), v = rg.getValues(), f = rg.getFormulas(), at = v.findIndex(r => r[0] === 'NEW TESTING (0 CAMPAIGNS + 1 AD SET)');
  assert.ok(at > 0, 'العنوان بيقول أد سيت');
  assert.deepEqual(v[at + 1].slice(2, 7), [100, 1, 100, 5, 500], 'أرقام الأد سيت لوحدها من أول الشهر');
  const mv = e.ss.getSheetByName('Meta Campaigns').getDataRange().getValues(), rowOf = id => mv.findIndex(r => String(r[29]) === id) + 1;
  const row = rowOf('SB') || rowOf('O1');
  assert.ok(row > 0);
  assert.match(f[at + 1][1], new RegExp('&range=E' + row + '","Lip Oil Test \\(AD SET\\)"\\)$'), 'لينك لصفها في Meta Campaigns');
  assert.deepEqual(Object.keys(cells().labels), ['Old Campaign', 'Main Set (AD SET in Old Campaign)', 'Solo'], 'اتشالت من الليستة');
  const pick = JSON.parse(e.doc.TODAY_PICKS).tests[0];
  assert.deepEqual([pick.key, pick.name, pick.camp], ['META|adset:SB', 'Lip Oil Test', 'O1']);
});

test('Today OFFERS & NEW TESTING: الاختيار والشيل بيرسموا الجدول ده لوحده على طول (من غير Today كله)، وشكل التاب زي الرسم الكامل بالظبط', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)';
  const ad = (camp, name, set, setName, adId, spend) => Object.assign(adRow(today, adId, spend), { campaign_id: camp, campaign_name: name, adset_id: set, adset_name: setName, ad_name: 'Ad ' + adId });
  const flow = (id, adId, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + today + 'T10:00:00+03:00', B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17),
    ads: { [A2]: [ad('O1', 'Old Campaign', 'SA', 'Main Set', '1200000000601', 300), ad('O1', 'Old Campaign', 'SB', 'Lip Oil Test', '1200000000602', 100),
      ad('C2', 'Solo', 'SC', 'Solo Set', '1200000000603', 50), ad('C3', 'Lip Oil | New Testing', 'SD', 'Test Set', '1200000000604', 70)] },
    activeAds: { [A2]: ['1200000000601', '1200000000602', '1200000000603', '1200000000604'] },
    orders: [flow(1, '1200000000602', 500), flow(2, '1200000000604', 300)] });
  e.c.setupAll(); liveAll(e); liveAll(e);
  const td = e.ss.getSheetByName('Today'), cells = () => JSON.parse(e.c.propGetBig_('TODAY_PICK_CELLS'));
  // اللي بيتشاف: القيم والمعادلات، والدمج، والليستات والمربعات، والألوان في A:G
  const look = () => {
    const rg = td.getDataRange(), bg = [];
    for (let r = 1; r <= td.getLastRow(); r++) for (let c = 1; c <= 7; c++) { const x = td.attrs[r + ',' + c]; if (x && x.bg) bg.push([r, c, x.bg]); }
    const dv = Object.keys(td.attrs).filter(k => td.attrs[k].dv).map(k => k).sort();
    const trim = rows => { const out = rows.map(r => r.map(v => (v === undefined ? '' : v))); while (out.length && out[out.length - 1].every(v => v === '')) out.pop(); return out; };
    return { v: trim(rg.getValues()), f: trim(rg.getFormulas()), m: (td.merges || []).map(m => m.join(',')).sort(), dv, bg };
  };
  // صف الكامبين (اسمها لينك لصفها في Meta Campaigns، أو نص لو مش ظاهرة هناك): 1-based، و 0 لو مش موجودة
  const rowOf = name => { const x = look(); return x.v.findIndex((r, i) => r[1] === name || (x.f[i] && String(x.f[i][1]).endsWith(',"' + name + '")'))) + 1; };
  const whole = () => { e.c.resetCaches_(); e.c.gridReset_('Today'); e.c.withLock_(() => e.c.writeToday_()); return look(); };
  let full = 0;
  const realWrite = e.c.writeToday_;
  const edit = (r, c, val) => {
    td.getRange(r, c).setValue(val);
    full = 0;
    e.c.writeToday_ = (...a) => { full++; return realWrite(...a); };
    try { e.c.todayPickEdit({ range: td.getRange(r, c) }); } finally { e.c.writeToday_ = realWrite; }
  };
  // اختيار كامبين: الجدول بيكبر صف، والرصيد والتشيك ليست والستوك تحته بينزلوا معاه، من غير ما Today كله يترسم
  const balAt = () => look().v.findIndex(r => /^رصيد الأكاونتات/.test(String(r[0])));
  const bal0 = balAt(), addOffers = Number(Object.keys(cells().add).find(r => cells().add[r] === 'offers'));
  edit(addOffers, 2, 'Solo');
  assert.equal(full, 0, 'Today كله مااترسمش');
  let fast = look();
  assert.ok(fast.v.some(r => r[0] === 'OFFERS (1 CAMPAIGN)'));
  assert.deepEqual(fast.v[fast.v.findIndex(r => r[0] === 'OFFERS (1 CAMPAIGN)') + 1].slice(2, 4), [50, 0], 'أرقامها ظهرت على طول');
  assert.equal(balAt(), bal0 + 2, 'الرصيد نزل صفين (الكامبين والتوتال)');
  assert.deepEqual(fast, whole(), 'زي الرسم الكامل بالظبط');
  // أد سيت للـ NEW TESTING، وبعدين شيل كامبين بـ ✓ (الجدول بيصغر صف والباقي بيطلع)
  const addTests = Number(Object.keys(cells().add).find(r => cells().add[r] === 'tests'));
  edit(addTests, 2, 'Lip Oil Test (AD SET in Old Campaign)');
  assert.equal(full, 0);
  fast = look();
  assert.ok(rowOf('Lip Oil Test (AD SET)') > 0);
  assert.deepEqual(fast, whole(), 'زي الرسم الكامل بعد الأد سيت');
  const bal1 = balAt();
  assert.ok(rowOf('Solo') > 0);
  edit(rowOf('Solo'), 1, true);
  assert.equal(full, 0);
  fast = look();
  assert.equal(rowOf('Solo'), 0);
  assert.ok(balAt() < bal1, 'الرصيد طلع');
  assert.deepEqual(fast, whole(), 'زي الرسم الكامل بعد الشيل');
  // كذا اختيار ورا بعض من غير رسم كامل في النص
  edit(Number(Object.keys(cells().add).find(r => cells().add[r] === 'tests')), 2, 'Solo');
  edit(rowOf('Lip Oil Test (AD SET)'), 1, true);
  edit(Number(Object.keys(cells().add).find(r => cells().add[r] === 'offers')), 2, 'Main Set (AD SET in Old Campaign)');
  assert.equal(full, 0);
  assert.deepEqual([rowOf('Solo') > 0, rowOf('Lip Oil Test (AD SET)'), rowOf('Main Set (AD SET)') > 0], [true, 0, true]);
  fast = look();
  assert.deepEqual(fast, whole(), 'زي الرسم الكامل بعد كذا اختيار');
  edit(rowOf('Solo'), 1, true);
  // تحديث رسم الاختيار ده بعده: مفيش حاجة تترسم تاني
  const seq = e.c.todayPickSeq_();
  assert.equal(e.c.todayPickDraw_(seq, Date.now()), 'drawn');
  // الجدول بيتلاقي في التاب نفسه: رسم يوم تاني (أو كود قبل كده) بيترسم سريع برضه، بعنوان النهارده
  const titleRow = look().v.findIndex(r => String(r[0]).indexOf('OFFERS & NEW TESTING — ') === 0) + 1;
  td.getRange(titleRow, 1).setValue('OFFERS & NEW TESTING — NOV-2026 (من أول الشهر لحد 30-Nov-2026)');
  edit(Number(Object.keys(cells().add).find(r => cells().add[r] === 'offers')), 2, 'Solo');
  assert.equal(full, 0);
  assert.equal(td.getRange(titleRow, 1).getValue(), e.c.todayOffersTitle_(today));
  assert.match(e.doc.STATUS_TODAY_PICKS, /✓ Solo اتضافت لـ OFFERS — الجدول اترسم لوحده في \d+ث$/, 'مكتوب في Health');
  edit(rowOf('Solo'), 1, true);
  // جزء من الاسم ومن غير ما يختار من الليستة: لو كامبين واحدة بس فيها الكلام ده بتتضاف، ولو أكتر ماتتضافش ومكتوب ليه
  edit(Number(Object.keys(cells().add).find(r => cells().add[r] === 'offers')), 2, 'solo');
  assert.ok(rowOf('Solo') > 0, 'solo = Solo');
  const picks0 = e.doc.TODAY_PICKS;
  edit(Number(Object.keys(cells().add).find(r => cells().add[r] === 'tests')), 2, 'old');
  assert.equal(e.doc.TODAY_PICKS, picks0, 'ماتضافش حاجة');
  assert.match(e.doc.STATUS_TODAY_PICKS, /✗ "old" في أكتر من كامبين/);
  // الجدول مش لاقيه في التاب: Today كله بيترسم زي الأول
  td.getRange(titleRow, 1).setValue('x');
  edit(rowOf('Solo'), 1, true);
  assert.equal(full, 1);
  assert.equal(rowOf('Solo'), 0);
  edit(Number(Object.keys(cells().add).find(r => cells().add[r] === 'offers')), 2, 'Solo');
  assert.equal(full, 0);
  // الستوك تحته فيه جروبات ألوان (صفوف كاملة): الجدول الأول على طول، وبعدين Today كله عشان الجروبات والجدول اللي على اليمين
  e.doc.TODAY_STOCK_GROUPS = JSON.stringify([['Lip Oil', 300, 2]]);
  edit(rowOf('Solo'), 1, true);
  assert.equal(full, 1);
  assert.equal(rowOf('Solo'), 0);
  // كذا اختيار ورا بعض (مفيش وقت للرسم الكامل): الجروبات المقفولة بتتشال على طول عشان ماتغطيش الرصيد والتشيك ليست والستوك
  // اللي نزلوا، وTodayكله بيترسم لوحده بعد دقيقة (todayPickFull)
  const g0 = balAt() + 3;
  td.getRange(g0, 1, 2, 1).shiftRowGroupDepth(1);
  td.getRowGroup(g0, 1).collapse();
  e.doc.TODAY_STOCK_GROUPS = JSON.stringify([['Lip Oil', g0, 2]]);
  const at = Number(Object.keys(cells().add).find(r => cells().add[r] === 'offers'));
  td.getRange(at, 2).setValue('Solo');
  e.c.todayPickApply_(at, 2, 'Solo');
  e.triggers.splice(0, e.triggers.length);
  let wrote = 0;
  e.c.writeToday_ = (...a) => { wrote++; return realWrite(...a); };
  try {
    assert.equal(e.c.todayPickDraw_(e.c.todayPickSeq_(), Date.now() - 10 * 60000), 'table');
    assert.equal(wrote, 0);
    assert.ok(rowOf('Solo') > 0);
    assert.deepEqual([td.getRowGroupDepth(g0), td.getRowGroupDepth(g0 + 1), e.doc.TODAY_STOCK_GROUPS], [0, 0, '[]'], 'مفيش جروب مقفول على صفوف اتحركت');
    assert.deepEqual(e.triggers.map(t => t.getHandlerFunction()), ['todayPickFull'], 'Today كله بعد دقيقة');
    assert.ok(e.doc.TODAY_PICK_FULL_DUE);
    e.c.todayPickFull();
    assert.equal(wrote, 1, 'اترسم كله');
    assert.equal(e.doc.TODAY_PICK_FULL_DUE, undefined);
    assert.deepEqual(e.triggers.map(t => t.getHandlerFunction()), []);
    e.c.todayPickFull();
    assert.equal(wrote, 1, 'مرة واحدة بس');
  } finally { e.c.writeToday_ = realWrite; }
});

test('Today: التشيك ليست في عمود G جنب الرصيد: الـ UTMs في كل كامبين شغالة، أخضر لو تمام، وأحمر وتحته عدد الكامبينات الناقصة', () => {
  const U = 'utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}&utm_term={{adset.id}}';
  const ad = (id, camp, cr) => ({ id: id, name: 'Ad ' + id, campaign_id: camp, campaign: { name: 'Camp ' + camp }, creative: cr });
  const good = [ad('1', 'K1', { url_tags: U }),
    // بأي ترتيب، ومن اللينك نفسه كمان (متشفر)
    ad('2', 'K2', { object_story_spec: { link_data: { link: 'https://chancestoreegy.com/products/x?utm_term=%7B%7Badset.id%7D%7D&utm_content={{ad.id}}&utm_campaign={{campaign.id}}&utm_medium=paid_social&utm_source=facebook' } } }),
    ad('3', 'K3', { url_tags: U, object_story_spec: { video_data: { call_to_action: { value: { link: 'https://x.com/p' } } } } })];
  const e = env({ utmAds: { [A2]: good } });
  e.c.setupAll(); e.c.liveTick();
  const cell = () => {
    const sh = e.ss.getSheetByName('Today'), v = sh.getDataRange().getValues(), r = v.findIndex(x => x[6] === 'CHECKLIST ✓') + 1;
    return { r, title: v[r][6], under: v[r + 1][6], bg: sh.attr(r + 1, 7).bg, bal: v[r - 1][0] };
  };
  let c = cell();
  assert.ok(c.r > 0, 'في عمود G');
  assert.match(String(c.bal), /^رصيد الأكاونتات/, 'على نفس صف عنوان الرصيد');
  assert.deepEqual([c.title, c.under, c.bg], ['UTMs', '✅ تمام', '#b7e1cd']);
  assert.match(e.doc.STATUS_CHECKLIST, /UTMs: ✅ 3 كامبين كلها تمام/);
  // كامبين ناقصها utm_term، وكامبين إعلان فيها تمام وإعلان لأ: أحمر و 3 تحته. كامبينات المسجات مالهاش UTMs فمش بتتراجع:
  // الـ objective مسجات، أو الأد سيت رايحة واتساب أو بتعمل أوبتيمايز للمحادثات، أو اسمها فيه Messages
  const bad = good.concat([ad('4', 'K4', { url_tags: U.replace('&utm_term={{adset.id}}', '') }), ad('5', 'K1', { url_tags: U.replace('paid_social', 'cpc') }),
    ad('6', 'K6', {}), Object.assign(ad('7', 'M1', {}), { campaign: { name: 'Camp M1', objective: 'MESSAGES' } }),
    Object.assign(ad('8', 'M2', {}), { adset: { destination_type: 'WHATSAPP' } }), Object.assign(ad('9', 'M3', {}), { adset: { optimization_goal: 'CONVERSATIONS' } }),
    Object.assign(ad('10', 'M4', {}), { campaign: { name: 'Lipstick | Messages | 3-12' } })]);
  const e2 = env({ utmAds: { [A2]: bad } });
  e2.c.setupAll(); e2.c.liveTick();
  const sh = e2.ss.getSheetByName('Today'), v = sh.getDataRange().getValues(), r = v.findIndex(x => x[6] === 'CHECKLIST ✓') + 1;
  assert.deepEqual([v[r][6], v[r + 1][6], sh.attr(r + 1, 7).bg, sh.attr(r + 2, 7).bg], ['UTMs', '❌ 3 كامبين', '#f4c7c3', '#f4c7c3']);
  assert.match(e2.doc.STATUS_CHECKLIST, /UTMs: ❌ 3 كامبين من 5 — Camp K4، Camp K1، Camp K6 — Exclude Refused: مفيش أد سيتس شغالة/);
  // في تاب Analysis (قسم ✅ التشيك ليست): كل كامبين في صف، وكام إعلان فيها ناقص، وأنهي UTM ناقص أو غلط (كل واحد في سطر)
  e2.c.withLock_(() => e2.c.writeAnalysisTab_());
  const av = e2.ss.getSheetByName('Analysis').getDataRange().getValues(), u = av.findIndex(x => x[0] === 'UTMs — ❌ 3 كامبين من 5');
  assert.ok(u > 0);
  assert.deepEqual(av.slice(u + 2, u + 5).map(x => [x[6], x[13]]), [['Camp K4', '1 إعلان من 1 شغالين\nutm_term ناقص'],
    ['Camp K1', '1 إعلان من 2 شغالين\nutm_medium غلط'], ['Camp K6', '1 إعلان من 1 شغالين\nutm_source ناقص\nutm_medium ناقص\nutm_campaign ناقص\nutm_content ناقص\nutm_term ناقص']]);
  // مش كل تحديث: كل 3 ساعات (وأول تحديث في اليوم)
  const n = e2.requests.filter(u => /url_tags/.test(u)).length;
  e2.c.liveTick();
  assert.equal(e2.requests.filter(u => /url_tags/.test(u)).length, n);
  // الشكل المطلوب من Settings (checklist.utm)
  assert.equal(e2.c.cfgStr_('checklist.utm'), U);
});

test('Settings: المفاتيح الجديدة بتتضاف لوحدها في أول تحديث بعد نسخة جديدة، من غير ما تلمس اللي مكتوب', () => {
  const e = env();
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), rows = () => st.getDataRange().getValues();
  const i = rows().findIndex(r => r[0] === 'offers.keywords');
  st.getRange(i + 1, 1, 1, 3).setValues([['', '', '']]); // شيت قديم مافيهوش المفتاح
  const roas = rows().findIndex(r => r[0] === 'be.roas');
  st.getRange(roas + 1, 2).setValue(3);
  delete e.doc.SETTINGS_V;
  e.c.settingsAddMissing_();
  assert.deepEqual(rows().find(r => r[0] === 'offers.keywords').slice(0, 2), ['offers.keywords', 'flash sale, bundle, offer']);
  assert.equal(rows()[roas][1], 3, 'اللي مكتوب بيفضل');
  const n = rows().length;
  e.c.settingsAddMissing_();
  assert.equal(rows().length, n, 'مرة واحدة');
});

test('ربط الإعلانات من غير "مش معروف": صفحة محدش سمّاها، والـ Instant Experience، وأسامي الأد سِت، وباقي إعلانات نفس الأد سِت، والمسجات القديمة', () => {
  const probe = env(), today = probe.c.todayKey_();
  const ad = (adId, camp, set, name, spend) => Object.assign(adRow(today, adId, spend, name), { campaign_id: 'C' + camp.length, campaign_name: camp,
    adset_id: 'S' + set.length, adset_name: set });
  const DPA = 'DPA | Catalog | ABO | 3-12', WG = 'Winter Glow | EG | Women | 18:65 | Broad', BR = 'Brushes | EG | Women | 18:65';
  const e = env({
    ads: { [A1]: [ad('1200000000701', DPA, WG, 'Carosoul | Winter Glow', 300), ad('1200000000702', DPA, WG, 'Collection | Winter Glow', 10),
      ad('1200000000703', DPA, WG, 'collection Percentage | winter product', 13), ad('1200000000704', DPA, BR, 'Collection | Brushes', 50),
      ad('1200000000705', 'Sheglam Pore No More Primer | CBO | 5-12', 'EG | Women | 22:50', 'Vid | Product Show 4', 60),
      ad('1200000000706', 'Catalog | All Product | Black Friday', 'EG | Women | 18:65 | Broad', 'Single Image | Makeup Brush', 240)] },
    creatives: { 1200000000701: 'https://chance-cosmetics.com/ar/pages/winter-glow', 1200000000702: 'https://fb.com/canvas_doc/880001',
      1200000000703: 'https://fb.com/canvas_doc/880009', 1200000000704: 'https://fb.com/canvas_doc/880002',
      1200000000705: 'https://chance-cosmetics.com/product-brand/sheglam/',
      1200000000706: 'https://chance-cosmetics.com/search?q=makeup+brush&_pos=3' },
    objects: {
      // Instant Experience: زرار رايح لصفحة Winter Glow. 880009 التوكن مايقدرش يقراها، و 880002 مافيهاش لينك.
      880001: { id: '880001', body_elements: [{ id: '990001' }] }, 990001: { id: '990001', element_type: 'BUTTON', action: { type: 'OPEN_URL', url: 'https://chance-cosmetics.com/pages/winter-glow' } },
      880002: { id: '880002', body_elements: [] } } });
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), keys = st.getDataRange().getValues().map(r => r[0]);
  st.getRange(keys.indexOf('business.store_domains') + 1, 2).setValue('chance-cosmetics.com');
  withCatalog(e);
  const stock = e.ss.getSheetByName('Shopify Stock');
  stock.getRange(stock.getLastRow() + 1, 1, 1, 7).setValues([['gid://shopify/ProductVariant/9001', 'sheglam-marshmallow-puff-lip-blur-pen-1', 'Sheglam Marshmallow Puff Lip Blur Pen', 10, '1', 350, 'Default Title']]);
  e.c.resetCaches_();
  e.c.propSetBig_('SHOP_COLLECTIONS', JSON.stringify({ brushes: 'Brushes', makeup: 'Makeup', 'face-makeup': 'Face Makeup', 'makeup-tools': 'Makeup Tools', 'eye-makeup-tools': 'Eye Makeup Tools' }));
  e.c.liveTick(); e.c.liveTick();
  const am = e.ss.getSheetByName('Ad Map').getDataRange().getValues(), H = am[0], row = id => am.find(r => String(r[0]) === id);
  const got = id => ['Final product', 'Source', 'Status'].map(h => row(id)[H.indexOf(h)]);
  assert.deepEqual(got('1200000000701'), ['Winter Glow', 'PAGE', '✅'], 'صفحة محدش سمّاها: اسمها من اللينك');
  assert.deepEqual(got('1200000000702'), ['Winter Glow', 'PAGE', '✅'], 'اللينك جوه الـ Instant Experience');
  assert.match(row('1200000000702')[H.indexOf('Landing URLs')], /pages\/winter-glow/);
  assert.deepEqual(got('1200000000703'), ['Winter Glow', 'SIBLING', '✅'], 'مفيش دليل: زي باقي إعلانات نفس الأد سِت');
  assert.deepEqual(got('1200000000704'), ['Brushes', 'NAME', '✅'], 'اسم الأد سِت = كوليكشن في شوبيفاي');
  assert.deepEqual(got('1200000000705'), ['SHEGLAM Pore No More Primer', 'NAME', '✅'], 'صفحة البراند بتدّي المنتج اللي الكامبين متسمية بيه');
  assert.deepEqual(got('1200000000706'), ['Brushes', 'PAGE', '✅'], 'صفحة البحث: الكوليكشن اللي كلمات البحث بتقوله');
  assert.ok(am.slice(1).every(r => r[H.indexOf('Status')] !== '❌'), 'مفيش ولا إعلان مش معروف');
  // إعلانات مسجات من الشهر اللي فات (من غير لينك): من اسم الكامبين، وعمود المنتج في Meta Campaigns بيقول المسجات على إيه
  const old = e.c.decideProduct_(['https://fb.com/messenger_doc/'], 'Brushes Makeup | Messages | ABO | 26-11', 'EG | Women | 18:65 | EN | Broad + EX', 'Vid | Product Show 3 | (BM3)', '', false);
  assert.deepEqual([old.source, old.product], ['NAME', 'مسجات']);
  e.c.resetCaches_();
  assert.equal(e.c.msgTopic_('Brushes Makeup | Messages | ABO | 26-11', 'EG | Women', 'Vid | Product Show 3'), 'Brushes');
  assert.equal(e.c.msgTopic_('Message camp Marshmallow puff lip blur | Messages  | CBO | 23-11', 'Broad', 'Reels | M4'), 'Sheglam Marshmallow Puff Lip Blur Pen');
  // TikTok من غير لينك، إعلان قديم: من اسم الكامبين
  const tt = e.c.decideProduct_([], 'Sheglam Pore no More | ABO | 19 -11', 'EG | Women  | 18:55 | Broad', 'Pore no more - Tiktok - Product showing', '', false);
  assert.deepEqual([tt.source, tt.product], ['NAME', 'SHEGLAM Pore No More Primer']);
});

test('التعادل بطريقة شيت الحدود: من أوردرات الكامبين في الشهر اللي فات (20 أو أكتر)، وإلا حساب الإعلان، وإلا المتجر كله؛ والمرتجع برسوم الرجوع بس، والتغليف على المتسلّم، وكسبان / خسران بحالة كل أوردر', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  // الشهر اللي فات لحد آخر يوم ناضج (13 يوم قبل إمبارح): الأوردرات القديمة كلها في آخر يوم فيه، فالأرقام مابتتغيرش مع تاريخ النهارده
  const w = probe.c.econWindows_(today), M = w.M.to, span = probe.c.econSpan_(w.M.from, w.M.to);
  const rspan = M >= w.W.from && M <= w.W.to ? probe.c.econSpan_(w.W.from, w.W.to) : span;
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Lip Oil | ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, day, adId, items, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total || 400, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', items || 'Lip Oil x1', '4655075'];
  const rows = [], orders = [], st = {};
  let oid = 1;
  // K1: 100 في اليوم وأوردر بـ 400 كل يوم من 1 لـ 13: 6 اتسلّموا و 1 رجع و 1 اتلغى و 2 اتشحنوا لسه و 3 لسه من غير حالة. K2: 50 في اليوم من غير أوردرات
  const now = { 13: 'D', 12: 'D', 11: 'D', 10: 'D', 9: 'D', 8: 'D', 7: 'R', 6: 'C', 5: 'S', 4: 'S' };
  for (let n = 1; n <= 17; n++) {
    rows.push(ad(n, 'K1', '1200000000111', 100), ad(n, 'K2', '1200000000211', 50));
    if (n <= 13) { const id = oid++; orders.push(flow(id, d(n), '1200000000111')); if (now[n]) st[id] = now[n]; }
  }
  // الشهر اللي فات: 25 أوردر لـ K1 بـ 400 (20 اتسلّموا و 5 رجعوا)، و 20 أوردر من إعلان مش معروف بـ 700 (قطعتين): 10 اتسلّموا و 5 رجعوا و 5 اتلغوا
  for (let i = 0; i < 25; i++) { const id = oid++; orders.push(flow(id, M, '1200000000111')); st[id] = i < 20 ? 'D' : 'R'; }
  for (let i = 0; i < 20; i++) { const id = oid++; orders.push(flow(id, M, '1200000000999', 'Lip Oil x2', 700)); st[id] = i < 10 ? 'D' : i < 15 ? 'R' : 'C'; }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders,
    activeAds: { [A1]: ['1200000000111', '1200000000211'] }, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  // أرقام سهلة للحسبة: شحن بوسطة 80، ورسوم الرجوع 40 (كل اللي الأوردر اللي رجع بيخسره)، والتغليف 20 (الافتراضي 76.4 و 53.7 و 15.4)، ومن غير حد أدنى للرؤاس
  const setKey = (k, val) => { const S = e.ss.getSheetByName('Settings'); S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val); };
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0'); e.c.resetCaches_();
  liveAll(e); // الشيت شغال بإعلاناته قبل ما التاب يتلصق
  // تاب تكلفة المنتجات اتعمل فاضي ومكتوب فيه تلصق إيه
  const ct = e.ss.getSheetByName('تكلفة المنتجات');
  assert.match(String(ct.getRange(1, 1).getValue()), /الصق هنا تاب «تكلفة المنتجات»/);
  // اللصق زي ما هو من شيت الحدود: صفين فوق، وبعدهم العناوين
  const paste = [['ابحث باسم المنتج (أو سيبها فاضية تشوف كله):', '', '', '', '', '', '', '', ''], ['مكسب القطعة = ...', '', '', '', '', '', '', '', ''],
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر + متوسط تكلفة إدارة'],
    ['Bad Shampoo', 600, 933, -333, -0.55, 1, 1, -344, 'أوردرات نوفمبر + متوسط تكلفة إدارة']];
  ct.getRange(1, 1, paste.length, 9).setValues(paste);
  liveAll(e); liveAll(e);
  assert.equal(ct.hidden, true, 'التاب بيستخبى أول ما يلاقي الأرقام');
  e.c.resetCaches_();
  const costs = e.c.econCosts_();
  assert.deepEqual([costs.count, Array.from(costs.bad)], [1, ['Bad Shampoo']], 'التكلفة اللي مش أقل من السعر غلط ومش بتتاخد');
  assert.equal(e.c.econStore_().ok, true);
  // أوردر Lip Oil بـ 400 لو اتسلّم: 400 − 150 − 80 − 20 = 150. قطعتين بـ 700: باكينج واحد للأوردر كله (مش 2): 700 − 300 − 80 − 20 = 300
  const one = e.c.econOrder_(['gid://shopify/Order/9001', '', '', 'META', '', 'Lip Oil', 'Lip Oil x1', 400]);
  assert.deepEqual([one.value, one.goods, one.pieces, one.code, one.m, one.lost], [400, 150, 1, '', 150, 40]);
  const two = e.c.econOrder_(['gid://shopify/Order/9002', '', '', 'META', '', 'Lip Oil', 'Lip Oil x2', 700]);
  assert.deepEqual([two.pieces, two.m], [2, 300]);
  // K1 من أوردراتها هي (25): التسليم 20 ÷ 25 = 80%، والمرتجع 5 ÷ 20 = 25% من اللي اتسلّم، واتسلّم من اللي اتشحن 20 ÷ 25 = 80%
  const ref = e.c.econRefOf_('META', 'K1', A1);
  assert.deepEqual([ref.who, ref.rate, ref.rd, ref.ps], ['أوردرات الكامبين نفسها', 0.8, 0.25, 0.8]);
  // أوردر بحالته دلوقتي: اتسلّم 150، رجع − 40 (رسوم الرجوع)، اتلغى 0، اتشحن لسه 0.8 × 150 − 0.2 × 40 = 112، من غير حالة 0.8 × (150 − 0.25 × 40) = 112
  assert.deepEqual(['D', 'R', 'C', 'S', ''].map(code => Math.round(e.c.econLeft_(Object.assign({}, one, { code }), ref) * 100) / 100), [150, -40, 0, 112, 112]);
  // كامبين من غير أوردرات في حساب من غير أوردرات: المتجر كله (45 أوردر: 30 اتسلّم و 10 رجع و 5 اتلغى): متوسط المتسلّم 500 والبضاعة 200
  // والمرتجع 10 ÷ 30 × 40 = 13.33 → 186.67 للمتسلّم × 30 ÷ 45 = 124.44، ومتوسط الأوردر المسجّل 24000 ÷ 45 = 533.33 → رؤاس 4.29
  const store = e.c.econCampTarget_('META', 'K9', A3);
  assert.deepEqual([store.ref.who, store.parts.n, store.parts.d, store.parts.r, Math.round(store.parts.be * 100) / 100, Math.round(store.cpa * 100) / 100,
    Math.round(store.v * 100) / 100], ['أوردرات المتجر كله', 45, 30, 10, 186.67, 124.44, 4.29]);
  // المنتج (Products والمنتجات): أوردرات Lip Oil لوحده في الشهر اللي فات، هنا هي هي أوردرات المتجر
  assert.equal(Math.round(e.c.breakEven_(e.c.products_().find(p => p.name === 'Lip Oil')) * 100) / 100, 124.44);
  const sh = e.ss.getSheetByName('Meta Campaigns');
  sh.getRange('B2').setValue('آخر 14 يوم');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  const v = sh.getDataRange().getValues(), row = name => v.find(r => String(r[4]).trim() === name);
  const K1 = row('Lip Oil | K1'), K2 = row('Lip Oil | K2');
  // K1: 400 − 150 − 80 − 20 − 5 ÷ 20 × 40 = 140 للمتسلّم × 80% = تعادل CPP 112، وتعادل ROAS = 400 ÷ 112 = 3.57
  // 13 يوم: صرف 1300 و 13 أوردر → ROAS 4 و CPP 100 (تحت التعادل)، والكسبان = 6 × 150 − 40 + 0 + 2 × 112 + 3 × 112 − 1300 = 120
  assert.deepEqual(K1.slice(12, 18), [4, 3.57, 100, 112, 120, 120]);
  assert.deepEqual([K1[5], K2[5]], ['Lip Oil', 'Lip Oil'], 'المنتج من اسم الكامبين');
  // K2: مالهاش أوردرات، فتعادلها من أوردرات حساب الإعلان (هنا هي أوردرات K1)، و CPP فاضي، والخسارة = الصرف
  assert.deepEqual(K2.slice(12, 18), [0, 3.57, '', 112, -650, -650]);
  // الأد سيت والإعلان زي الكامبين بتاعتهم
  const set = v.find(r => /Set K1/.test(String(r[4])));
  assert.deepEqual(set.slice(13, 18), [3.57, 100, 112, 120, 120]);
  // الحسبة المختصرة في ملاحظة على خانة تعادل ROAS وخانة تعادل CPP (من اليمين للشمال)، وحالات الأوردرات على كسبان / خسران
  const k1r = v.findIndex(r => String(r[4]).trim() === 'Lip Oil | K1') + 1, k2r = v.findIndex(r => String(r[4]).trim() === 'Lip Oil | K2') + 1;
  const n1 = sh.attr(k1r, 14).note, n2 = sh.attr(k2r, 14).note;
  const roasNote = rtl(['تعادل ROAS: 3.57', 'الحسبة: متوسط الأوردر 400 ÷ تعادل CPP 112', 'من غير مصاريف ثابتة (costs.fixed_month في Settings فاضي)']);
  assert.equal(n1, roasNote);
  assert.equal(n2, roasNote);
  const cppNote = who => rtl(['تعادل CPP: 112', 'الحسبة: اللي بيفضل من الأوردر المتسلّم 140 × نسبة التسليم 80%',
    'اللي بيفضل = متوسط المتسلّم 400 − بضاعة 150 − شحن 80 − تغليف 20 − مرتجع 10', 'من ' + who + ' ' + span + ' (25 أوردر)']);
  assert.equal(sh.attr(k1r, 16).note, cppNote('أوردرات الكامبين نفسها'));
  assert.equal(sh.attr(k2r, 16).note, cppNote('أوردرات حساب الإعلان'), 'K2 مالهاش أوردرات في الفترة: تعادل CPP بتاع الحساب زي ما هو');
  assert.equal(sh.attr(k1r, 17).note, rtl(['كسبان / خسران = كل أوردر بحالته دلوقتي − الصرف', '13 أوردر UTM: 6 اتسلّم، 1 رجع، 1 اتلغى، 5 لسه مفتوح']));
  assert.equal(sh.attr(k1r, 18).note, rtl(['من غير مصاريف ثابتة (costs.fixed_month في Settings فاضي)']));
  assert.match(String(v[2][0]), /أوردرات الكامبين نفسها لو 20 أو أكتر، وإلا أوردرات حساب الإعلان، وإلا المتجر كله/);
  // الفترة اللي في B2 مابتغيرش التعادل
  sh.getRange('B2').setValue('إمبارح');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  const K1y = sh.getDataRange().getValues().find(r => String(r[4]).trim() === 'Lip Oil | K1');
  // إمبارح: أوردر من غير حالة (112) − 100
  assert.deepEqual(K1y.slice(13, 18), [3.57, 100, 112, 12, 12]);
  assert.equal(sh.attr(k1r, 14).note, n1);
  assert.equal(sh.attr(4, 14).note || '', '', 'العنوان من غير ملاحظة');
});

test('Closing: NET PROFIT بعد REVENUE = اللي سابته الأوردرات − الصرف − نصيب اليوم من المصاريف الثابتة، أخضر كسبان وأحمر خسران', () => {
  const probe = env(), today = probe.c.todayKey_(), W = probe.c.econWindows_(today), M = W.M.to, B = '(blank)';
  const flow = (id, day) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + day + 'T10:00:00+03:00', B, B, B, B, B, 'facebook', 'x', '1200000000999', 'Facebook', 'Lip Oil x1', '4655075'];
  const orders = [], st = {};
  for (let i = 1; i <= 25; i++) { orders.push(flow(i, M)); st[i] = i <= 20 ? 'D' : 'R'; } // الشهر اللي فات: نسب المتجر (80% تسليم)
  orders.push(flow(101, today), flow(102, today), flow(103, today)); st[101] = 'D'; st[102] = 'R'; // و 103 لسه مفتوح
  const e = env({ fixed: true, orderHead: FLOW_HEAD.slice(0, 17), orders, ads: { [A2]: [adRow(today, '1200000000999', 100)] },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), keys = () => S.getDataRange().getValues().map(r => r[0]), setKey = (k, val) => S.getRange(keys().indexOf(k) + 1, 2).setValue(val);
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('costs.fixed_month', '3100');
  e.ss.getSheetByName('تكلفة المنتجات').getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  e.c.resetCaches_(); e.c.liveTick(); e.c.resetCaches_(); e.c.writeClosing_();
  const sh = e.ss.getSheetByName('Closing'), days = e.c.closingDays_(today.slice(0, 7)), fixDay = 3100 / days;
  // المتسلّم 400 − 150 − 80 − 20 = 150، والمرتجع − 40، والمفتوح 80% × (150 − ربع مرتجع لكل متسلّم × 40) = 112، − الصرف 100 − 3100 ÷ أيام الشهر
  const day = closingRow(sh, dayLabel(e.c, today));
  assert.equal(day['NET PROFIT'], Math.round(150 - 40 + 112 - 100 - fixDay));
  const v = sh.getDataRange().getValues(), head = v.find(r => r[0] === 'DATE'), col = head.indexOf('NET PROFIT');
  assert.equal(head[col - 1], 'REVENUE', 'بعد REVENUE على طول');
  const r = v.findIndex(x => x[0] === dayLabel(e.c, today));
  assert.equal(sh.attr(r + 1, col + 1).bg, day['NET PROFIT'] >= 0 ? '#b7e1cd' : '#f4c7c3');
  // الشهر: كل يوم لحد النهارده بياخد نصيبه من الثابتة، فآخر الشهر بتبقى اتشالت كلها
  const n = Number(today.slice(8, 10));
  assert.equal(closingRow(sh, 'MONTH TOTAL')['NET PROFIT'], Math.round(150 - 40 + 112 - 100 - fixDay * n));
  if (n > 1) {
    const first = closingRow(sh, dayLabel(e.c, today.slice(0, 8) + '01'))['NET PROFIT'];
    assert.equal(first, Math.round(-fixDay), 'يوم من غير صرف ولا أوردرات: خسران نصيبه من الثابتة');
    assert.equal(sh.attr(v.findIndex(x => x[0] === dayLabel(e.c, today.slice(0, 8) + '01')) + 1, col + 1).bg, '#f4c7c3', 'أحمر');
  }
  // من غير تاب التكاليف: فاضي
  e.ss.getSheetByName('تكلفة المنتجات').getRange(2, 1, 1, 9).setValues([['', '', '', '', '', '', '', '', '']]);
  e.c.resetCaches_(); e.c.writeClosing_();
  assert.equal(closingRow(sh, dayLabel(e.c, today))['NET PROFIT'], '');
});

test('المصاريف الثابتة (costs.fixed_month): نسبة من قيمة كل أوردر بيتسلّم، والتعادل بعدها وقبلها في النوت؛ وفرق التحصيل 0 افتراضي', () => {
  const probe = env(), W = probe.c.econWindows_(probe.c.todayKey_()), M = W.M.to, B = '(blank)';
  const flow = id => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + M + 'T10:00:00+03:00', B, B, B, B, B, 'facebook', 'x', '1200000000999', 'Facebook', 'Lip Oil x1', '4655075'];
  const orders = [], st = {};
  for (let i = 1; i <= 25; i++) { orders.push(flow(i)); st[i] = i <= 20 ? 'D' : 'R'; }
  const e = env({ fixed: true, orderHead: FLOW_HEAD.slice(0, 17), orders, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), sv = () => S.getDataRange().getValues(), rowOf = k => sv().findIndex(r => r[0] === k);
  const setKey = (k, val) => S.getRange(rowOf(k) + 1, 2).setValue(val);
  assert.equal(sv()[rowOf('costs.collection_pct')][1], '', 'فرق التحصيل فاضي = 0 زي تقارير الأونر');
  assert.equal(sv()[rowOf('costs.fixed_month')][1], '350039', 'المصاريف الثابتة في الشهر من غير التغليف (371,744 − 21,705)');
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0');
  e.ss.getSheetByName('تكلفة المنتجات').getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  // مبيعات المتسلّم في الشهر اللي فات: 20 × 400 = 8000 في أيامه الناضجة، على الشهر كله بنسبة الأيام
  const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
  const mEnd = new Date(Date.UTC(Number(W.M.from.slice(0, 4)), Number(W.M.from.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const sales = 8000 * days(W.M.from, mEnd) / days(W.M.from, M), r2 = v => Math.round(v * 100) / 100;
  setKey('costs.fixed_month', '800'); e.c.resetCaches_(); e.c.liveTick(); e.c.resetCaches_();
  const pct = 800 / sales, fix = 400 * pct, cpa = (140 - fix) * 0.8;
  assert.equal(r2(e.c.econFixPct_()), r2(pct));
  // قبل الثابتة: (400 − 150 − 80 − 20 − 5 ÷ 20 × 40) × 80% = 112 ورؤاس 3.57، وبعدها يتشال نصيب الأوردر المتسلّم (pct من 400)
  const t = e.c.econCampTarget_('META', '', '');
  assert.deepEqual([r2(t.pre.cpa), r2(t.pre.v), r2(t.cpa), r2(t.v)], [112, 3.57, r2(cpa), r2(400 / cpa)]);
  assert.deepEqual([r2(t.parts.pre), r2(t.parts.fix), r2(t.parts.be)], [140, r2(fix), r2(140 - fix)]);
  // النوت: الرقم قبل المصاريف الثابتة وحسبته المختصرة، من اليمين للشمال
  const P = e.c.econPct_(pct), F = v => e.c.econF_(v);
  assert.equal(e.c.econNoteRoas_(t), rtl(['تعادل ROAS قبل المصاريف الثابتة: 3.57', 'الحسبة: متوسط الأوردر 400 ÷ تعادل CPP قبل الثابتة 112',
    'بعد الثابتة ' + r2(400 / cpa) + ': كل أوردر بيتسلّم بيشيل ' + P + ' من قيمته للمصاريف الثابتة']));
  assert.equal(e.c.econNoteCpp_(t), rtl(['تعادل CPP قبل المصاريف الثابتة: 112', 'الحسبة: اللي بيفضل من الأوردر المتسلّم 140 × نسبة التسليم 80%',
    'اللي بيفضل = متوسط المتسلّم 400 − بضاعة 150 − شحن 80 − تغليف 20 − مرتجع 10',
    'بعد الثابتة ' + F(cpa) + ': يتشال ' + F(fix) + ' من الأوردر المتسلّم (' + P + ' من 400)', 'من أوردرات المتجر كله ' + e.c.econSpan_(W.M.from, M) + ' (25 أوردر)']));
  // كامبين بتاخد تعادل المتجر: تعادل CPP = متوسط أوردراتها في الفترة ÷ تعادل ROAS (قبل وبعد)
  const own = e.c.econOwnCpa_(t, { utm: 2, rev: 1000 });
  assert.deepEqual([own.aov, r2(own.pre), r2(own.cpa)], [500, r2(500 / t.pre.v), r2(500 / t.v)]);
  assert.equal(e.c.econOwnCpa_(t, { utm: 0, rev: 0 }), null, 'مفيش أوردرات في الفترة: تعادل CPP بتاع المتجر زي ما هو');
  // نصيب الأوردر من الثابتة بحالته: اتسلّم = pct من قيمته، رجع واتلغى 0، اتشحن بنسبة اللي بيتسلّم من المشحون، لسه = نسبة التسليم
  const ref = t.ref, x = code => r2(e.c.econFixLeft_({ code, value: 400 }, ref));
  assert.deepEqual(['D', 'R', 'C', 'S', ''].map(x), [r2(fix), 0, 0, r2(ref.ps * fix), r2(ref.rate * fix)]);
  // كسبان / خسران قبل وبعد: أوردر بحالته (150 قبل، 150 − 30 بعد) وأوردر من غير حالة بالتعادل، − الصرف 100
  const pf = e.c.econProfit_(Object.assign(e.c.dupZero_(), { spend: 100, utm: 2, econN: 1, econC: 150, econF: 30 }), 'META', t, 1);
  assert.deepEqual([r2(pf.pre), r2(pf.post)], [r2(150 + t.pre.contrib - 100), r2(120 + t.contrib - 100)]);
  // المنتج (Products) بعد الثابتة كمان
  assert.equal(r2(e.c.breakEven_(e.c.products_().find(p => p.name === 'Lip Oil'))), r2(cpa));
  // be.roas تلقائي = تعادل المتجر بعد الثابتة (آخر 3 شهور)، وبيتكتب في be.roas لوحده
  assert.equal(rowOf('be.roas_mode'), rowOf('be.roas') + 1, 'جنب be.roas');
  assert.equal(sv()[rowOf('be.roas_mode')][1], 'تلقائي');
  assert.equal(JSON.stringify(S.attr(rowOf('be.roas_mode') + 1, 2).dv[0]), JSON.stringify(['requireValueInList', [['تلقائي', 'ثابت'], true]]));
  assert.equal(e.c.beRoas_(400).v, r2(400 / cpa));
  assert.match(e.c.beRoas_(400).src, /^تلقائي: من أوردرات المتجر من 1 .*بعد المصاريف الثابتة \(.* من قيمة الأوردر المتسلّم، وقبلها 3\.57\)$/);
  e.c.syncBeRoasCell_();
  assert.equal(String(sv()[rowOf('be.roas')][1]), String(r2(400 / cpa)));
  // ثابت: الرقم المكتوب، ومابيتكتبش عليه، ومابيغيرش تعادل أي كامبين
  setKey('be.roas_mode', 'ثابت'); setKey('be.roas', '5'); e.c.resetCaches_();
  assert.equal(e.c.beRoas_(400).v, 5);
  e.c.syncBeRoasCell_();
  assert.equal(String(sv()[rowOf('be.roas')][1]), '5');
  assert.equal(r2(e.c.econCampTarget_('META', '', '').cpa), r2(cpa));
  // 0 = من غير مصاريف ثابتة: التعادل هو اللي قبلها
  setKey('costs.fixed_month', '0'); e.c.resetCaches_();
  let u = e.c.econCampTarget_('META', '', '');
  assert.deepEqual([e.c.econFixPct_(), r2(u.cpa), r2(u.v), r2(u.pre.cpa)], [0, 112, 3.57, 112]);
  assert.equal(e.c.econFixLeft_({ code: 'D', value: 400 }, u.ref), 0);
  // فرق التحصيل: 1.7% من 400 = 6.8 أقل للمتسلّم: 133.2 × 80% = 106.56، ومكتوبة 1.7% أو 0.017 أو 1.7 نفس الحاجة، وسطر في النوت
  ['1.7%', '0.017', '1.7'].forEach(val => {
    setKey('costs.collection_pct', val); e.c.resetCaches_();
    u = e.c.econCampTarget_('META', '', '');
    assert.deepEqual([e.c.econCfg_().coll, r2(u.parts.be), r2(u.cpa)], [0.017, 133.2, 106.56], val);
    assert.match(e.c.econNoteCpp_(u), /− تغليف 20 − فرق التحصيل 7 − مرتجع 10/, val);
  });
  setKey('costs.collection_pct', ''); e.c.resetCaches_();
  assert.equal(e.c.econCfg_().coll, 0);
  assert.doesNotMatch(e.c.econNoteCpp_(e.c.econCampTarget_('META', '', '')), /فرق التحصيل/);
  // نسخة 1.105.1 كتبت 1.7%: بترجع فاضي، والمكتوب بإيد غيرها بيفضل؛ وصف costs.fixed_per_order الفاضي بيتشال، والمكتوب فيه بيفضل
  setKey('costs.collection_pct', '1.7%');
  S.getRange(S.getLastRow() + 1, 1, 1, 3).setValues([['costs.fixed_per_order', '', 'قديم']]);
  e.c.settingsMigrate_(S); e.c.settingsDropGone_(S);
  assert.equal(sv()[rowOf('costs.collection_pct')][1], '');
  assert.equal(rowOf('costs.fixed_per_order'), -1);
  setKey('costs.collection_pct', '2%');
  S.getRange(S.getLastRow() + 1, 1, 1, 3).setValues([['costs.fixed_per_order', '30', 'قديم']]);
  e.c.settingsMigrate_(S); e.c.settingsDropGone_(S);
  assert.equal(sv()[rowOf('costs.collection_pct')][1], '2%');
  assert.equal(sv()[rowOf('costs.fixed_per_order')][1], '30');
});

test('تعادل ROAS و تعادل CPP ثابتين: نفس الرقم مهما كانت الفترة في B2 (أوردرات الكامبين في الشهر اللي فات)، وكسبان / خسران بفلوس أوردرات الفترة نفسها', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)', M = probe.c.econWindows_(today).M.to;
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Lip Oil | ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, day, adId, items, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', items, '4655075'];
  const rows = [], orders = [], st = {};
  let oid = 1;
  // كل يوم صرف 150 وأوردر بـ 400 (قطعة)، وإمبارح الأوردر كان أكبر: 700 (قطعتين)، ولسه من غير حالة
  for (let n = 1; n <= 17; n++) {
    rows.push(ad(n, 'K3', '1200000000311', 150));
    orders.push(n === 1 ? flow(oid++, d(n), '1200000000311', 'Lip Oil x2', 700) : flow(oid++, d(n), '1200000000311', 'Lip Oil x1', 400));
  }
  // الشهر اللي فات: 25 أوردر لـ K3 بـ 400: 20 اتسلّموا و 5 رجعوا
  for (let i = 0; i < 25; i++) { const id = oid++; orders.push(flow(id, M, '1200000000311', 'Lip Oil x1', 400)); st[id] = i < 20 ? 'D' : 'R'; }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders,
    activeAds: { [A1]: ['1200000000311'] }, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), setKey = (k, val) => S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val);
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0'); e.c.resetCaches_();
  liveAll(e); // الشيت شغال بإعلاناته قبل ما تاب التكلفة يتلصق
  const ct = e.ss.getSheetByName('تكلفة المنتجات');
  ct.getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns');
  sh.getRange('B2').setValue('إمبارح');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  const v = sh.getDataRange().getValues(), r = v.findIndex(x => String(x[4]).trim() === 'Lip Oil | K3'), K3 = v[r];
  // التعادل من أوردرات K3 في الشهر اللي فات: (400 − 150 − 80 − 20 − 5 ÷ 20 × 40) × 80% = 112، ورؤاس 400 ÷ 112 = 3.57.
  // إمبارح: صرف 150 وأوردر واحد بـ 700 → ROAS 4.67 (أخضر)، و CPP 150 (أحمر)
  // والكسبان بفلوس الأوردر نفسه بنسب الكامبين (لسه من غير حالة): 0.8 × (700 − 300 − 80 − 20 − 0.25 × 40) − 150 = 232 − 150 = 82
  assert.deepEqual(K3.slice(12, 18), [4.67, 3.57, 150, 112, 82, 82]);
  assert.equal(sh.attr(r + 1, 13).bg, '#d9ead3', 'الرؤاس أخضر');
  assert.equal(sh.attr(r + 1, 15).bg, '#f4cccc', 'الـ CPP أحمر: فوق تعادل CPP الثابت');
  assert.equal(sh.attr(r + 1, 14).note, rtl(['تعادل ROAS: 3.57', 'الحسبة: متوسط الأوردر 400 ÷ تعادل CPP 112', 'من غير مصاريف ثابتة (costs.fixed_month في Settings فاضي)']));
  assert.match(sh.attr(r + 1, 16).note, /من أوردرات الكامبين نفسها .* \(25 أوردر\)\u202C$/);
  // فترة تانية: نفس التعادل بالظبط، والأرقام اللي جنبه بس هي اللي بتتغير
  const note = sh.attr(r + 1, 14).note;
  ['آخر 14 يوم', 'النهارده', 'آخر 7 أيام'].forEach(p => {
    sh.getRange('B2').setValue(p);
    e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
    const x = sh.getDataRange().getValues()[r];
    assert.deepEqual([x[13], x[15]], [3.57, 112], p);
    assert.equal(sh.attr(r + 1, 14).note, note, p);
  });
  sh.getRange('B2').setValue('إمبارح');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  // أقل تعادل 5 (be.min_roas): الرؤاس 4.67 تحته فأحمر، بس الأوردر لسه سايب فلوس (82): الكسبان برتقاني مش أخضر، والملاحظة بتقول ليه
  setKey('be.min_roas', '5'); e.c.resetCaches_(); liveAll(e);
  const v2 = sh.getDataRange().getValues(), r2 = v2.findIndex(x => String(x[4]).trim() === 'Lip Oil | K3');
  assert.deepEqual(v2[r2].slice(12, 18), [4.67, 5, 150, 80, 82, 82]);
  assert.equal(sh.attr(r2 + 1, 13).bg, '#f4cccc', 'الرؤاس أحمر');
  assert.deepEqual([sh.attr(r2 + 1, 17).fc, sh.attr(r2 + 1, 18).fc], ['#b45f06', '#b45f06'], 'الكسبان برتقاني');
  assert.match(sh.attr(r2 + 1, 14).note, /الحد الأدنى 5 \(be\.min_roas\)، والمحسوب 3\.57\u202C$/);
  assert.match(sh.attr(r2 + 1, 17).note, /كسبان، بس الرؤاس 4\.67 تحت الحد الأدنى 5 \(be\.min_roas في Settings\)\u202C$/);
});

test('بعد المصاريف الثابتة في Meta Campaigns: تعادل ROAS و CPP بعدها (وقبلها في النوت)، عمود «بعد المصاريف الثابتة»، الأصفر لو مغطية إعلانها بس، و Losing قبلها', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)', W = probe.c.econWindows_(today), M = W.M.to;
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Lip Oil | ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, day, adId) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const rows = [], orders = [], st = {};
  let oid = 1;
  // K5: كل يوم صرف 100 وأوردر بـ 400 لسه من غير حالة. الشهر اللي فات: 25 أوردر بـ 400، 20 اتسلّموا و 5 رجعوا
  // K7 (تيست جديد على نفس الحساب): كل يوم صرف 300 وأوردر بـ 400، وتعادلها من أوردرات الحساب
  for (let n = 1; n <= 17; n++) {
    rows.push(ad(n, 'K5', '1200000000511', 100), ad(n, 'K7', '1200000000711', 300));
    orders.push(flow(oid++, d(n), '1200000000511'), flow(oid++, d(n), '1200000000711'));
  }
  for (let i = 0; i < 25; i++) { const id = oid++; orders.push(flow(id, M, '1200000000511')); st[id] = i < 20 ? 'D' : 'R'; }
  const e = env({ fixed: true, orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders,
    activeAds: { [A1]: ['1200000000511', '1200000000711'] }, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), setKey = (k, val) => S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val);
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0');
  // المصاريف الثابتة = ربع مبيعات المتسلّم في الشهر اللي فات (8000 في أيامه الناضجة، على الشهر كله بنسبة الأيام): 100 من كل أوردر بـ 400
  const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
  const mEnd = new Date(Date.UTC(Number(W.M.from.slice(0, 4)), Number(W.M.from.slice(5, 7)), 0)).toISOString().slice(0, 10);
  setKey('costs.fixed_month', String(0.25 * 8000 * days(W.M.from, mEnd) / days(W.M.from, M))); e.c.resetCaches_();
  liveAll(e);
  e.ss.getSheetByName('تكلفة المنتجات').getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns');
  sh.getRange('B2').setValue('إمبارح');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  const v = sh.getDataRange().getValues(), r = v.findIndex(x => String(x[4]).trim() === 'Lip Oil | K5') + 1, K5 = v[r - 1];
  const head = v.findIndex(x => x[4] === 'الكامبين / الأد سيت / الإعلان');
  assert.deepEqual(v[head].slice(16, 19), ['كسبان / خسران (جنيه)', 'بعد المصاريف الثابتة (جنيه)', 'AOV']);
  // قبل الثابتة: (400 − 150 − 80 − 20 − 10) × 80% = 112 ورؤاس 3.57. بعدها: (140 − 100) × 80% = 32 ورؤاس 400 ÷ 32 = 12.5
  // إمبارح: صرف 100 وأوردر بـ 400 (لسه): الرؤاس 4 و CPP 100 أصفر (مغطية إعلانها بس)، والكسبان 0.8 × 140 − 100 = 12،
  // وبعد الثابتة 12 − 0.8 × 100 = −68
  assert.deepEqual(K5.slice(12, 19), [4, 12.5, 100, 32, 12, -68, 400]);
  assert.deepEqual([sh.attr(r, 13).bg, sh.attr(r, 15).bg], ['#fff2cc', '#fff2cc'], 'الرؤاس و CPP أصفر');
  assert.deepEqual([sh.attr(r, 17).fc, sh.attr(r, 18).fc], ['#38761d', '#cc0000'], 'كسبانة قبل الثابتة وخسرانة بعدها');
  const span = e.c.econSpan_(W.M.from, M);
  assert.equal(sh.attr(r, 14).note, rtl(['تعادل ROAS قبل المصاريف الثابتة: 3.57', 'الحسبة: متوسط الأوردر 400 ÷ تعادل CPP قبل الثابتة 112',
    'بعد الثابتة 12.5: كل أوردر بيتسلّم بيشيل 25% من قيمته للمصاريف الثابتة']));
  assert.equal(sh.attr(r, 16).note, rtl(['تعادل CPP قبل المصاريف الثابتة: 112', 'الحسبة: اللي بيفضل من الأوردر المتسلّم 140 × نسبة التسليم 80%',
    'اللي بيفضل = متوسط المتسلّم 400 − بضاعة 150 − شحن 80 − تغليف 20 − مرتجع 10', 'بعد الثابتة 32: يتشال 100 من الأوردر المتسلّم (25% من 400)',
    'من أوردرات الكامبين نفسها ' + span + ' (25 أوردر)']));
  assert.equal(sh.attr(r, 17).note, rtl(['كسبان / خسران = كل أوردر بحالته دلوقتي − الصرف، قبل المصاريف الثابتة', '1 أوردر UTM: 0 اتسلّم، 0 رجع، 0 اتلغى، 1 لسه مفتوح']));
  assert.equal(sh.attr(r, 18).note, rtl(['بعد المصاريف الثابتة = كسبان / خسران 12 − نصيب الأوردرات منها 80', 'كل أوردر بيتسلّم بيشيل 25% من قيمته، واللي لسه مفتوح بنسبة تسليم الصف']));
  // القرار: آخر 7 أيام رؤاس 4، فوق التعادل قبل الثابتة وتحته بعدها: 🟡 مش 🔴
  assert.equal(K5[1], '🟡');
  assert.match(K5[26], /^مغطية إعلانها ومش مغطية نصيبها من المصاريف الثابتة \(رؤاس 4، والتعادل قبل الثابتة 3\.57 وبعدها 12\.5\)/);
  // فترة تانية من الكاش: نفس النوت على نفس الخانات
  sh.getRange('B2').setValue('آخر 7 أيام');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  // آخر 7 أيام بالنهارده: 6 أيام صرف وأوردرات = 6 × 12 قبل و 6 × −68 بعد
  assert.deepEqual(sh.getDataRange().getValues()[r - 1].slice(12, 18), [4, 12.5, 100, 32, 72, -408]);
  assert.match(sh.attr(r, 14).note, /^\u200F\u202Bتعادل ROAS قبل المصاريف الثابتة: 3\.57/);
  assert.match(sh.attr(r, 18).note, /^\u200F\u202Bبعد المصاريف الثابتة = كسبان \/ خسران 72 − نصيب الأوردرات منها 480\u202C/);
  // Losing قبل الثابتة: K5 جايبة فلوس إعلانها (12 في اليوم قبل الثابتة) فمش فيه، حتى لو خسرانة بعدها (−68 في اليوم).
  // K7 خسرانة قبل الثابتة: 112 − 300 = −188 في اليوم من أول الشهر
  const from = today.slice(0, 8) + '01', n = Array.from({ length: 17 }, (_, i) => d(i + 1)).filter(k => k >= from).length;
  setKey('checklist.loss_limit', '1'); e.c.resetCaches_();
  const lost = e.c.checkLosing_();
  if (n > 0) {
    assert.equal(JSON.stringify(lost.rows.map(x => x.camp)), JSON.stringify(['Lip Oil | K7']));
    assert.equal(lost.rows[0].why, 'خسرانة ' + (188 * n).toLocaleString('en-US') + ' جنيه من أول الشهر قبل المصاريف الثابتة\nصرف ' +
      (300 * n).toLocaleString('en-US') + ' و ' + n + ' أوردر UTM\nلسه شغالة: وقّفها أو غيّر فيها');
  }
});

test('الواقفة الكويسة (🔁) بتتراجع على أرقام آخر 14 يوم قدام نفس التعادل الثابت اللي الصف بيعرضه', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)', M = probe.c.econWindows_(today).M.to;
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Lip Oil | ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, day, adId, items, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', items, '4655075'];
  const rows = [], orders = [], st = {};
  let oid = 1;
  // K4 واقفة من 4 أيام: صرفت 105 في اليوم من يوم 4 لـ 17. أيام 14 لـ 17 أوردرين كبار (700، قطعتين) كل يوم، وأيام 4 لـ 7 أوردر صغير (400)، وأيام 8 لـ 13 مفيش
  for (let n = 4; n <= 17; n++) {
    rows.push(ad(n, 'K4', '1200000000411', 105));
    if (n >= 14) [0, 1].forEach(() => orders.push(flow(oid++, d(n), '1200000000411', 'Lip Oil x2', 700)));
    else if (n <= 7) orders.push(flow(oid++, d(n), '1200000000411', 'Lip Oil x1', 400));
  }
  // الشهر اللي فات: 25 أوردر لـ K4 بـ 400: 20 اتسلّموا و 5 اتلغوا قبل الشحن (مفيش مرتجع)
  for (let i = 0; i < 25; i++) { const id = oid++; orders.push(flow(id, M, '1200000000411', 'Lip Oil x1', 400)); st[id] = i < 20 ? 'D' : 'C'; }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders, activeAds: { [A1]: [] },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.mcGoodPeriod_ = () => 'آخر 14 يوم'; // بأيام قبل النهارده: الشهر ده بيتغير مع تاريخ التشغيل
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), setKey = (k, val) => S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val);
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0'); e.c.resetCaches_();
  liveAll(e); // الشيت شغال بإعلاناته قبل ما تاب التكلفة يتلصق
  e.ss.getSheetByName('تكلفة المنتجات').getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  liveAll(e); liveAll(e);
  // التعادل الثابت من أوردرات K4 في الشهر اللي فات: (400 − 150 − 80 − 20) × 80% = 120 → 400 ÷ 120 = 3.33
  // القرار (آخر 21 يوم): صرف 1470 و 12 أوردر برؤاس 4.9 فوقه، وآخر أيام صرفتها (3.81) فوقه كمان: "كانت كويسة"
  const tree = e.c.mcTree_(), K4 = tree.camps.find(c => c.id === 'K4');
  e.c.mcJudgeAll_(tree.camps, e.c.products_(), {}, {}, new Set());
  assert.equal(K4.verdict.code, '🔁');
  assert.equal(Math.round(K4.target.v * 100) / 100, 3.33);
  // بس آخر 14 يوم (اللي الصف بيعرضها): 4 أوردرات صغيرين بصرف 1050 برؤاس 1.52، تحت نفس التعادل: الصف كان هيبقى 🔁 والرؤاس أحمر
  const look = new Map([['META|campaign|K4', e.c.dupData_(d(13), today).META.camps.find(c => c.id === 'K4').sum]]);
  e.c.mcRecheckGood_([K4], 'META', look);
  assert.equal(K4.verdict.code, '⏸');
  assert.match(K4.verdict.reason, /^آخر 14 يوم خسرانة قبل المصاريف الثابتة -570 \(صرف 1050 و 4 أوردر ورؤاس 1\.52\)$/);
  const v = e.ss.getSheetByName('Meta Campaigns').getDataRange().getValues();
  assert.equal(v.findIndex(r => String(r[4]).trim() === 'Lip Oil | K4'), -1, 'مش في الواقفة الكويسة');
});

test('📊 تحديث Meta Campaigns: تحديث لوحده (التلقائي مايبدأش في نصه)، مابيقراش تاني اللي لسه متقري، طلبات Meta مع بعض، ومربعات ON / OFF و ➕ في نداء واحد', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  const rows = [];
  [1, 2, 3].forEach(n => { rows.push(ad(n, 'C8', '1200000000811', 100), ad(n, 'C8', '1200000000812', 50), ad(n, 'C9', '1200000000911', 100)); });
  const e = env({ ads: { [A1]: rows }, activeAds: { [A1]: ['1200000000811', '1200000000812', '1200000000911'] }, pageAds: true,
    creatives: { 1200000000811: 'https://chance-cosmetics.com/products/lip-oil', 1200000000812: 'https://chance-cosmetics.com/products/lip-oil',
      1200000000911: 'https://chance-cosmetics.com/products/lip-oil' },
    budgets: { C8: { daily_budget: '30000', status: 'ACTIVE' }, C9: { status: 'PAUSED' }, SC9: { daily_budget: '15000', status: 'ACTIVE' } },
    adStatus: { 1200000000911: 'ACTIVE' } });
  e.c.setupAll();
  delete e.doc.BACKFILL;
  e.c.startBackfill_(d(3), d(1));
  for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep();
  liveAll(e); liveAll(e);
  // الإعلانات اتقرت من صفحتين (Meta بتقسم الرد): التلاتة في الخام
  const raw = e.ss.getSheetByName('Meta Campaigns Raw').getDataRange().getValues().filter(r => r[1] === 'ad' && r[0] === '3');
  assert.deepEqual(raw.map(r => r[7]).sort(), ['1200000000811', '1200000000812', '1200000000911']);
  // الزرار: التحديث التلقائي شايفه شغال (LIVE_AT) لحد ما يخلص
  let during = null;
  const draw = e.c.writeMetaCamps_;
  e.c.writeMetaCamps_ = () => { during = e.doc.LIVE_AT; return draw(); };
  const sh = e.ss.getSheetByName('Meta Campaigns'), proto = Object.getPrototypeOf(sh.getRange(1, 1)), calls = { one: 0, many: 0 };
  const one = proto.setDataValidation, many = proto.setDataValidations;
  proto.setDataValidation = function (x) { if (this.sheet === sh) calls.one++; return one.call(this, x); };
  proto.setDataValidations = function (x) { if (this.sheet === sh) calls.many++; return many.call(this, x); };
  const fetchAll = e.c.UrlFetchApp.fetchAll, rounds = [];
  e.c.UrlFetchApp.fetchAll = reqs => { rounds.push(reqs.map(r => r.url)); return fetchAll(reqs); };
  const before = e.requests.length;
  e.c.gridReset_('Meta Campaigns'); delete e.doc.MCAMP_GROUPS; // يترسم من الأول (من غير كده مفيش حاجة اتغيرت ومابيلمسش المربعات)
  e.c.refreshMetaCampsNow();
  proto.setDataValidation = one; proto.setDataValidations = many;
  const asked = e.requests.slice(before).filter(u => /graph\.facebook\.com/.test(u));
  assert.ok(during, 'التحديث التلقائي بيستنى'); assert.equal(e.doc.LIVE_AT, undefined, 'وبعد ما يخلص يقدر يشتغل');
  assert.match(e.alerts[e.alerts.length - 1], /^اتحدث تاب Meta Campaigns ✅ في \d+ ثانية\nأوردرات \d+ث، صرف النهارده \d+ث، الإعلانات الشغالة \d+ث، Meta \d+ث، التاب \d+ث/);
  // الأيام الكاملة (3 و 7 و 14) لسه متقرية من التحديث اللي فات: مابتتقراش تاني، ولا الفترات اللي متقرية من أقل من ساعة غير اللي في B2
  assert.equal(asked.filter(u => /insights/.test(u) && /campaign_name/.test(u) && /reach/.test(u)).length, 0, 'الأيام الكاملة');
  assert.ok(asked.some(u => /insights/.test(u) && /time_increment=1/.test(u)), 'صرف النهارده اتقرا');
  const periods = asked.filter(u => /insights/.test(u) && /reach/.test(u) && !/campaign_name/.test(u));
  assert.ok(periods.length > 0 && periods.every(u => decodeURIComponent(u).indexOf('"since":"' + today + '","until":"' + today + '"') >= 0), 'النهارده بس');
  // الفترة والميزانيات في نفس الدفعة
  assert.ok(rounds.some(r => r.some(u => /reach/.test(u)) && r.some(u => /\/campaigns\?/.test(u))), 'مع بعض');
  // المربعات: نداء واحد لكل عمود (مش نداء لكل صف)، و B2 بس بنداء لوحده
  assert.deepEqual(calls, { one: 1, many: 2 });
  const v = sh.getDataRange().getValues(), rowOf = name => v.findIndex(r => String(r[4]).trim() === name) + 1;
  const c8 = rowOf('Camp C8'), c9 = rowOf('Camp C9');
  assert.ok(sh.attr(c8, 4).dv && sh.attr(c9, 4).dv, 'الكامبينات ليها مربع');
  assert.equal(sh.attr(c8 + 1, 4).dv, null, 'أد سيت Meta ماقالتش حالته: من غير مربع');
  assert.ok([c8, c8 + 1, c8 + 2, c9].every(r => sh.attr(r, 29).dv), '➕ على كل صف');
  assert.deepEqual([v[c8 - 1][3], v[c9 - 1][3]], [true, false], 'C9 واقفة');
  // تحديث تلقائي لسه بيكتب التابات: الزرار مابيطلعش غلط، والتاب بيترسم من تحديث Actions
  e.c.writeMetaCamps_ = draw;
  e.doc.ANA_AT = String(Date.now());
  const tl = e.c.tryLock_;
  e.c.tryLock_ = () => ({ skipped: true });
  e.c.refreshMetaCampsNow();
  e.c.tryLock_ = tl;
  assert.match(e.alerts[e.alerts.length - 1], /^الأرقام اتقرت من Meta واتحفظت، بس في تحديث تلقائي لسه بيكتب التابات، فتاب Meta Campaigns هيترسم لوحده خلال 5 دقايق/);
  assert.equal(e.doc.ANA_AT, undefined);
  assert.equal(e.doc.LIVE_AT, undefined);
});

test('تاب تكلفة المنتجات بيتملى مرة واحدة من شيت الحدود وبعدها ثابت، ولو مااتسحبش Meta Campaigns و Health بيقولوا إن التعادل ثابت وليه', () => {
  const e = env();
  e.c.setupAll();
  // من غير تكاليف: التعادل رقم واحد (be.roas)، والسبب مكتوب
  e.ss.getSheetByName('Settings').getDataRange().getValues().forEach((r, i) => { if (r[0] === 'be.roas') e.ss.getSheetByName('Settings').getRange(i + 1, 2).setValue('5.5'); });
  e.c.resetCaches_(); e.c.syncCostTab_(false);
  assert.match(e.c.econWarn_(), /رقم واحد لكل الصفوف \(be\.roas = 5\.5 من Settings\) لأن ناقص تاب تكلفة المنتجات/);
  assert.match(e.c.econWarn_(), /التاب لسه فاضي، وماقدرتش أملاه من شيت الحدود/, 'شيت الحدود مش متفتح في التيست');
  // شيت الحدود: صف البحث، والملاحظة، والعناوين، و 25 منتج
  const id = '1Y2B6V4jEzQJ3TuPHo9gfAjXCZqQFuBmGfIkozv1JYL0', limits = new FakeSpreadsheet('limits', id), orig = e.c.SpreadsheetApp.openById;
  const head = ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'];
  const rows = [['ابحث باسم المنتج (أو سيبها فاضية تشوف كله):', '', '', '', '', '', '', '', ''], ['مكسب القطعة = ...', '', '', '', '', '', '', '', ''], head];
  for (let i = 1; i <= 25; i++) rows.push(['Product ' + i, 300, 150, 150, 0.5, 30, 0.8, 90, 'أوردرات نوفمبر']);
  const src = limits.addSheet('تكلفة المنتجات', rows);
  e.c.SpreadsheetApp.openById = x => (x === id ? limits : orig(x));
  // خانة البحث فيها كلمة: مابيسحبش (التاب مش عارض كل المنتجات)
  src.getRange(1, 2).setValue('باودر');
  e.c.syncCostTab_(true);
  assert.match(e.c.getStatus_('COST_TAB'), /خانة البحث .* فيها كلمة/);
  assert.equal(e.c.econCosts_().count, 0);
  src.getRange(1, 2).setValue('');
  e.c.syncCostTab_(true);
  assert.match(e.c.getStatus_('COST_TAB'), /✓ اتملى مرة واحدة من شيت الحدود وثابت من ساعتها: 25 منتج/);
  assert.equal(e.c.econCosts_().count, 25);
  // ثابت: بعد ما اتملى مابيتغيرش أبدًا، حتى لو شيت الحدود اتغير وحتى مع 📦 (force) وفي يوم جديد
  src.getRange(4, 1).setValue('Renamed');
  e.c.resetCaches_(); e.c.syncCostTab_(true);
  e.doc.COST_SYNC_DAY = '2000-01-01'; e.c.resetCaches_(); e.c.syncCostTab_(false);
  assert.equal(e.ss.getSheetByName('تكلفة المنتجات').getRange(4, 1).getValue(), 'Product 1');
  assert.doesNotMatch(e.c.econWarn_(), /ناقص تاب/);
});

test('الشحن 76.4 وشحن المرتجع 53.7 من تقرير الحسابات: الـ 79 القديمة بتبقى 76.4 لوحدها، والرقم المكتوب بإيد بيفضل', () => {
  const e = env();
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), at = k => st.getDataRange().getValues().findIndex(r => r[0] === k) + 1;
  assert.deepEqual([e.c.econCfg_().ship, e.c.econCfg_().ret], [76.4, 53.7], 'الافتراضي');
  st.getRange(at('costs.shipping'), 2).setValue('79');
  e.doc.SETTINGS_V = '1.99.5';
  e.c.resetCaches_(); e.c.settingsAddMissing_();
  assert.equal(String(st.getRange(at('costs.shipping'), 2).getValue()), '76.4');
  st.getRange(at('costs.shipping'), 2).setValue('80');
  e.doc.SETTINGS_V = '1.99.5';
  e.c.resetCaches_(); e.c.settingsAddMissing_();
  assert.equal(String(st.getRange(at('costs.shipping'), 2).getValue()), '80', 'الرقم المكتوب بإيد بيفضل زي ما هو');
  st.getRange(at('costs.return_shipping'), 2).setValue('50');
  e.c.resetCaches_();
  assert.deepEqual([e.c.econCfg_().ship, e.c.econCfg_().ret], [80, 50], 'شحن المرتجع رقم لوحده، مش الشحن ناقص حاجة');
});

test('الشيت كله من غير ضريبة الـ 14%: الـ 0.14 القديمة في Settings بتبقى 0 لوحدها، والتعادل والـ CPP على صرف الإعلانات زي ما هو', () => {
  const e = env();
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), at = () => st.getDataRange().getValues().findIndex(r => r[0] === 'costs.ad_tax_pct') + 1;
  assert.equal(String(st.getRange(at(), 2).getValue()), '0', 'الافتراضي 0');
  st.getRange(at(), 2).setValue('0.14');
  e.doc.SETTINGS_V = '1.100.0';
  e.c.resetCaches_(); e.c.settingsAddMissing_();
  assert.equal(String(st.getRange(at(), 2).getValue()), '0');
  assert.equal(e.c.taxRate_(), 0);
  assert.equal(e.c.cpp_({ spend: 1000, orders: 10 }), 100);
  // CPP = الصرف ÷ الأوردرات، من غير 1.14
  const p = { price: 300, cost: 100, shipping: 50, other: 10, confirm: 0.8, delivery: 0.75 };
  assert.equal(Math.round(e.c.beRoasOf_(p) * 100) / 100, Math.round(Math.max(300 / (0.8 * (0.75 * 200 - 50 - 10 - 15.4)), 4) * 100) / 100);
});

test('المرتجع شحنة ناقص 20: الـ 10 القديمة في Settings بتبقى 20 لوحدها، والرقم المكتوب بإيد بيفضل زي ما هو', () => {
  const e = env();
  e.c.setupAll();
  const st = e.ss.getSheetByName('Settings'), at = () => st.getDataRange().getValues().findIndex(r => r[0] === 'costs.return_less') + 1;
  assert.equal(String(st.getRange(at(), 2).getValue()), '20', 'الافتراضي بقى 20');
  st.getRange(at(), 2).setValue('10');
  e.doc.SETTINGS_V = '1.99.4';
  e.c.settingsAddMissing_();
  assert.equal(String(st.getRange(at(), 2).getValue()), '20');
  assert.equal(e.c.cfgNum_('costs.return_less'), 20);
  st.getRange(at(), 2).setValue('15');
  e.doc.SETTINGS_V = '1.99.4';
  e.c.resetCaches_(); e.c.settingsAddMissing_();
  assert.equal(String(st.getRange(at(), 2).getValue()), '15');
});

test('المؤشر (القرار) على آخر 7 أيام كاملة قدام الـ 7 والـ 14 يوم اللي قبلهم، وبيتغير من rules.decision_days ويتقري من Meta تاني', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)';
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  const flow = (id, n, adId) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, 400, ' ' + d(n) + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  const rows = [], orders = [];
  let oid = 1;
  // C1: 100 في اليوم 21 يوم. آخر 3 أيام من غير أوردرات، وأيام 4 لـ 7 أوردرين كل يوم، وأيام 8 لـ 21 أوردر كل يوم
  for (let n = 1; n <= 21; n++) {
    rows.push(ad(n, 'C1', '1200000000111', 100));
    if (n >= 4 && n <= 7) [0, 1].forEach(() => orders.push(flow(oid++, n, '1200000000111')));
    if (n >= 8) orders.push(flow(oid++, n, '1200000000111'));
  }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders, activeAds: { [A1]: ['1200000000111'] },
    stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), setKey = (k, val) => S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val);
  assert.equal(S.getDataRange().getValues().find(r => r[0] === 'rules.decision_days')[1], '7', 'الافتراضي 7');
  setKey('be.roas', '2'); setKey('be.min_roas', '0'); e.c.resetCaches_();
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = () => sh.getDataRange().getValues();
  const win = k => { const r = e.ss.getSheetByName('Meta Campaigns Raw').getDataRange().getValues().slice(1).find(x => String(x[0]) === k && x[1] === 'campaign'); return [e.c.asKey_(r[14]), e.c.asKey_(r[15])]; };
  assert.deepEqual([win('3'), win('7'), win('14')], [[d(7), d(1)], [d(14), d(8)], [d(21), d(8)]], 'آخر 7 أيام، والـ 7 والـ 14 اللي قبلهم');
  assert.match(v()[0][0], /المؤشر \(اللون\) حكم آخر 7 أيام \(/);
  const cards = v().findIndex(r => r[0] === 'حسابات Meta');
  assert.deepEqual(v()[cards].slice(8, 11), ['صرف 7 أيام', 'أوردرات 7 أيام', 'رؤاس 7 أيام']);
  // آخر 7 أيام: صرف 700 و 8 أوردرات بـ 3200 = رؤاس 4.57، والـ 7 اللي قبلهم 4: كسبانة (على آخر 3 أيام بس كانت هتبان واقعة)
  const C1 = () => v().find(r => String(r[4]).trim() === 'Camp C1');
  assert.equal(C1()[1], '🟢');
  assert.match(C1()[26], /^رؤاس 4\.57 فوق التعادل 2 بـ 129%$/);
  // rules.decision_days = 3: Meta بتتقري تاني على الأيام الجديدة، والقرار على آخر 3 أيام (من غير أوردرات بعد ما كانت كويسة: وقعت)
  const calls = e.requests.length;
  setKey('rules.decision_days', '3'); e.c.resetCaches_();
  liveAll(e); liveAll(e);
  assert.ok(e.requests.slice(calls).some(u => /level=campaign/.test(u) && u.indexOf(encodeURIComponent(JSON.stringify({ since: d(3), until: d(1) }))) >= 0), 'اتقرت تاني');
  assert.deepEqual([win('3'), win('7'), win('14')], [[d(3), d(1)], [d(10), d(4)], [d(17), d(4)]]);
  assert.match(v()[0][0], /المؤشر \(اللون\) حكم آخر 3 أيام \(/);
  assert.equal(C1()[1], '🟠');
});

test('كسبان / خسران فيه التقديري (أوردرات من جوه التطبيق بنصيب الصف): كل أوردر بحالته، وبرتقاني لو كسبان بالتقديري بس', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)', M = probe.c.econWindows_(today).M.to;
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Lip Oil | ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, day, adId, items, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', items, '4655075', '-'];
  const direct = (id, day, items, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T11:00:00+03:00',
    B, B, B, B, B, B, B, B, 'Direct(Chancestoreegy)', items, '4655075', 'ua=FB']; // من جوه تطبيق فيسبوك ومن غير إعلان
  const rows = [], orders = [], st = {};
  let oid = 1;
  // K6 إمبارح: صرف 300، أوردر UTM بـ 700 (قطعتين)، وأوردرين DIRECT بـ 400 (قطعة) والإعلان ده لوحده اللي صرف إمبارح: التقديري كله ليه
  rows.push(ad(1, 'K6', '1200000000611', 300));
  orders.push(flow(oid++, d(1), '1200000000611', 'Lip Oil x2', 700), direct(oid++, d(1), 'Lip Oil x1', 400), direct(oid++, d(1), 'Lip Oil x1', 400));
  // الشهر اللي فات: 25 أوردر لـ K6 بـ 400: 20 اتسلّموا و 5 رجعوا (هما كمان أوردرات المتجر كله)
  for (let i = 0; i < 25; i++) { const id = oid++; orders.push(flow(id, M, '1200000000611', 'Lip Oil x1', 400)); st[id] = i < 20 ? 'D' : 'R'; }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17).concat(['Journey']), ads: { [A1]: rows }, orders,
    activeAds: { [A1]: ['1200000000611'] }, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), setKey = (k, val) => S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val);
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0'); e.c.resetCaches_();
  liveAll(e); // الشيت شغال بإعلاناته قبل ما تاب التكلفة يتلصق
  e.ss.getSheetByName('تكلفة المنتجات').getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns');
  sh.getRange('B2').setValue('إمبارح');
  e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
  const v = sh.getDataRange().getValues(), r = v.findIndex(x => String(x[4]).trim() === 'Lip Oil | K6'), K6 = v[r];
  // أوردر الـ UTM (لسه من غير حالة) بنسب الكامبين: 0.8 × (700 − 300 − 80 − 20 − 0.25 × 40) = 232، وكل أوردر DIRECT بنسب المتجر:
  // 0.8 × (400 − 150 − 80 − 20 − 10) = 112. الكسبان = 232 + 2 × 112 − 300 = 156. من غير التقديري: 232 − 300 = −68
  // الرؤاس والـ CPP بأوردرات الـ UTM بس: 2.33 تحت التعادل الثابت 3.57، و CPP 300 فوق 112
  // (الدوبليكيشن: 2 أوردر على Meta و 3 في شوبيفاي بالتقديري = −50%)
  assert.deepEqual(K6.slice(9, 18), [1, 2, -0.5, 2.33, 3.57, 300, 112, 156, 156]);
  assert.equal(sh.attr(r + 1, 13).bg, '#f4cccc', 'الرؤاس أحمر');
  assert.deepEqual([sh.attr(r + 1, 17).fc, sh.attr(r + 1, 18).fc], ['#b45f06', '#b45f06'], 'كسبان بالتقديري بس: برتقاني');
  assert.equal(sh.attr(r + 1, 17).note, rtl(['كسبان / خسران = كل أوردر بحالته دلوقتي − الصرف', '1 أوردر UTM: 0 اتسلّم، 0 رجع، 0 اتلغى، 1 لسه مفتوح',
    'فيه التقديري: 2 أوردر من جوه التطبيق من غير إعلان معروف بيسيبوا 224 (بنصيب الصف منهم)', 'من غير التقديري: -68', 'كسبان بالتقديري بس: أوردرات الـ UTM لوحدها خسرانة 68']));
  assert.match(String(v[2][0]), /كسبان \/ خسران = اللي أوردرات شوبيفاي بتاعة الفترة بتسيبه قبل الإعلان، كل أوردر بحالته دلوقتي/);
});

test('Today: التشيك ليست فيها Exclude Refused (كل أد سيت شغالة عاملة Exclude لأوديانس الريفيوزد) و No Engaged View (الأتريبيوشن Engaged-view: None)', () => {
  const set = (id, camp, excl, attr) => ({ id: id, name: 'Set ' + id, campaign_id: camp, campaign: { name: 'Camp ' + camp },
    targeting: excl ? { geo_locations: { countries: ['EG'] }, excluded_custom_audiences: excl } : { geo_locations: { countries: ['EG'] } }, attribution_spec: attr });
  const R = [{ id: '111', name: 'Refused Customers' }], click = { event_type: 'CLICK_THROUGH', window_days: 7 }, view = { event_type: 'VIEW_THROUGH', window_days: 1 };
  const engaged = { event_type: 'ENGAGED_VIDEO_VIEW', window_days: 1 };
  const sets = [set('1', 'K1', R, [click, view]),
    set('2', 'K1', [{ id: '112', name: 'EXCL refused 2025' }], [click, view, engaged]), // K1: أد سيت فيها Engaged-view يوم
    set('3', 'K2', [{ id: '222', name: 'Purchasers 180d' }]), // K2: عاملة Exclude لحاجة تانية، ومالهاش أتريبيوشن (مسجات): تمام في الأتريبيوشن
    set('4', 'K3', null, [click])]; // K3: مفيش Exclude خالص
  const e = env({ checkSets: { [A2]: sets } });
  e.c.setupAll(); e.c.liveTick();
  const cells = () => {
    const sh = e.ss.getSheetByName('Today'), v = sh.getDataRange().getValues(), r = v.findIndex(x => x[6] === 'CHECKLIST ✓') + 1;
    return [2, 4].map(k => [v[r + k][6], v[r + k + 1][6], sh.attr(r + k + 2, 7).bg, sh.attr(r + k + 1, 7).fw]);
  };
  assert.deepEqual(cells(), [['Exclude Refused', '❌ 2 كامبين', '#f4c7c3', 'bold'], ['No Engaged View', '❌ 1 كامبين', '#f4c7c3', 'bold']]);
  assert.match(e.doc.STATUS_CHECKLIST, /Exclude Refused: ❌ 2 كامبين من 3 — Camp K2، Camp K3 — No Engaged View: ❌ 1 كامبين من 3 — Camp K1 — Losing > 2000: مفيش تكاليف \(تاب تكلفة المنتجات\)$/);
  // الأد سيتس بتتقري مرة واحدة للاتنين (طلب واحد لكل حساب)
  assert.equal(e.requests.filter(u => /\/adsets\?/.test(u) && /attribution_spec/.test(u)).length, e.c.accounts_('META').length);
  // الأوديانس من Settings: جزء من الاسم أو الـ ID
  assert.equal(e.c.cfgStr_('checklist.exclude_audience'), 'refused');
  const S = e.ss.getSheetByName('Settings');
  S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === 'checklist.exclude_audience') + 1, 2).setValue('222');
  e.c.resetCaches_(); e.c.refreshChecklist_(true);
  assert.match(e.doc.STATUS_CHECKLIST, /Exclude Refused: ❌ 2 كامبين من 3 — Camp K1، Camp K3 — /);
  // كله متظبط: أخضر
  const e2 = env({ checkSets: { [A2]: [set('1', 'K1', R, [click, view]), set('3', 'K2', R)] } });
  e2.c.setupAll(); e2.c.liveTick();
  const sh = e2.ss.getSheetByName('Today'), v = sh.getDataRange().getValues(), r = v.findIndex(x => x[6] === 'CHECKLIST ✓') + 1;
  assert.deepEqual([v[r + 2][6], v[r + 3][6], sh.attr(r + 3, 7).bg, v[r + 4][6], v[r + 5][6], sh.attr(r + 5, 7).bg],
    ['Exclude Refused', '✅ تمام', '#b7e1cd', 'No Engaged View', '✅ تمام', '#b7e1cd']);
  assert.match(e2.doc.STATUS_CHECKLIST, /Exclude Refused: ✅ 2 كامبين كلها تمام — No Engaged View: ✅ 2 كامبين كلها تمام — Losing > 2000: /);
  // Losing (الخسرانة أكتر من 2000 ولسه شغالة): من غير تاب تكلفة المنتجات مش متظبط (رمادي)
  assert.deepEqual([v[r + 6][6], v[r + 7][6], sh.attr(r + 8, 7).bg], ['Losing > 2000', 'مش متظبط', '#e5e7eb']);
  // وفي الآخر التاسكات اللي ماخلصتش (مفيش تاسكات: أخضر)
  assert.deepEqual([v[r + 8][6], v[r + 9][6], sh.attr(r + 10, 7).bg], ['Open Tasks', '✅ كله خلص', '#b7e1cd']);
  assert.match(String(v[r + 10][6]), /^آخر مراجعة /);
  // كامبينات المسجات مالهاش أتريبيوشن تتظبط: مش بتتراجع في No Engaged View (Exclude Refused بتتراجع)
  const e3 = env({ checkSets: { [A2]: [set('1', 'K1', R, [click]), Object.assign(set('5', 'M1', R, [click, engaged]), { destination_type: 'WHATSAPP' }),
    Object.assign(set('6', 'M2', null, [click, engaged]), { campaign: { name: 'Lip Oil | Messages | ABO' } })] } });
  e3.c.setupAll(); e3.c.liveTick();
  assert.match(e3.doc.STATUS_CHECKLIST, /Exclude Refused: ❌ 1 كامبين من 3 — Lip Oil \| Messages \| ABO — No Engaged View: ✅ 1 كامبين كلها تمام/);
});

test('التشيك ليست: Losing > 2000 = كل كامبين شغالة دلوقتي وخسرانة أكتر من 2000 من أول الشهر (مش المسجات ولا الواقفة)، بالأحمر في Today و Analysis', () => {
  const probe = env(), today = probe.c.todayKey_(), B = '(blank)';
  const ad = (acc, camp, name, adId, spend) => Object.assign(adRow(today, adId, spend), { campaign_id: camp, campaign_name: name,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, adId, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + today + 'T10:00:00+03:00', B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', 'Lip Oil x1', '4655075'];
  // K1 صرفت 3000 وجابت أوردر اتسلّم بـ 400: سايب 400 − 150 − 76.4 − 15.4 = 158.2، يعني خسرانة 2,842. K2 خسرانة 500 بس.
  // K3 مسجات (اسمها) و K4 واقفة: مش بيتراجعوا
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]],
    ads: { [A2]: [ad(A2, 'K1', 'Lip Oil | Scale', '1200000000711', 3000), ad(A2, 'K2', 'Lip Oil | Test', '1200000000721', 500),
      ad(A2, 'K3', 'Lip Oil | Messages | ABO', '1200000000731', 3000), ad(A2, 'K4', 'Lip Oil | Old', '1200000000741', 3000)] },
    activeAds: { [A2]: ['1200000000711', '1200000000721', '1200000000731'] }, orders: [flow(1, '1200000000711', 400)] });
  e.c.orderStatus_ = id => (String(id).split('/').pop() === '1' ? { code: 'D', revenue: null } : null);
  e.c.setupAll(); e.c.liveTick();
  const ct = e.ss.getSheetByName('تكلفة المنتجات');
  const paste = [['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'x']];
  ct.getRange(1, 1, paste.length, 9).setValues(paste);
  e.c.liveTick(); e.c.liveTick();
  const sh = e.ss.getSheetByName('Today'), v = sh.getDataRange().getValues(), r = v.findIndex(x => x[6] === 'Losing > 2000');
  assert.ok(r > 0, 'بند Losing في التشيك ليست');
  assert.deepEqual([v[r + 1][6], sh.attr(r + 1, 7).bg, sh.attr(r + 2, 7).bg], ['❌ 1 كامبين', '#f4c7c3', '#f4c7c3']);
  assert.equal(v[r + 2][6], 'Open Tasks', 'قبل التاسكات');
  // في Analysis: الكامبين بحسابها، وخسرانة كام، وصرفها وأوردراتها، كل حاجة في سطر
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const av = e.ss.getSheetByName('Analysis').getDataRange().getValues(), l = av.findIndex(x => /^Losing > 2000 — /.test(String(x[0])));
  assert.equal(av[l][0], 'Losing > 2000 — ❌ 1 كامبين من 2');
  assert.deepEqual([av[l + 2][6], av[l + 2][13]], ['Lip Oil | Scale', 'خسرانة 2,842 جنيه من أول الشهر\nصرف 3,000 و 1 أوردر UTM\nلسه شغالة: وقّفها أو غيّر فيها']);
  // الحد من Settings: 400 يدخّل K2 كمان، والعنوان بيتغير معاه
  const S = e.ss.getSheetByName('Settings');
  S.getRange(S.getDataRange().getValues().findIndex(x => x[0] === 'checklist.loss_limit') + 1, 2).setValue('400');
  e.c.resetCaches_(); e.c.withLock_(() => e.c.writeToday_());
  const v2 = e.ss.getSheetByName('Today').getDataRange().getValues(), r2 = v2.findIndex(x => x[6] === 'Losing > 400');
  assert.equal(v2[r2 + 1][6], '❌ 2 كامبين');
});

test('Analysis: قسم ✅ التشيك ليست (بيتفتح ويتقفل) فيه كل كامبين فيها مشكلة تحت بندها، بحسابها وإيه الغلط', () => {
  const set = (id, camp, excl, attr) => ({ id: id, name: 'Set ' + id, campaign_id: camp, campaign: { name: 'Camp ' + camp },
    targeting: excl ? { excluded_custom_audiences: excl } : {}, attribution_spec: attr });
  const R = [{ id: '111', name: 'Refused Customers' }], click = { event_type: 'CLICK_THROUGH', window_days: 7 };
  const engaged = { event_type: 'ENGAGED_VIDEO_VIEW', window_days: 1 };
  const e = env({ checkSets: { [A2]: [set('1', 'K1', R, [click]), set('2', 'K1', R, [click, engaged]), set('3', 'K2', null, [click]), set('4', 'K2', null, [click])] } });
  e.c.setupAll(); e.c.liveTick();
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  const an = e.ss.getSheetByName('Analysis'), v = an.getDataRange().getValues();
  const top = v.findIndex(r => /^✅ التشيك ليست \(/.test(String(r[0])));
  assert.ok(top > 0, 'القسم موجود');
  assert.equal(v[top][0], '✅ التشيك ليست (2)');
  assert.match(String(v[top + 2][0]), /أول تحديث في اليوم وكل 3 ساعات، و Losing والتاسكات مع كل تحديث، آخر مراجعة /);
  // تحت + زي باقي الأقسام: مقفول
  assert.equal(an.getRowGroupDepth(top + 3), 1);
  assert.equal(an.getRowGroup(top + 3, 1).isCollapsed(), true);
  const bar = re => v.findIndex((r, i) => i > top && re.test(String(r[0])));
  const ex = bar(/^Exclude Refused — /), en = bar(/^No Engaged View — /);
  assert.equal(v[ex][0], 'Exclude Refused — ❌ 1 كامبين من 2');
  assert.deepEqual([v[ex + 1][0], v[ex + 1][6], v[ex + 1][13]], ['الحساب', 'الكامبين', 'إيه الغلط']);
  assert.deepEqual([v[ex + 2][6], v[ex + 2][13]], ['Camp K2', '2 أد سيتس من 2 شغالين مش عاملة Exclude للريفيوزد\n• Set 3\n• Set 4']);
  assert.equal(v[ex + 2][0], e.c.accounts_('META').find(a => a.id === A2).name);
  assert.equal(an.attr(ex + 3, 14).wr, true, 'كل حاجة في سطر، والخانة بتلف');
  assert.equal(v[en][0], 'No Engaged View — ❌ 1 كامبين من 2');
  assert.deepEqual([v[en + 2][6], v[en + 2][13]], ['Camp K1', '1 أد سيت من 2 شغالين فيها Engaged-view\n• Set 2 (1 يوم)']);
  assert.equal(v[bar(/^Open Tasks — /)][0], 'Open Tasks — ✅ كل التاسكات خلصت');
  // التاسكات اللي ماخلصتش في جدول التاسكات بتاع Actions: بتتعد في Today وبتتكتب في Analysis، العاجل الأول، والمتأخرة حمرا
  const today = e.c.todayKey_(), old = e.c.shiftKey_(today, -3), act = e.ss.getSheetByName('Actions');
  act.getRange('G6:L8').setValues([['اعمل كرياتيف جديد', '🟠 مهم', 'لسه', today, '', 'Camp K1'], ['وقّف Camp K2', '🔴 عاجل', 'شغال فيها', old, '', ''],
    ['تاسك خلصت', '🔴 عاجل', 'خلصت', old, '', '']]);
  e.c.withLock_(() => e.c.writeAnalysisTab_());
  e.c.writeToday_();
  const tv = e.ss.getSheetByName('Today').getDataRange().getValues(), tr = tv.findIndex(x => x[6] === 'Open Tasks');
  assert.equal(tv[tr + 1][6], '❌ 2 تاسك (1 متأخر)');
  assert.equal(e.ss.getSheetByName('Today').attr(tr + 1, 7).bg, '#f4c7c3');
  const v2 = an.getDataRange().getValues(), ot = v2.findIndex(r => /^Open Tasks — /.test(String(r[0])));
  assert.equal(v2.find(r => /^✅ التشيك ليست \(/.test(String(r[0])))[0], '✅ التشيك ليست (4)', '2 كامبين و 2 تاسك');
  assert.equal(v2[ot][0], 'Open Tasks — ❌ 2 تاسك لسه ماخلصتش، منهم 1 متأخر (جدول التاسكات في تاب Actions)');
  assert.deepEqual(v2.slice(ot + 2, ot + 4).map(r => [r[0], r[6], r[13]]), [['🔴 عاجل', 'وقّف Camp K2', 'شغال فيها\nاتضافت ' + old + ' (متأخرة)'],
    ['🟠 مهم', 'اعمل كرياتيف جديد', 'لسه\nاتضافت ' + today + '\nCamp K1']]);
  assert.equal(an.attr(ot + 3, 7).bg, '#dc2626', 'المتأخرة حمرا زي Actions');
});

test('التحديث كل 15 دقيقة مابيقفش لو الوقت خلص: Health الأول، و Closing والتابات التانية تستنى التحديث الجاي، والتريجر بيتعمل في الأول', () => {
  const probe = env(), e = env({ ads: { [A1]: [adRow(probe.c.todayKey_(), '111', 100)] } });
  e.c.setupAll();
  e.c.liveTick();
  // الوقت خلص بعد Today (زي الشيت الحقيقي: أوردرات و Meta وإضافات خدوا أغلب الـ 6 دقايق)
  const shown = { closing: 0, shop: 0 };
  const realClosing = e.c.writeClosing_, realShop = e.c.writeShopTab_;
  e.c.writeClosing_ = () => { shown.closing++; return realClosing(); };
  e.c.writeShopTab_ = () => { shown.shop++; return realShop(); };
  let out = false;
  const realToday = e.c.writeToday_;
  e.c.writeToday_ = () => { const v = realToday(); out = true; return v; };
  e.c.timeLeft_ = () => !out;
  e.ss.getSheetByName('Health').getRange(2, 2).setValue('قديم');
  e.c.liveTick();
  assert.deepEqual(shown, { closing: 0, shop: 0 }, 'مفيش وقت: Closing وتاب Shopify مااترسموش');
  assert.match(String(e.ss.getSheetByName('Health').getRange(2, 2).getValue()), /^\d+\.\d+\.\d+$/, 'Health اتكتب قبلهم');
  assert.match(e.c.getStatus_('LIVE'), /✓ OK .*الوقت خلص قبل: Closing و توب 100 و Shopify \(أول حاجة في التحديث الجاي\)/);
  out = false; e.c.writeToday_ = realToday; e.c.timeLeft_ = () => true;
  e.c.liveTick();
  assert.deepEqual(shown, { closing: 1, shop: 1 }, 'التحديث اللي بعده فيه وقت: اترسموا');
  assert.doesNotMatch(e.c.getStatus_('LIVE'), /الوقت خلص/);
  // تحديث وقع في النص (Apps Script وقفه): التريجرات اتعملت في أوله برضه
  e.triggers.splice(0, e.triggers.length);
  e.c.syncOrders_ = () => { throw new Error('Exceeded maximum execution time'); };
  e.c.liveTick();
  assert.ok(e.triggers.some(t => t.getHandlerFunction() === 'fastTick'), 'تريجر كل ساعة اتعمل قبل ما التحديث يقع');
});

test('أرشيف Closing بيتكتب تاني شهر شهر على قد الوقت، واللي اتكتب مابيتكتبش تاني لو التحديث وقع', () => {
  const e = env();
  const today = e.c.todayKey_(), m1 = e.c.closingPrevMonth_(today.slice(0, 7)), m2 = e.c.closingPrevMonth_(m1);
  [m1, m2].forEach(m => e.ss.insertSheet(e.c.closingArchiveName_(m)));
  e.c.spendFrom_ = () => m2 + '-01';
  const wrote = [];
  e.c.archiveClosing_ = m => { wrote.push(m); };
  let budget = 1;
  e.c.timeLeft_ = () => budget-- > 0;
  assert.deepEqual(Array.from(e.c.refreshArchives_(today)), [m1], 'الوقت كفى شهر واحد');
  assert.equal(e.doc.CLOSING_ARCHIVE_REFRESHED, undefined, 'لسه مخلصش');
  budget = 0;
  assert.deepEqual(Array.from(e.c.refreshArchives_(today)), [], 'مفيش وقت: ولا شهر');
  budget = 5;
  assert.deepEqual(Array.from(e.c.refreshArchives_(today)), [m2], 'الشهر اللي اتكتب مابيتكتبش تاني، والباقي بس');
  assert.deepEqual(wrote, [m1, m2]);
  assert.ok(e.doc.CLOSING_ARCHIVE_REFRESHED, 'خلص: اتعلم عليه');
  assert.equal(e.doc.CLOSING_ARCHIVE_PART, undefined);
  assert.deepEqual(Array.from(e.c.refreshArchives_(today)), [], 'نفس اليوم ونفس الأعمدة: مفيش حاجة');
  e.doc.CLOSING_ARCHIVE_DIRTY = '1';
  assert.deepEqual(Array.from(e.c.refreshArchives_(today)), [m1, m2], 'صرف اتسحب تاني: الاتنين من الأول');
});

test('الإضافات في التحديث كل 15 دقيقة على قد الوقت، واللي اتأجل بيبدأ بيه التحديث اللي بعده', () => {
  const e = env();
  e.c.setupAll();
  let budget = 3;
  e.c.timeFor_ = () => budget-- > 0;
  const left = e.c.runLiveExt_(90000);
  assert.ok(left > 0, 'الوقت كفى 3 بس');
  assert.equal(e.doc.LIVE_EXT_NEXT, '3', 'الرابعة أول واحدة المرة الجاية');
  budget = 1;
  assert.equal(e.c.runLiveExt_(90000), left + 2, 'بدأ من الرابعة، والوقت كفى واحدة');
  assert.equal(e.doc.LIVE_EXT_NEXT, '4');
  budget = 1000;
  assert.equal(e.c.runLiveExt_(90000), 0, 'فيه وقت: كلهم');
  assert.equal(e.doc.LIVE_EXT_NEXT, undefined);
  budget = 0;
  assert.equal(e.c.runLiveExt_(), 0, 'من غير حد (التحديث اليومي والسحب): كلهم');
});

test('مصدر الأوردر من علامات الفورم: الكامبين في الرحلة و من جوه التطبيق إعلانات، وجوجل و ChatGPT أورجانيك، وفيسبوك القديم ومن غير أثر DIRECT لوحده', () => {
  const probe = env(), c = probe.c;
  // علامات الفورم في عمود Journey، من غير أي بيانات عميل
  assert.equal(c.shopJourneyText_({ user_agent: 'Mozilla/5.0 [FBAN/FBIOS;FBAV/450.0]', fbc: 'fb.1.123.abc' }), 'ua=FB;fbc=1');
  assert.equal(c.shopJourneyText_({ user_agent: 'Mozilla/5.0 Instagram 300.0' }), 'ua=IG');
  assert.equal(c.shopJourneyText_({ user_agent: 'Mozilla/5.0 musical_ly_2023 BytedanceWebview' }), 'ua=TT');
  assert.equal(c.shopJourneyText_({ user_agent: 'Mozilla/5.0 GSA/300.0 Mobile' }), 'ua=GSA');
  assert.equal(c.shopJourneyText_({ user_agent: 'Mozilla/5.0 Chrome/120', journey_first_source: 'chatgpt.com', journey_internal: 'paid_social/120256366878570102' }),
    'ua=web;src=chatgpt.com;camp=paid_social/120256366878570102');
  assert.equal(c.shopJourneyText_({}), '-');
  const pl = (j, utm0, ref) => JSON.parse(JSON.stringify(c.platformOf_([utm0 || '', '', ''], ref || 'Direct(Chancestoreegy)', 'web', j)));
  assert.deepEqual(pl('ua=web;camp=paid_social/120256366878570102'), { p: 'META', s: 'journey_campaign', camp: '120256366878570102' }, 'رقم كامبين في الرحلة');
  assert.deepEqual(pl('ua=web;src=Scaling | Lip Oil | CBO | 2/6').p, 'META', 'اسم كامبين في الرحلة');
  assert.deepEqual(pl('ua=FB;fbc=1'), { p: 'META', s: 'in_app' }, 'طلبت من جوه فيسبوك');
  assert.deepEqual(pl('ua=IG'), { p: 'META', s: 'in_app' });
  assert.deepEqual(pl('ua=TT'), { p: 'TIKTOK', s: 'in_app' });
  assert.deepEqual(pl('ua=web;src=www.google.com'), { p: 'GOOGLE', s: 'search_ai' });
  assert.deepEqual(pl('ua=GSA'), { p: 'GOOGLE', s: 'search_ai' }, 'من جوه أبليكيشن جوجل');
  assert.deepEqual(pl('ua=web', 'chatgpt.com'), { p: 'GOOGLE', s: 'search_ai' }, 'utm_source = chatgpt.com');
  assert.deepEqual(pl('ua=web;fbc=1'), { p: 'DIRECT', s: 'fb_before' }, 'دخل من فيسبوك قبل كده وطلب من متصفح: DIRECT');
  assert.deepEqual(pl('ua=web;src=m.facebook.com'), { p: 'DIRECT', s: 'fb_before' });
  assert.deepEqual(pl('-'), { p: 'DIRECT', s: 'referrer' }, 'من غير أي أثر');
  assert.deepEqual(pl('ua=FB', '', 'https://www.tiktok.com/'), { p: 'TIKTOK', s: 'referrer' }, 'الريفرر قبل الفورم');

  // من أبليكيشن شوبيفاي: عمود Journey بيتكتب مع الأوردر، والأوردرات اللي اتقرت قبله بتتقري تاني
  const today = c.todayKey_(), AD = '120256366885940102';
  const order = (id, attrs) => ({ id: 'gid://shopify/Order/' + id, createdAt: today + 'T08:00:00Z', sourceName: 'web', originalTotalPriceSet: { shopMoney: { amount: '500.0' } },
    customAttributes: [{ key: 'Order Referrer', value: 'Direct(Chancestoreegy)' }].concat(Object.keys(attrs).map(k => ({ key: k, value: attrs[k] }))),
    lineItems: { nodes: [{ title: 'Lip Oil', quantity: 1, currentQuantity: 1, variant: { id: 'gid://shopify/ProductVariant/1' } }] }, customerJourneySummary: { lastVisit: null } });
  const created = [order(1, { user_agent: 'FBAN/FBIOS;FBAV/450.0' }), order(2, { user_agent: 'Chrome', journey_internal: 'paid_social/120256366878570102' }),
    order(3, { user_agent: 'Chrome', utm_source: 'chatgpt.com' }), order(4, { user_agent: 'Chrome', fbc: 'fb.1.2.x' }), order(5, { user_agent: 'Chrome' })];
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), orders: [], ads: { [A1]: [adRow(today, AD, 600)] },
    creatives: { [AD]: 'https://chance-cosmetics.com/products/lip-oil' } });
  fakeShopify(e, [], { created });
  Object.assign(e.user, { SHOPIFY_TOKEN: 'TOKEN1', SHOPIFY_TOKEN_EXP: String(Date.now() + 3600000) });
  e.c.setupAll(); e.c.liveTick(); e.c.liveTick();
  const tab = e.ss.getSheetByName('Shopify Orders'), J = tab.getDataRange().getValues()[0].indexOf('Journey');
  assert.ok(J > 0);
  assert.deepEqual(tab.getDataRange().getValues().slice(1).map(r => r[J]), ['ua=FB', 'ua=web;camp=paid_social/120256366878570102', 'ua=web', 'ua=web;fbc=1', 'ua=web']);
  const raw = () => e.ss.getSheetByName('Orders Raw').getDataRange().getValues().slice(1), by = id => raw().find(r => r[0] === 'gid://shopify/Order/' + id);
  assert.deepEqual([1, 2, 3, 4, 5].map(id => by(id).slice(3, 5)), [['META', 'in_app'], ['META', 'journey_campaign'], ['GOOGLE', 'search_ai'], ['DIRECT', 'fb_before'], ['DIRECT', 'referrer']]);
  assert.equal(by(2)[16], '120256366878570102', 'رقم الكامبين من الرحلة في عمود الكامبين');
  assert.equal(by(1)[5], 'Lip Oil');
  assert.equal(todayRow(e, 'META TOTAL')[3], 2, 'من جوه التطبيق + كامبين الرحلة');
  assert.equal(todayRow(e, 'ORGANIC (GOOGLE / ChatGPT)')[3], 1);
  assert.equal(todayRow(e, 'DIRECT (مالهاش أثر)')[3], 2, 'فيسبوك القديم ومن غير أثر: صف لوحده بره META TOTAL');
  // أوردرات اتقرت قبل العمود: بتتقري تاني في التحديث، ومصدرها بيتغير
  const all = tab.getDataRange().getValues();
  tab.getRange(2, J + 1, all.length - 1, 1).setValues(all.slice(1).map(() => ['']));
  assert.equal(e.c.fillOrderJourney_(), 5);
  assert.equal(tab.getRange(2, J + 1).getValue(), 'ua=FB');
  assert.equal(e.doc.ORDERS_SRC, undefined, 'Orders Raw هيتقري كله تاني');
});

test('الواقفة الكويسة (🔁) في Meta Campaigns بأرقام الشهر ده كله، واللي ماصرفتش الشهر ده بأرقام طول عمرها', () => {
  const e = env(), c = e.c;
  assert.equal(c.mcGoodPeriod_(), 'الشهر ده');
  c.propSetBig_('MCAMP_LIFE', JSON.stringify({ L1: { name: 'Bold Liner | CBO', acc: A1, spend: 5000 }, L2: { name: 'Camp 2', acc: A1, spend: 900 } }));
  c.mcLifeShop_ = () => ({ L1: { orders: 30, revenue: 21000 }, L2: { orders: 6, revenue: 4000 } });
  const camp = (id, code, active) => ({ id, level: 'campaign', active: !!active, verdict: { code } });
  const month = new Map([['META|campaign|L2', Object.assign(c.dupZero_(), { spend: 300, utm: 2, rev: 1500 })]]);
  const life = c.mcLifeLook_([camp('L1', '🔁'), camp('L2', '🔁'), camp('L3', '🔁'), camp('L4', '🔴', true)], month);
  assert.deepEqual(Array.from(life.keys()), ['META|campaign|L1'], 'L2 صرفت الشهر ده: بأرقام الشهر، و L3 مالهاش صرف من Meta');
  const s = life.get('META|campaign|L1');
  assert.deepEqual([s.spend, s.utm, s.rev], [5000, 30, 21000]);
});

test('طلبات النت (1.121.0): لما حد جوجل في اليوم يخلص مفيش طلبات لمدة ساعة، والتحديث بيخلص على طول ويرسم من اللي في الشيت، والعدد والوقت في Health', () => {
  const e = scenario(), c = e.c;
  const health = () => e.ss.getSheetByName('Health').getDataRange().getValues(), row = k => String((health().find(r => r[0] === k) || [])[1]);
  // كل طلب اتعدّ: باسم التحديث والمصدر، وفي Health قدام حد جوجل
  const used = c.netUsed_();
  assert.ok(used > 0, 'الطلبات اتعدّت');
  assert.match(row('طلبات النت (حد جوجل في اليوم)'), /^\d+ طلب من الشيت ده في آخر 24 ساعة من 20000/);
  assert.match(row('طلبات النت (حد جوجل في اليوم)'), /\nMeta \d+/);
  assert.match(row('التحديثات النهارده (الوقت والطلبات)'), /^كل 15 دقيقة \(قديم\): آخر مرة \d\d:\d\d خدت \d+ث و \d+ طلب، أطول مرة \d+ث، اشتغل \d+ مرة\nوقت التحديثات التلقائية النهارده: \d+ دقيقة من 90 \(حد جوجل في اليوم\)$/);
  // جوجل قال إن طلبات النهارده خلصت: أول طلب بس، والباقي مابيتبعتش (كان كل طلب بيستنى 5 دقايق والتحديث بيموت عند 6)
  const real = c.UrlFetchApp, quota = () => { calls++; throw new Error('Service invoked too many times for one day: urlfetch.'); };
  let calls = 0;
  c.UrlFetchApp = { fetch: quota, fetchAll: quota };
  c.liveTick();
  assert.equal(calls, 1, 'طلب واحد بس');
  assert.ok(Number(e.doc.NET_OUT) > Date.now() + 55 * 60000, 'مفيش طلبات لمدة ساعة');
  assert.equal(todayRow(e, 'META TOTAL')[3], 2, 'Today اترسم من الأرقام اللي في الشيت');
  assert.match(row('آخر مرة طلبات النت وقفت'), /  ⛔ Service invoked too many times for one day.* — مفيش طلبات لحد \d\d:\d\d$/);
  // التحديثات اللي بعدها جوه الساعة: ولا طلب، وبتخلص عادي، و Last Update بيقول الأرقام لحد إمتى وليه
  calls = 0;
  e.doc.TODAY_TOP_AT = String(Date.now() - 20 * 60000);
  c.todayTick();
  assert.match(String(e.ss.getSheetByName('Today').getRange(5, 2).getValue()), /^⚠️ الأرقام لحد \d\d:\d\d: حد جوجل للطلبات خلص، بيرجع لوحده$/);
  assert.match(String(e.doc.STATUS_TODAY_FAST), /  ✓ /, 'كروت Today خلصت عادي');
  c.liveTick(); delete e.doc.MCAMP_DRAWN_AT; delete e.doc.ANA_AT; c.analysisTick();
  assert.equal(calls, 0, 'ولا طلب');
  // بعد الساعة: بيجرّب تاني لوحده، ولو الطلب عدّى كل حاجة بترجع
  c.UrlFetchApp = real;
  e.doc.NET_OUT = String(Date.now() - 1000);
  c.liveTick();
  assert.equal(e.doc.NET_OUT, undefined);
  assert.match(row('آخر مرة طلبات النت وقفت'), /  ✓ رجعت تشتغل$/);
  e.doc.TODAY_TOP_AT = String(Date.now() - 20 * 60000);
  c.todayTick();
  assert.doesNotMatch(String(e.ss.getSheetByName('Today').getRange(5, 2).getValue()), /⚠️/);
});

test('طلبات النت (1.121.0): قبل حد جوجل بكتير، الإضافات بتستنى عند 60% منه والعادي عند 85%، والأساسي (الأوردرات والصرف وكروت شوبيفاي و Meta Campaigns) وزراير المنيو مابيستنوش', () => {
  const e = scenario(), c = e.c, used = c.netUsed_();
  setCfg(e, 'sync.fetch_day_limit', Math.ceil(used / 0.7)); // 70% منه اتصرف
  assert.deepEqual([1, 2, 3].map(t => c.netAllowed_(t)), [true, true, false]);
  const before = e.requests.length, ask = () => c.netFetch_('meta', 'https://graph.facebook.com/v21.0/me');
  c.netRunStart_('live'); // تحديث تلقائي
  assert.throws(() => c.netTier_(3, ask), e2 => e2.netOut && /^⏸ اتأجل عشان طلبات النت النهارده قربت من حد جوجل/.test(e2.message));
  assert.equal(e.requests.length, before, 'ماتبعتش');
  c.netTier_(1, ask);
  assert.equal(e.requests.length, before + 1, 'الأساسي اتبعت');
  c.netRunEnd_();
  c.netRunStart_('menu'); // زرار من المنيو: انت اللي طالبه، فبيتبعت
  c.netTier_(3, ask);
  assert.equal(e.requests.length, before + 2, 'الزرار اتبعت');
  c.netRunEnd_();
  // كروت شوبيفاي في Today و Meta Campaigns أساسيين
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'ads-sheet', 'src', '45_today_fast.gs'), 'utf8');
  assert.match(src, /netTier_\(1, \(\) => refreshShopCards_\(\)\)/);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'ads-sheet', 'src', '39_analysis_tab.gs'), 'utf8'), /netTier_\(1, \(\) => refreshMetaCamps_\(false\)\)/);
  setCfg(e, 'sync.fetch_day_limit', used); // 100%: العادي كمان بيستنى، والأساسي لأ (مابيقفش غير لما جوجل نفسه يقول لأ)
  assert.deepEqual([1, 2, 3].map(t => c.netAllowed_(t)), [true, false, false]);
});

test('Meta Campaigns (1.121.0): لو الرسم اتقطع بعد ما كتب الأرقام وقبل المربعات (6 دقايق)، الرسم اللي بعده بيرجّع المربعات بدل FALSE حتى لو مفيش حاجة اتغيرت', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  const rows = [];
  [1, 2, 3].forEach(n => { rows.push(ad(n, 'C8', '1200000000811', 100), ad(n, 'C9', '1200000000911', 100)); });
  const e = env({ ads: { [A1]: rows }, activeAds: { [A1]: ['1200000000811', '1200000000911'] },
    creatives: { 1200000000811: 'https://chance-cosmetics.com/products/lip-oil', 1200000000911: 'https://chance-cosmetics.com/products/lip-oil' },
    budgets: { C8: { daily_budget: '30000', status: 'ACTIVE' }, C9: { daily_budget: '15000', status: 'PAUSED' } } });
  e.c.setupAll();
  delete e.doc.BACKFILL;
  e.c.startBackfill_(d(3), d(1));
  for (let i = 0; i < 20 && e.doc.BACKFILL; i++) e.c.backfillStep();
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns'), v = sh.getDataRange().getValues(), c8 = v.findIndex(r => String(r[4]).trim() === 'Camp C8') + 1;
  const boxes = () => [sh.attr(c8, 4).dv, sh.attr(c8, 29).dv].every(Boolean);
  assert.ok(c8 > 0 && boxes(), 'ON / OFF و ➕');
  // الرسم اتقطع: الأرقام اتكتبت (TRUE / FALSE) والمربعات لسه
  const proto = Object.getPrototypeOf(sh.getRange(1, 1)), many = proto.setDataValidations;
  proto.setDataValidations = function () { throw new Error('Exceeded maximum execution time'); };
  e.c.gridReset_('Meta Campaigns');
  try { assert.throws(() => e.c.writeMetaCamps_(), /Exceeded maximum execution time/); } finally { proto.setDataValidations = many; }
  sh.getRange(c8, 4).setDataValidation(null); sh.getRange(c8, 29).setDataValidation(null);
  assert.equal(e.doc['GA_Meta Campaigns'], '1', 'فاكر إن اللي بعد الأرقام ماخلصش');
  // الرسم اللي بعده: مفيش ولا رقم اتغير، بس بيكمّل اللي ماخلصش
  e.c.writeMetaCamps_();
  assert.ok(boxes(), 'المربعات رجعت');
  assert.equal(e.doc['GA_Meta Campaigns'], undefined);
  assert.deepEqual([sh.getRange(c8, 4).getValue(), sh.getRange(c8, 29).getValue()], [true, false]);
});

test('طلبات النت (1.121.0): كل طلب للنت بيعدّي على 46_net_guard.gs (عشان يتعد ويقف لما حد جوجل يخلص)', () => {
  const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..', 'ads-sheet', 'src');
  const out = fs.readdirSync(dir).filter(f => f.endsWith('.gs') && f !== '46_net_guard.gs' && /UrlFetchApp\s*\./.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(out, [], 'UrlFetchApp بره الحارس');
});

test('Meta Campaigns (1.121.0): ميزانيات وحالات الكامبينات والأد سيتس بتتقري كل تحديث زي الأول، وحالات الإعلانات (اللستة الطويلة بكل الواقف) كل نص ساعة واللي اتقرا بيفضل', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n);
  const ad = (n, camp, adId, spend) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: 'Camp ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId, impressions: '1000', inline_link_clicks: '20' });
  const rows = [];
  [1, 2, 3].forEach(n => { rows.push(ad(n, 'C8', '1200000000811', 100), ad(n, 'C9', '1200000000911', 100)); });
  const e = env({ ads: { [A1]: rows }, activeAds: { [A1]: ['1200000000811', '1200000000911'] },
    creatives: { 1200000000811: 'https://chance-cosmetics.com/products/lip-oil', 1200000000911: 'https://chance-cosmetics.com/products/lip-oil' },
    budgets: { C8: { daily_budget: '30000', status: 'ACTIVE' }, C9: { daily_budget: '15000', status: 'PAUSED' } }, adStatus: { 1200000000911: 'ACTIVE' } });
  e.c.setupAll();
  liveAll(e);
  const lists = from => e.requests.slice(from).map(u => (u.match(/graph\.facebook\.com\/v[\d.]+\/act_\d+\/(campaigns|adsets|ads)\?/) || [])[1]).filter(Boolean).sort();
  assert.equal(e.c.mcStatuses_()['1200000000911'], 'ACTIVE');
  let from = e.requests.length;
  e.c.refreshMetaCamps_(false);
  assert.deepEqual(Array.from(new Set(lists(from))), ['adsets', 'campaigns'], 'الكامبينات والأد سيتس بس');
  assert.equal(e.c.mcStatuses_()['1200000000911'], 'ACTIVE', 'حالة الإعلان اللي اتقرت بتفضل');
  assert.equal(e.c.mcStatuses_().C9, 'PAUSED');
  e.doc.MCAMP_ADS_AT = String(Date.now() - 31 * 60000);
  from = e.requests.length;
  e.c.refreshMetaCamps_(false);
  assert.deepEqual(Array.from(new Set(lists(from))), ['ads', 'adsets', 'campaigns'], 'بعد نص ساعة الإعلانات كمان');
  from = e.requests.length;
  e.c.refreshMetaCamps_(true);
  assert.ok(lists(from).includes('ads'), 'زرار 📊 بيقرا كله');
});

test('المواعيد (1.122.0): التريجرات القديمة (5 و 10 و 15 دقيقة) بتتشال أول ما واحد منهم يشتغل، ويتعمل مكانهم تريجر كل ساعة', () => {
  const e = env();
  e.c.setupAll();
  ['liveTick', 'todayTick', 'analysisTick', 'dailySync'].forEach(fn => e.c.ScriptApp.newTrigger(fn).timeBased().everyMinutes(5).create());
  e.doc.TODAY_TOP_AT = '0'; e.doc.ANA_AT = '0';
  const before = e.c.getStatus_('TODAY_FAST');
  e.c.todayTick({ triggerUid: '1' }); // التريجر القديم بيبعت event
  const names = e.triggers.map(t => t.getHandlerFunction());
  assert.ok(!names.some(n => ['liveTick', 'todayTick', 'analysisTick'].indexOf(n) >= 0), 'القديم اتشال');
  assert.equal(names.filter(n => n === 'fastTick').length, 1, 'تريجر كل ساعة');
  assert.equal(names.filter(n => n === 'dailySync').length, 1, 'المزامنة الليلية زي ما هي');
  assert.equal(e.c.getStatus_('TODAY_FAST'), before, 'ومااشتغلش');
  e.c.analysisTick({ triggerUid: '2' }); e.c.liveTick({ triggerUid: '3' });
  assert.equal(e.triggers.filter(t => t.getHandlerFunction() === 'fastTick').length, 1, 'مرة واحدة بس');
});

test('المواعيد (1.122.0): كل ساعة التحديث السريع، وكل 3 ساعات الباقي على أجزاء كل جزء في وقته، والتقيل لوحده', () => {
  const probe = env(), today = probe.c.todayKey_();
  const ads = { [A1]: [adRow(today, '111', 600)] };
  const e = env({ ads }), c = e.c;
  c.setupAll();
  c.liveTick();
  const count = {}, spy = name => { const f = c[name]; c[name] = function () { count[name] = (count[name] || 0) + 1; return f.apply(this, arguments); }; };
  ['writeMetaCamps_', 'writeAnalysisTab_', 'writeClosing_', 'writeShopTab_', 'refreshBalances_', 'refreshTodayFunnel_', 'syncCatalog_'].forEach(spy);
  // أول ساعة: السريع، والباقي بيبدأ بعده بدقيقة (تريجر مرة واحدة)
  delete e.doc.REST_AT; e.doc.TODAY_TOP_AT = '0';
  ads[A1][0].spend = '650';
  c.fastTick();
  assert.match(c.getStatus_('FAST'), /✓ \d+ث — أوردرات \d+ث، صرف \d+ث، كروت شوبيفاي \d+ث، الفانل \d+ث، الرصيد \d+ث، الإعلانات الشغالة \d+ث، Meta Campaigns \d+ث، رسم \d+ث$/);
  assert.equal(todayRow(e, 'Chance 26', 2)[2], 650, 'جدول الأكاونتات اتحدث');
  assert.deepEqual([count.writeMetaCamps_, count.refreshBalances_, count.refreshTodayFunnel_, count.syncCatalog_ || 0], [1, 1, 1, 0], 'Meta Campaigns والرصيد والفانل، من غير الكتالوج');
  assert.ok(e.doc.REST_RUN, 'الباقي بدأ');
  assert.equal(e.triggers.filter(t => t.getHandlerFunction() === 'restStep').length, 1, 'وأول جزء بعد دقيقة');
  // الجزء التقيل (Actions و Analysis) بياخد وقته: لوحده في تشغيلة
  e.doc.REST_DUR = JSON.stringify({ 'Actions و Analysis': 200 });
  let n = 0;
  c.timeFor_ = ms => ms < 200000; // في وقت للخفيف، ومش في وقت لجزء طوله 200 ثانية جنب غيره
  c.timeLeft_ = () => true;
  c.restStep();
  const st = JSON.parse(e.doc.REST_RUN);
  const names = c.restStages_().map(s => s.name);
  assert.equal(names[st.i], 'Actions و Analysis', 'وقف قبل الجزء التقيل');
  assert.ok(count.writeClosing_ >= 1 && !count.writeAnalysisTab_, 'الخفاف اتعملوا، والتقيل لسه');
  assert.equal(e.triggers.filter(t => t.getHandlerFunction() === 'restStep').length, 1, 'والباقي بعد دقيقة');
  assert.match(c.getStatus_('REST'), /⏳ \d+ من \d+ — الجاي: Actions و Analysis/);
  c.restStep();
  assert.equal(count.writeAnalysisTab_, 1, 'التقيل لوحده في أول التشغيلة اللي بعدها');
  while (e.doc.REST_RUN && n++ < 10) c.restStep();
  assert.equal(e.doc.REST_RUN, undefined, 'خلص');
  assert.match(c.getStatus_('REST'), /✓ خلص في \d+ دقيقة — صرف النهارده والكتالوج \d+ث/);
  assert.equal(count.writeMetaCamps_, 1, 'الباقي مابيرسمش Meta Campaigns (السريع بيرسمها)');
  assert.ok(count.syncCatalog_ >= 1, 'الكتالوج في الباقي');
  assert.ok(!names.some(x => x === 'فانل النهارده' || x === 'NET SALES'), 'اللي في السريع مش في الباقي');
  assert.ok(JSON.parse(e.doc.REST_DUR)['Closing'] >= 0, 'وقت كل جزء محفوظ للمرة الجاية');
  // الساعة اللي بعدها: السريع بس (الباقي لسه مكملش 3 ساعات)
  e.doc.TODAY_TOP_AT = '0';
  c.fastTick();
  assert.equal(e.doc.REST_RUN, undefined, 'الباقي مش وقته');
  e.doc.REST_AT = String(Date.now() - 3 * 3600000);
  e.doc.TODAY_TOP_AT = '0';
  c.fastTick();
  assert.ok(e.doc.REST_RUN, 'عدّى 3 ساعات: الباقي بدأ تاني');
  // ⚡ اتداس من شوية: التريجر مابيعيدوش
  const at = e.doc.TODAY_TOP_AT, fast = c.getStatus_('FAST');
  c.fastTick();
  assert.equal(c.getStatus_('FAST'), fast);
  assert.equal(e.doc.TODAY_TOP_AT, at);
  // متوقف من المنيو: ولا حاجة
  c.pauseTriggers();
  assert.equal(e.doc.REST_RUN, undefined);
  assert.ok(!e.triggers.some(t => ['fastTick', 'restStep', 'fastRetry'].indexOf(t.getHandlerFunction()) >= 0));
});

test('المواعيد (1.122.0): السريع لما يلاقي جزء من الباقي شغال بيستنى، وبعدين بيجرّب تاني بعد 3 دقايق، والباقي بيسيبه يعدّي الأول', () => {
  const e = env(), c = e.c;
  c.setupAll();
  c.liveTick();
  e.doc.TODAY_TOP_AT = '0';
  e.doc.LIVE_AT = String(Date.now() - 30000); // جزء من الباقي شغال
  let waits = 0;
  c.Utilities.sleep = () => { waits++; };
  c.fastTick();
  assert.equal(waits, 9, 'استنى الأول');
  assert.ok(e.triggers.some(t => t.getHandlerFunction() === 'fastRetry'), 'وهيجرّب تاني');
  assert.ok(e.doc.FAST_PENDING);
  assert.match(c.getStatus_('FAST'), /⏳/);
  // الباقي بيسيبه يعدّي
  c.restBegin_();
  c.restStep();
  assert.equal(JSON.parse(e.doc.REST_RUN).i, 0, 'الباقي مااشتغلش');
  assert.ok(e.triggers.some(t => t.getHandlerFunction() === 'restStep'));
  // التحديث التاني خلص: المحاولة التانية بتشتغل
  delete e.doc.LIVE_AT;
  c.fastRetry();
  assert.match(c.getStatus_('FAST'), /✓ \d+ث/);
  assert.equal(e.doc.FAST_PENDING, undefined);
  assert.ok(!e.triggers.some(t => t.getHandlerFunction() === 'fastRetry'), 'تريجر المحاولة اتشال');
});

test('🔄 تحديث الباقي (1.122.0): بيعمل اللي يلحقه، والباقي بيكمل لوحده في الخلفية', () => {
  const e = env(), c = e.c;
  c.setupAll();
  c.liveTick();
  let budget = 3;
  c.timeFor_ = () => budget-- > 0;
  c.refreshNow();
  const msg = e.alerts.pop();
  assert.match(msg, /اتحدث جزء ✅، والباقي بيكمل لوحده في الخلفية/);
  assert.ok(e.doc.REST_RUN && e.triggers.some(t => t.getHandlerFunction() === 'restStep'));
  c.timeFor_ = () => true;
  c.refreshNow();
  assert.match(e.alerts.pop(), /^اتحدث الباقي كله ✅/);
  // جزء جوجل وقفه 3 مرات عند الـ 6 دقايق: بيتساب المرة دي، ومابيوقفش الباقي
  const st = c.restBegin_(); st.i = 1; st.starts = 3; c.restSave_(st);
  const skipped = c.restStages_()[1].name;
  c.restStep();
  assert.equal(e.doc.REST_RUN, undefined, 'كمل لآخره');
  assert.ok(c.getStatus_('REST').indexOf(skipped + ': اتقطع 3 مرات') >= 0);
  assert.equal(e.doc.REST_RUN, undefined);
});

test('مساحة الإعدادات المخفية (حد جوجل 500KB): أول ما تقرب بيتمسح اللي بيتعمل تاني لوحده، و ⚡ بيكمل لو كانت اتملت', () => {
  const e = env();
  e.c.setupAll();
  const big = 'x'.repeat(8000);
  for (let i = 0; i < 30; i++) e.doc['GS_Tab' + i] = big;               // ختم الرسم: بيتعمل تاني
  e.doc.MCAMP_CAT_KIND_N = '1'; e.doc.MCAMP_CAT_KIND_0 = big;            // أنواع الكتالوج: بتتقري تاني
  e.doc.MCAMP_CAT_KIND_1 = big; e.doc.MCAMP_CAT_KIND_2 = big;           // حتت زيادة عن _N
  for (let i = 0; i < 25; i++) e.doc['KEEP_' + i] = big;                 // حاجات مهمة: ماتتمسحش
  const r = e.c.propsGuard_(false);
  assert.ok(r.before > 380 * 1024 && r.total < 380 * 1024, r.before + ' → ' + r.total);
  assert.equal(e.doc.MCAMP_CAT_KIND_1, undefined, 'الحتت الزيادة');
  assert.ok(Object.keys(e.doc).every(k => !/^GS_Tab/.test(k)), 'الختم اتمسح');
  assert.equal(Object.keys(e.doc).filter(k => /^KEEP_/.test(k)).length, 25, 'الباقي زي ما هو');
  assert.match(e.doc.STATUS_PROPS, /KB من 500KB/);
  // ⚡ والمساحة مليانة: بيفضّي، ومابيعيدش في نفس التشغيلة (كانت بتعدي الـ 6 دقايق)، التحديث بيشتغل لوحده بعد دقيقة
  let n = 0;
  const real = e.c.fastRun_;
  e.c.fastRun_ = () => { n++; throw new Error('You have exceeded the property storage quota. Please remove some properties and try again.'); };
  e.doc.GS_Again = big;
  e.triggers.splice(0, e.triggers.length);
  try { e.c.quickRefresh(); } finally { e.c.fastRun_ = real; }
  assert.equal(n, 1);
  assert.equal(e.doc.GS_Again, undefined);
  assert.deepEqual(e.triggers.map(t => t.getHandlerFunction()), ['fastRetry']);
  assert.match(String(e.alerts[e.alerts.length - 1]), /هيشتغل تاني لوحده بعد دقيقة/);
  // لسه مليانة بحاجة تانية كبيرة متقسمة حتت (قراية من Meta): بتتمسح هي ويوم قرايتها، فتتقري تاني النهارده
  e.doc.MCAMP_LIFE_N = '2'; e.doc.MCAMP_LIFE_0 = big; e.doc.MCAMP_LIFE_1 = big; e.doc.MCAMP_LIFE_DAY = '2026-12-16';
  e.doc.TODAY_PICKS = '{"offers":[]}';
  e.c.propsGuard_(true);
  assert.deepEqual([e.doc.MCAMP_LIFE_N, e.doc.MCAMP_LIFE_0, e.doc.MCAMP_LIFE_DAY], [undefined, undefined, undefined]);
  assert.equal(e.doc.TODAY_PICKS, '{"offers":[]}', 'اختياراتك ماتتمسحش');
  // الرسالة فيها النسخة وأكبر حاجات في المساحة
  e.c.fastRun_ = () => { throw new Error('You have exceeded the property storage quota.'); };
  try { e.c.quickRefresh(); } finally { e.c.fastRun_ = real; }
  const last = String(e.alerts[e.alerts.length - 1]);
  assert.match(last, /نسخة الكود 1\.\d+\.\d+ — المساحة المخفية/);
  assert.match(last, /KEEP: \d+KB/);
});

test('ختم الرسم (GS_) في الكاش مش في الإعدادات المخفية: الرسم الكامل مابيزودش المساحة، والقديم بيتمسح', () => {
  const e = env();
  e.c.setupAll();
  e.doc.GS_Today_N = '1'; e.doc.GS_Today_0 = '{"old":1}';
  e.c.resetCaches_(); e.c.gridReset_('Today'); e.c.withLock_(() => e.c.writeToday_());
  assert.deepEqual(Object.keys(e.doc).filter(k => /^GS_/.test(k)), [], 'مفيش ختم في الإعدادات');
  const st = e.c.gridState_('Today');
  assert.ok(st && st.v.length > 10, 'الختم في الكاش');
  // الرسم اللي بعده بيلاقي الختم: مابيكتبش حاجة
  const td = e.ss.getSheetByName('Today'), g = e.c.todayGrid_();
  let wrote = 0;
  const real = td.getRange.bind(td);
  td.getRange = (...a) => { const rg = real(...a), sv = rg.setValues.bind(rg); rg.setValues = v => { wrote++; return sv(v); }; return rg; };
  e.c.resetCaches_(); e.c.withLock_(() => e.c.writeToday_());
  td.getRange = real;
  assert.ok(wrote < 5, 'من غير ما يكتب Today كله (' + wrote + ')');
});

test('الصورة كلها تحت Meta Campaigns: كسبان / خسران كل كامبين صرفت أكتر من 50 من أول الشهر لحد إمبارح، أعمدة حمرا وخضرا بنفس المقياس، وبتتحسب مرة في اليوم', () => {
  const probe = env(), today = probe.c.todayKey_(), d = n => probe.c.shiftKey_(today, -n), B = '(blank)', M = probe.c.econWindows_(today).M.to;
  const ad = (n, camp, adId, spend, name) => Object.assign(adRow(d(n), adId, spend), { campaign_id: camp, campaign_name: name || 'Lip Oil | ' + camp,
    adset_id: 'S' + camp, adset_name: 'Set ' + camp, ad_name: 'Ad ' + adId });
  const flow = (id, day, adId, items, total) => ['gid://shopify/Order/' + id, ' #' + id, ' N', B, total, ' ' + day + 'T10:00:00+03:00',
    B, B, B, B, B, 'facebook', 'x', adId, 'Facebook', items, '4655075'];
  const rows = [], orders = [], st = {};
  let oid = 1;
  // K3 كسبانة: صرف 30 في اليوم وأوردر بـ 400 كل يوم. K4 خسرانة: صرف 500 إمبارح من غير أوردرات.
  // K5 صرفت 40 بس (تحت الـ 50)، وكامبين المسجات: الاتنين مش في الصورة
  for (let n = 1; n <= 3; n++) { rows.push(ad(n, 'K3', '1200000000311', 30)); orders.push(flow(oid++, d(n), '1200000000311', 'Lip Oil x1', 400)); }
  rows.push(ad(1, 'K4', '1200000000411', 500), ad(1, 'K5', '1200000000511', 40), ad(1, 'K6', '1200000000611', 300, 'Messages | Lip Oil'));
  for (let i = 0; i < 25; i++) { const id = oid++; orders.push(flow(id, M, '1200000000311', 'Lip Oil x1', 400)); st[id] = i < 20 ? 'D' : 'R'; }
  const e = env({ orderHead: FLOW_HEAD.slice(0, 17), ads: { [A1]: rows }, orders,
    activeAds: { [A1]: ['1200000000311', '1200000000411'] }, stock: [['P1', 'V1', 'Lip Oil', 'Default Title', 'LO', 'lip-oil', 40, 300]] });
  e.c.orderStatus_ = id => (st[String(id).split('/').pop()] ? { code: st[String(id).split('/').pop()], revenue: null } : null);
  e.c.setupAll();
  const S = e.ss.getSheetByName('Settings'), setKey = (k, val) => S.getRange(S.getDataRange().getValues().findIndex(r => r[0] === k) + 1, 2).setValue(val);
  setKey('costs.shipping', '80'); setKey('costs.return_shipping', '40'); setKey('costs.packaging_piece', '20'); setKey('be.min_roas', '0'); e.c.resetCaches_();
  liveAll(e);
  e.ss.getSheetByName('تكلفة المنتجات').getRange(1, 1, 2, 9).setValues([
    ['المنتج', 'سعر البيع للقطعة', 'تكلفة القطعة (COGS)', 'مكسب القطعة', 'الهامش %', 'أوردرات نوفمبر', 'نسبة التسليم', 'أقصى تكلفة للأوردر لو المنتج لوحده', 'مصدر الرقم'],
    ['Lip Oil', 300, 150, 150, 0.5, 25, 0.8, 90, 'أوردرات نوفمبر']]);
  e.c.propSetBig_('MCAMP_PROFIT', ''); // اتحسبت قبل التكاليف: من الأول
  liveAll(e); liveAll(e);
  const sh = e.ss.getSheetByName('Meta Campaigns'), all = () => { const rg = sh.getDataRange(); return { v: rg.getValues(), f: rg.getFormulas() }; };
  let { v, f } = all();
  const top = v.findIndex(x => /^📊 الصورة كلها: كسبان \/ خسران كل كامبين صرفت أكتر من 50 جنيه/.test(String(x[0])));
  assert.ok(top > v.findIndex(x => String(x[4]).trim() === 'Lip Oil | K3'), 'تحت جداول الكامبينات');
  assert.deepEqual(v[top + 3].slice(0, 16), ['الحساب', '', '', '', 'الكامبين', 'كسبان / خسران (جنيه)', '◀ خسران', '', '', '', 'كسبان ▶', '', '', '', 'الصرف', 'أوردرات شوبيفاي']);
  // صف لكل كامبين، الأكتر خسارة فوق والأكتر كسب تحت، ومن غير K5 والمسجات
  const body = v.slice(top + 4).filter(x => x[4] !== '').map(x => [x[4], x[5], x[14]]);
  assert.deepEqual(body.map(x => x[0]), ['Lip Oil | K4', 'Lip Oil | K3']);
  assert.deepEqual([body[0][1], body[0][2], body[1][2]], [-500, 500, 90]);
  const k3 = body[1][1];
  assert.ok(k3 > 0, 'K3 كسبانة: ' + k3);
  // العمود: الخسارة شمال لليمين (rtl) بالأحمر، والكسب يمين بالأخضر، والاتنين بنفس الأقصى (500)
  assert.equal(f[top + 4][6], '=SPARKLINE(500,{"charttype","bar";"max",500;"color1","#c62842";"rtl",true})');
  assert.equal(f[top + 4][10], '');
  assert.equal(f[top + 5][10], '=SPARKLINE(' + k3 + ',{"charttype","bar";"max",500;"color1","#0b7a55"})');
  assert.match(String(v[top + 1][0]), /^كسبانين: 1 كامبين بـ \+/);
  assert.equal(v[top + 1][5], 'خسرانين: 1 كامبين بـ −500');
  // المؤشر في الآخر: صافي الكامبينات بعد نصيبها من الثابتة (مجموع «بعد الثابتة»)، وتحته صافي Closing لنفس الأيام
  const pch = JSON.parse(e.c.propGetBig_('MCAMP_PROFIT')), ind = v.findIndex(x => /^💰 صافي ربح الكامبينات دي بعد كل حاجة/.test(String(x[0])));
  assert.ok(ind > top + 5, 'تحت صفوف الكامبينات');
  assert.equal(v[ind][10], pch.rows.reduce((t, x) => t + x.post, 0));
  const net = pch.rows.reduce((t, x) => t + x.post, 0);
  assert.equal(v[top + 1][16], 'الصافي بعد المصاريف الثابتة: ' + (net > 0 ? '+' : net < 0 ? '−' : '') + Math.abs(net).toLocaleString('en-US'), 'جنب الصافي بعد الإعلانات');
  assert.ok(pch.rows.every(x => x.post <= x.v), 'بعد الثابتة مش أكتر من قبلها');
  assert.match(String(v[ind + 1][0]), /نصيب أوردرات الكامبينات دي من المصاريف الثابتة/);
  assert.match(String(v[ind + 2][0]), /^صافي الشركة كلها في Closing لنفس الأيام/);
  assert.equal(v[ind + 2][10], pch.closing);
  assert.equal(typeof pch.closing, 'number');
  // نفس رقم عمود كسبان / خسران لو B2 على الشهر ده (مفيش صرف ولا أوردرات النهارده)
  if (today.slice(8) !== '01') {
    sh.getRange('B2').setValue('الشهر ده');
    e.c.onEdit({ range: { getSheet: () => sh, getA1Notation: () => 'B2' } });
    const mv = sh.getDataRange().getValues();
    assert.equal(mv[mv.findIndex(x => String(x[4]).trim() === 'Lip Oil | K3')][16], k3);
  }
  // مرة في اليوم: الرسمة اللي بعدها بتاخد المتحسب النهارده زي ما هو
  const saved = JSON.parse(e.c.propGetBig_('MCAMP_PROFIT'));
  assert.equal(saved.day, today);
  saved.rows[0].v = -700;
  e.c.propSetBig_('MCAMP_PROFIT', JSON.stringify(saved));
  e.c.resetCaches_(); e.c.withLock_(() => e.c.writeMetaCamps_());
  ({ v } = all());
  assert.equal(v.slice(top).find(x => x[4] === 'Lip Oil | K4')[5], -700);
});

test('Today: تحديث من حساب جوجل مش مربوط بشوبيفاي مابيشيلش صفوف الكروت (الكروت كانت بتقعد على جدول الحسابات)', () => {
  const e = env();
  e.c.setupAll();
  e.user.SHOPIFY_TOKEN = 'x';
  const rows = e.c.todayCardRows_();
  assert.ok(rows > 0);
  delete e.user.SHOPIFY_TOKEN;
  assert.equal(e.c.todayCardRows_(), 0, 'من غير كروت اتعملت قبل كده: مفيش صفوف');
  e.doc.TODAY_CARD_CHARTS = JSON.stringify({ spend: 1, sessions: 2 });
  assert.equal(e.c.todayCardRows_(), rows, 'الكروت موجودة: الصفوف فاضلة مكانها');
  assert.match(e.doc.STATUS_SHOPIFY_USER, /مش مربوط بشوبيفاي/);
});
