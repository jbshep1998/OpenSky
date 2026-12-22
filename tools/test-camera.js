// Unit test for cameras (lib/camera.js and modules/MMM-OpenSky-Camera/node_helper.js): the address clean-up, cutting
// ffmpeg's output into pictures, plain messages, and — against a stand-in camera (tools/fixtures/rtsp-camera.js) —
// that a stream starts, stops, reconnects, and never leaks the camera's private token. Fake token, no real camera.
const fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const { spawnSync } = require("child_process");
const REPO = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cam-test-"));
// a stand-in for the MagicMirror folder (node helpers require the shared library from <MagicMirror>/modules/opensky-lib)
fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
fs.symlinkSync(path.join(REPO, "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
global.root_path = path.join(tmp, "mm");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
delete process.env.OPENSKY_FFMPEG;
// a stand-in for MagicMirror's node_helper
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification() {} }, o) };");

let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await sleep(50); return !!fn(); };
const isJpeg = (b) => Buffer.isBuffer(b) && b.length > 1000 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;

const TOKEN = "TestersDoorToken9x";
// everything printed by the code under test, to check the token never shows up
const printed = [];
for (const k of ["log", "error", "warn"]) {
  const orig = console[k];
  console[k] = (...a) => { printed.push(a.map(String).join(" ")); if (/^(PASS|FAIL|SUMMARY|NOTE)/.test(String(a[0]))) orig(...a); };
}

(async () => {
  const camera = require(path.join(REPO, "lib", "camera.js"));
  const { cleanAddress, pictureCutter, reasonFrom, snapshot, watch, REASONS } = camera;

  // ---- the address ----
  const clean = [["rtsps://192.168.1.1:7441/abc?enableSrtp", "rtsps://192.168.1.1:7441/abc"],
    ["rtsps://h:7441/abc?enableSrtp=1&x=2", "rtsps://h:7441/abc?x=2"], ["rtsp://h/s?a=1&enableSrtp&b=2", "rtsp://h/s?a=1&b=2"],
    ["rtsp://user:pa55@h:554/cam?channel=1&subtype=0", "rtsp://user:pa55@h:554/cam?channel=1&subtype=0"], ["  RTSP://h/s  ", "RTSP://h/s"]];
  const got = clean.map(([v]) => cleanAddress(v));
  ok("1 cleanAddress: enableSrtp is taken off, everything else (sign-in, other query parts) kept", got.every((g, i) => g === clean[i][1]), got);
  const bad = ["http://h/s", "https://h/s", "rtsp://", "rtsp:///x", "rtsp://h/a b", "rtsp://h/s -f x", "", "   ", null, undefined, 7, {}, `rtsp://h/${"a".repeat(1000)}`, "file:///etc/passwd"];
  ok("2 cleanAddress: http, spaces, empty, too long, not text → null", bad.every((v) => cleanAddress(v) === null), bad.map(cleanAddress));

  // ---- cutting the pictures ----
  const pics = [];
  let cut = pictureCutter((p) => pics.push(p.toString("hex")));
  cut(Buffer.from([0xff, 0xd8, 1, 2, 0xff])); const early = pics.length;
  cut(Buffer.from([0xd9, 0xff, 0xd8, 3]));
  cut(Buffer.from([0xff, 0xd9]));
  ok("3 an end mark split over two chunks", early === 0 && JSON.stringify(pics) === '["ffd80102ffd9","ffd803ffd9"]', pics);
  pics.length = 0; cut = pictureCutter((p) => pics.push(p.toString("hex")));
  cut(Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9, 0xff, 0xd8, 2, 0xff, 0xd9, 0xff, 0xd8]));
  ok("4 two pictures in one chunk (and the start of a third kept back)", JSON.stringify(pics) === '["ffd801ffd9","ffd802ffd9"]', pics);
  pics.length = 0; cut = pictureCutter((p) => pics.push(p.toString("hex")));
  for (const b of [0xff, 0xd8, 1, 0xff, 0xd9, 0xff, 0xd8, 2, 0xff, 0xd9]) cut(Buffer.from([b]));
  ok("5 one byte at a time", JSON.stringify(pics) === '["ffd801ffd9","ffd802ffd9"]', pics);

  // ---- ffmpeg's messages → a plain reason ----
  const reasons = [["method DESCRIBE failed: 401 Unauthorized", "login"], ["Server returned 403 Forbidden", "login"],
    ["method DESCRIBE failed: 404 Not Found", "missing"], ["Connection refused", "offline"], ["No route to host", "offline"],
    ["Failed to resolve hostname cam: Name or service not known", "offline"], ["Connection timed out", "offline"], ["Invalid data found when processing input", "failed"], ["", "failed"]];
  const r = reasons.map(([t]) => reasonFrom(t));
  ok("6 reasonFrom: sign-in / unknown address / not reachable / anything else", r.every((x, i) => x === reasons[i][1]), r);
  // ffmpeg repeats the address in its messages, and a token or password may contain "404" or "401"
  const withAddr = (t) => `Connection to tcp://h:7441 failed: Connection refused\nError opening input file rtsps://h:7441/${t}.\nError opening input files: Connection refused`;
  const r2 = [reasonFrom(withAddr("ab404cd")), reasonFrom(withAddr("ab401cd"))];
  ok("7 reasonFrom: digits inside the camera's address don't change the reason (camera off stays 'offline')", r2.every((x) => x === "offline"), r2);

  // ---- no ffmpeg on the computer ----
  process.env.OPENSKY_FFMPEG = path.join(tmp, "no-such-ffmpeg");
  let msg = await snapshot(`rtsp://127.0.0.1:9/${TOKEN}`).then(() => "a picture", (e) => e.message);
  ok("8 missing ffmpeg → says to install it", msg === REASONS.noffmpeg && /apt install ffmpeg/.test(msg), msg);
  delete process.env.OPENSKY_FFMPEG;
  msg = await snapshot("http://h/s").then(() => "a picture", (e) => e.message);
  const msg2 = await snapshot(undefined).then(() => "a picture", (e) => e.message);
  ok("9 not an RTSP address (or none) → says how one starts", msg === REASONS.address && msg2 === REASONS.address, [msg, msg2]);

  // ---- with a stand-in camera ----
  const has = (c, a) => spawnSync(c, a, { stdio: "ignore" }).status === 0;
  if (!has("ffmpeg", ["-version"]) || !has("openssl", ["version"])) console.log("NOTE  ffmpeg or openssl isn't on this computer: the streaming checks were skipped");
  else await streaming(camera);

  ok("20 nothing printed holds the camera's token", !printed.join("\n").includes(TOKEN), { lines: printed.length });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(`FAIL  the test stopped: ${e.stack}`); console.log(`SUMMARY pass=${passed} fail=${failed + 1}`); process.exit(1); });

