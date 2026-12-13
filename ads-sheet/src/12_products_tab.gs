/* ---------- Units sold from Shopify line items "Title x2 | Title2 x1" ---------- */
function lineItems_(raw) {
  return String(raw || '').split(/\s\|\s|\r?\n/).map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(.*?)\s+x\s*(\d+)\s*$/i);
    return m ? { title: m[1].trim(), qty: Number(m[2]) } : { title: s, qty: 1 };
  });
}
function productNameOf_(title) {
  const n = norm_(title), p = products_().find(x => norm_(x.name) === n || x.aliases.indexOf(n) >= 0);
  return p ? p.name : String(title).trim();
}

/* The tab "المنتجات" (writeProductsTab_) isn't drawn since 1.108.0: nothing read it. */
