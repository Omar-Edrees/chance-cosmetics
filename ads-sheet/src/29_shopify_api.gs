/*
 * Shopify app "Chance Ads Sheet." (Dev Dashboard, custom distribution) → where each order stands, read by the sheet itself.
 * Read-only: the app's scopes are read_*, and the sheet only sends GraphQL queries.
 *
 * From 1.143.0 the sheet reads Shopify THROUGH THE SYSTEM (Chance ads system, Supabase function shopify-proxy): Shopify keeps
 * one live token per app and store, and the sheet and the system use the same app, so each connection cancelled the other's
 * token. Now only the system connects and refreshes; the sheet sends the same read-only GraphQL queries to SHOPIFY.PROXY with
 * its key (x-sheet-key, UserProperties SHOPIFY_PROXY_KEY = the system's secret SHEET_SHOPIFY_KEY) and gets Shopify's answer
 * back as it came, so it still works out its own numbers. Menu: 🔑 ربط شوبيفاي عن طريق السيستم (shopifyProxyConnect).
 * The direct connection below is only used by a sheet not switched yet (SHOPIFY_PROXY_ON not set); it is off the menu.
 *
 * Direct connection (before 1.143.0, from the old menu 🔑): the code is deployed as a Web app; its /exec URL is the app's Redirect URL.
 * The menu asks for the app's Client ID and Client secret (kept in the user's properties, never in the sheet), then opens
 * Shopify's approval page. Shopify sends the browser back to doGet with a code; doGet checks state + HMAC and trades the code
 * for an expiring offline token (1 hour) + refresh token (90 days, renewed with every refresh). The token is refreshed by itself.
 *
 * Every update (EXT.live, before the views): the orders updated since the last read (sorted by updated_at, 100 a page, up to
 * SHOPIFY.PAGES pages a run) → the hidden tab "Order Status": code (C/R/D/S/P as in 19_order_status.gs), revenue, cross-sell,
 * units. orderStatus_() reads that tab over the fixed file. Shopify only shows orders of the last 60 days without read_all_orders,
 * which is fine: older orders don't change any more, and they stay as the fixed file has them.
 */
const SHOPIFY = {
  API: '2026-10', DOMAIN: 'chance-eg.myshopify.com', TAB: 'Order Status',
  // The system's Shopify proxy (Supabase edge function), and where its key is saved.
  PROXY: 'https://bpfgfingtesfqvmpdjae.supabase.co/functions/v1/shopify-proxy',
  SYSTEM_CONNECT: 'https://bpfgfingtesfqvmpdjae.supabase.co/functions/v1/shopify-auth?start=1',
  SECRETS_PAGE: 'https://supabase.com/dashboard/project/bpfgfingtesfqvmpdjae/functions/secrets',
  SCOPES: 'read_orders,read_products,read_inventory,read_returns,read_order_edits,read_reports,read_analytics',
  HEADERS: ['Order ID', 'Created at', 'Updated at', 'Code', 'Revenue', 'Cross-sell', 'Units'],
  FIRST_FROM: '2026-11-07T15:00:00Z', // the fixed file was read at 2026-11-07 17:45 Cairo: read again from a bit before
  SINCE_KEY: 'SHOPIFY_SINCE', DAY_KEY: 'SHOPIFY_STATUS_DAY', AT_KEY: 'SHOPIFY_STATUS_AT', PAGES: 20,
  ORDERS_QUERY: 'query($q:String!,$after:String){orders(first:100,after:$after,sortKey:UPDATED_AT,query:$q){' +
    'pageInfo{hasNextPage endCursor} nodes{id createdAt updatedAt cancelledAt edited displayFinancialStatus returnStatus ' +
    'subtotalLineItemsQuantity currentSubtotalLineItemsQuantity originalTotalPriceSet{shopMoney{amount}} currentTotalPriceSet{shopMoney{amount}} ' +
    'fulfillments{status displayStatus}}}}'
};

