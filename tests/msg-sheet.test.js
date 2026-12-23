/* شيت تتبع المسجات: الكود الجديد في msg-sheet/src على شيت وهمي و Meta وهمية. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { FakeSpreadsheet } = require('./fake-google');

const MOD_ID = '15sZE1_MONGOabmEpYzMcGITEYsBLIARYOad3Xy3so4M', FLOW_ID = '15rkiOnnON-nobcGxq1ct5tHnocrvS79f454xkQQg6Ys';
const ADS_ID = '1Atn6hJR0Hj97URPzy56kpZQMquLL2qS6b9Tpv9qmjiU';
const A1 = '1354948596094660', A2 = '1980884485605243';
const C1 = '23861079431450793', S1 = '23861220652650793', AD1 = '23861220652670793', AD2 = '23861220652660793';
const C2 = '23861257554290793', S2 = '23861257554300793', AD3 = '23861257554310793';
const C3 = '120250399209600297';
const MOD_HEAD = ['Date', 'Ref', 'Total', 'Platform', 'Source of Order', 'Moderation', 'final', 'difference', 'delivery staut', 'note', 'Ad. ID', 'كود الإعلان'];
const FLOW_HEAD = ['Order ID', 'Order Number', 'Customer Name', 'Total Price', 'Created At', 'Products', 'Source Name', 'Order Referrer'];

function builder() {
  const calls = [];
  const b = new Proxy({}, { get: (_, k) => (k === 'build' ? () => calls.slice() : (...a) => { calls.push([k, a]); return b; }) });
  return b;
}

function env(opt) {
  const doc = {}, user = { META_TOKEN: 'TOKEN' }, alerts = [], requests = [], toasts = [];
  const store = o => ({ getProperty: k => (k in o ? o[k] : null), setProperty: (k, v) => { o[k] = String(v); }, deleteProperty: k => { delete o[k]; } });
  const active = new FakeSpreadsheet('Messages');
  active.toast = m => { toasts.push(m); };
  const mod = new FakeSpreadsheet('new mod version', MOD_ID), flow = new FakeSpreadsheet('Shopify Orders', FLOW_ID);
  const ads = new FakeSpreadsheet('chance ads daily reporting', ADS_ID);
  const files = { [MOD_ID]: mod, [FLOW_ID]: flow };
  if (opt.status) files[ADS_ID] = ads;
  let c;
  const reply = url => {
    requests.push(url);
    const acc = (url.match(/act_(\d+)/) || [])[1], today = c.todayKey_();
    if (acc && (opt.deny || []).indexOf(acc) >= 0) return { error: { code: 200, message: '(#200) Ad account owner has NOT grant ads_management or ads_read permission' } };
    if (/\/insights\?/.test(url)) {
      const lvl = (url.match(/level=(\w+)/) || [])[1];
      return { data: (opt.raw || []).filter(r => r.acc === acc && (lvl === 'ad' ? r.ad : !r.ad)).map(r => ({
        date_start: r.date || today, campaign_id: r.c, adset_id: r.s, ad_id: r.ad, spend: String(r.spend),
        actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: String(r.msgs) }] })) };
    }
    if (/\/act_\d+\?/.test(url)) return { id: 'act_' + acc, name: (opt.accNames || {})[acc] || 'Account ' + acc };
    const list = (url.match(/act_\d+\/(campaigns|adsets|ads)\?/) || [])[1];
    if (list) return { data: ((opt.ent || {})[acc + '|' + list] || []) };
    const obj = (url.match(/\/v[\d.]+\/(\d+)\?/) || [])[1];
    if (obj && (opt.objects || {})[obj]) {
      const o = opt.objects[obj];
      return /metadata=1/.test(url) ? { id: obj, name: o.name, metadata: { type: o.type } } : o;
    }
    if (obj) return { error: { code: 100, message: 'Unsupported get request' } };
    return { id: 'me', name: 'Me' };
  };
  const response = url => { const body = reply(url); return { getResponseCode: () => (body.error ? 400 : 200), getContentText: () => JSON.stringify(body) }; };
  const triggers = [];
  c = load('msg-sheet', {
    SpreadsheetApp: {
      getActive: () => active,
      openById: id => { if (!files[id]) throw new Error('not found ' + id); return files[id]; },
      newDataValidation: builder,
      GroupControlTogglePosition: { BEFORE: 'BEFORE', AFTER: 'AFTER' },
      getUi: () => ({ alert: m => { alerts.push(m); } }),
    },
    PropertiesService: { getDocumentProperties: () => store(doc), getUserProperties: () => store(user) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    UrlFetchApp: { fetch: url => response(url) },
    Charts: { ChartType: { COLUMN: 'COLUMN', COMBO: 'COMBO' } },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(), deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: fn => { const b = { timeBased: () => b, everyHours: () => b, after: () => b, create: () => { const t = { getHandlerFunction: () => fn }; triggers.push(t); return t; } }; return b; },
    },
  });
  const today = c.todayKey_(), iso = (d, h) => d + 'T' + String(h).padStart(2, '0') + ':00:00Z';
  flow.addSheet('orders', [FLOW_HEAD].concat((opt.flow || []).map(f => ['gid://shopify/Order/' + f.ref, ' #' + f.ref, 'x', String(f.total), ' ' + iso(f.date || today, f.h || 10),
    ' ' + f.products, f.source || ' shopify_draft_order', f.referrer || '(blank)'])));
  if (opt.status) ads.addSheet('Order Status', [['Order ID', 'Created at', 'Updated at', 'Code', 'Revenue', 'Cross-sell', 'Units']]
    .concat(opt.status.map(x => ['gid://shopify/Order/' + x.ref, x.created || new Date().toISOString(), x.updated || new Date().toISOString(), x.code, x.revenue === undefined ? '' : x.revenue, '', 1])));
  const md = d => { const p = (d || today).split('-'); return Number(p[1]) + '/' + Number(p[2]) + '/' + p[0]; };
  mod.addSheet('Sheet1', [MOD_HEAD].concat((opt.mod || []).map(m => [md(m.date), m.ref, String(m.total || 500), m.platform || 'Messenger', m.source,
    (m.who || 'Radwa') + '-500', '500', '', m.status || 'on hold', '', m.ids || '', m.code || ''])));
  return { c, active, alerts, toasts, requests, triggers, today, user, doc, opt };
}

/* حساب مسجات فيه كامبينتين (واحدة طالعة النهارده) وحساب بيع فيه كامبين بتجيب مسجات. */
function base(extra) {
  return Object.assign({
    ent: {
      [A1 + '|campaigns']: [{ id: C1, name: 'Message camp Marshmallow puff lip blur | Messages | CBO', start_time: '2026-11-23T09:09:46+0200', effective_status: 'ACTIVE' },
        { id: C2, name: 'Sheglam Sunspell Freckle & Flush Pen | Messages | ABO', start_time: 'TODAY', effective_status: 'ACTIVE' },
        { id: '23860000000000001', name: 'Old idle | Messages', start_time: '2026-09-01T09:00:00+0200', effective_status: 'ACTIVE' }],
      [A1 + '|adsets']: [{ id: S1, name: 'Broad | Women | 18:65 | EG', campaign_id: C1, start_time: '2026-12-01T09:00:00+0200', effective_status: 'ACTIVE' },
        { id: S2, name: 'Broad', campaign_id: C2, start_time: 'TODAY', effective_status: 'ACTIVE' }],
      [A1 + '|ads']: [{ id: AD1, name: 'Reels | VoiceOver | M4', campaign_id: C1, adset_id: S1, created_time: '2026-12-01T09:00:00+0200', effective_status: 'ACTIVE' },
        { id: AD2, name: 'Reels | UGC | M5', campaign_id: C1, adset_id: S1, created_time: '2026-12-01T09:00:00+0200', effective_status: 'ACTIVE' },
        { id: AD3, name: 'Vid | Influencer review | Hajer | (SP1)', campaign_id: C2, adset_id: S2, created_time: 'TODAY', effective_status: 'ACTIVE' }],
      [A2 + '|campaigns']: [{ id: C3, name: 'Scaling | Catalog | Sheglam page | CBO', start_time: '2026-10-09T09:00:00+0200', effective_status: 'ACTIVE' }],
    },
    raw: [{ acc: A1, c: C1, s: S1, ad: AD1, spend: 100, msgs: 10 }, { acc: A1, c: C1, s: S1, ad: AD2, spend: 50, msgs: 5 },
      { acc: A1, c: C2, s: S2, ad: AD3, spend: 30, msgs: 3 }, { acc: A2, c: C3, spend: 200, msgs: 4 }],
    flow: [{ ref: '1001', products: 'Sheglam Marshmallow Puff Lip Blur Pen x1', total: 575, h: 9 },
      { ref: '1002', products: 'Sheglam Sunspell Freckle & Flush Pen x1', total: 650, h: 10 },
      { ref: '1003', products: 'Shein Muge Leen Lip Set 12 Pcs x1', total: 890, h: 11 },
      { ref: '1004', products: 'Sheglam Marshmallow Puff Lip Blur Pen x1', total: 575, h: 12, source: ' 4655075' },
      { ref: '1005', products: 'Sheglam Marshmallow Puff Lip Blur Pen x2', total: 1150, h: 13 }],
    mod: [{ ref: '1001', source: 'ad', code: 'M4' }, { ref: '1002', source: 'ad' }, { ref: '1003', source: 'Message from client' },
      { ref: '1005', source: 'ad', ids: AD1, status: 'cancell bef shipment' }, { ref: '1006', source: 'ad', ids: C3, total: 720 }],
  }, extra || {});
}
/* الحاجات اللي بتاريخ النهارده: TODAY في البيانات → تاريخ النهارده الحقيقي */
function withToday(opt, today) {
  const s = JSON.stringify(opt).replace(/"TODAY"/g, JSON.stringify(today + 'T08:00:00+0200'));
  return JSON.parse(s);
}
function run(opt) {
  const probe = env({});
  const e = env(withToday(opt, probe.today));
  e.c.msgSetup();
  return e;
}
const tabRows = (e, name, first) => {
  const sh = e.active.getSheetByName(name);
  return sh.getRange(first, 1, Math.max(1, sh.getLastRow() - first + 1), sh.getLastColumn()).getDisplayValues();
};

