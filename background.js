/* Wallbreaker service worker: registers content scripts, keeps stats and the badge. */
importScripts('shared/defaults.js');

const SCRIPT_IDS = ['wb-main', 'wb-cleaner'];
const LOG_LIMIT = 200;

// Serialize all async storage work so read-modify-write never races.
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn);
  chain = p.catch((e) => console.warn('[Wallbreaker]', e));
  return p;
}

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return WB.mergeSettings(settings);
}

async function syncScripts() {
  const s = await getSettings();
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS });
  if (existing.length) {
    await chrome.scripting.unregisterContentScripts({ ids: existing.map((x) => x.id) });
  }
  await refreshGlobalBadge(s);
  if (!s.enabled) return;

  const excludeMatches = s.disabledSites
    .map(WB.normalizeHost)
    .filter(Boolean)
    .flatMap((h) => [`*://${h}/*`, `*://*.${h}/*`]);

  const common = {
    matches: ['<all_urls>'],
    runAt: 'document_start',
    allFrames: true,
    persistAcrossSessions: true
  };
  if (excludeMatches.length) common.excludeMatches = excludeMatches;

  await chrome.scripting.registerContentScripts([
    { id: SCRIPT_IDS[0], js: ['content/main-world.js'], world: 'MAIN', ...common },
    { id: SCRIPT_IDS[1], js: ['shared/defaults.js', 'content/cleaner.js'], ...common }
  ]);
}

async function refreshGlobalBadge(s) {
  if (!s.enabled) {
    const { tabCounts = {} } = await chrome.storage.session.get('tabCounts');
    for (const id of Object.keys(tabCounts)) {
      chrome.action.setBadgeText({ tabId: Number(id), text: '' }).catch(() => {});
    }
    await chrome.storage.session.set({ tabCounts: {} });
    await chrome.action.setBadgeBackgroundColor({ color: '#6b7280' });
    await chrome.action.setBadgeText({ text: 'off' });
  } else {
    await chrome.action.setBadgeBackgroundColor({ color: '#e5484d' });
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function bumpTab(tabId, field, n) {
  if (tabId == null || tabId < 0) return;
  const { tabCounts = {} } = await chrome.storage.session.get('tabCounts');
  const c = tabCounts[tabId] || { removed: 0, spoofed: 0 };
  c[field] += n;
  tabCounts[tabId] = c;
  await chrome.storage.session.set({ tabCounts });
  const s = await getSettings();
  if (s.showBadge && s.enabled) {
    const total = c.removed + c.spoofed;
    chrome.action.setBadgeText({ tabId, text: total ? String(total > 999 ? '999+' : total) : '' }).catch(() => {});
  }
}

async function record(tabId, host, field, items) {
  if (!items || !items.length) return;
  const { stats = { removed: 0, spoofed: 0, sites: {} }, log = [] } =
    await chrome.storage.local.get(['stats', 'log']);
  stats[field] = (stats[field] || 0) + items.length;
  const site = stats.sites[host] || { removed: 0, spoofed: 0, last: 0 };
  site[field] += items.length;
  site.last = Date.now();
  stats.sites[host] = site;
  for (const it of items) {
    log.unshift({ t: Date.now(), host, type: field, kind: it.kind, detail: String(it.label || it.url || '').slice(0, 160) });
  }
  log.length = Math.min(log.length, LOG_LIMIT);
  await chrome.storage.local.set({ stats, log });
  await bumpTab(tabId, field, items.length);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab ? sender.tab.id : null;
  switch (msg && msg.type) {
    case 'wb:removed':
      serial(() => record(tabId, msg.host, 'removed', msg.items));
      return false;
    case 'wb:spoofed':
      serial(() => record(tabId, msg.host, 'spoofed', msg.items));
      return false;
    case 'wb:getTabCount':
      chrome.storage.session.get('tabCounts').then(({ tabCounts = {} }) => {
        reply(tabCounts[msg.tabId] || { removed: 0, spoofed: 0 });
      });
      return true;
    case 'wb:resync':
      serial(syncScripts).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) }));
      return true;
  }
  return false;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const a = WB.mergeSettings(changes.settings.oldValue);
  const b = WB.mergeSettings(changes.settings.newValue);
  if (a.enabled !== b.enabled || JSON.stringify(a.disabledSites) !== JSON.stringify(b.disabledSites)) {
    serial(syncScripts);
  }
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'loading') return;
  serial(async () => {
    const { tabCounts = {} } = await chrome.storage.session.get('tabCounts');
    if (tabCounts[tabId]) {
      delete tabCounts[tabId];
      await chrome.storage.session.set({ tabCounts });
    }
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(async () => {
    const { tabCounts = {} } = await chrome.storage.session.get('tabCounts');
    delete tabCounts[tabId];
    await chrome.storage.session.set({ tabCounts });
  });
});

chrome.runtime.onInstalled.addListener(async (details) => {
  await serial(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: WB.mergeSettings(settings) });
  });
  await serial(syncScripts);

  // Clean walls already showing in open tabs without requiring a reload.
  if (details.reason === 'install' || details.reason === 'update') {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const tab of tabs) {
      chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ['shared/defaults.js', 'content/cleaner.js']
      }).catch(() => {});
    }
  }
});

chrome.runtime.onStartup.addListener(() => serial(syncScripts));
