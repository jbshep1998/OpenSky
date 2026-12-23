// Unit test for the doorbell's ring (lib/ring.js and the hello / ring part of modules/MMM-OpenSky-Camera/node_helper.js):
// who is answered, GET and POST, a ring sent twice, cameras without a token, odd paths, a busy port, and that no token is
// ever printed or sent to the page. Real requests on 127.0.0.1; fake tokens.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), net = require("net"), Module = require("module");
const REPO = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-ring-test-"));
// a stand-in for the MagicMirror folder (node helpers require the shared library from <MagicMirror>/modules/opensky-lib)
fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
fs.symlinkSync(path.join(REPO, "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
global.root_path = path.join(tmp, "mm");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
// a stand-in for MagicMirror's node_helper
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification() {} }, o) };");

let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await sleep(20); return !!fn(); };

const A = "a".repeat(48), B = "Bb_-".repeat(6), SIDE = "c".repeat(64), SHORT = "d".repeat(23);
const TOKENS = [A, B, SIDE];
const printed = [];
for (const k of ["log", "error", "warn"]) {
  const orig = console[k];
  console[k] = (...a) => { printed.push(a.map(String).join(" ")); if (/^(PASS|FAIL|SUMMARY|NOTE)/.test(String(a[0]))) orig(...a); };
}

const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, "0.0.0.0", () => { const p = s.address().port; s.close(() => r(p)); }); });
const call = (port, url, { method = "GET", body } = {}) => new Promise((resolve) => {
  const req = http.request({ host: "127.0.0.1", port, path: url, method, agent: false }, (res) => {
    let text = ""; res.on("data", (d) => { text += d; }); res.on("end", () => resolve({ status: res.statusCode, text, headers: res.headers }));
  });
  req.on("error", (e) => resolve({ status: 0, text: e.code }));
  req.end(body);
});

