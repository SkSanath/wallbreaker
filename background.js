/* Wallbreaker service worker: registers content scripts, keeps stats and the badge. */
if (typeof importScripts === 'function') importScripts('shared/defaults.js');

const SCRIPT_IDS = ['wb-main', 'wb-cleaner'];
const LOG_LIMIT = 200;
const MAX_ITEMS_PER_EVENT = 50;
const MAX_SITES = 500;
const ALLOWED_KINDS = {
  spoofed: new Set(WB.SPOOF_KINDS),
  removed: new Set(WB.REMOVED_KINDS)
};

// Serialize all async storage work so read-modify-write never races.
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn);
  chain = p.catch((e) => console.warn('[Wallbreaker]', e));
  return p;
}

function isExtensionSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id || sender.tab) return false;
  const origin = chrome.runtime.getURL('');
  return typeof sender.url === 'string' && sender.url.startsWith(origin);
}

function senderHost(sender) {
  if (!sender || sender.id !== chrome.runtime.id || !sender.tab || typeof sender.url !== 'string') return '';
  try {
    const u = new URL(sender.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return WB.normalizeHost(u.hostname);
  } catch (_) {
    return '';
  }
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
    matchOriginAsFallback: true,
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
  const c = WB.isPlainObject(tabCounts[tabId]) ? tabCounts[tabId] : { removed: 0, spoofed: 0 };
  c[field] = (Number(c[field]) || 0) + n;
  tabCounts[tabId] = c;
  await chrome.storage.session.set({ tabCounts });
  const s = await getSettings();
  if (s.showBadge && s.enabled) {
    const total = (Number(c.removed) || 0) + (Number(c.spoofed) || 0);
    chrome.action.setBadgeText({ tabId, text: total ? String(total > 999 ? '999+' : total) : '' }).catch(() => {});
  }
}

function cleanSitesMap(rawSites) {
  const out = {};
  if (!WB.isPlainObject(rawSites)) return out;
  for (const k of Object.keys(rawSites)) {
    const nh = WB.normalizeHost(k);
    if (!nh || !WB.isSafeKey(nh)) continue;
    const v = rawSites[k];
    if (!WB.isPlainObject(v)) continue;
    out[nh] = {
      removed: typeof v.removed === 'number' && Number.isFinite(v.removed) && v.removed >= 0 ? v.removed : 0,
      spoofed: typeof v.spoofed === 'number' && Number.isFinite(v.spoofed) && v.spoofed >= 0 ? v.spoofed : 0,
      last: typeof v.last === 'number' && Number.isFinite(v.last) && v.last >= 0 ? v.last : 0
    };
  }
  return out;
}

async function record(tabId, host, field, items) {
  const kinds = ALLOWED_KINDS[field];
  if (!kinds || !host || !WB.isSafeKey(host) || !Array.isArray(items) || !items.length) return;
  const valid = [];
  for (const it of items) {
    if (valid.length >= MAX_ITEMS_PER_EVENT) break;
    if (!WB.isPlainObject(it) || !kinds.has(it.kind)) continue;
    const rawDetail = typeof it.label === 'string' ? it.label : (typeof it.url === 'string' ? it.url : '');
    valid.push({ kind: it.kind, detail: rawDetail.slice(0, 160) });
  }
  if (!valid.length) return;

  const stored = await chrome.storage.local.get(['stats', 'log']);
  const rawStats = WB.isPlainObject(stored.stats) ? stored.stats : {};
  const stats = {
    removed: typeof rawStats.removed === 'number' && Number.isFinite(rawStats.removed) && rawStats.removed >= 0 ? rawStats.removed : 0,
    spoofed: typeof rawStats.spoofed === 'number' && Number.isFinite(rawStats.spoofed) && rawStats.spoofed >= 0 ? rawStats.spoofed : 0,
    sites: cleanSitesMap(rawStats.sites)
  };
  const log = Array.isArray(stored.log) ? stored.log : [];

  stats[field] += valid.length;
  const site = WB.hasOwn(stats.sites, host) ? stats.sites[host] : { removed: 0, spoofed: 0, last: 0 };
  site[field] += valid.length;
  site.last = Date.now();
  stats.sites[host] = site;

  const siteKeys = Object.keys(stats.sites);
  if (siteKeys.length > MAX_SITES) {
    siteKeys.sort((a, b) => stats.sites[a].last - stats.sites[b].last);
    for (const oldKey of siteKeys.slice(0, siteKeys.length - MAX_SITES)) {
      delete stats.sites[oldKey];
    }
  }

  const now = Date.now();
  for (const it of valid) {
    log.unshift({ t: now, host, type: field, kind: it.kind, detail: it.detail });
  }
  log.length = Math.min(log.length, LOG_LIMIT);
  await chrome.storage.local.set({ stats, log });
  await bumpTab(tabId, field, valid.length);
}

async function addSiteRule(host, selector) {
  if (!host || !WB.isSafeKey(host) || typeof selector !== 'string') {
    return { ok: false, error: 'Invalid host or selector' };
  }
  const sel = selector.trim();
  if (!sel || sel.length > 500) return { ok: false, error: 'Invalid selector' };
  const s = await getSettings();
  const list = WB.hasOwn(s.customRules, host) && Array.isArray(s.customRules[host]) ? s.customRules[host] : [];
  if (!list.includes(sel)) list.push(sel);
  s.customRules[host] = list;
  const clean = WB.sanitizeSettings(s);
  await chrome.storage.local.set({ settings: clean });
  return { ok: true, host, selector: sel, settings: clean };
}

async function applySettingsOp(msg) {
  let s = await getSettings();
  switch (msg.op) {
    case 'setEnabled':
      if (typeof msg.value !== 'boolean') return { ok: false, error: 'Invalid value' };
      s.enabled = msg.value;
      break;
    case 'setShowBadge':
      if (typeof msg.value !== 'boolean') return { ok: false, error: 'Invalid value' };
      s.showBadge = msg.value;
      break;
    case 'setModule':
      if (typeof msg.key !== 'string' || !WB.hasOwn(WB.DEFAULTS.modules, msg.key) || typeof msg.value !== 'boolean') {
        return { ok: false, error: 'Invalid module' };
      }
      s.modules[msg.key] = msg.value;
      break;
    case 'setSiteEnabled': {
      const h = WB.normalizeHost(msg.host);
      if (!h || typeof msg.enabled !== 'boolean') return { ok: false, error: 'Invalid site' };
      s.disabledSites = s.disabledSites.filter((x) => !WB.hostMatches(h, [x]));
      if (!msg.enabled) s.disabledSites.push(h);
      break;
    }
    case 'removeDisabledSite':
      if (typeof msg.host !== 'string') return { ok: false, error: 'Invalid site' };
      s.disabledSites = s.disabledSites.filter((x) => x !== msg.host);
      break;
    case 'addKeyword': {
      if (typeof msg.keyword !== 'string') return { ok: false, error: 'Invalid keyword' };
      const kw = msg.keyword.trim().toLowerCase().replace(/\s+/g, ' ');
      if (kw.length < 4 || kw.length > 200) return { ok: false, error: 'Keyword is too short' };
      if (!s.keywords.includes(kw)) s.keywords.push(kw);
      break;
    }
    case 'removeKeyword':
      if (typeof msg.keyword !== 'string') return { ok: false, error: 'Invalid keyword' };
      s.keywords = s.keywords.filter((x) => x !== msg.keyword);
      break;
    case 'resetKeywords':
      s.keywords = WB.clone(WB.DEFAULTS.keywords);
      break;
    case 'addRule': {
      if (typeof msg.host !== 'string' || typeof msg.selector !== 'string') return { ok: false, error: 'Invalid rule' };
      const h = msg.host.trim() === '*' ? '*' : WB.normalizeHost(msg.host);
      const sel = msg.selector.trim();
      if (!h || !WB.isSafeKey(h) || !sel || sel.length > 500) return { ok: false, error: 'Invalid rule' };
      const list = WB.hasOwn(s.customRules, h) && Array.isArray(s.customRules[h]) ? s.customRules[h] : [];
      if (!list.includes(sel)) list.push(sel);
      s.customRules[h] = list;
      break;
    }
    case 'removeRule': {
      if (typeof msg.host !== 'string' || typeof msg.selector !== 'string') return { ok: false, error: 'Invalid rule' };
      if (!WB.isSafeKey(msg.host) || !WB.hasOwn(s.customRules, msg.host)) break;
      s.customRules[msg.host] = s.customRules[msg.host].filter((x) => x !== msg.selector);
      if (!s.customRules[msg.host].length) delete s.customRules[msg.host];
      break;
    }
    case 'addExtraHost': {
      const h = WB.normalizeHost(msg.host);
      if (!h) return { ok: false, error: 'Invalid host' };
      if (!s.extraAdHosts.includes(h)) s.extraAdHosts.push(h);
      break;
    }
    case 'removeExtraHost':
      if (typeof msg.host !== 'string') return { ok: false, error: 'Invalid host' };
      s.extraAdHosts = s.extraAdHosts.filter((x) => x !== msg.host);
      break;
    case 'replaceSettings':
      if (!WB.isPlainObject(msg.settings)) return { ok: false, error: 'Invalid settings payload' };
      s = msg.settings;
      break;
    default:
      return { ok: false, error: 'Unknown settings operation' };
  }
  const clean = WB.sanitizeSettings(s);
  await chrome.storage.local.set({ settings: clean });
  return { ok: true, settings: clean };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!WB.isPlainObject(msg)) return false;
  const tabId = sender && sender.tab ? sender.tab.id : null;
  switch (msg.type) {
    case 'wb:removed': {
      const host = senderHost(sender);
      if (host) serial(() => record(tabId, host, 'removed', msg.items));
      return false;
    }
    case 'wb:spoofed': {
      const host = senderHost(sender);
      if (host) serial(() => record(tabId, host, 'spoofed', msg.items));
      return false;
    }
    case 'wb:addRule': {
      const host = senderHost(sender);
      if (!host) { reply({ ok: false, error: 'Unsupported page' }); return false; }
      serial(() => addSiteRule(host, msg.selector)).then(reply, (e) => reply({ ok: false, error: String(e) }));
      return true;
    }
    case 'wb:updateSettings':
      if (!isExtensionSender(sender)) { reply({ ok: false, error: 'Unauthorized' }); return false; }
      serial(() => applySettingsOp(msg)).then(reply, (e) => reply({ ok: false, error: String(e) }));
      return true;
    case 'wb:clearStats':
      if (!isExtensionSender(sender)) { reply({ ok: false, error: 'Unauthorized' }); return false; }
      serial(() => chrome.storage.local.set({ stats: { removed: 0, spoofed: 0, sites: {} } }))
        .then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) }));
      return true;
    case 'wb:clearLog':
      if (!isExtensionSender(sender)) { reply({ ok: false, error: 'Unauthorized' }); return false; }
      serial(() => chrome.storage.local.set({ log: [] }))
        .then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) }));
      return true;
    case 'wb:resetAll':
      if (!isExtensionSender(sender)) { reply({ ok: false, error: 'Unauthorized' }); return false; }
      serial(async () => {
        const defaults = WB.mergeSettings(null);
        await chrome.storage.local.set({ settings: defaults, stats: { removed: 0, spoofed: 0, sites: {} }, log: [] });
        return { ok: true, settings: defaults };
      }).then(reply, (e) => reply({ ok: false, error: String(e) }));
      return true;
    case 'wb:getTabCount':
      if (!isExtensionSender(sender) || !Number.isInteger(msg.tabId) || msg.tabId < 0) {
        reply({ removed: 0, spoofed: 0 });
        return false;
      }
      chrome.storage.session.get('tabCounts').then(({ tabCounts = {} }) => {
        reply(tabCounts[msg.tabId] || { removed: 0, spoofed: 0 });
      });
      return true;
    case 'wb:resync':
      if (!isExtensionSender(sender)) { reply({ ok: false, error: 'Unauthorized' }); return false; }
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

const EXTRA_DEFAULT_KEYWORDS = [
  'disable the adblock',
  'disable the ad blocker',
  'disable the ad-blocker',
  'allow ads on',
  'ad blocker in your browser'
];

chrome.runtime.onInstalled.addListener(async (details) => {
  await serial(async () => {
    const { settings, kwMigration = 0 } = await chrome.storage.local.get(['settings', 'kwMigration']);
    const clean = WB.mergeSettings(settings);
    if (kwMigration < 1) {
      for (const kw of EXTRA_DEFAULT_KEYWORDS) {
        if (!clean.keywords.includes(kw)) clean.keywords.push(kw);
      }
      await chrome.storage.local.set({ settings: WB.sanitizeSettings(clean), kwMigration: 1 });
    } else {
      await chrome.storage.local.set({ settings: clean });
    }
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
