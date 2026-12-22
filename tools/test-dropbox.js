// Unit test for Dropbox backups (lib/dropbox.js + lib/backup.js) against a fake Dropbox (API + content servers).
// Fictional values only. Run: node tools/test-dropbox.js
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), crypto = require("crypto"), util = require("util");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-dbx-"));
const P = (...a) => path.join(T, ...a);
fs.mkdirSync(P("cfg")); fs.mkdirSync(P("home"));
const SECRETS = P("cfg", "secrets.json"), SETTINGS = P("cfg", "opensky.json");
Object.assign(process.env, { OPENSKY_SETTINGS: SETTINGS, OPENSKY_SECRETS: SECRETS, OPENSKY_LOCAL_LISTS: P("cfg", "lists.json"),
  OPENSKY_LOCAL_CALENDAR: P("cfg", "local-calendar.json"), OPENSKY_WORDGAME: P("cfg", "wordgame.json"), OPENSKY_CHORES: P("cfg", "chores.json"),
  OPENSKY_MEALS: P("cfg", "meals.json"), OPENSKY_FOOD: P("cfg", "food.json"), OPENSKY_DEVICE_SETTINGS: P("cfg", "device.json"),
  OPENSKY_BACKUP_STATUS: P("cfg", "backup-status.json"), OPENSKY_BACKUP_HOME: P("home"), OPENSKY_GVFS: P("gvfs"), OPENSKY_MOUNTS: P("mounts") });
fs.writeFileSync(P("mounts"), "");
fs.writeFileSync(SECRETS, JSON.stringify({ lists: { todoist: { token: "todoist-keep-me" } }, setup: { access: { salt: "aa", hash: "bb" } } }));
fs.writeFileSync(P("cfg", "lists.json"), JSON.stringify({ version: 1, lists: { Groceries: [{ id: "1", text: "Milk" }] } }));
const settings = (backup) => fs.writeFileSync(SETTINGS, JSON.stringify({ family: { name: "The Testers" }, backup: { destination: "dropbox", ...backup } }));
settings({});

