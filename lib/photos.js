/* OpenSky photo sources (server side). Used by MMM-OpenSky-Home's node helper.
 *
 *   { provider: "folder", folder: "~/Pictures", usb: true }   (default — no account needed)
 *       every JPEG/PNG/WebP under the folder (and under an "OpenSky" folder on any USB stick, if usb is true)
 *   { provider: "immich", url: "http://nas:2283" }            API key from secrets.json → photos.immich.apiKey
 *   { provider: "dropbox" }                                   the "Photos" folder of the connected Dropbox app
 *
 * next() → { photos: [{ id, date, place, portrait }] } — one photo, or two portrait photos to show side by side.
 * image(id) → { type, body } for the screen (ids are opaque: file paths never leave the Pi).
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const dropbox = require(path.join(__dirname, "dropbox.js"));

const IMAGE_RE = /\.(jpe?g|png|webp)$/i;
const SCREENSHOT_RE = /screen ?shot|screen_?recording/i;
const RESCAN_MS = 10 * 60 * 1000;
let changes = 0;   // photos added or deleted from the phone: the slideshow looks again at its next turn

const folderOf = (o) => {
  const f = o && o.folder ? String(o.folder) : "";
  return f ? f.replace(/^~(?=$|\/)/, os.homedir()) : path.join(os.homedir(), "Pictures");
};

/* ---------- tiny image header readers (no dependencies) ---------- */
// JPEG: size from the SOF marker, EXIF orientation (0x0112) and DateTimeOriginal (0x9003)
function jpegInfo(buf) {
  const info = {};
  let i = 2;
  while (i + 4 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if (marker === 0xe1 && buf.toString("ascii", i + 4, i + 8) === "Exif") Object.assign(info, exif(buf, i + 10));
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xcb)) {
      info.height = buf.readUInt16BE(i + 5); info.width = buf.readUInt16BE(i + 7);
      break;
    }
    i += 2 + len;
  }
  return info;
}
function exif(buf, tiff) {
  const out = {};
  try {
    const le = buf.toString("ascii", tiff, tiff + 2) === "II";
    const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
    const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
    const ifd = (start, wantSub) => {
      const n = u16(tiff + start);
      for (let k = 0; k < n; k++) {
        const e = tiff + start + 2 + k * 12, tag = u16(e);
        if (tag === 0x0112) out.orientation = u16(e + 8);
        if (tag === 0x9003) out.taken = buf.toString("ascii", tiff + u32(e + 8), tiff + u32(e + 8) + 19);
        if (tag === 0x8769 && wantSub) ifd(u32(e + 8), false);
      }
    };
    ifd(u32(tiff + 4), true);
  } catch (e) { /* damaged EXIF: ignore */ }
  return out;
}
function pngInfo(buf) { return buf.toString("ascii", 12, 16) === "IHDR" ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : {}; }

function readInfo(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const b = buf.subarray(0, n);
    if (b[0] === 0xff && b[1] === 0xd8) return jpegInfo(b);
    if (b.toString("ascii", 1, 4) === "PNG") return pngInfo(b);
    return {};
  } finally { fs.closeSync(fd); }
}

