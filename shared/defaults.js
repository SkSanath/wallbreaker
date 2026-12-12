/* Shared settings model. Loaded as a classic script in the service worker
 * (importScripts), the isolated content script, the popup and the dashboard. */
(function (g) {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    showBadge: true,
    disabledSites: [],
    modules: {
      removeWalls: true,
      removeToasts: true,
      restoreScroll: true,
      removeBlur: true,
      stubLibraries: true,
      spoofNetwork: true,
      spoofBait: true,
      softHide: false,
      aggressive: false
    },
    keywords: [
      'adblock detected',
      'ad block detected',
      'ad-block detected',
      'ad blocker detected',
      'adblocker detected',
      'dns blocking detected',
      'dns-based ad blocker',
      'dns based ad blocker',
      'using an adblocker',
      'using an ad blocker',
      'using an ad-blocker',
      'using adblock',
      'using ad blocker',
      'disable your adblock',
      'disable your ad blocker',
      'disable your ad-blocker',
      'disable adblock',
      'disable ad blocker',
      'disable the adblock',
      'disable the ad blocker',
      'disable the ad-blocker',
      'turn off your ad blocker',
      'turn off adblock',
      'please disable it and refresh',
      'we detected an ad blocker',
      "we've detected an ad blocker",
      'whitelist our website',
      'whitelist this site',
      'please allow ads',
      'allow ads on',
      'ad blocker in your browser'
    ],
    // host -> [css selectors] ; "*" applies everywhere
    customRules: {},
    extraAdHosts: []
  };

  const MODULES = [
    { key: 'removeWalls', label: 'Remove adblock walls', layer: 'DOM',
      desc: 'Finds pop-ups whose text matches a detection keyword and removes the whole overlay (box + dark backdrop).' },
    { key: 'removeToasts', label: 'Remove warning banners', layer: 'DOM',
      desc: 'Also removes the small fixed bars / toasts such as "AdBlock / DNS Blocking detected".' },
    { key: 'restoreScroll', label: 'Restore scrolling & clicks', layer: 'DOM',
      desc: 'Undoes overflow:hidden and pointer-events:none that walls put on the page.' },
    { key: 'removeBlur', label: 'Un-blur content', layer: 'DOM',
      desc: 'Removes blur filters applied to the page behind the wall.' },
    { key: 'stubLibraries', label: 'Neutralize detector scripts', layer: 'Page',
      desc: 'Pre-defines fake FuckAdBlock / BlockAdBlock / SniffAdBlock / adsbygoogle objects that always report "no adblock".' },
    { key: 'spoofNetwork', label: 'Fake blocked ad requests', layer: 'Page',
      desc: 'When an ad script, image or fetch is blocked (extension or DNS level), the page receives a "success" instead of an error.' },
    { key: 'spoofBait', label: 'Spoof bait elements', layer: 'Page',
      desc: 'Bait <div class="adsbox"> elements report a normal size and visibility even when your blocker hides them.' },
    { key: 'softHide', label: 'Hide instead of delete', layer: 'DOM',
      desc: 'Hides walls with display:none instead of deleting them. Use on sites that notice the element is gone.' },
    { key: 'aggressive', label: 'Aggressive mode', layer: 'DOM',
      desc: 'Removes any large full-screen overlay even without a keyword match. May remove legitimate pop-ups.' }
  ];

  const SPOOF_KINDS = ['fetch', 'xhr', 'script', 'img', 'iframe'];
  const REMOVED_KINDS = ['wall', 'toast', 'rule', 'backdrop', 'aggressive', 'picked'];
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const MAX_KEYWORDS = 500;
  const MAX_KEYWORD_LEN = 200;
  const MAX_SELECTOR_LEN = 500;

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const isSafeKey = (k) => typeof k === 'string' && k.length > 0 && !FORBIDDEN_KEYS.has(k);

  function normalizeHost(input) {
    let h = String(input || '').trim().toLowerCase();
    h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#:]/)[0];
    h = h.replace(/^\*\./, '').replace(/^www\./, '');
    return /^([a-z0-9-]+\.)+[a-z0-9-]+$|^localhost$/.test(h) ? h : '';
  }

  function hostMatches(host, list) {
    host = String(host || '').toLowerCase().replace(/^www\./, '');
    if (!host || !Array.isArray(list)) return false;
    return list.some((s) => typeof s === 'string' && s && (host === s || host.endsWith('.' + s)));
  }

  function sanitizeHostList(list, reportSkip) {
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const h = typeof item === 'string' ? normalizeHost(item) : '';
      if (!h) { if (reportSkip) reportSkip(); continue; }
      if (!seen.has(h)) { seen.add(h); out.push(h); }
    }
    return out;
  }

  function sanitizeSettingsWithReport(stored, opts) {
    let skipped = 0;
    const skip = () => { skipped++; };
    const src = isPlainObject(stored) ? stored : {};
    const s = clone(DEFAULTS);

    if (hasOwn(src, 'enabled')) {
      if (typeof src.enabled === 'boolean') s.enabled = src.enabled;
      else skip();
    }
    if (hasOwn(src, 'showBadge')) {
      if (typeof src.showBadge === 'boolean') s.showBadge = src.showBadge;
      else skip();
    }

    if (hasOwn(src, 'modules')) {
      if (isPlainObject(src.modules)) {
        for (const k of Object.keys(src.modules)) {
          if (hasOwn(DEFAULTS.modules, k) && typeof src.modules[k] === 'boolean') {
            s.modules[k] = src.modules[k];
          } else {
            skip();
          }
        }
      } else {
        skip();
      }
    }

    if (hasOwn(src, 'disabledSites')) {
      s.disabledSites = Array.isArray(src.disabledSites)
        ? sanitizeHostList(src.disabledSites, skip)
        : (skip(), []);
    }

    if (hasOwn(src, 'extraAdHosts')) {
      s.extraAdHosts = Array.isArray(src.extraAdHosts)
        ? sanitizeHostList(src.extraAdHosts, skip)
        : (skip(), []);
    }

    if (hasOwn(src, 'keywords')) {
      if (Array.isArray(src.keywords)) {
        const out = [];
        const seen = new Set();
        for (const raw of src.keywords) {
          if (typeof raw !== 'string') { skip(); continue; }
          const kw = raw.trim().toLowerCase().replace(/\s+/g, ' ');
          if (kw.length < 4 || kw.length > MAX_KEYWORD_LEN || out.length >= MAX_KEYWORDS) { skip(); continue; }
          if (!seen.has(kw)) { seen.add(kw); out.push(kw); }
        }
        s.keywords = out;
      } else {
        skip();
      }
    }

    if (hasOwn(src, 'customRules')) {
      if (isPlainObject(src.customRules)) {
        const validateSel = opts && typeof opts.validateSelector === 'function' ? opts.validateSelector : null;
        const rules = {};
        for (const rawKey of Object.keys(src.customRules)) {
          if (!isSafeKey(rawKey)) { skip(); continue; }
          const key = rawKey === '*' ? '*' : normalizeHost(rawKey);
          const list = src.customRules[rawKey];
          if (!key || !Array.isArray(list)) { skip(); continue; }
          const out = rules[key] || [];
          for (const rawSel of list) {
            if (typeof rawSel !== 'string') { skip(); continue; }
            const sel = rawSel.trim();
            if (!sel || sel.length > MAX_SELECTOR_LEN) { skip(); continue; }
            if (validateSel && !validateSel(sel)) { skip(); continue; }
            if (!out.includes(sel)) out.push(sel);
          }
          if (out.length) rules[key] = out;
        }
        s.customRules = rules;
      } else {
        skip();
      }
    }

    return { settings: s, skipped };
  }

  function sanitizeSettings(stored, opts) {
    return sanitizeSettingsWithReport(stored, opts).settings;
  }

  function mergeSettings(stored) {
    return sanitizeSettings(stored);
  }

  function rulesFor(host, rules) {
    if (!isPlainObject(rules)) return [];
    const out = [];
    for (const key of Object.keys(rules)) {
      if (!isSafeKey(key) || !hasOwn(rules, key) || !Array.isArray(rules[key])) continue;
      if (key === '*' || hostMatches(host, [key])) {
        for (const sel of rules[key]) {
          if (typeof sel === 'string' && sel) out.push(sel);
        }
      }
    }
    return out;
  }

  g.WB = {
    DEFAULTS,
    MODULES,
    SPOOF_KINDS,
    REMOVED_KINDS,
    clone,
    hasOwn,
    isPlainObject,
    isSafeKey,
    normalizeHost,
    hostMatches,
    sanitizeSettingsWithReport,
    sanitizeSettings,
    mergeSettings,
    rulesFor
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
