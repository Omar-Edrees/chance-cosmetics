/*
 * What an ad is for when the old evidence (product page link, page you named, code, ad text, campaign name) says nothing.
 * Used by decideProduct_ (04_admap.gs) and refreshAdMap_ so an ad stays "❌ مش معروف" only when nothing about it says
 * what it sells:
 *  - A store page nobody named (a collection, pages/winter-glow, the Sheglam brand page, the home page) is that page,
 *    named from Shopify (the collection's title) or from its address (autoPageName_). The pages table still renames it.
 *  - A store search page (/search?q=makeup+brush) is the collection or product the search words name, else "بحث: …".
 *  - The ad set's and the ad's names, not only the campaign's: a store product, a collection or a page name
 *    ("Brushes Makeup" → Brushes, "Winter Glow" → the page Winter Glow), or a family of products sharing the name
 *    ("Lingerie" → Lingerie). Words are weighted by how rare they are in the store, so "Makeup" alone decides less than
 *    "Brushes" (adNameGuess_).
 *  - An ad with no evidence at all (an Instant Experience whose links can't be read, a messages ad) takes what the other
 *    ads of its ad set go to, else what all the ads of its campaign go to (siblingFill_).
 *  - Instant Experience ads (fb.com/canvas_doc/…): the store links inside the canvas, read from Meta (canvasLinks_).
 *  - Messages ads stay "مسجات" for the money (their orders aren't store orders); Meta Campaigns shows what they're about
 *    next to it ("مسجات: Brushes", msgTopic_).
 */
const AT = {
  STOP: new Set(('testing test tests abo cbo asc sales sale purchase purchases conversion conversions conv message messages ' +
    'massage massages msg msgs messenger whatsapp chat engagement traffic awareness reach leads lead broad eg egy egypt women ' +
    'woman men man all ar en arabic english interest interests lookalike lal adv advantage scaling scailing scale catalog ' +
    'catalogue dpa retargeting retarget rt remarketing vid video videos reels reel static image images single carousel ' +
    'carosoul collection story stories ugc egc product products show showing page pages copy new old offer offers camp ' +
    'campaign adset ad ads v1 v2 v3 v4 lab mb proven excl ex exclude refused pur pixel day days with music voiceover vo hook ' +
    'hooks cr creative creatives version ver and or the of for in on to by an pic photo influencer influncer review normal')
    .split(' ')),
  BRAND_RX: /^(product-brand|brands?|vendors?)\//,
  GENERAL_RX: /^(product-brand|brands?|vendors?)\/|^search$/,
  MAX_CANVAS_ELEMENTS: 8
};

