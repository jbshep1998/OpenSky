// Unit test for the Dropbox photo provider (lib/photos.js + lib/dropbox.js) against a fake Dropbox (API + content).
// Fictional values only. Run: node tools/test-dropbox-photos.js
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-dbxp-"));
const SECRETS = path.join(T, "secrets.json"), CACHE = path.join(T, "cache");
const REFRESH = "rt-testers-refresh-token";
Object.assign(process.env, { OPENSKY_SECRETS: SECRETS, OPENSKY_PHOTO_CACHE: CACHE });
const connect = () => fs.writeFileSync(SECRETS, JSON.stringify({ dropbox: { appKey: "testersappkey01", refreshToken: REFRESH } }));
fs.writeFileSync(SECRETS, "{}");

let pass = 0, fail = 0;
const ok = (k, v, i) => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const said = async (p) => { try { await p; return ""; } catch (e) { return e.message; } };

/* ---------------- the fake Dropbox ---------------- */
const FIX = path.join(__dirname, "fixtures", "photos");
const WIDE = fs.readFileSync(path.join(FIX, "landscape-1.jpg")), TALL = fs.readFileSync(path.join(FIX, "portrait-1.jpg"));
const F = { files: [], folder: true, page: 2, requests: [] };
const file = (p, more) => ({ ".tag": "file", name: p.split("/").pop(), path_lower: p.toLowerCase(), path_display: p, rev: "r1", size: 1000, ...more });
const listing = (from) => ({ entries: F.files.slice(from, from + F.page), cursor: String(from + F.page), has_more: from + F.page < F.files.length });
const serve = (host) => (req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString(), route = new URL(req.url, "http://x").pathname;
    const q = { host, route, headers: req.headers, raw };
    F.requests.push(q);
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj === undefined ? null : obj)); };
    const err = (code, summary) => send(code, { error_summary: summary });
    if (route === "/oauth2/token") return send(200, { access_token: "sl.testers-access", expires_in: 14400 });
    if (req.headers.authorization !== "Bearer sl.testers-access") return err(401, "expired_access_token/..");
    if (host === "api") {
      const a = raw ? JSON.parse(raw) : {};
      if (route === "/2/files/list_folder") { q.arg = a; return F.folder ? send(200, listing(0)) : err(409, "path/not_found/.."); }
      if (route === "/2/files/list_folder/continue") return send(200, listing(Number(a.cursor)));
      if (route === "/2/files/create_folder_v2") { q.arg = a; F.folder = true; return send(200, { metadata: {} }); }
    }
    if (host === "content" && route === "/2/files/get_thumbnail_v2") {
      try { q.arg = JSON.parse(req.headers["dropbox-api-arg"]); } catch (e) { return err(400, "bad_arg"); }
      const p = q.arg.resource.path;
      if (/broken/.test(p)) return err(409, "unsupported_image/..");
      if (!F.files.some((f) => f.path_lower === p)) return err(409, "path/not_found/..");
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      return res.end(/tall/.test(p) ? TALL : WIDE);
    }
    return err(404, "unknown_route");
  });
};
const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)));

