<p align="center">
  <img src="assets/banner.svg" alt="Wallbreaker – Chrome extension that removes AdBlock Detected walls" width="100%">
</p>

<h1 align="center">Wallbreaker – Anti-Adblock Wall Remover for Chrome</h1>

<p align="center">
  <b>Remove "AdBlock Detected" pop-ups, "Please disable your ad blocker" messages and DNS-blocking warnings, without turning off your ad blocker.</b>
</p>

<p align="center">
  <a href="https://github.com/SkSanath/wallbreaker/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/SkSanath/wallbreaker?style=for-the-badge&color=e5484d"></a>
  <a href="https://github.com/SkSanath/wallbreaker/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/SkSanath/wallbreaker/total?style=for-the-badge&color=30a46c"></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-3e8ef7?style=for-the-badge">
  <a href="https://github.com/SkSanath/wallbreaker/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/SkSanath/wallbreaker?style=for-the-badge&color=f5a524"></a>
</p>

<p align="center">
  <a href="https://github.com/SkSanath/wallbreaker/releases/latest"><b>⬇️ Download</b></a> ·
  <a href="#-install-in-1-minute"><b>Install guide</b></a> ·
  <a href="#-features"><b>Features</b></a> ·
  <a href="#-faq"><b>FAQ</b></a>
</p>

---

## 🤔 What is Wallbreaker?

Many websites detect ad blockers and lock the page with a message like:

> ⚠️ **AdBlock Detected** – It looks like you're using an AdBlocker or DNS-based ad blocker. Please disable it and refresh the page to continue.

**Wallbreaker** is a free, open-source **Chrome extension** that gets you past these **anti-adblock walls**. It works alongside **uBlock Origin, AdBlock, AdBlock Plus, AdGuard, Brave Shields** and **DNS ad blockers** like **Pi-hole, NextDNS, AdGuard DNS and Mullvad DNS**. You keep blocking ads, and the site stops complaining.

It works in **two layers**:

1. **Prevent:** it fools the site's adblock-detection script, so the warning usually never appears.
2. **Clean up:** if a wall still appears, it removes the pop-up and dark overlay, then restores scrolling and un-blurs the page.

## ✨ Features

| | Feature | What it does |
|---|---|---|
| 🛡️ | **DNS-block bypass** | When an ad script, image or request is blocked by your ad blocker *or your DNS*, the website is told it loaded successfully. |
| 🧩 | **Detector neutralizer** | Disables popular detection scripts (FuckAdBlock, BlockAdBlock, SniffAdBlock, `adsbygoogle` and `canRunAds` checks). |
| 🎯 | **Bait-element spoofing** | Hidden "bait" ad elements report a normal size, so cosmetic filtering isn't detected. |
| 🧱 | **Wall & pop-up remover** | Finds "AdBlock detected" / "disable your ad blocker" modals by their text and removes them with their backdrop. |
| 🔔 | **Banner & toast remover** | Removes small sticky warnings like *"AdBlock / DNS Blocking detected"*. |
| 📜 | **Scroll & blur restore** | Re-enables scrolling and clicking, and removes blur filters added behind the wall. |
| 🖱️ | **Element picker** | Click anything on a page to remove it. Wallbreaker remembers it for that site. |
| 🎛️ | **Full dashboard** | Per-site on/off, editable detection keywords, custom CSS rules, extra ad hosts, stats, activity log, import/export. |
| 🔒 | **Private by design** | No tracking, no analytics, no remote servers. Everything stays in your browser. |
| 🌍 | **Works everywhere** | Chrome, Microsoft Edge, Brave, Opera, Vivaldi and any Chromium browser. |

## 🚀 Install in 1 minute

> Wallbreaker isn't on the Chrome Web Store yet, so you install it in Developer mode. It's safe and takes about a minute.

