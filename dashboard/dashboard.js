'use strict';
const $ = (id) => document.getElementById(id);
let S = WB.mergeSettings(null);
let stats = { removed: 0, spoofed: 0, sites: {} };
let log = [];

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

function toast(text) {
  const t = $('toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 2200);
}
function showError(id, text) {
  const e = $(id);
  e.textContent = text || ''; e.hidden = !text;
}
const ago = (t) => {
  if (!t) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString();
};

async function load() {
  const r = await chrome.storage.local.get(['settings', 'stats', 'log']);
  S = WB.mergeSettings(r.settings);
  stats = r.stats || { removed: 0, spoofed: 0, sites: {} };
  log = r.log || [];
  render();
}

async function updateSettings(payload, msg) {
  const res = await chrome.runtime.sendMessage({ type: 'wb:updateSettings', ...payload });
  if (!res || !res.ok) {
    toast((res && res.error) || 'Failed to update settings');
    return false;
  }
  S = res.settings;
  render();
  if (msg) toast(msg);
  return true;
}

/* ---------- renderers ---------- */
function render() {
  renderOverview();
  renderModules();
  renderKeywords();
  renderRules();
  renderChipList('siteList', 'siteEmpty', S.disabledSites, (v) => updateSettings({ op: 'removeDisabledSite', host: v }, `Re-enabled on ${v}`));
  renderChipList('hostList', 'hostEmpty', S.extraAdHosts, (v) => updateSettings({ op: 'removeExtraHost', host: v }, 'Host removed'));
  renderLog();
}

function renderOverview() {
  $('masterToggle').checked = S.enabled;
  $('masterLabel').textContent = S.enabled ? 'On everywhere' : 'Paused';
  $('showBadge').checked = S.showBadge;
  const sites = Object.entries(WB.isPlainObject(stats.sites) ? stats.sites : {});
  $('tRemoved').textContent = (stats.removed || 0).toLocaleString();
  $('tSpoofed').textContent = (stats.spoofed || 0).toLocaleString();
  $('tSites').textContent = sites.length.toLocaleString();
  $('tRules').textContent = Object.values(S.customRules).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);

  const body = $('topSites').tBodies[0];
  body.textContent = '';
  sites.sort((a, b) => (b[1].removed + b[1].spoofed) - (a[1].removed + a[1].spoofed));
  for (const [host, v] of sites.slice(0, 12)) {
    const disabled = WB.hostMatches(host, S.disabledSites);
    body.append(el('tr', {},
      el('td', {}, host),
      el('td', { class: 'num' }, String(v.removed || 0)),
      el('td', { class: 'num' }, String(v.spoofed || 0)),
      el('td', {}, ago(v.last)),
      el('td', { class: 'num' }, el('button', {
        class: 'ghost',
        textContent: disabled ? 'Enable' : 'Disable',
        onclick: () => updateSettings({ op: 'setSiteEnabled', host, enabled: disabled }, disabled ? `Enabled on ${host}` : `Disabled on ${host}`)
      }))
    ));
  }
  $('topSites').hidden = !sites.length;
  $('topSitesEmpty').hidden = !!sites.length;
}

function renderModules() {
  const grid = $('moduleGrid');
  grid.textContent = '';
  for (const m of WB.MODULES) {
    const input = el('input', { type: 'checkbox', checked: !!S.modules[m.key] });
    input.addEventListener('change', () => updateSettings({ op: 'setModule', key: m.key, value: input.checked },
      `${m.label} ${input.checked ? 'enabled' : 'disabled'}`));
    grid.append(el('label', { class: 'module' + (S.modules[m.key] ? ' on' : '') },
      el('div', {},
        el('h4', {}, m.label, el('span', { class: 'tag ' + m.layer.toLowerCase(), textContent: m.layer })),
        el('p', {}, m.desc)),
      el('span', { class: 'switch' }, input, el('span'))
    ));
  }
}

function renderKeywords() {
  const list = $('kwList');
  list.textContent = '';
  for (const k of S.keywords) {
    list.append(el('span', { class: 'chip' }, k,
      el('button', { title: 'Remove', textContent: '×', onclick: () => updateSettings({ op: 'removeKeyword', keyword: k }) })));
  }
}

function renderRules() {
  const wrap = $('ruleList');
  wrap.textContent = '';
  const hosts = Object.keys(S.customRules)
    .filter((h) => WB.isSafeKey(h) && WB.hasOwn(S.customRules, h) && Array.isArray(S.customRules[h]) && S.customRules[h].length)
    .sort();
  for (const h of hosts) {
    const group = el('div', { class: 'rule-group' }, el('h4', {}, h === '*' ? 'All sites (*)' : h));
    for (const sel of S.customRules[h]) {
      group.append(el('div', { class: 'rule' }, el('code', {}, sel),
        el('button', {
          class: 'ghost', textContent: 'Delete',
          onclick: () => updateSettings({ op: 'removeRule', host: h, selector: sel }, 'Rule deleted')
        })));
    }
    wrap.append(group);
  }
  $('ruleEmpty').hidden = !!hosts.length;
}

function renderChipList(listId, emptyId, items, onRemove) {
  const list = $(listId);
  list.textContent = '';
  for (const v of items) {
    list.append(el('span', { class: 'chip' }, v, el('button', { title: 'Remove', textContent: '×', onclick: () => onRemove(v) })));
  }
  $(emptyId).hidden = !!items.length;
}