(async () => {
  const apiServer = http.createServer(serve("api")), contentServer = http.createServer(serve("content"));
  const API = await listen(apiServer), CONTENT = await listen(contentServer);
  const gone = http.createServer(); const DEAD = await listen(gone); await new Promise((r) => gone.close(r));   // nothing listens here
  const online = () => Object.assign(process.env, { OPENSKY_DROPBOX_API_URL: API, OPENSKY_DROPBOX_CONTENT_URL: CONTENT });
  const offline = () => Object.assign(process.env, { OPENSKY_DROPBOX_API_URL: DEAD, OPENSKY_DROPBOX_CONTENT_URL: DEAD });
  online();
  const { createPhotoSource } = require("../lib/photos.js");
  const source = () => createPhotoSource({ provider: "dropbox" }, () => null);
  const hits = (route) => F.requests.filter((r) => r.route === route);
  const thumbs = () => hits("/2/files/get_thumbnail_v2");
  const cached = () => { try { return fs.readdirSync(CACHE).sort(); } catch (e) { return []; } };
  const turns = async (src, n) => { const out = []; for (let i = 0; i < n; i++) out.push(...(await src.next()).photos); return out; };
  // the list is looked at again after 10 minutes
  const realNow = Date.now; let ahead = 0; Date.now = () => realNow() + ahead;
  const later = () => { ahead += 11 * 60 * 1000; };

  /* ---------- not connected ---------- */
  const off = await said(source().next());
  ok("1 not connected → says to connect it from phone setup, without asking Dropbox", /Dropbox isn't connected.*phone setup/.test(off) && !F.requests.length, off);
  connect();

  /* ---------- an empty Dropbox ---------- */
  F.folder = false;
  const none = await said(source().next());
  const made = hits("/2/files/create_folder_v2");
  ok("2 no Photos folder yet → it is made, and the screen says there are no photos", /no photos/.test(none) && made.length === 1 && made[0].arg.path === "/Photos", { none, made: made.map((r) => r.arg) });

  /* ---------- listing ---------- */
  F.files = [
    { ".tag": "folder", name: "Trip", path_lower: "/photos/trip" },
    file("/Photos/wide.jpg"), file("/Photos/Trip/tall-1.JPG"), file("/Photos/Trip/Deep/tall-2.jpeg"),
    file("/Photos/2026-07-04 15.30.12.jpg"), file("/Photos/Zoë 🎂 à la plage.png"),
    file("/Photos/notes.txt"), file("/Photos/movie.mov"), file("/Photos/.hidden.jpg"), file("/Photos/Screenshot 2026.png"),
    file("/Photos/huge.jpg", { size: 21 * 1048576 })
  ];
  F.requests = [];
  let src = source();
  const seen = new Map((await turns(src, 12)).map((p) => [p.id, p]));
  const asked = () => [...new Set(thumbs().map((r) => r.arg.resource.path))].sort();
  const list = hits("/2/files/list_folder");
  ok("3 lists /Photos with sub-folders, over all pages, once", list.length === 1 && list[0].arg.path === "/Photos" && list[0].arg.recursive === true && hits("/2/files/list_folder/continue").length === Math.ceil(F.files.length / 2) - 1,
    { lists: list.length, more: hits("/2/files/list_folder/continue").length });
  const want = ["/photos/2026-07-04 15.30.12.jpg", "/photos/trip/deep/tall-2.jpeg", "/photos/trip/tall-1.jpg", "/photos/wide.jpg", "/photos/zoë 🎂 à la plage.png"].sort();
  ok("4 only photos are fetched: not other files, hidden ones, screenshots or ones over 20 MB", JSON.stringify(asked()) === JSON.stringify(want), asked());
  ok("5 asks for a screen-sized JPEG", thumbs().every((r) => r.arg.format === "jpeg" && r.arg.size === "w2048h1536" && r.arg.mode === "bestfit"));
  const utf = thumbs().find((r) => r.arg.resource.path.includes("plage"));
  ok("6 a non-ASCII file name goes in an ASCII-only Dropbox-API-Arg header and arrives intact", !!utf && /^[\x20-\x7e]+$/.test(utf.headers["dropbox-api-arg"]) && utf.arg.resource.path === "/photos/zoë 🎂 à la plage.png", utf && utf.headers["dropbox-api-arg"]);
  ok("7 each photo is downloaded once, and then comes from the Pi", thumbs().length === 5 && cached().length === 5 && cached().every((f) => /^[0-9a-f]{20}\.jpg$/.test(f)), { fetched: thumbs().length, cached: cached().length });
  const dates = [...seen.values()].map((p) => p.date).filter(Boolean);
  ok("8 portraits are told apart; only a camera-upload name gives a date", [...seen.values()].filter((p) => p.portrait).length === 2 && JSON.stringify(dates) === '["2026-07-04T12:00:00Z"]', dates);
  const img = await src.image([...seen.keys()][0]);
  ok("9 serves the copy by its id; no path tricks", img && img.type === "image/jpeg" && img.body.length > 1000 && (await src.image("../secrets")) === null && (await src.image("0".repeat(20))) === null);
  F.requests = [];
  await turns(source(), 8);
  ok("10 after a restart the copies are used again: nothing is downloaded twice", thumbs().length === 0 && hits("/2/files/list_folder").length === 1, thumbs().length);

  /* ---------- changes in Dropbox ---------- */
  const before = cached();
  F.files = F.files.filter((f) => f.name !== "wide.jpg");
  F.requests = [];
  await turns(src, 3);
  ok("11 within 10 minutes the list isn't asked for again", !hits("/2/files/list_folder").length);
  later();
  await turns(src, 12);
  const left = cached();
  ok("12 a photo removed from Dropbox leaves the Pi at the next look", left.length === 4 && left.every((f) => before.includes(f)), left.length);
  F.files.find((f) => f.name === "tall-1.JPG").rev = "r2";
  F.requests = []; later();
  await turns(src, 12);
  ok("13 an edited photo (new revision) is fetched again, and the old copy goes", thumbs().length === 1 && thumbs()[0].arg.resource.path === "/photos/trip/tall-1.jpg" && cached().length === 4 && cached().join() !== left.join(), thumbs().map((r) => r.arg.resource.path));

  /* ---------- no internet ---------- */
  offline(); later();
  let got = await said(turns(src, 8));
  ok("14 no internet: the slideshow goes on from the Pi, and nothing is deleted", got === "" && cached().length === 4, got);
  got = await turns(source(), 8).catch((e) => e.message);
  ok("15 no internet just after a restart: the copies on the Pi are shown", Array.isArray(got) && new Set(got.map((p) => p.id)).size === 4, typeof got === "string" ? got : got.length);
  fs.rmSync(CACHE, { recursive: true, force: true });
  got = await said(source().next());
  ok("16 no internet and nothing kept yet → 'Can't reach Dropbox'", /^Can't reach Dropbox/.test(got), got);
  online();

  /* ---------- files Dropbox can't turn into a picture ---------- */
  F.files = [file("/Photos/wide.jpg"), file("/Photos/broken.heic")];
  F.requests = [];
  src = source();
  const shown = await turns(src, 6).catch((e) => e.message);
  ok("17 an unsupported file is skipped, and not asked for again", Array.isArray(shown) && new Set(shown.map((p) => p.id)).size === 1 && thumbs().filter((r) => /broken/.test(r.arg.resource.path)).length === 1,
    typeof shown === "string" ? shown : thumbs().map((r) => r.arg.resource.path));
  fs.rmSync(CACHE, { recursive: true, force: true });
  F.files = [file("/Photos/broken.heic")];
  src = source();
  const first = await said(src.next()), second = await said(src.next());
  ok("18 only unreadable files: an error, then 'no photos' (no endless retries)", /unsupported_image/.test(first) && /no photos/.test(second), [first, second]);

  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  apiServer.close(); contentServer.close();
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})();
