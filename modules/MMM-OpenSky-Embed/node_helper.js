/* MMM-OpenSky-Embed node helper — hands each embed page its web address, and checks PINs.
 * A page's address comes from opensky.json (embeds.<key>.url, passed in by the page) or, for private ones,
 * from secrets.json → embeds.<key>.url. A page with a PIN (secrets.json → embeds.<key>.pin, 4–8 digits) only
 * gets its address after the right PIN, every time; 5 wrong PINs in a row → a 30-second pause.
 *   OS_EMBED_INIT {key, url?} → OS_EMBED_OPEN {key, url} | OS_EMBED_LOCKED {key} | OS_EMBED_ERROR {key, message}
 *   OS_EMBED_UNLOCK {key, pin} → OS_EMBED_OPEN {key, url} | OS_EMBED_DENIED {key, wait?, error?}
 * The Browser page ({browser: true}) opens only once its safety rules are in place (lib/browser-guard.js):
 *   OS_BROWSER_STAR {key, url, title} / OS_BROWSER_UNSTAR {key, url} → OS_BROWSER_MARKS {key, bookmarks}
 *   OS_BROWSER_ADBLOCK {key, on} → OS_BROWSER_ADBLOCK {key, on}
 *   OS_BROWSER_WHY {key, host} → OS_BROWSER_WHY {key, why}      OS_BROWSER_CLEAR {key} → OS_BROWSER_CLEARED {key, ok}
 */
const NodeHelper = require("node_helper");
const path = require("path");
const crypto = require("crypto");
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));
const guard = require(path.join(global.root_path, "modules", "opensky-lib", "browser-guard.js"));
const bookmarks = require(path.join(global.root_path, "modules", "opensky-lib", "bookmarks.js"));

const MAX_TRIES = 5, PAUSE_S = 30;

module.exports = NodeHelper.create({
  start() {
    this.publicUrls = new Map();
    this.tries = new Map();   // key → { wrong, until }
    this.browsers = new Set();   // keys that opened as the Browser page
    guard.watch(require("electron"));   // now, before the screen's window exists
  },

  pin(key) {
    const p = secret(`embeds.${key}.pin`);
    return p != null && /^\d{4,8}$/.test(String(p)) ? String(p) : null;
  },

  url(key) { return secret(`embeds.${key}.url`) || this.publicUrls.get(key) || null; },

  async openBrowser(key) {
    try {
      await guard.setup();
      this.browsers.add(key);
      this.sendSocketNotification("OS_EMBED_OPEN", { key, url: "", bookmarks: bookmarks.list(), adBlock: bookmarks.adBlock() });
    } catch (e) {
      console.error(`[OpenSky] Browser: not opened, its safety rules couldn't be set up (${e.message})`);
      this.sendSocketNotification("OS_EMBED_ERROR", { key, message: "The browser couldn't start safely. Restart the screen and try again." });
    }
  },

  // only for a Browser page that is open (so never before its PIN)
  async browser(n, key, p) {
    if (!this.browsers.has(key)) return;
    const rules = await guard.setup();
    if (n === "OS_BROWSER_STAR") this.sendSocketNotification("OS_BROWSER_MARKS", { key, bookmarks: bookmarks.add(String(p.url || ""), p.title) });
    else if (n === "OS_BROWSER_UNSTAR") this.sendSocketNotification("OS_BROWSER_MARKS", { key, bookmarks: bookmarks.remove(String(p.url || "")) });
    else if (n === "OS_BROWSER_WHY") this.sendSocketNotification("OS_BROWSER_WHY", { key, why: rules.why(String(p.host || "")) });
    else if (n === "OS_BROWSER_ADBLOCK") this.sendSocketNotification("OS_BROWSER_ADBLOCK", { key, on: rules.setAdBlock(p.on === true) });
    else if (n === "OS_BROWSER_CLEAR") {
      const ok = await rules.clear().then(() => true, () => false);
      this.sendSocketNotification("OS_BROWSER_CLEARED", { key, ok });
    }
  },

  socketNotificationReceived(n, p) {
    if (!p || !p.key) return;
    const key = String(p.key);
    if (n.startsWith("OS_BROWSER_")) return this.browser(n, key, p).catch((e) => console.error(`[OpenSky] Browser: ${e.message}`));
    if (n === "OS_EMBED_INIT") {
      if (p.url) this.publicUrls.set(key, String(p.url));
      if (this.pin(key)) return this.sendSocketNotification("OS_EMBED_LOCKED", { key });
      if (p.browser) return this.openBrowser(key);
      const url = this.url(key);
      if (!url) return this.sendSocketNotification("OS_EMBED_ERROR", { key, message: `No web address for "${key}" yet — add embeds.${key}.url to opensky.json (or secrets.json)` });
      return this.sendSocketNotification("OS_EMBED_OPEN", { key, url });
    }
    if (n === "OS_EMBED_UNLOCK") {
      const pin = this.pin(key), t = this.tries.get(key) || { wrong: 0, until: 0 };
      if (!pin) return this.sendSocketNotification("OS_EMBED_DENIED", { key, error: "No PIN is set for this page (secrets.json)" });
      const now = Date.now();
      if (t.until > now) return this.sendSocketNotification("OS_EMBED_DENIED", { key, wait: Math.ceil((t.until - now) / 1000) });
      const given = Buffer.from(String(p.pin || "")), want = Buffer.from(pin);
      if (given.length === want.length && crypto.timingSafeEqual(given, want)) {
        this.tries.delete(key);
        if (p.browser) return this.openBrowser(key);
        const url = this.url(key);
        if (!url) return this.sendSocketNotification("OS_EMBED_DENIED", { key, error: `No web address for "${key}" — add embeds.${key}.url to secrets.json` });
        return this.sendSocketNotification("OS_EMBED_OPEN", { key, url });
      }
      t.wrong += 1;
      if (t.wrong >= MAX_TRIES) { t.wrong = 0; t.until = now + PAUSE_S * 1000; }
      this.tries.set(key, t);
      return this.sendSocketNotification("OS_EMBED_DENIED", { key, wait: t.until > now ? PAUSE_S : 0 });
    }
  }
});