async function streaming({ snapshot, watch, REASONS }) {
  const standIn = require(path.join(REPO, "tools", "fixtures", "rtsp-camera.js"));
  const cam = await standIn({ port: 0, token: TOKEN, secure: true, size: "600x800" });
  const url = `rtsps://127.0.0.1:${cam.port}/${TOKEN}?enableSrtp`;
  const gone = () => until(() => cam.watching() === 0, 2500);
  try {
    const jpeg = await snapshot(url).then((j) => j, (e) => e.message);
    ok("10 rtsps with a self-made certificate and ?enableSrtp: one picture", isJpeg(jpeg), isJpeg(jpeg) ? jpeg.length : jpeg);
    ok("11 …and the test picture leaves the camera afterwards", await gone(), cam.watching());
    const wrong = await snapshot(`rtsps://127.0.0.1:${cam.port}/wrong-token?enableSrtp`).then(() => "a picture", (e) => e.message);
    ok("12 a wrong token → \"The camera doesn't know this address\"", wrong === REASONS.missing, wrong);

    let n = 0, last = null; const ends = [];
    const stop = watch(url, { onPicture: (j) => { n++; last = j; }, onEnd: (x) => ends.push(x) });
    await until(() => n >= 5);
    const on = cam.watching();
    stop();
    const left = await gone(), after = n;
    await sleep(600);
    ok("13 watch gives picture after picture; stop() disconnects the camera, quietly", on === 1 && after >= 5 && isJpeg(last) && left && n === after && !ends.length, { on, after, later: n, ends });

    // ---- the node helper (what the screen talks to) ----
    const secretsFile = (cameras) => fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ cameras }));
    secretsFile({ "front-door": { url }, "side-door": { url }, "no-address": { url: "" } });
    const h = require(path.join(REPO, "modules", "MMM-OpenSky-Camera", "node_helper.js"));
    const sent = [];
    let autoAck = false;
    const tell = (what, key = "front-door") => h.socketNotificationReceived(what, { key });
    h.sendSocketNotification = (what, p) => { sent.push([what, p]); if (autoAck && what === "OS_CAM_PICTURE") setImmediate(() => tell("OS_CAM_SHOWN", p.key)); };
    const count = (what, key) => sent.filter(([w, p]) => w === what && (!key || p.key === key)).length;
    h.start();

    tell("OS_CAM_START");
    await until(() => count("OS_CAM_PICTURE") >= 1);
    await sleep(1500);
    const unanswered = count("OS_CAM_PICTURE");
    tell("OS_CAM_SHOWN");
    await until(() => count("OS_CAM_PICTURE") >= 2, 2000);
    ok("14 helper: never more than one unanswered picture; the next one goes when the page says it drew it", unanswered === 1 && count("OS_CAM_PICTURE") === 2 && isJpeg(sent[0][1].jpeg), { unanswered, then: count("OS_CAM_PICTURE") });

    autoAck = true; tell("OS_CAM_SHOWN");
    tell("OS_CAM_STOP", "side-door");   // another camera's page: not ours
    const before = count("OS_CAM_PICTURE");
    await until(() => count("OS_CAM_PICTURE") > before + 3, 3000);
    const kept = count("OS_CAM_PICTURE") > before + 3;
    tell("OS_CAM_STOP");
    const stopped = await gone(), atStop = count("OS_CAM_PICTURE");
    await sleep(700);
    ok("15 helper: STOP ends the stream (another camera's STOP doesn't)", kept && stopped && count("OS_CAM_PICTURE") === atStop && h.live === null, { kept, stopped, watching: cam.watching() });

    sent.length = 0;
    tell("OS_CAM_START");
    await until(() => count("OS_CAM_PICTURE") >= 3);
    cam.hangUp();
    await until(() => count("OS_CAM_RETRY") === 1, 5000);
    const at = sent.length;
    await until(() => sent.slice(at).filter(([w]) => w === "OS_CAM_PICTURE").length >= 3);
    ok("16 helper: the camera hangs up → OS_CAM_RETRY, then pictures again, no error", count("OS_CAM_RETRY") === 1 && sent.slice(at).filter(([w]) => w === "OS_CAM_PICTURE").length >= 3 && !count("OS_CAM_ERROR") && cam.watching() === 1,
      { retry: count("OS_CAM_RETRY"), errors: count("OS_CAM_ERROR"), watching: cam.watching() });

    // a slow screen is still drawing when the camera hangs up: a newer picture is waiting its turn
    autoAck = false; sent.length = 0;
    tell("OS_CAM_SHOWN");
    await until(() => count("OS_CAM_PICTURE") >= 1);
    await sleep(500);
    cam.hangUp();
    await until(() => count("OS_CAM_RETRY") === 1, 5000);
    const retryAt = sent.length;
    tell("OS_CAM_SHOWN");   // the page finishes drawing
    await sleep(100);       // (the new stream isn't up yet: it starts after 1.5 s)
    const stale = sent.slice(retryAt).filter(([w]) => w === "OS_CAM_PICTURE").length;
    ok("16b helper: after OS_CAM_RETRY no picture from before the hang-up is sent (it would show as \"Live\")", stale === 0, { stale });
    autoAck = true; tell("OS_CAM_SHOWN");
    await until(() => cam.watching() === 1 && count("OS_CAM_PICTURE") >= 4);

    // the page was closed or reloaded: it stops answering
    autoAck = false;
    await sleep(500);
    h.live.sentAt = Date.now() - 16000;   // (instead of waiting the 15 s)
    ok("17 helper: a page that stops answering ends the stream", await gone() && h.live === null, cam.watching());

    sent.length = 0; autoAck = true;
    tell("OS_CAM_START");
    await until(() => count("OS_CAM_PICTURE") >= 2);
    tell("OS_CAM_START", "side-door");
    await until(() => count("OS_CAM_PICTURE", "side-door") >= 2);
    await sleep(500);
    const one = cam.watching();
    tell("OS_CAM_STOP", "side-door");
    ok("18 helper: one camera at a time — opening another ends the first", one === 1 && count("OS_CAM_PICTURE", "side-door") >= 2 && await gone(), one);

    sent.length = 0;
    tell("OS_CAM_START", "no-address");
    tell("OS_CAM_START", "attic");
    tell("OS_CAM_START", "../x");
    h.socketNotificationReceived("OS_CAM_START", null);
    ok("19 helper: no address set → an error that says where to add it (odd camera names are ignored)",
      sent.length === 2 && sent.every(([w, p]) => w === "OS_CAM_ERROR" && /no address yet/.test(p.message)) && cam.watching() === 0, sent);

    // a camera that is switched off for good: one retry, then the reason
    const cam2 = await standIn({ port: 0, token: TOKEN, size: "320x240" });
    secretsFile({ "front-door": { url: `rtsp://127.0.0.1:${cam2.port}/${TOKEN}` } });
    sent.length = 0;
    tell("OS_CAM_START");
    await until(() => count("OS_CAM_PICTURE") >= 2);
    cam2.close();
    await until(() => count("OS_CAM_ERROR") === 1, 15000);
    const err = sent.find(([w]) => w === "OS_CAM_ERROR");
    ok("19b helper: switched off after working → reconnecting, then \"Couldn't reach the camera\"", count("OS_CAM_RETRY") === 1 && err && err[1].message === REASONS.offline && h.live === null, err && err[1].message);
    h.stop();

    // everything the helper sent to the page, without the picture bytes
    const all = [];
    h.sendSocketNotification = (w, p) => all.push([w, p]);
    secretsFile({ "front-door": { url: `rtsps://127.0.0.1:${cam.port}/an-old-address` } });
    tell("OS_CAM_START");
    await until(() => all.length >= 1);
    const texts = JSON.stringify([...sent, ...all].map(([w, p]) => [w, { ...p, jpeg: undefined }]));
    ok("19c helper: a refused address → the plain message; nothing sent to the page holds the token", all[0] && all[0][1].message === REASONS.missing && !texts.includes(TOKEN) && !texts.includes("an-old-address") && !texts.includes("rtsp"), all[0] && [all[0][0], all[0][1].message]);
    h.stop();
  } finally { cam.close(); }
}