(async () => {
  const ring = require(path.join(REPO, "lib", "ring.js"));
  let cameras = [{ key: "front-door", token: A }, { key: "back-door", token: B }, { key: "no-token", token: null },
    { key: "empty", token: "" }, { key: "short", token: SHORT }, { key: "missing" }];
  const rings = [];
  const port = await freePort();
  const server = ring.listen({ port, cameras: () => cameras, onRing: (k) => rings.push(k) });
  await until(() => server.listening);
  const realNow = Date.now;
  let ahead = 0;
  Date.now = () => realNow() + ahead;   // (instead of waiting out the debounce)
  const later = () => { ahead += 3100; };

  let r = await call(port, `/ring/${A}`);
  ok("1 GET with the right token → 200, that camera rings", r.status === 200 && r.text === "OK" && r.headers["cache-control"] === "no-store" && rings.join() === "front-door", { status: r.status, rings });
  r = await call(port, `/ring/${B}`, { method: "POST", body: JSON.stringify({ alarm: "x", thumbnail: "y".repeat(200000) }) });
  ok("2 POST with a big body (Protect's details and thumbnail) → 200, the other camera rings", r.status === 200 && rings.join() === "front-door,back-door", { status: r.status, rings });

  rings.length = 0; later();
  const twice = [await call(port, `/ring/${A}`), await call(port, `/ring/${A}`, { method: "POST" })];
  ok("3 sent twice at once → answered both times, rings once", twice.every((x) => x.status === 200) && rings.length === 1, rings);
  await call(port, `/ring/${B}`);
  ok("4 …and that doesn't hold back another camera", rings.join() === "front-door,back-door", rings);
  ahead += 1000; await call(port, `/ring/${A}`);
  const early = rings.length;
  later(); await call(port, `/ring/${A}`);
  ok("5 a ring 3 seconds later counts again", early === 2 && rings.length === 3, { early, rings });

  rings.length = 0; later();
  const trail = [await call(port, `/ring/${A}/`), (later(), await call(port, `/ring/${A}?from=protect`))];
  ok("6 a trailing slash or a ?query is fine", trail.every((x) => x.status === 200) && rings.length === 2, rings);

  rings.length = 0; later();
  const junk = [`/ring/${"z".repeat(48)}`, `/ring/${A.slice(0, -1)}`, `/ring/${A}x`, `/ring/${A.toUpperCase()}`, `/ring/${SHORT}`, `/ring/${"e".repeat(65)}`,
    "/", "/ring", "/ring/", "/ring//", `/ring/${A}/more`, `/ring//${A}`, `//ring/${A}`, `/x/ring/${A}`, `/ring/../ring/${A}`, `/ring/%61${A.slice(1)}`, "/ring/front-door",
    "/ring/undefined", "/ring/null", `/?t=${A}`, `/ring/${A}#x`];
  const statuses = [];
  for (const u of junk) statuses.push((await call(port, u)).status);
  ok("7 a wrong token, a camera without a usable token, path junk → 404, nothing rings", statuses.every((s) => s === 404) && !rings.length, { statuses, rings });
  const verbs = [];
  for (const method of ["HEAD", "PUT", "DELETE", "OPTIONS"]) verbs.push((await call(port, `/ring/${A}`, { method })).status);
  ok("8 only GET and POST", verbs.every((s) => s === 404) && !rings.length, verbs);

  // a caller from the internet (the connection's address can't be faked over 127.0.0.1: hand the server such a request)
  const from = (remoteAddress) => new Promise((resolve) => {
    let status;
    server.emit("request", { url: `/ring/${A}`, method: "GET", socket: { remoteAddress }, on() {}, resume() {} },
      { writeHead: (s) => { status = s; }, end: () => resolve(status) });
  });
  const outside = [await from("8.8.8.8"), await from("::ffff:203.0.113.7"), await from("2001:db8::1"), await from(undefined)];
  ok("9 only home-network callers are answered", outside.every((s) => s === 404) && !rings.length, outside);
  const inside = [await from("192.168.1.20"), (later(), await from("::ffff:10.0.0.2"))];
  ok("10 …a home-network address is", inside.every((s) => s === 200) && rings.length === 2, inside);

  rings.length = 0; later();
  const NEW = "n".repeat(48);
  cameras = [{ key: "front-door", token: NEW }];
  const changed = [(await call(port, `/ring/${A}`)).status, (await call(port, `/ring/${NEW}`)).status];
  ok("11 the tokens are read on every call: a changed one works at once, the old one stops", changed.join() === "404,200" && rings.length === 1, changed);
  Date.now = realNow;

  const busy = ring.listen({ port, cameras: () => [], onRing: () => {} });
  const code = await new Promise((resolve) => { busy.on("error", (e) => resolve(e.code)); busy.on("listening", () => resolve("listening")); });
  ok("12 a busy port is reported, not thrown", code === "EADDRINUSE" && printed.some((l) => /port \d+ is busy/.test(l)), code);
  server.close();

  // ---- the camera's node helper: hello → listening → OS_CAM_RING ----
  const secretsFile = (cams) => fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ cameras: cams }));
  secretsFile({ "front-door": { ringToken: A }, "back-door": { ringToken: B }, "side-door": { ringToken: SIDE } });
  const h = require(path.join(REPO, "modules", "MMM-OpenSky-Camera", "node_helper.js"));
  const sent = [];
  h.sendSocketNotification = (what, p) => sent.push([what, p]);
  const hello = (key, ringOn, p) => h.socketNotificationReceived("OS_CAM_HELLO", { key, ring: ringOn, port: p });
  h.start();
  const p2 = await freePort();

  hello("front-door", false, p2); hello("back-door", undefined, p2);
  ok("13 helper: no camera with ring on → nothing listens", h.server === null && (await call(p2, `/ring/${A}`)).status === 0);
  hello("front-door", "yes", p2); hello("../x", true, p2); h.socketNotificationReceived("OS_CAM_HELLO", null);
  ok("14 helper: odd hellos are ignored", h.server === null);

  hello("front-door", true, p2);
  await until(() => h.server && h.server.listening);
  const first = h.server;
  hello("back-door", true, p2); hello("front-door", true, p2);   // (a reloaded page says hello again)
  ok("15 helper: listens on the set port, once", h.server === first && first.address().port === p2);
  let s = (await call(p2, `/ring/${A}`)).status;
  await until(() => sent.length);
  ok("16 helper: a ring → OS_CAM_RING for that camera, with nothing but its key", s === 200 && JSON.stringify(sent) === '[["OS_CAM_RING",{"key":"front-door"}]]', sent);
  sent.length = 0;
  s = (await call(p2, `/ring/${SIDE}`)).status;
  ok("17 helper: a camera that hasn't said ring can't be rung, even with a saved token", s === 404 && !sent.length, s);
  hello("back-door", false, p2);
  s = (await call(p2, `/ring/${B}`)).status;
  ok("18 helper: ring turned off (and the page reloaded) → 404", s === 404 && !sent.length, s);
  secretsFile({ "front-door": {} });
  ok("19 helper: the token removed from secrets.json → 404", (await call(p2, `/ring/${A}`)).status === 404 && !sent.length);
  h.stop();
  await until(() => !first.listening);
  ok("20 helper: MagicMirror closing stops the listener", (await call(p2, `/ring/${A}`)).status === 0);

  // a port that isn't usable → the usual one
  const real = ring.listen;
  const asked = [];
  ring.listen = (o) => { asked.push(o.port); return { on() {}, close() {} }; };
  for (const bad of [null, undefined, 80, 70000, 8095.5, "9000"]) { h.start(); hello("front-door", true, bad); }
  ring.listen = real;
  ok("21 helper: no port set (or not a usable one) → " + ring.PORT, asked.length === 6 && asked.every((x) => x === ring.PORT), asked);

  // busy at first: a later hello tries again
  const holder = net.createServer(); await new Promise((r2) => holder.listen(0, "0.0.0.0", r2));
  const p3 = holder.address().port;
  h.start(); hello("front-door", true, p3);
  await until(() => h.server === null);
  const gaveUp = h.server === null;
  await new Promise((r2) => holder.close(r2));
  hello("front-door", true, p3);
  await until(() => h.server && h.server.listening);
  ok("22 helper: the port was busy → a later hello listens", gaveUp && !!h.server && h.server.listening, { gaveUp });
  h.stop();

  const all = printed.join("\n");
  ok("23 nothing printed holds a token", !TOKENS.some((t) => all.includes(t)), { lines: printed.length });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(`FAIL  the test stopped: ${e.stack}`); console.log(`SUMMARY pass=${passed} fail=${failed + 1}`); process.exit(1); });
