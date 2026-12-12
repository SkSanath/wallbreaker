/* Wallbreaker DOM cleaner (isolated content script).
 * Removes adblock walls / toasts, restores scrolling, applies custom rules,
 * runs the element picker and forwards settings to the page-world script. */
(() => {
  'use strict';
  if (globalThis.__wbCleanerLoaded) return;
  globalThis.__wbCleanerLoaded = true;

  const WB = globalThis.WB;
  const EVT_CFG = 'wb:cfg:7f3a';
  const EVT_HIT = 'wb:hit:7f3a';
  const SPOOF_KINDS = new Set(WB.SPOOF_KINDS);
  const MAX_SPOOF_BATCH = 50;
  const MAX_SPOOF_TOTAL = 300;
  const MAX_REMOVED_BATCH = 50;
  const rawHost = location.hostname.toLowerCase().replace(/^www\./, '');
  const HOST = WB.isSafeKey(rawHost) ? rawHost : '';
  const IS_TOP = window === window.top;

  let S = WB.mergeSettings(null);
  let active = false;
  let keywords = [];
  let wallFound = false;
  let pageRemoved = 0;
  let observer = null;
  const handled = new WeakSet();
  const killCounts = new WeakMap();
  const MAX_KILL_RETRIES = 20;

  const stripInvisible = (t) => String(t).replace(/[\u200b-\u200f\u00ad\ufeff]/g, '');
  const norm = (t) => stripInvisible(t).toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ');

  /* ---------- messaging ---------- */
  function send(msg) {
    try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch (_) { /* extension reloaded */ }
  }
  let removedQ = [], removedT = null;
  function reportRemoved(kind, label) {
    if (removedQ.length >= MAX_REMOVED_BATCH) return;
    removedQ.push({ kind, label: String(label || '').slice(0, 160) });
    if (!removedT) removedT = setTimeout(() => {
      removedT = null;
      const items = removedQ; removedQ = [];
      send({ type: 'wb:removed', host: HOST, items });
    }, 400);
  }
  let spoofQ = [], spoofT = null, spoofTotal = 0;
  document.addEventListener(EVT_HIT, (e) => {
    if (!active || spoofTotal >= MAX_SPOOF_TOTAL || spoofQ.length >= MAX_SPOOF_BATCH) return;
    if (typeof e.detail !== 'string' || e.detail.length > 2048) return;
    let raw;
    try { raw = JSON.parse(e.detail); } catch (_) { return; }
    if (!WB.isPlainObject(raw) || !SPOOF_KINDS.has(raw.kind)) return;
    spoofTotal++;
    spoofQ.push({
      kind: raw.kind,
      url: typeof raw.url === 'string' ? raw.url.slice(0, 160) : ''
    });
    if (!spoofT) spoofT = setTimeout(() => {
      spoofT = null;
      const items = spoofQ; spoofQ = [];
      send({ type: 'wb:spoofed', host: HOST, items });
    }, 800);
  });

  /* ---------- settings ---------- */
  function pushConfig() {
    const m = S.modules;
    document.dispatchEvent(new CustomEvent(EVT_CFG, {
      detail: JSON.stringify({
        active,
        stubLibraries: m.stubLibraries,
        spoofNetwork: m.spoofNetwork,
        spoofBait: m.spoofBait,
        extraAdHosts: active && m.spoofNetwork ? S.extraAdHosts : []
      })
    }));
  }
  function applySettings(raw) {
    S = WB.mergeSettings(raw);
    active = S.enabled && !WB.hostMatches(HOST, S.disabledSites);
    keywords = S.keywords.map(norm).map((k) => k.trim()).filter(Boolean);
    pushConfig();
    if (active) start(); else stop();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) applySettings(changes.settings.newValue);
  });

  /* ---------- detection helpers ---------- */
  function matchKeyword(text) {
    const n = norm(text);
    for (const k of keywords) if (n.includes(k)) return k;
    return null;
  }
  const OVERLAY_NAME_RE = /(modal|popup|pop-up|overlay|dialog|lightbox|toast|notice|snackbar|swal|adblock|adb-|anti-?ad|blocker)/i;
  function isOverlayLike(el) {
    if (el.tagName === 'DIALOG') return true;
    const role = el.getAttribute('role');
    if (role === 'dialog' || role === 'alertdialog' || el.getAttribute('aria-modal') === 'true') return true;
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' || cs.position === 'sticky') return true;
    const z = parseInt(cs.zIndex, 10);
    if (cs.position === 'absolute' && z >= 100) return true;
    const name = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
    return OVERLAY_NAME_RE.test(name);
  }
  const parentOf = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
  function getShadowRoot(el) {
    if (!el || el.nodeType !== 1) return null;
    try {
      if (typeof chrome !== 'undefined' && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function') {
        return chrome.dom.openOrClosedShadowRoot(el);
      }
    } catch (_) { /* ignore */ }
    return el.shadowRoot || null;
  }
  let observedShadows = new WeakSet();
  const shadowRoots = new Set();
  function activeShadowRoots() {
    for (const sr of shadowRoots) {
      if (!sr.host || !sr.host.isConnected) shadowRoots.delete(sr);
    }
    return shadowRoots;
  }
  function observeShadow(sr) {
    if (!sr || !observer || observedShadows.has(sr)) return;
    observedShadows.add(sr);
    shadowRoots.add(sr);
    observer.observe(sr, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['style', 'class']
    });
  }
  function queryShallow(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    try { return [...root.querySelectorAll(':scope > *, :scope > * > *')]; }
    catch (_) { return []; }
  }
  // Climb from the matching text to the outermost overlay-like wrapper (across shadow boundaries).
  function findContainer(el) {
    let best = null;
    for (let cur = el, depth = 0; cur && depth < 30; cur = parentOf(cur), depth++) {
      if (cur.nodeType !== 1 || cur === document.body || cur === document.documentElement) break;
      if ((cur.textContent || '').length > 4000) break;
      if (isOverlayLike(cur)) best = cur;
    }
    return best;
  }
  function isSmall(el) {
    const r = el.getBoundingClientRect();
    const area = Math.max(1, innerWidth * innerHeight);
    return r.width * r.height < area * 0.2;
  }
  const hasMedia = (el) => !!el.querySelector('video, canvas, iframe[src*="player"], iframe[allowfullscreen]');
  const isOurs = (el) => el.closest && el.closest('[data-wb-ui]');

  function isSuppressed(el) {
    if (!el) return true;
    if (S.modules.softHide) {
      return handled.has(el) && !!el.style && el.style.display === 'none' && el.style.visibility === 'hidden';
    }
    return (killCounts.get(el) || 0) >= MAX_KILL_RETRIES;
  }

  function kill(el, kind, label) {
    if (!el || isSuppressed(el) || isOurs(el) || el === document.body || el === document.documentElement) return false;
    const isSoft = S.modules.softHide;
    const n = killCounts.get(el) || 0;
    killCounts.set(el, n + 1);
    const first = !handled.has(el);
    handled.add(el);
    if (isSoft) {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
    } else {
      try { el.remove(); } catch (_) { el.style.setProperty('display', 'none', 'important'); }
    }
    if (first) {
      pageRemoved++;
      reportRemoved(kind, label);
    }
    return true;
  }

  /* ---------- scanning ---------- */
  const TRIGGER_RE = /ad.?block|blocker|dns/i;
  function candidatesIn(root, depth = 0, seen = new Set()) {
    const out = [];
    if (!root || depth > 10) return out;
    const check = (textNode) => {
      const p = textNode.parentElement;
      if (!p || isSuppressed(p) || p.closest('script,style,noscript,template,textarea,[contenteditable],[data-wb-ui]')) return;
      let k = matchKeyword(textNode.data);
      let el = p;
      // Phrase split across tags, e.g. "AdBlock <b>Detected</b>" or hidden decoy spans: test visible text on small ancestors.
      if (!k && TRIGGER_RE.test(stripInvisible(textNode.data))) {
        for (let a = p, i = 0; a && i < 4 && !k; a = a.parentElement, i++) {
          if (a === document.body || a === document.documentElement) break;
          if ((a.textContent || '').length > 800) break;
          k = (a.innerText ? matchKeyword(a.innerText) : null) || matchKeyword(a.textContent || '');
          el = a;
        }
      }
      if (k) out.push([el, k]);
    };
    if (root.nodeType === 3) { if (root.data.length > 5) check(root); return out; }
    if (root.nodeType !== 1 && root.nodeType !== 11) return out;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.data.length > 5 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
    });
    for (let n; (n = walker.nextNode());) check(n);
    if (typeof root.querySelectorAll === 'function') {
      const hosts = root.nodeType === 1 ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')];
      for (const host of hosts) {
        if (isSuppressed(host) || isOurs(host)) continue;
        const sr = getShadowRoot(host);
        if (!sr || seen.has(sr)) continue;
        seen.add(sr);
        observeShadow(sr);
        out.push(...candidatesIn(sr, depth + 1, seen));
      }
    }
    return out;
  }

  function scanRoot(root, force) {
    if (!root || !(force || active)) return;
    const m = S.modules;
    if (!force && !m.removeWalls && !m.removeToasts) return;
    for (const [el, kw] of candidatesIn(root)) {
      const box = findContainer(el);
      if (!box) continue;
      const small = isSmall(box);
      if (!force && small && !m.removeToasts) continue;
      if (!force && !small && !m.removeWalls) continue;
      if (kill(box, small ? 'toast' : 'wall', '"' + kw + '"')) wallFound = true;
    }
  }

  function applyCustomRules() {
    const roots = [document, ...activeShadowRoots()];
    for (const sel of WB.rulesFor(HOST, S.customRules)) {
      for (const r of roots) {
        let list;
        try { list = r.querySelectorAll(sel); } catch (_) { continue; }
        list.forEach((el) => { if (kill(el, 'rule', sel)) wallFound = true; });
      }
    }
  }

  // Full-viewport, (nearly) empty layers left behind by a wall.
  function sweepBackdrops(aggressive) {
    if (!document.body) return;
    const vw = innerWidth, vh = innerHeight;
    const els = [document.body, ...activeShadowRoots()].flatMap(queryShallow);
    for (const el of els) {
      if (isSuppressed(el) || isOurs(el) || /^(SCRIPT|STYLE|LINK|META|NOSCRIPT)$/.test(el.tagName)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
      if (cs.display === 'none') continue;
      const z = parseInt(cs.zIndex, 10) || 0;
      const r = el.getBoundingClientRect();
      if (r.width < vw * 0.85 || r.height < vh * 0.85) continue;
      if (hasMedia(el)) continue;
      const textLen = (el.innerText || '').trim().length;
      if (textLen < 3 && z >= 10) kill(el, 'backdrop', 'empty overlay');
      else if (aggressive && z >= 1000 && textLen < 600) kill(el, 'aggressive', 'full-screen overlay');
    }
  }

  let styleEl = null;
  function fixPage() {
    if (!wallFound || !document.body) return;
    const m = S.modules;
    if (m.restoreScroll) {
      if (!styleEl || !styleEl.isConnected) {
        styleEl = document.createElement('style');
        styleEl.setAttribute('data-wb-ui', '');
        styleEl.textContent = 'html,body{overflow:auto!important;overflow-y:auto!important}';
        (document.head || document.documentElement).appendChild(styleEl);
      }
      for (const el of [document.documentElement, document.body]) {
        const cs = getComputedStyle(el);
        if (cs.overflowY === 'hidden' || cs.overflow === 'hidden') {
          el.style.setProperty('overflow', 'auto', 'important');
          el.style.setProperty('overflow-y', 'auto', 'important');
        }
        if (cs.pointerEvents === 'none') el.style.setProperty('pointer-events', 'auto', 'important');
        if (cs.userSelect === 'none') el.style.setProperty('user-select', 'auto', 'important');
      }
      if (getComputedStyle(document.body).position === 'fixed') document.body.style.setProperty('position', 'static', 'important');
    }
    if (m.removeBlur) {
      const els = [document.documentElement, document.body,
        ...queryShallow(document.body),
        ...[...activeShadowRoots()].flatMap(queryShallow)];
      for (const el of els) {
        if (isOurs(el)) continue;
        const cs = getComputedStyle(el);
        if (cs.filter && cs.filter.includes('blur')) el.style.setProperty('filter', 'none', 'important');
        if (cs.pointerEvents === 'none' && el.parentElement === document.body) el.style.setProperty('pointer-events', 'auto', 'important');
      }
    }
  }

  function fullPass(force) {
    if (!document.body) return;
    const before = pageRemoved;
    scanRoot(document.body, force);
    applyCustomRules();
    if (wallFound || force) sweepBackdrops(force || S.modules.aggressive);
    else if (S.modules.aggressive) sweepBackdrops(true);
    if (force) wallFound = true;
    fixPage();
    return pageRemoved - before;
  }

  /* ---------- observation ---------- */
  const pending = new Set();
  let flushT = null, needFix = false;
  function schedule(node) {
    if (node) pending.add(node); else needFix = true;
    if (!flushT) flushT = setTimeout(flush, 60);
  }
  function flush() {
    flushT = null;
    if (!active) { pending.clear(); return; }
    const nodes = [...pending]; pending.clear();
    if (nodes.length > 150) fullPass(false);
    else {
      const before = pageRemoved;
      for (const n of nodes) if (n.isConnected) scanRoot(n, false);
      applyCustomRules();
      if (pageRemoved > before) sweepBackdrops(S.modules.aggressive);
      else if (S.modules.aggressive) sweepBackdrops(true);
    }
    if (needFix || wallFound) { needFix = false; fixPage(); }
  }

  let timers = [];
  function start() {
    if (observer) { schedule(document.body || document.documentElement); return; }
    observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'childList') {
          m.addedNodes.forEach((n) => {
            if (n.nodeType === 1) schedule(n);
            else if (n.nodeType === 3 && n.parentNode) schedule(n.parentNode);
          });
        } else if (m.type === 'characterData') {
          if (m.target.parentNode) schedule(m.target.parentNode);
        } else if (m.type === 'attributes' && wallFound) {
          if (m.target === document.body || m.target === document.documentElement) schedule(null);
          else if (handled.has(m.target)) schedule(m.target);
        }
      }
    });
    observer.observe(document.documentElement || document, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['style', 'class']
    });
    const kick = () => active && fullPass(false);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', kick, { once: true });
    else kick();
    window.addEventListener('load', kick, { once: true });
    timers = [1000, 2500, 5000, 9000, 15000, 30000].map((ms) => setTimeout(kick, ms));
  }
  function stop() {
    if (observer) { observer.disconnect(); observer = null; }
    observedShadows = new WeakSet();
    shadowRoots.clear();
    timers.forEach(clearTimeout); timers = [];
  }

  /* ---------- element picker ---------- */
  let picker = null;
  function selectorFor(el) {
    const okId = (id) => id && /^[A-Za-z][\w-]*$/.test(id);
    if (okId(el.id) && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
    const parts = [];
    for (let cur = el; cur && cur.nodeType === 1 && cur !== document.body && parts.length < 6; cur = cur.parentElement) {
      if (okId(cur.id)) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      let part = cur.tagName.toLowerCase();
      const cls = [...cur.classList].filter((c) => /^[A-Za-z_-][\w-]*$/.test(c) && !/\d{4,}/.test(c)).slice(0, 3);
      if (cls.length) part += '.' + cls.map((c) => CSS.escape(c)).join('.');
      const parent = cur.parentElement;
      if (parent && !cls.length) {
        const sibs = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      const sel = parts.join(' > ');
      try { if (document.querySelectorAll(sel).length === 1) return sel; } catch (_) { /* keep climbing */ }
    }
    return parts.join(' > ');
  }
  async function saveRule(sel) {
    const res = await chrome.runtime.sendMessage({ type: 'wb:addRule', selector: sel });
    if (!res || res.ok !== true) throw new Error((res && res.error) || 'Failed to save rule');
    return res;
  }
  function toast(text) {
    const t = document.createElement('div');
    t.setAttribute('data-wb-ui', '');
    t.textContent = text;
    t.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);' +
      'background:#111827;color:#f9fafb;font:13px/1.4 system-ui,sans-serif;padding:10px 16px;border-radius:10px;' +
      'box-shadow:0 8px 30px rgba(0,0,0,.35);max-width:80vw;word-break:break-all';
    document.documentElement.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }
  function startPicker() {
    if (picker) return;
    const box = document.createElement('div');
    box.setAttribute('data-wb-ui', '');
    box.style.cssText = 'all:initial;position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #e5484d;' +
      'background:rgba(229,72,77,.15);border-radius:3px;transition:all .06s';
    const tip = document.createElement('div');
    tip.setAttribute('data-wb-ui', '');
    tip.textContent = 'Wallbreaker: click an element to remove it · Up/Down arrow = parent/child · Esc = cancel';
    tip.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:12px;left:50%;transform:translateX(-50%);' +
      'background:#e5484d;color:#fff;font:600 13px/1.4 system-ui,sans-serif;padding:8px 14px;border-radius:999px;pointer-events:none';
    document.documentElement.append(box, tip);
    let target = null; const trail = [];
    const draw = () => {
      if (!target) return;
      const r = target.getBoundingClientRect();
      Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    };
    const onMove = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || isOurs(el) || el === target) return;
      target = el; trail.length = 0; draw();
    };
    const block = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const onClick = (e) => {
      block(e);
      if (!target) return;
      const sel = selectorFor(target);
      const el = target;
      end();
      handled.delete(el);
      killCounts.delete(el);
      kill(el, 'picked', sel);
      saveRule(sel).then(() => toast('Removed. Rule saved for ' + HOST + ': ' + sel), () => toast('Removed: ' + sel));
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { block(e); end(); }
      else if (e.key === 'ArrowUp' && target && target.parentElement && target.parentElement !== document.documentElement) {
        block(e); trail.push(target); target = target.parentElement; draw();
      } else if (e.key === 'ArrowDown' && trail.length) { block(e); target = trail.pop(); draw(); }
    };
    const opts = { capture: true };
    window.addEventListener('mousemove', onMove, opts);
    window.addEventListener('click', onClick, opts);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup']) window.addEventListener(t, block, opts);
    window.addEventListener('keydown', onKey, opts);
    function end() {
      window.removeEventListener('mousemove', onMove, opts);
      window.removeEventListener('click', onClick, opts);
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup']) window.removeEventListener(t, block, opts);
      window.removeEventListener('keydown', onKey, opts);
      box.remove(); tip.remove(); picker = null;
    }
    picker = { end };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg) return false;
    if (msg.type === 'wb:clean') {
      const n = fullPass(true) || 0;
      if (IS_TOP) reply({ removed: n, host: HOST });
      return false;
    }
    if (msg.type === 'wb:pick' && IS_TOP) { startPicker(); reply({ ok: true }); return false; }
    if (msg.type === 'wb:status' && IS_TOP) { reply({ host: HOST, active, removed: pageRemoved, wallFound }); return false; }
    return false;
  });

  /* ---------- boot ---------- */
  chrome.storage.local.get('settings').then((r) => applySettings(r.settings), () => applySettings(null));
})();
