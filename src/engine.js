/* Price Finder — search engine shared by the app page and the background worker. */
/* global PF_extract */

const PF = (() => {
  // Store groups, shown as buttons under the search box. Picking a group searches its stores plus
  // the "general" ones that sell a bit of everything.
  const CATS = [
    { id: 'general', name: 'General' },
    { id: 'cameras', name: 'Cameras' },
    { id: 'electronics', name: 'Electronics' },
    { id: 'knives', name: 'Knives' },
    { id: 'clothing', name: 'Shoes & clothing' },
    { id: 'home', name: 'Home, tools & odd items' },
  ];

  const DEFAULT_SITES = [
    // id, name, search URL ({q} = query), default condition, product-link pattern (optional), enabled
    // cats: groups the store belongs to. since: version that added it (older saved watches skip it).
    // cards/key/title/price/seller: CSS hints for the extractor, for stores the generic reader gets wrong.
    { id: 'ebay', cats: ['general'], name: 'eBay', builtin: true, enabled: true, cond: 'used', color: '#3665f3',
      url: 'https://www.ebay.com/sch/i.html?_nkw={q}&_ipg=120', pattern: '/itm/(?:[^/?]+/)?(\\d{9,})', cutoff: 'matching fewer words' },
    { id: 'amazon', cats: ['general'], name: 'Amazon', enabled: true, cond: 'new', color: '#ff9900',
      url: 'https://www.amazon.com/s?k={q+}', pattern: '/(?:dp|gp/product)/([A-Z0-9]{10})' },
    { id: 'bh', cats: ['cameras', 'electronics'], name: 'B&H Photo', enabled: true, cond: 'new', color: '#e2231a',
      url: 'https://www.bhphotovideo.com/c/search?q={q}', pattern: '/c/product/(\\d+)-' },
    { id: 'adorama', cats: ['cameras', 'electronics'], name: 'Adorama', enabled: true, cond: 'new', color: '#d71920',
      url: 'https://www.adorama.com/l/?searchinfo={q+}', pattern: '^https?://www\\.adorama\\.com/([a-z0-9]+)\\.html' },
    { id: 'keh', cats: ['cameras'], name: 'KEH', enabled: true, cond: 'used', color: '#00a3e0',
      url: 'https://www.keh.com/shop/catalogsearch/result/?q={q+}', pattern: 'keh\\.com/shop/(?!catalogsearch)([a-z0-9-]+)\\.html' },
    { id: 'mpb', cats: ['cameras'], name: 'MPB', enabled: true, cond: 'used', color: '#7b61ff',
      url: 'https://www.mpb.com/en-us/search?q={q}', pattern: '/en-us/product/([a-z0-9-]+)' },
    { id: 'bestbuy', cats: ['electronics', 'cameras'], name: 'Best Buy', enabled: true, cond: 'new', color: '#0046be',
      url: 'https://www.bestbuy.com/site/searchpage.jsp?st={q}', pattern: '' },
    { id: 'walmart', cats: ['general'], name: 'Walmart', enabled: true, cond: 'new', color: '#0071ce',
      url: 'https://www.walmart.com/search?q={q}', pattern: '/ip/(?:[^/]+/)?(\\d{5,})' },
    { id: 'fbm', cats: ['general'], name: 'FB Marketplace', enabled: true, cond: 'used', color: '#1877f2',
      url: 'https://www.facebook.com/marketplace/search/?query={q}', pattern: '/marketplace/item/(\\d+)' },
    { id: 'mercari', cats: ['general'], name: 'Mercari', enabled: true, cond: 'used', color: '#5356ee',
      url: 'https://www.mercari.com/search/?keyword={q}', pattern: '/item/(m\\d+)' },
    { id: 'reverb', cats: ['electronics'], name: 'Reverb', enabled: false, cond: 'used', color: '#f56d24',
      url: 'https://reverb.com/marketplace?query={q}', pattern: '/item/(\\d+)' },
    { id: 'swappa', cats: ['electronics'], name: 'Swappa', enabled: false, cond: 'used', color: '#56b24a',
      url: 'https://swappa.com/search?q={q}', pattern: '' },
    { id: 'offerup', cats: ['general'], name: 'OfferUp', enabled: false, cond: 'used', color: '#00ab80',
      url: 'https://offerup.com/search?q={q}', pattern: '/item/detail/([\\w-]+)' },
    { id: 'goodwill', cats: ['general'], name: 'ShopGoodwill', enabled: false, cond: 'used', color: '#1f5fa8',
      url: 'https://shopgoodwill.com/categories/listing?st={q}', pattern: '/item/(\\d+)' },
    { id: 'backmarket', cats: ['electronics'], name: 'Back Market', enabled: true, cond: 'refurb', color: '#111111',
      url: 'https://www.backmarket.com/en-us/search?q={q}', pattern: '/en-us/p/([\\w-]+(?:/[\\w-]{36})?)' },
    { id: 'newegg', cats: ['electronics'], name: 'Newegg', enabled: true, cond: 'new', color: '#f7a21b',
      url: 'https://www.newegg.com/p/pl?d={q+}', pattern: 'newegg\\.com/(?:[^/]+/)?p/(?!pl)([\\w-]+)' },
    { id: 'target', cats: ['electronics', 'clothing', 'home'], name: 'Target', enabled: true, cond: 'new', color: '#cc0000',
      url: 'https://www.target.com/s?searchTerm={q}', pattern: '/-/A-(\\d+)' },
    { id: 'craigslist', cats: ['general'], name: 'Craigslist', enabled: false, cond: 'used', color: '#5a2d82',
      url: 'https://newyork.craigslist.org/search/sss?query={q}', pattern: '' },
    // ----- added in 1.1.0 -----
    // Bing Shopping covers thousands of small shops at once, which is how odd items get found.
    { id: 'bing', cats: ['general'], since: '1.1.0', name: 'Web shops (Bing)', enabled: true, cond: 'new', color: '#0f7b83',
      url: 'https://www.bing.com/shop?q={q+}', pattern: '', cards: '.br-item', key: 'data-offerid',
      title: ['.br-titlelink [title]@title'], price: '.br-standardPrice:not(.demoted)', seller: '.br-seller' },
    { id: 'microcenter', cats: ['electronics'], since: '1.1.0', name: 'Micro Center', enabled: true, cond: 'new', color: '#c8102e',
      url: 'https://www.microcenter.com/search/search_results.aspx?Ntt={q+}', pattern: '/product/(\\d+)/',
      title: ['a[data-brand]@data-brand', 'a[data-brand]@data-name'] },
    { id: 'crutchfield', cats: ['electronics'], since: '1.1.0', name: 'Crutchfield', enabled: true, cond: 'new', color: '#1b4f91',
      url: 'https://www.crutchfield.com/shopsearch/{q_}.html', pattern: '' },
    { id: 'abt', cats: ['electronics'], since: '1.1.0', name: 'Abt', enabled: true, cond: 'new', color: '#b3272d',
      url: 'https://www.abt.com/resources/pages/search.php?keywords={q+}', pattern: '/p/(\\d+)\\.html' },
    { id: 'monoprice', cats: ['electronics'], since: '1.1.0', name: 'Monoprice', enabled: true, cond: 'new', color: '#00796b',
      url: 'https://www.monoprice.com/search/index?keyword={q+}', pattern: '/product\\?p_id=(\\d+)',
      title: ['a.search-result-item-title'] },
    { id: 'gamestop', cats: ['electronics'], since: '1.1.0', name: 'GameStop', enabled: true, cond: 'new', color: '#b00020',
      url: 'https://www.gamestop.com/search/?q={q+}', pattern: '/products/[^/]+/(\\w+)\\.html' },
    { id: 'bladehq', cats: ['knives'], since: '1.1.0', name: 'Blade HQ', enabled: true, cond: 'new', color: '#8a1c1c',
      url: 'https://www.bladehq.com/?search={q+}', pattern: '/item--[^/?]*?--(\\d+)' },
    { id: 'dlt', cats: ['knives'], since: '1.1.0', name: 'DLT Trading', enabled: true, cond: 'new', color: '#3f5f3a',
      url: 'https://www.dlttrading.com/searchresults.html?search_query={q+}', pattern: '' },
    { id: 'smkw', cats: ['knives'], since: '1.1.0', name: 'Smoky Mtn Knife Works', enabled: true, cond: 'new', color: '#5b4636',
      url: 'https://smkw.com/shop/?search_query={q+}', pattern: '' },
    { id: 'wmk', cats: ['knives'], since: '1.1.0', name: 'White Mountain Knives', enabled: true, cond: 'new', color: '#35607a',
      url: 'https://whitemountainknives.com/ssearch/?search_query={q+}', pattern: '' },
    { id: 'zappos', cats: ['clothing'], since: '1.1.0', name: 'Zappos', enabled: true, cond: 'new', color: '#0a4a7a',
      url: 'https://www.zappos.com/search?term={q+}', pattern: '/product/(\\d+(?:/color/\\d+)?)' },
    { id: 'finishline', cats: ['clothing'], since: '1.1.0', name: 'Finish Line', enabled: true, cond: 'new', color: '#1f3fa6',
      url: 'https://www.finishline.com/search?query={q+}', pattern: '/pdp/[^/]+/(prod\\d+/\\w+/\\w+)' },
    { id: 'nike', cats: ['clothing'], since: '1.1.0', name: 'Nike', enabled: true, cond: 'new', color: '#d9480f',
      url: 'https://www.nike.com/w?q={q}', pattern: 'nike\\.com/t/[^/]+/([\\w-]+)',
      title: ['.product-card__title', '.product-card__subtitle'] },
    { id: 'adidas', cats: ['clothing'], since: '1.1.0', name: 'adidas', enabled: true, cond: 'new', color: '#2f6f6a',
      url: 'https://www.adidas.com/us/search?q={q+}', pattern: '/us/[^/]+/([A-Z0-9]{6})\\.html' },
    { id: 'kohls', cats: ['clothing'], since: '1.1.0', name: "Kohl's", enabled: true, cond: 'new', color: '#7a003c',
      url: 'https://www.kohls.com/search.jsp?search={q+}', pattern: '/product/prd-(\\w+)/' },
    { id: 'macys', cats: ['clothing'], since: '1.1.0', name: "Macy's", enabled: true, cond: 'new', color: '#c4122f',
      url: 'https://www.macys.com/shop/search?keyword={q+}', pattern: '/shop/product/.*[?&]ID=(\\d+)',
      title: ['.product-brand', '.product-name'] },
    { id: 'goat', cats: ['clothing'], since: '1.1.0', name: 'GOAT', enabled: true, cond: 'new', color: '#444444',
      url: 'https://www.goat.com/search?query={q+}', pattern: '' },
    { id: 'stockx', cats: ['clothing'], since: '1.1.0', name: 'StockX', enabled: true, cond: 'new', color: '#006340',
      url: 'https://stockx.com/search?s={q+}', pattern: '' },
    { id: 'poshmark', cats: ['clothing'], since: '1.1.0', name: 'Poshmark', enabled: true, cond: 'used', color: '#822432',
      url: 'https://poshmark.com/search?query={q}', pattern: '/listing/[^/?]*-([0-9a-f]{24})' },
    { id: 'grailed', cats: ['clothing'], since: '1.1.0', name: 'Grailed', enabled: true, cond: 'used', color: '#333a56',
      url: 'https://www.grailed.com/shop?query={q}', pattern: '/listings/(\\d+)' },
    { id: 'depop', cats: ['clothing'], since: '1.1.0', name: 'Depop', enabled: true, cond: 'used', color: '#c2241c',
      url: 'https://www.depop.com/search/?q={q+}', pattern: '/products/([\\w-]+)', title: ['img[alt]@alt'] },
    { id: 'homedepot', cats: ['home'], since: '1.1.0', name: 'Home Depot', enabled: true, cond: 'new', color: '#d9560b',
      url: 'https://www.homedepot.com/s/{q}', pattern: '/p/[^/]+/(\\d{6,})',
      title: ['[data-testid="attribute-brandname-inline"]', '[data-testid="attribute-product-label"]'] },
    { id: 'eastwood', cats: ['home'], since: '1.1.0', name: 'Eastwood', enabled: true, cond: 'new', color: '#9a1b1e',
      url: 'https://www.eastwood.com/search?q={q+}', pattern: '' },
    { id: 'etsy', cats: ['home', 'clothing'], since: '1.1.0', name: 'Etsy', enabled: true, cond: 'new', color: '#d5641c',
      url: 'https://www.etsy.com/search?q={q+}', pattern: '/listing/(\\d+)' },
  ];

  const DEFAULT_SETTINGS = {
    sites: DEFAULT_SITES,
    concurrency: 6,
    showWindow: false,
    includeShipping: true,
    watchHours: 6,
    ebaySold: true,
  };

  const COND_LABEL = { new: 'New', used: 'Used', openbox: 'Open box', refurb: 'Refurbished', parts: 'For parts' };

  // ---------- storage ----------
  const get = (k) => new Promise((r) => chrome.storage.local.get(k, (v) => r(v[k])));
  const set = (obj) => new Promise((r) => chrome.storage.local.set(obj, r));

  // The app page and the background check both change these lists. Waiting for each other, and always starting
  // from what is stored right now, keeps one from undoing the other's change (1.1.1).
  const locked = (name, fn) => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('pf-' + name, fn) : fn());
  /** Change the watched searches: fn gets the current list and changes it in place. Returns the list. */
  const editWatches = (fn) => locked('watches', async () => {
    const watches = (await get('watches')) || [];
    fn(watches);
    await set({ watches });
    return watches;
  });

  async function getSettings() {
    const s = Object.assign({}, DEFAULT_SETTINGS, (await get('settings')) || {});
    // v1.0.3: the default went from 4 to 6 sites at once; move people still on the old default.
    if (!s.speedV) { if (s.concurrency === 4) s.concurrency = 6; s.speedV = 1; }
    // add any new built-in sites from updates
    const byId = new Map(DEFAULT_SITES.map((d) => [d.id, d]));
    const ids = new Set(s.sites.map((x) => x.id));
    for (const d of DEFAULT_SITES) if (!ids.has(d.id)) s.sites.push(Object.assign({}, d));
    for (const x of s.sites) {
      const d = byId.get(x.id);
      if (!d) { if (!x.cats) x.cats = ['general']; continue; } // a store you added
      // how a built-in store is grouped and read comes from the add-on, so fixes reach saved settings;
      // your on/off choice and any address you edited stay
      for (const k of ['cats', 'since', 'cards', 'key', 'title', 'price', 'seller']) { if (d[k] === undefined) delete x[k]; else x[k] = d[k]; }
      if (x.url === d.url) x.pattern = d.pattern;
    }
    // v1.1.0: groups keep searches short, so these three built-ins are now on by default. Done once.
    if (!s.groupsV) { for (const x of s.sites) if (['newegg', 'backmarket', 'target'].includes(x.id)) x.enabled = true; s.groupsV = 1; }
    return s;
  }
  const saveSettings = (s) => set({ settings: s });

  // ---------- URLs ----------
  function fillUrl(tpl, q) {
    return tpl.replace(/\{q\+\}/g, encodeURIComponent(q).replace(/%20/g, '+')).replace(/\{q_\}/g, encodeURIComponent(q).replace(/%20/g, '_')).replace(/\{q\}/g, encodeURIComponent(q));
  }

  /** Is this store part of the picked group? "all" = every store; no group = a watch saved before 1.1.0. */
  function inCat(site, cat) {
    if (cat === 'all') return true;
    if (!cat) return !site.since;
    const c = site.cats || ['general'];
    return c.includes(cat) || c.includes('general');
  }

  function buildJobs(query, settings, opts = {}) {
    const jobs = [];
    for (const site of settings.sites) {
      if (!site.enabled || !inCat(site, opts.cat)) continue;
      if (opts.onlySites && !opts.onlySites.includes(site.id)) continue;
      const base = fillUrl(site.url, query);
      const cfg = { pattern: site.pattern || '', defaultCondition: site.cond || 'new', cutoffText: site.cutoff || '', scroll: true,
        cards: site.cards || '', key: site.key || '', title: site.title || null, price: site.price || '', seller: site.seller || '' };
      if (site.id === 'ebay') {
        const price = (opts.min ? `&_udlo=${opts.min}` : '') + (opts.max ? `&_udhi=${opts.max}` : '');
        jobs.push({ site, kind: 'main', url: base + '&_sop=12' + price, cfg });
        jobs.push({ site, kind: 'auction', url: base + '&LH_Auction=1&_sop=1' + price, cfg });
        jobs.push({ site, kind: 'newest', url: base + '&_sop=10' + price, cfg });
        if (settings.ebaySold && !opts.skipSold) jobs.push({ site, kind: 'sold', url: base + '&LH_Sold=1&LH_Complete=1&_sop=13' + price, cfg });
      } else {
        jobs.push({ site, kind: 'main', url: base, cfg });
      }
    }
    return jobs;
  }

  // ---------- tab scraping ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function openWorkWindow(show) {
    const opts = show ? { url: 'about:blank', focused: false, width: 1100, height: 800 } : { url: 'about:blank', state: 'minimized' };
    try { return await chrome.windows.create(opts); }
    catch (e) { return chrome.windows.create({ url: 'about:blank', focused: false, width: 600, height: 500, left: 0, top: 0 }); }
  }

  // Firefox: read each store in a hidden tab of the window you are already in, so no extra
  // window opens and no tabs show up in the tab strip. Needs the "tabHide" permission.
  // Falls back to the separate work window when tabs can't be hidden (Chrome) or when
  // "Show the search window" is on.
  async function openWorkspace(show) {
    if (!show && chrome.tabs && typeof chrome.tabs.hide === 'function') {
      try {
        const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
        if (w && w.id !== undefined && !w.incognito) return { windowId: w.id, hide: true, own: false };
      } catch (e) { /* no normal window open: use a work window */ }
    }
    const win = await openWorkWindow(show);
    return { windowId: win.id, hide: false, own: true };
  }

  // Speed: skip downloading pictures, video and fonts in the tabs we read. The listings'
  // image addresses are still in the page, so thumbnails still show in the results.
  const scrapeTabs = new Set();
  let blockerOn = false;
  function startBlocker() {
    if (blockerOn) return;
    blockerOn = true;
    try {
      chrome.webRequest.onBeforeRequest.addListener(
        (d) => (scrapeTabs.has(d.tabId) ? { cancel: true } : {}),
        { urls: ['<all_urls>'], types: ['image', 'imageset', 'media', 'font'] },
        ['blocking']
      );
    } catch (e) { /* not available (Chrome MV3): pages just load in full */ }
  }

  async function scrapeTab(ws, job, timeout = 25000) {
    startBlocker();
    let tab;
    try { tab = await chrome.tabs.create({ windowId: ws.windowId, url: job.url, active: false }); }
    catch (e) { return { status: 'error', error: String(e), items: [] }; }
    scrapeTabs.add(tab.id);
    if (ws.hide) { try { await chrome.tabs.hide(tab.id); } catch (e) { /* stays visible until it closes */ } }
    const start = Date.now();
    let last = null, same = 0, sawChallenge = false;
    try {
      // Read the page while it is still loading instead of waiting for every ad and tracker
      // to finish; stop once the listing count holds steady.
      await sleep(800);
      while (Date.now() - start < timeout) {
        let r = null;
        try {
          const res = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: PF_extract, args: [job.cfg] });
          r = res && res[0] && res[0].result;
        } catch (e) { /* page still navigating (bot check redirect) */ }
        if (r && /^https?:/.test(r.url || '')) {
          if (r.challenge && !r.items.length) sawChallenge = true;
          if (r.items.length) {
            if (last && last.items.length === r.items.length) {
              same++;
              let done = same >= 2;
              if (!done) { try { done = (await chrome.tabs.get(tab.id)).status === 'complete'; } catch (e) {} }
              if (done) return Object.assign({ status: 'ok' }, r);
            } else same = 0;
            last = r;
          } else if (r.noResults && !r.challenge) {
            return Object.assign({ status: 'empty' }, r);
          }
        }
        await sleep(700);
      }
      if (last) return Object.assign({ status: 'ok' }, last);
      return { status: sawChallenge ? 'blocked' : 'error', error: sawChallenge ? 'Bot check' : 'No listings found on page', items: [] };
    } finally {
      scrapeTabs.delete(tab.id);
      try { await chrome.tabs.remove(tab.id); } catch (e) {}
    }
  }

  /**
   * Run a full search. onProgress(siteId, statusObj) is called as each site finishes.
   * Returns { items, sold, status }.
   */
  async function runSearch(query, settings, opts = {}, onProgress = () => {}) {
    const jobs = buildJobs(query, settings, opts);
    const status = {};
    for (const j of jobs) status[j.site.id] = status[j.site.id] || { state: 'loading', count: 0, url: fillUrl(j.site.url, query), pending: 0 };
    for (const j of jobs) status[j.site.id].pending++;
    Object.keys(status).forEach((id) => onProgress(id, status[id]));

    const ws = await openWorkspace(settings.showWindow);
    const merged = new Map();
    const sold = [];
    const now = Date.now();

    const handle = (job, r) => {
      const st = status[job.site.id];
      st.pending--;
      if (r.status === 'ok') {
        for (const it of r.items) {
          if (job.kind === 'sold') { sold.push(Object.assign(it, { site: job.site.id, sold: true })); continue; }
          const id = job.site.id + ':' + it.key;
          const prev = merged.get(id);
          const rec = Object.assign({}, prev || {}, it, { id, site: job.site.id, siteName: job.site.name, cats: job.site.cats || ['general'], fetchedAt: now });
          if (job.kind === 'newest') rec.newestRank = it.rank;
          else if (prev && prev.newestRank !== undefined) rec.newestRank = prev.newestRank;
          if (job.kind === 'main' || !prev) rec.relRank = Math.min(prev ? prev.relRank ?? 999 : 999, job.kind === 'main' ? it.rank : 999);
          merged.set(id, rec);
        }
        st.count = [...merged.values()].filter((x) => x.site === job.site.id).length;
        st.gotSome = true;
      } else if (!st.gotSome) {
        st.lastError = r.status;
      }
      if (st.pending <= 0) st.state = st.gotSome ? 'ok' : (st.lastError || 'error');
      onProgress(job.site.id, st);
    };

    const queue = jobs.slice();
    const workers = Array.from({ length: Math.max(1, settings.concurrency || 4) }, async () => {
      while (queue.length) {
        const job = queue.shift();
        const r = await scrapeTab(ws, job);
        handle(job, r);
      }
    });
    try { await Promise.all(workers); }
    finally { if (ws.own) { try { await chrome.windows.remove(ws.windowId); } catch (e) {} } }
    return { items: [...merged.values()], sold, status };
  }

  // ---------- filtering & stats ----------
  const ACCESSORY_WORDS = ['battery', 'batteries', 'charger', 'cage', 'strap', 'case', 'bag', 'screen protector', 'protector',
    'skin', 'cover', 'grip', 'lens cap', 'body cap', 'hood', 'filter', 'adapter', 'cable', 'remote', 'tripod', 'microphone',
    'decal', 'manual', 'replacement', 'compatible', 'dummy', 'eyecup', 'eye cup', 'hot shoe', 'memory card', 'sd card',
    'plate', 'repair', 'housing', 'sticker', 'for parts', 'stand', 'mount for', 'holder', 'charging', 'dock', 'stylus', 'tempered glass'];

  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const normQuery = (q) => q.trim().toLowerCase().replace(/\s+/g, ' ');

  // Clothing stores leave these out of titles ("Nike Pegasus 41", not "Nike Pegasus 41 shoes").
  const IMPLIED = new Set(['shoe', 'shoes', 'sneaker', 'sneakers']);

  function matchesQuery(title, query, it) {
    // brand stores leave their own name out too, so the store name counts
    const t = norm((it && it.siteName ? it.siteName + ' ' : '') + title);
    const clothes = !!it && (it.cats || []).includes('clothing');
    return query.toLowerCase().split(/\s+/).map(norm).filter(Boolean).every((tok) =>
      t.includes(tok) || (tok.length > 3 && tok.endsWith('s') && t.includes(tok.slice(0, -1))) || (clothes && IMPLIED.has(tok)));
  }

  // The list above is for cameras and gadgets. A "manual" knife or a "hood" isn't an accessory elsewhere.
  const KNIFE_EXTRAS = ['scale', 'scales', 'inlay', 'pocket clip', 'replacement', 'sticker', 'decal', 'patch', 'screw', 'screws',
    'hat', 'shirt', 't-shirt', 'sharpener', 'lanyard', 'bead'];
  function groupOf(it, cat) {
    if (cat && cat !== 'all') return cat;
    const c = it.cats || [];
    return c.length === 1 && c[0] !== 'general' ? c[0] : 'all';
  }

  function isAccessory(title, query, group) {
    if (group === 'clothing' || group === 'home') return false;
    if (group === 'knives') {
      const q = query.toLowerCase(), t = title.toLowerCase().split(/\s(?:with|w\/|\+)\s/)[0];
      return KNIFE_EXTRAS.some((w) => !q.includes(w.replace(/s$/, '')) && new RegExp('\\b' + w.replace(/ /g, '\\s+') + '\\b').test(t));
    }
    // only look before "with / w/ / + / bundle / kit" so "Camera with 2 batteries" still counts as the camera
    const t = ' ' + title.toLowerCase().split(/\s(?:with|w\/|\+|plus|bundle|kit|includes|incl\.?)\s/)[0] + ' ';
    const q = query.toLowerCase();
    if (/\bfor\s+(sony|canon|nikon|fuji|fujifilm|apple|iphone|samsung|panasonic|olympus|dji|gopro|nintendo|ps5|xbox)\b/i.test(title) && !/\bfor\b/.test(q)) return true;
    return ACCESSORY_WORDS.some((w) => !q.includes(w) && new RegExp('\\b' + w.replace(/ /g, '\\s+') + '\\b', 'i').test(t));
  }

  function median(nums) {
    if (!nums.length) return null;
    const a = nums.slice().sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  const total = (it, inclShip) => it.price + (inclShip && it.shipping ? it.shipping : 0);

  /** Applies relevance filters (strict match, accessories, price outliers). */
  function relevant(items, query, f) {
    let list = items.filter((it) => it.price > 0);
    if (f.strict) list = list.filter((it) => matchesQuery(it.title, query, it));
    if (f.hideSoldOut !== false) list = list.filter((it) => !it.oos || it.sold);
    if (f.hideAccessories) {
      list = list.filter((it) => !isAccessory(it.title, query, groupOf(it, f.cat)));
      const med = median(list.map((x) => x.price));
      // clothes and odd items really do range from $10 to $300, so no price cut-off there
      if (med && list.length >= 5 && !['clothing', 'home'].includes(f.cat)) list = list.filter((x) => x.price >= med * 0.3);
    }
    if (f.min) list = list.filter((x) => x.price >= f.min);
    if (f.max) list = list.filter((x) => x.price <= f.max);
    return list;
  }

  /** The buttons above the results: conditions, auction / buy now, and a single store. */
  function matchesFilters(it, f) {
    if (f.conditions && f.conditions.length && !f.conditions.includes(it.condition)) return false;
    if (f.type === 'auction' && it.bids === undefined) return false;
    if (f.type === 'bin' && it.bids !== undefined) return false;
    return !f.site || it.site === f.site;
  }

  function soldStats(sold, query, f) {
    const list = relevant(sold, query, Object.assign({}, f, { min: f.min, max: f.max }));
    const prices = list.map((x) => total(x, true));
    if (!prices.length) return null;
    const sorted = prices.slice().sort((a, b) => a - b);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    return { count: prices.length, median: median(prices), low: pct(0.1), high: pct(0.9), list };
  }

  // ---------- seen-history (for "new since last time" and price drops) ----------
  const MAX_LISTINGS = 2500, MAX_SEARCHES = 60;
  const markSeen = (query, items) => locked('seen', () => markSeenNow(query, items));
  async function markSeenNow(query, items) {
    const nq = normQuery(query);
    const all = (await get('seen')) || {};
    const prev = all[nq] || {};
    const hadHistory = Object.keys(prev).length > 0;
    const now = Date.now();
    const next = Object.assign({}, prev);
    for (const it of items) {
      const p = prev[it.id];
      if (!p) { next[it.id] = { f: now, p: it.price, lo: it.price }; it.firstSeen = now; it.isNew = hadHistory; }
      else {
        it.firstSeen = p.f;
        it.isNew = false;
        if (it.price < p.p - 0.5) it.priceDrop = p.p;
        next[it.id] = { f: p.f, p: it.price, lo: Math.min(p.lo, it.price) };
        it.lowestSeen = next[it.id].lo;
      }
    }
    // cap history size per query: forget the oldest listings, but never one that is still for sale
    const extra = Object.keys(next).length - MAX_LISTINGS;
    if (extra > 0) {
      const current = new Set(items.map((it) => it.id));
      Object.keys(next).filter((k) => !current.has(k)).sort((a, b) => next[a].f - next[b].f).slice(0, extra).forEach((k) => delete next[k]);
    }
    all[nq] = next;
    // cap number of queries remembered: forget the ones not searched for longest, but never a watched one
    const used = (await get('seenUsed')) || {};
    used[nq] = now;
    const watched = new Set(((await get('watches')) || []).map((w) => normQuery(w.query)));
    const over = Object.keys(all).length - MAX_SEARCHES;
    if (over > 0) {
      Object.keys(all).filter((k) => k !== nq && !watched.has(k)).sort((a, b) => (used[a] || 0) - (used[b] || 0)).slice(0, over).forEach((k) => delete all[k]);
    }
    for (const k of Object.keys(used)) if (!all[k]) delete used[k];
    await set({ seen: all, seenUsed: used });
    return items;
  }

  return { CATS, inCat, DEFAULT_SITES, DEFAULT_SETTINGS, COND_LABEL, get, set, editWatches, getSettings, saveSettings, fillUrl, buildJobs, runSearch,
    relevant, matchesFilters, soldStats, median, total, markSeen, normQuery, matchesQuery, isAccessory };
})();

if (typeof module !== 'undefined') module.exports = { PF };
