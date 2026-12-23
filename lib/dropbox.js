/* OpenSky's Dropbox connection (server side) — sign-in, upload, list, download, delete (lib/backup.js), and the
 * slideshow's photo list and pictures (lib/photos.js). One sign-in for both, and the app sees only its own folder.
 *
 * Sign-in, guided from the phone setup page (docs/dropbox-backup.md):
 *   1. the family makes their own app at dropbox.com/developers/apps ("App folder" access, so OpenSky sees only its
 *      own folder and nothing else in their Dropbox);
 *   2. phone setup: paste its App key → open the Dropbox link and allow it → paste the code Dropbox shows.
 *   PKCE, so no app secret is needed. The page is plain http on the home network, but the code is useless without the
 *   verifier, which stays on the Pi — and so do the tokens.
 *
 * secrets.json → dropbox: { appKey, refreshToken }   (never part of a backup: lib/backup.js leaves it out)
 */
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { secret, setSecret } = require(path.join(__dirname, "secrets.js"));

const API = () => process.env.OPENSKY_DROPBOX_API_URL || "https://api.dropboxapi.com";
const CONTENT = () => process.env.OPENSKY_DROPBOX_CONTENT_URL || "https://content.dropboxapi.com";
const AUTHORIZE = "https://www.dropbox.com/oauth2/authorize";
const SCOPES = ["files.metadata.read", "files.content.read", "files.content.write"];
const PENDING_MS = 60 * 60 * 1000;   // how long a started sign-in can be finished

class DropboxError extends Error { constructor(m, status) { super(m); this.status = status; } }
const PERMISSIONS = "Dropbox needs more permissions: tick files.metadata.read, files.content.write and files.content.read on your app's Permissions tab, press Submit, then connect again";

async function call(url, options, timeout) {
  try { return await fetch(url, { method: "POST", ...options, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new DropboxError("Can't reach Dropbox. Check the internet and try again.", 502); }
}
async function tokenRequest(body) {
  const r = await call(`${API()}/oauth2/token`, { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }, 15000);
  return { status: r.status, d: await r.json().catch(() => ({})) };
}

/* ---------------- sign-in ---------------- */
/** Start: { url, … } — the rest (the verifier) stays on the Pi, for finishSignIn. */
function startSignIn(appKey) {
  const key = String(appKey || "").trim();
  if (!/^[a-z0-9]{8,40}$/i.test(key)) throw new DropboxError("That doesn't look like an App key — it's about 15 letters and numbers, on your app's Settings tab", 400);
  const verifier = crypto.randomBytes(48).toString("base64url");
  const q = new URLSearchParams({
    client_id: key, response_type: "code", token_access_type: "offline", scope: SCOPES.join(" "),
    code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256"
  });
  return { url: `${AUTHORIZE}?${q}`, appKey: key, verifier, started: Date.now() };
}

/** Swap the code Dropbox showed for a lasting sign-in, and save it. */
async function finishSignIn(code, pending) {
  if (!pending || Date.now() - pending.started > PENDING_MS) throw new DropboxError("Open the Dropbox link first, then paste the code it shows", 400);
  const c = String(code || "").trim();
  if (!c) throw new DropboxError("Paste the code Dropbox shows", 400);
  const { status, d } = await tokenRequest({ grant_type: "authorization_code", code: c, client_id: pending.appKey, code_verifier: pending.verifier });
  if (status !== 200) {
    if (d.error === "invalid_grant") throw new DropboxError("Dropbox didn't accept that code — open the link again and paste the new code", 400);
    throw new DropboxError(`Dropbox sign-in failed (${d.error || status})`, 502);
  }
  if (!d.refresh_token) throw new DropboxError("Dropbox didn't give a lasting sign-in — open the link again", 502);
  if (typeof d.scope === "string" && SCOPES.some((s) => !d.scope.split(" ").includes(s))) throw new DropboxError(PERMISSIONS, 400);
  setSecret("dropbox", { appKey: pending.appKey, refreshToken: d.refresh_token });
  remember(d, d.refresh_token);
}

const connected = () => !!(secret("dropbox.appKey") && secret("dropbox.refreshToken"));

/** Forget the sign-in here, and at Dropbox when it can be reached. */
async function disconnect() {
  try { await rpc("auth/token/revoke", null); } catch (e) { /* offline or already ended: forgetting it here is what counts */ }
  setSecret("dropbox.refreshToken", null);   // (the App key stays, to connect again)
  cache = { token: null, until: 0, key: null };
  fs.rmSync(photoCacheDir(), { recursive: true, force: true });   // the slideshow's copies go too
}

/** Where the slideshow keeps its copies of Dropbox photos. */
const photoCacheDir = () => process.env.OPENSKY_PHOTO_CACHE || path.join(os.homedir(), ".cache", "opensky", "dropbox-photos");

/* ---------------- API calls ---------------- */
let cache = { token: null, until: 0, key: null };
const remember = (d, key) => { cache = { token: d.access_token, until: Date.now() + ((d.expires_in || 3600) - 60) * 1000, key }; };

async function accessToken() {
  const refreshToken = secret("dropbox.refreshToken"), appKey = secret("dropbox.appKey");
  if (!refreshToken || !appKey) throw new DropboxError("Dropbox isn't connected — connect it from phone setup → Backup", 401);
  if (cache.token && cache.key === refreshToken && Date.now() < cache.until) return cache.token;
  const { status, d } = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: appKey });
  if (status !== 200) {
    if (d.error === "invalid_grant") throw new DropboxError("The Dropbox sign-in has ended — connect it again from phone setup → Backup", 401);
    throw new DropboxError(status === 429 || status >= 500 ? "Dropbox is busy — try again in a few minutes" : `Dropbox sign-in failed (${d.error || status})`, 502);
  }
  remember(d, refreshToken);
  return cache.token;
}

