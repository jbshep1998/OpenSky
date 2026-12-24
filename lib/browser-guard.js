/* The Browser page's safety rules (main process; used by MMM-OpenSky-Embed's node helper).
 *
 * Websites get their own session (PARTITION), apart from the screen's and from the other web pages. In it:
 *   - everything goes through a small filtering proxy on this Pi, which looks each name up itself and connects only
 *     to public internet addresses: never this Pi, the router or anything else at home (also through redirects,
 *     WebSockets, or a name that points at a home address)
 *   - only encrypted connections (https on port 443); http:// is turned into https://
 *   - a certificate that doesn't check out is refused (MagicMirror accepts every certificate — see electron.js;
 *     refusing it here, before that, keeps the browser out of its reach)
 *   - no camera, microphone, location, notifications, downloads, new windows, file picker or other apps
 *   - ads are let through (many sites refuse to show a page without them); a switch on the screen blocks known ad
 *     and tracker addresses
 * If any of this can't be set up, the page doesn't open.
 */
const http = require("http");
const https = require("https");
const net = require("net");
const dns = require("dns");
const fs = require("fs");
const os = require("os");
const path = require("path");

const bookmarks = require("./bookmarks.js");

const PARTITION = "persist:opensky-browser";

/* ---------------- which addresses are on the public internet ---------------- */
const notPublic = new net.BlockList();
[["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]]
  .forEach(([a, n]) => notPublic.addSubnet(a, n, "ipv4"));
const v6Global = new net.BlockList();
v6Global.addSubnet("2000::", 3, "ipv6");
const v6Special = new net.BlockList();   // inside 2000::/3, but can lead back to a home address or nowhere
[["2001::", 32], ["2001:db8::", 32], ["2002::", 16]].forEach(([a, n]) => v6Special.addSubnet(a, n, "ipv6"));

/** This Pi's own addresses, and its home IPv6 networks (devices there have public-looking addresses). */
function homeNetworks(interfaces = os.networkInterfaces()) {
  const list = new net.BlockList();
  for (const i of Object.values(interfaces).flat()) {
    if (!i || i.internal) continue;
    const address = i.address.split("%")[0];
    if (i.family === "IPv4" || i.family === 4) list.addAddress(address, "ipv4");
    else list.addSubnet(address, 64, "ipv6");
  }
  return list;
}

function isPublicAddress(ip, home = homeNetworks()) {
  const family = net.isIP(ip);
  if (family === 4) return !notPublic.check(ip, "ipv4") && !home.check(ip, "ipv4");
  if (family === 6) return v6Global.check(ip, "ipv6") && !v6Special.check(ip, "ipv6") && !home.check(ip, "ipv6");
  return false;
}

/* ---------------- ads ---------------- */
// enough to be useful before (or without) the full list
const BUILT_IN_ADS = ["doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com",
  "amazon-adsystem.com", "adnxs.com", "taboola.com", "outbrain.com", "criteo.com", "criteo.net", "pubmatic.com",
  "rubiconproject.com", "openx.net", "adsrvr.org", "moatads.com", "scorecardresearch.com", "popads.net", "popcash.net"];
const LIST_URL = "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts";   // MIT
const LIST_DAYS = 7;

function parseHosts(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const m = line.match(/^0\.0\.0\.0\s+([a-z0-9_.-]+\.[a-z0-9-]+)\s*(#.*)?$/i);
    if (m && m[1] !== "0.0.0.0") out.push(m[1].toLowerCase());
  }
  return out;
}

function createAdList() {
  let hosts = new Set(BUILT_IN_ADS);
  return {
    enabled: true,
    add(list) { list.forEach((h) => hosts.add(h)); },
    has(host) {
      if (!this.enabled) return false;
      const parts = String(host).toLowerCase().replace(/\.$/, "").split(".");
      for (let i = 0; i < parts.length - 1; i++) if (hosts.has(parts.slice(i).join("."))) return true;
      return false;
    }
  };
}

/** The full list: the copy kept on the Pi, fetched again once a week. Failing to fetch keeps what there is. */
function loadAdList(ads, file) {
  let age = Infinity;
  try { age = Date.now() - fs.statSync(file).mtimeMs; ads.add(parseHosts(fs.readFileSync(file, "utf8"))); } catch (e) { /* not there yet */ }
  if (age < LIST_DAYS * 86400000 || process.env.OPENSKY_DRY_RUN === "1") return;
  https.get(LIST_URL, { timeout: 30000 }, (res) => {
    if (res.statusCode !== 200) return res.resume();
    let text = "";
    res.setEncoding("utf8");
    res.on("data", (d) => { text += d; if (text.length > 20e6) res.destroy(); });
    res.on("end", () => {
      const list = parseHosts(text);
      if (list.length < 1000) return;   // not the list
      ads.add(list);
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); } catch (e) { /* next time */ }
    });
  }).on("error", () => {}).on("timeout", function () { this.destroy(); });
}

/* ---------------- the filtering proxy ---------------- */
/** A CONNECT-only proxy. `reasons` remembers why a name was refused, for the message on the screen.
 *  `testHosts` (tests only): name → {address, port}, treated as a public website. */
function createProxy({ ads = createAdList(), testHosts = new Map(), lookup = dns.promises.lookup } = {}) {
  const reasons = new Map();
  const sockets = new Set();
  const note = (host, why) => { reasons.delete(host); reasons.set(host, why); if (reasons.size > 200) reasons.delete(reasons.keys().next().value); };
  const server = http.createServer((req, res) => { res.writeHead(403); res.end(); });   // plain http never leaves

  server.on("connect", async (req, client, head) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    const refuse = (host, why) => { if (host) note(host, why); client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"); };
    const m = String(req.url).match(/^(\[[0-9a-f:.]+\]|[^:/\[\]]+):(\d+)$/i);
    if (!m) return refuse(null);
    const host = m[1].replace(/^\[|\]$/g, "").toLowerCase(), port = Number(m[2]);
    if (port !== 443) return refuse(host, "nohttps");
    if (ads.has(host)) return refuse(host, "ad");
    let targets;
    try {
      const test = testHosts.get(host);
      if (test) targets = [test];
      else {
        const found = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
        const home = homeNetworks();
        if (!found.length) return refuse(host, "unreachable");
        // one home address among them is enough to refuse the name
        if (found.some((a) => !isPublicAddress(a.address, home))) return refuse(host, "private");
        targets = found.map((a) => ({ address: a.address, port }));
      }
    } catch (e) { return refuse(host, "unreachable"); }
    // connect to the very address that was checked (not the name again, which could answer differently)
    const tryNext = (i) => {
      if (client.destroyed) return;
      if (i >= targets.length) return refuse(host, "nohttps");
      const upstream = net.connect({ host: targets[i].address, port: targets[i].port });
      sockets.add(upstream);
      upstream.setTimeout(10000, () => upstream.destroy(new Error("timeout")));
      const failed = () => { sockets.delete(upstream); tryNext(i + 1); };
      upstream.once("error", failed);
      upstream.once("connect", () => {
        upstream.removeListener("error", failed);
        upstream.setTimeout(0);
        upstream.on("error", () => client.destroy());
        upstream.on("close", () => { sockets.delete(upstream); client.destroy(); });
        client.on("close", () => upstream.destroy());
        if (reasons.get(host) !== "cert") reasons.delete(host);   // (a certificate is judged after this)
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length) upstream.write(head);
        client.pipe(upstream);
        upstream.pipe(client);
      });
    };
    tryNext(0);
  });

  return {
    server,
    why: (host) => reasons.get(String(host).toLowerCase()) || null,
    note,
    listen: () => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve(server.address().port));
    }),
    close: () => { sockets.forEach((s) => s.destroy()); server.close(); }
  };
}