function renderLog() {
  const q = $('logFilter').value.trim().toLowerCase();
  const rows = (Array.isArray(log) ? log : [])
    .filter((e) => WB.isPlainObject(e) && (!q || String(e.host || '').toLowerCase().includes(q)));
  const body = $('logTable').tBodies[0];
  body.textContent = '';
  for (const e of rows.slice(0, 200)) {
    const label = e.type === 'removed' ? `Removed ${e.kind}` : `Fooled ${e.kind} check`;
    body.append(el('tr', {},
      el('td', {}, new Date(e.t).toLocaleTimeString()),
      el('td', {}, String(e.host || '')),
      el('td', {}, el('span', { class: 'badge ' + e.type, textContent: label })),
      el('td', { class: 'detail' }, String(e.detail || ''))
    ));
  }
  $('logTable').hidden = !rows.length;
  $('logEmpty').hidden = !!rows.length;
}

/* ---------- events ---------- */
$('masterToggle').addEventListener('change', (e) => updateSettings({ op: 'setEnabled', value: e.target.checked },
  e.target.checked ? 'Protection enabled' : 'Protection paused'));
$('showBadge').addEventListener('change', (e) => updateSettings({ op: 'setShowBadge', value: e.target.checked }));

$('kwForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('kwInput').value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (v.length < 4) return toast('Keyword is too short');
  $('kwInput').value = '';
  updateSettings({ op: 'addKeyword', keyword: v }, 'Keyword added');
});
$('kwReset').addEventListener('click', () => updateSettings({ op: 'resetKeywords' }, 'Default keywords restored'));

$('ruleForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const rawHost = $('ruleHost').value.trim();
  const host = rawHost === '*' ? '*' : WB.normalizeHost(rawHost);
  const sel = $('ruleSel').value.trim();
  if (!host) return showError('ruleError', 'Enter a valid site like example.com, or * for all sites.');
  try { document.createDocumentFragment().querySelector(sel); }
  catch (_) { return showError('ruleError', 'That is not a valid CSS selector.'); }
  if (!sel) return showError('ruleError', 'Enter a CSS selector.');
  showError('ruleError', '');
  $('ruleSel').value = '';
  updateSettings({ op: 'addRule', host, selector: sel }, 'Rule added');
});

$('siteForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const h = WB.normalizeHost($('siteInput').value);
  if (!h) return showError('siteError', 'Enter a valid domain, e.g. example.com');
  showError('siteError', '');
  $('siteInput').value = '';
  updateSettings({ op: 'setSiteEnabled', host: h, enabled: false }, `Disabled on ${h}`);
});

$('hostForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const h = WB.normalizeHost($('hostInput').value);
  if (!h) return showError('hostError', 'Enter a valid domain, e.g. ads.example.com');
  showError('hostError', '');
  $('hostInput').value = '';
  updateSettings({ op: 'addExtraHost', host: h }, 'Ad host added');
});

$('logFilter').addEventListener('input', renderLog);
$('btnClearLog').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'wb:clearLog' });
  if (!res || !res.ok) return toast('Failed to clear log');
  log = []; renderLog(); toast('Log cleared');
});
$('btnClearStats').addEventListener('click', async () => {
  if (!confirm('Reset all statistics?')) return;
  const res = await chrome.runtime.sendMessage({ type: 'wb:clearStats' });
  if (!res || !res.ok) return toast('Failed to reset statistics');
  stats = { removed: 0, spoofed: 0, sites: {} };
  renderOverview(); toast('Statistics reset');
});

$('btnExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ wallbreaker: 1, settings: S }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'wallbreaker-settings.json' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
const isValidSelector = (sel) => {
  try { document.createDocumentFragment().querySelector(sel); return true; }
  catch (_) { return false; }
};
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = WB.isPlainObject(data) && WB.hasOwn(data, 'settings') ? data.settings : data;
    if (!WB.isPlainObject(incoming)) throw new Error('bad file');
    const { settings: sanitized, skipped } = WB.sanitizeSettingsWithReport(incoming, { validateSelector: isValidSelector });
    const res = await chrome.runtime.sendMessage({ type: 'wb:updateSettings', op: 'replaceSettings', settings: sanitized });
    if (!res || !res.ok) throw new Error((res && res.error) || 'save failed');
    S = res.settings; render();
    $('backupMsg').textContent = skipped
      ? `Settings imported (${skipped} invalid or unsafe entry/entries skipped).`
      : 'Settings imported.';
  } catch (_) {
    $('backupMsg').textContent = 'Could not read that file. Choose a Wallbreaker settings export (.json).';
  }
});
$('btnReset').addEventListener('click', async () => {
  if (!confirm('Reset all settings, rules, statistics and the log? This cannot be undone.')) return;
  const res = await chrome.runtime.sendMessage({ type: 'wb:resetAll' });
  if (!res || !res.ok) { $('backupMsg').textContent = 'Could not reset settings.'; return; }
  await load();
  $('backupMsg').textContent = 'Everything was reset to defaults.';
});

// Live updates while the dashboard is open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) S = WB.mergeSettings(changes.settings.newValue);
  if (changes.stats) stats = changes.stats.newValue || stats;
  if (changes.log) log = changes.log.newValue || [];
  render();
});

// Highlight the nav item for the section in view.
const links = [...document.querySelectorAll('nav a')];
const io = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + en.target.id));
  }
}, { rootMargin: '-20% 0px -70% 0px' });
document.querySelectorAll('main section').forEach((s) => io.observe(s));

load();