/* ---------- folder provider ---------- */
class FolderPhotos {
  constructor(o) {
    this.roots = [folderOf(o)];
    this.usb = o.usb !== false;
    this.files = [];
    this.scannedAt = 0;
  }
  usbRoots() {
    if (!this.usb) return [];
    const base = path.join("/media", os.userInfo().username);
    try {
      return fs.readdirSync(base).flatMap((stick) => {
        try { return fs.readdirSync(path.join(base, stick)).filter((d) => /^opensky/i.test(d)).map((d) => path.join(base, stick, d)); } catch (e) { return []; }
      });
    } catch (e) { return []; }
  }
  scan() {
    const found = [];
    const walk = (dir, depth) => {
      if (depth > 6 || found.length > 50000) return;
      let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
      for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, depth + 1);
        else if (IMAGE_RE.test(e.name) && !SCREENSHOT_RE.test(e.name)) found.push(p);
      }
    };
    [...this.roots, ...this.usbRoots()].forEach((r) => walk(r, 0));
    this.files = found;
    this.seen = changes;
    this.byId = new Map(found.map((f) => [crypto.createHash("sha1").update(f).digest("hex").slice(0, 20), f]));
    this.idOf = new Map([...this.byId].map(([id, f]) => [f, id]));
    this.scannedAt = Date.now();
  }
  describe(file) {
    let info = {}; try { info = readInfo(file); } catch (e) { /* unreadable: still show it */ }
    let w = info.width, h = info.height;
    if ([5, 6, 7, 8].includes(info.orientation)) [w, h] = [h, w];
    // Only the camera's "date taken" (EXIF). A file's modified date is when it was copied, not when it was taken.
    const date = info.taken && /^\d{4}:\d\d:\d\d/.test(info.taken) ? info.taken.slice(0, 10).replace(/:/g, "-") + "T12:00:00Z" : null;
    return { id: this.idOf.get(file), portrait: !!(w && h && h > w), date, place: null };
  }
  async candidates(n) {
    if (!this.files.length || Date.now() - this.scannedAt > RESCAN_MS || this.seen !== changes) this.scan();
    const out = [];
    for (let k = 0; k < n && this.files.length; k++) out.push(this.describe(this.files[Math.floor(Math.random() * this.files.length)]));
    return out;
  }
  async image(id) {
    const f = this.byId && this.byId.get(id);
    if (!f) return null;
    const ext = path.extname(f).toLowerCase();
    return { type: ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg", body: await fs.promises.readFile(f) };
  }
}

