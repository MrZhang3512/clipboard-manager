# ClipShelf

<p align="center">
  <img src="build/icon.png" width="96" height="96" alt="ClipShelf icon" />
</p>

<p align="center">
  A lightweight, fully local clipboard history manager for macOS and Windows
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> | <strong>English</strong>
</p>

<p align="center">
  <a href="https://github.com/MrZhang3512/clipboard-manager/releases/latest"><img src="https://img.shields.io/badge/download-Windows%20x64-6d5ce7?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows" /></a>
  <img src="https://img.shields.io/badge/macOS-coming%20soon-lightgrey?style=for-the-badge&logo=apple&logoColor=white" alt="macOS build coming soon" />
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#download--install">Download</a> ·
  <a href="#data--privacy">Data &amp; Privacy</a> ·
  <a href="#development">Development</a> ·
  <a href="#packaging">Packaging</a>
</p>

---

ClipShelf records the text and images you copy, so you can bring them back with a
global shortcut, search through them, and paste with a single click.

**Everything stays on your machine — no upload, no sync, no encryption.**

> **Note:** the application interface is currently in Simplified Chinese only.
> The screenshots below reflect that.

<table>
  <tr>
    <td width="50%"><img src="docs/images/list-light.png" alt="History list (light)" /></td>
    <td width="50%"><img src="docs/images/list-dark.png" alt="History list (dark)" /></td>
  </tr>
  <tr>
    <td align="center">History grouped by date (light)</td>
    <td align="center">History grouped by date (dark)</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/settings-light.png" alt="Settings (light)" /></td>
    <td width="50%"><img src="docs/images/settings-dark.png" alt="Settings (dark)" /></td>
  </tr>
  <tr>
    <td align="center">Settings: shortcut, storage, cleanup</td>
    <td align="center">Unlimited history mode (dark)</td>
  </tr>
</table>

## Features

- **Automatic capture** of copied text and images; duplicates are de-duplicated and moved to the top
- **Grouped by date** — Today / Yesterday / Nov 27 — with sticky date headers while scrolling
- **Global shortcut** to summon the window, `Alt + Shift + V` by default, re-recorded by pressing keys
- **Live search** with highlighting, filtered by text / images / pinned
- **Pin** important items; pinned entries ignore the size limit and are never auto-purged
- **History limit** from 50 to 2000 entries, or choose unlimited
- **Keyboard-first**: `↑` `↓` to select, `Enter` to copy, `Delete` to remove, `Esc` to hide
- Click any entry to copy it back and hide the window; the window also hides when it loses focus
- **Lives in the tray** — closing the window keeps it running (right-click the tray icon to quit)
- **Always on top** — click the pin button in the title bar to keep the window above
  everything else while you paste; a pinned window never auto-hides on blur or after copying
- **Two cleanup levels**: clear history but keep settings, or wipe all local data
- Follows the system light / dark theme

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Alt + Shift + V` | Show / hide the window (configurable) |
| `/` or `Ctrl/⌘ + F` | Focus the search box |
| `↑` `↓` | Select previous / next entry |
| `Enter` | Copy the selected entry and hide the window |
| `Delete` | Delete the selected entry |
| `Esc` | Clear the search, or hide the window |
| `Ctrl/⌘ + ,` | Open settings |

## Download & Install

| Platform | Installer | Status |
| --- | --- | --- |
| **Windows x64** | [ClipShelf-1.1.0-win-x64.exe](https://github.com/MrZhang3512/clipboard-manager/releases/download/v1.1.0/ClipShelf-1.1.0-win-x64.exe) | ✅ Available |
| macOS (Apple Silicon / Intel) | — | 🚧 Coming soon |

All versions are listed under [Releases](https://github.com/MrZhang3512/clipboard-manager/releases).

The installers are **not code-signed**. On Windows, if SmartScreen says
"Windows protected your PC", click *More info → Run anyway*.

### Run from source

Requires Node.js 18+.

```bash
git clone https://github.com/MrZhang3512/clipboard-manager.git
cd clipboard-manager
npm install
npm start
```

## Data & Privacy

All data lives in plain-text files under the platform's user data directory:

| Platform | Path |
| --- | --- |
| Windows | `%APPDATA%\ClipShelf\data\` |
| macOS | `~/Library/Application Support/ClipShelf/data/` |

```
data/
├── history.json   clipboard history (plain-text JSON, grouped by date)
├── settings.json  settings (plain-text JSON)
└── images/        image entries (.png)
```

*Settings → Storage → Open* reveals this folder.

`history.json` structure (version 2):

```json
{
  "version": 2,
  "days": [
    {
      "date": "2026-11-30",
      "items": [
        {
          "id": "b289ebfa-8d3e-4850-9cf7-885e3c20a865",
          "type": "text",
          "hash": "3b4c0025dc5d62b1bc526fb202af4e29e3467e1d",
          "text": "the copied content",
          "pinned": false,
          "createdAt": 1796009288278
        }
      ]
    }
  ]
}
```

- `days` is ordered newest first, and items within a day are newest first too;
  `date` is a `YYYY-MM-DD` string in your **local timezone**
- The older `{ "version": 1, "items": [...] }` format is migrated automatically on
  startup — no data is lost

### Clearing history vs. wiping all data

| Action | Removes history & images | Removes settings | Result |
| --- | --- | --- | --- |
| Clear history | ✅ | ❌ | Shortcut, history limit and other settings are kept |
| Delete all local data | ✅ | ✅ | Shortcut and history limit return to defaults |

Both actions ask for confirmation and cannot be undone.

### A note on privacy

- Data is never uploaded or synced, and it is **not encrypted** — any program
  that can read your user directory can read the plain-text contents
- Content already on the clipboard *before* the app starts is not recorded, so
  things like a password you copied earlier won't end up in your history
- The renderer never touches the file system; images are served through a custom
  `clipimg://` protocol from the local directory