async function request(url, headers, body, timeout, retried) {
  const r = await call(url, { headers: { ...headers, Authorization: `Bearer ${await accessToken()}` }, body }, timeout);
  if (r.ok) return r;
  const d = await r.json().catch(() => ({})), summary = String(d.error_summary || "");   // e.g. "path/insufficient_space/.."
  if (r.status === 401) {
    if (summary.startsWith("missing_scope")) throw new DropboxError(PERMISSIONS, 403);
    if (!retried) { cache.until = 0; return request(url, headers, body, timeout, true); }
    throw new DropboxError("The Dropbox sign-in has ended — connect it again from phone setup → Backup", 401);
  }
  if (summary.includes("insufficient_space")) throw new DropboxError("Your Dropbox is full — make some room, then try again", 507);
  if (summary.includes("not_found")) throw new DropboxError("That backup isn't in Dropbox any more", 404);
  if (r.status === 429 || r.status >= 500 || summary.includes("too_many_write_operations")) throw new DropboxError("Dropbox is busy — try again in a few minutes", 502);
  throw new DropboxError(`Dropbox error (${summary.replace(/[/.]+$/, "") || r.status})`, 502);
}
const rpc = async (route, arg) => (await request(`${API()}/2/${route}`, arg ? { "Content-Type": "application/json" } : {}, arg ? JSON.stringify(arg) : undefined, 20000)).json().catch(() => null);
const content = (route, arg, body) => request(`${CONTENT()}/2/${route}`, { "Dropbox-API-Arg": JSON.stringify(arg).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")), ...(body == null ? {} : { "Content-Type": "application/octet-stream" }) }, body, 120000);

/** Write a file (replacing one with the same name), without a notification on the family's computers. */
const upload = async (file, text) => { await content("files/upload", { path: file, mode: "overwrite", mute: true }, text); };
const download = async (file) => (await content("files/download", { path: file })).text();
const remove = (file) => rpc("files/delete_v2", { path: file });

/** The names of the files in a folder ([] when it doesn't exist yet). */
async function list(folder) {
  let d;
  try { d = await rpc("files/list_folder", { path: folder }); } catch (e) { if (e.status === 404) return []; throw e; }
  const out = [];
  for (let page = 0; d; page++) {
    out.push(...(d.entries || []).filter((x) => x[".tag"] === "file").map((x) => x.name));
    d = d.has_more && page < 50 ? await rpc("files/list_folder/continue", { cursor: d.cursor }) : null;
  }
  return out;
}

/* ---------------- photos ---------------- */
/** Every file under a folder, sub-folders included: [{ path, name, rev, size }]. A missing folder is made, so the
 *  family finds it in Dropbox ready for photos. */
async function listTree(folder) {
  let d;
  try { d = await rpc("files/list_folder", { path: folder, recursive: true }); }
  catch (e) {
    if (e.status !== 404) throw e;
    try { await rpc("files/create_folder_v2", { path: folder }); } catch (err) { /* made meanwhile, or next time */ }
    return [];
  }
  const out = [];
  for (let page = 0; d; page++) {
    out.push(...(d.entries || []).filter((x) => x[".tag"] === "file").map((x) => ({ path: x.path_lower || x.path_display, name: x.name, rev: x.rev || "", size: x.size || 0 })));
    d = d.has_more && page < 50 ? await rpc("files/list_folder/continue", { cursor: d.cursor }) : null;
  }
  return out;
}

/** A screen-sized JPEG of a photo (turned the right way up), so the Pi never fetches the full-size original. */
const thumbnail = async (file) => Buffer.from(await (await content("files/get_thumbnail_v2",
  { resource: { ".tag": "path", path: file }, format: "jpeg", size: "w2048h1536", mode: "bestfit" })).arrayBuffer());

module.exports = { startSignIn, finishSignIn, connected, disconnect, upload, download, remove, list, listTree, thumbnail, photoCacheDir };
