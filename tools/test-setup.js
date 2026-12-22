// Unit test for the phone setup server (modules/MMM-OpenSky-Setup/node_helper.js): pairing limits hold even when
// many guesses arrive at once, and only a paired phone keeps setup open. Fictional "Testers" family, fake secrets.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), net = require("net"), Module = require("module");
const REPO = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-setup-"));
// a stand-in for the MagicMirror folder (node helpers require the shared library from <MagicMirror>/modules/opensky-lib)
fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
fs.symlinkSync(path.join(REPO, "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
global.root_path = path.join(tmp, "mm");
process.env.OPENSKY_DRY_RUN = "1";
process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
process.env.OPENSKY_WELCOME_FILE = path.join(tmp, ".welcomed");
// a stand-in for MagicMirror's node_helper
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification() {} }, o) };");

let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let port;
// one request; resolves { status, body, cookie }
function call(method, url, body, headers = {}) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { Host: "localhost", ...(method === "POST" ? { "X-OpenSky": "1" } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let d = ""; res.on("data", (c) => { d += c; });
      res.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) { /* not JSON */ } resolve({ status: res.statusCode, body: j, cookie: (res.headers["set-cookie"] || [""])[0].split(";")[0] }); });
    });
    r.on("error", () => resolve({ status: 0 }));
    if (data) r.write(data);
    r.end();
  });
}

// Many pairing guesses at once: every request's headers arrive first, the codes a moment later (what an attacker on
// the Wi-Fi would do). Returns how many guesses were really compared with the code (answered 401).
function burst(n) {
  return new Promise((resolve) => {
    const socks = []; let up = 0, closed = 0, checked = 0;
    for (let i = 0; i < n; i++) {
      const body = JSON.stringify({ code: String(100000 + i) });
      const s = net.connect(port, "127.0.0.1", () => {
        s.write(`POST /api/pair HTTP/1.1\r\nHost: localhost\r\nX-OpenSky: 1\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n`);
        if (++up === n) setTimeout(() => socks.forEach(([x, b]) => x.end(b)), 100);
      });
      let d = ""; s.on("data", (c) => { d += c; }); s.on("error", () => {});
      s.on("close", () => { if (/^HTTP\/1\.1 401/.test(d)) checked++; if (++closed === n) resolve(checked); });
      socks.push([s, body]);
    }
  });
}

