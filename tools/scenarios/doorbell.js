// The doorbell's ring (opensky.json → cameras.<key>.ring, lib/ring.js) against a stand-in rtsps camera: a call to
// /ring/<token> brings the camera up with its live picture, from Home, from screen sleep, from the photo frame or over
// Settings; untouched, the screen goes back to what it was doing; touched, it stays. No token in the log or /config/.
// Needs ffmpeg and openssl. (ringSeconds is set to 1: the screen's own minimum is 10 s.)
const http = require("http"), path = require("path");
const { execFileSync } = require("child_process");
const standIn = require("../fixtures/rtsp-camera.js");
const OUT = path.join(__dirname, "..", "out");
const PORT = 8558, CAMTOKEN = "TestersDoorToken9x";
const RING = "TestersRingToken_0123456789abcdef", QUIET = "TestersQuietToken_0123456789abcde";
const SILENT = "TestersSilentToken_0123456789abcd";   // a doorbell with its chime off (ringSound: false)
// a free port for the ring listener (settings are patched synchronously, so ask a child process)
const RING_PORT = Number(execFileSync(process.execPath, ["-e", "const s=require('net').createServer();s.listen(0,()=>{process.stdout.write(String(s.address().port));s.close()})"]));
const starting = standIn({ port: PORT, token: CAMTOKEN, secure: true, size: "600x800" });

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, ms = 12000) => { const end = Date.now() + ms; while (!(await fn()) && Date.now() < end) await h.sleep(150); return fn(); };
  const cam = await starting;
  try {
    const ring = (token = RING, method = "GET") => new Promise((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: RING_PORT, path: `/ring/${token}`, method, agent: false }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on("error", (e) => resolve(e.code));
      req.end();
    });
    const sidebar = (fn) => page.evaluate(`(${fn})(MM.getModules().withClass("MMM-OpenSky-Sidebar")[0])`);
    const state = () => page.evaluate(() => {
      const sb = MM.getModules().withClass("MMM-OpenSky-Sidebar")[0];
      const root = document.querySelector(".opensky-camera-front-door .ocm-root"), c = root.querySelector(".ocm-view");
      const r = root.getBoundingClientRect(), top = r.width ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      let lit = 0;
      if (!c.hidden && c.width > 1) { const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++; }
      return { page: (document.querySelector(".os-tile.active") || {}).dataset?.key, onTop: !!top && root.contains(top), lit, live: !root.querySelector(".ocm-live").hidden,
        card: !root.querySelector(".ocm-card").hidden, status: root.querySelector(".ocm-status").textContent, asleep: sb.isAsleep(), frame: !!document.querySelector(".os-frame.shown"),
        settings: MM.getModules().withClass("MMM-OpenSky-Settings")[0]?.isOpen() || false };
    });
    const showing = async () => { const v = await state(); return v.page === "page-front-door" && v.onTop && v.live && v.lit > 50 && !v.card && !v.asleep && !v.frame && cam.watching() === 1; };
    const on = async (key) => (await state()).page === `page-${key}`;
    const go = async (key) => { await h.tap(`.os-page-${key}`); await h.sleep(800); };
    const touch = async () => { const b = await h.box(".opensky-camera-front-door .ocm-root"); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    const stopped = () => until(() => cam.watching() === 0, 3000);
    const since = (t) => (Date.now() - t) / 1000;

    // every tone the screen makes, noted as it is made
    await page.evaluate(() => {
      const make = AudioContext.prototype.createOscillator;
      window.testTones = [];
      AudioContext.prototype.createOscillator = function () { const osc = make.call(this); window.testTones.push(osc); return osc; };
    });
    const tones = () => page.evaluate(() => window.testTones.map((o) => Math.round(o.frequency.value)));
    const hush = () => page.evaluate(() => { window.testTones.length = 0; });

    const cfg = await page.evaluate(() => fetch("/config/").then((r) => r.text()));
    ok("network-visible config: ring is on, but no ring token and no camera address", /"?ring"?:\s*true/.test(cfg) && !cfg.includes(RING) && !cfg.includes(QUIET) && !cfg.includes(SILENT) && !cfg.includes(CAMTOKEN) && !/rtsps?:\/\//i.test(cfg));
    await go("home");

    ok("a wrong token, and a camera without ring on: 404", (await ring("x".repeat(33))) === 404 && (await ring(QUIET)) === 404);
    await h.sleep(1500);
    ok("…and the screen stays on Home, nothing streams", (await on("home")) && cam.watching() === 0, await state());

    // ---- from Home, untouched ----
    let t = Date.now();
    let status = await ring();
    const up = await until(showing);
    ok("a ring from Home → the camera page with its live picture", status === 200 && !!up, { status, seconds: since(t), ...(await state()) });
    await h.sleep(1000);
    await h.shot("doorbell-ring");
    await h.sleep(Math.max(0, 7000 - (Date.now() - t)));
    ok("it is still showing after 7 s", await showing(), await state());
    await until(() => on("home"), 8000);
    ok("untouched, it returns to Home after the 10 s minimum (ringSeconds 1)", (await on("home")) && since(t) >= 9.5 && since(t) < 14, { seconds: since(t) });
    ok("…and the stream stops", await stopped(), cam.watching());

    // ---- touched: stays ----
    t = Date.now();
    await ring(RING, "POST");
    await until(showing);
    await h.sleep(1500);
    await touch();
    await h.sleep(12000);
    ok("touched while showing → it stays on the camera", await showing(), { seconds: since(t), ...(await state()) });

    // ---- from soft sleep ----
    await go("home");
    await sidebar("(sb) => sb.softSleep(true)");
    await h.sleep(1000);
    ok("(asleep, nothing streaming)", (await state()).asleep && (await stopped()));
    t = Date.now();
    await ring();
    await until(showing);
    ok("a ring while asleep → wakes and shows the live picture", await showing(), await state());
    await h.shot("doorbell-from-sleep");
    await until(async () => (await state()).asleep, 14000);
    await h.sleep(600);
    let v = await state();
    ok("untouched, it goes back to sleep on the page it was on", v.asleep && v.page === "page-home" && since(t) >= 9.5, { seconds: since(t), ...v });
    ok("…and the stream stops", await stopped(), cam.watching());
    await sidebar("(sb) => sb.wake()");
    await h.sleep(1000);

    // asleep while on the camera page itself
    await go("front-door");
    await until(showing);
    await sidebar("(sb) => sb.softSleep(true)");
    await stopped();
    await h.sleep(3500);
    await ring();
    await until(showing);
    ok("a ring while asleep on the camera page → wakes with the picture", await showing(), await state());
    await until(async () => (await state()).asleep, 14000);
    await h.sleep(600);
    ok("…and sleeps again, stream stopped", (await state()).asleep && (await stopped()), await state());
    await sidebar("(sb) => sb.wake()");
    await h.sleep(1000);

    // ---- already on the camera page, paused ----
    await go("home");
    await go("front-door");
    await until(showing);
    await page.evaluate(() => { MM.getModules().withClass("opensky-camera-front-door")[0].lastTouch = Date.now() - 6 * 60 * 1000; });
    await until(async () => (await state()).status === "Paused", 7000);
    ok("(on the camera page, paused)", (await state()).status === "Paused" && (await stopped()), await state());
    t = Date.now();
    await ring();
    await until(showing, 6000);
    ok("a ring restarts the paused video", await showing(), { seconds: since(t), ...(await state()) });
    await h.sleep(12000);
    ok("…and it stays on the camera page, where it was", await showing(), await state());

    // ---- a second ring during the first ----
    await go("timer");
    t = Date.now();
    await ring();
    await until(showing);
    await h.sleep(Math.max(0, 6000 - (Date.now() - t)));
    const t2 = Date.now();
    await ring();
    await h.sleep(Math.max(0, 12000 - (Date.now() - t)));
    ok("a second ring keeps the camera up (its own 10 s start over)", await showing(), await state());
    await until(() => on("timer"), 8000);
    ok("…then returns to where the screen was before the first ring", (await on("timer")) && since(t2) >= 9.5, { fromSecond: since(t2), ...(await state()) });

    // …also when the first one woke the screen
    await go("home");
    await sidebar("(sb) => sb.softSleep(true)");
    await h.sleep(3500);
    await ring();
    await until(showing);
    await h.sleep(4000);
    await ring();
    await until(async () => (await state()).asleep, 16000);
    await h.sleep(600);
    v = await state();
    ok("two rings while asleep → still goes back to sleep, on Home", v.asleep && v.page === "page-home", v);
    await sidebar("(sb) => sb.wake()");
    await h.sleep(1000);

    // ---- from the photo frame ----
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_FRAME_REQUEST"));
    ok("(photo frame on)", !!(await until(async () => (await state()).frame, 6000)), await state());
    await h.sleep(3500);
    await ring();
    await until(showing);
    ok("a ring during the photo frame → the camera, frame gone", await showing(), await state());
    await until(async () => (await state()).frame, 14000);
    v = await state();
    ok("untouched, the photo frame comes back (over Home)", v.frame && v.page === "page-home" && (await stopped()), v);
    await page.mouse.click(600, 400);
    await h.sleep(800);

    // ---- over Settings ----
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
    await h.sleep(800);
    ok("(Settings open)", (await state()).settings);
    await h.sleep(2000);
    await ring();
    await until(showing);
    ok("a ring closes Settings and shows the camera", (await showing()) && !(await state()).settings, await state());

    // ---- the chime ----
    await go("home");
    await h.sleep(3500);
    await hush();
    await ring();
    await h.sleep(1000);
    const once = await tones();
    const audio = await page.evaluate(() => MM.getModules().withClass("opensky-camera-front-door")[0].audio?.state);
    ok("a ring plays the chime once: two tones, ding then dong", once.join() === "659,523" && audio === "running", { tones: once, audio });
    const again = await ring();
    await h.sleep(1000);
    ok("a repeat within 3 s plays none", again === 200 && (await tones()).length === 2, { status: again, tones: await tones() });
    await go("home");
    await h.sleep(3500);
    await hush();
    const silent = await ring(SILENT);
    const came = await until(() => on("side-door"));
    await h.sleep(1500);
    ok("a camera with ringSound false comes up without a chime", silent === 200 && !!came && (await tones()).length === 0, { status: silent, tones: await tones(), ...(await state()) });

    const log = h.serverLog();
    ok("MagicMirror's log notes the ring, and never holds a token", /doorbell ring: "front-door"/.test(log) && ![RING, QUIET, SILENT, CAMTOKEN].some((s) => log.includes(s)));
    const cfg2 = await page.evaluate(() => fetch("/config/").then((r) => r.text()));
    ok("…nor does /config/", ![RING, QUIET, SILENT, CAMTOKEN].some((s) => cfg2.includes(s)));
  } finally { cam.close(); }

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => {
  s.cameras = { "front-door": { title: "Front Door", ring: true, ringSeconds: 1 }, "back-door": { title: "Back Door" }, "side-door": { title: "Side Door", ring: true, ringSound: false, ringSeconds: 1 } };
  s.doorbell = { port: RING_PORT };
  s.pages = ["home", "front-door", "back-door", "side-door", "timer"];
  s.photos = { ...s.photos, folder: path.join(__dirname, "..", "fixtures", "photos") };
};
module.exports.patchSecrets = (s) => {
  const url = `rtsps://127.0.0.1:${PORT}/${CAMTOKEN}?enableSrtp`;
  s.cameras = { "front-door": { url, ringToken: RING }, "back-door": { url, ringToken: QUIET }, "side-door": { url, ringToken: SILENT } };
};