function shopifyDomain_() { return (cfgStr_('shopify.domain') || SHOPIFY.DOMAIN).replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase(); }
function shopifyProps_() { return PropertiesService.getUserProperties(); }
/* The sheet reads Shopify through the system (1.143.0). */
function shopifyViaSystem_() { const up = shopifyProps_(); return up.getProperty('SHOPIFY_PROXY_ON') === '1' && !!up.getProperty('SHOPIFY_PROXY_KEY'); }
/* Can the sheet read Shopify at all: through the system, or (not switched yet) with its own token. */
function shopifyOn_() { return shopifyViaSystem_() || !!shopifyProps_().getProperty('SHOPIFY_TOKEN'); }

/*
 * Menu 🔑 ربط شوبيفاي عن طريق السيستم. Makes the sheet's key once (kept in UserProperties), then asks the system with it.
 * The system knows the key (its secret SHEET_SHOPIFY_KEY) → the sheet switches to the system for good, and its own Shopify
 * token is dropped, so it never takes the token from the system again. Not yet → a window with the key and where to paste
 * it; press the same menu item again after that.
 */
function shopifyProxyConnect() {
  const ui = SpreadsheetApp.getUi(), up = shopifyProps_();
  let key = up.getProperty('SHOPIFY_PROXY_KEY');
  if (!key) { key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); up.setProperty('SHOPIFY_PROXY_KEY', key); }
  const t = shopifyProxyTest_(key);
  if (t.keyOk) {
    up.setProperty('SHOPIFY_PROXY_ON', '1');
    ['SHOPIFY_TOKEN', 'SHOPIFY_TOKEN_EXP', 'SHOPIFY_REFRESH', 'SHOPIFY_REFRESH_EXP', 'SHOPIFY_STATE', 'SHOPIFY_CLIENT_SECRET'].forEach(k => up.deleteProperty(k));
    if (t.ok) {
      setStatus_('SHOPIFY', '✓ الشيت بيقرا شوبيفاي عن طريق السيستم');
      ui.alert('اتربط ✅', 'الشيت بقى بيقرا شوبيفاي عن طريق السيستم (' + t.shop + ').\nمن هنا ورايح السيستم بس هو اللي بيربط بشوبيفاي، فماتربطش الشيت بالأبليكيشن تاني.', ui.ButtonSet.OK);
    } else {
      setStatus_('SHOPIFY', '✗ السيستم مش مربوط بشوبيفاي: ' + t.text);
      ui.alert('كلمة السر تمام ✅، فاضل خطوة', 'الشيت اتحول يقرا عن طريق السيستم، بس السيستم نفسه مش مربوط بشوبيفاي دلوقتي:\n' + t.text +
        '\n\nافتح لينك ربط السيستم ده ووافق في شوبيفاي، وبعدها الشيت هيقرا لوحده في التحديث الجاي:\n' + SHOPIFY.SYSTEM_CONNECT, ui.ButtonSet.OK);
    }
    return;
  }
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.8">' +
    '<p>الشيت هيقرا شوبيفاي عن طريق السيستم، والسيستم محتاج يعرف كلمة السر بتاعة الشيت دي:</p>' +
    '<p dir="ltr" style="background:#f3f4f6;padding:8px;word-break:break-all;font-family:monospace;user-select:all">' + esc(key) + '</p>' +
    '<p>1) افتح <a href="' + SHOPIFY.SECRETS_PAGE + '" target="_blank">صفحة الأسرار في Supabase</a>، ودوس Add new secret.</p>' +
    '<p>2) الاسم: <b dir="ltr">SHEET_SHOPIFY_KEY</b>، والقيمة: كلمة السر اللي فوق (انسخها كلها)، ودوس Save.</p>' +
    '<p>3) ارجع للشيت ودوس <b>🔑 ربط شوبيفاي عن طريق السيستم</b> تاني.</p>' +
    '<p style="color:#6b7280">ماتبعتش كلمة السر دي في أي شات. ' + (t.text ? 'رد السيستم دلوقتي: ' + esc(t.text) : '') + '</p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(600).setHeight(400), 'ربط شوبيفاي عن طريق السيستم');
}
/* One small question to the system with the key: {keyOk (the system knows the key), ok (and Shopify answered), shop, text}. */
function shopifyProxyTest_(key) {
  let r;
  try {
    r = netFetch_('shopify', SHOPIFY.PROXY, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-sheet-key': key }, payload: JSON.stringify({ query: '{shop{name}}' }) });
  } catch (e) { return { keyOk: false, ok: false, shop: '', text: 'السيستم مابيردش: ' + errText_(e) }; }
  const code = r.getResponseCode(), body = shopifyJson_(r);
  const keyOk = code !== 401 && ['no_key', 'bad_key'].indexOf(body.proxy_error) < 0;
  const shop = ((body.data || {}).shop || {}).name || '';
  return { keyOk: keyOk, ok: keyOk && code === 200 && !!shop, shop: shop,
    text: body.message || (body.errors ? JSON.stringify(body.errors).slice(0, 200) : code === 200 ? '' : 'رد ' + code) };
}
function shopifyHtml_(text) {
  const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  return HtmlService.createHtmlOutput('<div dir="rtl" style="font-family:Arial,sans-serif;font-size:17px;line-height:1.8;padding:24px">' + esc + '</div>')
    .setTitle('ربط شوبيفاي');
}

/* Menu 🔑: Client ID + secret, then Shopify's approval page. */
function shopifyConnect() {
  const ui = SpreadsheetApp.getUi(), up = shopifyProps_();
  if (shopifyViaSystem_()) { ui.alert('الشيت بيقرا شوبيفاي عن طريق السيستم، ومش محتاج ربط لوحده. لو السيستم مفصول، اربطه هو من لينك الربط بتاعه.'); return; }
  // Always asked: ScriptApp.getService().getUrl() can return an ID that isn't the deployment's /exec link.
  // An empty answer keeps what was saved last time (link, Client ID, secret).
  const ask = (title, text, saved) => {
    const a = ui.prompt(title, text + (saved ? '\n\nسيبها فاضية عشان يفضل اللي اتحفظ المرة اللي فاتت' + (saved.show ? ':\n' + saved.show : '.') : ''), ui.ButtonSet.OK_CANCEL);
    if (a.getSelectedButton() !== ui.Button.OK) return null;
    return String(a.getResponseText() || '').trim() || (saved ? saved.value : '');
  };
  const savedUrl = up.getProperty('SHOPIFY_REDIRECT') || '', savedId = up.getProperty('SHOPIFY_CLIENT_ID') || '',
    savedSecret = up.getProperty('SHOPIFY_CLIENT_SECRET') || '';
  const url = ask('ربط شوبيفاي (1 من 3)', 'الصق لينك الـ Web app اللي آخره /exec.\nمن Apps Script: Deploy ← Manage deployments ← Web app ← URL (زرار Copy).',
    savedUrl ? { value: savedUrl, show: savedUrl } : null);
  if (url === null) return;
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) { ui.alert('ده مش لينك Web app. لازم يبدأ بـ https://script.google.com ويخلص بـ /exec'); return; }
  const clientId = ask('ربط شوبيفاي (2 من 3)', 'الصق الـ Client ID من صفحة التطبيق في Dev Dashboard (Settings).',
    savedId ? { value: savedId, show: savedId } : null);
  if (clientId === null) return;
  const secret = ask('ربط شوبيفاي (3 من 3)', 'الصق الـ Client secret. ماتبعتوش في أي شات.', savedSecret ? { value: savedSecret } : null);
  if (secret === null) return;
  if (!clientId || /\s/.test(clientId) || !secret || /\s/.test(secret)) { ui.alert('الـ Client ID أو الـ secret مش صحيح.'); return; }
  const state = Utilities.getUuid();
  up.setProperties({ SHOPIFY_CLIENT_ID: clientId, SHOPIFY_CLIENT_SECRET: secret, SHOPIFY_STATE: state, SHOPIFY_REDIRECT: url });
  const link = 'https://' + shopifyDomain_() + '/admin/oauth/authorize?client_id=' + encodeURIComponent(clientId) +
    '&scope=' + encodeURIComponent(SHOPIFY.SCOPES) + '&redirect_uri=' + encodeURIComponent(url) + '&state=' + encodeURIComponent(state);
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.8">' +
    '<p>1) اتأكد إن اللينك ده مكتوب في <b>Allowed redirection URL(s)</b> في نسخة التطبيق، وإن النسخة دي اتعملها Release:</p>' +
    '<p dir="ltr" style="background:#f3f4f6;padding:8px;word-break:break-all;font-family:monospace">' + url + '</p>' +
    '<p>2) دوس الزرار، ووافق في شوبيفاي. هيرجعك لصفحة مكتوب فيها "اتربط ✅".</p>' +
    '<p><a href="' + link + '" target="_blank" style="display:inline-block;background:#008060;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">افتح صفحة الموافقة في شوبيفاي</a></p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(360), 'ربط أبليكيشن شوبيفاي');
}