/* ---------- Immich provider ---------- */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
class ImmichPhotos {
  constructor(o, apiKey) { this.url = String(o.url || "").replace(/\/+$/, ""); this.apiKey = apiKey; }
  async candidates(n) {
    if (!this.url || !this.apiKey) throw new Error("Immich needs photos.url in opensky.json and photos.immich.apiKey in secrets.json");
    const r = await fetch(`${this.url}/api/search/random`, {
      method: "POST", headers: { "x-api-key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ size: Math.max(n, 30), type: "IMAGE", withExif: true, visibility: "timeline" }), signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) throw new Error(`Immich search/random HTTP ${r.status}`);
    const assets = await r.json();
    return (Array.isArray(assets) ? assets : [])
      .filter((a) => a && UUID_RE.test(a.id) && !SCREENSHOT_RE.test(a.originalFileName || "") && !a.isTrashed)
      .map((a) => {
        const x = a.exifInfo || {};
        let w = x.exifImageWidth, h = x.exifImageHeight;
        if (["5", "6", "7", "8"].includes(String(x.orientation))) [w, h] = [h, w];
        return { id: a.id, portrait: !!(w && h && h > w), date: a.localDateTime || a.fileCreatedAt || null, place: [x.city, x.state].filter(Boolean).join(", ") || null };
      });
  }
  async image(id) {
    if (!UUID_RE.test(id)) return null;
    const r = await fetch(`${this.url}/api/assets/${id}/thumbnail?size=preview`, { headers: { "x-api-key": this.apiKey }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    return { type: r.headers.get("content-type") || "image/jpeg", body: Buffer.from(await r.arrayBuffer()) };
  }
}

/* ---------- Dropbox provider ----------
 * Screen-sized copies are fetched as they are needed and kept on the Pi, so the slideshow goes on without internet and
 * no photo is downloaded twice. A photo removed from Dropbox leaves the Pi at the next look. */
const DROPBOX_FOLDER = "/Photos";
const DROPBOX_RE = /\.(jpe?g|png|webp|gif|bmp|tiff?|heic)$/i;
const DROPBOX_BATCH = 6;      // fetched per refill: enough to find two portraits, few enough not to keep the screen waiting
const DROPBOX_KEEP = 1000;    // copies kept on the Pi (a few hundred MB at most)
const CACHED_RE = /^[0-9a-f]{20}\.jpg$/;

class DropboxPhotos {
  constructor() { this.files = new Map(); this.listedAt = 0; this.bad = new Set(); }
  file(id) { return path.join(dropbox.photoCacheDir(), `${id}.jpg`); }
  cached() { try { return fs.readdirSync(dropbox.photoCacheDir()).filter((f) => CACHED_RE.test(f)).map((f) => f.slice(0, 20)); } catch (e) { return []; } }
  async refreshList() {
    if (this.listedAt && Date.now() - this.listedAt < RESCAN_MS) return;
    const list = (await dropbox.listTree(DROPBOX_FOLDER))
      .filter((f) => DROPBOX_RE.test(f.name) && !SCREENSHOT_RE.test(f.name) && !f.name.startsWith(".") && f.size <= 20 * 1048576);   // Dropbox shrinks up to 20 MB
    // (the revision is part of the id, so an edited photo is fetched again)
    this.files = new Map(list.map((f) => [idFor(`${f.path}\n${f.rev}`), f]));
    this.listedAt = Date.now();
    this.cached().filter((id) => !this.files.has(id)).forEach((id) => fs.rmSync(this.file(id), { force: true }));
  }
  async fetchOne(id) {
    const f = this.file(id);
    if (fs.existsSync(f)) return true;
    const body = await dropbox.thumbnail(this.files.get(id).path);
    fs.mkdirSync(dropbox.photoCacheDir(), { recursive: true, mode: 0o700 });
    const tmp = `${f}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, f); } finally { fs.rmSync(tmp, { force: true }); }
    return true;
  }
  trim(keep) {
    const age = (id) => { try { return fs.statSync(this.file(id)).mtimeMs; } catch (e) { return 0; } };
    const all = this.cached();
    if (all.length <= DROPBOX_KEEP) return;
    all.filter((id) => !keep.includes(id)).sort((a, b) => age(a) - age(b)).slice(0, all.length - DROPBOX_KEEP)
      .forEach((id) => fs.rmSync(this.file(id), { force: true }));
  }
  describe(id) {
    let info = {}; try { info = readInfo(this.file(id)); } catch (e) { /* unreadable: still show it */ }
    // The small copy has no camera data; Dropbox's camera uploads are named by when they were taken
    const f = this.files.get(id), m = f && /^(\d{4}-\d\d-\d\d) \d\d\.\d\d\.\d\d/.exec(f.name);
    return { id, portrait: !!(info.width && info.height && info.height > info.width), date: m ? `${m[1]}T12:00:00Z` : null, place: null };
  }
  async candidates(n) {
    if (!dropbox.connected()) throw new Error("Dropbox isn't connected — connect it from phone setup → Backup");
    const count = Math.min(n, DROPBOX_BATCH);
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    let failure = null;
    try {
      await this.refreshList();
      const ids = shuffle([...this.files.keys()].filter((id) => !this.bad.has(id))).slice(0, count);
      const got = await Promise.all(ids.map((id) => this.fetchOne(id).then(() => id, (e) => {
        if (e.status === 404) this.listedAt = 0;   // gone since the list was made: look again next time
        else failure = e;
        if (/unsupported|conversion_error/.test(e.message)) this.bad.add(id);   // a file Dropbox can't turn into a picture
        return null;
      })));
      const ok = got.filter(Boolean);
      if (ok.length) { this.trim(ok); return ok.map((id) => this.describe(id)); }
    } catch (e) { failure = e; }
    // no internet, or Dropbox is busy: show what is already on the Pi
    const kept = shuffle(this.cached()).slice(0, count);
    if (kept.length) return kept.map((id) => this.describe(id));
    if (failure) throw failure;
    return [];
  }
  async image(id) {
    if (!/^[0-9a-f]{20}$/.test(id)) return null;
    try { return { type: "image/jpeg", body: await fs.promises.readFile(this.file(id)) }; } catch (e) { return null; }
  }
}

/* ---------- shared picking: no recent repeats, portraits come in pairs ---------- */
class PhotoPicker {
  constructor(source) { this.source = source; this.queue = []; this.recent = []; }
  async refill() {
    const list = await this.source.candidates(30);
    const fresh = list.filter((p) => p.id && !this.recent.includes(p.id));
    const seen = new Set();
    this.queue = (fresh.length ? fresh : list).filter((p) => p.id && !seen.has(p.id) && seen.add(p.id));
    this.pool = list;   // everything just fetched, incl. recently shown — used to find a portrait partner
  }
  async next() {
    // a photo was added or deleted from the phone: drop the ones lined up (a deleted one may be among them)
    if (this.seen !== changes) { this.seen = changes; this.queue = []; this.pool = []; }
    if (!this.queue.length) await this.refill();
    const first = this.queue.shift();
    if (!first) throw new Error("no photos found");
    const photos = [first];
    if (first.portrait) {
      let i = this.queue.findIndex((q) => q.portrait && q.id !== first.id);
      if (i < 0) { await this.refill(); i = this.queue.findIndex((q) => q.portrait && q.id !== first.id); }
      if (i >= 0) photos.push(this.queue.splice(i, 1)[0]);
      else {
        // small library: a recently shown portrait is a better partner than none
        const again = (this.pool || []).find((q) => q.portrait && q.id !== first.id);
        if (again) photos.push(again);
      }
    }
    photos.forEach((p) => this.recent.push(p.id));
    this.recent = this.recent.slice(-15);
    return { photos };
  }
  image(id) { return this.source.image(id); }
}

/* ---------- managing the folder from the phone page: list, upload, delete ----------
 * Only the photo folder itself (and its sub-folders) is touched, never a USB stick. Ids are opaque, as for the screen. */
const MAX_UPLOAD = 40 * 1024 * 1024;
// Uploads stop while the disk still has this much room: a full SD card breaks more than the slideshow (tests change it)
const KEEP_FREE_MB = () => Number(process.env.OPENSKY_KEEP_FREE_MB) || 500;
const idFor = (f) => crypto.createHash("sha1").update(f).digest("hex").slice(0, 20);
function listFolder(o) {
  const root = folderOf(o), out = [];
  const walk = (dir, depth) => {
    if (depth > 6 || out.length > 5000) return;
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (IMAGE_RE.test(e.name)) { try { const st = fs.statSync(p); out.push({ id: idFor(p), name: path.relative(root, p), size: st.size, added: st.mtimeMs, file: p }); } catch (err) { /* gone */ } }
    }
  };
  walk(root, 0);
  return out.sort((a, b) => b.added - a.added);
}
const findInFolder = (o, id) => listFolder(o).find((p) => p.id === id) || null;
// body: a Buffer holding a JPEG, PNG or WebP. Checks the bytes, not the name; never overwrites.
function savePhoto(o, name, body) {
  const fail = (m, status = 400) => Object.assign(new Error(m), { status });
  if (!Buffer.isBuffer(body) || body.length < 12) throw fail("That file is empty");
  if (body.length > MAX_UPLOAD) throw fail("That photo is too big (40 MB at most)", 413);
  const ext = body[0] === 0xff && body[1] === 0xd8 ? ".jpg" : body.toString("ascii", 1, 4) === "PNG" ? ".png" : body.toString("ascii", 0, 4) === "RIFF" && body.toString("ascii", 8, 12) === "WEBP" ? ".webp" : null;
  if (!ext) throw fail("Only JPEG, PNG and WebP photos can be added");
  const root = folderOf(o);
  fs.mkdirSync(root, { recursive: true });
  let free = Infinity; try { const d = fs.statfsSync(root); free = d.bavail * d.bsize; } catch (e) { /* unknown */ }
  if (free - body.length < KEEP_FREE_MB() * 1048576) throw fail("The Pi's storage is almost full, so no more photos can be added", 507);
  // (the slideshow skips files named like a screenshot; one that's added on purpose should show)
  const base = path.basename(String(name || "photo")).replace(/\.[^.]*$/, "").replace(SCREENSHOT_RE, "picture").replace(/[^\w .()&'-]+/g, "_").replace(/^[. ]+/, "").slice(0, 80) || "photo";
  let file = path.join(root, base + ext);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(root, `${base} (${n})${ext}`);
  // written under a hidden name first, so the slideshow never reads half a photo
  const tmp = path.join(root, `.upload-${crypto.randomBytes(6).toString("hex")}`);
  try { fs.writeFileSync(tmp, body, { flag: "wx" }); fs.renameSync(tmp, file); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  changes++;
  return { id: idFor(file), name: path.basename(file) };
}
function deletePhoto(o, id) {
  const p = findInFolder(o, id);
  if (!p) throw Object.assign(new Error("That photo is already gone"), { status: 404 });
  fs.unlinkSync(p.file);
  changes++;
  return true;
}

function createPhotoSource(o, secretFn) {
  const src = o.provider === "immich" ? new ImmichPhotos(o, secretFn("photos.immich.apiKey")) : o.provider === "dropbox" ? new DropboxPhotos() : new FolderPhotos(o);
  return new PhotoPicker(src);
}

module.exports = { folderOf, createPhotoSource, readInfo, listFolder, findInFolder, savePhoto, deletePhoto, MAX_UPLOAD };
