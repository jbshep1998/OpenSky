/* The Browser page's bookmarks and its ad switch, kept on the Pi (config/bookmarks.json; included in backups). */
const fs = require("fs");
const path = require("path");

const MAX = 200;
const file = () => process.env.OPENSKY_BOOKMARKS
  || path.join(path.dirname(process.env.OPENSKY_SETTINGS || path.join(global.root_path || process.cwd(), "config", "opensky.json")), "bookmarks.json");

const valid = (b) => b && typeof b.url === "string" && /^https:\/\//i.test(b.url) && b.url.length <= 2000;
const clean = (b) => ({ url: b.url, title: String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 100) || new URL(b.url).hostname });

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(file(), "utf8"));
    return d && typeof d === "object" ? d : {};
  } catch (e) {
    // a damaged file is set aside, not written over
    if (e.code !== "ENOENT") { try { fs.renameSync(file(), `${file()}.damaged-${Date.now()}`); } catch (x) { /* gone */ } }
    return {};
  }
}

function write(changes) {
  const f = file(), data = { ...read(), ...changes, version: 1 };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(`${f}.tmp`, f);
}

function list() {
  const all = read().bookmarks;
  return (Array.isArray(all) ? all : []).filter((b) => valid(b) && URL.canParse(b.url)).map(clean).slice(0, MAX);
}

function save(bookmarks) {
  write({ bookmarks });
  return bookmarks;
}

// ads are let through unless the family switched blocking on
const adBlock = () => read().adBlock === true;
function setAdBlock(on) {
  write({ adBlock: on === true });
  return on === true;
}

function add(url, title) {
  const all = list();
  if (!valid({ url }) || !URL.canParse(url) || all.some((b) => b.url === url) || all.length >= MAX) return all;
  return save([clean({ url, title }), ...all]);
}

const remove = (url) => save(list().filter((b) => b.url !== url));

module.exports = { list, add, remove, adBlock, setAdBlock };