/* The Web app: Shopify sends the browser back here after the approval. */
function doGet(e) {
  let msg;
  try { msg = shopifyCallback_((e && e.parameter) || {}); } catch (err) { msg = '❌ الربط ماكملش:\n' + errText_(err); }
  return shopifyHtml_(msg);
}

/* HMAC of Shopify's redirect: every parameter but hmac, sorted, "k=v" joined with "&", SHA-256 with the client secret, hex. */
function shopifyHmacOk_(p, secret) {
  const msg = Object.keys(p).filter(k => k !== 'hmac' && k !== 'signature').sort().map(k => k + '=' + p[k]).join('&');
  const hex = Utilities.computeHmacSha256Signature(msg, secret).map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
  return hex === String(p.hmac || '').toLowerCase();
}

function shopifyCallback_(p) {
  const up = shopifyProps_(), secret = up.getProperty('SHOPIFY_CLIENT_SECRET'), clientId = up.getProperty('SHOPIFY_CLIENT_ID');
  if (!p.code) return 'الصفحة دي بتاعة ربط الشيت بشوبيفاي. ابدأ الربط من منيو الشيت: 🔑 ربط أبليكيشن شوبيفاي.';
  // A sheet that reads through the system never takes its own token again: that would cancel the system's (1.143.0).
  if (shopifyViaSystem_()) throw new Error('الشيت بيقرا شوبيفاي عن طريق السيستم ومش محتاج ربط لوحده. لو السيستم مفصول، اربطه هو من لينك الربط بتاعه.');
  if (!secret || !clientId) throw new Error('ابدأ الربط من منيو الشيت الأول (🔑 ربط أبليكيشن شوبيفاي).');
  if (!p.state || p.state !== up.getProperty('SHOPIFY_STATE')) throw new Error('الطلب ده قديم أو مش من الشيت. ابدأ الربط من المنيو تاني.');
  if (String(p.shop || '').toLowerCase() !== shopifyDomain_()) throw new Error('المتجر ' + p.shop + ' مش متجر الشيت (' + shopifyDomain_() + ').');
  if (!shopifyHmacOk_(p, secret)) throw new Error('توقيع شوبيفاي مش مطابق. اتأكد إن الـ Client secret صح، وابدأ الربط تاني.');
  const r = netFetch_('shopify', 'https://' + shopifyDomain_() + '/admin/oauth/access_token', { method: 'post', muteHttpExceptions: true,
    payload: { client_id: clientId, client_secret: secret, code: p.code, expiring: '1' } });
  const body = shopifyJson_(r);
  if (r.getResponseCode() !== 200 || !body.access_token) throw new Error('شوبيفاي رفض الكود (' + r.getResponseCode() + '): ' + String(r.getContentText()).slice(0, 200));
  shopifySaveToken_(body);
  up.deleteProperty('SHOPIFY_STATE');
  setStatus_('SHOPIFY', '✓ اتربط. الصلاحيات: ' + (body.scope || ''));
  return 'اتربط ✅\nالشيت هيقرا حالة الأوردرات من شوبيفاي لوحده مع كل تحديث.\nالصلاحيات: ' + (body.scope || '') + '\nتقدر تقفل الصفحة دي.';
}