/* ---------------- Electron ---------------- */
/** Electron's name for itself without the app's and Electron's own parts: the Chrome it is built on. */
const plainUserAgent = (ua) => String(ua).replace(/ (?!(?:Mozilla|AppleWebKit|Chrome|Safari)\/)[\w@.-]+\/\S+/g, "");

function testSetup() {
  const hosts = new Map();
  if (process.env.OPENSKY_DRY_RUN !== "1") return { hosts, cert: null };
  for (const pair of String(process.env.OPENSKY_BROWSER_TEST_HOSTS || "").split(",")) {
    const m = pair.match(/^([^=]+)=([^:]+):(\d+)$/);
    if (m) hosts.set(m[1], { address: m[2], port: Number(m[3]) });
  }
  return { hosts, cert: process.env.OPENSKY_BROWSER_TEST_CERT || null };
}

let watching = null, ready = null;

/** Call once, early: the rules for every page that opens in the browser's session. */
function watch(electron) {
  if (watching || !electron || !electron.app) return;
  watching = electron;
  electron.app.on("web-contents-created", (e, contents) => {
    // the screen's own window: whatever it asks for, a browser view gets no powers
    contents.on("will-attach-webview", (ev, prefs, params) => {
      if (params.partition !== PARTITION) return;
      delete prefs.preload;
      Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true,
        webSecurity: true, allowRunningInsecureContent: false, disableDialogs: true, navigateOnDragDrop: false });
    });
    if (contents.getType() === "webview") guardView(electron, contents);
  });
}

