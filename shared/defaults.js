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
      'turn off your ad blocker',
      'turn off adblock',
      'please disable it and refresh',
      'we detected an ad blocker',
      "we've detected an ad blocker",
      'whitelist our website',
      'whitelist this site',
      'please allow ads'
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

  const clone = (o) => JSON.parse(JSON.stringify(o));

  function normalizeHost(input) {
    let h = String(input || '').trim().toLowerCase();
    h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#:]/)[0];
    h = h.replace(/^\*\./, '').replace(/^www\./, '');
    return /^([a-z0-9-]+\.)+[a-z0-9-]+$|^localhost$/.test(h) ? h : '';
  }

  function hostMatches(host, list) {
    host = String(host || '').toLowerCase().replace(/^www\./, '');
    return (list || []).some((s) => s && (host === s || host.endsWith('.' + s)));
  }

  function mergeSettings(stored) {
    const s = Object.assign(clone(DEFAULTS), stored || {});
    s.modules = Object.assign(clone(DEFAULTS.modules), (stored && stored.modules) || {});
    if (!Array.isArray(s.disabledSites)) s.disabledSites = [];
    if (!Array.isArray(s.keywords)) s.keywords = clone(DEFAULTS.keywords);
    if (!Array.isArray(s.extraAdHosts)) s.extraAdHosts = [];
    if (!s.customRules || typeof s.customRules !== 'object') s.customRules = {};
    return s;
  }

  function rulesFor(host, rules) {
    const out = [];
    for (const key of Object.keys(rules || {})) {
      if (key === '*' || hostMatches(host, [key])) out.push(...(rules[key] || []));
    }
    return out;
  }

  g.WB = { DEFAULTS, MODULES, clone, normalizeHost, hostMatches, mergeSettings, rulesFor };
})(typeof globalThis !== 'undefined' ? globalThis : self);