function shopifyJson_(r) { try { return JSON.parse(r.getContentText() || '{}'); } catch (e) { return {}; } }
function shopifySaveToken_(b) {
  const now = Date.now(), v = { SHOPIFY_TOKEN: b.access_token };
  v.SHOPIFY_TOKEN_EXP = b.expires_in ? String(now + Number(b.expires_in) * 1000) : '';
  if (b.refresh_token) v.SHOPIFY_REFRESH = b.refresh_token;
  if (b.refresh_token_expires_in) v.SHOPIFY_REFRESH_EXP = String(now + Number(b.refresh_token_expires_in) * 1000);
  shopifyProps_().setProperties(v);
}

/* The access token, refreshed 10 minutes before it ends. '' when the sheet isn't connected. */
function shopifyToken_() {
  const up = shopifyProps_(), token = up.getProperty('SHOPIFY_TOKEN');
  if (!token) return '';
  const exp = Number(up.getProperty('SHOPIFY_TOKEN_EXP') || 0);
  if (!exp || Date.now() < exp - 600000) return token;
  const r = netFetch_('shopify', 'https://' + shopifyDomain_() + '/admin/oauth/access_token', { method: 'post', muteHttpExceptions: true,
    payload: { client_id: up.getProperty('SHOPIFY_CLIENT_ID'), client_secret: up.getProperty('SHOPIFY_CLIENT_SECRET'),
      grant_type: 'refresh_token', refresh_token: up.getProperty('SHOPIFY_REFRESH') || '' } });
  const body = shopifyJson_(r);
  if (r.getResponseCode() !== 200 || !body.access_token) {
    throw new Error('مفتاح شوبيفاي خلص ومااتجددش (' + r.getResponseCode() + '). اعمل 🔑 ربط شوبيفاي عن طريق السيستم.');
  }
  shopifySaveToken_(body);
  return body.access_token;
}

