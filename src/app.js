/* Price Finder — main app page */
/* global PF */
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Only http(s) links may be rendered as hrefs/srcs (blocks javascript:, data: etc. from scraped pages or imported backups).
  const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; } };
  // Builds DOM from an escaped template string without assigning to innerHTML.
  // Every dynamic value in these templates goes through esc()/safeUrl() first.
  const setHTML = (el, html) => {
    const doc = new DOMParser().parseFromString('<template>' + html + '</template>', 'text/html');
    el.replaceChildren(doc.querySelector('template').content);
  };
  const money = (v) => { const n = Number(v); return v == null || !isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); };

  let settings;
  const state = {
    query: '', items: [], sold: [], status: {}, running: false, view: 'listings',
    f: { conditions: ['new', 'openbox', 'refurb', 'used'], type: 'all', site: '', sort: 'price', min: null, max: null, strict: true, hideAccessories: true, hideSoldOut: true, cat: 'all' },
    hidden: new Set(),
  };

  // ---------------- helpers ----------------
  function toast(msg, ms = 2600) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), ms);
  }
  function siteOf(id) { return settings.sites.find((s) => s.id === id) || { name: id, color: '#666' }; }
  const tot = (it) => PF.total(it, settings.includeShipping);
  function timeLeft(ms) {
    if (ms <= 0) return 'Ended';
    const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    return `${m}m ${String(sec).padStart(2, '0')}s`;
  }
  function ago(ts) {
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return m + 'm ago';
    const h = Math.round(m / 60); if (h < 48) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  // ---------------- search ----------------
  // Firefox lets users switch off "Access your data for all websites" after install.
  // permissions.request must start synchronously inside the click/submit, so call this before any await.
  function ensureSiteAccess() {
    const all = { origins: ['<all_urls>'] };
    if (!chrome.permissions || !chrome.permissions.request) return Promise.resolve(true);
    let p;
    try { p = chrome.permissions.request(all); } catch (e) { p = Promise.reject(e); }
    return p.catch(() => chrome.permissions.contains(all)).catch(() => true);
  }

  async function search(q) {
    q = (q || '').trim();
    if (!q || state.running) return;
    const access = ensureSiteAccess();
    if (!(await access)) {
      $('#q').value = q;
      toast('Price Finder needs permission to read store pages. Press Search and choose Allow.', 6000);
      return;
    }
    if (state.running) return;
    state.query = q; state.items = []; state.sold = []; state.status = {}; state.running = true;
    $('#q').value = q;
    history.replaceState(null, '', '?q=' + encodeURIComponent(q));
    document.title = q + ' · Price Finder';
    $('#goBtn').disabled = true; $('#goBtn').textContent = 'Searching…';
    $('#empty').classList.add('hidden');
    await saveRecent(q);
    const hid = (await PF.get('hidden')) || {};
    state.hidden = new Set(hid[PF.normQuery(q)] || []);
    updateWatchBtn();
    const bar = document.createElement('div'); bar.className = 'progress'; bar.style.width = '4%'; document.body.appendChild(bar);
    renderStatus();
    try {
      const res = await PF.runSearch(q, settings, { min: state.f.min, max: state.f.max, cat: state.f.cat }, (id, st) => {
        state.status[id] = Object.assign({}, st);
        const all = Object.values(state.status); const done = all.filter((x) => x.state !== 'loading').length;
        bar.style.width = Math.max(4, Math.round(done / all.length * 100)) + '%';
        renderStatus();
      });
      state.items = await PF.markSeen(q, res.items);
      state.sold = res.sold;
    } catch (e) {
      console.error(e); toast('Search failed: ' + e.message, 5000);
    } finally {
      state.running = false;
      $('#goBtn').disabled = false; $('#goBtn').textContent = 'Search';
      bar.style.width = '100%'; setTimeout(() => bar.remove(), 400);
      render();
    }
  }

  // ---------------- filtering ----------------
  function filtered() {
    let list = PF.relevant(state.items, state.query, state.f);
    list = list.filter((x) => !state.hidden.has(x.id));
    list = list.filter((x) => state.f.conditions.includes(x.condition) && PF.matchesFilters(x, state.f));
    const stats = soldStats();
    const med = stats && stats.median;
    const sorters = {
      price: (a, b) => tot(a) - tot(b),
      priceDesc: (a, b) => tot(b) - tot(a),
      ending: (a, b) => (a.endsAt || Infinity) - (b.endsAt || Infinity) || tot(a) - tot(b),
      newest: (a, b) => (b.isNew - a.isNew) || ((a.newestRank ?? 9999) - (b.newestRank ?? 9999)) || (b.firstSeen - a.firstSeen),
      deal: (a, b) => (med ? tot(a) / med - tot(b) / med : tot(a) - tot(b)),
      match: (a, b) => (a.relRank ?? a.rank ?? 999) - (b.relRank ?? b.rank ?? 999),
    };
    list.sort(sorters[state.f.sort] || sorters.price);
    if (state.f.sort === 'ending') list = list.filter((x) => !x.endsAt || x.endsAt > Date.now()).sort((a, b) => (a.endsAt ? 0 : 1) - (b.endsAt ? 0 : 1) || sorters.ending(a, b));
    return list;
  }
  function soldStats() { return PF.soldStats(state.sold, state.query, state.f); }

  // ---------------- rendering ----------------
  function renderStatus() {
    const el = $('#status');
    setHTML(el, Object.entries(state.status).map(([id, st]) => {
      const s = siteOf(id);
      let label = '';
      if (st.state === 'loading') label = 'searching…';
      else if (st.state === 'ok') label = `${esc(st.count)} found`;
      else if (st.state === 'empty') label = 'no results';
      else if (st.state === 'blocked') label = `asked “are you human?” · <a data-open="${esc(st.url)}">open it once</a>`;
      else label = `couldn't read · <a data-open="${esc(st.url)}">open site</a>`;
      return `<span class="st s-${esc(st.state)}"><span class="dot"></span><b>${esc(s.name)}</b> ${label}</span>`;
    }).join(''));
  }

  function renderSummary(list) {
    const el = $('#summary');
    if (!state.items.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const best = (fn) => list.filter(fn).sort((a, b) => tot(a) - tot(b))[0];
    list = list.filter((x) => !x.oos); // a sold-out price isn't one you can pay
    const n = best((x) => x.condition === 'new' && x.bids === undefined);
    const u = best((x) => ['used', 'openbox', 'refurb'].includes(x.condition) && x.bids === undefined);
    const e = list.filter((x) => x.endsAt && x.endsAt > Date.now()).sort((a, b) => a.endsAt - b.endsAt)[0];
    const st = soldStats();
    const card = (k, it, sub) => it
      ? `<a class="stat glass" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener"><div class="k">${k}</div><div class="v">${money(tot(it))}</div><div class="s">${esc(sub || it.siteName + ' · ' + it.title)}</div></a>`
      : `<div class="stat glass"><div class="k">${k}</div><div class="v muted">—</div><div class="s">none in current filters</div></div>`;
    setHTML(el, card('Lowest new (buy now)', n) +
      card('Lowest used / open box', u) +
      (st ? `<div class="stat glass"><div class="k">Typical eBay sold price</div><div class="v">${money(Math.round(st.median))}</div><div class="s">${esc(st.count)} recent sales · most between ${money(Math.round(st.low))}–${money(Math.round(st.high))}</div></div>`
          : `<div class="stat glass"><div class="k">Typical eBay sold price</div><div class="v muted">—</div><div class="s">${settings.ebaySold ? 'no matching sales found' : 'turned off in Settings'}</div></div>`) +
      (e ? card('Auction ending soonest', e, `${timeLeft(e.endsAt - Date.now())} left · ${esc(e.bids)} bid${e.bids === 1 ? '' : 's'}`) : card('Auction ending soonest', null)));
  }

  function cardHtml(it, med) {
    const s = siteOf(it.site);
    const total = tot(it);
    const tags = [`<span class="tag store" style="background:${esc(s.color || '#555')}">${esc(s.name)}</span>`];
    tags.push(`<span class="tag cond-${esc(it.condition)}">${esc(PF.COND_LABEL[it.condition] || it.condition)}</span>`);
    if (it.bids !== undefined && !it.sold) tags.push(`<span class="tag auction">Auction · ${esc(it.bids)} bid${it.bids === 1 ? '' : 's'}</span>`);
    if (it.oos && !it.sold) tags.push('<span class="tag cond-parts">Sold out</span>');
    if (it.bestOffer) tags.push('<span class="tag">Best offer</span>');
    if (it.isNew) tags.push('<span class="tag newb">NEW</span>');
    if (it.priceDrop) tags.push(`<span class="tag drop">↓ was ${money(it.priceDrop)}</span>`);
    let vs = '';
    if (med && !it.sold) {
      const pct = Math.round((total / med - 1) * 100);
      if (pct <= -10) tags.push('<span class="tag hot">Good deal</span>');
      vs = `<span class="vs ${pct <= -5 ? 'good' : pct >= 10 ? 'bad' : ''}">${pct > 0 ? '+' : ''}${pct}% vs sold</span>`;
    }
    const ship = it.shipping === 0 ? 'Free shipping' : it.shipping ? `+${money(it.shipping)} ship` : '';
    const ends = it.endsAt && !it.sold ? `<span class="ends ${it.endsAt - Date.now() < 3600e3 ? 'soon' : ''}" data-ends="${esc(it.endsAt)}">⏱ ${timeLeft(it.endsAt - Date.now())}</span>` : '';
    const soldOn = it.soldAt ? `<span>Sold ${esc(new Date(it.soldAt).toLocaleDateString())}</span>` : '';
    return `<article class="card glass">
      ${it.sold ? '' : `<button class="x" title="Hide this listing" data-hide="${esc(it.id)}">✕</button>`}
      <a class="img" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener">${safeUrl(it.image) ? `<img loading="lazy" src="${esc(safeUrl(it.image))}" referrerpolicy="no-referrer" alt="">` : '<span class="noimg">no image</span>'}</a>
      <div class="body">
        <div class="tags">${tags.join('')}</div>
        <a class="title" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener" title="${esc(it.title)}">${esc(it.title)}</a>
        <div class="price"><span class="p">${money(it.price)}</span><span class="sh">${esc(ship)}</span></div>
        <div class="meta">${ends}${soldOn}${vs}${settings.includeShipping && it.shipping ? `<span>Total ${money(total)}</span>` : ''}</div>
        ${it.seller ? `<div class="meta"><span>${esc(it.seller)}</span></div>` : ''}
        ${it.lowestSeen && it.lowestSeen < it.price - 0.5 ? `<div class="meta"><span>Lowest you've seen: ${money(it.lowestSeen)}</span></div>` : ''}
      </div>
    </article>`;
  }

  function render() {
    const hasData = state.items.length || state.sold.length;
    $('#toolbar').classList.toggle('hidden', !hasData);
    $('#empty').classList.toggle('hidden', !!hasData || state.running);
    const list = filtered();
    const st = soldStats();
    $('#nListings').textContent = list.length;
    $('#nSold').textContent = st ? st.count : 0;
    renderSummary(list);
    // site filter options
    const sites = [...new Set(state.items.map((x) => x.site))];
    setHTML($('#siteFilter'), '<option value="">All sites</option>' + sites.map((id) => `<option value="${esc(id)}" ${state.f.site === id ? 'selected' : ''}>${esc(siteOf(id).name)} (${state.items.filter((x) => x.site === id).length})</option>`).join(''));
    const med = st && st.median;
    if (state.view === 'sold') {
      const sl = (st ? st.list : []).slice().sort((a, b) => (b.soldAt || 0) - (a.soldAt || 0));
      setHTML($('#results'), sl.map((x) => cardHtml(Object.assign({}, x, { siteName: 'eBay sold' }), null)).join('') || '<p class="muted">No sold listings matched.</p>');
    } else {
      setHTML($('#results'), list.map((x) => cardHtml(x, med)).join('') ||
        (hasData ? '<p class="muted">Nothing matches these filters. Try switching off “Exact words” or “Hide accessories”, or turn on more conditions.</p>' : ''));
    }
  }

  // live auction countdowns
  setInterval(() => {
    $$('[data-ends]').forEach((el) => {
      const ms = +el.dataset.ends - Date.now();
      el.textContent = '⏱ ' + timeLeft(ms);
      el.classList.toggle('soon', ms < 3600e3);
    });
  }, 1000);

  // ---------------- recent searches ----------------
  async function saveRecent(q) {
    let r = (await PF.get('recent')) || [];
    r = [q, ...r.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 12);
    await PF.set({ recent: r });
    renderRecent(r);
  }
  async function renderRecent(r) {
    r = r || (await PF.get('recent')) || [];
    setHTML($('#recent'), r.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join(''));
  }

  // ---------------- watches ----------------
  async function getWatches() { return (await PF.get('watches')) || []; }
  async function updateWatchBtn() {
    const w = await getWatches();
    const on = w.some((x) => PF.normQuery(x.query) === PF.normQuery(state.query));
    $('#watchBtn').textContent = on ? '★ Watching' : '☆ Watch';
    $('#watchBtn').classList.toggle('on', on);
    const unseen = w.reduce((n, x) => n + (x.unseen || 0), 0);
    $('#watchCount').textContent = unseen ? unseen : (w.length || '');
  }
  async function toggleWatch() {
    if (!state.query) return toast('Search for something first');
    const same = (x) => PF.normQuery(x.query) === PF.normQuery(state.query);
    if ((await getWatches()).some(same)) {
      await PF.editWatches((w) => { const i = w.findIndex(same); if (i >= 0) w.splice(i, 1); });
      toast('Stopped watching');
    }
    else {
      const list = filtered();
      const low = list.length ? Math.min(...list.map(tot)) : null;
      const target = prompt(`Notify me when a new "${state.query}" listing is at or under this price (leave blank for any new listing):`, low ? Math.floor(low) : '');
      if (target === null) return;
      const added = { id: Date.now(), query: state.query, target: parseFloat(target) || null, filters: Object.assign({}, state.f), lastLow: low, lastRun: Date.now(), created: Date.now() };
      await PF.editWatches((w) => { w.push(added); });
      toast(settings.watchHours ? `Watching — checked every ${settings.watchHours}h while your browser is open` : 'Watching — turn on background checks in Settings');
    }
    updateWatchBtn(); renderWatches();
  }
  async function renderWatches() {
    const w = await getWatches();
    setHTML($('#watchList'), w.length ? w.map((x) => `
      <div class="watch" data-id="${esc(x.id)}">
        <span class="q" data-q="${esc(x.query)}">${esc(x.query)}</span>
        <input type="number" placeholder="Any price" value="${esc(x.target ?? '')}" data-target title="Target price">
        <button class="btn ghost small" data-open-watch>Open</button>
        <button class="btn ghost danger" data-del>✕</button>
        <div class="info">${x.lastCount != null ? esc(x.lastCount) + ' listings · ' : ''}lowest ${money(x.lastLow)} · checked ${ago(x.lastRun)}${x.unseen ? ` · <b>${esc(x.unseen)} new</b>` : ''}</div>
      </div>`).join('') : '<p class="muted">No watched searches yet. Search for something and press ☆ Watch.</p>');
  }

  // ---------------- store groups ----------------
  function renderCats() {
    const on = settings.sites.filter((s) => s.enabled);
    const btn = (id, name) => `<button type="button" class="chip ${state.f.cat === id ? 'on' : ''}" data-cat="${esc(id)}" aria-pressed="${state.f.cat === id}">${esc(name)}<small>${on.filter((s) => PF.inCat(s, id)).length}</small></button>`;
    setHTML($('#catSel'), btn('all', 'Everything') + PF.CATS.filter((c) => c.id !== 'general').map((c) => btn(c.id, c.name)).join(''));
  }

  // ---------------- settings ----------------
  function renderSites() {
    const row = (s, i) => `
      <div class="site" data-i="${i}">
        <label class="tog"><input type="checkbox" data-en ${s.enabled ? 'checked' : ''}><span></span></label>
        <span class="nm" title="${esc(s.name)}" style="border-left:4px solid ${esc(s.color || "#888")};padding-left:7px">${esc(s.name)}</span>
        <input class="u" data-url value="${esc(s.url)}" spellcheck="false">
        <button class="tst" data-test title="Open a test search on this site">↗</button>
        ${s.builtin || PF.DEFAULT_SITES.some((d) => d.id === s.id) ? '<span></span>' : '<button class="rm" data-rm title="Remove">✕</button>'}
      </div>`;
    // a store in several groups is listed under its first one
    setHTML($('#siteList'), PF.CATS.map((c) => {
      const mine = settings.sites.map((s, i) => [s, i]).filter(([s]) => ((s.cats || [])[0] || 'general') === c.id);
      if (!mine.length) return '';
      const allOn = mine.every(([s]) => s.enabled);
      return `<div class="site-group"><span>${esc(c.name)}${c.id === 'general' ? ' (always searched)' : ''}</span><button type="button" data-group="${esc(c.id)}" data-to="${allOn ? 'off' : 'on'}">Turn all ${allOn ? 'off' : 'on'}</button></div>` + mine.map(([s, i]) => row(s, i)).join('');
    }).join(''));
    renderCats();
  }
  function fillOptions() {
    $('#optShip').checked = settings.includeShipping;
    $('#optSold').checked = settings.ebaySold;
    $('#optShow').checked = settings.showWindow;
    $('#optConc').value = String(settings.concurrency);
    $('#optWatch').value = String(settings.watchHours);
    $('#ver').textContent = chrome.runtime.getManifest().version;
    fillLook();
  }
  function fillLook() {
    const t = PF_theme.get();
    $$('#uiSel button').forEach((b) => b.classList.toggle('on', b.dataset.ui === t.ui));
    $$('#modeSel button').forEach((b) => b.classList.toggle('on', b.dataset.m === t.mode));
    $('#modeRow').classList.toggle('hidden', t.ui !== 'clean');
  }
  function setLook(next) {
    PF_theme.set(next);
    const t = PF_theme.get();
    settings.ui = t.ui; settings.uiMode = t.mode; persist(); // kept in settings so Export backup carries it
    fillLook();
  }
  async function persist() { await PF.saveSettings(settings); }

  function addSite() {
    const name = $('#addName').value.trim();
    const raw = $('#addUrl').value.trim();
    const word = $('#addWord').value.trim();
    const msg = $('#addMsg');
    msg.style.color = 'var(--bad)';
    if (!name || !raw || !word) { msg.textContent = 'Fill in all three boxes.'; return; }
    let url;
    try { url = new URL(raw).href; } catch (e) { msg.textContent = 'That address doesn\'t look right — copy it straight from the address bar.'; return; }
    const forms = [encodeURIComponent(word), encodeURIComponent(word).replace(/%20/g, '+'), word.replace(/ /g, '+'), word.replace(/ /g, '%20'), word]
      .sort((a, b) => b.length - a.length);
    let tpl = null;
    for (const f of forms) {
      const re = new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (re.test(url)) { tpl = url.replace(re, f.includes('+') ? '{q+}' : '{q}'); break; }
    }
    if (!tpl) { msg.textContent = `Couldn't find “${word}” in that address. Make sure it's the results page for that exact search.`; return; }
    const id = 'custom-' + Date.now();
    const hue = Math.floor(Math.random() * 360);
    settings.sites.push({ id, name, url: tpl, enabled: true, cats: [$('#addCat').value], cond: $('#addCond').value, color: `hsl(${hue} 65% 45%)`, pattern: '' });
    persist(); renderSites();
    $('#addName').value = $('#addUrl').value = $('#addWord').value = '';
    msg.style.color = 'var(--good)';
    msg.textContent = `Added ${name}. It will be included in your next search.`;
  }

  function openDrawer(id) { $$('.drawer').forEach((d) => d.classList.toggle('open', d.id === id)); $('#scrim').classList.add('on'); }
  function closeDrawers() { $$('.drawer').forEach((d) => d.classList.remove('open')); $('#scrim').classList.remove('on'); }

  // ---------------- events ----------------
  function bind() {
    $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); search($('#q').value); });
    $('#recent').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) search(b.dataset.q); });
    $('#status').addEventListener('click', (e) => { const a = e.target.closest('[data-open]'); if (a && safeUrl(a.dataset.open)) chrome.tabs.create({ url: safeUrl(a.dataset.open) }); });

    $('#condFilter').addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      b.classList.toggle('on');
      state.f.conditions = $$('#condFilter .on').map((x) => x.dataset.c);
      saveFilters(); render();
    });
    $('#catSel').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cat]'); if (!b || state.running || state.f.cat === b.dataset.cat) return;
      state.f.cat = b.dataset.cat; state.f.site = '';
      saveFilters(); renderCats();
      if (state.query) search(state.query); // same words, different stores
    });
    const seg = (sel, key, cb) => $(sel).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $$(sel + ' button').forEach((x) => x.classList.toggle('on', x === b));
      cb(b.dataset[key]);
    });
    seg('#typeFilter', 't', (v) => { state.f.type = v; if (v === 'auction' && state.f.sort === 'price') { state.f.sort = 'ending'; $('#sort').value = 'ending'; } saveFilters(); render(); });
    seg('#tabSel', 'v', (v) => { state.view = v; render(); });
    seg('#uiSel', 'ui', (v) => setLook({ ui: v }));
    seg('#modeSel', 'm', (v) => setLook({ mode: v }));
    $('#siteFilter').addEventListener('change', (e) => { state.f.site = e.target.value; render(); });
    $('#sort').addEventListener('change', (e) => { state.f.sort = e.target.value; saveFilters(); render(); });
    const num = (v) => (v === '' ? null : parseFloat(v));
    $('#min').addEventListener('input', (e) => { state.f.min = num(e.target.value); render(); });
    $('#max').addEventListener('input', (e) => { state.f.max = num(e.target.value); render(); });
    $('#strict').addEventListener('change', (e) => { state.f.strict = e.target.checked; saveFilters(); render(); });
    $('#hideAcc').addEventListener('change', (e) => { state.f.hideAccessories = e.target.checked; saveFilters(); render(); });

    $('#hideOos').addEventListener('change', (e) => { state.f.hideSoldOut = e.target.checked; saveFilters(); render(); });

    $('#results').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-hide]'); if (!b) return;
      state.hidden.add(b.dataset.hide);
      const hid = (await PF.get('hidden')) || {};
      hid[PF.normQuery(state.query)] = [...state.hidden];
      await PF.set({ hidden: hid });
      render();
    });

    $('#watchBtn').addEventListener('click', toggleWatch);
    $('#watchesBtn').addEventListener('click', async () => {
      await PF.editWatches((w) => w.forEach((x) => (x.unseen = 0)));
      renderWatches(); updateWatchBtn(); openDrawer('watches');
    });
    $('#settingsBtn').addEventListener('click', () => { renderSites(); fillOptions(); openDrawer('settings'); });
    $$('.drawer .close').forEach((b) => b.addEventListener('click', closeDrawers));
    $('#scrim').addEventListener('click', closeDrawers);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawers(); });

    $('#watchList').addEventListener('click', async (e) => {
      const row = e.target.closest('.watch'); if (!row) return;
      const w = await getWatches(); const i = w.findIndex((x) => String(x.id) === row.dataset.id);
      if (i < 0) return renderWatches();
      if (e.target.closest('[data-del]')) {
        await PF.editWatches((list) => { const k = list.findIndex((x) => String(x.id) === row.dataset.id); if (k >= 0) list.splice(k, 1); });
        renderWatches(); updateWatchBtn(); return;
      }
      if (e.target.closest('[data-open-watch]') || e.target.closest('.q')) { closeDrawers(); state.f.cat = (w[i].filters && w[i].filters.cat) || 'all'; renderCats(); search(w[i].query); }
    });
    $('#watchList').addEventListener('change', async (e) => {
      if (!e.target.matches('[data-target]')) return;
      const row = e.target.closest('.watch'), target = parseFloat(e.target.value) || null;
      await PF.editWatches((w) => { const x = w.find((y) => String(y.id) === row.dataset.id); if (x) x.target = target; });
      toast('Target saved');
    });
    $('#checkNowBtn').addEventListener('click', async () => {
      toast('Checking watched searches… this can take a minute', 4000);
      const r = await chrome.runtime.sendMessage({ type: 'checkWatches' });
      renderWatches(); updateWatchBtn();
      toast(r && r.busy ? 'Already checking — try again in a minute' : 'Done checking');
    });

    $('#siteList').addEventListener('change', (e) => {
      const row = e.target.closest('.site'); const s = settings.sites[+row.dataset.i];
      if (e.target.matches('[data-en]')) { s.enabled = e.target.checked; renderCats(); }
      if (e.target.matches('[data-url]')) {
        if (!/\{q[+_]?\}/.test(e.target.value)) { toast('The address needs {q} where the search words go'); e.target.value = s.url; return; }
        s.url = e.target.value.trim();
      }
      persist();
    });
    $('#siteList').addEventListener('click', (e) => {
      const g = e.target.closest('[data-group]');
      if (g) {
        for (const x of settings.sites) if (((x.cats || [])[0] || 'general') === g.dataset.group) x.enabled = g.dataset.to === 'on';
        persist(); renderSites(); return;
      }
      const row = e.target.closest('.site'); if (!row) return;
      const s = settings.sites[+row.dataset.i];
      if (e.target.closest('[data-rm]')) { settings.sites.splice(+row.dataset.i, 1); persist(); renderSites(); }
      if (e.target.closest('[data-test]') && safeUrl(PF.fillUrl(s.url, state.query || 'test'))) chrome.tabs.create({ url: PF.fillUrl(s.url, state.query || 'test') });
    });
    $('#addSiteBtn').addEventListener('click', addSite);
    $('#optShip').addEventListener('change', (e) => { settings.includeShipping = e.target.checked; persist(); render(); });
    $('#optSold').addEventListener('change', (e) => { settings.ebaySold = e.target.checked; persist(); });
    $('#optShow').addEventListener('change', (e) => { settings.showWindow = e.target.checked; persist(); });
    $('#optConc').addEventListener('change', (e) => { settings.concurrency = +e.target.value; persist(); });
    $('#optWatch').addEventListener('change', async (e) => {
      settings.watchHours = +e.target.value; await persist();
      chrome.runtime.sendMessage({ type: 'reschedule' });
    });
    $('#resetSitesBtn').addEventListener('click', () => {
      if (!confirm('Reset the site list to the built-in defaults? Sites you added will be removed.')) return;
      settings.sites = JSON.parse(JSON.stringify(PF.DEFAULT_SITES)); persist(); renderSites();
    });
    $('#clearHistBtn').addEventListener('click', async () => {
      if (!confirm('Clear recent searches, hidden listings and “new to you” history? Watches and sites are kept.')) return;
      await PF.set({ recent: [], hidden: {}, seen: {}, seenUsed: {} }); renderRecent([]); toast('History cleared');
    });
    $('#exportBtn').addEventListener('click', async () => {
      const data = await new Promise((r) => chrome.storage.local.get(null, r));
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `price-finder-backup-v${chrome.runtime.getManifest().version}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    });
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        await new Promise((r) => chrome.storage.local.set(data, r));
        settings = await PF.getSettings();
        if (settings.ui) PF_theme.set({ ui: settings.ui, mode: settings.uiMode || 'system' });
        renderSites(); fillOptions(); renderRecent(); toast('Backup imported');
      } catch (err) { toast('That file isn\'t a Price Finder backup'); }
    });
  }

  async function saveFilters() {
    const { conditions, type, sort, strict, hideAccessories, hideSoldOut, cat } = state.f;
    await PF.set({ filters: { conditions, type, sort, strict, hideAccessories, hideSoldOut, cat } });
  }
  async function loadFilters() {
    const f = await PF.get('filters');
    if (!f) return;
    Object.assign(state.f, f);
    $$('#condFilter [data-c]').forEach((b) => b.classList.toggle('on', state.f.conditions.includes(b.dataset.c)));
    $$('#typeFilter button').forEach((b) => b.classList.toggle('on', b.dataset.t === state.f.type));
    $('#sort').value = state.f.sort;
    $('#strict').checked = state.f.strict;
    $('#hideAcc').checked = state.f.hideAccessories;
    $('#hideOos').checked = state.f.hideSoldOut;
  }

  // ---------------- init ----------------
  (async () => {
    settings = await PF.getSettings();
    await PF.saveSettings(settings);
    // the look is cached in localStorage for a flash-free start; settings (and backups) win if they differ
    if (settings.ui) { const t = PF_theme.get(); if (t.ui !== settings.ui || t.mode !== (settings.uiMode || 'system')) PF_theme.set({ ui: settings.ui, mode: settings.uiMode || 'system' }); }
    bind();
    await loadFilters();
    setHTML($('#addCat'), PF.CATS.map((c) => `<option value="${esc(c.id)}">${c.id === 'general' ? 'Search it every time' : 'Group: ' + esc(c.name)}</option>`).join(''));
    renderCats();
    renderRecent();
    updateWatchBtn();
    const q = new URLSearchParams(location.search).get('q');
    if (q) search(q);
    initUpdates();
  })();

  // ---------------- updates ----------------
  function showUpdate(v) {
    const mine = chrome.runtime.getManifest().version;
    const show = !!v && v !== mine && !sessionStorage.getItem('pf-upd-later-' + v);
    $('#updVer').textContent = v && v !== 'new' ? v : '';
    $('#updateBar').classList.toggle('hidden', !show);
  }
  async function initUpdates() {
    $('#updBtn').addEventListener('click', () => {
      $('#updBtn').disabled = true; $('#updBtn').textContent = 'Installing…';
      chrome.runtime.sendMessage({ type: 'installUpdate' });
    });
    $('#updLater').addEventListener('click', async () => {
      const { pendingUpdate } = await chrome.storage.local.get('pendingUpdate');
      if (pendingUpdate) sessionStorage.setItem('pf-upd-later-' + pendingUpdate, '1');
      $('#updateBar').classList.add('hidden');
    });
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.pendingUpdate) showUpdate(ch.pendingUpdate.newValue); });
    const { pendingUpdate } = await chrome.storage.local.get('pendingUpdate');
    showUpdate(pendingUpdate);
  }
})();
