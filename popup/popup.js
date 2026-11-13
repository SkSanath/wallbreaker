'use strict';
const $ = (id) => document.getElementById(id);
let settings, tab, host = '';

async function load() {
  const { settings: raw, stats } = await chrome.storage.local.get(['settings', 'stats']);
  settings = WB.mergeSettings(raw);
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const u = new URL(tab.url);
    if (/^https?:$/.test(u.protocol)) host = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch (_) { host = ''; }

  const counts = tab ? await chrome.runtime.sendMessage({ type: 'wb:getTabCount', tabId: tab.id }) : null;
  $('statRemoved').textContent = counts ? counts.removed : 0;
  $('statSpoofed').textContent = counts ? counts.spoofed : 0;
  $('statTotal').textContent = stats ? (stats.removed || 0) + (stats.spoofed || 0) : 0;
  render();
}

function render() {
  const siteOn = host && !WB.hostMatches(host, settings.disabledSites);
  $('masterToggle').checked = settings.enabled;
  $('globalState').textContent = settings.enabled ? 'Protection on' : 'Protection paused';
  $('siteHost').textContent = host || 'Not a web page';
  $('siteToggle').checked = !!siteOn;
  $('siteToggle').disabled = !host || !settings.enabled;
  const live = settings.enabled && siteOn;
  $('sitePill').textContent = !host ? 'N/A' : live ? 'Active' : 'Off';
  $('sitePill').classList.toggle('off', !live);
  for (const id of ['btnClean', 'btnPick']) $(id).disabled = !host;

  const list = $('moduleList');
  list.textContent = '';
  for (const m of WB.MODULES) {
    const row = document.createElement('label');
    row.className = 'mod';
    row.title = m.desc;
    const name = document.createElement('span');
    name.textContent = m.label;
    const tag = document.createElement('small');
    tag.textContent = m.layer;
    name.appendChild(tag);
    const sw = document.createElement('span');
    sw.className = 'switch small';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!settings.modules[m.key];
    input.addEventListener('change', () => save((s) => { s.modules[m.key] = input.checked; }, m.layer === 'Page'));
    sw.append(input, document.createElement('span'));
    row.append(name, sw);
    list.appendChild(row);
  }
}

async function save(mutate, needsReload = true) {
  const { settings: raw } = await chrome.storage.local.get('settings');
  const s = WB.mergeSettings(raw);
  mutate(s);
  await chrome.storage.local.set({ settings: s });
  settings = s;
  render();
  if (needsReload && host) $('reloadHint').hidden = false;
}

function flash(text) {
  $('msg').textContent = text;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { $('msg').textContent = ''; }, 4000);
}

async function sendToTab(msg) {
  try { return await chrome.tabs.sendMessage(tab.id, msg); }
  catch (_) {
    // Content script not present yet (page opened before install, or disabled) -> inject once.
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['shared/defaults.js', 'content/cleaner.js'] });
    await new Promise((r) => setTimeout(r, 150));
    return chrome.tabs.sendMessage(tab.id, msg);
  }
}

$('masterToggle').addEventListener('change', (e) => save((s) => { s.enabled = e.target.checked; }));
$('siteToggle').addEventListener('change', (e) => save((s) => {
  const h = WB.normalizeHost(host);
  s.disabledSites = s.disabledSites.filter((x) => !WB.hostMatches(h, [x]));
  if (!e.target.checked) s.disabledSites.push(h);
}));

$('btnClean').addEventListener('click', async () => {
  try {
    const r = await sendToTab({ type: 'wb:clean' });
    flash(r && r.removed ? `Removed ${r.removed} element(s).` : 'Nothing matched. Try "Pick element to remove".');
  } catch (err) { flash('Cannot run on this page.'); }
});
$('btnPick').addEventListener('click', async () => {
  try { await sendToTab({ type: 'wb:pick' }); window.close(); }
  catch (err) { flash('Cannot run on this page.'); }
});
const reload = () => { chrome.tabs.reload(tab.id); window.close(); };
$('btnReload').addEventListener('click', reload);
$('hintReload').addEventListener('click', reload);
$('btnDashboard').addEventListener('click', () => chrome.runtime.openOptionsPage());

load();