// everything the code under test prints, to check that no token gets there (the test's own lines go to stdout directly)
let printed = "";
for (const m of ["log", "info", "warn", "error", "debug"]) console[m] = (...a) => { printed += util.format(...a) + "\n"; };
let pass = 0, fail = 0;
const ok = (k, v, i) => { v ? pass++ : fail++; process.stdout.write(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}\n`); };
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re.test(e.message) || (process.stdout.write(`      (said: ${e.message})\n`), false); } };

/* ---------------- the fake Dropbox ---------------- */
const APP_KEY = "testersappkey01", CODE = "good-code-123";
const F = { challenge: null, refresh: null, access: new Set(), issued: [], n: 0, files: new Map(), requests: [], page: 2,
  scope: "account_info.read files.metadata.read files.content.read files.content.write", ended: false, noFolder: false, fail: {} };
const newToken = () => { const t = `sl.access-token-${++F.n}`; F.access.add(t); F.issued.push(t); return t; };
const listing = (from) => {
  const all = [...F.files.keys()].map((p) => ({ ".tag": "file", name: p.split("/").pop(), path_display: p }));
  return { entries: all.slice(from, from + F.page), cursor: String(from + F.page), has_more: from + F.page < all.length };
};
const serve = (host) => (req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString(), route = new URL(req.url, "http://x").pathname;
    const q = { host, route, method: req.method, headers: req.headers, raw };
    F.requests.push(q);
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(typeof obj === "string" ? obj : JSON.stringify(obj === undefined ? null : obj)); };
    const err = (code, summary) => send(code, { error_summary: summary, error: { ".tag": summary.split("/")[0] } });
    if (F.fail[route]) return err(...F.fail[route]);
    if (host === "api" && route === "/oauth2/token") {
      const f = Object.fromEntries(new URLSearchParams(raw));
      if (f.grant_type === "authorization_code") {
        const s256 = crypto.createHash("sha256").update(String(f.code_verifier || "")).digest("base64url");
        if (f.code !== CODE || f.client_id !== APP_KEY || s256 !== F.challenge) return send(400, { error: "invalid_grant" });
        F.refresh = `rt-refresh-token-${++F.n}`; F.issued.push(F.refresh);
        return send(200, { access_token: newToken(), refresh_token: F.refresh, expires_in: 14400, token_type: "bearer", scope: F.scope });
      }
      if (f.grant_type === "refresh_token") {
        if (F.ended || f.refresh_token !== F.refresh || f.client_id !== APP_KEY) return send(400, { error: "invalid_grant" });
        return send(200, { access_token: newToken(), expires_in: 14400, token_type: "bearer" });
      }
      return send(400, { error: "unsupported_grant_type" });
    }
    if (!F.access.has(String(req.headers.authorization || "").replace(/^Bearer /, ""))) return err(401, "expired_access_token/..");
    if (host === "api") {
      if (route === "/2/auth/token/revoke") { F.access.clear(); F.refresh = null; return send(200); }
      const a = raw ? JSON.parse(raw) : {};
      if (route === "/2/files/list_folder") return F.noFolder ? err(409, "path/not_found/..") : send(200, listing(0));
      if (route === "/2/files/list_folder/continue") return send(200, listing(Number(a.cursor)));
      if (route === "/2/files/delete_v2") return F.files.delete(a.path) ? send(200, { metadata: {} }) : err(409, "path_lookup/not_found/..");
    }
    if (host === "content") {
      let a = null; try { a = JSON.parse(req.headers["dropbox-api-arg"]); } catch (e) { return err(400, "bad_arg"); }
      q.arg = a;
      if (route === "/2/files/upload") {
        if (req.headers["content-type"] !== "application/octet-stream") return err(400, "bad_content_type");
        F.files.set(a.path, raw); return send(200, { name: a.path.split("/").pop() });
      }
      if (route === "/2/files/download") return F.files.has(a.path) ? send(200, F.files.get(a.path)) : err(409, "path/not_found/..");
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
  const D = require("../lib/dropbox.js"), B = require("../lib/backup.js");
  const sec = () => JSON.parse(fs.readFileSync(SECRETS, "utf8"));
  const hits = (route) => F.requests.filter((r) => r.route === route);
  const day = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const today = `/OpenSky-backups/opensky-backup-${day}.json`;

  /* ---------- sign-in ---------- */
  ok("1 not connected: not a backup place, and a backup says to connect", !D.connected() && !B.destinations().some((p) => p.path === "dropbox") && /isn't connected/.test((await B.run()).error));
  let bad = []; for (const k of ["", "short", "has spaces in it", "x".repeat(60), "abc<script>1234"]) { try { D.startSignIn(k); bad.push(k); } catch (e) { if (e.status !== 400 || !/App key/.test(e.message)) bad.push(k); } }
  ok("2 a bad app key is refused (400, says where the App key is)", !bad.length, bad);
  const pending = D.startSignIn(`  ${APP_KEY} `), u = new URL(pending.url), q = u.searchParams;
  F.challenge = q.get("code_challenge");
  ok("3 start URL: Dropbox's authorize page, code, offline, S256, the three scopes; no secret or verifier in it",
    u.origin + u.pathname === "https://www.dropbox.com/oauth2/authorize" && q.get("client_id") === APP_KEY && q.get("response_type") === "code" && q.get("token_access_type") === "offline" &&
    q.get("code_challenge_method") === "S256" && q.get("scope").split(" ").sort().join() === "files.content.read,files.content.write,files.metadata.read" &&
    F.challenge === crypto.createHash("sha256").update(pending.verifier).digest("base64url") && !pending.url.includes(pending.verifier) && !q.has("client_secret") && !q.has("redirect_uri"), pending.url.replace(/code_challenge=[^&]+/, "code_challenge=…"));
  ok("4 finishing without a started sign-in, without a code, or an hour late → says what to do",
    await rejects(D.finishSignIn(CODE, null), /Open the Dropbox link first/) && await rejects(D.finishSignIn("  ", pending), /Paste the code/) && await rejects(D.finishSignIn(CODE, { ...pending, started: Date.now() - 61 * 60e3 }), /Open the Dropbox link first/));
  ok("5 a wrong code → 'didn't accept that code', nothing saved", await rejects(D.finishSignIn("wrong-code", pending), /didn't accept that code/) && !sec().dropbox);
  const full = F.scope; F.scope = "account_info.read files.metadata.read files.content.read";
  ok("6 an app without the write permission → tells which to tick, nothing saved", await rejects(D.finishSignIn(CODE, pending), /needs more permissions.*files\.content\.write/) && !sec().dropbox && !D.connected());
  F.scope = full;
  fs.chmodSync(SECRETS, 0o644);
  await D.finishSignIn(` ${CODE} `, pending);
  const s = sec();
  ok("7 finish saves only the app key + refresh token; other secrets kept; file readable by its owner only",
    JSON.stringify(s.dropbox) === JSON.stringify({ appKey: APP_KEY, refreshToken: F.refresh }) && s.lists.todoist.token === "todoist-keep-me" && s.setup.access.hash === "bb" &&
    (fs.statSync(SECRETS).mode & 0o777) === 0o600 && !fs.readFileSync(SECRETS, "utf8").includes("sl.access") && D.connected(), Object.keys(s.dropbox));
  const tokenCalls = hits("/oauth2/token");
  ok("8 PKCE: the verifier matches the challenge (checked by the fake); no client_secret, no basic auth",
    tokenCalls.length >= 3 && tokenCalls.every((r) => !new URLSearchParams(r.raw).has("client_secret") && !r.headers.authorization));
  ok("9 connected → Dropbox is in the backup places", B.destinations().some((p) => p.path === "dropbox" && p.kind === "cloud" && p.label === "Dropbox"));

  /* ---------- upload ---------- */
  F.requests = [];
  let st = await B.run();
  const up = hits("/2/files/upload")[0] || {};
  ok("10 back up now → /OpenSky-backups/opensky-backup-<date>.json, overwrite mode, with the bearer token",
    st.ok && st.file === `Dropbox: ${today.slice(1)}` && up.host === "content" && up.method === "POST" && up.arg.path === today && up.arg.mode === "overwrite" &&
    up.headers.authorization === `Bearer ${[...F.access].pop()}`, { st, arg: up.arg });
  let body = F.files.get(today) || "";
  const issued = () => F.issued.filter((t) => body.includes(t));
  ok("11 by default no passwords or tokens are in the upload", JSON.parse(body).opensky === "backup" && !("secrets" in JSON.parse(body)) && !body.includes("todoist-keep-me") && !body.includes(APP_KEY) && !issued().length && JSON.parse(body).data.lists);
  await B.run({ destination: "dropbox", keep: 14, includeSecrets: true });
  body = F.files.get(today);
  const bk = JSON.parse(body);
  ok("12 with passwords: the others are there, never the Dropbox sign-in or the settings password",
    bk.secrets.lists.todoist.token === "todoist-keep-me" && !bk.secrets.dropbox && !(bk.secrets.setup && bk.secrets.setup.access) && !issued().length && !body.includes(APP_KEY) && F.files.size === 1, Object.keys(bk.secrets));

  /* ---------- tokens ---------- */
  F.requests = []; F.access.clear();   // the access token has run out
  st = await B.run();
  ok("13 an expired access token → one refresh, the upload retried, ok",
    st.ok && hits("/oauth2/token").length === 1 && new URLSearchParams(hits("/oauth2/token")[0].raw).get("grant_type") === "refresh_token" && hits("/2/files/upload").length === 2, { st, refreshes: hits("/oauth2/token").length, uploads: hits("/2/files/upload").length });
  F.requests = []; F.access.clear(); F.ended = true;
  st = await B.run();
  ok("14 a sign-in Dropbox no longer accepts (invalid_grant) → 'sign-in has ended — connect it again'", !st.ok && /sign-in has ended.*connect it again/.test(st.error), st.error);
  F.ended = false;
  F.requests = []; F.fail["/2/files/upload"] = [401, "expired_access_token/.."];
  st = await B.run();
  ok("15 refused even after a fresh token → gives up after one retry with the same message", !st.ok && /sign-in has ended/.test(st.error) && hits("/2/files/upload").length === 2, st.error);
  F.fail = { "/2/files/upload": [401, "missing_scope/."] };
  st = await B.run();
  ok("16 a permission missing at upload → tells which to tick", !st.ok && /needs more permissions/.test(st.error), st.error);
  F.fail = {};

  /* ---------- pruning ---------- */
  F.files.clear();
  const old = (d) => `/OpenSky-backups/opensky-backup-${d}.json`;
  const unrelated = ["/OpenSky-backups/notes.txt", "/OpenSky-backups/opensky-backup-mine.json", "/OpenSky-backups/opensky-backup-2020-01-01.json.zip", "/OpenSky-backups/aaa.json"];
  [unrelated[0], old("2025-01-03"), unrelated[1], old("2025-01-01"), unrelated[2], old("2025-01-05"), old("2025-01-02"), unrelated[3], old("2025-01-04")].forEach((f) => F.files.set(f, "{}"));
  settings({ keep: 2 }); F.requests = [];
  st = await B.run();
  ok("17 keeps the newest `keep` (2) over a paginated listing; unrelated files left alone",
    st.ok && hits("/2/files/list_folder/continue").length >= 3 && [...F.files.keys()].sort().join() === [...unrelated, old("2025-01-05"), today].sort().join(), [...F.files.keys()].map((f) => f.split("/").pop()));
  ok("18 the list for restoring: only backups, newest first", (await B.listDropbox()).join() === [today, old("2025-01-05")].map((f) => f.split("/").pop()).join());
  F.files.set(old("2025-01-01"), "{}"); F.fail = { "/2/files/delete_v2": [500, "internal_error/.."] };
  const before = printed.length;
  st = await B.run();
  ok("19 old backups that can't be removed: the backup is still ok, and it's noted in the log", st.ok && !st.error && B.status().ok && F.files.has(old("2025-01-01")) && /old backups not removed/.test(printed.slice(before)), { st, printed: printed.slice(before).trim() });
  F.fail = {};

  /* ---------- trouble ---------- */
  const trouble = async (name, setup, re) => {
    setup();
    const r = await B.run();
    const t = Date.now();
    ok(name, !r.ok && re.test(r.error) && B.status().ok === false && B.status().error === r.error && B.due(new Date(t + 61 * 60e3)), r.error);
    F.fail = {}; online();
  };
  await trouble("20 a full Dropbox → says to make room; status not ok; due again after 61 min", () => { F.fail["/2/files/upload"] = [409, "path/insufficient_space/.."]; }, /^Your Dropbox is full/);
  await trouble("21 429 (too many requests) → 'Dropbox is busy'", () => { F.fail["/2/files/upload"] = [429, "too_many_requests/.."]; }, /^Dropbox is busy/);
  await trouble("22 503 → 'Dropbox is busy'", () => { F.fail["/2/files/upload"] = [503, ""]; }, /^Dropbox is busy/);
  await trouble("23 Dropbox unreachable → 'Can't reach Dropbox. Check the internet'", offline, /^Can't reach Dropbox/);
  F.noFolder = true;
  ok("24 no backup folder yet → an empty list, not an error", JSON.stringify(await B.listDropbox()) === "[]");
  F.noFolder = false;

  /* ---------- reading back / restore ---------- */
  F.requests = [];
  const names = ["../x", "../../secrets.json", "opensky-backup-2025-01-01.json/../x", "/opensky-backup-2025-01-01.json", "notes.txt", "", null, "opensky-backup-2025-01-01.json\n"];
  bad = [];
  for (const n of names) { try { await B.readDropbox(n); bad.push(n); } catch (e) { if (e.status !== 400) bad.push(n); } }
  ok("25 readDropbox refuses names like ../x (400), without asking Dropbox", !bad.length && !F.requests.length, bad);
  ok("26 a backup that's gone → says so", await rejects(B.readDropbox("opensky-backup-1999-01-01.json"), /isn't in Dropbox any more/));
  F.files.set(old("2025-02-02"), "this is not JSON");
  ok("27 a damaged file → 'isn't an OpenSky backup file'", await rejects(B.readDropbox("opensky-backup-2025-02-02.json"), /isn't an OpenSky backup/));
  const mine = sec().dropbox;
  F.files.set(old("2025-03-03"), JSON.stringify({ opensky: "backup", version: 1, settings: { family: { name: "Restored" } }, data: {},
    secrets: { lists: { todoist: { token: "from-the-backup" } }, dropbox: { appKey: "someoneelseskey1", refreshToken: "someone-elses" } } }));
  const done = B.restore(await B.readDropbox("opensky-backup-2025-03-03.json"));
  ok("28 restore of a backup with passwords keeps this Pi's Dropbox connection", done.includes("secrets") && sec().lists.todoist.token === "from-the-backup" &&
    JSON.stringify(sec().dropbox) === JSON.stringify(mine) && D.connected() && (fs.statSync(SECRETS).mode & 0o777) === 0o600 && JSON.parse(fs.readFileSync(SETTINGS, "utf8")).family.name === "Restored", done);

  /* ---------- disconnect ---------- */
  F.requests = [];
  const access = [...F.access].pop();
  await D.disconnect();
  const rv = hits("/2/auth/token/revoke");
  ok("29 disconnect revokes at Dropbox, forgets the refresh token, keeps the app key and other secrets",
    rv.length === 1 && /^Bearer sl\./.test(rv[0].headers.authorization) && JSON.stringify(sec().dropbox) === JSON.stringify({ appKey: APP_KEY }) && sec().lists.todoist.token === "from-the-backup" &&
    !D.connected() && !B.destinations().some((p) => p.path === "dropbox"), { revokes: rv.length, dropbox: Object.keys(sec().dropbox), access: !!access });
  ok("30 after disconnecting, nothing more goes to Dropbox", await rejects(D.list("/OpenSky-backups"), /isn't connected/));
  const again = D.startSignIn(APP_KEY); F.challenge = new URL(again.url).searchParams.get("code_challenge");
  await D.finishSignIn(CODE, again);
  offline();
  let threw = null; try { await D.disconnect(); } catch (e) { threw = e.message; }
  ok("31 disconnect with Dropbox unreachable still forgets the sign-in here (app key kept)", !threw && !D.connected() && JSON.stringify(sec().dropbox) === JSON.stringify({ appKey: APP_KEY }), threw);

  const inOutput = [...F.issued, "sl.access", "rt-refresh", "todoist-keep-me", "from-the-backup", pending.verifier].filter((t) => (printed + fs.readFileSync(P("cfg", "backup-status.json"), "utf8")).includes(t));
  ok("32 no token, password or verifier in console output or the backup status file", !inOutput.length, inOutput.length);

  process.stdout.write(`SUMMARY pass=${pass} fail=${fail}\n`);
  apiServer.close(); contentServer.close();
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})();