test('كود الإعلان من اسمه: (BB1) في الآخر أو آخر جزء بعد |', () => {
  const { c } = env({});
  assert.equal(c.adCode_('Vid | Influencer review | Hajerlayth | (BB3)'), 'BB3');
  assert.equal(c.adCode_('Vid | EGC | Support  (CS2)'), 'CS2');
  assert.equal(c.adCode_('Reels | VoiceOver | M4'), 'M4');
  assert.equal(c.adCode_('Broad | Women| 18:65 | EG'), '');
  assert.equal(c.adCode_('New video 2'), '');
  assert.equal(c.normCode_(' ad-001 '), 'AD001');
});

test('مصدر المودريتور: ad / Message from client / Site / follow up', () => {
  const { c } = env({});
  assert.equal(c.modSourceKind_('ad'), 'ad');
  assert.equal(c.modSourceKind_('Ad'), 'ad');
  assert.equal(c.modSourceKind_('Message from client'), 'Organic');
  assert.equal(c.modSourceKind_('msg basket'), 'Organic');
  assert.equal(c.modSourceKind_('Site'), 'Website');
  assert.equal(c.modSourceKind_('follow up'), 'Follow-up / Upsell');
  assert.equal(c.modSourceKind_('Upsell'), 'Follow-up / Upsell');
  assert.equal(c.modSourceKind_('mass flash sale'), 'Other');
});

test('البريك داون: النهارده وامبارح وآخر 3 و 7 و 14 يوم والشهر ده', () => {
  const { c } = env({});
  const p = x => Array.from(c.periodRange_(x, '2026-12-10'));
  assert.deepEqual(p('Today'), ['2026-12-10', '2026-12-10']);
  assert.deepEqual(p('Yesterday'), ['2026-12-09', '2026-12-09']);
  assert.deepEqual(p('Last 3 days'), ['2026-12-08', '2026-12-10']);
  assert.deepEqual(p('Last 7 days'), ['2026-12-04', '2026-12-10']);
  assert.deepEqual(p('Last 14 days'), ['2026-11-27', '2026-12-10']);
  assert.deepEqual(p('This month'), ['2026-12-01', '2026-12-10']);
});

