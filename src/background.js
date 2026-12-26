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
    // no search asked for: only bring the app to the front, so results on screen stay
    await chrome.tabs.update(tabs[0].id, query ? { active: true, url } : { active: true });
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

chrome.runtime.onInstalled.addListener(async (d) => {
  chrome.contextMenus.create({ id: 'pf-find', title: 'Find best price for “%s”', contexts: ['selection'] });
  scheduleWatch();
  await chrome.storage.local.remove('pendingUpdate');
  // Just updated from the "Install update" button: bring the app back.
  if (d && d.reason === 'update') {
    const { reopenAfterUpdate } = await chrome.storage.local.get('reopenAfterUpdate');
    if (reopenAfterUpdate) { await chrome.storage.local.remove('reopenAfterUpdate'); openApp(); }
  }
});
chrome.runtime.onStartup.addListener(scheduleWatch);

// ---------- updates ----------
// Firefox reads updates.json from the manifest's update_url on its own schedule
// (about:config extensions.update.interval, in seconds). Because we listen for
// onUpdateAvailable, Firefox downloads a new version but waits for us to install it,
// so Price Finder can ask first: a notification and a banner in the app.
chrome.runtime.onUpdateAvailable.addListener(async (d) => {
  const version = (d && d.version) || '';
  const { pendingUpdate } = await chrome.storage.local.get('pendingUpdate');
  await chrome.storage.local.set({ pendingUpdate: version || 'new' });
  if (pendingUpdate === version) return; // already told you about this one
  chrome.notifications.create('pf-update', {
    type: 'basic', iconUrl: 'icons/icon128.png',
    title: 'Price Finder update ready',
    message: `Version ${version} is ready. Click here to install it now.`,
    priority: 2,
  });
});

async function installUpdate() {
  await chrome.storage.local.set({ reopenAfterUpdate: true });
  chrome.runtime.reload(); // applies the waiting update
}

chrome.action.onClicked.addListener(() => openApp());
chrome.contextMenus.onClicked.addListener((info) => { if (info.menuItemId === 'pf-find') openApp(info.selectionText); });
chrome.omnibox.onInputEntered.addListener((text) => openApp(text));
chrome.notifications.onClicked.addListener((id) => {
  if (id === 'pf-update') { chrome.notifications.clear(id); installUpdate(); return; }
  const q = id.startsWith('pf:') ? id.slice(3).replace(/:\d+$/, '') : '';
  openApp(q);
  chrome.notifications.clear(id);
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === 'reschedule') { scheduleWatch().then(() => reply(true)); return true; }
  if (msg && msg.type === 'checkWatches') { checkWatches().then((r) => reply(r)); return true; }
  if (msg && msg.type === 'installUpdate') { installUpdate(); reply(true); return false; }
  return false;
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'watch') checkWatches(); });

const findWatch = async (id) => ((await PF.get('watches')) || []).find((x) => x.id === id);

let running = false;
async function checkWatches() {
  if (running) return { busy: true };
  running = true;
  try {
    const watches = (await PF.get('watches')) || [];
    if (!watches.length) return { checked: 0 };
    const settings = await PF.getSettings();
    let checked = 0;
    for (const { id } of watches) {
      // read it again: earlier searches took a while, and you may have changed or removed it since
      const w = await findWatch(id);
      if (!w) continue;
      const f = w.filters || { strict: true, hideAccessories: true };
      const res = await PF.runSearch(w.query, settings, { skipSold: true, min: f.min, max: f.max, cat: f.cat });
      let items = PF.relevant(res.items, w.query, f);
      const hidden = new Set(((await PF.get('hidden')) || {})[PF.normQuery(w.query)] || []);
      items = items.filter((x) => PF.matchesFilters(x, f) && !hidden.has(x.id));
      items = await PF.markSeen(w.query, items);
      // the search took a while too: use the target price as it is now, and stay quiet if the watch is gone
      const latest = await findWatch(id);
      if (!latest) continue;
      w.target = latest.target;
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
      await PF.editWatches((list) => {
        const x = list.find((y) => y.id === id);
        if (!x) return;
        x.lastRun = Date.now();
        x.lastLow = low ?? x.lastLow;
        x.lastCount = items.length;
        x.unseen = (x.unseen || 0) + hits.length;
      });
      checked++;
    }
    return { checked };
  } finally {
    running = false;
  }
}
