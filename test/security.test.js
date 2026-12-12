/* Regression tests for Wallbreaker security & stability fixes.
 * Run with macOS JavaScriptCore:
 *   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc test/security.test.js
 */
'use strict';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    failed++;
    throw new Error('Assertion failed: ' + msg);
  }
  passed++;
}

function assertEq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failed++;
    throw new Error(`Assertion failed (${msg}): expected ${e}, got ${a}`);
  }
  passed++;
}

if (typeof globalThis.URL === 'undefined') {
  globalThis.URL = function URL(str) {
    const m = String(str).match(/^([a-z][a-z0-9+.-]*:)\/\/([^/:?#]+)(?::\d+)?([/?#].*)?$/i);
    if (!m) throw new TypeError('Invalid URL: ' + str);
    this.protocol = m[1].toLowerCase();
    this.hostname = m[2];
  };
}

// In-memory Chrome extension API mock
function createStorageArea() {
  let store = {};
  return {
    _reset() { store = {}; },
    _raw() { return store; },
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: store[keys] === undefined ? undefined : JSON.parse(JSON.stringify(store[keys])) };
      const out = {};
      for (const k of keys) {
        if (store[k] !== undefined) out[k] = JSON.parse(JSON.stringify(store[k]));
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store[k] = JSON.parse(JSON.stringify(v));
      }
    }
  };
}

const localStore = createStorageArea();
const sessionStore = createStorageArea();
const runtimeListeners = [];
let registeredScripts = [];

const EXT_ID = 'wallbreaker-test-ext-id';
const EXT_URL = `chrome-extension://${EXT_ID}/`;

globalThis.chrome = {
  storage: {
    local: localStore,
    session: sessionStore,
    onChanged: { addListener() {} }
  },
  runtime: {
    id: EXT_ID,
    getURL: (p) => EXT_URL + (p || ''),
    onMessage: { addListener(fn) { runtimeListeners.push(fn); } },
    onInstalled: { addListener() {} },
    onStartup: { addListener() {} }
  },
  scripting: {
    async getRegisteredContentScripts() { return registeredScripts; },
    async unregisterContentScripts({ ids }) {
      registeredScripts = registeredScripts.filter((s) => !ids.includes(s.id));
    },
    async registerContentScripts(list) { registeredScripts.push(...list); },
    async executeScript() {}
  },
  action: {
    async setBadgeText() {},
    async setBadgeBackgroundColor() {}
  },
  tabs: {
    onUpdated: { addListener() {} },
    onRemoved: { addListener() {} },
    async query() { return []; }
  }
};
const installedListeners = [];
globalThis.chrome.runtime.onInstalled = { addListener(fn) { installedListeners.push(fn); } };

function dispatchBgMessage(msg, sender) {
  return new Promise((resolve) => {
    let resolved = false;
    const reply = (res) => { resolved = true; resolve(res); };
    for (const fn of runtimeListeners) {
      const asyncReply = fn(msg, sender, reply);
      if (asyncReply !== true && !resolved) {
        resolve(undefined);
      }
    }
  });
}

load('shared/defaults.js');
load('background.js');

const EXT_SENDER = { id: EXT_ID, url: EXT_URL + 'dashboard/dashboard.html' };
const TAB_SENDER = (url, tabId = 10) => ({ id: EXT_ID, tab: { id: tabId, url }, url });

async function runTests() {
  // 1. WB.sanitizeSettingsWithReport / mergeSettings
  {
    const arrInput = ['not', 'an', 'object'];
    assertEq(WB.sanitizeSettings(arrInput).enabled, true, 'rejects top-level array');

    const dirty = JSON.parse('{"enabled":"yes","showBadge":123,"modules":{"removeWalls":false,"evilModule":true},"disabledSites":["https://WWW.Example.COM/foo","bad host","example.com"],"extraAdHosts":["HTTP://ADS.Foo.com/x","__proto__"],"keywords":["ok","adblock detected","  AdBlock   Detected  ",123],"customRules":{"__proto__":[".x"],"constructor":[".y"],"*":[".ok",123,"   "],"bad_host":[".z"],"Example.ORG":[".wall"]}}');
    const { settings, skipped } = WB.sanitizeSettingsWithReport(dirty, {
      validateSelector: (sel) => !sel.startsWith('[bad')
    });
    assertEq(settings.enabled, true, 'non-boolean enabled falls back');
    assertEq(settings.showBadge, true, 'non-boolean showBadge falls back');
    assertEq(settings.modules.removeWalls, false, 'valid module boolean preserved');
    assert(!Object.prototype.hasOwnProperty.call(settings.modules, 'evilModule'), 'unknown module dropped');
    assertEq(settings.disabledSites, ['example.com'], 'disabledSites normalized & deduped');
    assertEq(settings.extraAdHosts, ['ads.foo.com'], 'extraAdHosts normalized');
    assertEq(settings.keywords, ['adblock detected'], 'short/non-string keywords dropped & deduped');
    assertEq(Object.keys(settings.customRules).sort(), ['*', 'example.org'], 'forbidden & invalid rule keys dropped');
    assert(!Object.prototype.hasOwnProperty.call(settings.customRules, '__proto__'), '__proto__ key rejected');
    assertEq(WB.rulesFor('__proto__', settings.customRules), ['.ok'], 'rulesFor ignores prototype keys safely');
    assert(skipped > 0, 'skipped count tracks rejected entries');
  }

  // 2. Sender authorization on privileged endpoints
  {
    const tabSender = TAB_SENDER('https://evil.example/');
    const r1 = await dispatchBgMessage({ type: 'wb:updateSettings', op: 'setEnabled', value: false }, tabSender);
    assertEq(r1.ok, false, 'tab sender rejected for wb:updateSettings');
    const r2 = await dispatchBgMessage({ type: 'wb:resync' }, tabSender);
    assertEq(r2.ok, false, 'tab sender rejected for wb:resync');
    const r3 = await dispatchBgMessage({ type: 'wb:clearLog' }, tabSender);
    assertEq(r3.ok, false, 'tab sender rejected for wb:clearLog');
    const r4 = await dispatchBgMessage({ type: 'wb:clearStats' }, tabSender);
    assertEq(r4.ok, false, 'tab sender rejected for wb:clearStats');
    const r5 = await dispatchBgMessage({ type: 'wb:resetAll' }, tabSender);
    assertEq(r5.ok, false, 'tab sender rejected for wb:resetAll');
    const r6 = await dispatchBgMessage({ type: 'wb:getTabCount', tabId: 10 }, tabSender);
    assertEq(r6, { removed: 0, spoofed: 0 }, 'tab sender gets empty count on wb:getTabCount');
  }

  // 3. Spoof/Removed host derivation, kind allowlist, oversized kind & batch limits
  {
    localStore._reset();
    sessionStore._reset();
    const hugeKind = 'x'.repeat(200000);
    await dispatchBgMessage({
      type: 'wb:spoofed',
      host: 'spoofed-by-attacker.com',
      items: [
        null,
        'string-item',
        { kind: 'arbitrary-kind', url: 'https://evil.example/a' },
        { kind: hugeKind, url: 'https://evil.example/b' },
        { kind: 'fetch', url: 'https://ads.example/' + 'z'.repeat(500) }
      ]
    }, TAB_SENDER('https://www.Victim.com/article', 22));

    // Attempt prototype pollution via host
    await dispatchBgMessage({
      type: 'wb:spoofed',
      host: '__proto__',
      items: [{ kind: 'fetch', url: 'https://ads.example/1' }]
    }, TAB_SENDER('https://__proto__/test', 23));

    // Non-http sender rejected
    await dispatchBgMessage({
      type: 'wb:addRule',
      selector: '.wall'
    }, TAB_SENDER('file:///Users/test/index.html', 24)).then((res) => {
      assertEq(res.ok, false, 'file:// rejected for wb:addRule');
    });

    // Wait for serial() promise chain
    await dispatchBgMessage({ type: 'wb:updateSettings', op: 'setShowBadge', value: true }, EXT_SENDER);

    const { stats, log } = await localStore.get(['stats', 'log']);
    assertEq(stats.spoofed, 1, 'only 1 valid spoofed item recorded');
    assert(WB.hasOwn(stats.sites, 'victim.com'), 'host derived from sender.url rather than msg.host');
    assert(!WB.hasOwn(stats.sites, 'spoofed-by-attacker.com'), 'spoofed msg.host ignored');
    assert(Object.prototype.removed === undefined && Object.prototype.last === undefined, 'Object.prototype untouched');
    assertEq(log.length, 1, 'invalid items dropped from log');
    assertEq(log[0].kind, 'fetch', 'allowlisted kind preserved');
    assert(log[0].detail.length === 160, 'detail truncated to 160 chars');
  }

  // 4. Serialized concurrent settings updates do not race/drop writes
  {
    localStore._reset();
    const calls = [
      dispatchBgMessage({ type: 'wb:updateSettings', op: 'setModule', key: 'aggressive', value: true }, EXT_SENDER),
      dispatchBgMessage({ type: 'wb:updateSettings', op: 'addKeyword', keyword: 'custom blocker phrase' }, EXT_SENDER),
      dispatchBgMessage({ type: 'wb:updateSettings', op: 'addExtraHost', host: 'https://track.example.net/ad.js' }, EXT_SENDER),
      dispatchBgMessage({ type: 'wb:addRule', selector: '#paywall-overlay' }, TAB_SENDER('https://news.example.org/story'))
    ];
    const results = await Promise.all(calls);
    assert(results.every((r) => r && r.ok === true), 'all concurrent serialized writes succeeded');
    const { settings } = await localStore.get('settings');
    assertEq(settings.modules.aggressive, true, 'concurrent module toggle persisted');
    assert(settings.keywords.includes('custom blocker phrase'), 'concurrent keyword addition persisted');
    assert(settings.extraAdHosts.includes('track.example.net'), 'concurrent extraAdHosts persisted');
    assertEq(settings.customRules['news.example.org'], ['#paywall-overlay'], 'concurrent wb:addRule persisted under sender host');
  }

  // 4b. Background stats.sites eviction cap (MAX_SITES = 500) & additional ops
  {
    localStore._reset();
    const seededSites = {};
    for (let i = 0; i < 500; i++) {
      seededSites[`site-${i}.example`] = { removed: 1, spoofed: 0, last: i + 1 };
    }
    await localStore.set({ stats: { removed: 500, spoofed: 0, sites: seededSites }, log: [] });
    await dispatchBgMessage({
      type: 'wb:removed',
      items: [{ kind: 'wall', label: 'overlay' }]
    }, TAB_SENDER('https://newest.example/'));
    await dispatchBgMessage({ type: 'wb:updateSettings', op: 'setShowBadge', value: false }, EXT_SENDER);
    const { stats } = await localStore.get('stats');
    assertEq(Object.keys(stats.sites).length, 500, 'stats.sites capped at 500 entries');
    assert(WB.hasOwn(stats.sites, 'newest.example'), 'newest site retained');
    assert(!WB.hasOwn(stats.sites, 'site-0.example'), 'oldest site evicted');

    const rInvalidOp = await dispatchBgMessage({ type: 'wb:updateSettings', op: 'badOp' }, EXT_SENDER);
    assertEq(rInvalidOp.ok, false, 'unknown op rejected');
    const rCount = await dispatchBgMessage({ type: 'wb:getTabCount', tabId: -1 }, EXT_SENDER);
    assertEq(rCount, { removed: 0, spoofed: 0 }, 'negative tabId returns zero counts');
  }

  // 4c. onInstalled keyword migration backfills new anti-adblock phrases once
  {
    localStore._reset();
    await localStore.set({
      settings: { enabled: true, keywords: ['adblock detected'] }
    });
    assert(installedListeners.length === 1, 'onInstalled listener registered');
    await installedListeners[0]({ reason: 'update' });
    const { settings, kwMigration } = await localStore.get(['settings', 'kwMigration']);
    assertEq(kwMigration, 1, 'kwMigration flag saved');
    assert(settings.keywords.includes('adblock detected'), 'existing keyword preserved');
    assert(settings.keywords.includes('disable the ad blocker'), 'new NY Post keyword backfilled');
    assert(settings.keywords.includes('allow ads on'), 'allow ads on keyword backfilled');
  }

  // 4d. syncScripts registers content scripts with matchOriginAsFallback: true
  {
    localStore._reset();
    registeredScripts = [];
    await localStore.set({ settings: WB.sanitizeSettings({ enabled: true }) });
    await dispatchBgMessage({ type: 'wb:resync' }, EXT_SENDER);
    assertEq(registeredScripts.length, 2, 'registered main and cleaner content scripts');
    assert(registeredScripts.every((s) => s.matchOriginAsFallback === true && s.allFrames === true),
      'content scripts register with matchOriginAsFallback and allFrames');
  }

  // 5. content/cleaner.js EVT_HIT validation and config minimization in simulated DOM
  {
    const docListeners = {};
    const dispatched = [];
    const oldWin = globalThis.window;
    const oldDoc = globalThis.document;
    const oldLoc = globalThis.location;
    const oldCE = globalThis.CustomEvent;
    const oldMO = globalThis.MutationObserver;
    const oldSetTimeout = globalThis.setTimeout;
    const oldClearTimeout = globalThis.clearTimeout;
    const oldSend = globalThis.chrome.runtime.sendMessage;

    const scheduledTimers = [];
    let nextTimerId = 1;
    globalThis.setTimeout = (fn, ms) => {
      const id = nextTimerId++;
      scheduledTimers.push({ id, fn, ms, cleared: false });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      const t = scheduledTimers.find((x) => x.id === id);
      if (t) t.cleared = true;
    };

    const sentFromCleaner = [];
    globalThis.chrome.runtime.sendMessage = async (m) => {
      sentFromCleaner.push(m);
      return { ok: true };
    };
    globalThis.__wbCleanerLoaded = false;
    globalThis.location = { hostname: 'www.test-site.example' };
    globalThis.window = {
      top: null,
      addEventListener() {}
    };
    globalThis.window.top = globalThis.window;
    globalThis.CustomEvent = function CustomEvent(type, init) {
      this.type = type;
      this.detail = init ? init.detail : undefined;
    };
    globalThis.MutationObserver = function MutationObserver() {
      this.observe = () => {};
      this.disconnect = () => {};
    };
    globalThis.document = {
      readyState: 'complete',
      body: null,
      documentElement: {},
      addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
      dispatchEvent(ev) { dispatched.push(ev); }
    };

    await localStore.set({
      settings: WB.sanitizeSettings({
        enabled: true,
        modules: { spoofNetwork: false },
        extraAdHosts: ['secret-custom-host.example']
      })
    });

    load('content/cleaner.js');
    // Let cleaner.js's initial chrome.storage.local.get('settings').then(...) resolve
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Check pushConfig minimizes extraAdHosts when spoofNetwork is false
    const cfgEvents = dispatched.filter((e) => e.type === 'wb:cfg:7f3a');
    assert(cfgEvents.length >= 1, 'cleaner dispatched wb:cfg:7f3a');
    const cfgPayload = JSON.parse(cfgEvents[cfgEvents.length - 1].detail);
    assertEq(cfgPayload.extraAdHosts, [], 'extraAdHosts omitted when spoofNetwork is disabled');

    // Flood wb:hit:7f3a with invalid and oversized payloads + >50 valid items
    const hitHandlers = docListeners['wb:hit:7f3a'] || [];
    assert(hitHandlers.length === 1, 'cleaner registered wb:hit:7f3a listener');
    const fireHit = (detail) => hitHandlers[0]({ detail });

    fireHit(null);
    fireHit('null');
    fireHit(JSON.stringify({ kind: 'bogus', url: 'https://x.test' }));
    fireHit(JSON.stringify({ kind: 'fetch', url: 'https://x.test/' + 'a'.repeat(3000) }));
    for (let i = 0; i < 80; i++) {
      fireHit(JSON.stringify({ kind: 'fetch', url: `https://ads.example/${i}` }));
    }

    // Trigger the 800ms spoof flush timer deterministically
    const spoofFlushTimers = scheduledTimers.filter((t) => !t.cleared && t.ms === 800);
    assertEq(spoofFlushTimers.length, 1, 'scheduled one 800ms spoof flush timer');
    spoofFlushTimers[0].fn();

    const spoofMsgs = sentFromCleaner.filter((m) => m.type === 'wb:spoofed');
    assertEq(spoofMsgs.length, 1, 'one batched wb:spoofed sent');
    assertEq(spoofMsgs[0].items.length, 50, 'spoofQ capped at 50 items per batch');
    assert(spoofMsgs[0].items.every((it) => it.kind === 'fetch'), 'only allowlisted kinds forwarded');

    // Also verify 300-hit per-page ceiling across multiple batches
    for (let batch = 0; batch < 6; batch++) {
      for (let i = 0; i < 50; i++) {
        fireHit(JSON.stringify({ kind: 'xhr', url: `https://ads.example/b${batch}/${i}` }));
      }
      const nextTimers = scheduledTimers.filter((t) => !t.cleared && t.ms === 800);
      if (nextTimers.length > 1) nextTimers[nextTimers.length - 1].fn();
    }
    const totalForwarded = sentFromCleaner
      .filter((m) => m.type === 'wb:spoofed')
      .reduce((sum, m) => sum + m.items.length, 0);
    assertEq(totalForwarded, 300, 'per-page spoof total capped at 300');

    globalThis.window = oldWin;
    globalThis.document = oldDoc;
    globalThis.location = oldLoc;
    globalThis.CustomEvent = oldCE;
    globalThis.MutationObserver = oldMO;
    globalThis.setTimeout = oldSetTimeout;
    globalThis.clearTimeout = oldClearTimeout;
    globalThis.chrome.runtime.sendMessage = oldSend;
  }

  // 6. content/cleaner.js Shadow DOM traversal (closed shadowRoot) & zero-width stripping
  {
    const observedTargets = [];
    const oldWin = globalThis.window;
    const oldDoc = globalThis.document;
    const oldLoc = globalThis.location;
    const oldCE = globalThis.CustomEvent;
    const oldMO = globalThis.MutationObserver;
    const oldNF = globalThis.NodeFilter;
    const oldGCS = globalThis.getComputedStyle;
    const oldIW = globalThis.innerWidth;
    const oldIH = globalThis.innerHeight;
    const oldSetTimeout = globalThis.setTimeout;
    const oldClearTimeout = globalThis.clearTimeout;
    const oldDom = globalThis.chrome.dom;
    const oldSend = globalThis.chrome.runtime.sendMessage;

    const scheduledTimers = [];
    let nextTimerId = 1;
    globalThis.setTimeout = (fn, ms) => {
      const id = nextTimerId++;
      scheduledTimers.push({ id, fn, ms, cleared: false });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      const t = scheduledTimers.find((x) => x.id === id);
      if (t) t.cleared = true;
    };

    const sentMsgs = [];
    globalThis.chrome.runtime.sendMessage = async (m) => {
      sentMsgs.push(m);
      return { ok: true };
    };

    let moCallback = null;
    globalThis.MutationObserver = function MutationObserver(cb) {
      moCallback = cb;
      this.observe = (target) => { observedTargets.push(target); };
      this.disconnect = () => {};
    };
    globalThis.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_SKIP: 3 };
    globalThis.CustomEvent = function CustomEvent(type, init) {
      this.type = type;
      this.detail = init ? init.detail : undefined;
    };
    globalThis.innerWidth = 1280;
    globalThis.innerHeight = 800;

    // Build mock closed shadow DOM modal: <div id="admiral-host" (fixed)> -> #closed-shadow -> <p>text</p>
    let hostRemoved = false;
    const bodyEl = { nodeType: 1, tagName: 'BODY', style: { setProperty() {} }, querySelectorAll: () => [] };
    const docEl = { nodeType: 1, tagName: 'HTML', style: { setProperty() {} }, appendChild() {} };
    const admiralHost = {
      nodeType: 1,
      tagName: 'DIV',
      id: 'admiral-host',
      className: '',
      isConnected: true,
      parentElement: bodyEl,
      textContent: '',
      style: { setProperty() {} },
      getAttribute: () => null,
      closest: () => null,
      getBoundingClientRect: () => ({ width: 800, height: 600 }),
      querySelectorAll: () => [],
      remove() { hostRemoved = true; this.isConnected = false; }
    };
    const closedShadow = {
      nodeType: 11,
      host: admiralHost,
      querySelectorAll: () => []
    };
    const pEl = {
      nodeType: 1,
      tagName: 'P',
      id: '',
      className: '',
      isConnected: true,
      parentElement: null,
      getRootNode: () => closedShadow,
      textContent: "Please disable your ad\u200bblocker so you don't miss any of the good bits!",
      innerText: "Please disable your ad\u200bblocker so you don't miss any of the good bits!",
      getAttribute: () => null,
      closest: () => null,
      querySelectorAll: () => []
    };
    const textNode = {
      nodeType: 3,
      parentElement: pEl,
      data: pEl.textContent
    };
    pEl._textNodes = [textNode];
    closedShadow._textNodes = [textNode];
    closedShadow.querySelectorAll = () => [pEl];

    globalThis.chrome.dom = {
      openOrClosedShadowRoot: (el) => (el === admiralHost ? closedShadow : null)
    };
    globalThis.getComputedStyle = (el) => {
      if (el === admiralHost) return { position: 'fixed', zIndex: '999999', display: 'block' };
      return { position: 'static', zIndex: 'auto', display: 'block', overflow: 'visible', overflowY: 'visible', filter: 'none' };
    };
    globalThis.__wbCleanerLoaded = false;
    globalThis.location = { hostname: 'www.news.com.au' };
    globalThis.window = { top: null, addEventListener() {} };
    globalThis.window.top = globalThis.window;
    globalThis.document = {
      readyState: 'complete',
      body: bodyEl,
      head: docEl,
      documentElement: docEl,
      addEventListener() {},
      dispatchEvent() {},
      createElement: () => ({ setAttribute() {}, textContent: '' }),
      querySelectorAll: () => [],
      createTreeWalker(root, _what, filter) {
        const list = root._textNodes || [];
        let i = 0;
        return {
          nextNode() {
            while (i < list.length) {
              const n = list[i++];
              if (!filter || filter.acceptNode(n) === 1) return n;
            }
            return null;
          }
        };
      }
    };

    await localStore.set({ settings: WB.sanitizeSettings({ enabled: true }) });
    load('content/cleaner.js');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    assert(typeof moCallback === 'function', 'MutationObserver registered in Shadow DOM test');
    moCallback([{ type: 'childList', addedNodes: [admiralHost] }]);
    const flushTimers = scheduledTimers.filter((t) => !t.cleared && t.ms === 60);
    assertEq(flushTimers.length, 1, 'scheduled 60ms flush for added shadow host');
    flushTimers[0].fn();

    assert(observedTargets.includes(closedShadow), 'attached MutationObserver to closed shadow root');
    assertEq(hostRemoved, true, 'removed overlay shadow host via cross-boundary findContainer + zero-width strip');

    const reportTimers = scheduledTimers.filter((t) => !t.cleared && t.ms === 400);
    assertEq(reportTimers.length, 1, 'scheduled wb:removed report');
    reportTimers[0].fn();
    const removedMsgs = sentMsgs.filter((m) => m.type === 'wb:removed');
    assertEq(removedMsgs.length, 1, 'sent wb:removed message for shadow DOM wall');
    assertEq(removedMsgs[0].items[0].kind, 'wall', 'classified large shadow DOM modal as wall');

    // Simulate Admiral re-inserting the exact same element reference into body
    hostRemoved = false;
    admiralHost.isConnected = true;
    moCallback([{ type: 'childList', addedNodes: [admiralHost] }]);
    const retryFlush = scheduledTimers.filter((t) => !t.cleared && t.ms === 60);
    assert(retryFlush.length >= 2, 'scheduled flush for re-inserted modal');
    retryFlush[retryFlush.length - 1].fn();
    assertEq(hostRemoved, true, 're-inserted modal element removed again without being skipped by handled');

    globalThis.window = oldWin;
    globalThis.document = oldDoc;
    globalThis.location = oldLoc;
    globalThis.CustomEvent = oldCE;
    globalThis.MutationObserver = oldMO;
    globalThis.NodeFilter = oldNF;
    globalThis.getComputedStyle = oldGCS;
    globalThis.innerWidth = oldIW;
    globalThis.innerHeight = oldIH;
    globalThis.setTimeout = oldSetTimeout;
    globalThis.clearTimeout = oldClearTimeout;
    globalThis.chrome.dom = oldDom;
    globalThis.chrome.runtime.sendMessage = oldSend;
  }

  print(`OK: ${passed} assertions passed, ${failed} failed.`);
  if (failed > 0) throw new Error('Tests failed');
}

runTests().catch((err) => {
  print('ERROR: ' + (err && err.message ? err.message : err) + '\n' + (err && err.stack ? err.stack : ''));
  throw err;
});