test('كل أوردر مانيوال بيتنسب: بالكود، بالـ ID، بالأورجانيك، والإعلان من غير ID بيروح للمراجعة', () => {
  const e = run(base());
  const rows = tabRows(e, 'Manual Orders', 4), by = {};
  rows.forEach(r => { by[r[0]] = r; });
  assert.ok(!by['#1004'], 'أوردر الموقع مش مانيوال');
  assert.equal(by['#1001'][8], 'Msg campaign');
  assert.equal(by['#1001'][9], 'M4');
  assert.equal(by['#1001'][10], AD1, 'كود الإعلان بيجيب الـ Ad ID كامل من غير تقريب');
  assert.equal(by['#1001'][11], C1);
  assert.equal(by['#1002'][8], 'Pending review');
  assert.equal(by['#1002'][14], C2, 'الاقتراح: كامبين نفس المنتج');
  assert.equal(by['#1003'][8], 'Organic');
  assert.equal(by['#1005'][15], '1', 'الأوردر الملغي متعلم');
  assert.equal(by['#1006'][8], 'Conversion ad', 'ID كامبين بيع = إعلان كونفرجن');
  assert.equal(by['#1006'][11], C3);
  // المراجعة: أوردر 1002 بس، بالاقتراح HIGH
  const review = tabRows(e, 'Order Review', 6);
  assert.equal(review.length, 1);
  assert.equal(review[0][0], '#1002');
  assert.equal(review[0][8], 'HIGH');
  assert.match(review[0][7], /Sunspell/);
});

test('أوردر draft مش متسجل في شيت المودريتورز: بيروح للمراجعة ومعاه اقتراح', () => {
  const b = base();
  b.flow = b.flow.concat([{ ref: '1007', products: 'Sheglam Sunspell Freckle & Flush Pen x1', total: 650, h: 14 }]);
  const e = run(b);
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1007'][8], 'Not in mod sheet');
  assert.equal(by['#1007'][14], C2, 'الاقتراح محفوظ في العمود المخفي');
  const review = tabRows(e, 'Order Review', 6), r = review.find(x => x[0] === '#1007');
  assert.ok(r, 'الأوردر ظاهر في Order Review');
  assert.equal(r[6], 'مش متسجل في شيت المودريتورز');
  assert.match(r[7], /Sunspell/);
  assert.equal(review.length, 2);
});

test('تاب الكامبينات: الكامبين الطالعة النهارده صفرا و NEW، والأد سيتس والإعلانات تحت +', () => {
  const e = run(base());
  const sh = e.active.getSheetByName('Msg Campaigns'), rows = tabRows(e, 'Msg Campaigns', 1);
  const at = name => rows.findIndex(r => r[1].indexOf(name) >= 0) + 1;
  const sun = at('Sunspell'), marsh = at('Marshmallow');
  assert.match(rows[sun - 1][1], /NEW$/);
  assert.equal(sh.attr(sun, 2).bg, '#fff2cc');
  assert.doesNotMatch(rows[marsh - 1][1], /NEW/);
  assert.notEqual(sh.attr(marsh, 2).bg, '#fff2cc');
  assert.equal(rows[marsh - 1][3], C1);
  assert.equal(rows[marsh - 1][10], '1', 'أوردر 1001 بس: 1005 ملغي');
  assert.equal(rows[sun - 1][11], '1', 'أوردر 1002 مستني مراجعة على Sunspell');
  // تحت Marshmallow: الأد سيت (عمق 1) وتحته الإعلانات (عمق 2)
  assert.equal(sh.getRowGroupDepth(marsh), 0);
  assert.equal(sh.getRowGroupDepth(marsh + 1), 1);
  assert.match(rows[marsh][1], /Broad \| Women/);
  assert.equal(rows[marsh][3], S1);
  assert.equal(sh.getRowGroupDepth(marsh + 2), 2);
  assert.equal(rows[marsh + 1][0], 'M4');
  assert.equal(rows[marsh + 1][3], AD1);
  assert.equal(sh.groupControl, 'BEFORE');
  // الكامبين الـ ACTIVE اللي ماصرفتش مش في الجدول
  assert.equal(at('Old idle'), 0);
  assert.ok(rows.some(r => /1 كامبين تانية حالتها ACTIVE/.test(r[0])));
  // كامبين البيع في جدول الكونفرجن بأوردرها
  const conv = at('Scaling | Catalog');
  assert.equal(rows[conv - 1][10], '1');
});

test('تغيير الفترة بيرسم تاب الكامبينات تاني: امبارح مفيش صرف، فكامبينات الشهر تحت بأرقام الشهر', () => {
  const e = run(base());
  const sh = e.active.getSheetByName('Msg Campaigns');
  sh.getRange(2, 2).setValue('Yesterday');
  e.c.onEdit({ range: sh.getRange(2, 2) });
  const rows = tabRows(e, 'Msg Campaigns', 1);
  assert.equal(rows[1][1], 'Yesterday');
  assert.ok(!rows.some(r => /TOTAL — 0 campaigns/.test(r[1])), 'مفيش توتال فاضي للفترة');
  const head = rows.findIndex(r => /صرفت الشهر ده ومصرفتش في Yesterday/.test(r[0]));
  assert.ok(head > 0, 'عنوان كامبينات الشهر ظاهر');
  const marsh = rows.findIndex(r => r[1].indexOf('Message camp Marshmallow') === 0);
  assert.ok(marsh > head);
  assert.equal(rows[marsh][7], '150', 'صرف الشهر');
  assert.equal(rows[marsh][10], '1', 'أوردرات الشهر');
  assert.ok(rows.some(r => /TOTAL — 2 campaigns {2}\(This month\)/.test(r[1])));
  assert.equal(rows.findIndex(r => /Old idle/.test(r[1])), -1);
});

