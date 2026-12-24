/* MMM-OpenSky-Setup node helper — set OpenSky up from a phone.
 *
 * Runs a small web server on the Pi's network address (port 8090, opensky.json → setup.port) ONLY while setup is
 * open on the screen (or a paired phone is still busy with it); it stops by itself after 30 quiet minutes. The phone pairs with the 6-digit code shown on the
 * screen (good for 10 minutes; 5 wrong tries → a 1-minute pause) and gets a session cookie that dies with the server.
 *   - opensky.json is read and written whole (a copy of the previous one is kept as opensky.json.bak).
 *   - secrets.json is WRITE-ONLY from the phone: it learns which secrets are set, never their values.
 *   - With a settings password set (lib/setup-access.js) the server is always on, so a computer on the home network
 *     can sign in at any time. The code on the screen still works (and is how a forgotten password is replaced).
 *   - "Done" restarts OpenSky (when it runs as the opensky service) so the screen shows the new settings.
 * OPENSKY_DRY_RUN=1 (tests): nothing is restarted.
 *
 * Screen ↔ helper:  OS_SETUP_INIT → OS_SETUP_WELCOME {show}   OS_SETUP_START → OS_SETUP_READY {urls, code, expiresAt}
 *   OS_SETUP_NEWCODE → OS_SETUP_READY   OS_SETUP_STOP   → events OS_SETUP_PAIRED, OS_SETUP_SAVED, OS_SETUP_STOPPED {reason}
 * Phone ↔ server (JSON; POSTs need the header "X-OpenSky: 1"):
 *   GET /api/access → {password} · POST /api/login {password, remember} · POST /api/logout
 *     · POST /api/access {password, current?} | {off: true}
 *   POST /api/pair {code} · GET /api/state · POST /api/save {settings, secrets} · GET /api/geocode?q= · POST /api/done
 *   Google Calendar sign-in: GET /api/google · POST /api/google/start {clientId?, clientSecret?} → {url}
 *     · POST /api/google/finish {address} → {calendars} · GET /api/google/calendars
 *   Outlook sign-in (device code): GET /api/outlook → {signedIn} · POST /api/outlook/start {clientId, tenant?} → {code, link}
 *     · POST /api/outlook/poll → {waiting} | {calendars} · GET /api/outlook/calendars
 *   GET /api/music/speakers → {speakers: [{id, name, state}]} (Home Assistant media players, for the Music page)
 *   POST /api/camera/ring {key} → {base, token} (the address a doorbell calls when someone rings)
 *   POST /api/camera/test {url} or {key} (a saved camera) → {picture: data URL} (one picture, to check the address)
 *   Photos in the Pi's folder: GET /api/photos → {folder, photos: [{id, name, size}]} · GET /api/photos/<id> (the image)
 *     · POST /api/photos?name= (the raw image as the body) · POST /api/photos/delete {id}
 *   Chores (lib/chores.js) come with GET /api/state ({chores, rewards, icons}) and are saved with POST /api/save
 *     ({…, chores: {chores, rewards}, renames: [[from, to]]}: a renamed person's chores, ticks and reward follow them)
 *   Saved meals (lib/meals.js) the same way: GET /api/state → meals: {saved}; POST /api/save {…, meals: {saved}}
 *   GET /api/backup[?secrets=1] (a download: settings + on-device data, passwords only when asked) · POST /api/restore {backup}
 *   Dropbox for backups (lib/dropbox.js): GET /api/dropbox → {connected, appKey} · POST /api/dropbox/start {appKey} → {url}
 *     · POST /api/dropbox/finish {code} · POST /api/dropbox/disconnect · GET /api/dropbox/backups → {backups: [name]}
 *     · POST /api/dropbox/restore {name} (the Pi fetches it: its passwords never pass through the phone)
 */
const NodeHelper = require("node_helper");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const google = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "google-calendar.js"));
const outlook = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "outlook-calendar.js"));
const backup = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "backup.js"));
const dropbox = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "dropbox.js"));
const photos = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "photos.js"));
const music = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "music.js"));
const chores = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "chores.js"));
const meals = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "meals.js"));
const camera = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "camera.js"));
const ring = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "ring.js"));
const access = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "setup-access.js"));
const holidays = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "holidays.js"));