1. **Download** `wallbreaker.zip` from the [latest release](https://github.com/SkSanath/wallbreaker/releases/latest).
2. **Extract** the ZIP to a folder you'll keep. Don't delete it later, because Chrome loads the extension from there.
3. Open **`chrome://extensions`**. On Edge use `edge://extensions`, on Brave `brave://extensions`.
4. Turn on **Developer mode** (top-right switch).
5. Click **Load unpacked** and select the extracted **`wallbreaker`** folder (the one containing `manifest.json`).
6. Pin it from the 🧩 puzzle icon in the toolbar, then **reload** the website that showed the wall.

### 🔄 Updating
Download the new ZIP from [Releases](https://github.com/SkSanath/wallbreaker/releases), replace the files in the same folder, then click **↻ Reload** on the Wallbreaker card in `chrome://extensions`. Your settings are kept.

## 🕹️ How to use

**Most of the time you don't have to do anything.** Open a site and the wall is gone.

From the toolbar **popup** you can:
- Switch Wallbreaker **on/off everywhere** or **just for this site**
- See how many walls were removed and detections fooled on this tab
- **Clean page now:** force a cleanup on the current page
- **Pick element to remove:** click any annoying overlay to delete it (saved for next time)
- Toggle protection modules quickly

Open the **Dashboard** (popup → *Open dashboard*, or right-click the icon → *Options*) for every setting, the per-site stats and the activity log.

## 🛠️ Still seeing a wall? Troubleshooting

1. Click **Clean page now** in the popup.
2. Still there? Use **Pick element to remove** and click the wall. It's remembered for that site.
3. Page reloads or redirects after the wall is removed? Turn on **Hide instead of delete** in the dashboard.
4. Look at **Dashboard → Activity log** to see which ad URLs the site checks. Add its custom domain under **Extra ad hosts**.
5. Last resort: turn on **Aggressive mode** (removes any full-screen overlay).

If a site still doesn't work, please [open an issue](https://github.com/SkSanath/wallbreaker/issues) with the site's domain.

## ❓ FAQ

<details>
<summary><b>How do I get rid of the "AdBlock Detected" message without disabling my ad blocker?</b></summary>

Install Wallbreaker and reload the page. It fools the detection script and removes any wall that still appears, so your ad blocker stays on.
</details>

<details>
<summary><b>The site says "DNS-based ad blocker detected". Does this help?</b></summary>

Yes. Sites detect DNS blockers (Pi-hole, NextDNS, AdGuard DNS, ControlD, Mullvad, private DNS on Android) by loading an ad script and checking whether it fails. Wallbreaker turns that failure into a "success", so the check passes.
</details>

<details>
<summary><b>Does it work with uBlock Origin, AdGuard or Brave Shields?</b></summary>

Yes. Wallbreaker doesn't block ads itself; it's made to run *alongside* your existing ad blocker.
</details>

<details>
<summary><b>Is it safe? Does it collect my data?</b></summary>

It collects nothing. There is no tracking, analytics or network communication of its own. All settings and statistics are stored locally in your browser, and the full source code is in this repository for anyone to check.
</details>

<details>
<summary><b>Why does it need permission to "read and change data on all websites"?</b></summary>

Anti-adblock walls can appear on any site, so Wallbreaker has to be able to run on any page to remove them. You can turn it off for specific sites in the popup or dashboard.
</details>

<details>
<summary><b>Chrome shows a "Disable developer mode extensions" warning.</b></summary>

That's normal for extensions installed outside the Chrome Web Store. Click the X to dismiss it; Wallbreaker keeps working.
</details>

<details>
<summary><b>Does it work on Firefox or Safari?</b></summary>

Not yet. It's built for Chromium browsers (Chrome, Edge, Brave, Opera, Vivaldi). A Firefox port is possible; contributions are welcome.
</details>

## ⚙️ How it works (technical)

| Layer | Runs | Technique |
|---|---|---|
| **Page world** | Inside the site at `document_start`, before its scripts | Wraps `fetch`, `XMLHttpRequest` and resource `error` events for known ad hosts; stubs detector libraries; spoofs `offsetHeight` / `getComputedStyle` / `getBoundingClientRect` on bait elements; patched functions report themselves as native code |
| **Isolated world** | Content script with `MutationObserver` | Matches keyword text, finds the overlay container (`position: fixed`, dialogs, high `z-index`), removes it plus empty backdrops, restores `overflow` / `pointer-events` / `filter` |
| **Service worker** | Background | Registers scripts dynamically (with per-site excludes), keeps stats, badge counter and activity log |

```
wallbreaker/
├── manifest.json          # Manifest V3
├── background.js          # service worker
├── content/
│   ├── main-world.js      # detection spoofing (page context)
│   └── cleaner.js         # wall remover + element picker
├── popup/                 # toolbar popup
├── dashboard/             # full settings dashboard
├── shared/defaults.js     # settings, keywords, module list
└── test/demo.html         # test page with 4 detection techniques
```

**Test it yourself:** serve the folder (`npx http-server`), then open `/test/demo.html` (with Wallbreaker) or `/test/demo.html?off=1` (without) to compare.

## 🤝 Contributing

Issues, site reports and pull requests are welcome!
- 🐛 [Report a site that still shows a wall](https://github.com/SkSanath/wallbreaker/issues)
- 💡 Suggest new detection keywords or ad hosts
- ⭐ **Star the repo** if Wallbreaker helped you; it helps other people find it

## ⚠️ Disclaimer

Wallbreaker is provided for personal use, to control what runs in your own browser. Please consider supporting the websites you value in other ways, such as subscriptions or donations. Use it responsibly and in line with the laws and terms that apply to you.

---

<p align="center">
  <sub><b>Keywords:</b> anti-adblock remover, adblock detected bypass, anti adblock killer, remove adblock wall, disable adblock popup remover, DNS blocking detected fix, Pi-hole adblock detection, NextDNS adblock detected, uBlock Origin anti-adblock, Chrome extension, Edge extension, Brave extension, Manifest V3</sub>
</p>
