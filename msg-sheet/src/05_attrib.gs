/*
 * Where each manual order came from, in this order:
 *   1) the moderator's decision in Order Review (kept in the hidden tab Review Log);
 *   2) an ID in the moderators' "Ad. ID" column: ad, ad set or campaign ID, any of them is enough;
 *   3) the ad code ("كود الإعلان", e.g. M4 / BB1 / CS1) = the code at the end of the ad's name in Meta;
 *   4) the source the moderator picked: Message from client = Organic, Site = Website, follow up / Upsell = Follow-up.
 * An order from an ad with no ID or code is "Pending review", with a suggested campaign for the moderator to confirm.
 */
const STOP_WORDS = ['sheglam', 'shein', 'messages', 'message', 'massages', 'msg', 'camp', 'abo', 'cbo', 'testing', 'test',
  'sales', 'scaling', 'scailing', 'the', 'and', 'for', 'with', 'page', 'new', 'offer', 'catalog', 'all', 'product', 'products',
  'broad', 'copy', 'pcs', 'set', 'pen', 'lab', 'dpa', 'proven', 'videos', 'interests', 'retargeting'];

function toks_(s) {
  const out = [];
  String(s || '').toLowerCase().replace(/\bx\d+\b/g, ' ').replace(/[^a-z0-9؀-ۿ]+/g, ' ').split(' ').forEach(w => {
    if (w.length >= 3 && STOP_WORDS.indexOf(w) < 0 && !/^\d+$/.test(w) && out.indexOf(w) < 0) out.push(w);
  });
  return out;
}

/* The moderator's "Source of Order" → 'ad' or a final source. */
function modSourceKind_(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (/^ads?$/i.test(t) || /إعلان|اعلان/.test(t)) return 'ad';
  if (/message|msg|رسال|مسج/i.test(t)) return MSG.SRC.ORG;
  if (/^sit|site|موقع/i.test(t)) return MSG.SRC.WEB;
  if (/follow|upsell|after|متابع/i.test(t)) return MSG.SRC.FOLLOW;
  return MSG.SRC.OTHER;
}

/* Lookups built once: ads by code, campaigns spending per day. */
function attribIndex_(md) {
  const byCode = {}, day = {}, adDay = {};
  md.ent.forEach(e => { if (e.level === 'ad' && e.code) (byCode[e.code] = byCode[e.code] || []).push(e); });
  md.raw.forEach(r => {
    if (!(r.spend > 0 || r.msgs > 0)) return;
    if (r.ad_id) adDay[r.ad_id + '|' + r.date] = true;
    const d = day[r.date] = day[r.date] || {}, x = d[r.campaign_id] = d[r.campaign_id] || { id: r.campaign_id, kind: r.kind, spend: 0, msgs: 0 };
    x.spend += r.spend; x.msgs += r.msgs;
  });
  return { byCode: byCode, day: day, adDay: adDay };
}
function campaignName_(md, id) { const e = md.byId[id]; return e ? e.name : id; }
function kindOf_(md, campaignId, account) {
  const e = md.byId[campaignId];
  if (e && e.kind) return e.kind;
  return account ? accountKind_(account) : 'sales';
}
function campaignLabel_(md, id) { return campaignName_(md, id) + '  ·  ' + id; }