(async () => {
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ family: { name: "The Testers" }, setup: { port: 0 } }));
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ lists: { todoist: { token: "tok-testers-123" } } }));
  const h = require(path.join(REPO, "modules", "MMM-OpenSky-Setup", "node_helper.js"));
  h.start();
  // listen on a free port
  process.env.OPENSKY_SETUP_PORT = String(await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }));
  port = Number(process.env.OPENSKY_SETUP_PORT);
  h.socketNotificationReceived("OS_SETUP_START");
  await sleep(200);

  // 1-3 pairing limits
  const checked = await burst(200);
  ok("1 200 guesses at once: only 5 are compared before the pause", checked === 5, checked);
  h.lockedUntil = 0;   // (skip the minute's wait)
  h.wrong = 14;
  const real = h.code;
  await call("POST", "/api/pair", { code: real === "000000" ? "000001" : "000000" });
  const after = await call("POST", "/api/pair", { code: h.code });
  ok("2 15 wrong codes → a new code AND the pause still holds", h.code !== real && after.status === 429, after.status);
  const idle = h.idleTimer;
  await call("GET", "/");
  await call("GET", "/api/state");
  ok("3 requests from a phone that isn't paired don't keep setup open", h.idleTimer === idle);

  // a paired phone
  h.lockedUntil = 0; h.codeUntil = Date.now() + 60000;
  const cookie = (await call("POST", "/api/pair", { code: h.code })).cookie;
  const as = { Cookie: cookie };
  ok("4 the right code pairs the phone", /^os_setup=[a-f0-9]{64}$/.test(cookie), cookie.slice(0, 12));

  // 5-7 a damaged secrets.json (a typo from editing it by hand) is never replaced by just the new value
  const damaged = '{ "lists": { "todoist": { "token": "tok-testers-123" } }, }';
  fs.writeFileSync(process.env.OPENSKY_SECRETS, damaged);
  const settings = { family: { name: "The Testers" }, pages: ["home"] };
  let r = await call("POST", "/api/save", { settings, secrets: { "weather.openweathermap.apiKey": "owm-testers" } }, as);
  ok("5 damaged secrets.json + a new password → refused, nothing lost", r.status === 409 && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === damaged, r.body);
  r = await call("POST", "/api/save", { settings: { ...settings, pages: ["home", "timer"] }, secrets: {} }, as);
  ok("6 damaged secrets.json + only settings changed → settings saved, secrets.json untouched",
    r.status === 200 && JSON.parse(fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8")).pages.length === 2 && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === damaged, r.status);
  r = await call("POST", "/api/google/start", { clientId: "123-testers.apps.googleusercontent.com", clientSecret: "cs-testers" }, as);
  ok("7 Google sign-in with a damaged secrets.json → refused, nothing lost", r.status === 409 && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === damaged, r.status);
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ lists: { todoist: { token: "tok-testers-123" } } }));
  r = await call("POST", "/api/save", { settings, secrets: { "weather.openweathermap.apiKey": "owm-testers" } }, as);
  const sec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("8 a good secrets.json: the new key is added, the others kept, the phone only learns names",
    r.status === 200 && sec.lists.todoist.token === "tok-testers-123" && sec.weather.openweathermap.apiKey === "owm-testers" && !JSON.stringify(r.body).includes("tok-testers"), r.body);

  // 9 a secret's name can't reach into JavaScript itself ("embeds.__proto__.x" passed the allowed-names check)
  r = await call("POST", "/api/save", { settings, secrets: { "embeds.__proto__.pin": "1234", "calendar.sources.constructor.prototype.url": "http://x" } }, as);
  ok("9 secret names like embeds.__proto__.pin are ignored (no change to every object on the Pi)", r.status === 200 && ({}).pin === undefined && ({}).url === undefined, ({}).pin);
  delete Object.prototype.pin;

  // 10 a damaged opensky.json: the phone is told, not shown the example settings (which Save would then write)
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, '{ "family": { "name": "The Testers" }, }');
  r = await call("GET", "/api/state", undefined, as);
  ok("10 damaged opensky.json → the phone says so instead of offering the example settings", r.status === 409 && /mistake/.test(r.body.error), r.status);

  // 11-16 photos: add and delete from the phone
  const pics = path.join(tmp, "pics");
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ photos: { folder: pics } }));
  const jpeg = fs.readFileSync(path.join(REPO, "tools", "fixtures", "photos", fs.readdirSync(path.join(REPO, "tools", "fixtures", "photos")).find((f) => /\.jpe?g$/i.test(f))));
  const upload = (name, buf, hdr = as) => new Promise((resolve) => {
    const q = http.request({ host: "127.0.0.1", port, path: `/api/photos?name=${encodeURIComponent(name)}`, method: "POST", headers: { Host: "localhost", "X-OpenSky": "1", "Content-Length": buf.length, ...hdr } }, (res) => {
      let d = ""; res.on("data", (c) => { d += c; }); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(d || "{}") }));
    });
    q.end(buf);
  });
  r = await upload("Lake.jpg", jpeg);
  ok("11 a phone adds a photo to the folder", r.status === 200 && fs.existsSync(path.join(pics, "Lake.jpg")), r.body);
  r = await upload("notes.jpg", Buffer.from("this is just text, not a picture"));
  ok("12 something that isn't a photo is refused", r.status === 400 && /JPEG, PNG and WebP/.test(r.body.error), r.body);
  ok("13 an unpaired phone can't add photos", (await upload("x.jpg", jpeg, {})).status === 401 && fs.readdirSync(pics).length === 1);
  r = await call("GET", "/api/photos", undefined, as);
  const first = r.body.photos[0];
  ok("14 the list shows the photo, without file paths", r.status === 200 && r.body.photos.length === 1 && first.name === "Lake.jpg" && !JSON.stringify(r.body.photos).includes(tmp), r.body);
  ok("15 the photo itself can be shown", (await call("GET", `/api/photos/${first.id}`, undefined, as)).status === 200 && (await call("GET", "/api/photos/..%2F..%2Fetc%2Fpasswd", undefined, as)).status === 404);
  r = await call("POST", "/api/photos/delete", { id: first.id }, as);
  ok("16 deleting removes the file", r.status === 200 && fs.readdirSync(pics).length === 0, r.body);

  let codes;
  // 16a-16f Dropbox for backups, against a fake Dropbox
  const REFRESH = "rt-testers-dropbox-refresh", APP_KEY = "testersappkey01";
  let refused = false;
  const dbx = http.createServer((req, res) => {
    let raw = ""; req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (req.url === "/oauth2/token") {
        const f = Object.fromEntries(new URLSearchParams(raw));
        if (f.grant_type === "authorization_code" && f.code === "good") return send(200, { access_token: "sl.testers-access", refresh_token: REFRESH, expires_in: 14400 });
        if (f.grant_type === "refresh_token" && !refused) return send(200, { access_token: "sl.testers-access", expires_in: 14400 });
        return send(400, { error: "invalid_grant" });
      }
      if (refused) return send(401, { error_summary: "invalid_access_token/.." });
      send(200, { entries: [], has_more: false });
    });
  });
  await new Promise((done) => dbx.listen(0, "127.0.0.1", done));
  process.env.OPENSKY_DROPBOX_API_URL = process.env.OPENSKY_DROPBOX_CONTENT_URL = `http://127.0.0.1:${dbx.address().port}`;
  const seen = [];   // every answer a Dropbox (or backup, or state) request gave
  const dcall = async (...a) => { const x = await call(...a); seen.push(JSON.stringify(x.body)); return x; };
  const endpoints = [["GET", "/api/dropbox"], ["POST", "/api/dropbox/start", { appKey: APP_KEY }], ["POST", "/api/dropbox/finish", { code: "good" }],
    ["POST", "/api/dropbox/disconnect", {}], ["GET", "/api/dropbox/backups"], ["POST", "/api/dropbox/restore", { name: "opensky-backup-2026-01-01.json" }]];
  codes = [];
  for (const [m, u, body] of endpoints) codes.push((await dcall(m, u, body)).status);
  ok("16a unpaired: every /api/dropbox endpoint → 401", codes.every((c) => c === 401), codes);
  const goodSecrets = fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"), broken = '{ "lists": { "todoist": { "token": "tok-testers-123" } }, }';
  fs.writeFileSync(process.env.OPENSKY_SECRETS, broken);
  r = await dcall("POST", "/api/dropbox/start", { appKey: APP_KEY }, as);
  ok("16b a damaged secrets.json → sign-in refused at the start, file left untouched", r.status === 409 && /mistake/.test(r.body.error) && !r.body.url && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === broken, r.body);
  fs.writeFileSync(process.env.OPENSKY_SECRETS, goodSecrets);
  r = await dcall("POST", "/api/dropbox/start", { appKey: APP_KEY }, as);
  const started = r.status === 200 && /^https:\/\/www\.dropbox\.com\/oauth2\/authorize\?/.test(r.body.url);
  r = await dcall("POST", "/api/dropbox/finish", { code: "good" }, as);
  const saved = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("16c a paired phone connects Dropbox; the refresh token is saved on the Pi, other secrets kept",
    started && r.status === 200 && saved.dropbox.refreshToken === REFRESH && saved.lists.todoist.token === "tok-testers-123", r.body);
  r = await dcall("GET", "/api/dropbox", undefined, as);
  ok("16d the phone learns it's connected and the App key", r.status === 200 && r.body.connected === true && r.body.appKey === APP_KEY, r.body);
  await dcall("GET", "/api/dropbox/backups", undefined, as);
  refused = true;
  const listed = await dcall("GET", "/api/dropbox/backups", undefined, as);
  const restored = await dcall("POST", "/api/dropbox/restore", { name: "opensky-backup-2026-01-01.json" }, as);
  ok("16e Dropbox refusing the sign-in is not a 401 (that would mean 'pair again'), and says to connect again",
    [listed, restored].every((x) => x.status !== 401 && x.status >= 400 && /connect it again/.test(x.body.error)) && (await call("GET", "/api/state", undefined, as)).status === 200, [listed.status, restored.status, listed.body]);
  for (const u of ["/api/state", "/api/backup?secrets=1", "/api/backup/places", "/api/backup?secrets=0"]) await dcall("GET", u, undefined, as);
  await dcall("POST", "/api/dropbox/disconnect", {}, as);
  r = await dcall("GET", "/api/dropbox/backups", undefined, as);
  ok("16f no answer ever held the refresh or access token; once disconnected, still no 401",
    !seen.some((t) => t.includes(REFRESH) || t.includes("sl.testers-access")) && r.status !== 401 && !JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8")).dropbox.refreshToken, { answers: seen.length, after: r.status });
  dbx.close();

  // c1-c8 cameras: the address (it holds a private token) is saved on the Pi, tested from the phone, never sent back
  const CAM_TOKEN = "TestersDoorToken9x", printed = [], realLog = console.log, realErr = console.error;
  console.error = console.log = (...a) => { printed.push(a.join(" ")); if (/^(PASS|FAIL|NOTE)/.test(String(a[0]))) realLog(...a); };
  const answers = [];
  const ccall = async (...a) => { const x = await call(...a); answers.push(JSON.stringify(x.body)); return x; };
  const has = (c, a) => require("child_process").spawnSync(c, a, { stdio: "ignore" }).status === 0;
  const stream = has("ffmpeg", ["-version"]) && has("openssl", ["version"]);
  if (!stream) console.log("NOTE  ffmpeg or openssl isn't on this computer: the camera picture checks were skipped");
  const cam = stream ? await require("./fixtures/rtsp-camera.js")({ port: 0, token: CAM_TOKEN, secure: true, size: "600x800" }) : null;
  const camUrl = `rtsps://127.0.0.1:${cam ? cam.port : 9}/${CAM_TOKEN}?enableSrtp`;
  const isPicture = (x) => x.status === 200 && /^data:image\/jpeg;base64,\/9j\//.test(x.body.picture || "");
  ok("c1 an unpaired phone can't test a camera", (await ccall("POST", "/api/camera/test", { url: camUrl })).status === 401 && (!cam || cam.seen.plays === 0));
  const camSettings = { ...settings, pages: ["home", "front-door"], cameras: { "front-door": { title: "Front Door" } } };
  r = await ccall("POST", "/api/save", { settings: camSettings, secrets: { "cameras.front-door.url": camUrl } }, as);
  let cs = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("c2 the camera's address is saved in secrets.json only; the answer just names it",
    r.status === 200 && cs.cameras["front-door"].url === camUrl && r.body.secretsSet.includes("cameras.front-door.url") && !fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8").includes(CAM_TOKEN), r.status);
  r = await ccall("GET", "/api/state", undefined, as);
  ok("c3 GET /api/state never returns the address", r.status === 200 && r.body.secretsSet.includes("cameras.front-door.url") && !/rtsp|TestersDoorToken/i.test(JSON.stringify(r.body)), r.body.shown);
  if (cam) {
    r = await ccall("POST", "/api/camera/test", { url: camUrl }, as);
    ok("c4 test a typed address → a picture", isPicture(r), r.status);
    r = await ccall("POST", "/api/camera/test", { key: "front-door" }, as);
    ok("c5 test a saved camera by its name → a picture", isPicture(r), r.status);
    const both = await Promise.all([ccall("POST", "/api/camera/test", { url: camUrl }, as), ccall("POST", "/api/camera/test", { url: camUrl }, as)]);
    ok("c6 one test at a time: a second one is told to wait, and the next works again",
      JSON.stringify(both.map((x) => x.status).sort()) === "[200,429]" && isPicture(await ccall("POST", "/api/camera/test", { key: "front-door" }, as)), both.map((x) => x.status));
    r = await ccall("POST", "/api/camera/test", { url: camUrl.replace(CAM_TOKEN, "NotTheRightToken42") }, as);
    ok("c7 a refused address → 400 with a plain message, without the address", r.status === 400 && /doesn't know this address/.test(r.body.error) && !/rtsp:|rtsps:|NotTheRight/.test(r.body.error.replace("rtsp:// or", "")), r.body);
  }
  const badOnes = [{ url: "http://192.168.1.9/SecretPath123" }, { url: "rtsp://h/SecretPath123 -x" }, { key: "attic" }, { key: "__proto__" }, { key: "../x" }, {}];
  const res = [];
  for (const b of badOnes) res.push(await ccall("POST", "/api/camera/test", b, as));
  ok("c7b not an RTSP address / no such camera → 400, the message without what was typed", res.every((x) => x.status === 400 && /starts with rtsp/.test(x.body.error) && !x.body.error.includes("SecretPath")), res.map((x) => x.status));
  r = await ccall("POST", "/api/save", { settings, secrets: { "cameras.front-door": null } }, as);
  cs = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("c8 removing a camera removes its address; other secrets kept", r.status === 200 && !(cs.cameras || {})["front-door"] && cs.lists.todoist.token === "tok-testers-123", cs.cameras);
  console.log = realLog; console.error = realErr;
  ok("c9 the camera's token is in no answer and nothing printed", !answers.concat(printed).join("\n").includes(CAM_TOKEN), { answers: answers.length, printed: printed.length });
  if (cam) cam.close();

  // 17-27 the settings password: sign in from a computer on the home network, kept while setup is closed
  const PW = "Testers-pass-2026", PW2 = "Testers-new-2027";
  const secretsNow = () => JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  const cookieOf = (name, c) => (c.match(new RegExp(`${name}=[^;]+`)) || [""])[0];
  r = await call("GET", "/api/access");
  ok("17 GET /api/access: no password yet", r.status === 200 && r.body.password === false, r.body);
  r = await call("POST", "/api/access", { password: "short" }, as);
  ok("18 a short password is refused (paired phone)", r.status === 400 && !secretsNow().setup, r.body);
  r = await call("POST", "/api/access", { password: PW }, as);
  const passCookie = cookieOf("os_access", r.cookie || "");
  ok("19 a paired phone sets the password and gets a sign-in cookie", r.status === 200 && r.body.password === true && /^os_access=[0-9a-f.]+$/.test(passCookie), r.body);
  const stored = fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8");
  ok("20 the password is stored only as a hash in secrets.json; other secrets kept",
    /^[a-f0-9]{32}$/.test(secretsNow().setup.access.salt) && /^[a-f0-9]{64}$/.test(secretsNow().setup.access.hash) && !stored.includes(PW) && secretsNow().lists.todoist.token === "tok-testers-123", stored.length);
  r = await call("POST", "/api/login", { password: "not-the-password" });
  ok("21 a wrong password → 401", r.status === 401, r.body);
  r = await call("POST", "/api/login", { password: PW, remember: true });
  const pc = cookieOf("os_access", r.cookie || "");
  ok("22 the right password → cookie, and the cookie opens GET /api/state", r.status === 200 && pc.startsWith("os_access=") && (await call("GET", "/api/state", undefined, { Cookie: pc })).status === 200);
  codes = [];
  for (let i = 0; i < 5; i++) codes.push((await call("POST", "/api/login", { password: "wrong-guess-" + i })).status);
  r = await call("POST", "/api/login", { password: PW });
  ok("23 5 wrong logins → 429 (the lock also refuses the right password for a minute)", codes.every((c) => c === 401) && r.status === 429, { codes, after: r.status });
  h.triesLockedUntil = 0; h.tries = 0;   // (skip the minute's wait)
  // a signed-in computer: changing or turning off the password needs the current one
  const noCurrent = await call("POST", "/api/access", { password: PW2 }, { Cookie: pc });
  const wrongCurrent = await call("POST", "/api/access", { password: PW2, current: "nope-nope-nope" }, { Cookie: pc });
  const offNoCurrent = await call("POST", "/api/access", { off: true }, { Cookie: pc });
  ok("24 signed-in computer without the current password can't change or turn off (403)", noCurrent.status === 403 && wrongCurrent.status === 403 && offNoCurrent.status === 403 && secretsNow().setup.access, [noCurrent.status, wrongCurrent.status, offNoCurrent.status]);
  h.triesLockedUntil = 0; h.tries = 0;
  r = await call("POST", "/api/access", { password: PW2, current: PW }, { Cookie: pc });
  const pc2 = cookieOf("os_access", r.cookie || "");
  ok("25 with the current password the change works; the old password stops working", r.status === 200 && (await call("POST", "/api/login", { password: PW })).status === 401 && (await call("POST", "/api/login", { password: PW2 })).status === 200, r.status);
  h.triesLockedUntil = 0; h.tries = 0;
  // a stale page (saved on another day, or two windows) can't write over newer settings
  r = await call("GET", "/api/state", undefined, as);
  const rev = r.body.rev, settingsBefore = fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8");
  r = await call("POST", "/api/save", { settings: { ...settings, pages: ["home"] }, rev: "0000000000000000" }, as);
  ok("26 POST /api/save with a stale rev → 409, settings untouched", r.status === 409 && fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8") === settingsBefore, r.body);
  r = await call("POST", "/api/save", { settings: { ...settings, pages: ["home", "timer"] }, rev }, as);
  ok("26b POST /api/save with the current rev → saved", r.status === 200, r.status);
  // turning off (with the current password) makes every old cookie fail
  r = await call("POST", "/api/access", { off: true, current: PW2 }, { Cookie: pc2 });
  ok("27 turning off: the old sign-in cookie fails, and no password is stored",
    r.status === 200 && (await call("GET", "/api/state", undefined, { Cookie: pc2 })).status === 401 && !secretsNow().setup && (await call("GET", "/api/access")).body.password === false, r.status);
  // password on again: after setup closes, the server keeps answering and only the password cookie works
  r = await call("POST", "/api/access", { password: PW }, as);
  const pc3 = cookieOf("os_access", r.cookie || "");
  h.stopServer("test: screen closed");
  const afterStop = await call("GET", "/api/access");
  ok("28 after setup closes the server still answers, the password cookie still works, the code cookie doesn't",
    afterStop.status === 200 && afterStop.body.password === true && (await call("GET", "/api/state", undefined, { Cookie: pc3 })).status === 200 && (await call("GET", "/api/state", undefined, as)).status === 401, afterStop.status);

  h.stopServer("test over");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})();
