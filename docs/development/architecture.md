# OpenSky architecture

OpenSky is a **distribution on top of upstream MagicMirror²**, not a fork of it. The installer fetches an official
MagicMirror release (pinned), adds OpenSky's own modules and a few pinned community modules, and generates the
MagicMirror config from OpenSky's settings. Upstream MagicMirror can then be updated without merging a fork.

## Versions (development baseline)
- MagicMirror² **v2.38.0** (needs Node.js ≥ 22.22.2 or ≥ 24; development uses **Node 24 LTS**), Electron 44.
- Raspberry Pi OS (Debian 13 "trixie"), Wayland (labwc). Pi 5 reference hardware.

## Repository layout (target)
```
opensky/
  modules/            OpenSky's own MagicMirror modules (MMM-OpenSky-*), each self-contained
  vendor/             community modules OpenSky ships *modified* (with their original LICENSE kept)
  patches/            small patches applied to pinned community modules at install time
  config/             opensky.example.json (settings), secrets.example.json, config.js (builds the MM config)
  services/           helper services outside MagicMirror (screen control, calendar backend)
  installer/          install.sh and friends
  tools/              test harness (off-screen Electron + Playwright) and scenarios
  docs/               user documentation;  docs/development/ for contributors and AI agents
```

## Settings model
- **`config/opensky.json`** — everything a family configures (name, location, pages, providers, colors…).
  No secrets. Later edited through the phone setup page; hand-editable meanwhile.
- **`config/secrets.json`** — API keys, tokens, passwords, PINs. **Read only by node helpers / services on the Pi.**
  Never copied into the MagicMirror config, because MagicMirror serves its config to every device on the network
  (`http://<pi>:8080/config`).
- **`config/config.js`** — MagicMirror's config file. In OpenSky it is *code*: it reads `opensky.json` and builds the
  module list. Users don't edit it.

## Modules (planned names)
| OpenSky module | From the reference build | Notes |
|---|---|---|
| MMM-OpenSky-Sidebar | MMM-SidebarNav | page list from settings; sleep/wake via the screen service |
| MMM-OpenSky-Header | MMM-HeaderBar | family name, clock, weather provider, countdown + sports pills |
| MMM-OpenSky-Home | MMM-HomeDashboard | week tiles, lists card, photos card (providers), pickup icons |
| MMM-OpenSky-CalendarNav / -CalendarHelper / -EventEditor | MMM-CalendarNav / -CalendarHelper / -CalendarEditor | month/week view uses MMM-CalendarExt3 (pinned + patch) |
| MMM-OpenSky-Lists ✅ | MMM-Todoist / MMM-TaskEditor / MMM-TodoistQuickAdd | `lib/lists.js` providers: on-device (default, `config/lists.json`), Todoist (token in secrets.json); add / edit / check-off-with-Undo popups; broadcasts `OPENSKY_LISTS` |
| MMM-OpenSky-ListsPage ✅ | (Todoist page) | page `lists`: every list side by side; columns drawn by `lib/client` `OpenSkyListColumn` (+ `list-columns.css`), same as Home |
| Profiles (in Header, Calendars, Lists) | — | `opensky.json → profiles [{name,color}]`; sources and lists carry `profiles: [names]` (resolved by `config.js`). The Header's circles send `OPENSKY_PROFILE_FILTER {selected}`; Calendars and Lists filter what they broadcast, so every page follows. Unlinked sources/lists hide while a filter is on; Holidays stay |
| MMM-OpenSky-Timer | MMM-Timer | |
| MMM-OpenSky-Settings ✅ | the reference build's settings module | panel on `OPENSKY_SETTINGS_OPEN`; `config/device.json`; brightness: sysfs backlight → ddcutil → software dim; wpctl volume; sleep schedule drives the Sidebar (`OPENSKY_SLEEP`/`OPENSKY_WAKE`); `OPENSKY_DRY_RUN=1` in tests |
| MMM-OpenSky-WordGame ✅ | MMM-Wordle | page `wordgame`; words/ from SCOWL (licence in words/SCOWL-COPYRIGHT.txt); daily word = NYT (default, `OPENSKY_NYT_URL` in tests) or answers[days since 2026-01-01] (backup / `source: "opensky"`); the answer never reaches the page before the game ends; `config/wordgame.json` |
| MMM-OpenSky-Embed ✅ | MMM-EmbedURL + MMM-Finance ideas | one instance per `embeds.<key>` page, told apart by the class `opensky-embed-<key>` (MMM-pages matches classes); `<webview>` (electronOptions.webviewTag); PIN in secrets.json checked by the node helper (timing-safe, 5 tries → 30 s); config.js only learns whether a PIN exists + its length |
| MMM-OpenSky-Camera ✅ | — | one instance per `cameras.<key>` page, told apart by the class `opensky-camera-<key>`; live pictures from `lib/camera.js` (see *Cameras*) |
| MMM-OpenSky-Music ✅ (add-on) | — | page `music`; `lib/music.js` reads what's playing from go-librespot's API (Spotify Connect, `OPENSKY_SPOTIFY_API`) and shairport-sync's MPRIS on the session bus via `busctl` (AirPlay, `OPENSKY_BUSCTL` in tests), polls 1 s while shown or playing; buttons go back the same way; the volume slider is Settings' (`OPENSKY_VOLUME_SET` / `OPENSKY_VOLUME`); other speakers = Home Assistant media players (`music.speakers`, `/api/states/<entity>`, `media_player.*` services, cover art fetched by the helper → data: URL, token never on the page) as tabs; the shown tab: tapped › playing › still paused › first |
| MMM-OpenSky-Keyboard ✅ | MMM-Keyboard (heavily modified fork) | own, dependency-free: follows focus (text boxes only), hides when the box goes away (MutationObserver — Chromium sends no focus event when a focused node is removed), `body.kb-open` moves popups up |