test('كل كامبين صرفت الشهر ده ظاهرة حتى لو الفترة النهارده، وحتى لو Meta مش راجعة بيها في الليستة', () => {
  const probe = env({}), m0 = probe.c.monthStart_(probe.today);
  if (m0 === probe.today) return; // أول يوم في الشهر: مفيش يوم قبله في نفس الشهر
  const b = base();
  b.ent[A1 + '|campaigns'] = b.ent[A1 + '|campaigns'].concat([{ id: '23861036536370793', name: 'SHEGLAM Pore No More Primer | Testing | Messages', start_time: '2026-11-19T09:00:00+0200', effective_status: 'PAUSED' }]);
  b.raw = b.raw.concat([{ acc: A1, c: '23861036536370793', s: '23861036536370794', ad: '23861036536370795', spend: 400, msgs: 20, date: m0 },
    { acc: A1, c: '23861000000000009', s: '23861000000000010', ad: '23861000000000011', spend: 90, msgs: 9, date: m0 }]);
  const e = run(b);
  const sh = e.active.getSheetByName('Msg Campaigns');
  sh.getRange(2, 2).setValue('Today');
  e.c.onEdit({ range: sh.getRange(2, 2) });
  const rows = tabRows(e, 'Msg Campaigns', 1);
  const head = rows.findIndex(r => /صرفت الشهر ده ومصرفتش في Today/.test(r[0]));
  const pore = rows.findIndex(r => r[1].indexOf('SHEGLAM Pore') === 0), gone = rows.findIndex(r => r[1].indexOf('23861000000000009') === 0);
  const marsh = rows.findIndex(r => r[1].indexOf('Message camp Marshmallow') === 0);
  assert.ok(marsh > 0 && marsh < head, 'اللي صرفت النهارده فوق');
  assert.ok(pore > head, 'الواقفة تحت');
  assert.equal(rows[pore][7], '400');
  assert.equal(rows[pore][17], 'PAUSED');
  assert.ok(gone > head, 'كامبين ليها صرف ومش في ليستة Meta');
  assert.match(rows[gone][1], /متأرشفة أو ممسوحة/);
  assert.equal(rows[gone][7], '90');
  assert.ok(rows.some(r => /TOTAL — 2 campaigns {2}\(Today\)/.test(r[1])));
  assert.ok(rows.some(r => /TOTAL — 2 campaigns {2}\(This month\)/.test(r[1]) && r[7] === '490'));
  // الشهر ده: كلهم في جدول واحد
  sh.getRange(2, 2).setValue('This month');
  e.c.onEdit({ range: sh.getRange(2, 2) });
  const all = tabRows(e, 'Msg Campaigns', 1);
  assert.equal(all.findIndex(r => /صرفت الشهر ده ومصرفتش/.test(r[0])), -1);
  assert.ok(all.some(r => /TOTAL — 4 campaigns {2}\(This month\)/.test(r[1]) && r[7] === '670'));
});

test('✅ في Order Review بيتحفظ والأوردر بيتنسب للكامبين المقترحة', () => {
  const e = run(base());
  const sh = e.active.getSheetByName('Order Review');
  sh.getRange(6, 10).setValue('✅');
  e.c.msgQuickNow(); // ⚡ (1.3.0): مراجعات Order Review في التحديث السريع
  const log = e.active.getSheetByName('Review Log').getRange(2, 1, 1, 4).getDisplayValues()[0];
  assert.equal(log[0], '1002');
  assert.equal(log[3], C2);
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1002'][8], 'Msg campaign');
  assert.equal(by['#1002'][11], C2);
  assert.match(tabRows(e, 'Order Review', 6)[0][0], /مفيش أوردرات مستنية/);
});

test('❌ + مصدر تاني من القايمة (Organic أو كامبين تانية)', () => {
  const e = run(base({ mod: base().mod.concat([{ ref: '1007', source: 'ad' }]), flow: base().flow.concat([{ ref: '1007', products: 'Concealer x1', total: 300, h: 14 }]) }));
  const sh = e.active.getSheetByName('Order Review'), rows = tabRows(e, 'Order Review', 6);
  const r1007 = rows.findIndex(r => r[0] === '#1007') + 6, r1002 = rows.findIndex(r => r[0] === '#1002') + 6;
  sh.getRange(r1007, 10).setValue('❌'); sh.getRange(r1007, 11).setValue('Organic');
  sh.getRange(r1002, 10).setValue('❌'); sh.getRange(r1002, 11).setValue('Message camp Marshmallow puff lip blur | Messages | CBO  ·  ' + C1);
  e.c.msgQuickNow(); // ⚡ (1.3.0): مراجعات Order Review في التحديث السريع
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1007'][8], 'Organic');
  assert.equal(by['#1002'][11], C1);
});

test('ID مش في حساب المسجات: بيتسأل من Meta مرة واحدة ويتحفظ في ID Map', () => {
  const AD9 = '120251700582500299', C9 = '120251700582500297';
  const e = run(base({ mod: base().mod.concat([{ ref: '1008', source: 'ad', ids: AD9 }]), flow: base().flow.concat([{ ref: '1008', products: 'Powder Balm x1', total: 720 }]),
    objects: { [AD9]: { type: 'ad', name: 'Powder | Video 1', campaign_id: C9, adset_id: '120251700582500298', account_id: A2 } } }));
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1008'][8], 'Conversion ad');
  assert.equal(by['#1008'][11], C9);
  assert.equal(by['#1008'][10], AD9);
  const asked = e.requests.filter(u => u.indexOf('/' + AD9 + '?') >= 0).length;
  e.c.msgUpdateNow();
  assert.equal(e.requests.filter(u => u.indexOf('/' + AD9 + '?') >= 0).length, asked, 'المرة التانية من ID Map');
});

test('البلان: الأرقام الفعلية للكامبين المربوطة، والميزانية والصرف', () => {
  const e = run(base());
  const sh = e.active.getSheetByName('Monthly Plan');
  sh.getRange(5, 3).setValue(31000);
  sh.getRange(16, 2).setValue('Marshmallow');
  sh.getRange(16, 6).setValue('Message camp Marshmallow puff lip blur | Messages | CBO  ·  ' + C1);
  e.c.msgUpdateNow();
  const row = sh.getRange(16, 7, 1, 4).getValues()[0];
  assert.equal(row[0], 150);
  assert.equal(row[1], 10);
  assert.equal(row[2], 1);
  assert.equal(row[3], 150);
  assert.equal(sh.getRange(6, 3).getValue(), 180, 'صرف حسابات المسجات بس');
  assert.equal(sh.getRange(5, 9).getValue(), 1000);
  assert.equal(sh.getRange(16, 2).getValue(), 'Marshmallow', 'اللي اتكتب بإيد مااتمسحش');
});