/* One GraphQL Admin API query (read-only), with retries when Shopify says slow down. */
function shopifyGql_(query, variables) {
  const via = shopifyViaSystem_(), payload = JSON.stringify({ query: query, variables: variables || {} });
  for (let i = 0; ; i++) {
    // Through the system: the same query, Shopify's answer back as it came (1.143.0). Else (not switched yet) straight to Shopify.
    const r = via
      ? netFetch_('shopify', SHOPIFY.PROXY, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-sheet-key': shopifyProps_().getProperty('SHOPIFY_PROXY_KEY') || '' }, payload: payload })
      : netFetch_('shopify', 'https://' + shopifyDomain_() + '/admin/api/' + SHOPIFY.API + '/graphql.json', { method: 'post',
        contentType: 'application/json', muteHttpExceptions: true, headers: { 'X-Shopify-Access-Token': shopifyToken_() }, payload: payload });
    const code = r.getResponseCode(), body = shopifyJson_(r);
    if (body.proxy_error) throw new Error('السيستم (' + code + '): ' + (body.message || body.proxy_error));
    const throttled = code === 429 || [].concat(body.errors || []).some(x => ((x && x.extensions || {}).code || '') === 'THROTTLED');
    if (throttled && i < 4) { Utilities.sleep(2000 * (i + 1)); continue; }
    if (code === 401 || code === 403) throw new Error('شوبيفاي رفض الطلب (' + code + '): ' + String(r.getContentText()).slice(0, 200) + ' — ' + (via ? 'اربط السيستم بشوبيفاي تاني.' : 'اعمل 🔑 ربط شوبيفاي عن طريق السيستم.'));
    if (code !== 200) throw new Error('شوبيفاي (' + code + '): ' + String(r.getContentText()).slice(0, 200));
    if (body.errors && body.errors.length) throw new Error('شوبيفاي: ' + JSON.stringify(body.errors).slice(0, 300));
    return body.data;
  }
}

/* Where an order stands, from Shopify's fields (the same rules as the fixed file). */
function shopifyStatusCode_(o) {
  const ok = (o.fulfillments || []).filter(f => f.displayStatus !== 'CANCELED' && ['CANCELLED', 'ERROR', 'FAILURE'].indexOf(f.status) < 0);
  const shipped = ok.length > 0, cancelled = !!o.cancelledAt, fin = o.displayFinancialStatus;
  if (cancelled && !shipped) return 'C';
  if (shopifyKeptPart_(o)) return 'D';
  if (o.returnStatus === 'RETURNED' || cancelled || (shipped && (fin === 'REFUNDED' || fin === 'VOIDED'))) return 'R';
  if (['PAID', 'PARTIALLY_REFUNDED', 'PARTIALLY_PAID'].indexOf(fin) >= 0) return 'D';
  return shipped ? 'S' : 'P';
}
/*
 * A part returned or exchanged, and the rest kept and paid (1.113.0): Shopify says RETURNED, but she paid for what's left
 * (pieces still in the order). Delivered, at what she paid (currentTotalPriceSet), not a lost order.
 */
function shopifyKeptPart_(o) {
  return o.returnStatus === 'RETURNED' && !o.cancelledAt && Number(o.currentSubtotalLineItemsQuantity || 0) > 0 &&
    ['PAID', 'PARTIALLY_REFUNDED', 'PARTIALLY_PAID'].indexOf(o.displayFinancialStatus) >= 0;
}
/* A row of the "Order Status" tab. Revenue / cross-sell only for a delivered order (as the fixed file). */
function shopifyStatusRow_(o) {
  const code = shopifyStatusCode_(o), amt = x => Number(((x || {}).shopMoney || {}).amount || 0);
  const orig = amt(o.originalTotalPriceSet), cur = amt(o.currentTotalPriceSet), d = code === 'D';
  return [o.id, o.createdAt, o.updatedAt, code, d && Math.abs(cur - orig) > 0.005 ? round2_(cur) : '',
    d && cur - orig > 0.005 ? round2_(cur - orig) : '', (shopifyKeptPart_(o) ? o.currentSubtotalLineItemsQuantity : o.subtotalLineItemsQuantity) || ''];
}

/*
 * EXT.live: the orders Shopify changed since the last read → "Order Status". Pages go oldest change first, and the next read
 * starts from the last change read, so a long backlog is read over a few updates. Errors go to Health, never stop the update.
 */
function syncShopifyStatus_() {
  if (!shopifyOn_()) return 0;
  const props = PropertiesService.getDocumentProperties();
  let since = props.getProperty(SHOPIFY.SINCE_KEY) || SHOPIFY.FIRST_FROM, after = null, more = true, pages = 0;
  // Once, on a sheet already reading: the last 10 days again, so orders edited before the sheet looked at edits get fixed too.
  if (!props.getProperty('SHOPIFY_EDITED_V1')) {
    const back = new Date(Date.now() - 10 * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
    if (props.getProperty(SHOPIFY.SINCE_KEY) && back < since) since = back;
    props.setProperty('SHOPIFY_EDITED_V1', '1');
  }
  const rows = [], edited = [];
  // Once (1.113.0): the orders already read as returned that were partly kept and paid, from the last 60 days (what Shopify
  // shows), so the months already in the sheet get them as delivered too, not only the orders that change from now on.
  if (!props.getProperty('SHOPIFY_KEPT_V1') && timeLeft_()) {
    try {
      const from = new Date(Date.now() - 60 * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
      let a = null, m = true, n = 0;
      while (m && n < SHOPIFY.PAGES) {
        const res = shopifyGql_(SHOPIFY.ORDERS_QUERY, { q: "created_at:>='" + from + "' return_status:returned (financial_status:paid OR financial_status:partially_refunded OR financial_status:partially_paid)", after: a }).orders;
        res.nodes.forEach(o => rows.push(shopifyStatusRow_(o)));
        m = res.pageInfo.hasNextPage; a = res.pageInfo.endCursor; n++;
      }
      if (!m) {
        props.setProperty('SHOPIFY_KEPT_V1', '1');
        if (rows.length) { props.deleteProperty(CLOSING.PART_KEY); props.setProperty(CLOSING.DIRTY_KEY, '1'); } // the archives get them now
      }
    } catch (e) { console.error('kept part: ' + errText_(e)); }
  }
  const kept = rows.length;
  try {
    while (more && pages < SHOPIFY.PAGES && timeLeft_()) {
      const res = shopifyGql_(SHOPIFY.ORDERS_QUERY, { q: "updated_at:>='" + since + "'", after: after }).orders;
      res.nodes.forEach(o => { rows.push(shopifyStatusRow_(o)); if (o.edited && !o.cancelledAt) edited.push(o.id); });
      more = res.pageInfo.hasNextPage; after = res.pageInfo.endCursor; pages++;
    }
  } catch (e) { setStatus_('SHOPIFY', '✗ ' + errText_(e)); if (!rows.length) return 0; more = true; }
  // Edited orders: the pieces in them now go to the orders tab (32_shopify_orders.gs).
  queueEditedOrders_(edited);
  try { fixEditedOrders_(); } catch (e) { setStatus_('SHOP_ORDERS_EDITED', '✗ ' + errText_(e)); }
  if (rows.length) {
    withLock_(() => shopifyMergeStatus_(rows));
    since = rows.slice(kept).reduce((m, r) => (r[2] > m ? r[2] : m), since); // the once-read above isn't by update time
    props.setProperty(SHOPIFY.SINCE_KEY, since);
  }
  if (!more) {
    props.setProperty(SHOPIFY.DAY_KEY, todayKey_());
    props.setProperty(SHOPIFY.AT_KEY, nowText_());
    setStatus_('SHOPIFY', '✓ ' + rows.length + ' أوردر اتغيرت حالته');
  } else if (rows.length) setStatus_('SHOPIFY', '… ' + rows.length + ' أوردر، والباقي في التحديث الجاي');
  ORDER_STATUS_ = null; // orderStatus_ reads the tab again
  return rows.length;
}
function shopifyMergeStatus_(rows) {
  const sh = ensureTab_(SHOPIFY.TAB, SHOPIFY.HEADERS), all = new Map();
  readRows_(sh, SHOPIFY.HEADERS.length).forEach(r => all.set(String(r[0]), r));
  rows.forEach(r => all.set(String(r[0]), r));
  const out = Array.from(all.values()).sort((a, b) => (String(a[1]) < String(b[1]) ? 1 : -1));
  writeRows_(sh, out, SHOPIFY.HEADERS.length, [1, 2, 3, 4]);
  try { sh.hideSheet(); } catch (e) { /* مش مهم */ }
}

/* Order ID → {code, revenue, cross, units} from the "Order Status" tab (empty when the sheet isn't connected). */
function liveOrderStatus_() {
  const sh = ss_().getSheetByName(SHOPIFY.TAB), out = new Map();
  if (!sh) return out;
  readRows_(sh, SHOPIFY.HEADERS.length).forEach(r => {
    if (!r[0] || 'CRDSP'.indexOf(String(r[3])) < 0) return;
    out.set(String(r[0]), { code: String(r[3]), revenue: r[4] === '' ? null : num_(r[4]), cross: num_(r[5]), units: r[6] === '' ? null : num_(r[6]) });
  });
  return out;
}