Community modules used (all MIT): MMM-CalendarExt3 (MMRIZE), MMM-Keyboard (lavolp3), MMM-Todoist (cbrooker),
MMM-pages (edward-shen), MMM-Remote-Control (Jopyth), MMM-HomeAssistant (ambarusa), MMM-EmbedURL (Tom-Hirschberger).

## Google Calendar (lib/google-calendar.js)
Same process as other MagicMirror Google modules (the user's own Desktop-app OAuth client) but guided from phone setup:
PKCE + loopback redirect `http://127.0.0.1:53682/` (the phone shows "can't be reached"; the user pastes that address),
scopes calendar.calendarlist.readonly + calendar.events, refresh token in secrets.json → google. Google forbids the
device ("TV") flow for calendar scopes and blocks sign-in in embedded browsers — hence the phone. Sources
`type: "google"` are fetched by MMM-OpenSky-Calendars (singleEvents, 30 days back) and edited by the event editor
(find by title + start; repeating events → 409). Tests: tools/test-google.js (fake Google), setup scenario.

## Dropbox backups (lib/dropbox.js)
Optional backup destination `"destination": "dropbox"` (lib/backup.js; listed only while connected). Same guided
sign-in as Google: the user's own App-folder app, PKCE (no secret), the code pasted on the phone; scopes
files.metadata.read + files.content.read/write; `secrets.json → dropbox { appKey, refreshToken }`, always left out of
backups (make() and restore() both keep it). Files: `/OpenSky-backups/opensky-backup-YYYY-MM-DD.json` in the app
folder, replaced per day; old ones removed after the upload. Node helper routes `/api/dropbox/*` in
MMM-OpenSky-Setup; user guide: [dropbox-backup.md](../dropbox-backup.md).

## Cameras (lib/camera.js)
The screen can't play RTSP, so ffmpeg turns the stream into JPEG pictures (no sound), sent to the page over the
module's socket. One picture is in flight at a time: the page answers `OS_CAM_SHOWN` after drawing it and gets the
newest one next, so a slow screen never falls behind. The stream stops when the page is left, the screen sleeps, or
the page stops answering. The address is only in `secrets.json → cameras.<key>.url` and never reaches the page;
ffmpeg's own messages are never logged because they contain it (they're sorted into `REASONS`). `enableSrtp` is taken
off UniFi Protect addresses. Phone setup's test is `POST /api/camera/test` (one picture). Tests: `OPENSKY_FFMPEG`
points at another ffmpeg; `tools/fixtures/rtsp-camera.js` is a stand-in camera.

