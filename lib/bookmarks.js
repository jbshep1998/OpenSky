/* The Browser page's bookmarks, kept on the Pi (config/bookmarks.json; included in backups). */
const fs = require("fs");
const path = require("path");

const MAX = 200;
const file = () => process.env.OPENSKY_BOOKMARKS
  || path.join(path.dirname(process.env.OPENSKY_SETTINGS || path.join(global.root_path || process.cwd(), "config", "opensky.json")), "bookmarks.json");

const valid = (b) => b && typeof b.url === "string" && /^https:\/\//i.test(b.url) && b.url.length <= 2000;
const clean = (b) => ({ url: b.url, title: String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 100) || new URL(b.url).hostname });

function list() {
  try {
    const d = JSON.parse(fs.readFileSync(file(), "utf8"));
    return (Array.isArray(d.bookmarks) ? d.bookmarks : []).filter((b) => valid(b) && URL.canParse(b.url)).map(clean).slice(0, MAX);
  } catch (e) {
    // a damaged file is set aside, not written over
    if (e.code !== "ENOENT") { try { fs.renameSync(file(), `${file()}.damaged-${Date.now()}`); } catch (x) { /* gone */ } }
    return [];
  }
}

function save(bookmarks) {
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify({ version: 1, bookmarks }, null, 2) + "\n");
  fs.renameSync(`${f}.tmp`, f);
  return bookmarks;
}

function add(url, title) {
  const all = list();
  if (!valid({ url }) || !URL.canParse(url) || all.some((b) => b.url === url) || all.length >= MAX) return all;
  return save([clean({ url, title }), ...all]);
}

const remove = (url) => save(list().filter((b) => b.url !== url));

module.exports = { list, add, remove };
