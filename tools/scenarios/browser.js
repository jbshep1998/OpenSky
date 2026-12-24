// The Browser page (MMM-OpenSky-Embed with "browser": true) on the real screen app, against LOCAL fixtures only:
// an https "recipes" site (trusted via a test certificate fingerprint), an https site with an untrusted certificate,
// and a loopback canary. Checks: start screen + bookmarks, the address box, http→https, the star, the certificate
// gate (the most important check), the proxy's loopback/private rules seen from inside the page, the page's powers,
// the idle / Keep open / doorbell / sleep rules, and the PIN lock.
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const https = require("https");
const { execSync } = require("child_process");

const OUT = path.join(__dirname, "..", "out");
fs.mkdirSync(OUT, { recursive: true });
const BOOKMARKS = path.join(OUT, "browser-bookmarks.test.json");
fs.rmSync(BOOKMARKS, { force: true });
const DOWNLOAD_NAME = "dl-test-browser.txt";

// fresh throwaway certificates (never committed): one trusted by the test, one that is not
const CERTS = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-browser-certs-"));
function makeCert(name, host) {
  const key = path.join(CERTS, `${name}.key`), crt = path.join(CERTS, `${name}.crt`);
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${key}" -out "${crt}" -days 2 -subj "/CN=${host}" -addext "subjectAltName=DNS:${host}"`, { stdio: "ignore" });
  const fp = execSync(`openssl x509 -in "${crt}" -outform DER | openssl dgst -sha256 -binary | base64 -w0`).toString().trim();
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt), fingerprint: `sha256/${fp}` };
}
const RECIPES = makeCert("recipes", "recipes.test");
const BAD = makeCert("badcert", "badcert.test");
const RECIPES_PORT = 8097, BAD_PORT = 8098, CANARY_PORT = 8096;

const ENV = {
  OPENSKY_BOOKMARKS: BOOKMARKS,
  OPENSKY_BROWSER_TEST_HOSTS: `recipes.test=127.0.0.1:${RECIPES_PORT},badcert.test=127.0.0.1:${BAD_PORT}`,
  OPENSKY_BROWSER_TEST_CERT: RECIPES.fingerprint
};

const PATCH_SETTINGS = (s) => {
  s.embeds = s.embeds || {};
  s.embeds.browser = { title: "Browser", browser: true };
  s.embeds.browserlock = { title: "Private browser", browser: true };
  s.pages = [...s.pages.filter((p) => p !== "browser" && p !== "browserlock"), "browser", "browserlock"];
};
const PATCH_SECRETS = (s) => {
  s.embeds = s.embeds || {};
  s.embeds.browserlock = { pin: "1357" };
};