## Browser page (lib/browser-guard.js)
A Browser page is an embed page with `browser: true` (MMM-OpenSky-Embed, `browser-view.js` on the screen; the node
helper calls `lib/browser-guard.js`). Its websites use their own session, `persist:opensky-browser`, apart from the
screen and the other embed pages. In that session:
- All traffic goes through a small CONNECT-only proxy on 127.0.0.1 (a random port). The proxy looks names up itself
  and connects to the address it checked, so a second lookup can't change the answer. It refuses any address that is
  this Pi's own, a home IPv6 /64 or a private, loopback or link-local range. Redirects, WebSockets and names that
  point at home are covered by the same check.
- Only port 443 is proxied. Plain http is rewritten to https at the request level. Other schemes are cancelled,
  except data, blob and about.
- Certificates: only Chromium's own verdict is accepted. Anything else is refused and recorded as a "cert" reason.
  This is set apart from the MagicMirror-wide acceptance of every certificate (see `electron.js`).
- Permission requests and checks are all denied. Downloads are cancelled. The file chooser is switched off through
  the debugger (`Page.setInterceptFileChooserDialog`). New windows are denied; a link opens in the same page only
  after a recent tap. WebRTC is set to `disable_non_proxied_udp`.
- Webviews in this session get fixed preferences: no preload, no Node integration, context isolation, sandbox,
  web security on, no insecure content.
- Ads are allowed by default, because many sites refuse to show a page with ads blocked. The start screen's
  **Block ads** switch (`adBlock` in `config/bookmarks.json`) turns blocking on. `createAdList().enabled` is set from it.
- When blocking is on: a built-in list plus the StevenBlack hosts list (`~/.cache/opensky/adblock-hosts.txt`, fetched
  when older than 7 days, kept on a failed fetch, not fetched under `OPENSKY_DRY_RUN=1`). A host matches its parent domains too.
- User agent: `plainUserAgent` drops the app's and Electron's names (`magicmirror/x`, `Electron/x`), so the page
  reports a plain Chrome.
- If any part can't be set up, `setup()` rejects. The node helper then shows an error and the page doesn't open.

Bookmarks (`lib/bookmarks.js`) live in `config/bookmarks.json` (next to `opensky.json`). Only https addresses under
2000 characters are kept, up to 200, with titles cut to 100 characters. A damaged file is renamed
`bookmarks.json.damaged-<time>`, not overwritten. Backups include the file (`lib/backup.js`).

Environment variables (for tests only; the test hooks need `OPENSKY_DRY_RUN=1`):
- `OPENSKY_BOOKMARKS`: the bookmarks file to use (default: `bookmarks.json` next to the settings).
- `OPENSKY_BROWSER_TEST_HOSTS`: a comma list of `name=address:port`. Each name is treated as a public website, so the
  test can reach a local server.
- `OPENSKY_BROWSER_TEST_CERT`: a certificate fingerprint that the test accepts.

Tests: `tools/test-browser.js` (address box, public-address check, ad list and switch, proxy over real sockets, bookmarks,
user agent) and `tools/scenarios/browser.js` (the screen: start page, the Block ads switch, address box, bookmarks,
certificate and blocked-address messages, the user agent in the page).

## Phone setup (MMM-OpenSky-Setup)
The node helper runs a plain `http` server on 0.0.0.0:`setup.port` (8090) **only while the pairing card is open**
(stops after 30 quiet minutes or Finish). Pairing: 6-digit code (crypto.randomInt, 10 min, timing-safe compare,
5 wrong → 60 s pause, 15 → new code + pause; checked once the code has arrived; only a paired phone keeps setup open) → random 256-bit session cookie (HttpOnly, SameSite=Strict, in memory only).
Guards: Host header must name this Pi (DNS rebinding), POSTs need `X-OpenSky: 1` (CSRF), strict CSP (no inline
script/style — the page sets styles through the DOM), no-store. `/api/state` returns opensky.json + the *paths* of
set secrets; `/api/save` writes opensky.json (keeps `.bak`) and merges secrets under allowed roots (chmod 600).
Phone page: `modules/MMM-OpenSky-Setup/phone/` (no libraries). QR: `lib/client/vendor/qrcode.js` (MIT).