test('التحليل: ترتيب الكامبينات بالـ ID وأحسن كود ورسمتين', () => {
  const e = run(base());
  const sh = e.active.getSheetByName('Msg Analysis'), rows = tabRows(e, 'Msg Analysis', 1);
  const m = rows.find(r => /Marshmallow/.test(r[0]));
  assert.equal(m[1], C1);
  assert.equal(m[2], 'M4');
  assert.equal(sh.getCharts().length, 2);
});

test('الإعداد: التريجر كل ساعة مرة واحدة بس', () => {
  const e = run(base());
  e.c.msgSetup();
  assert.equal(e.triggers.filter(t => t.getHandlerFunction() === 'msgHourly').length, 1);
});

test('شيت مش متشاف: الباقي بيكمل والرسالة بتقول إيه اللي وقع', () => {
  const e = run(base());
  const set = e.active.getSheetByName('Settings'), rows = set.getRange(2, 1, set.getLastRow() - 1, 1).getValues().map(r => r[0]);
  set.getRange(rows.indexOf('mod.sheet_url') + 2, 2).setValue('https://docs.google.com/spreadsheets/d/NOPE_NOPE_NOPE_NOPE_NOPE_1/edit');
  const res = e.c.runUpdate_();
  assert.match(res, /✗ الأوردرات/);
  assert.match(res, /✓ التابات اتحدثت/);
});

test('أوردر Draft من فورم الـ COD (ليه Order Referrer ومش في شيت المودريتورز) مش مانيوال', () => {
  const b = base();
  b.flow = b.flow.concat([{ ref: '1008', products: 'Sheglam Marshmallow Puff Lip Blur Pen x1', total: 575, h: 14, referrer: 'Instagram' },
    { ref: '1009', products: 'Sheglam Sunspell Freckle & Flush Pen x1', total: 650, h: 15, referrer: 'Facebook' }]);
  b.mod = b.mod.concat([{ ref: '1009', source: 'ad', code: 'SP1' }]);
  const e = run(b);
  const refs = tabRows(e, 'Manual Orders', 4).map(r => r[0]);
  assert.ok(refs.indexOf('#1008') < 0, 'أوردر الفورم مش في الأوردرات المانيوال');
  assert.ok(refs.indexOf('#1009') >= 0, 'المودريتورز سجلوه: يبقى مانيوال حتى لو ليه Referrer');
  assert.ok(!tabRows(e, 'Order Review', 6).some(r => r[0] === '#1008'));
  assert.match(tabRows(e, 'Msg Campaigns', 1)[2][0], /1 أوردر موقع من فورم الـ COD اتشالوا/);
  assert.equal(e.alerts.length, 0, 'مفيش alert بيوقف التحديث لحد ما حد يدوس OK');
  assert.match(e.toasts.join('\n'), /التحديث/);
});

test('حالة الأوردر من شوبيفاي (شيت الإعلانات): المتسلم ورؤاس الأوردرات ورؤاس المتسلم، والملغي في شوبيفاي مش محسوب', () => {
  const b = base({ status: [{ ref: '1001', code: 'D', revenue: 700 }, { ref: '1002', code: 'C' }, { ref: '1003', code: 'S' }, { ref: '1005', code: 'P' }] });
  const e = run(b);
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1001'][2], 'Delivered');
  assert.equal(by['#1002'][2], 'Cancelled');
  assert.equal(by['#1002'][15], '1', 'اتلغى في شوبيفاي');
  assert.equal(by['#1005'][2], 'Not shipped');
  assert.equal(by['#1005'][15], '', 'شوبيفاي بيقول لسه ماتشحنش: مش ملغي حتى لو المودريتور كاتب cancel');
  assert.equal(by['#1001'][19], '1');
  assert.equal(by['#1001'][20], '700', 'المتسلم بالإجمالي بعد التعديل');
  assert.ok(!tabRows(e, 'Order Review', 6).some(r => r[0] === '#1002'), 'الملغي مش محتاج مراجعة');
  const rows = tabRows(e, 'Msg Campaigns', 1), m = rows.find(r => r[1].indexOf('Message camp Marshmallow') === 0);
  const head = rows.find(r => r[0] === 'Ad Code');
  assert.deepEqual(head.slice(14, 18), ['ROAS (orders)', 'Delivered', 'Delivered ROAS', 'Status']);
  assert.equal(m[10], '2', '1001 و 1005 (1005 مش ملغي في شوبيفاي)');
  assert.ok(Math.abs(Number(m[14]) - (575 + 1150) / 150) < 0.01, 'رؤاس الأوردرات اللي جات كلها');
  assert.equal(m[15], '1');
  assert.ok(Math.abs(Number(m[16]) - 700 / 150) < 0.01, 'رؤاس المتسلم بس');
  assert.match(rows[2][0], /حالة الأوردرات من شوبيفاي: 4 من 4/);
  assert.equal(e.active.getSheetByName('Msg Campaigns').attr(3, 1).bg, '#d9ead3', 'كله تمام: أخضر');
});

test('شيت الإعلانات مش متشاف: الإلغاء من المودريتورز، والسطر التالت أحمر وبيقول السبب', () => {
  const e = run(base());
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1005'][15], '1', 'الإلغاء من شيت المودريتورز زي الأول');
  const rows = tabRows(e, 'Msg Campaigns', 1);
  assert.match(rows[2][0], /✗ حالة الأوردرات من شوبيفاي/);
  assert.equal(e.active.getSheetByName('Msg Campaigns').attr(3, 1).bg, '#f4cccc');
});

test('أوردر مش في شوبيفاي وعدى عليه يومين وشيت الإعلانات شغال: اتمسح، مش محسوب', () => {
  const probe = env({}), old = probe.c.shiftKey_(probe.today, -3);
  const b = base({ status: [{ ref: '1001', code: 'D' }] });
  b.flow = b.flow.concat([{ ref: '1010', products: 'Sheglam Marshmallow Puff Lip Blur Pen x1', total: 575, date: old }]);
  b.mod = b.mod.concat([{ ref: '1010', source: 'ad', code: 'M4', date: old }]);
  const e = run(b);
  const by = {};
  tabRows(e, 'Manual Orders', 4).forEach(r => { by[r[0]] = r; });
  assert.equal(by['#1010'][2], 'Deleted in Shopify');
  assert.equal(by['#1010'][15], '1');
  assert.equal(by['#1002'][15], '', 'أوردر النهارده مش في التاب لسه: مش ممسوح');
});