/* o (from joinOrders_) gets: final, campaign_id, adset_id, ad_id, adCode, how, and for a pending one a suggestion. */
function attribute_(o, md, idx, log) {
  Object.assign(o, { final: '', campaign_id: '', adset_id: '', ad_id: '', adCode: '', how: '', sugg: null, kind: '' });
  const dec = log[o.ref];
  if (dec) {
    o.how = 'review';
    if (dec.campaign_id) return setCampaign_(o, md, dec.campaign_id);
    o.final = dec.source || MSG.SRC.OTHER;
    return o;
  }
  let reason = '';
  const ids = String(o.ids || '').match(/\d{12,20}/g) || [];
  if (ids.length) {
    const found = ids.map(id => md.byId[id]).filter(Boolean)
      .sort((a, b) => ['ad', 'adset', 'campaign'].indexOf(a.level) - ['ad', 'adset', 'campaign'].indexOf(b.level))[0];
    if (found) {
      o.how = 'id';
      setCampaign_(o, md, found.campaign_id, found.account);
      if (found.level !== 'campaign') o.adset_id = found.adset_id;
      if (found.level === 'ad') { o.ad_id = found.id; o.adCode = found.code; }
      return o;
    }
    reason = 'الـ ID اللي في شيت المودريتورز مش لاقيه في Meta. ';
  }
  const code = normCode_(o.code);
  let only = null;
  if (code) {
    const ads = idx.byCode[code] || [];
    if (ads.length) {
      let camps = unique_(ads.map(a => a.campaign_id));
      if (camps.length > 1) {
        const spent = camps.filter(c => (idx.day[o.key] || {})[c] || (idx.day[shiftKey_(o.key, -1)] || {})[c]);
        if (spent.length) camps = spent;
      }
      if (camps.length === 1) {
        const mine = ads.filter(a => a.campaign_id === camps[0]);
        o.how = 'code';
        setCampaign_(o, md, camps[0], mine[0].account);
        o.adCode = code;
        const sets = unique_(mine.map(a => a.adset_id));
        if (sets.length === 1) o.adset_id = sets[0];
        if (mine.length === 1) o.ad_id = mine[0].id;
        else {
          // the same creative in several ad sets: the one that spent on the order's day
          const ran = mine.filter(a => idx.adDay[a.id + '|' + o.key]);
          if (ran.length === 1) { o.ad_id = ran[0].id; o.adset_id = ran[0].adset_id; }
        }
        return o;
      }
      only = camps;
      reason += 'الكود ' + code + ' في أكتر من كامبين. ';
    } else reason += 'الكود ' + code + ' مش موجود في أسماء الإعلانات. ';
  }
  const k = modSourceKind_(o.modSource);
  if (k && k !== 'ad' && !ids.length && !code) { o.final = k; return o; }
  // not logged by the moderators at all: still goes to Order Review with a suggestion
  o.final = o.inMod ? MSG.SRC.PEND : MSG.SRC.NOMOD;
  o.sugg = suggest_(o, md, idx, only, reason);
  return o;
}
function setCampaign_(o, md, campaignId, account) {
  o.campaign_id = String(campaignId);
  o.kind = kindOf_(md, o.campaign_id, account);
  o.final = o.kind === 'msg' ? MSG.SRC.MSG : MSG.SRC.CONV;
  return o;
}
/* Orders the moderators still have to confirm in Order Review. */
function needsReview_(o) { return (o.final === MSG.SRC.PEND || o.final === MSG.SRC.NOMOD) && !o.cancelled; }
function unique_(a) { return a.filter((x, i) => x && a.indexOf(x) === i); }

/*
 * A campaign for a pending order: the campaigns that spent on the order's day (or the day before) whose name shares
 * words with the order's products. HIGH: one campaign, 2+ words. MEDIUM: a tie or one word. LOW: no match → the
 * messages campaign with the most messages that day.
 */
function suggest_(o, md, idx, only, reason) {
  const cand = {};
  [o.key, shiftKey_(o.key, -1)].forEach(d => Object.keys(idx.day[d] || {}).forEach(id => {
    const x = idx.day[d][id];
    const c = cand[id] = cand[id] || { id: id, kind: x.kind, msgs: 0 };
    c.msgs += x.msgs;
  }));
  let list = Object.keys(cand).map(k => cand[k]);
  if (only && only.length) list = only.map(id => cand[id] || { id: id, kind: kindOf_(md, id), msgs: 0 });
  const want = toks_(o.products);
  list.forEach(c => { const t = toks_(campaignName_(md, c.id)); c.score = want.filter(w => t.indexOf(w) >= 0).length; });
  const best = Math.max.apply(null, list.map(c => c.score).concat([0]));
  const top = list.filter(c => c.score === best && best > 0).sort((a, b) => (a.kind === b.kind ? b.msgs - a.msgs : a.kind === 'msg' ? -1 : 1));
  let pick, conf, why;
  if (top.length === 1 && best >= 2) { pick = top[0]; conf = 'HIGH'; why = 'نفس المنتج، والكامبين صرفت يوم الأوردر'; }
  else if (top.length) {
    pick = top[0]; conf = 'MEDIUM';
    why = top.length > 1 ? 'المنتج في ' + top.length + ' كامبينات: اتأكد من الصح' : 'كلمة من اسم المنتج في اسم الكامبين';
  } else {
    pick = list.filter(c => c.kind === 'msg').sort((a, b) => b.msgs - a.msgs)[0] || null;
    conf = 'LOW';
    why = pick ? 'مفيش كامبين على المنتج ده، دي أكتر كامبين مسجات يومها' : 'مفيش كامبين صرفت يوم الأوردر';
  }
  return pick ? { campaign_id: pick.id, kind: pick.kind, name: campaignName_(md, pick.id), conf: conf, why: reason + why }
    : { campaign_id: '', kind: '', name: '', conf: conf, why: reason + why };
}