## Services
- **Screen service** (from the reference build's `monitor_control.py`): on/off/status HTTP API, wake-on-touch,
  night re-sleep, idle time. Back-ends: DPMS/wlr-randr (default), DDC/CI, soft sleep, HDMI-CEC, Pi display backlight.
- **Calendar service** (`services/calendar-service`, Python/Flask, 127.0.0.1 only, port `calendar.service.port`, default 5747):
  CalDAV read/write. Accounts in `secrets.json` → `calendar.caldav.<name>`. `config.js` points `type: "caldav"` sources at
  `http://127.0.0.1:<port>/<name>/calendar.ics`; the event editor POSTs `<name>/create|update|delete-event`. Keeps the last
  good feed in `config/calendar-cache/`. Repeating events are read-only (409).

- **Music add-on speakers** (`tools/addons/music.sh`, `opensky addon music`): user services `opensky-airplay`
  (shairport-sync from apt, AirPlay 1, port 5100, PulseAudio output, D-Bus/MPRIS on the session bus; the package's
  system service is disabled) and `opensky-spotify` (go-librespot, pinned release + sha256, zeroconf via avahi, API on
  localhost:3678). Each writes its config from opensky.json first (`services/music/render.js`: speaker name rule shared
  with config.js); `ExecCondition` (`render.js enabled <w>`) keeps a switched-off one from starting. `install.sh` rewrites
  the units on updates; `opensky restart` and phone setup's Finish run `music.sh apply` (stop what's switched off, start
  what's on, restart only when the rendered config differs). AirPlay's position isn't reported by shairport-sync:
  lib/music.js counts it per song. Cover pictures go to the page once (`OS_MUSIC_ART`, states carry `art:<id>`).

## MagicMirror 2.38 notes
- Electron's language (date/time boxes) comes from the `LANGUAGE` environment variable on Linux, not from
  `--lang` or the page: `tools/opensky-start` sets it from `locale.locale` (the harness does the same).
- A module's own fields and methods must not reuse MagicMirror's `Module` names: `this.data` (holds `classes`;
  overwriting it breaks MMM-pages), `show()`, `hide()`, `config`, `name`, `identifier`, `file()`… Pick specific names.
- `config.js` is read as text and evaluated (`requireFromString`), so `__dirname` inside it is not the config
  folder — locate files with `global.root_path`. Node helpers should also require OpenSky's shared library via
  `path.join(global.root_path, "modules", "opensky-lib", …)` (module folders may be links in development).
- MagicMirror 2.38 has its own secret mechanism: `config/config.env` with `SECRET_*` variables used as
  `${SECRET_X}` in config.js; the copy served to screens shows `**SECRET_X**`. OpenSky's `secrets.json` (read only by
  node helpers) is compatible with it and also covers things that aren't module config (service passwords, PINs).
- Custom CSS is expected in `config/` (2.38 warns about `css/custom.css`); OpenSky sets `customCss` explicitly.

- Events broadcast as `CALENDAR_EVENTS` must look like MagicMirror's calendar output — including `symbol` (an array):
  MMM-CalendarExt3 calls `event.symbol.join()` and stops drawing the month without it.

## Lessons from the reference build (keep these true)
- MagicMirror serves `config.js` to the network → secrets live in `secrets.json`, read server-side.
- Never name a module property `this.data` (MagicMirror uses `module.data`).
- MagicMirror's window has Node integration: browser scripts must attach to `window` even when `module` exists.
- Popups/overlays are appended to `<body>` (a region's CSS filter traps z-index).
- Test off-screen (headless labwc + Playwright); Playwright's page screenshot mis-renders `<webview>` content —
  use `grim` on the headless output to see true framing.

## Lessons from real hardware (2026-10-16, Elo ET2494L touch monitor)
- DDC/CI "power off" (VCP D6=04) powered the monitor fully down, touch controller included; nothing from the Pi (DDC,
  forcing the HDMI connector on, CEC) woke it — only its power button. So OpenSky never sends it.
- Black screen + brightness 0 over DDC/CI works and comes back reliably.
- On Raspberry Pi OS a user service's log is in the system journal (`journalctl _SYSTEMD_USER_UNIT=…`, readable by the
  default user via the adm group); `journalctl --user` finds nothing.
- Port 5050 (first choice for the calendar helper) clashed with another program on a real Pi → 5747, and the service
  now says plainly when its port is taken.
- Never use the browser's own `<select>`, `<input type=time>` or `<input type=date>` on the screen: Electron opens
  them in a separate native popup that a finger can't drag to scroll (a user needed a keyboard). Use
  `lib/client/picker.js` (`OpenSkyPicker.enhance(root)` after drawing; the original stays hidden as the value
  holder, so `.value` and `change` keep working). Tested with real touch events in `tools/scenarios/touch-pickers.js`.