const DRY = process.env.OPENSKY_DRY_RUN === "1";
const MM_CONFIG = path.join(global.root_path || process.cwd(), "config");
const SETTINGS = process.env.OPENSKY_SETTINGS || path.join(MM_CONFIG, "opensky.json");
const SECRETS = process.env.OPENSKY_SECRETS || path.join(path.dirname(SETTINGS), "secrets.json");
const WELCOMED = process.env.OPENSKY_WELCOME_FILE || path.join(path.dirname(SETTINGS), ".welcomed");
const EXAMPLE = path.join(__dirname, "..", "..", "config", "opensky.example.json");
const PHONE = path.join(__dirname, "phone");
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/opensky-client.js": [path.join("..", "..", "..", "lib", "client", "opensky-client.js"), "text/javascript; charset=utf-8"],
  "/i18n.js": [path.join("..", "..", "..", "lib", "client", "i18n.js"), "text/javascript; charset=utf-8"],
  "/i18n-table.js": [path.join("..", "..", "..", "lib", "i18n", "table.js"), "text/javascript; charset=utf-8"],
  "/icon.png": [path.join("..", "..", "..", "lib", "client", "assets", "opensky-icon.png"), "image/png"],
  "/apple-touch-icon.png": [path.join("..", "..", "..", "lib", "client", "assets", "opensky-touch-icon.png"), "image/png"]
};
const CODE_MINUTES = 10, IDLE_MINUTES = 30;
const REMEMBER_DAYS = 30, SESSION_HOURS = 12;   // how long a password sign-in lasts (with / without "stay signed in")
// secrets the phone may set (dotted paths under these)
const SECRET_ROOTS = ["food.google.", "weather.openweathermap.", "lists.todoist.", "homeassistant.", "photos.immich.", "calendar.sources.", "calendar.caldav.", "embeds.", "cameras."];

// the Music add-on's speakers, installed by `opensky addon music` (tests: OPENSKY_MUSIC_INSTALLED=spotify,airplay)
function musicInstalled() {
  if (process.env.OPENSKY_MUSIC_INSTALLED != null) { const on = process.env.OPENSKY_MUSIC_INSTALLED.split(","); return { spotify: on.includes("spotify"), airplay: on.includes("airplay") }; }
  const units = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "systemd", "user");
  return { spotify: fs.existsSync(path.join(units, "opensky-spotify.service")), airplay: fs.existsSync(path.join(units, "opensky-airplay.service")) };
}
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return fallback; } };
const passwordAccess = () => { const a = (readJson(SECRETS, {}) || {}).setup?.access; return access.valid(a) ? a : null; };
// changes when opensky.json does, so a page left open for days can't write over newer settings
const revision = () => { try { return crypto.createHash("sha256").update(fs.readFileSync(SETTINGS)).digest("hex").slice(0, 16); } catch (e) { return ""; } };
function saveAccess(value) {
  const sec = secretsForChange();
  sec.setup = sec.setup && typeof sec.setup === "object" ? sec.setup : {};
  if (value) sec.setup.access = value; else delete sec.setup.access;
  if (!Object.keys(sec.setup).length) delete sec.setup;
  writeJson(SECRETS, sec, 0o600);
}
const accessCookie = (value, maxAge) => `os_access=${value}; HttpOnly; SameSite=Strict; Path=/${maxAge != null ? `; Max-Age=${maxAge}` : ""}`;

// secrets.json before a change: a damaged file (a typo from editing it by hand) is never replaced, or every other
// password in it would be lost
function secretsForChange() {
  try { return JSON.parse(fs.readFileSync(SECRETS, "utf8")); } catch (e) {
    if (e.code === "ENOENT") return {};
    throw Object.assign(new Error("secrets.json on the Pi has a mistake, so nothing was saved — fix it first (opensky check shows where)"), { status: 409 });
  }
}
function writeJson(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + "\n", mode ? { mode } : undefined);
  fs.renameSync(`${file}.tmp`, file);
  if (mode) fs.chmodSync(file, mode);
}

// Secrets that are only an address, not a credential: the phone page shows these instead of hiding them. An address
// that carries a login or a key (http://user:password@…, ?token=…) stays hidden like any other secret.
function shownSecrets(obj) {
  const u = obj && obj.homeassistant && obj.homeassistant.url;
  return typeof u === "string" && u && !/[@?#]/.test(u) ? { "homeassistant.url": u } : {};
}

// which secrets are set: their dotted paths only (values never leave the Pi, except shownSecrets)
function secretPaths(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (k.startsWith("_")) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) secretPaths(v, `${prefix}${k}.`, out);
    else if (v !== "" && v != null) out.push(`${prefix}${k}`);
  }
  return out;
}