## Development

```bash
npm install          # install dependencies
npm start            # launch the app
npm test             # storage layer unit tests
npm run icons        # regenerate icons (no dependencies; outputs ico / icns / png)
```

### Self-tests

End-to-end test — reads and writes the system clipboard, so save its contents first:

```bash
# Windows
set CLIPSHELF_E2E=1 && npx electron .

# macOS / Linux
CLIPSHELF_E2E=1 npx electron .
```

UI test — never touches the system clipboard, so it still runs while another
program holds the clipboard:

```bash
# Windows
set CLIPSHELF_E2E=1 && set CLIPSHELF_E2E_FILE=e2e-ui && npx electron .

# macOS / Linux
CLIPSHELF_E2E=1 CLIPSHELF_E2E_FILE=e2e-ui npx electron .
```

Both self-tests and the screenshot mode below use an **isolated data directory**, so
they never touch your real data. When `CLIPSHELF_USER_DATA` is not set, they fall
back to a temporary directory that is removed on exit.

Multi-display geometry check — moves the window across every display and asserts the
logical size stays 460×680 (useful on dual-screen setups with mixed scaling):

```bash
# Windows
set CLIPSHELF_E2E=1 && set CLIPSHELF_E2E_FILE=geometry-check && npx electron .

# macOS / Linux
CLIPSHELF_E2E=1 CLIPSHELF_E2E_FILE=geometry-check npx electron .
```

### Capturing screenshots

```bash
# Windows
set CLIPSHELF_SMOKE=1
set CLIPSHELF_SCREENSHOT=%CD%\.tmp\shot.png      # output path
set CLIPSHELF_SCREENSHOT_VIEW=settings           # optional: open settings first
set CLIPSHELF_THEME=dark                         # optional: light / dark
npx electron .
```

Generate demo data with `node test/seed-demo.js <data-dir>`.

## Packaging

```bash
npm run pack         # unpacked app directory for the current platform
npm run dist:win     # Windows installer (NSIS .exe)
npm run dist:mac     # macOS installer (.dmg, must run on macOS)
```

Artifacts are written to `release/`. A `.dmg` can only be built on macOS, and the
Windows installer only on Windows.

Publishing a release:

```bash
git tag -a v1.2.0 -m "ClipShelf v1.2.0"
git push origin v1.2.0
# then attach the matching installer from release/ on the GitHub Releases page
```

## How it works

- **Electron + plain HTML/CSS/JS** — no frontend framework, no runtime dependencies
- The main process owns clipboard polling (every 800 ms), the global shortcut, the
  tray, and local storage
- The clipboard hot path compares a raw bitmap fingerprint first, and only encodes a
  PNG when the content actually changed
- The renderer runs with `contextIsolation` + `sandbox`, and only the minimal API
  surface is exposed through the preload script
- Images are read through a custom `clipimg://` protocol; the page itself never
  touches the file system
- Writes are debounced and use a temp file plus atomic rename, so a crash mid-write
  can't corrupt your history

## Project layout

```
├── assets/            app and tray icons
├── build/             packaging icons (ico / icns / png)
├── docs/images/       README screenshots
├── scripts/           icon generator
├── src/
│   ├── main/          main process: main.js (window/tray/shortcut/IPC), store.js (storage)
│   ├── preload/       preload script
│   └── renderer/      UI (HTML / CSS / JS)
└── test/              unit tests, end-to-end self-tests, screenshot data
```

## License

[MIT](LICENSE)