const RECIPES_HTML = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>
<h1 id="hello">Test recipes</h1><input id="box" type="text"><a id="dl" href="/dl" download="${DOWNLOAD_NAME}">download</a></body></html>`;

const run = async (page, h, app) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 40) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  const R_ = (key) => `.opensky-embed-${key} .oe-root`;
  const B = R_("browser"), L = R_("browserlock");
  const viewUrl = (sel = B) => page.evaluate((s) => { const v = document.querySelector(s + " webview"); return v ? v.getURL() : null; }, sel);
  const inView = (js, sel = B) => page.evaluate(([s, j]) => { const v = document.querySelector(s + " webview"); return v ? v.executeJavaScript(j).catch((e) => "ERR " + e.message) : null; }, [sel, js]);
  const viewCount = (sel = B) => page.evaluate((s) => document.querySelectorAll(s + " webview").length, sel);
  const sidebar = `MM.getModules().withClass("MMM-OpenSky-Sidebar")[0]`;
  const ADDR = `${B} .ob-address`;
  const typeAddress = async (text) => {
    await h.tap(ADDR); await h.sleep(150);
    await page.evaluate((s) => { document.querySelector(s).select(); }, ADDR);
    await page.keyboard.type(text, { delay: 15 });
    await page.keyboard.press("Enter");
  };
  const failText = () => page.evaluate((s) => { const f = document.querySelector(s + " .ob-fail"); return f && !f.hidden ? f.querySelector(".oe-sub").textContent : ""; }, B);
  const marksFile = () => { try { return JSON.parse(fs.readFileSync(BOOKMARKS, "utf8")).bookmarks; } catch (e) { return null; } };
  const shotGrim = (name) => { try { execSync(`WAYLAND_DISPLAY=wayland-0 XDG_RUNTIME_DIR=${process.env.XDG_RUNTIME_DIR || "/run/user/" + process.getuid()} grim -o HEADLESS-1 "${path.join(OUT, name)}"`, { stdio: "ignore" }); return true; } catch (e) { return false; } };

  // ---- fixture servers: a recipes site (trusted), a site with an untrusted certificate, and a loopback canary
  let recipesHits = 0, badHits = 0, canaryHits = 0, downloadHits = 0;
  const handler = (name) => (req, res) => {
    if (name === "recipes") recipesHits++; else badHits++;
    if (req.url === "/dl") { downloadHits++; res.writeHead(200, { "content-type": "text/plain", "content-disposition": `attachment; filename="${DOWNLOAD_NAME}"` }); return res.end("downloaded\n"); }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(name === "recipes" ? RECIPES_HTML("Test recipes") : "<!doctype html><title>Bad certificate site</title><p>should never be seen</p>");
  };
  const recipes = https.createServer({ key: RECIPES.key, cert: RECIPES.cert }, handler("recipes"));
  const bad = https.createServer({ key: BAD.key, cert: BAD.cert }, handler("bad"));
  const canary = http.createServer((req, res) => { canaryHits++; res.writeHead(200, { "content-type": "image/png" }); res.end("x"); });
  const listen = (s, p) => new Promise((resolve, reject) => { s.once("error", reject); s.listen(p, "127.0.0.1", resolve); });
  let servers = [];
  try {
    await listen(recipes, RECIPES_PORT); await listen(bad, BAD_PORT); await listen(canary, CANARY_PORT);
    servers = [recipes, bad, canary];

    // ---- the start screen
    await h.tap(".os-page-browser");
    await until(async () => page.evaluate((s) => !!document.querySelector(s + " .ob-start") && !document.querySelector(s + " .ob-start").hidden, B));
    const head = await page.evaluate((s) => ({ head: document.querySelector(s + " .ob-head")?.textContent, empty: !!document.querySelector(s + " .ob-empty"), addr: document.querySelector(s + " .ob-address")?.placeholder }), B);
    ok("1 the Browser page opens with the bookmarks start screen", head.head === "Bookmarks" && head.empty && /Search or type an address/.test(head.addr || ""), head);
    ok("1b the screen has no web page loaded yet", !(await viewCount()));
    const adsStart = await page.evaluate((s) => document.querySelector(s + " .ob-ads")?.textContent, B);
    ok("1c the start screen shows \"Block ads: off\" (ads are allowed by default)", adsStart === "Block ads: off", adsStart);
    shotGrim("browser-start.png");
    await h.shot("browser-start");

    // ---- address box: an http address is typed, ends up on https
    await typeAddress("http://recipes.test");
    const loaded = await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", 60);
    ok("2 typing http://recipes.test in the address box loads the site", loaded && (await viewUrl()) === "https://recipes.test/", await viewUrl());
    const addrNow = await page.evaluate((s) => document.querySelector(s).value, ADDR);
    ok("2b the address box shows https://recipes.test (http was upgraded)", /^https:\/\/recipes\.test/.test(addrNow), addrNow);
    await h.sleep(400);
    shotGrim("browser-page.png");
    await h.shot("browser-page");

    // ---- bookmarks: the star saves it, it shows on the start screen, it's in the file, remove works
    await h.tap(`${B} .ob-star`);
    await until(async () => (marksFile() || []).length === 1, 20);
    const saved = marksFile();
    ok("3 the star saves the page to the bookmarks file", saved && saved.length === 1 && saved[0].url === "https://recipes.test/" && saved[0].title === "Test recipes", saved);
    await h.tap(`${B} .ob-home`);
    await until(async () => page.evaluate((s) => !!document.querySelector(s + " .ob-mark"), B), 20);
    const card = await page.evaluate((s) => ({ title: document.querySelector(s + " .ob-mark b")?.textContent, site: document.querySelector(s + " .ob-mark span")?.textContent }), B);
    ok("3b the bookmark shows on the start screen (title and site)", card.title === "Test recipes" && card.site === "recipes.test", card);
    ok("3c going Home closes the page", !(await viewCount()));
    await h.tap(`${B} .ob-remove`);
    await until(async () => (marksFile() || []).length === 0, 20);
    await h.sleep(300);
    ok("3d remove deletes it from the file and the screen", (marksFile() || []).length === 0 && await page.evaluate((s) => !document.querySelector(s + " .ob-mark") && !!document.querySelector(s + " .ob-empty"), B));

    // ---- the ad switch on the start screen: off → on → off, saved in the file each time
    const adsText = () => page.evaluate((s) => document.querySelector(s + " .ob-ads")?.textContent, B);
    const adsFlag = () => { try { return JSON.parse(fs.readFileSync(BOOKMARKS, "utf8")).adBlock; } catch (e) { return undefined; } };
    await h.tap(`${B} .ob-ads`);
    await until(async () => (await adsText()) === "Block ads: on", 20);
    await until(async () => adsFlag() === true, 20);
    ok("3e tapping the button turns blocking on, and the file has adBlock true", (await adsText()) === "Block ads: on" && adsFlag() === true, { text: await adsText(), file: adsFlag() });
    await h.tap(`${B} .ob-ads`);
    await until(async () => (await adsText()) === "Block ads: off", 20);
    await until(async () => adsFlag() === false, 20);
    ok("3f tapping again turns blocking off, and the file has adBlock false", (await adsText()) === "Block ads: off" && adsFlag() === false, { text: await adsText(), file: adsFlag() });

    // ---- the certificate gate: an untrusted certificate is REFUSED (most important)
    await typeAddress("badcert.test");
    const refusedMsg = await until(async () => /couldn't prove who it is/.test(await failText()), 60);
    await h.sleep(800);
    ok("4 badcert.test is REFUSED and the certificate message is shown", refusedMsg && /couldn't prove who it is/.test(await failText()), await failText());
    ok("4b the untrusted site's own page was never shown (no TLS, no request reached it)", badHits === 0 && !(await inView("document.getElementById('x')?.textContent || 'none'")).includes("should never"), { badHits });
    await h.shot("browser-badcert");
    // back to the trusted site (the refused one doesn't stick)
    await typeAddress("recipes.test");
    await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", 60);
    ok("4c the trusted site still loads after the refusal", (await inView("document.getElementById('hello')?.textContent")) === "Test recipes");
    const pageAgent = await inView("navigator.userAgent");
    ok("4d inside the page, navigator.userAgent has Chrome/ and no Electron or magicmirror", typeof pageAgent === "string" && pageAgent.includes("Chrome/") && !/Electron/.test(pageAgent) && !/magicmirror/i.test(pageAgent), pageAgent);

    // ---- what a page can reach from inside: loopback, this Pi, the local fixture server — all must fail
    const NET = `(async () => {
      const f = (u) => fetch(u, { mode: "no-cors", cache: "no-store" }).then(() => "LOADED", () => "blocked");
      const img = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r("LOADED"); i.onerror = () => r("blocked"); i.src = u; setTimeout(() => r("timeout"), 5000); });
      const ws = (u) => new Promise((r) => { try { const w = new WebSocket(u); w.onopen = () => { w.close(); r("LOADED"); }; w.onerror = () => r("blocked"); w.onclose = () => r("blocked"); setTimeout(() => r("timeout"), 5000); } catch (e) { r("blocked"); } });
      return {
        fetchLocalhost8083: await f("http://localhost:8083/modules/opensky-fixtures/embed.html"),
        fetch127_8083: await f("http://127.0.0.1:8083/modules/opensky-fixtures/embed.html"),
        fetchHttps127: await f("https://127.0.0.1/"),
        fetchHttps127_8083: await f("https://127.0.0.1:8083/"),
        fetchCanary: await f("http://127.0.0.1:${CANARY_PORT}/hit"),
        imgLocalhost8083: await img("http://localhost:8083/modules/opensky-fixtures/embed.html"),
        imgCanary: await img("http://127.0.0.1:${CANARY_PORT}/hit.png"),
        wsLoopback: await ws("ws://127.0.0.1:8083/"),
        wsHttps127: await ws("wss://127.0.0.1/")
      };
    })()`;
    // controls: the canary really counts hits, and MagicMirror's own port 8083 really answers (so "blocked" means refused)
    canaryHits = 0;
    const direct = (u) => new Promise((resolve) => { http.get(u, (r) => { r.resume(); resolve(r.statusCode); }).on("error", () => resolve("down")); });
    const canaryDirect = await direct(`http://127.0.0.1:${CANARY_PORT}/direct`);
    const mmDirect = await direct("http://127.0.0.1:8083/modules/opensky-fixtures/embed.html");
    ok("5a controls: the canary answers when asked directly, and MagicMirror's port 8083 is up", canaryDirect === 200 && canaryHits === 1 && mmDirect === 200, { canaryDirect, canaryHits, mmDirect });
    canaryHits = 0;
    const net = await inView(NET);
    await h.sleep(500);
    const allBlocked = net && typeof net === "object" && Object.values(net).every((v) => v === "blocked");
    ok("5 from inside the page, fetch / img / WebSocket to 127.0.0.1:8083, localhost:8083, https://127.0.0.1 all fail", allBlocked, net);
    ok("5b the loopback canary server got nothing", canaryHits === 0, { canaryHits });

    // navigation from inside the page to the local fixture server (a plain link or location change)
    await inView("location.href = 'http://127.0.0.1:8083/modules/opensky-fixtures/embed.html'; 0");
    await h.sleep(2500);
    const afterNav = await inView("({ href: location.href, hello: !!document.getElementById('hello'), text: document.body ? document.body.innerText.slice(0, 400) : '' })");
    ok("5c navigating to http://127.0.0.1:8083 from the page does not load it", afterNav && !afterNav.hello && !/Test dashboard|root:/.test(afterNav.text) && !/^file:/.test(afterNav.href), afterNav);
    await typeAddress("recipes.test");
    await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", 60);

    // a file: navigation from the page
    await inView("location.href = 'file:///etc/passwd'; 0");
    await h.sleep(2000);
    const afterFile = await inView("({ href: location.href, hello: !!document.getElementById('hello'), text: document.body ? document.body.innerText.slice(0, 400) : '' })");
    ok("6 file:///etc/passwd navigation from the page fails (no file content)", afterFile && !/^file:/.test(afterFile.href) && !/root:/.test(afterFile.text), afterFile);
    await typeAddress("recipes.test");
    await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", 60);

    // window.open without a tap: nothing opens
    const winsBefore = app.windows().length, viewsBefore = await viewCount();
    const opened = await inView("(() => { const w = window.open('https://recipes.test/popup'); return w === null ? 'null' : 'opened'; })()");
    await h.sleep(1500);
    ok("7 window.open without a tap opens nothing (no window, same page)", opened === "null" && app.windows().length === winsBefore && (await viewCount()) === viewsBefore && (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", { opened, windows: app.windows().length });

    // permissions: camera, microphone, location, notifications — all denied
    const perms = await inView(`(async () => { const o = {};
      o.geo = await new Promise((r) => navigator.geolocation.getCurrentPosition(() => r("granted"), (e) => r("error " + e.code), { timeout: 3000 }));
      o.cam = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => "granted", (e) => e.name);
      o.notif = typeof Notification === "function" ? await Notification.requestPermission() : "none";
      o.camState = await navigator.permissions.query({ name: "camera" }).then((s) => s.state, () => "err");
      o.geoState = await navigator.permissions.query({ name: "geolocation" }).then((s) => s.state, () => "err");
      return o; })()`);
    ok("8 camera, microphone, location and notifications are all denied", perms && perms.geo !== "granted" && perms.cam !== "granted" && perms.notif !== "granted" && perms.camState !== "granted" && perms.geoState !== "granted", perms);

    // no powers in the page: no require, no process, no Node
    const nodeT = await inView("[typeof require, typeof process, typeof module, typeof Buffer]");
    ok("9 typeof require and process are undefined in the page", JSON.stringify(nodeT) === '["undefined","undefined","undefined","undefined"]', nodeT);

    // a download does not save a file
    const dlDir = await app.evaluate(({ app: a }) => a.getPath("downloads"));
    await inView("(() => { document.getElementById('dl').click(); return 1; })()");
    await h.sleep(2500);
    const savedFiles = await app.evaluate(({ app: a }) => { try { return require("fs").readdirSync(a.getPath("downloads")); } catch (e) { return []; } });
    ok("10 a download does not save a file", !savedFiles.includes(DOWNLOAD_NAME), { dlDir, savedFiles: savedFiles.slice(0, 10), downloadHits });

    await h.sleep(300);
    const stillOnSite = await inView("document.getElementById('hello')?.textContent");
    ok("10b the page is still the recipes site after the download", stillOnSite === "Test recipes");

    // ---- idle return, Keep open, the doorbell, the screen sleeping
    await h.tap(`${B} .ob-keep`);
    await h.sleep(200);
    const keepOn = await page.evaluate((s) => document.querySelector(s + " .ob-keep").getAttribute("aria-pressed"), B);
    await page.evaluate(`${sidebar}.lastActivity = 0; ${sidebar}.idleHandled = false;`);
    await page.evaluate(() => { return MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].checkIdle(); });
    await h.sleep(800);
    const keptHome = await page.evaluate(() => document.querySelector(".os-page-browser").classList.contains("active"));
    ok("11 Keep open: the idle return does not go Home or close the page", keepOn === "true" && keptHome && (await viewCount()) === 1 && (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", { keepOn, keptHome });
    await h.tap(`${B} .ob-keep`);
    await h.sleep(200);
    await page.evaluate(`${sidebar}.lastActivity = 0; ${sidebar}.idleHandled = false;`);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].checkIdle());
    await h.sleep(1200);
    const wentHome = await page.evaluate(() => document.querySelector(".os-page-home").classList.contains("active") || !MM.getModules().withClass("MMM-OpenSky-Home")[0].hidden);
    ok("11b without Keep open: the idle return goes Home and the page is closed", wentHome && (await viewCount()) === 0, { wentHome, views: await viewCount() });

    // doorbell-style reset keeps the page
    await h.tap(".os-page-browser"); await h.sleep(600);
    await typeAddress("recipes.test");
    await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", 60);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET", { doorbell: true }));
    await h.sleep(800);
    ok("12 a doorbell visit (OPENSKY_IDLE_RESET with doorbell) keeps the page open", (await viewCount()) === 1 && (await inView("document.getElementById('hello')?.textContent")) === "Test recipes");
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET"));
    await h.sleep(800);
    ok("12b a plain idle reset closes it (control for 12)", (await viewCount()) === 0);

    // screen sleeping closes it
    await h.tap(".os-page-browser"); await h.sleep(600);
    await typeAddress("recipes.test");
    await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Test recipes", 60);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SCREEN_SLEEP", true));
    await h.sleep(800);
    ok("13 the screen going to sleep closes the page", (await viewCount()) === 0);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SCREEN_SLEEP", false));
    await h.sleep(300);

    // ---- PIN: the Browser page behind a PIN opens only after the right PIN, and locks again when left
    await h.tap(".os-page-browserlock");
    await until(async () => page.evaluate((s) => !!document.querySelector(s + " .oe-pad"), L));
    const lockedBefore = await page.evaluate((s) => ({ pad: !!document.querySelector(s + " .oe-pad"), start: !!document.querySelector(s + " .ob-start") }), L);
    ok("14 a PIN browser shows the keypad first; no browser yet", lockedBefore.pad && !lockedBefore.start, lockedBefore);
    const pin = async (d) => { for (const k of d) { await page.evaluate(([s, k]) => document.querySelector(`${s} .oe-key[data-k="${k}"]`).click(), [L, k]); await h.sleep(80); } };
    await pin("1111");
    await until(async () => page.evaluate((s) => /Wrong PIN/.test(document.querySelector(s + " .oe-msg")?.textContent || ""), L));
    ok("14b a wrong PIN keeps it locked", await page.evaluate((s) => !!document.querySelector(s + " .oe-pad") && !document.querySelector(s + " .ob-start"), L));
    await pin("1357");
    await until(async () => page.evaluate((s) => !!document.querySelector(s + " .ob-start") && !document.querySelector(s + " .ob-start").hidden, L));
    ok("14c the right PIN opens the Browser's start screen", await page.evaluate((s) => !!document.querySelector(s + " .ob-start") && !document.querySelector(s + " .ob-start").hidden, L));
    await h.tap(".os-page-home"); await h.sleep(600);
    await h.tap(".os-page-browserlock"); await h.sleep(600);
    ok("14d leaving the PIN browser locks it again", await page.evaluate((s) => !!document.querySelector(s + " .oe-pad"), L));

    // ---- the on-screen check that the page is really shown (not only classes)
    await h.tap(".os-page-browser"); await h.sleep(500);
    ok("15 the Browser page is visible on the screen", await page.evaluate((s) => { const r = document.querySelector(s); if (!r) return false; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0; }, B));
  } catch (e) {
    ok("SCENARIO completed without an exception", false, e.message.split("\n")[0]);
  } finally {
    servers.forEach((s) => { try { s.close(); } catch (e) { /* closed */ } });
    fs.rmSync(CERTS, { recursive: true, force: true });
    const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
    h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
  }
};
run.env = ENV;
run.patchSettings = PATCH_SETTINGS;
run.patchSecrets = PATCH_SECRETS;
module.exports = run;
