// Camera pages (RTSP, e.g. a UniFi Protect doorbell) against a stand-in rtsps camera: nothing streams until the page is
// opened, the live picture shows and moves, the stream stops when the page is left or the screen sleeps, the pause after
// a while without a touch, a camera that hangs up, a wrong address — and the private token never reaches the page or log.
// Needs ffmpeg and openssl.
const standIn = require("../fixtures/rtsp-camera.js");
const PORT = 8554, TOKEN = "TestersDoorToken9x", WRONG = "NotTheRightToken42";
const starting = standIn({ port: PORT, token: TOKEN, secure: true });   // 1200×1600, tall like a doorbell's

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, ms = 12000) => { const end = Date.now() + ms; while (!(await fn()) && Date.now() < end) await h.sleep(150); return fn(); };
  const cam = await starting;
  try {
    const root = (key) => `.opensky-camera-${key} .ocm-root`;
    const view = (key = "front-door") => page.evaluate((sel) => {
      const r = document.querySelector(sel);
      if (!r) return {};
      const q = (s) => r.querySelector(s), shown = (el) => !!el && !el.hidden && getComputedStyle(el).display !== "none";
      const c = q(".ocm-view");
      let lit = 0, hash = 0;
      if (shown(c) && c.width > 1) {
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4 * 97) { if (d[i] + d[i + 1] + d[i + 2] > 60) lit++; hash = (hash * 31 + d[i] + 3 * d[i + 1] + 7 * d[i + 2]) | 0; }
      }
      return { canvas: shown(c), size: [c.width, c.height], lit, hash, live: shown(q(".ocm-live")) && q(".ocm-live").textContent.trim(), card: shown(q(".ocm-card")),
        state: q(".ocm-card").dataset.state, status: q(".ocm-status").textContent, sub: q(".ocm-sub").textContent, button: shown(q(".ocm-btn")) && q(".ocm-btn").textContent, title: q(".ocm-title").textContent };
    }, root(key));
    const isLive = async () => { const v = await view(); return !!(v.canvas && v.lit > 100 && v.live === "Live" && !v.card && cam.watching() === 1); };
    const off = async (ms = 2000) => { const t = Date.now(); await until(() => cam.watching() === 0, ms); return { watching: cam.watching(), ms: Date.now() - t }; };
    const sidebar = (fn) => page.evaluate(`(${fn})(MM.getModules().withClass("MMM-OpenSky-Sidebar")[0])`);
    const go = (p) => h.tap(`.os-page-${p}`);

    const cfg = await page.evaluate(() => fetch("/config/").then((r) => r.text()));
    ok("network-visible config: the camera pages, but no token and no rtsp address", cfg.includes("opensky-camera-front-door") && !cfg.includes(TOKEN) && !cfg.includes(WRONG) && !/rtsps?:\/\//i.test(cfg));
    ok("nothing streams before the page is opened", cam.watching() === 0 && cam.seen.plays === 0, { watching: cam.watching(), plays: cam.seen.plays });
    ok("the sidebar has a tile for each camera, with its title", await page.evaluate(() => /Front Door/.test(document.querySelector(".os-page-front-door")?.textContent || "") && /Back Door/.test(document.querySelector(".os-page-back-door")?.textContent || "")));

    await go("front-door");
    await until(isLive);
    const a = await view(); await h.sleep(900); const b = await view();
    ok("tapping the tile shows a live picture: visible, not black, \"Live\"", await isLive() && a.title === "Front Door", a);
    ok("…and it moves", a.hash !== b.hash, [a.hash, b.hash]);
    const g = await page.evaluate((sel) => {
      const r = document.querySelector(sel), c = r.querySelector(".ocm-view");
      const box = (e) => { const x = e.getBoundingClientRect(); return { l: x.left, t: x.top, r: x.right, b: x.bottom, w: x.width, h: x.height }; };
      const rb = box(r), cb = box(c), side = document.querySelector(".os-page-home").getBoundingClientRect();
      // nothing lies over the picture's area
      const clear = [0.5, 0.03, 0.97].flatMap((fx) => [0.5, 0.03, 0.97].map((fy) => r.contains(document.elementFromPoint(rb.l + rb.w * fx, rb.t + rb.h * fy)))).every(Boolean);
      return { root: rb, canvas: cb, fit: getComputedStyle(c).objectFit, size: [c.width, c.height], screen: [innerWidth, innerHeight], sideRight: side.right, clear };
    }, root("front-door"));
    ok("the whole tall picture fits inside the page (not cropped), beside the sidebar, nothing over it",
      g.fit === "contain" && Math.abs(g.size[0] / g.size[1] - 0.75) < 0.01 && g.canvas.l >= g.root.l - 1 && g.canvas.t >= g.root.t - 1 && g.canvas.r <= g.root.r + 1 && g.canvas.b <= g.root.b + 1 &&
      g.root.l >= g.sideRight && g.root.t >= 0 && g.root.r <= g.screen[0] && g.root.b <= g.screen[1] && g.root.h > g.screen[1] * 0.7 && g.clear, g);
    await h.shot("camera-live");

    await go("home");
    let s = await off();
    await h.sleep(400);
    let v = await view();
    ok("going Home stops the stream within 2 s and clears the picture", s.watching === 0 && !v.canvas && !v.live && v.size[0] === 1, { ...s, canvas: v.canvas, size: v.size });
    await go("front-door");
    ok("coming back streams again", !!(await until(isLive)), await view());
    await go("home"); await h.sleep(60); await go("front-door"); await h.sleep(60); await go("home"); await h.sleep(60); await go("front-door");
    await until(isLive); await h.sleep(1000);
    ok("flicking between Home and the camera ends with one live stream", await isLive(), { watching: cam.watching() });

    cam.hangUp();
    ok("the camera hangs up → \"Reconnecting…\"", !!(await until(async () => /Reconnecting/.test((await view()).status) && (await view()).card, 5000)), await view());
    ok("…and the picture comes back by itself", !!(await until(isLive)), await view());

    await sidebar("(sb) => sb.softSleep(true)");   // (sends OPENSKY_SCREEN_SLEEP true)
    s = await off();
    v = await view();
    ok("screen sleep stops the stream and clears the picture", s.watching === 0 && !v.canvas, { ...s, canvas: v.canvas });
    h.log(`NOTE  while asleep the page holds: canvas ${v.canvas}, card ${v.card} (only the sleep cover hides it)`);
    await sidebar("(sb) => sb.wake()");            // (sends false)
    ok("waking the screen streams again", !!(await until(isLive)), await view());

    await page.evaluate(() => { MM.getModules().withClass("opensky-camera-front-door")[0].lastTouch = Date.now() - 6 * 60 * 1000; });
    await until(async () => (await view()).status === "Paused", 7000);
    s = await off();
    v = await view();
    ok("5 minutes without a touch → \"Paused\" + \"Keep watching\", stream stopped", v.status === "Paused" && v.button === "Keep watching" && v.card && !v.live && s.watching === 0, v);
    ok("paused: the old picture isn't left up (it would look like what's outside now)", !v.canvas, { canvas: v.canvas, lit: v.lit });
    await h.shot("camera-paused");
    await h.tap(`${root("front-door")} .ocm-btn`);
    ok("\"Keep watching\" shows the live picture again", !!(await until(isLive)), await view());

    // a camera whose address is wrong
    const plays = cam.seen.plays;
    await go("back-door");
    await until(async () => (await view("back-door")).state === "error");
    s = await off();
    v = await view("back-door");
    ok("switching to another camera stops the first one", s.watching === 0 && !(await view()).canvas, s);
    ok("wrong token → a plain message and \"Try again\", no picture", v.status === "No picture" && /doesn't know this address/.test(v.sub) && v.button === "Try again" && !v.canvas && !v.live && cam.seen.plays === plays, v);
    await h.shot("camera-error");
    await page.evaluate(() => document.body.classList.add("os-dark"));
    await h.sleep(400);
    await h.shot("camera-error-dark");
    await page.evaluate(() => document.body.classList.remove("os-dark"));
    await h.tap(`${root("back-door")} .ocm-btn`);
    const connecting = (await view("back-door")).state;
    await until(async () => (await view("back-door")).state === "error");
    ok("\"Try again\" connects once more (and says why again)", connecting === "connecting" && (await view("back-door")).button === "Try again", { connecting, then: await view("back-door") });

    await go("front-door");
    await until(isLive);
    await go("home");
    ok("at the end nothing is left streaming", (await off()).watching === 0);
    ok("the token never reaches MagicMirror's log", !h.serverLog().includes(TOKEN) && !h.serverLog().includes(WRONG));
  } finally { cam.close(); }

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => {
  s.cameras = { "front-door": { title: "Front Door" }, "back-door": { title: "Back Door" } };
  s.pages = ["home", "front-door", "back-door", "timer"];
};
module.exports.patchSecrets = (s) => {
  s.cameras = { "front-door": { url: `rtsps://127.0.0.1:${PORT}/${TOKEN}?enableSrtp` }, "back-door": { url: `rtsps://127.0.0.1:${PORT}/${WRONG}?enableSrtp` } };
};
