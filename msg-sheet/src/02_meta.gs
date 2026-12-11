/* Meta Graph API, read-only (GET only). The token is pasted once from the menu and kept in User Properties. */

function metaToken_() {
  const t = PropertiesService.getUserProperties().getProperty('META_TOKEN');
  if (!t) throw new Error('توكن Meta مش موجود. من المنيو: 💬 Messages Sheet ← 🔑 ربط توكن Meta.');
  return t;
}
function metaUrl_(path, params) {
  const q = Object.keys(params || {}).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k]))).join('&');
  return 'https://graph.facebook.com/' + (cfgStr_('meta.api_version') || 'v26.0') + '/' + path + (q ? '?' + q : '');
}
function metaFetch_(url) {
  const token = metaToken_();
  for (let a = 0; a < 3; a++) {
    const r = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } });
    const status = r.getResponseCode();
    let p;
    try { p = JSON.parse(r.getContentText()); } catch (e) { throw new Error('Meta رجعت رد مش مفهوم (HTTP ' + status + ').'); }
    if (status >= 200 && status < 300 && !p.error) return p;
    const e = p.error || {}, retry = status === 429 || status >= 500 || [1, 2, 4, 17, 32, 613].indexOf(Number(e.code)) >= 0;
    if (retry && a < 2) { Utilities.sleep((a + 1) * 1500); continue; }
    throw new Error('Meta' + (e.code ? ' code ' + e.code : '') + ': ' + (e.error_user_msg || e.message || 'طلب فشل'));
  }
}
function metaGet_(path, params) { return metaFetch_(metaUrl_(path, params)); }
/* Every page of a list. */
function metaAll_(path, params) {
  const out = [];
  let url = metaUrl_(path, Object.assign({ limit: 500 }, params || {})), guard = 0;
  while (url && guard++ < 200) {
    const p = metaFetch_(url);
    (p.data || []).forEach(x => out.push(x));
    url = p.paging && p.paging.next ? p.paging.next : null;
  }
  if (guard >= 200) throw new Error('Meta: صفحات كتير جدًا، التحديث وقف عشان مايبقاش ناقص.');
  return out;
}
/* Messages started in an insights row. */
function msgsOf_(row) {
  const a = (row.actions || []).filter(x => x.action_type === MSG.MSG_ACTION)[0];
  return a ? num_(a.value) : 0;
}

/* Menu 🔑: paste the token. */
function msgSetToken() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('ربط توكن Meta', 'الصق الأكسس توكن بتاع الأبليكيشن (نفس اللي في شيت الإعلانات).\nبيتحفظ في حسابك بس، مش في الشيت.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const t = String(a.getResponseText() || '').trim();
  if (!t || /\s/.test(t)) { ui.alert('التوكن مش صحيح.'); return; }
  PropertiesService.getUserProperties().setProperty('META_TOKEN', t);
  try {
    const me = metaGet_('me', { fields: 'id,name' });
    ui.alert('تمام ✓ التوكن شغال (' + (me.name || me.id) + '). شغّل 🔄 تحديث دلوقتي.');
  } catch (e) { ui.alert('التوكن اتحفظ بس Meta رفضته: ' + errText_(e)); }
}
