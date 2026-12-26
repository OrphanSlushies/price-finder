/* Price Finder — page extractor.
 * This function is injected into store pages with chrome.scripting.executeScript,
 * so it must stay completely self-contained (no outside variables or helpers).
 *
 * Three strategies:
 *  0. Card mode: the store config names the card element (e.g. Bing Shopping, whose links change on every load).
 *  1. Pattern mode: the store config gives a regex for product links (e.g. eBay /itm/123).
 *  2. Generic mode: works on almost any shopping site — finds repeated "cards" that
 *     contain a link, an image and a price.
 */
function PF_extract(cfg) {
  cfg = cfg || {};
  const out = { pageTitle: document.title || '', url: location.href, items: [], challenge: false, noResults: false, mode: '' };
  const body = document.body;
  if (!body) return out;

  const head = ((document.title || '') + ' ' + (body.innerText || '').slice(0, 800));
  if (/just a moment|pardon our interruption|security verification|checking your browser|verify you are (a )?human|are you a robot|robot check|press (&|and) hold|captcha|access denied|unusual traffic/i.test(head)) {
    out.challenge = true;
  }

  if (cfg.scroll) { try { window.scrollTo(0, document.body.scrollHeight); } catch (e) {} }

  const PRICE_RE = /(?:US\s?)?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:(?:\.|\s\.\s?)(\d{2})(?!\d))?/; // also "$ 12 . 21" (dollars and cents in separate boxes)
  // Class names that mark a price as not the real one (crossed-out "was" price, shipping, per-unit, monthly...).
  // Compared word by word (split on - _ spaces and camelCase), so "price-wrapper", "font-bold" or
  // "text-uppercase" no longer count as "per" / "old" (1.0.7).
  const BAD_CLASS_WORDS = new Set(['was', 'strike', 'striked', 'strikethrough', 'struck', 'orig', 'original', 'old', 'compare', 'compareat',
    'msrp', 'ship', 'shipping', 'unit', 'per', 'save', 'saving', 'savings', 'discount', 'coupon', 'installment', 'installments', 'monthly',
    'demoted', 'rrp', 'srp', 'listprice', 'regprice', 'regularprice', 'wasprice', 'oldprice', 'origprice', 'originalprice', 'strikeprice']);
  // "discount-price" can be the amount you save or the sale price you pay. Such a price is only used when the
  // listing shows no other one (1.1.1).
  const UNSURE_CLASS_WORDS = new Set(['save', 'discount']);
  let allowUnsure = false;
  const badPriceClass = (cls) => {
    const w = cls.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    for (let i = 0; i < w.length; i++) {
      if (BAD_CLASS_WORDS.has(w[i]) && !(allowUnsure && UNSURE_CLASS_WORDS.has(w[i]))) return true;
      if ((w[i] === 'list' || w[i] === 'reg' || w[i] === 'regular') && w[i + 1] === 'price') return true;
    }
    return false;
  };
  const txt = (el) => { try { return (el.innerText || el.textContent || '').replace(/ /g, ' '); } catch (e) { return ''; } };
  const clean = (s) => (s || '').replace(/[\u200b\u200c\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const toNum = (m) => m ? parseFloat(m[1].replace(/,/g, '') + (m[2] ? '.' + m[2] : '')) : null;
  const abs = (h) => { try { return new URL(h, location.href).href; } catch (e) { return null; } };
  const validHref = (a) => { const h = a.getAttribute('href') || ''; return h && !/^(#|javascript:|mailto:|tel:)/i.test(h); };

  const isStruck = (el) => {
    for (let n = el, i = 0; n && i < 4; n = n.parentElement, i++) {
      const tag = n.tagName;
      if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') return true;
      const cls = typeof n.className === 'string' ? n.className : '';
      if (badPriceClass(cls)) return true;
      try { if (getComputedStyle(n).textDecorationLine.includes('line-through')) return true; } catch (e) {}
    }
    return false;
  };

  // Store config selectors: "css" reads the text, "css@attr" reads an attribute.
  const read = (card, sel) => {
    const [, css, attr] = sel.match(/^(.*?)(?:@([\w-]+))?$/);
    try {
      const el = card.matches(css) ? card : card.querySelector(css);
      if (!el) return '';
      if (attr) return clean(el.getAttribute(attr));
      // join the pieces with spaces, so <b>Brand</b><span>Name</span> doesn't become "BrandName"
      const parts = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) parts.push(w.currentNode.nodeValue);
      return clean(parts.join(' '));
    } catch (e) { return ''; }
  };
  const MONTHLY_RE = /\$\s?[\d.,]+\s*(?:\/|per|a)\s*mo(?:nth)?\b/i; // "$29.17/mo" is not the price

  // A box holding "$17.99 $10.00" where the first is the old price: skip the box, its parts are checked one by one.
  const holdsOldPrice = (el) => [...el.querySelectorAll('*')].some((x) =>
    (/^(S|DEL|STRIKE)$/.test(x.tagName) || badPriceClass(typeof x.className === 'string' ? x.className : '')) && PRICE_RE.test(x.textContent || ''));

  // Elements whose class mentions price.
  function priceFromClass(card) {
    let els = [];
    try { els = [...card.querySelectorAll('[class*="price" i], [data-testid*="price" i], [itemprop="price"]')]; } catch (e) {}
    for (const el of els) {
      if (isStruck(el) || holdsOldPrice(el)) continue;
      const t = clean(txt(el));
      if (t.length > 60) continue;
      if (/^(was|list|reg|msrp|save|original)/i.test(t) || MONTHLY_RE.test(t)) continue;
      if (allowUnsure && /\b(?:saved?|savings?|off|discount|coupon)\b/i.test(t)) continue; // "$30 off"
      const m = t.match(PRICE_RE);
      if (m) return { value: toNum(m), text: m[0] };
    }
    return null;
  }

  function findPrice(card) {
    // 0) the store config says where the price is
    if (cfg.price) {
      const m = read(card, cfg.price).match(PRICE_RE);
      if (m) return { value: toNum(m), text: m[0] };
    }
    // 1) elements whose class mentions price
    const byClass = priceFromClass(card);
    if (byClass) return byClass;
    // 2) any text node with a $ amount, skipping struck-through / "was" prices
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const el = node.parentElement;
      let t = node.nodeValue;
      if (el && /^\s*\$\s*$/.test(t)) { // "$" on its own: the number is in a neighbouring element (Home Depot, Finish Line)
        t = clean(txt(el));
        if (!/\d/.test(t)) t = clean(txt(el.parentElement || el));
        if (t.length > 40) continue;
      }
      if (!/\$\s?\d/.test(t)) continue;
      if (!el || isStruck(el)) continue;
      const context = clean(txt(el.parentElement || el)).slice(0, 80);
      if (/^(was|list|reg\.?|msrp|save|you save|versus|previous price|original price)\b/i.test(context)) continue;
      if (/(shipping|delivery)\b/i.test(t) && /\+/.test(t)) continue;
      if (MONTHLY_RE.test(t)) continue;
      const m = t.match(PRICE_RE);
      if (m) return { value: toNum(m), text: m[0] };
    }
    // 3) nothing else: a price in a "discount" or "save" box is the sale price
    allowUnsure = true;
    try { return priceFromClass(card); } finally { allowUnsure = false; }
  }

  function findImage(card) {
    for (const img of card.querySelectorAll('img')) {
      let src = img.currentSrc || img.getAttribute('src') || '';
      if (!src || src.startsWith('data:') || /1x1|pixel|spacer|blank\.gif/i.test(src)) {
        src = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || '';
        const ss = img.getAttribute('srcset') || img.getAttribute('data-srcset');
        if (!src && ss) src = ss.split(',')[0].trim().split(' ')[0];
      }
      if (src && !src.startsWith('data:')) {
        const w = img.naturalWidth || 100; // pictures aren't downloaded while reading, so only trust a loaded size
        if (w && w < 30) continue; // tiny icons
        return abs(src);
      }
    }
    return null;
  }

  function findTitle(card, links) {
    if (cfg.title) {
      const t = cfg.title.map((sel) => read(card, sel)).filter(Boolean);
      // brand + name, unless the name already starts with the brand
      const s = t.filter((x, i) => i === t.length - 1 || !t[t.length - 1].toLowerCase().startsWith(x.toLowerCase())).join(' ');
      if (s.length >= 4) return s.slice(0, 250);
    }
    const fix = (s) => clean(s)
      .replace(/^option: .{1,40}? of (?=\S)/i, '').replace(/,\s*free shipping$/i, '') // Crutchfield color swatches
      .replace(/\.\s+(?:on sale for\s*)?\$\d.*$/i, '') // Zappos link labels: "Name. Color X. $95.00. 4.8 stars"
     .replace(/opens in a new (window|tab)( or tab)?/ig, '').replace(/^new listing\s*/i, '').replace(/^sponsored\s*/i, '').trim();
    const ok = (s) => s.length >= 4 && s.length <= 250 && !/^\s*(US\s?)?\$/.test(s) &&
      !/^(add to cart|see (details|options)|shop now|view|compare|save|free shipping|sponsored|ad)$/i.test(s) &&
      !/^[A-Z][a-zA-Z.' -]+,\s?[A-Z]{2}$/.test(s) && // "Brooklyn, NY"
      !/^\d[\d,.]*\s?k?\s?(miles|mi|km)\b/i.test(s);
    const pick = (arr) => { const g = arr.map(fix).filter(ok).sort((a, b) => b.length - a.length); return g[0] || ''; };
    // 1) headings / title elements
    const heads = [];
    card.querySelectorAll('h1,h2,h3,h4,[class*="title" i],[itemprop="name"],[data-testid*="title" i],[data-testid*="name" i]').forEach((el) => heads.push(txt(el)));
    let t = pick(heads.filter((s) => !/\n/.test(s.trim())).concat(heads.flatMap((s) => s.split('\n'))));
    if (t.length >= 6) return t;
    // 2) link title / aria-label attributes
    t = pick(links.flatMap((a) => [a.getAttribute('title') || '', a.getAttribute('aria-label') || '']));
    if (t.length >= 6) return t;
    // 3) individual lines of link text (cards like Marketplace: price / title / location)
    t = pick(links.flatMap((a) => txt(a).split('\n')));
    if (t) return t;
    // 4) image alt text
    const img = card.querySelector('img[alt]');
    return img ? pick([img.getAttribute('alt')]) : '';
  }

  // "New" as in brand new, not as in New Balance, New York or a "New listing" badge.
  const NOT_NEW = /\bnew[\s-]+(?:balance|york(?:er|ers)?|jersey|england|orleans|mexico|zealand|hampshire|haven|delhi|era|order|edition|age|wave|world|vegas|horizons?|leaf|super|(?:nintendo )?[23]ds|listings?|arrivals?|markdowns?|low(?:er)? price|price)\b/g;

  function details(card, title) {
    const t = clean(txt(card));
    const low = (title + ' ' + t).toLowerCase();
    const d = {};
    const ship = t.match(/\+\s?\$\s?([\d,]+(?:\.\d{2})?)\s*(?:shipping|delivery|ship)/i) || t.match(/\$\s?([\d,]+(?:\.\d{2})?)\s*(?:shipping|delivery)/i);
    if (/free (shipping|delivery|standard shipping|2-day)/i.test(t)) d.shipping = 0;
    else if (ship) d.shipping = parseFloat(ship[1].replace(/,/g, ''));
    const bids = t.match(/(\d+)\s+bids?\b/i);
    if (bids) d.bids = parseInt(bids[1], 10);
    const left = t.match(/((?:\d+\s?[dhms]\s*){1,4})left\b/i);
    if (left) {
      let ms = 0;
      left[1].replace(/(\d+)\s?([dhms])/gi, (_, n, u) => { ms += parseInt(n, 10) * { d: 864e5, h: 36e5, m: 6e4, s: 1e3 }[u.toLowerCase()]; });
      if (ms) d.endsAt = Date.now() + ms;
    }
    const sold = t.match(/sold\s+([A-Z][a-z]{2}\s+\d{1,2},\s+\d{4})/);
    if (sold) { const dt = Date.parse(sold[1]); if (!isNaN(dt)) d.soldAt = dt; }
    if (/best offer/i.test(t)) d.bestOffer = true;
    const seller = t.match(/([A-Za-z0-9_.\-*]{3,40})\s+([\d.]+)%\s+positive\s*\(([\d,.]+K?)\)/i);
    if (seller) d.seller = `${seller[1]} · ${seller[2]}% (${seller[3]})`;
    if (cfg.seller) { const s = read(card, cfg.seller); if (s) d.seller = s.slice(0, 60); }
    if (/(?<!almost )\b(?:out of stock|sold out|notify me|email me when)\b/i.test(t) || /^sold$/im.test(txt(card))) d.oos = true;
    let cond = null;
    if (/for parts|parts only|not working|\bas[- ]is\b/.test(low)) cond = 'parts';
    else if (/open[- ]box/.test(low)) cond = 'openbox';
    else if (/refurb|renewed|remanufactured/.test(low)) cond = 'refurb';
    else if (/pre-owned|preowned|\bused\b|like new|excellent condition|good condition|very good|second ?hand/.test(low) || (cfg.defaultCondition !== 'new' && /\bmint\b/.test(low))) cond = 'used'; // new clothes come in the color mint
    else if (/\bnew\b|sealed/.test(low.replace(NOT_NEW, ' '))) cond = 'new';
    d.condition = cond || cfg.defaultCondition || 'new';
    d.cardText = t.slice(0, 400);
    return d;
  }

  // ---------- strategy 0: card element named by the store config ----------
  // Bing's links are redirects that differ on every load; the real address is inside them (u=a1<base64>).
  const unwrap = (h) => {
    try {
      const u = new URL(h, location.href);
      if (!/(^|\.)bing\.com$/.test(u.hostname)) return u.href;
      const p = u.searchParams.get('u') || '';
      if (!p.startsWith('a1')) return u.href;
      const real = new URL(atob(p.slice(2).replace(/-/g, '+').replace(/_/g, '/')), location.href);
      return /^https?:$/.test(real.protocol) ? real.href : u.href;
    } catch (e) { return h; }
  };
  function cardMode() {
    const items = [];
    for (const card of document.querySelectorAll(cfg.cards)) {
      const links = [...card.querySelectorAll('a[href]')].filter(validHref);
      if (card.matches('a[href]')) links.unshift(card);
      if (!links.length) continue;
      const url = unwrap(links[0].href);
      items.push({ key: (cfg.key && card.getAttribute(cfg.key)) || url, card, links, url });
    }
    return items;
  }

  // ---------- strategy 1: product-link pattern ----------
  function patternMode() {
    let re;
    try { re = new RegExp(cfg.pattern, 'i'); } catch (e) { return []; }
    const keyOf = new Map();
    const getKey = (a) => {
      if (keyOf.has(a)) return keyOf.get(a);
      let h = a.href || '';
      if (/%2F/i.test(h)) { try { h += ' ' + decodeURIComponent(h); } catch (e) {} }
      const m = h.match(re);
      const k = m ? (m.slice(1).find(Boolean) || m[0]) : null;
      keyOf.set(a, k);
      return k;
    };
    const groups = new Map();
    for (const a of document.querySelectorAll('a[href]')) {
      const k = getKey(a);
      if (!k) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(a);
    }
    const keysIn = (el) => { const s = new Set(); el.querySelectorAll('a[href]').forEach((a) => { const k = getKey(a); if (k) s.add(k); }); return s; };
    const items = [];
    for (const [k, links] of groups) {
      let card = links[0];
      for (let i = 0; i < 14 && card.parentElement && card.parentElement !== body; i++) {
        if (keysIn(card.parentElement).size > 1) break;
        card = card.parentElement;
      }
      items.push({ key: k, card, links });
    }
    return items;
  }

  // ---------- strategy 2: generic card finder ----------
  function genericMode() {
    const cards = new Set();
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let node, seen = 0;
    while ((node = walker.nextNode()) && seen < 3000) {
      if (!/\$\s?\d|^\s*\$\s*$/.test(node.nodeValue)) continue; // "$12", or a "$" on its own
      seen++;
      let el = node.parentElement;
      for (let i = 0; el && el !== body && i < 12; i++, el = el.parentElement) {
        const hasLink = el.matches('a[href]') || el.querySelector('a[href]');
        const hasImg = el.querySelector('img');
        if (hasLink && hasImg) { cards.add(el); break; }
      }
    }
    // group cards by their parent: the parent holding the most cards is the result list.
    // Grids split into rows are joined by matching the parents' tag + class.
    const byParent = new Map();
    for (const c of cards) {
      const p = c.parentElement;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(c);
    }
    let bestParent = null, bestCount = 0;
    for (const [p, list] of byParent) if (list.length > bestCount) { bestParent = p; bestCount = list.length; }
    const psig = (p) => p ? p.tagName + '|' + (typeof p.className === 'string' ? p.className : '') : '';
    let best = [];
    if (bestCount >= 2) {
      const want = psig(bestParent);
      for (const [p, list] of byParent) if (p === bestParent || (psig(p) === want && want.includes('|') && list.length >= 1)) best.push(...list);
    } else best = [...cards];
    // drop cards that contain other cards (containers)
    best = best.filter((c) => !best.some((o) => o !== c && c.contains(o)));
    return best.map((card) => {
      const links = [...card.querySelectorAll('a[href]')].filter(validHref);
      if (card.matches('a[href]')) links.unshift(card);
      // main link = the one with most text, else first
      const main = links.slice().sort((a, b) => clean(txt(b)).length - clean(txt(a)).length)[0];
      const href = main ? abs(main.getAttribute('href')) : null;
      return { key: href ? href.split('#')[0].replace(/[?&](ref|utm_[a-z]+|tracking|sr|qid|pf_rd_[a-z])=[^&]*/gi, '') : null, card, links: main ? [main, ...links] : links };
    }).filter((x) => x.key);
  }

  let raw = [];
  if (cfg.cards) { raw = cardMode(); out.mode = 'cards'; }
  if (!raw.length && cfg.pattern) { raw = patternMode(); out.mode = 'pattern'; }
  if (!raw.length) { raw = genericMode(); out.mode = 'generic'; }

  // eBay (and others) append "results matching fewer words" — drop everything after it
  let cutoff = null;
  if (cfg.cutoffText) {
    const re = new RegExp(cfg.cutoffText, 'i');
    const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) { if (re.test(n.nodeValue)) { cutoff = n.parentElement; break; } }
  }

  const seenKeys = new Set();
  let rank = 0;
  for (const r of raw) {
    if (seenKeys.has(r.key)) continue;
    if (cutoff && (cutoff.compareDocumentPosition(r.card) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const cardText = txt(r.card);
    if (cardText.length > 4000) continue; // grabbed a whole container
    const title = findTitle(r.card, r.links);
    const price = findPrice(r.card);
    if (!title || !price || !price.value) continue;
    if (/^shop on ebay$/i.test(title)) continue;
    const link = r.url || r.links.map((a) => abs(a.getAttribute('href'))).find(Boolean);
    seenKeys.add(r.key);
    out.items.push(Object.assign({
      key: r.key,
      title,
      price: price.value,
      url: link,
      image: findImage(r.card),
      rank: rank++,
    }, details(r.card, title)));
    if (out.items.length >= 200) break;
  }

  if (!out.items.length) {
    out.noResults = /no (exact )?(results|matches|items)|0 results|did not match any|couldn.t find|we found 0|nothing (matched|found)/i.test(head + ' ' + (body.innerText || '').slice(0, 4000));
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = { PF_extract };
