// Photos from Dropbox on the screen, against a fake Dropbox: the empty card says where to put photos, then the photos
// show on Home and are kept on the Pi; the phone page's Photos card has Dropbox chosen (in the family's language too).
const fs = require("fs"), path = require("path"), http = require("http");
const OUT = path.join(__dirname, "..", "out");
const CACHE = path.join(OUT, "dropbox-photo-cache");
fs.rmSync(CACHE, { recursive: true, force: true });

// a stand-in for Dropbox (sign-in, API and content) on port 8088
const PORT = 8088, REFRESH = "rt-testers-refresh-token", ACCESS = "sl.testers-access-token";
const FIX = path.join(__dirname, "..", "fixtures", "photos");
const F = { files: [], folder: false, fetched: 0 };
const fake = http.createServer((req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString();
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj === undefined ? null : obj)); };
    if (req.url === "/oauth2/token") return send(200, { access_token: ACCESS, expires_in: 14400 });
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return send(401, { error_summary: "invalid_access_token/.." });
    if (req.url === "/2/files/list_folder") return F.folder ? send(200, { entries: F.files.map((name) => ({ ".tag": "file", name, path_lower: `/photos/${name}`, rev: "r1", size: 1000 })), has_more: false }) : send(409, { error_summary: "path/not_found/.." });
    if (req.url === "/2/files/create_folder_v2") { F.folder = true; return send(200, {}); }
    if (req.url === "/2/files/get_thumbnail_v2") {
      const name = path.basename(JSON.parse(req.headers["dropbox-api-arg"]).resource.path);
      F.fetched++;
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      return res.end(fs.readFileSync(path.join(FIX, name.startsWith("2026-") ? "landscape-1.jpg" : name)));
    }
    send(404, { error_summary: "unknown/.." });
  });
});
fake.listen(PORT, "127.0.0.1"); fake.unref();

module.exports = async (page, h, app) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 60) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  const card = () => page.evaluate(() => {
    const c = document.querySelector(".hd-photo"), m = c.querySelector(".hd-photo-msg"), img = c.querySelector(".hd-ph-layer.shown img"), cap = c.querySelector(".hd-ph-layer.shown .hd-ph-caption");
    return { msg: m ? m.textContent : "", img: !!(img && img.naturalWidth), src: img ? img.getAttribute("src") : "", caption: cap ? cap.textContent : "" };
  });

  ok("no photos yet: the card says where to put them, and the Photos folder is made", await until(async () => /Add photos in Dropbox\nPut them in the Photos folder/.test((await card()).msg)) && F.folder, await card());
  await h.shot("dropbox-photos-empty");

  // photos arrive; start the source afresh (as a restart does) rather than wait 10 minutes
  F.files = ["2026-07-04 15.30.12.jpg"];
  await page.evaluate(() => { const m = MM.getModules().withClass("MMM-OpenSky-Home")[0]; const p = m.config.photos; m.sendSocketNotification("PHOTO_INIT", { provider: p.provider }); m.nextPhoto(); });
  await until(async () => (await card()).img);
  const shown = await card();
  ok("the Dropbox photo shows on Home, with the date from its camera-upload name", shown.img && /^\/opensky-photo\/[0-9a-f]{20}$/.test(shown.src) && /2026/.test(shown.caption), shown);
  await h.sleep(1500);
  await h.shot("dropbox-photos-home");
  ok("a copy is kept on the Pi, fetched once", fs.readdirSync(CACHE).length === 1 && F.fetched === 1, { files: fs.readdirSync(CACHE).length, fetched: F.fetched });

  // ---- the phone page ----
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETUP_OPEN"));
  await until(() => page.evaluate(() => document.querySelectorAll(".osu-code span").length === 6));
  const code = await page.evaluate(() => [...document.querySelectorAll(".osu-code span")].map((s) => s.textContent).join(""));
  await app.evaluate(({ BrowserWindow }) => { const w = new BrowserWindow({ width: 390, height: 844, show: true }); w.loadURL("http://localhost:8091/"); });
  const phone = await app.waitForEvent("window", { timeout: 20000 });
  await phone.waitForLoadState();
  await until(() => phone.evaluate(() => !!document.querySelector(".code-input")));
  await phone.fill(".code-input", code);
  await until(() => phone.evaluate(() => !!document.querySelector("#photos")));
  const photos = () => phone.evaluate(() => document.querySelector("#photos").textContent);
  await until(async () => /Dropbox is connected/.test(await photos()));
  ok("the Photos card: Dropbox chosen, connected, says where the photos go", /Dropbox is connected ✓/.test(await photos()) && /Put photos in the Photos folder/.test(await photos()), await photos());
  await phone.evaluate(() => document.querySelector("#photos").scrollIntoView()); await h.sleep(600);
  await (await phone.$("#photos")).screenshot({ path: path.join(OUT, "phone-dropbox-photos.png") });
  await phone.evaluate(() => { const s = [...document.querySelectorAll("#family select.input")].find((x) => [...x.options].some((o) => o.value === "es")); s.value = "es"; s.dispatchEvent(new Event("change")); });
  await until(async () => /Dropbox está conectado/.test(await photos()));
  ok("…and in Spanish", /Dropbox está conectado ✓/.test(await photos()) && /Pon las fotos en la carpeta Photos/.test(await photos()), await photos());

  ok("no token in MagicMirror's log", !h.serverLog().includes(REFRESH) && !h.serverLog().includes(ACCESS));
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => { s.photos = { ...(s.photos || {}), enabled: true, provider: "dropbox", intervalSeconds: 5 }; };
module.exports.patchSecrets = (s) => { s.dropbox = { appKey: "testersappkey01", refreshToken: REFRESH }; };
module.exports.env = { OPENSKY_DROPBOX_API_URL: `http://127.0.0.1:${PORT}`, OPENSKY_DROPBOX_CONTENT_URL: `http://127.0.0.1:${PORT}`, OPENSKY_PHOTO_CACHE: CACHE };