test('مصدر المودريتور "sit" = Website', () => {
  const { c } = env({});
  assert.equal(c.modSourceKind_('sit'), 'Website');
  assert.equal(c.modSourceKind_('Message From'), 'Organic');
});

test('الإعداد بيحط لينك شيت الإعلانات في Settings لوحده', () => {
  const e = run(base());
  const st = tabRows(e, 'Settings', 2), row = st.find(r => r[0] === 'ads.sheet_url');
  assert.match(row[1], /1Atn6hJR0Hj97URPzy56kpZQMquLL2qS6b9Tpv9qmjiU/);
});

test('المواعيد (1.3.0): كل ساعة السريع (Meta آخر 3 أيام والأوردرات و Msg Campaigns)، وكل 3 ساعات الباقي (Meta 35 يوم مرة في اليوم و Monthly Plan و Msg Analysis) على أجزاء', () => {
  const e = run(base()), c = e.c;
  const count = {}, spy = name => { const f = c[name]; c[name] = function () { count[name] = (count[name] || 0) + 1; return f.apply(this, arguments); }; };
  ['renderCampaigns_', 'renderPlan_', 'renderAnalysis_', 'renderReview_', 'renderOrders_', 'readFlow_'].forEach(spy);
  // ساعة: السريع بس، والباقي لسه مكملش 3 ساعات من الإعداد
  e.doc.MSG_FAST_AT = '0';
  e.requests.length = 0;
  c.msgHourly();
  assert.deepEqual([count.renderCampaigns_, count.renderOrders_, count.renderReview_, count.renderPlan_ || 0, count.renderAnalysis_ || 0], [1, 1, 1, 0, 0]);
  const insights = e.requests.filter(u => /\/insights\?/.test(u));
  assert.ok(insights.length && insights.every(u => u.indexOf(encodeURIComponent(c.shiftKey_(c.todayKey_(), -2))) >= 0), 'Meta آخر 3 أيام بس');
  assert.ok(e.requests.some(u => /act_508335131173392\/campaigns/.test(u)), 'من 1.3.3 أسامي كامبينات حسابات البيع في السريع كمان (جدول الكونفرجن)');
  assert.ok(e.requests.some(u => /\/ads\?/.test(u)), 'إعلانات حساب المسجات (الكود والحالة) في السريع');
  assert.equal(e.doc.MSG_REST_RUN, undefined);
  assert.match(c.getStatus_('NOTES'), /^⚡ السريع:\n/, 'السطر التالت فيه السريع والباقي');
  // ⚡ اتداس من شوية: الساعة مابتعيدوش
  c.msgHourly();
  assert.equal(count.renderCampaigns_, 1);
  // عدّى 3 ساعات: الباقي بيبدأ بعد السريع بدقيقة، على أجزاء
  e.doc.MSG_FAST_AT = '0'; e.doc.MSG_REST_AT = String(Date.now() - 3 * 3600000); delete e.doc.META_FULL_DAY;
  c.msgHourly();
  assert.ok(e.doc.MSG_REST_RUN && e.triggers.some(t => t.getHandlerFunction() === 'msgRestStep'), 'الباقي بدأ');
  e.doc.MSG_REST_DUR = JSON.stringify({ 'Monthly Plan': 300 }); // جزء تقيل: لوحده
  e.requests.length = 0;
  c.msgRestStep();
  assert.ok(e.requests.some(u => /\/insights\?/.test(u) && u.indexOf(encodeURIComponent(c.shiftKey_(c.todayKey_(), -34))) >= 0), 'Meta 35 يوم (أول مرة في اليوم)');
  assert.ok(e.requests.some(u => /act_508335131173392\/campaigns/.test(u)), 'وكامبينات حسابات البيع');
  assert.equal(JSON.parse(e.doc.MSG_REST_RUN).i, 1, 'وقف قبل الجزء التقيل');
  assert.match(c.getStatus_('NOTES'), /🔄 الباقي:\n[\s\S]*⏳ 1 من 3، الجاي: Monthly Plan، Msg Analysis/);
  c.msgRestStep();
  assert.equal(count.renderPlan_, 1, 'التقيل لوحده');
  c.msgRestStep();
  assert.equal(count.renderAnalysis_, 1);
  assert.equal(e.doc.MSG_REST_RUN, undefined, 'خلص');
  assert.match(c.getStatus_('NOTES'), /خلص في \d+ دقيقة: Meta \d+ث، Monthly Plan \d+ث، Msg Analysis \d+ث/);
  // 🔄 تاني في نفس اليوم: Meta مابتتقراش 35 يوم تاني، كامبينات حسابات البيع بس
  e.requests.length = 0;
  c.msgUpdateNow();
  assert.ok(!e.requests.some(u => /\/insights\?/.test(u)), 'السريع قرا آخر 3 أيام، والـ 35 يوم اتقروا النهارده');
  assert.ok(e.requests.some(u => /act_508335131173392\/campaigns/.test(u)));
  assert.equal(count.readFlow_, 2, 'الباقي مابيقراش الأوردرات تاني');
});

test('المواعيد (1.3.0): السريع لما يلاقي الباقي شغال بيجرّب تاني بعد 3 دقايق، والباقي بيسيبه يعدّي الأول', () => {
  const e = run(base()), c = e.c;
  let locked = true;
  c.LockService.getScriptLock = () => ({ tryLock: () => !locked, releaseLock: () => {} });
  e.doc.MSG_FAST_AT = '0';
  c.msgHourly();
  assert.ok(e.triggers.some(t => t.getHandlerFunction() === 'msgFastRetry'));
  assert.ok(e.doc.MSG_FAST_PENDING);
  c.msgRestBegin_();
  locked = false;
  c.msgRestStep();
  assert.equal(JSON.parse(e.doc.MSG_REST_RUN).i, 0, 'الباقي استنى');
  c.msgFastRetry();
  assert.ok(Date.now() - Number(e.doc.MSG_FAST_AT) < 60000, 'السريع اشتغل');
  assert.equal(e.doc.MSG_FAST_PENDING, undefined);
  assert.ok(!e.triggers.some(t => t.getHandlerFunction() === 'msgFastRetry'));
});