/* ---------- words ---------- */
function atStem_(w) {
  if (w.length > 4 && /(sses|shes|ches|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
  return w;
}
/* The words that carry meaning: no campaign jargon, dates, bare numbers or 1–2 letter Latin bits. */
function atTokens_(s) {
  return norm_(String(s || '').replace(/&amp;/gi, ' ').replace(/&/g, ' ')).replace(/[^a-z0-9؀-ۿ ]+/g, ' ')
    .split(' ').filter(Boolean).map(atStem_)
    .filter(w => (w.length >= 3 || /[؀-ۿ]/.test(w)) && !/^\d+$/.test(w) && !AT.STOP.has(w));
}
function atNice_(slug) {
  return String(slug || '').replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase());
}
/* "A | B | C" → the parts that have a meaningful word. */
function atSegments_(name) {
  return String(name || '').replace(/&amp;/gi, '&').split(/\s[|\/–—-]\s|[|\/]/).map(x => x.trim()).filter(x => atTokens_(x).length);
}

/* ---------- pages ---------- */
/* A store page nobody named → its name: the collection's title in Shopify, else from its address. '' for a product page,
 * and while the store's domain isn't in Settings (a link can't be told apart from another site's). */
function autoPageName_(key) {
  if (!key || /^products?\//.test(key) || !cfgList_('business.store_domains').map(storeHost_).filter(Boolean).length) return '';
  if (key === CMAP.HOME) return CMAP.HOME;
  const parts = key.split('/'), last = parts[parts.length - 1];
  if (parts[0] === 'collections' && parts.length === 2) return shopCollections_()[last] || atNice_(last);
  if (AT.BRAND_RX.test(key)) return atNice_(last) + ' (كل منتجات البراند)';
  if (key === 'search') return 'صفحة البحث';
  return atNice_(last);
}
/* The words searched for, from a store search link (/search?q=makeup+brush), or ''. */
function searchQueryOf_(links) {
  for (const raw of links) {
    if (pageKeyOf_(raw) !== 'search') continue;
    const m = String(raw).match(/[?&]q=([^&#]+)/);
    if (m) { let q = m[1].replace(/\+/g, ' '); try { q = decodeURIComponent(q); } catch (e) { /* as is */ } return q.trim(); }
  }
  return '';
}
/* A search page → what its words name (a collection, a page, a product) or "بحث: <words>". */
function searchTarget_(q) {
  const m = atMatchSeg_(atCatalog_(), q);
  return m && m.F >= 0.6 ? m.label : 'بحث: ' + q;
}

/* ---------- what names can point to ---------- */
/*
 * Every store product (Shopify Stock / Products, with aliases), every collection, every page you named and every store
 * page this month's ads go to (auto-named). Words weighted by rarity (idf). Memoized for the run (resetCaches_).
 */
let AT_CAT_ = null;
function atCatalog_() {
  if (AT_CAT_) return AT_CAT_;
  const cands = [], seen = new Set(), df = new Map();
  const add = (label, kind, text, inProducts, used) => {
    const toks = Array.from(new Set(atTokens_(text)));
    if (!toks.length || !label) return;
    const k = kind + '|' + label + '|' + toks.join(' ');
    if (seen.has(k)) return;
    seen.add(k);
    cands.push({ label: label, kind: kind, toks: toks, inProducts: !!inProducts, used: !!used, title: kind === 'PRODUCT' ? label : '' });
  };
  const prods = products_(), inP = new Set(prods.map(p => cnorm_(p.name)));
  prods.forEach(p => { add(p.name, 'PRODUCT', p.name, true); (p.aliases || []).forEach(a => add(p.name, 'PRODUCT', a, true)); });
  shopCatalog_().list.forEach(x => add(x.title, 'PRODUCT', x.title, inP.has(x.n)));
  const named = pageNames_(), coll = shopCollections_();
  Object.keys(named).forEach(k => add(named[k], 'CATEGORY', named[k] + ' ' + k.split('/').pop().replace(/-/g, ' '), false, true));
  Object.keys(coll).forEach(h => add(coll[h], 'CATEGORY', coll[h], false, false));
  if (ss_().getSheetByName(APP.T.ADMAP)) {
    const keys = new Set();
    rawRows_(APP.T.ADMAP, ADMAP_HEADERS.length).forEach(r => String(r[AM.LINKS] || '').split(',').forEach(l => {
      const k = pageKeyOf_(l.trim());
      if (k && k !== CMAP.HOME && !/^products?\//.test(k) && !AT.GENERAL_RX.test(k) && !named[k]) keys.add(k);
    }));
    keys.forEach(k => { const n = autoPageName_(k); if (n) add(n, 'CATEGORY', n + ' ' + k.split('/').pop().replace(/-/g, ' '), false, true); });
  }
  cands.forEach(c => c.toks.forEach(t => df.set(t, (df.get(t) || 0) + 1)));
  const N = Math.max(cands.length, 1), idf = t => Math.log(1 + N / (df.get(t) || 0.5));
  // How broad a category word is: in how many category names it shows up ("Makeup" is in Face Makeup, Makeup Tools …;
  // "Brushes" in one). Between two categories that fit as well, the narrower one wins ("Brushes Makeup" → Brushes).
  const catDf = new Map();
  cands.forEach(c => { if (c.kind === 'CATEGORY') c.toks.forEach(t => catDf.set(t, (catDf.get(t) || 0) + 1)); });
  cands.forEach(c => { c.w = c.toks.reduce((s, t) => s + idf(t), 0); c.broad = c.toks.reduce((s, t) => s + (catDf.get(t) || 0), 0) / c.toks.length; });
  const index = new Map();
  cands.forEach((c, i) => c.toks.forEach(t => { if (!index.has(t)) index.set(t, []); index.get(t).push(i); }));
  AT_CAT_ = { cands: cands, index: index, idf: idf };
  return AT_CAT_;
}

/*
 * One part of a name → the best target, or null. F = how much of the target's words are in the part (P) and how much of
 * the part's words the target uses (R), weighted by rarity. Products you advertise (Products tab) and pages your ads use
 * get an edge. Rules, in order:
 *  - one advertised product holds every word of the part, and the part is a fair share of its name → it (the base product
 *    beats its bundles: fewest words);
 *  - a page your ads use holds every word → it ("Tools" → Tools & Accessories);
 *  - a collection / page that fits at least as well as any product → it ("Brushes Makeup" → Brushes);
 *  - a product that fits clearly (all its words there, or high score with a clear gap) → it;
 *  - 3 store products or more hold every word of a short part → that family ("Lingerie"), as a suggestion (⚠️);
 *  - else a weak suggestion.
 */
function atMatchSeg_(cat, seg) {
  const toks = Array.from(new Set(atTokens_(seg)));
  if (!toks.length) return null;
  const tset = new Set(toks), hitIdx = new Set();
  toks.forEach(t => (cat.index.get(t) || []).forEach(i => hitIdx.add(i)));
  const segW = toks.reduce((s, t) => s + cat.idf(t), 0);
  let bp = null, bp2 = null, bc = null, bcUsed = null, family = 0;
  const fullAdvertised = [];
  hitIdx.forEach(i => {
    const c = cat.cands[i], hitT = c.toks.filter(t => tset.has(t)), hit = hitT.reduce((s, t) => s + cat.idf(t), 0);
    const P = hit / c.w, R = hit / segW, F = P + R ? 2 * P * R / (P + R) : 0;
    const r = { label: c.label, kind: c.kind, F: F + (c.inProducts ? 0.1 : 0) + (c.used ? 0.1 : 0), P: P, R: R, nt: c.toks.length, broad: c.broad,
      exact: hitT.length === c.toks.length && hitT.length === toks.length };
    if (c.kind === 'CATEGORY') {
      const better = (a, b) => !b || a.F > b.F + 0.03 || (a.F >= b.F - 0.03 && a.broad < b.broad);
      if (better(r, bc)) bc = r;
      if (c.used && R >= 0.999 && better(r, bcUsed)) bcUsed = r;
      return;
    }
    if (R >= 0.999) { family++; if (c.inProducts) fullAdvertised.push(r); }
    if (!bp || r.F > bp.F) { if (bp && bp.label !== r.label) bp2 = bp; bp = r; }
    else if (r.label !== bp.label && (!bp2 || r.F > bp2.F)) bp2 = r;
  });
  if (bp) { bp.margin = bp.F - (bp2 ? bp2.F : 0); bp.runnerUp = bp2 ? bp2.label : ''; }
  const done = (x, strong, ok) => Object.assign(x, { strong: strong, ok: ok, seg: seg });
  if (fullAdvertised.length && !(bp && bp.exact)) {
    fullAdvertised.sort((a, b) => a.nt - b.nt || b.P - a.P);
    const top = fullAdvertised[0], nxt = fullAdvertised.find(x => x.label !== top.label);
    // …when the part says enough of it: one generic word ("Set") isn't a product.
    if ((!nxt || nxt.nt > top.nt) && top.P >= 0.25 && !(bcUsed && bcUsed.F >= top.F)) return done(top, true, true);
  }
  if (bcUsed && !(bp && bp.exact)) return done(bcUsed, true, true);
  const prodStrong = bp && (bp.exact || (bp.F >= 0.75 && bp.margin >= 0.12 && bp.P >= 0.6));
  if (bc && bc.F >= 0.6 && (!prodStrong || bc.F >= bp.F)) return done(bc, bc.F >= 0.7, true);
  if (prodStrong) return done(bp, true, true);
  // A family is a fair guess, not a fact (⚠️): you may want one product of it.
  if (family >= 3 && toks.length <= 3) return done({ label: seg.trim(), kind: 'CATEGORY', F: 0.7, P: 1, R: 1, family: family }, false, true);
  if (bp) return done(bp, false, bp.F >= 0.5 && bp.margin >= 0.05);
  return bc ? done(bc, false, bc.F >= 0.45) : null;
}
/* The best target named by any part of a name (or the whole name). */
function atMatchName_(cat, name) {
  const segs = atSegments_(name);
  let best = null;
  segs.concat(segs.length > 1 ? [name] : []).forEach(seg => {
    const m = atMatchSeg_(cat, seg);
    if (m && (!best || (m.strong && !best.strong) || (m.strong === best.strong && m.F > best.F))) best = m;
  });
  return best;
}

/*
 * The ad set's and ad's names (the campaign's was already tried), then every name word by word → a decision like
 * decideProduct_'s, or null. A store product not in Products yet comes back with add = its catalog entry (refreshAdMap_
 * adds it). Strong = ✅ (NAME), weak = ⚠️ (GUESS).
 */
function adNameGuess_(camp, set, ad) {
  for (const [nm, where] of [[set, 'الأد سِت'], [ad, 'الإعلان']]) {
    const t = campaignTarget_(nm);
    if (t.kind !== 'PRODUCT') continue;
    const p = productOfCatalog_(t);
    return { product: p || t.title, source: 'NAME', note: 'من اسم ' + where, add: p ? null : t };
  }
  const cat = atCatalog_();
  let best = null, where = '';
  [[camp, 'الكامبين'], [set, 'الأد سِت'], [ad, 'الإعلان']].forEach(x => {
    const m = atMatchName_(cat, x[0]);
    if (m && m.ok && (!best || (m.strong && !best.strong))) { best = m; where = x[1]; }
  });
  if (!best) return null;
  // The campaign's name fits several store products (campaignTarget_ said MANY): the pick is only a suggestion.
  const strong = best.strong && !(where === 'الكامبين' && campaignTarget_(camp).kind === 'MANY');
  const t = best.kind === 'PRODUCT' ? catalogByTitle_(best.label) : null;
  const p = t ? productOfCatalog_(t) : '';
  const what = best.family ? 'مجموعة ' + best.family + ' منتج فيها «' + best.seg + '»' : '«' + best.seg + '»';
  return { product: p || best.label, source: strong ? 'NAME' : 'GUESS', note: 'من اسم ' + where + ': ' + what,
    add: t && !p ? t : null };
}

/*
 * Ads the sheet still can't place, after every ad was decided: what the other ads of the same ad set go to (one answer,
 * or one at least twice as common), else what every decided ad of the campaign goes to (one answer only).
 * items: [{campKey, setKey, product, open}] — open = no evidence, no Override, no campaign choice. → Map index → product.
 */
function siblingFill_(items) {
  const group = keyOf => {
    const g = new Map();
    items.forEach(x => {
      if (x.open || !x.product) return;
      const k = keyOf(x);
      if (!g.has(k)) g.set(k, new Map());
      g.get(k).set(x.product, (g.get(k).get(x.product) || 0) + 1);
    });
    return g;
  };
  const bySet = group(x => x.setKey), byCamp = group(x => x.campKey), out = new Map();
  items.forEach((x, i) => {
    if (!x.open) return;
    const s = bySet.get(x.setKey), c = byCamp.get(x.campKey);
    const ranked = s ? Array.from(s.entries()).sort((a, b) => b[1] - a[1]) : [];
    if (ranked.length && (ranked.length === 1 || ranked[0][1] >= 2 * ranked[1][1])) { out.set(i, { product: ranked[0][0], where: 'الأد سِت' }); return; }
    if (c && c.size === 1) out.set(i, { product: Array.from(c.keys())[0], where: 'الكامبين' });
  });
  return out;
}

/* ---------- Meta: Instant Experience (read only) ---------- */
/* The links inside an Instant Experience (canvas): its buttons, photos, carousels and footer. [] when it can't be read. */
function canvasLinks_(canvasId) {
  const out = [], walk = (x, depth) => {
    if (!x || typeof x !== 'object' || depth > 6) return;
    Object.keys(x).forEach(k => {
      const v = x[k];
      if (typeof v === 'string' && /^https?:\/\//.test(v) && !/fbcdn|facebook\.com\/canvas|scontent/.test(v)) out.push(v);
      else if (v && typeof v === 'object') walk(v, depth + 1);
    });
  };
  try {
    const c = metaGet_(canvasId, { fields: 'body_elements' });
    const els = Array.isArray(c.body_elements) ? c.body_elements : (c.body_elements && c.body_elements.data) || [];
    walk(els, 0);
    els.slice(0, AT.MAX_CANVAS_ELEMENTS).forEach(e => {
      if (!e || !e.id || !timeLeft_()) return;
      try { walk(metaGet_(e.id, { fields: 'element_type,action,child_elements,elements' }), 0); }
      catch (x) { try { walk(metaGet_(e.id, { fields: 'action' }), 0); } catch (y) { /* this element has no link */ } }
    });
  } catch (e) { /* the token can't read it: the ad takes its ad set's target */ }
  return Array.from(new Set(out));
}

/* ---------- Meta Campaigns: what a messages ad is about ---------- */
let MSG_TOPIC_ = {};
function msgTopic_(camp, set, ad) {
  const key = [camp, set, ad].join('\u0001');
  if (key in MSG_TOPIC_) return MSG_TOPIC_[key];
  const strip = s => {
    let t = String(s || '');
    for (let i = 0; i < 5 && CNAME.MSG_RX.test(t); i++) t = t.replace(CNAME.MSG_RX, ' | ');
    return t.replace(/\bcamp\b/ig, ' ');
  };
  let out = '';
  for (const nm of [camp, set, ad]) {
    const t = campaignTargetOf_(strip(nm));
    if (t.kind === 'PRODUCT') { out = productOfCatalog_(t) || t.title; break; }
  }
  if (!out) {
    const cat = atCatalog_();
    for (const nm of [camp, set, ad]) { const m = atMatchName_(cat, strip(nm)); if (m && m.strong) { out = m.label; break; } }
  }
  MSG_TOPIC_[key] = out;
  return out;
}
