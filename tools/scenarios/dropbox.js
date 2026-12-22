// Backups to Dropbox, start to finish, against a fake Dropbox: a paired phone connects it (App key → code), saves it
// as the nightly place, backs up, restores from it and disconnects; the screen's Settings lists it too.
// Uses writable copies of the settings (tools/out), never the fixtures.
const fs = require("fs"), path = require("path"), http = require("http"), crypto = require("crypto");
const OUT = path.join(__dirname, "..", "out");
const HOME = path.join(OUT, "dropbox-home"), MOUNTS = path.join(OUT, "dropbox-mounts.test"), STATUS = path.join(OUT, "dropbox-status.test.json");
fs.rmSync(HOME, { recursive: true, force: true }); fs.mkdirSync(HOME, { recursive: true });
fs.writeFileSync(MOUNTS, "");
fs.rmSync(STATUS, { force: true });

// a stand-in for Dropbox (sign-in, API and content) on port 8087
const PORT = 8087, APP_KEY = "testersappkey01", CODE = "dropbox-code-42";
const ACCESS = "sl.testers-access-token", REFRESH = "rt-testers-refresh-token";
const F = { challenge: null, files: new Map(), revoked: 0 };
const fake = http.createServer((req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString();
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(typeof obj === "string" ? obj : JSON.stringify(obj === undefined ? null : obj)); };
    if (req.url === "/oauth2/token") {
      const f = Object.fromEntries(new URLSearchParams(raw));
      if (f.client_secret || f.client_id !== APP_KEY) return send(400, { error: "invalid_client" });
      if (f.grant_type === "refresh_token") return f.refresh_token === REFRESH ? send(200, { access_token: ACCESS, expires_in: 14400 }) : send(400, { error: "invalid_grant" });
      if (f.code !== CODE || crypto.createHash("sha256").update(String(f.code_verifier)).digest("base64url") !== F.challenge) return send(400, { error: "invalid_grant" });
      return send(200, { access_token: ACCESS, refresh_token: REFRESH, expires_in: 14400, scope: "files.metadata.read files.content.read files.content.write" });
    }
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return send(401, { error_summary: "invalid_access_token/.." });
    if (req.url === "/2/auth/token/revoke") { F.revoked++; return send(200); }
    if (req.url === "/2/files/list_folder") return send(200, { entries: [...F.files.keys()].map((p) => ({ ".tag": "file", name: p.split("/").pop() })), has_more: false });
    const arg = req.headers["dropbox-api-arg"] ? JSON.parse(req.headers["dropbox-api-arg"]) : JSON.parse(raw || "{}");
    if (req.url === "/2/files/upload") { F.files.set(arg.path, raw); return send(200, {}); }
    if (req.url === "/2/files/download") return F.files.has(arg.path) ? send(200, F.files.get(arg.path)) : send(409, { error_summary: "path/not_found/.." });
    if (req.url === "/2/files/delete_v2") { F.files.delete(arg.path); return send(200, {}); }
    send(404, { error_summary: "unknown/.." });
  });
});
fake.listen(PORT, "127.0.0.1"); fake.unref();

