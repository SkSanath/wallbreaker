# Wallbreaker – Anti-Adblock Wall Remover (Chrome, Manifest V3)

Removes "AdBlock Detected" / "DNS Blocking detected" walls, banners and toasts, and stops the
detection from firing in the first place.

## Install
1. Download the extension:
   - **Releases** (right side of this page) → download `wallbreaker.zip`, **or**
   - green **Code** button → **Download ZIP**
2. Extract the ZIP to a folder you will keep (Chrome loads it from there; don't delete it)
3. Open `chrome://extensions` and turn on **Developer mode** (top right)
4. Click **Load unpacked** and select the extracted folder (the one containing `manifest.json`)
5. Pin the extension (puzzle icon in the toolbar), then reload the site that shows the wall

Works in Chrome, Edge, Brave and other Chromium browsers.

### Updating
Download the new ZIP, replace the files in the same folder, then click the ↻ reload icon on the
Wallbreaker card in `chrome://extensions`. Your settings are kept.

## How it works
| Layer | Module | What it does |
|---|---|---|
| Page | Fake blocked ad requests | Blocked ad `<script>`, `<img>`, `fetch()` and XHR requests (extension **or DNS** blocking) report success instead of an error |
| Page | Neutralize detector scripts | Fake FuckAdBlock / BlockAdBlock / SniffAdBlock / `adsbygoogle` / `canRunAds` that always say "no adblock" |
| Page | Spoof bait elements | Hidden bait `<div class="adsbox">` elements report a normal size/visibility |
| DOM | Remove walls / banners | Pop-ups whose text matches a keyword are removed together with their backdrop |
| DOM | Restore scrolling / un-blur | Undoes `overflow:hidden`, `pointer-events:none` and blur filters |
| DOM | Hide instead of delete | For sites that notice the wall element was removed |
| DOM | Aggressive mode | Removes any full-screen overlay, even without a keyword match |

## Controls
- **Popup**: master on/off, per-site on/off, per-tab counters, *Clean page now*,
  *Pick element to remove* (click anything to remove it; a rule is saved for that site),
  module quick toggles.
- **Dashboard** (right-click the icon → Options, or "Open dashboard" in the popup):
  stats per site, module descriptions, detection keywords, custom element rules,
  disabled sites, extra ad hosts, activity log, export/import/reset.

## If a site still shows the wall
1. Popup → **Clean page now**
2. Still there? Popup → **Pick element to remove** and click the wall (saved for next time)
3. Site reloads/redirects after removal? Dashboard → enable **Hide instead of delete**
4. Dashboard → **Activity log** shows which ad URLs the site probes; add its custom check
   domain under **Extra ad hosts**

## Test page
`test/demo.html` runs four typical detection checks and shows a wall. Serve the folder over
HTTP (e.g. `npx http-server`) and open `/test/demo.html` (with Wallbreaker) or
`/test/demo.html?off=1` (without) to compare.