// set (string), merge (object; empty fields left as they were) or remove (null / "") a secret by dotted path
function applySecret(root, dotted, value) {
  const keys = dotted.split(".");
  let o = root;
  for (const k of keys.slice(0, -1)) { if (!o[k] || typeof o[k] !== "object") o[k] = {}; o = o[k]; }
  const last = keys[keys.length - 1];
  if (value === null || value === "") delete o[last];
  else if (typeof value === "object") {
    const cur = o[last] && typeof o[last] === "object" ? o[last] : {};
    for (const [k, v] of Object.entries(value)) if (v !== "" && v != null) cur[k] = String(v).trim();
    o[last] = cur;
  } else o[last] = String(value).trim();
}

module.exports = NodeHelper.create({
  start() {
    this.server = null;
    this.sessions = new Set();
    this.code = "";
    this.codeUntil = 0;
    this.wrong = 0;
    this.lockedUntil = 0;
    this.tries = 0;               // password sign-ins since the last good one
    this.triesLockedUntil = 0;
    if (passwordAccess()) this.listen();
  },

  socketNotificationReceived(n) {
    if (n === "OS_SETUP_INIT") this.sendSocketNotification("OS_SETUP_WELCOME", { show: !fs.existsSync(WELCOMED) });
    else if (n === "OS_SETUP_START") this.startServer();
    else if (n === "OS_SETUP_NEWCODE") { this.newCode(); this.ready(); }
    else if (n === "OS_SETUP_STOP") {
      this.markWelcomed();
      // a phone that is still connected keeps working (closing the card on the screen mid-edit made its next Save
      // fail); it stops with the phone's Finish or after 30 quiet minutes
      if (this.server && this.sessions.size) return console.log("[OpenSky] phone setup: card closed on the screen; the connected phone can still finish");
      this.stopServer("closed on the screen");
    }
  },

  /* ---------------- pairing ---------------- */
  newCode() {
    this.code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    this.codeUntil = Date.now() + CODE_MINUTES * 60 * 1000;
    this.wrong = 0;
    this.lockedUntil = 0;
  },

  addresses() {
    const ips = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => a.address);
    return { ips, host: `${os.hostname()}.local` };
  },

  ready() {
    const { ips, host } = this.addresses();
    this.sendSocketNotification("OS_SETUP_READY", {
      urls: [...ips.map((ip) => `http://${ip}:${this.port}`), `http://${host}:${this.port}`],
      code: this.code, expiresAt: this.codeUntil
    });
  },

  markWelcomed() { try { if (!fs.existsSync(WELCOMED)) fs.writeFileSync(WELCOMED, new Date().toISOString() + "\n"); } catch (e) { /* not important */ } },

  startServer() {
    this.markWelcomed();
    this.newCode();
    if (this.server) { this.touch(); return this.ready(); }
    this.sessions = new Set();
    this.listen(() => { this.touch(); this.ready(); });
  },

  listen(then) {
    const s = readJson(SETTINGS, {});
    this.port = Number(process.env.OPENSKY_SETUP_PORT) || (s.setup && Number(s.setup.port)) || 8090;
    this.server = http.createServer((req, res) => this.handle(req, res).catch((e) => {
      console.error(`[OpenSky] setup: ${e.message}`);
      this.send(res, 500, { error: "Something went wrong on the Pi" });
    }));
    this.server.on("error", (e) => {
      console.error(`[OpenSky] setup server: ${e.message}`);
      this.server = null;
      this.sendSocketNotification("OS_SETUP_STOPPED", { reason: e.code === "EADDRINUSE" ? `Port ${this.port} is busy` : "Couldn't start" });
    });
    this.server.listen(this.port, "0.0.0.0", () => { console.log(`[OpenSky] phone setup open on port ${this.port}`); if (then) then(); });
  },

  // setup on the screen is over: the code and the phones paired with it stop working. The server itself stays up
  // when there's a settings password.
  stopServer(reason) {
    clearTimeout(this.idleTimer);
    if (!this.server) return;
    this.sessions = new Set();
    this.code = "";
    this.codeUntil = 0;
    if (!passwordAccess()) {
      this.server.close();
      if (this.server.closeAllConnections) this.server.closeAllConnections();
      this.server = null;
    }
    console.log(`[OpenSky] phone setup closed (${reason})`);
    this.sendSocketNotification("OS_SETUP_STOPPED", { reason });
  },

  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stopServer("no activity for 30 minutes"), IDLE_MINUTES * 60 * 1000);
  },

  /* ---------------- HTTP ---------------- */
  send(res, status, body, headers = {}) {
    const base = {
      "Cache-Control": "no-store", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
    };
    if (Buffer.isBuffer(body) || typeof body === "string") {
      res.writeHead(status, { ...base, ...headers });
      return res.end(body);
    }
    res.writeHead(status, { ...base, "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  },

  // only names that point at this Pi (a web page elsewhere can't use DNS tricks to reach this server)
  hostOk(req) {
    const h = String(req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
    const { ips, host } = this.addresses();
    return [...ips, host.toLowerCase(), "localhost", "127.0.0.1", os.hostname().toLowerCase()].includes(h);
  },

  // signed in with the settings password (home network only)
  signedIn(req) {
    const m = String(req.headers.cookie || "").match(/(?:^|;\s*)os_access=([0-9a-f.]+)/);
    return !!(m && access.localAddress(req.socket.remoteAddress) && access.tokenOk(passwordAccess(), m[1]));
  },

  authed(req) {
    const m = String(req.headers.cookie || "").match(/(?:^|;\s*)os_setup=([a-f0-9]{64})/);
    return !!(m && this.sessions.has(m[1]));
  },

  body(req, limit = 256 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("That's too big")); req.destroy(); } else chunks.push(c); });
      req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { reject(new Error("bad JSON")); } });
      req.on("error", reject);
    });
  },

  rawBody(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on("data", (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error("That photo is too big (40 MB at most)"), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  },

  restoreBackup(b) {
    const keep = passwordAccess();   // restoring an older backup doesn't change who can sign in
    const restored = backup.restore(b);
    if (restored.includes("secrets")) saveAccess(keep);
    console.log(`[OpenSky] phone setup: restored a backup (${restored.join(", ")})`);
    this.sendSocketNotification("OS_SETUP_SAVED", {});
    return restored;
  },

  async handle(req, res) {
    if (!this.hostOk(req)) return this.send(res, 421, { error: "Wrong address" });
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return this.send(res, 200, fs.readFileSync(path.join(PHONE, file)), { "Content-Type": type });
    }
    if (!url.pathname.startsWith("/api/")) return this.send(res, 404, { error: "Not found" });
    // the screen's language, for the pairing page (not private)
    if (url.pathname === "/api/lang" && req.method === "GET") { const st = readJson(SETTINGS, {}) || {}; return this.send(res, 200, { language: String((st.locale && st.locale.language) || "en").slice(0, 5) }); }
    if (req.method === "POST" && req.headers["x-opensky"] !== "1") return this.send(res, 403, { error: "Refused" });

    if (url.pathname === "/api/access" && req.method === "GET") return this.send(res, 200, { password: !!passwordAccess() });
    if (url.pathname === "/api/login" && req.method === "POST") {
      const { password, remember } = await this.body(req);
      if (!access.localAddress(req.socket.remoteAddress)) return this.send(res, 403, { error: "Only from your home network" });
      const now = Date.now();
      if (this.triesLockedUntil > now) return this.send(res, 429, { error: "Too many tries — wait a minute" });
      // counted before the (slow) password check, so many guesses at once don't all get through
      if (++this.tries >= 5) { this.tries = 0; this.triesLockedUntil = now + 60 * 1000; }
      const a = passwordAccess();
      if (!(await access.check(a, password))) return this.send(res, 401, { error: "That password isn't right" });
      this.tries = 0; this.triesLockedUntil = 0;
      const seconds = remember ? REMEMBER_DAYS * 86400 : SESSION_HOURS * 3600;
      return this.send(res, 200, { ok: true }, { "Set-Cookie": accessCookie(access.token(a, seconds * 1000), remember ? seconds : null) });
    }
    if (url.pathname === "/api/logout" && req.method === "POST") return this.send(res, 200, { ok: true }, { "Set-Cookie": accessCookie("", 0) });

    if (url.pathname === "/api/pair" && req.method === "POST") {
      const { code } = await this.body(req);
      // checked once the code has arrived: many requests can be waiting for their bodies at the same moment
      const now = Date.now();
      if (this.lockedUntil > now) return this.send(res, 429, { error: `Too many tries — wait ${Math.ceil((this.lockedUntil - now) / 1000)} s` });
      if (now > this.codeUntil) return this.send(res, 410, { error: "That code has expired — tap \"New code\" on the screen" });
      const a = Buffer.from(String(code || "").replace(/\D/g, "")), b = Buffer.from(this.code);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const token = crypto.randomBytes(32).toString("hex");
        this.sessions.add(token);
        this.touch();
        this.sendSocketNotification("OS_SETUP_PAIRED", { phones: this.sessions.size });
        return this.send(res, 200, { ok: true }, { "Set-Cookie": `os_setup=${token}; HttpOnly; SameSite=Strict; Path=/` });
      }
      this.wrong += 1;
      if (this.wrong % 5 === 0) this.lockedUntil = now + 60 * 1000;
      if (this.wrong >= 15) {   // a new code, and the pause still holds
        this.newCode(); this.lockedUntil = now + 60 * 1000; this.ready();
        return this.send(res, 401, { error: "Too many wrong codes — the screen shows a new one" });
      }
      return this.send(res, 401, { error: "That's not the code on the screen" });
    }

    const byCode = this.authed(req), byPassword = this.signedIn(req);
    if (!byCode && !byPassword) return this.send(res, 401, { error: "Not paired", pair: true });
    if (byCode) this.touch();   // only a paired phone keeps setup open (anyone else on the Wi-Fi can't hold it open forever)

    if (url.pathname === "/api/access" && req.method === "POST") {
      const { password, current, off } = await this.body(req);
      if (!access.localAddress(req.socket.remoteAddress)) return this.send(res, 403, { error: "Only from your home network" });
      const was = passwordAccess();
      // someone who only has a signed-in browser must know the password to change it; the code on the screen needs none
      if (was && !byCode) {
        if (this.triesLockedUntil > Date.now()) return this.send(res, 429, { error: "Too many tries — wait a minute" });
        if (++this.tries >= 5) { this.tries = 0; this.triesLockedUntil = Date.now() + 60 * 1000; }
        // (403, not 401: the page is still signed in)
        if (!(await access.check(was, current))) return this.send(res, 403, { error: "The current password isn't right" });
        this.tries = 0; this.triesLockedUntil = 0;
      }
      try {
        if (off) {
          saveAccess(null);
          console.log("[OpenSky] settings password turned off");
          this.send(res, 200, { ok: true, password: false }, { "Set-Cookie": accessCookie("", 0) });
          // nothing left to keep the server open for, unless setup is showing on the screen
          if (!(this.codeUntil > Date.now()) && !this.sessions.size) setTimeout(() => this.stopServer("password turned off"), 300);
          return;
        }
        if (typeof password !== "string" || password.length < access.MIN_LENGTH || password.length > 200) return this.send(res, 400, { error: "Use at least 8 characters" });
        const next = await access.create(password);
        saveAccess(next);
        console.log("[OpenSky] settings password set");
        return this.send(res, 200, { ok: true, password: true }, { "Set-Cookie": accessCookie(access.token(next, REMEMBER_DAYS * 86400 * 1000), REMEMBER_DAYS * 86400) });
      } catch (e) { if (!e.status) throw e; return this.send(res, e.status, { error: e.message }); }
    }

    if (url.pathname === "/api/state" && req.method === "GET") {
      const settings = readJson(SETTINGS, null);
      // a damaged opensky.json: showing the example instead would let Save replace the family's settings with it
      if (!settings && fs.existsSync(SETTINGS)) return this.send(res, 409, { error: "opensky.json on the Pi has a mistake — fix it first (opensky check shows where)" });
      let presets = [];
      try { presets = fs.readdirSync(path.join(__dirname, "..", "..", "lib", "pickup-presets")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch (e) { /* none */ }
      return this.send(res, 200, {
        settings: settings || readJson(EXAMPLE, {}), secretsSet: secretPaths(readJson(SECRETS, {})), shown: shownSecrets(readJson(SECRETS, {})), presets, countries: holidays.COUNTRIES,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, service: !!process.env.INVOCATION_ID || DRY,
        addons: { music: musicInstalled() }, chores: chores.list(), meals: { saved: meals.read().saved },
        rev: revision(), access: { password: !!passwordAccess(), signedIn: byPassword && !byCode, address: `http://${this.addresses().host}:${this.port}` }
      });
    }

    if (url.pathname === "/api/save" && req.method === "POST") {
      const { settings, secrets, chores: choreSet, renames, meals: mealSet, rev } = await this.body(req);
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) return this.send(res, 400, { error: "Nothing to save" });
      if (settings.pages && !Array.isArray(settings.pages)) return this.send(res, 400, { error: "Pages must be a list" });
      if (typeof rev === "string" && rev !== revision()) return this.send(res, 409, { error: "The settings were changed somewhere else — reload this page, then make your change again" });
      const changes = secrets && typeof secrets === "object" ? Object.entries(secrets) : [];
      let cur = null;
      if (changes.length) { try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); } }
      if (fs.existsSync(SETTINGS)) fs.copyFileSync(SETTINGS, `${SETTINGS}.bak`);
      writeJson(SETTINGS, settings);
      if (cur) {
        for (const [k, v] of changes) {
          if (!SECRET_ROOTS.some((r) => k.startsWith(r)) || !/^[\w .'&()-]+(\.[\w .'&()-]+)*$/.test(k)) continue;
          if (k.split(".").some((p) => ["__proto__", "constructor", "prototype"].includes(p.trim()))) continue;   // (would change every object on the Pi)
          applySecret(cur, k, v);
        }
        writeJson(SECRETS, cur, 0o600);
      }
      // chores: a renamed person's chores, ticks and reward first, then the phone's list (when it was changed)
      try {
        for (const r of Array.isArray(renames) ? renames.slice(0, 50) : []) if (Array.isArray(r) && r[0] && r[1] && r[0] !== r[1]) chores.renamePerson(String(r[0]), String(r[1]));
        if (choreSet && typeof choreSet === "object") chores.replaceAll(choreSet);
      } catch (e) { console.error(`[OpenSky] phone setup: chores not saved (${e.message})`); }
      try { if (mealSet && Array.isArray(mealSet.saved)) meals.replaceSaved(mealSet.saved); } catch (e) { console.error(`[OpenSky] phone setup: meals not saved (${e.message})`); }
      console.log("[OpenSky] phone setup: settings saved");
      this.sendSocketNotification("OS_SETUP_SAVED", {});
      return this.send(res, 200, { ok: true, rev: revision(), secretsSet: secretPaths(readJson(SECRETS, {})), shown: shownSecrets(readJson(SECRETS, {})), chores: chores.list(), meals: { saved: meals.read().saved } });
    }

    if (url.pathname === "/api/camera/test" && req.method === "POST") {
      const { url: typed, key } = await this.body(req);
      const address = typed || (/^[a-z][a-z0-9-]{0,30}$/.test(key || "") && readJson(SECRETS, {})?.cameras?.[key]?.url);
      if (this.cameraTest) return this.send(res, 429, { error: "Still checking — wait a moment" });
      this.cameraTest = true;
      try {
        const jpeg = await camera.snapshot(address);
        return this.send(res, 200, { picture: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
      } catch (e) { return this.send(res, 400, { error: e.message }); } finally { this.cameraTest = false; }
    }

    // the address a doorbell system calls (lib/ring.js): where this Pi answers, and the camera's saved token if any.
    // Shown to a signed-in phone on purpose: it has to be copied into the doorbell system.
    if (url.pathname === "/api/camera/ring" && req.method === "POST") {
      const { key } = await this.body(req);
      const token = /^[a-z][a-z0-9-]{0,30}$/.test(key || "") ? readJson(SECRETS, {})?.cameras?.[key]?.ringToken : null;
      // the Pi's address as this phone reached it (a Pi can have several; a .local name may not work for a console)
      let ip = String(req.socket.localAddress || "").replace(/^::ffff:/, "");
      if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || ip.startsWith("127.")) ip = this.addresses().ips[0] || this.addresses().host;
      const port = Number(readJson(SETTINGS, {})?.doorbell?.port) || ring.PORT;
      return this.send(res, 200, { base: `http://${ip}:${port}/ring/`, token: ring.TOKEN.test(token || "") ? token : null });
    }

    if (url.pathname === "/api/geocode" && req.method === "GET") {
      const q = String(url.searchParams.get("q") || "").slice(0, 80);
      if (!q.trim()) return this.send(res, 200, { results: [] });
      try {
        const base = process.env.OPENSKY_GEOCODE_URL || "https://geocoding-api.open-meteo.com/v1/search";
        const r = await fetch(`${base}?name=${encodeURIComponent(q)}&count=6&language=en&format=json`, { signal: AbortSignal.timeout(10000) });
        const d = await r.json();
        return this.send(res, 200, { results: (d.results || []).map((x) => ({ name: x.name, admin1: x.admin1 || "", country: x.country || "", country_code: x.country_code || "", latitude: x.latitude, longitude: x.longitude, timezone: x.timezone || "" })) });
      } catch (e) {
        return this.send(res, 502, { error: "Couldn't look that up — is the Pi online?" });
      }
    }

    if (url.pathname === "/api/google" && req.method === "GET") {
      const g = readJson(SECRETS, {}).google || {};
      return this.send(res, 200, { clientSet: !!(g.clientId && g.clientSecret), signedIn: !!g.refreshToken, redirect: google.REDIRECT });
    }
    if (url.pathname === "/api/google/start" && req.method === "POST") {
      const { clientId, clientSecret } = await this.body(req);
      let cur;
      try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
      if (clientId || clientSecret) {
        applySecret(cur, "google", { clientId: String(clientId || "").trim(), clientSecret: String(clientSecret || "").trim() });
        writeJson(SECRETS, cur, 0o600);
      }
      const g = cur.google || {};
      if (!g.clientId || !g.clientSecret) return this.send(res, 400, { error: "Paste the Client ID and Client secret first" });
      try { this.googlePending = google.authUrl(g.clientId); } catch (e) { return this.send(res, e.status || 400, { error: e.message }); }
      return this.send(res, 200, { url: this.googlePending.url });
    }
    if (url.pathname === "/api/google/finish" && req.method === "POST") {
      const { address } = await this.body(req);
      let cur;
      try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
      const g = cur.google || {};
      try {
        const { refreshToken } = await google.finishSignIn(address, this.googlePending, g.clientId, g.clientSecret);
        applySecret(cur, "google", { refreshToken });
        writeJson(SECRETS, cur, 0o600);
        this.googlePending = null;
        console.log("[OpenSky] phone setup: signed in to Google Calendar");
        return this.send(res, 200, { calendars: await google.listCalendars() });
      } catch (e) { return this.send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message }); }
    }
    if (url.pathname === "/api/outlook" && req.method === "GET") {
      const o = readJson(SECRETS, {}).outlook || {};
      return this.send(res, 200, { signedIn: !!o.refreshToken, clientId: o.clientId || "" });
    }
    if (url.pathname === "/api/outlook/start" && req.method === "POST") {
      const { clientId, tenant } = await this.body(req);
      try {
        this.outlookPending = await outlook.startSignIn(String(clientId || readJson(SECRETS, {}).outlook?.clientId || ""), tenant);
        return this.send(res, 200, { code: this.outlookPending.userCode, link: this.outlookPending.verificationUri, expiresIn: this.outlookPending.expiresIn, interval: this.outlookPending.interval });
      } catch (e) { return this.send(res, e.status || 400, { error: e.message }); }
    }
    if (url.pathname === "/api/outlook/poll" && req.method === "POST") {
      try {
        const r = await outlook.pollSignIn(this.outlookPending);
        if (r.waiting) return this.send(res, 200, { waiting: true });
        this.outlookPending = null;
        return this.send(res, 200, { calendars: await outlook.listCalendars() });
      } catch (e) { return this.send(res, e.status || 400, { error: e.message }); }
    }
    if (url.pathname === "/api/outlook/calendars" && req.method === "GET") {
      try { return this.send(res, 200, { calendars: await outlook.listCalendars() }); }
      catch (e) { return this.send(res, e.status || 502, { error: e.message }); }
    }
    if (url.pathname === "/api/google/calendars" && req.method === "GET") {
      try { return this.send(res, 200, { calendars: await google.listCalendars() }); }
      catch (e) { return this.send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message }); }
    }

    if (url.pathname.startsWith("/api/photos")) {
      const P = readJson(SETTINGS, {}).photos || {};
      if (url.pathname === "/api/photos" && req.method === "GET") {
        return this.send(res, 200, { folder: P.folder || "~/Pictures", photos: photos.listFolder(P).map(({ id, name, size }) => ({ id, name, size })) });
      }
      if (url.pathname === "/api/photos" && req.method === "POST") {
        try {
          const saved = photos.savePhoto(P, url.searchParams.get("name"), await this.rawBody(req, photos.MAX_UPLOAD));
          console.log("[OpenSky] phone setup: a photo was added");
          return this.send(res, 200, { ok: true, photo: saved });
        } catch (e) { if (!e.status) console.error(`[OpenSky] setup: photo not saved: ${e.message}`); return this.send(res, e.status || 500, { error: e.status ? e.message : "Couldn't save that photo on the Pi" }); }
      }
      if (url.pathname === "/api/photos/delete" && req.method === "POST") {
        const { id } = await this.body(req);
        try { photos.deletePhoto(P, String(id || "")); } catch (e) { return this.send(res, e.status || 500, { error: e.status ? e.message : "Couldn't delete that photo" }); }
        console.log("[OpenSky] phone setup: a photo was deleted");
        return this.send(res, 200, { ok: true });
      }
      const m = url.pathname.match(/^\/api\/photos\/([0-9a-f]{20})$/);
      if (m && req.method === "GET") {
        const p = photos.findInFolder(P, m[1]);
        if (!p) return this.send(res, 404, { error: "Not found" });
        const ext = path.extname(p.file).toLowerCase();
        return this.send(res, 200, await fs.promises.readFile(p.file), { "Content-Type": ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg", "Cache-Control": "private, max-age=300" });
      }
    }

    if (url.pathname === "/api/backup" && req.method === "GET") {
      const withSecrets = url.searchParams.get("secrets") === "1";
      console.log(`[OpenSky] phone setup: backup downloaded${withSecrets ? " (with passwords)" : ""}`);
      const n = new Date(), day = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
      return this.send(res, 200, JSON.stringify(backup.make(withSecrets), null, 2), { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="opensky-backup-${day}.json"` });
    }

    if (url.pathname === "/api/restore" && req.method === "POST") {
      const { backup: b } = await this.body(req, 20 * 1024 * 1024);
      try { return this.send(res, 200, { ok: true, restored: this.restoreBackup(b) }); }
      catch (e) { return this.send(res, e.status || 500, { error: e.message }); }
    }

    if (url.pathname === "/api/dropbox" && req.method === "GET") {
      const d = readJson(SECRETS, {}).dropbox || {};
      return this.send(res, 200, { connected: dropbox.connected(), appKey: d.appKey || "" });   // (an App key is a name, not a password)
    }
    if (url.pathname.startsWith("/api/dropbox/")) {
      const what = `${req.method} ${url.pathname.slice("/api/dropbox/".length)}`;
      try {
        if (what === "POST start") {
          secretsForChange();   // a damaged secrets.json is said now, not after the trip to Dropbox
          this.dropboxPending = dropbox.startSignIn((await this.body(req)).appKey);
          return this.send(res, 200, { url: this.dropboxPending.url });
        }
        if (what === "POST finish") {
          await dropbox.finishSignIn((await this.body(req)).code, this.dropboxPending);
          this.dropboxPending = null;
          console.log("[OpenSky] phone setup: Dropbox connected");
          return this.send(res, 200, { ok: true });
        }
        if (what === "POST disconnect") {
          await dropbox.disconnect();
          console.log("[OpenSky] phone setup: Dropbox disconnected");
          return this.send(res, 200, { ok: true });
        }
        if (what === "GET backups") return this.send(res, 200, { backups: await backup.listDropbox() });
        if (what === "POST restore") return this.send(res, 200, { ok: true, restored: this.restoreBackup(await backup.readDropbox((await this.body(req)).name)) });
      } catch (e) {
        // (never 401: that means "pair again" to the phone page)
        return this.send(res, e.status && e.status !== 401 ? e.status : 502, { error: e.message });
      }
    }

    // the Music page's other speakers: every media player Home Assistant has (address + token from secrets.json)
    if (url.pathname === "/api/music/speakers" && req.method === "GET") {
      try { return this.send(res, 200, { speakers: await music.listSpeakers() }); }
      catch (e) { return this.send(res, 502, { error: e.message }); }
    }

    // automatic backups: where they can go, how the last one went, and "back up now"
    if (url.pathname === "/api/backup/places" && req.method === "GET") {
      return this.send(res, 200, { places: backup.destinations(), status: backup.status() });
    }
    if (url.pathname === "/api/backup/run" && req.method === "POST") {
      const st = await backup.run();
      return this.send(res, st.ok ? 200 : 400, st.ok ? { ok: true, status: st } : { error: st.error, status: st });
    }

    if (url.pathname === "/api/done" && req.method === "POST") {
      this.send(res, 200, { ok: true, restarting: !!process.env.INVOCATION_ID && !DRY });
      setTimeout(() => {
        this.stopServer("setup finished");
        if (DRY) return console.log("[OpenSky] phone setup: restart (dry run — nothing done)");
        if (process.env.INVOCATION_ID) {
          const restart = () => execFile("systemctl", ["--user", "--no-block", "restart", "opensky-calendar.service", "opensky.service"], () => {});
          // the Music add-on's speakers first, and only what changed (a new name; AirPlay / Spotify switched on or off)
          const m = musicInstalled();
          if (m.airplay || m.spotify) execFile(path.join(__dirname, "..", "..", "tools", "addons", "music.sh"), ["apply"], { timeout: 30000 }, restart);
          else restart();
        }
      }, 300);
      return;
    }
    return this.send(res, 404, { error: "Not found" });
  }
});