test('حسابات البيع اللي الشيت قلبها رقم كبير (5.08e+77) بترجع ليستة، وكامبينات الكونفرجن اللي جابت مسجات بتظهر (1.3.1)', () => {
  const e = run(base());
  const set = e.active.getSheetByName('Settings');
  const rows = set.getRange(2, 1, set.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = rows.indexOf('meta.sales_accounts') + 2, j = rows.indexOf('meta.msg_accounts') + 2;
  set.getRange(i, 2).setValue(5.08335131173392e+77);
  set.getRange(j, 2).setValue(Number(A1));
  e.c.msgQuickNow();
  assert.match(String(set.getRange(i, 2).getValue()), /^508335131173392,/);
  assert.equal(String(set.getRange(j, 2).getValue()), A1, 'حساب واحد بيفضل زي ما هو');
  assert.ok(e.c.salesAccounts_().indexOf(A2) >= 0);
});

test('NOT REVIEWED بيعد أوردرات الفترة اللي في B2 بس، زي باقي الكروت (1.3.1)', () => {
  const e = run(base());
  const sh = e.active.getSheetByName('Msg Campaigns');
  const card = () => { const r = tabRows(e, 'Msg Campaigns', 4); const k = r[0].indexOf('NOT REVIEWED'); return Number(r[1][k] || 0); };
  sh.getRange(2, 2).setValue('This month'); e.c.onEdit({ range: sh.getRange(2, 2) });
  const month = card();
  sh.getRange(2, 2).setValue('Yesterday'); e.c.onEdit({ range: sh.getRange(2, 2) });
  const orders = e.c.readOrdersTab_(), y = e.c.shiftKey_(e.c.todayKey_(), -1);
  assert.equal(card(), orders.filter(o => e.c.needsReview_(o) && o.key === y).length);
  assert.ok(card() <= month);
});

test('حسابات Settings اللي اتقلبت نص رقم (1.35495E+15 و 508,335,131,...) بترجع صح، والحساب السليم بيفضل (1.3.2)', () => {
  const e = run(base());
  const set = e.active.getSheetByName('Settings');
  const rows = set.getRange(2, 1, set.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = rows.indexOf('meta.sales_accounts') + 2, j = rows.indexOf('meta.msg_accounts') + 2;
  set.getRange(i, 2).setValue('508,335,131,173,392,000,000,000,000,000');
  set.getRange(j, 2).setValue('1.35495E+15');
  e.c.msgQuickNow();
  assert.match(String(set.getRange(i, 2).getValue()), /^508335131173392,299886782679777/);
  assert.equal(String(set.getRange(j, 2).getValue()), A1);
  set.getRange(j, 2).setValue(A1 + ', 1980884485605243');
  e.c.msgQuickNow();
  assert.equal(String(set.getRange(j, 2).getValue()), A1 + ', 1980884485605243', 'ليستة سليمة مابتتغيرش');
});

test('كامبين واقفة صرفها النهارده صفر وجابت مسجات من إعلانات قديمة مش فوق مع اللي صرفت، بتنزل تحت ⏸ بأرقام الشهر (1.3.3)', () => {
  const probe = env({}), m0 = probe.c.monthStart_(probe.today);
  if (m0 === probe.today) return;
  const b = base();
  b.ent[A1 + '|campaigns'] = b.ent[A1 + '|campaigns'].concat([{ id: '23861316037080793', name: '-SHEGLAM Butter Glow | Messages | ABO', start_time: '2026-12-17T09:00:00+0200', effective_status: 'PAUSED' }]);
  b.raw = b.raw.concat([{ acc: A1, c: '23861316037080793', s: '23861316037090793', ad: '23861316144170793', spend: 0, msgs: 2 },
    { acc: A1, c: '23861316037080793', s: '23861316037090793', ad: '23861316144170793', spend: 300, msgs: 40, date: m0 }]);
  const e = run(b);
  const sh = e.active.getSheetByName('Msg Campaigns');
  sh.getRange(2, 2).setValue('Today'); e.c.onEdit({ range: sh.getRange(2, 2) });
  const rows = tabRows(e, 'Msg Campaigns', 1);
  const head = rows.findIndex(r => /⏸ كامبينات صرفت الشهر ده ومصرفتش في Today/.test(r[0]));
  const bg = rows.findIndex(r => r[1].indexOf('-SHEGLAM Butter Glow') === 0);
  assert.ok(head > 0 && bg > head, 'تحت ⏸ مش فوق');
  assert.equal(rows[bg][17], 'PAUSED');
  assert.ok(rows.some(r => /TOTAL — 2 campaigns {2}\(Today\)/.test(r[1])), 'فوق: اللي صرفوا النهارده بس');
});

test('جدول الكونفرجن: كامبين حساب بيع جابت مسجات بتظهر حتى لو اسمها لسه ماتقراش، وبالاسم بعد القراية (1.3.3)', () => {
  const b = base();
  b.raw = b.raw.concat([{ acc: A2, c: '120251725408280297', spend: 900, msgs: 12 }]);
  const e = run(b);
  let rows = tabRows(e, 'Msg Campaigns', 1);
  const at = rows.findIndex(r => /CONVERSION ADS THAT ALSO BRING MESSAGES/.test(r[0]));
  const conv = rows.slice(at).filter(r => r[3] === C3 || r[3] === '120251725408280297');
  assert.equal(conv.length, 2, 'الاتنين في الجدول');
  assert.match(conv.find(r => r[3] === '120251725408280297')[1], /الاسم بيتقري في التحديث الجاي/);
  e.opt.ent[A2 + '|campaigns'] = e.opt.ent[A2 + '|campaigns'].concat([{ id: '120251725408280297', name: 'DPA - Ad Scale | Catalog | ABO', start_time: '2026-12-08T09:00:00+0200', effective_status: 'ACTIVE' }]);
  e.c.msgQuickNow();
  rows = tabRows(e, 'Msg Campaigns', 1);
  assert.ok(rows.some(r => r[1] === 'DPA - Ad Scale | Catalog | ABO' && r[8] === '12'), 'الاسم من السريع');
  assert.ok(rows.some(r => /TOTAL — conversion ads/.test(r[1]) && r[8] === '16'));
});

test('حساب Meta رافضة (code 200) مابيوقفش الباقي: أرقامه القديمة بتفضل، والسطر التالت فيه ⚠️ برقم الحساب (1.3.3)', () => {
  const e = run(base());
  const before = e.c.metaData_().raw.filter(r => r.account === A2).length;
  assert.ok(before > 0);
  e.opt.deny = [A2];
  e.opt.raw = e.opt.raw.map(r => (r.acc === A1 ? Object.assign({}, r, { spend: r.spend + 1 }) : r));
  e.c.msgQuickNow();
  const md = e.c.metaData_();
  assert.equal(md.raw.filter(r => r.account === A2).length, before, 'أرقام الحساب المرفوض زي ما هي');
  assert.ok(md.raw.some(r => r.account === A1 && r.spend === 101), 'باقي الحسابات اتقرت');
  assert.ok(md.ent.some(e2 => e2.id === C3), 'كامبينات الحساب المرفوض فضلت');
  const notes = e.c.getStatus_('NOTES');
  assert.match(notes, /⚠️ Meta/);
  assert.match(notes, new RegExp('حساب ' + A2 + ': التوكن مالوش صلاحية'));
  assert.doesNotMatch(notes, /✗ Meta/);
});

test('لما حسابات Settings تتغير أو تتصلح، السريع بيقرا الـ 35 يوم تاني (1.3.3)', () => {
  const e = run(base()), c = e.c;
  e.requests.length = 0;
  c.msgQuickNow();
  const d34 = encodeURIComponent(c.shiftKey_(c.todayKey_(), -34));
  assert.ok(!e.requests.some(u => /\/insights\?/.test(u) && u.indexOf(d34) >= 0), 'من غير تغيير: آخر 3 أيام');
  const set = e.active.getSheetByName('Settings');
  const keys = set.getRange(2, 1, set.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  set.getRange(keys.indexOf('meta.sales_accounts') + 2, 2).setValue(A2 + ',1443770363884823');
  e.requests.length = 0;
  c.msgQuickNow();
  assert.ok(e.requests.some(u => /act_1443770363884823\/insights\?/.test(u) && u.indexOf(d34) >= 0), 'الحساب الجديد اتقرا 35 يوم');
});

test('Msg Campaigns (1.4.0): اسم الأد أكاونت جنب اسم الكامبين، و End Date جنب Start Date (من Meta، أو آخر أد سيت، أو Ongoing)', () => {
  const b = base({ accNames: { [A1]: 'Chance 26', [A2]: 'Chance Golden Era' } });
  b.ent[A1 + '|campaigns'][0].stop_time = '2026-12-31T23:59:00+0200';
  b.ent[A1 + '|adsets'][1].end_time = '2026-12-28T23:59:00+0200';
  const e = run(b), rows = tabRows(e, 'Msg Campaigns', 1);
  const head = rows.find(r => r[0] === 'Ad Code');
  assert.deepEqual(head.slice(1, 7), ['Campaign  ›  Ad set  ›  Ad', 'Account', 'ID', 'Start Date', 'End Date', 'Days']);
  const marsh = rows.findIndex(r => r[1].indexOf('Message camp Marshmallow') === 0), sun = rows.findIndex(r => r[1].indexOf('Sheglam Sunspell') === 0);
  assert.equal(rows[marsh][2], 'Chance 26', 'اسم الحساب من Meta');
  assert.equal(rows[marsh][5], '31-Dec', 'stop_time بتاع الكامبين');
  assert.equal(rows[marsh + 1][2], '', 'الأد سيت من غير اسم حساب');
  assert.equal(rows[marsh + 1][5], 'Ongoing', 'الأد سيت مالهاش End');
  assert.equal(rows[sun][5], '28-Dec', 'الكامبين من غير End: آخر أد سيت ليها');
  assert.equal(rows[sun + 2][5], '28-Dec', 'الإعلان بينتهي مع الأد سيت');
  const conv = rows.find(r => r[3] === C3);
  assert.equal(conv[2], 'Chance Golden Era');
  assert.equal(conv[5], 'Ongoing');
  assert.equal(e.active.getSheetByName('Meta Entities').getRange(1, 11).getValue(), 'End');
});

test('Days بيقف عند End Date لو عدّى (1.4.0)', () => {
  const { c } = env({}), today = c.todayKey_();
  assert.equal(c.daysOf_({ start: c.shiftKey_(today, -10), end: c.shiftKey_(today, -4) }, today), 6);
  assert.equal(c.daysOf_({ start: c.shiftKey_(today, -10), end: c.shiftKey_(today, 5) }, today), 10);
  assert.equal(c.daysOf_({ start: '', end: '' }, today), '');
  assert.equal(c.endText_({ start: today, end: '' }), 'Ongoing');
  assert.equal(c.endText_({ start: '', end: '' }), '');
});

test('اسم حساب المسجات بيتقري في 🔄 كمان، مش ⚡ بس، والرقم مابيتكتبش 1.35495E+15 (1.4.1)', () => {
  const e = run(base({ accNames: { [A1]: 'Chance 26', [A2]: 'chance store . egy3' } })), c = e.c;
  // شيت قبل 1.4.0: مفيش سطور account في Meta Entities
  const sh = e.active.getSheetByName('Meta Entities');
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues().filter(r => r[0] !== 'account');
  sh.getRange(2, 1, sh.getLastRow() - 1, 11).clearContent();
  sh.getRange(2, 1, rows.length, 11).setValues(rows);
  assert.equal(c.accountName_(c.metaData_(), A1), A1);
  c.syncEntities_(['sales'], {});
  const md = c.metaData_();
  assert.equal(c.accountName_(md, A1), 'Chance 26', 'اتقرا من غير المسجات');
  assert.equal(c.accountName_(md, A2), 'chance store . egy3');
  assert.equal(md.ent.filter(x => x.level === 'account' && x.id === A1).length, 1, 'سطر واحد للحساب');
  c.syncEntities_(['msg', 'sales'], {});
  const ids = c.metaData_().ent.filter(x => x.level === 'account').map(x => x.id);
  assert.equal(ids.length, new Set(ids).size, 'مفيش حساب متكرر');
  assert.equal(ids.length, c.msgAccounts_().length + c.salesAccounts_().length);
  // Meta رافضة الحساب: الاسم القديم بيفضل
  e.opt.deny = [A2];
  c.syncEntities_(['msg', 'sales'], {});
  assert.equal(c.accountName_(c.metaData_(), A2), 'chance store . egy3');
});
