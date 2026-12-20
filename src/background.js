/* Price Finder — background worker: toolbar button, right-click search, omnibox, price watches. */
// Chrome runs this file as a service worker and loads the helpers with importScripts.
// Firefox runs it as an event page: manifest "background.scripts" already loads the helpers,
// and importScripts does not exist there.
if (typeof importScripts === 'function' && typeof PF === 'undefined') importScripts('extractor.js', 'engine.js');

const APP = chrome.runtime.getURL('app.html');

async function openApp(query) {
  const url = APP + (query ? '?q=' + encodeURIComponent(query) : '');
  // Filter by hand: Firefox does not accept moz-extension:// URLs as a tabs.query match pattern.
  const tabs = (await chrome.tabs.query({})).filter((t) => t.url && t.url.startsWith(APP));
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true, url });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

async function scheduleWatch() {
  const s = await PF.getSettings();
  await chrome.alarms.clear('watch');
  if (s.watchHours > 0) chrome.alarms.create('watch', { periodInMinutes: s.watchHours * 60, delayInMinutes: 5 });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'pf-find', title: 'Find best price for “%s”', contexts: ['selection'] });
  scheduleWatch();
});
chrome.runtime.onStartup.addListener(scheduleWatch);

chrome.action.onClicked.addListener(() => openApp());
chrome.contextMenus.onClicked.addListener((info) => { if (info.menuItemId === 'pf-find') openApp(info.selectionText); });
chrome.omnibox.onInputEntered.addListener((text) => openApp(text));
chrome.notifications.onClicked.addListener((id) => {
  const q = id.startsWith('pf:') ? id.slice(3).replace(/:\d+$/, '') : '';
  openApp(q);
  chrome.notifications.clear(id);
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === 'reschedule') { scheduleWatch().then(() => reply(true)); return true; }
  if (msg && msg.type === 'checkWatches') { checkWatches().then((r) => reply(r)); return true; }
  return false;
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'watch') checkWatches(); });

let running = false;
async function checkWatches() {
  if (running) return { busy: true };
  running = true;
  try {
    const watches = (await PF.get('watches')) || [];
    if (!watches.length) return { checked: 0 };
    const settings = await PF.getSettings();
    for (const w of watches) {
      const f = w.filters || { strict: true, hideAccessories: true };
      const res = await PF.runSearch(w.query, settings, { skipSold: true, min: f.min, max: f.max });
      let items = PF.relevant(res.items, w.query, f);
      if (f.conditions && f.conditions.length) items = items.filter((x) => f.conditions.includes(x.condition));
      items = await PF.markSeen(w.query, items);
      const tot = (x) => PF.total(x, settings.includeShipping);
      const newOnes = items.filter((x) => x.isNew);
      const low = items.length ? Math.min(...items.map(tot)) : null;
      const hits = newOnes.filter((x) => !w.target || tot(x) <= w.target);
      const drops = items.filter((x) => x.priceDrop && (!w.target || tot(x) <= w.target));
      const newLow = low !== null && w.lastLow && low < w.lastLow - 0.5;

      const lines = [];
      if (hits.length) lines.push(`${hits.length} new listing${hits.length > 1 ? 's' : ''}${w.target ? ' under $' + w.target : ''}`);
      if (drops.length) lines.push(`${drops.length} price drop${drops.length > 1 ? 's' : ''}`);
      if (newLow) lines.push(`New lowest: $${low.toFixed(2)}`);
      if (lines.length) {
        const best = (hits.concat(drops)).sort((a, b) => tot(a) - tot(b))[0];
        chrome.notifications.create('pf:' + w.query + ':' + Date.now(), {
          type: 'basic', iconUrl: 'icons/icon128.png',
          title: `Price Finder · ${w.query}`,
          message: lines.join(' · ') + (best ? `\nBest: $${tot(best).toFixed(2)} on ${best.siteName}` : ''),
          priority: 1,
        });
      }
      w.lastRun = Date.now();
      w.lastLow = low ?? w.lastLow;
      w.lastCount = items.length;
      w.unseen = (w.unseen || 0) + hits.length;
    }
    await PF.set({ watches });
    return { checked: watches.length };
  } finally {
    running = false;
  }
}