const WEB = /^(https?:|about:blank$|data:|blob:)/i;

function guardView(electron, contents) {
  if (contents.session !== electron.session.fromPartition(PARTITION)) return;
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");   // WebRTC would go around the proxy
  let touched = 0;
  contents.on("input-event", (e, input) => { if (/^(mouseDown|touchStart|gestureTap|rawKeyDown|keyDown)$/.test(input.type)) touched = Date.now(); });
  // no new windows; a link meant for one opens here instead — only right after a tap, never by itself
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && Date.now() - touched < 2000) { touched = 0; setImmediate(() => contents.loadURL(url).catch(() => {})); }
    return { action: "deny" };
  });
  const stay = (ev) => { if (!WEB.test(ev.url)) ev.preventDefault(); };
  contents.on("will-frame-navigate", stay);
  contents.on("will-redirect", stay);
  // a website's "choose a file" button would open this Pi's files: keep the dialog from ever showing
  try {
    contents.debugger.attach("1.3");
    contents.debugger.sendCommand("Page.enable")
      .then(() => contents.debugger.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true })).catch(() => {});
  } catch (e) { console.error("[OpenSky] Browser: couldn't switch off the file picker"); }
}

/** Set the session up (once). Resolves with { why(host), clear() }; rejects when it can't be made safe. */
function setup({ cacheDir } = {}) {
  if (ready) return ready;
  ready = (async () => {
    const electron = watching;
    if (!electron) throw new Error("The browser needs OpenSky's own screen");
    await electron.app.whenReady();
    const ses = electron.session.fromPartition(PARTITION);
    const { hosts, cert } = testSetup();
    const ads = createAdList();
    ads.enabled = bookmarks.adBlock();
    loadAdList(ads, path.join(cacheDir || path.join(os.homedir(), ".cache", "opensky"), "adblock-hosts.txt"));
    const proxy = createProxy({ ads, testHosts: hosts });
    const port = await proxy.listen();
    ses.setUserAgent(plainUserAgent(ses.getUserAgent()));
    // <-loopback>: send this Pi's own addresses to the proxy too (which refuses them), instead of going direct
    await ses.setProxy({ mode: "fixed_servers", proxyRules: `http://127.0.0.1:${port}`, proxyBypassRules: "<-loopback>" });
    // -3 = Chromium's own result (good certificates only), -2 = refused outright: never reaches "certificate-error"
    ses.setCertificateVerifyProc((request, done) => {
      if (cert && request.certificate.fingerprint === cert) return done(0);
      if (request.errorCode === 0) return done(-3);
      proxy.note(request.hostname, "cert");
      done(-2);
    });
    ses.setPermissionRequestHandler((wc, permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.on("will-download", (e) => e.preventDefault());
    ses.webRequest.onBeforeRequest((details, done) => {
      const url = details.url;
      if (/^(http|ws):/i.test(url)) return done({ redirectURL: url.replace(/^http:/i, "https:").replace(/^ws:/i, "wss:") });
      done({ cancel: !/^(https|wss|data|blob|about|devtools|chrome-extension):/i.test(url) });
    });
    return {
      why: (host) => proxy.why(host),
      setAdBlock: (on) => { ads.enabled = bookmarks.setAdBlock(on); return ads.enabled; },
      clear: async () => { await ses.clearStorageData(); await ses.clearCache(); await ses.clearAuthCache(); }
    };
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

module.exports = { PARTITION, isPublicAddress, plainUserAgent, homeNetworks, parseHosts, createAdList, createProxy, watch, setup };