module.exports = async (page, h, app) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 40) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  const settings = () => JSON.parse(fs.readFileSync(path.join(OUT, "opensky.test.json"), "utf8"));
  const secrets = () => JSON.parse(fs.readFileSync(path.join(OUT, "secrets.test.json"), "utf8"));

  // open setup on the screen, pair a phone
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETUP_OPEN"));
  await until(() => page.evaluate(() => document.querySelectorAll(".osu-code span").length === 6));
  const code = await page.evaluate(() => [...document.querySelectorAll(".osu-code span")].map((s) => s.textContent).join(""));
  await app.evaluate(({ BrowserWindow }) => { const w = new BrowserWindow({ width: 390, height: 844, show: true }); w.loadURL("http://localhost:8091/"); });
  const phone = await app.waitForEvent("window", { timeout: 20000 });
  await phone.waitForLoadState();
  await until(() => phone.evaluate(() => !!document.querySelector(".code-input")));
  await phone.fill(".code-input", code);
  await until(() => phone.evaluate(() => !!document.querySelector("#backup .dropbox-box")));

  const tap = async (scope, selector, label) => {
    const done = await phone.evaluate(([sc, sel, t]) => { const b = [...document.querySelector(sc).querySelectorAll(sel)].find((x) => x.textContent.trim() === t); if (b) b.click(); return !!b; }, [scope, selector, label]);
    if (!done) throw new Error(`nothing to tap: ${scope} ${selector} "${label}"`);
    await h.sleep(400);
  };
  const has = (selector, re) => phone.evaluate(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent || ""), [selector, re.source]);
  const shot = async (name, selector) => {
    await phone.evaluate((s) => document.querySelector(s).scrollIntoView(), selector); await h.sleep(600);
    await (await phone.$(selector)).screenshot({ path: path.join(OUT, `${name}.png`) });
  };
  const save = async () => { await tap(".bar", ".btn", "Save"); return until(() => has(".bar", /Saved ✓/)); };

  // ---- connect ----
  ok("the backup card offers Connect Dropbox; Dropbox isn't a backup place yet",
    await has("#backup .dropbox-box", /Connect Dropbox/) && await phone.evaluate(() => ![...document.querySelectorAll("#backup .auto-backup select option")].some((o) => o.value === "dropbox")));
  await shot("phone-dropbox-card", "#backup");
  await tap("#backup", ".btn", "Connect Dropbox");
  await phone.fill(".sheet input.input", APP_KEY);
  await shot("phone-dropbox-sheet-key", ".sheet");
  await tap(".sheet", ".btn", "Next");
  await until(() => phone.evaluate(() => !!document.querySelector(".sheet a.btn.primary")));
  const link = await phone.evaluate(() => document.querySelector(".sheet a.btn.primary")?.href || "");
  const q = new URL(link).searchParams;
  F.challenge = q.get("code_challenge");
  ok("App key → Next gives the link to Dropbox (PKCE, offline, no secret)", link.startsWith("https://www.dropbox.com/oauth2/authorize?") && q.get("client_id") === APP_KEY && q.get("code_challenge_method") === "S256" && q.get("token_access_type") === "offline" && !q.has("client_secret"));
  await phone.fill(".sheet input.input", "not-the-code");
  await tap(".sheet", ".btn", "Connect");
  ok("a wrong code: the sheet says so and stays", await until(() => has(".sheet", /didn't accept that code/)));
  await phone.fill(".sheet input.input", CODE);
  await shot("phone-dropbox-sheet-code", ".sheet");
  await tap(".sheet", ".btn", "Connect");
  ok("paste the code → Connect: connected, the card says so", await until(() => has("#backup .dropbox-box", /Dropbox is connected/)) && secrets().dropbox?.refreshToken === REFRESH);
  ok("Dropbox is chosen as the nightly place, waiting for Save", await until(() => phone.evaluate(() => document.querySelector("#backup .auto-backup select")?.value === "dropbox")) && await has(".bar", /Unsaved changes/));
  await h.sleep(2500);   // (let the toast go)
  await shot("phone-dropbox-connected", "#backup");
  ok("Save: opensky.json says dropbox; no token in it", await save() && settings().backup?.destination === "dropbox" && !JSON.stringify(settings()).includes(REFRESH), settings().backup);

  // ---- back up now ----
  F.files.clear();
  await tap("#backup", ".btn", "Back up now");
  await until(() => F.files.size > 0);
  const [name] = [...F.files.keys()];
  const sent = F.files.get(name) || "";
  ok("Back up now → the file is in Dropbox, without passwords or tokens", F.files.size === 1 && /^\/OpenSky-backups\/opensky-backup-\d{4}-\d\d-\d\d\.json$/.test(name) && JSON.parse(sent).opensky === "backup" && !JSON.parse(sent).secrets && !sent.includes(REFRESH), name);
  ok("…and the card shows the last backup ✓", await until(() => has("#backup .auto-backup", /Last backup.*✓/)));

  // ---- the screen's Settings ----
  await page.evaluate(() => document.querySelector(".osu-x")?.click());
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector('[data-backup="destination"]')));
  const onScreen = await page.evaluate(() => { const s = document.querySelector('[data-backup="destination"]'); return { value: s.value, label: s.selectedOptions[0]?.textContent, hint: /Dropbox: connect it/.test(document.querySelector(".ost-body").textContent) }; });
  ok("on-screen Settings lists Dropbox as the backup place (no 'connect it' hint)", onScreen.value === "dropbox" && onScreen.label === "Dropbox" && !onScreen.hint, onScreen);
  await page.evaluate(() => document.querySelector(".ost-backup-now").scrollIntoView({ block: "end" })); await h.sleep(500);
  await h.shot("settings-dropbox");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close());

  // ---- restore from Dropbox ----
  const before = settings().family.name;
  await phone.fill("#family input.input", "Changed After Backup");
  await h.sleep(200);
  await save();
  const changed = settings().family.name;
  await tap("#backup", ".btn", "Restore from Dropbox");
  await until(() => phone.evaluate(() => !!document.querySelector(".sheet select")));
  ok("Restore from Dropbox lists the backup by its day", await phone.evaluate(() => document.querySelectorAll(".sheet select option").length === 1 && /\d{4}/.test(document.querySelector(".sheet select option").textContent)));
  await tap(".sheet", ".sheet-foot .btn", "Restore");
  ok("Restore: the settings are back as backed up; Dropbox stays connected",
    changed === "Changed After Backup" && await until(() => settings().family.name === before) && secrets().dropbox?.refreshToken === REFRESH, { changed, now: settings().family.name });
  await until(() => phone.evaluate((n) => document.querySelector("#family input.input")?.value === n, before));
  await until(() => phone.evaluate(() => !!document.querySelector("#backup .dropbox-box .link")));

  // ---- disconnect ----
  await tap("#backup", ".link", "Disconnect Dropbox");
  await tap(".sheet", ".sheet-foot .btn", "Disconnect");
  ok("Disconnect: revoked at Dropbox, the sign-in forgotten (App key kept), Connect Dropbox offered again",
    await until(() => has("#backup .dropbox-box", /Connect Dropbox/)) && F.revoked === 1 && !secrets().dropbox?.refreshToken && secrets().dropbox?.appKey === APP_KEY, { revoked: F.revoked, dropbox: Object.keys(secrets().dropbox || {}) });
  ok("…and it's no longer the chosen place (Save keeps that)", await save() && !settings().backup?.destination, settings().backup);
  ok("no token in MagicMirror's log", !h.serverLog().includes(REFRESH) && !h.serverLog().includes(ACCESS));

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.env = { OPENSKY_DROPBOX_API_URL: `http://127.0.0.1:${PORT}`, OPENSKY_DROPBOX_CONTENT_URL: `http://127.0.0.1:${PORT}`,
  OPENSKY_MOUNTS: MOUNTS, OPENSKY_GVFS: path.join(OUT, "no-gvfs"), OPENSKY_BACKUP_HOME: HOME, OPENSKY_BACKUP_STATUS: STATUS };
