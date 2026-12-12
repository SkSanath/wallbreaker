/* Wallbreaker page-world script (runs in the page's own JS context at document_start).
 * Makes common adblock / DNS-block detection techniques report "no blocker". */
(() => {
  'use strict';
  const EVT_CFG = 'wb:cfg:7f3a';
  const EVT_HIT = 'wb:hit:7f3a';

  const cfg = { active: true, stubLibraries: true, spoofNetwork: true, spoofBait: true };
  let extraHosts = [];
  document.addEventListener(EVT_CFG, (e) => {
    try {
      if (typeof e.detail !== 'string' || e.detail.length > 262144) return;
      const c = JSON.parse(e.detail);
      if (!c || typeof c !== 'object' || Array.isArray(c)) return;
      if (typeof c.active === 'boolean') cfg.active = c.active;
      if (typeof c.stubLibraries === 'boolean') cfg.stubLibraries = c.stubLibraries;
      if (typeof c.spoofNetwork === 'boolean') cfg.spoofNetwork = c.spoofNetwork;
      if (typeof c.spoofBait === 'boolean') cfg.spoofBait = c.spoofBait;
      extraHosts = Array.isArray(c.extraAdHosts)
        ? c.extraAdHosts.filter((h) => typeof h === 'string').map((h) => h.toLowerCase()).filter(Boolean)
        : [];
    } catch (_) { /* ignore */ }
  });
  const on = (k) => cfg.active && cfg[k];

  /* ---------- make patched functions look native ---------- */
  const realToString = Function.prototype.toString;
  const masks = new WeakMap();
  const mask = (fake, real) => { masks.set(fake, real); return fake; };
  try {
    const ts = new Proxy(realToString, {
      apply(t, self, args) { return Reflect.apply(t, masks.has(self) ? masks.get(self) : self, args); }
    });
    masks.set(ts, realToString);
    Function.prototype.toString = ts;
  } catch (_) { /* ignore */ }

  /* ---------- report spoof hits to the isolated script ---------- */
  let hits = 0;
  const hit = (kind, url) => {
    if (hits++ > 300) return;
    try {
      document.dispatchEvent(new CustomEvent(EVT_HIT, {
        detail: JSON.stringify({ kind, url: String(url || '').slice(0, 200) })
      }));
    } catch (_) { /* ignore */ }
  };

  /* ---------- ad URL classification ---------- */
  const AD_HOST_RE = new RegExp('(^|\\.)(' + [
    'doubleclick\\.net', 'googlesyndication\\.com', 'googleadservices\\.com', 'googletagservices\\.com',
    'googletagmanager\\.com', 'google-analytics\\.com', 'adservice\\.google\\.[a-z.]+',
    'amazon-adsystem\\.com', 'adnxs\\.com', 'taboola\\.com', 'outbrain\\.com', 'criteo\\.(com|net)',
    'pubmatic\\.com', 'rubiconproject\\.com', 'openx\\.net', 'media\\.net', 'mgid\\.com',
    'revcontent\\.com', 'adform\\.net', 'popads\\.net', 'popcash\\.net', 'propellerads\\.com',
    'exoclick\\.com', 'adsterra\\.com', 'juicyads\\.com', 'adskeeper\\.(com|co\\.uk)',
    'hilltopads\\.(net|com)', 'a-ads\\.com', 'clickadu\\.com', 'trafficjunky\\.(net|com)',
    'adcash\\.com', 'onclickads\\.net', 'highperformanceformat\\.com', 'profitablecpmrate\\.com',
    'effectivegatecpm\\.com', 'monetag\\.com', 'yllix\\.com', 'adsco\\.re', 'ad-maven\\.com',
    'pagead2\\.googlesyndication\\.com', 'adblockanalytics\\.com', 'scorecardresearch\\.com'
  ].join('|') + ')$', 'i');
  const AD_PATH_RE = /\/(?:ads?|adv|adverts?|advertisement|banners?|pagead\d*|prebid|show_ads|adsbygoogle|fuckadblock|blockadblock|ad[-_]?(?:frame|banner|block|test|script|loader|manager|serve|server|sense))(?:[/._?-]|$)/i;

  function parse(u) {
    try { const url = new URL(String(u), location.href); return /^https?:$/.test(url.protocol) ? url : null; }
    catch (_) { return null; }
  }
  function isAdHost(u) {
    const url = parse(u); if (!url) return false;
    const h = url.hostname.toLowerCase();
    return AD_HOST_RE.test(h) || extraHosts.some((d) => h === d || h.endsWith('.' + d));
  }
  function isAdUrl(u) {
    const url = parse(u); if (!url) return false;
    return isAdHost(url.href) || AD_PATH_RE.test(url.pathname);
  }

  /* ---------- 1. fetch(): blocked ad request -> fake 200 ---------- */
  const realFetch = window.fetch;
  if (typeof realFetch === 'function') {
    window.fetch = mask(function fetch(input) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      const p = Reflect.apply(realFetch, this, arguments);
      if (!on('spoofNetwork') || !isAdUrl(url)) return p;
      return p.catch(() => { hit('fetch', url); return new Response('', { status: 200, statusText: 'OK' }); });
    }, realFetch);
  }

  /* ---------- 2. XHR to known ad hosts -> fake success ---------- */
  const XHR = window.XMLHttpRequest && XMLHttpRequest.prototype;
  if (XHR) {
    const realOpen = XHR.open, realSend = XHR.send;
    const xhrUrl = new WeakMap();
    XHR.open = mask(function open(method, url) {
      try { xhrUrl.set(this, String(url)); } catch (_) { /* ignore */ }
      return Reflect.apply(realOpen, this, arguments);
    }, realOpen);
    XHR.send = mask(function send() {
      const u = xhrUrl.get(this);
      if (u && on('spoofNetwork') && isAdHost(u)) {
        const x = this;
        hit('xhr', u);
        const def = (k, v) => { try { Object.defineProperty(x, k, { configurable: true, get: () => v }); } catch (_) { /* ignore */ } };
        setTimeout(() => {
          def('readyState', 4); def('status', 200); def('statusText', 'OK');
          def('responseText', ''); def('response', ''); def('responseURL', u);
          x.dispatchEvent(new Event('readystatechange'));
          x.dispatchEvent(new ProgressEvent('load'));
          x.dispatchEvent(new ProgressEvent('loadend'));
        }, 20 + Math.random() * 60);
        return;
      }
      return Reflect.apply(realSend, this, arguments);
    }, realSend);
  }

  /* ---------- 3. <script>/<img>/<iframe> load errors -> fake load ---------- */
  const handledEvents = new WeakSet();
  function swallowError(e) {
    if (!on('spoofNetwork') || handledEvents.has(e)) return;
    const t = e.target;
    if (!t || t === window || !t.tagName) return;
    const url = t.src || t.href || '';
    if (!isAdUrl(url)) return;
    handledEvents.add(e);
    e.stopImmediatePropagation();
    hit(t.tagName.toLowerCase(), url);
    setTimeout(() => { try { t.dispatchEvent(new Event('load')); } catch (_) { /* ignore */ } }, 0);
  }
  // Elements in the document: window capture runs before any page listener.
  window.addEventListener('error', swallowError, true);

  // Detached elements (e.g. new Image()) never reach window, so guard them directly.
  const guarded = new WeakSet();
  const guard = (el) => {
    if (guarded.has(el)) return;
    guarded.add(el);
    el.addEventListener('error', swallowError, true);
  };
  for (const C of [window.HTMLImageElement, window.HTMLScriptElement, window.HTMLIFrameElement]) {
    if (!C) continue;
    const d = Object.getOwnPropertyDescriptor(C.prototype, 'src');
    if (!d || !d.set) continue;
    const realSet = d.set;
    Object.defineProperty(C.prototype, 'src', Object.assign({}, d, {
      set: mask(function (v) { if (isAdUrl(v)) guard(this); return realSet.call(this, v); }, realSet)
    }));
  }
  const realSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = mask(function setAttribute(name, value) {
    if (String(name).toLowerCase() === 'src' && /^(IMG|SCRIPT|IFRAME)$/.test(this.tagName) && isAdUrl(value)) guard(this);
    return Reflect.apply(realSetAttr, this, arguments);
  }, realSetAttr);

  /* ---------- 4. fake detector libraries & flags ---------- */
  function makeDetector() {
    function Detector() { this._fns = []; this._fired = false; }
    const fire = (self) => {
      const fns = self._fns.slice();
      setTimeout(() => fns.forEach((f) => { try { f(); } catch (_) { /* ignore */ } }), 1);
    };
    Detector.prototype.setOption = function () { return this; };
    Detector.prototype.check = function () { fire(this); return true; };
    Detector.prototype.emitEvent = function () { return this; };
    Detector.prototype.clearEvent = function () { this._fns = []; };
    Detector.prototype.on = function (detected, fn) {
      if (!detected && typeof fn === 'function') {
        this._fns.push(fn);
        if (!this._fired) { this._fired = true; const s = this; setTimeout(() => fire(s), 50); }
      }
      return this;
    };
    Detector.prototype.onDetected = function () { return this; };
    Detector.prototype.onNotDetected = function (fn) { return this.on(false, fn); };
    return Detector;
  }
  function lock(name, fakeValue) {
    let stored;
    try {
      Object.defineProperty(window, name, {
        configurable: false,
        enumerable: false,
        get: () => (on('stubLibraries') ? fakeValue : stored),
        set: (v) => { stored = v; }
      });
    } catch (_) { /* already non-configurable */ }
  }
  for (const n of ['FuckAdBlock', 'BlockAdBlock', 'SniffAdBlock']) {
    const D = makeDetector();
    lock(n, D);
    lock(n.charAt(0).toLowerCase() + n.slice(1), new D());
  }
  lock('canRunAds', true);
  lock('isAdBlockActive', false);

  // adsbygoogle: keep any real value, otherwise expose a "loaded" stub.
  try {
    const stub = []; stub.loaded = true; stub.push = function () { return 0; };
    let real;
    Object.defineProperty(window, 'adsbygoogle', {
      configurable: true,
      get: () => (real !== undefined ? real : (on('stubLibraries') ? stub : undefined)),
      set: (v) => { real = v; }
    });
  } catch (_) { /* ignore */ }

  /* ---------- 5. bait elements report a real size ---------- */
  const BAIT_RE = /(?:^|[\s_-])(?:ads?|adv|adverts?|advertisement|adsbox|adsbygoogle|adbox|adsense|ad-?banner|ad-?placement|ad-?slot|ad-?unit|ad-?zone|ad-?wrapper|ad-?container|ad-?text|banner-?ads?|pub_\d+x\d+|textads?|text-?ad|sponsored-?ad|doubleclick|adblock-?(?:test|bait)|ad-?test|bait|afs_ads)(?:[\s_-]|$)/i;
  function isBait(el) {
    if (!on('spoofBait') || !el || el.nodeType !== 1) return false;
    const cls = typeof el.className === 'string' ? el.className : (el.getAttribute && el.getAttribute('class')) || '';
    if (!BAIT_RE.test(cls + ' ' + (el.id || ''))) return false;
    return el.children.length < 3 && (el.textContent || '').trim().length < 40;
  }
  function patchGetter(proto, prop, fakeFn) {
    const d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.get) return;
    const realGet = d.get;
    Object.defineProperty(proto, prop, Object.assign({}, d, {
      get: mask(function () {
        const v = realGet.call(this);
        return (v === 0 || v === null) && isBait(this) ? fakeFn(this) : v;
      }, realGet)
    }));
  }
  patchGetter(HTMLElement.prototype, 'offsetHeight', () => 10);
  patchGetter(HTMLElement.prototype, 'offsetWidth', () => 10);
  patchGetter(HTMLElement.prototype, 'offsetParent', () => document.body);
  patchGetter(Element.prototype, 'clientHeight', () => 10);
  patchGetter(Element.prototype, 'clientWidth', () => 10);

  const realRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = mask(function getBoundingClientRect() {
    const r = Reflect.apply(realRect, this, arguments);
    if (r.width === 0 && r.height === 0 && isBait(this)) return new DOMRect(r.x, r.y, 10, 10);
    return r;
  }, realRect);

  const realGCS = window.getComputedStyle;
  window.getComputedStyle = mask(function getComputedStyle(el) {
    const st = Reflect.apply(realGCS, this, arguments);
    if (!isBait(el)) return st;
    const fix = (prop, v) => {
      if (prop === 'display' && v === 'none') return 'block';
      if (prop === 'visibility' && v === 'hidden') return 'visible';
      if ((prop === 'height' || prop === 'width') && v === '0px') return '10px';
      if (prop === 'opacity' && v === '0') return '1';
      return v;
    };
    return new Proxy(st, {
      get(t, p) {
        if (p === 'getPropertyValue') return (n) => fix(String(n), t.getPropertyValue(n));
        const v = Reflect.get(t, p, t);
        if (typeof v === 'function') return v.bind(t);
        return typeof p === 'string' ? fix(p, v) : v;
      }
    });
  }, realGCS);
})();
