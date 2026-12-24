// Languages: a tour of every page and the popups in the screen's language (OPENSKY_TEST_LANGUAGE, default "es").
// Collects every text the screen shows that isn't the family's own (event titles, list items, names…) and fails if
// any of it is still an English phrase OpenSky knows (lib/i18n/table.js) — i.e. a phrase the language misses or
// one the translator didn't reach. With OPENSKY_I18N_COLLECT=1 it writes what it saw to tools/out/i18n-seen.json
// (how the phrase list is gathered).
const fs = require("fs"), path = require("path"), http = require("http");
const OUT = path.join(__dirname, "..", "out");
const LANG = process.env.OPENSKY_TEST_LANGUAGE || "es";
const CH = path.join(OUT, "i18n-chores.test.json"), ML = path.join(OUT, "i18n-meals.test.json");
const T = new Date(), key = `${T.getFullYear()}-${String(T.getMonth() + 1).padStart(2, "0")}-${String(T.getDate()).padStart(2, "0")}`;
fs.writeFileSync(CH, JSON.stringify({ version: 1, chores: [{ id: "c-bed-0001", name: "Bed", who: "Kid", icon: "bed", days: [], time: "morning", stars: 2 }, { id: "c-trash-01", name: "Trash", who: "Mom", icon: "trash", days: [], weekly: true }, { id: "c-dish-001", name: "Dishes", who: "", icon: "dishes", days: [], time: "evening" }], done: {}, rewards: { Kid: { goal: 3, text: "Park" } } }));
fs.writeFileSync(ML, JSON.stringify({ version: 1, plan: { [key]: { dinner: { name: "Tacos", mealId: "m-1" } } }, saved: [{ id: "m-1", name: "Tacos", ingredients: ["Tortillas", "Milk"] }] }));
// lists with due dates (overdue, today, tomorrow), so their labels are checked too
const ymd = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
fs.writeFileSync(path.join(OUT, "lists.test.json"), JSON.stringify({ version: 1, lists: { Groceries: [{ id: "g1", text: "Milk", due: ymd(-2) }, { id: "g2", text: "Apples", due: ymd(0) }, { id: "g3", text: "Bread", due: ymd(1) }], Chores: [{ id: "c1", text: "Mow", due: ymd(9) }] } }));
const fake = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ elements: [
  { type: "node", id: 1, lat: 42.361, lon: -71.058, tags: { amenity: "restaurant", name: "Tony's", cuisine: "pizza", takeaway: "yes", delivery: "yes", opening_hours: "24/7", phone: "555", "addr:street": "Main St" } },
  { type: "node", id: 2, lat: 42.37, lon: -71.05, tags: { amenity: "cafe", name: "Bean", opening_hours: `${["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].filter((_, i) => i !== T.getDay()).join(",")} 06:00-07:00` } },
  { type: "node", id: 3, lat: 42.375, lon: -71.04, tags: { amenity: "pub", name: "Anchor" } },
  { type: "node", id: 4, lat: 42.365, lon: -71.045, tags: { amenity: "fast_food", name: "Barn", opening_hours: "Mo-Su 10:00-23:59" } }] })); });
fake.listen(8099, "127.0.0.1"); fake.unref();

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const seen = new Set();
  const look = async (where) => {
    await h.sleep(700);
    const texts = await page.evaluate(() => {
      const SKIP = "[data-no-i18n], .hd-event-title, .os-ag-name, .os-ag-meta, .CX3 .title, .CX3 .event, .lc-item-text, .lc-list-title, .ch-name b, .ch-who b, .ml-name, .ml-saved-row, .fd-name, .fd-i, .fd-web, .os-frame-next span, .hd-meal, .hd-nw-name, .hb-title, .event-view-title, .event-detail-text, .day-event-title, .wg-tile, .wg-key, .okb, input, textarea, script, style, .osu-code, .hb-profile, .hb-cd-name, .os-toast";
      const out = [];
      const vis = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05) return false; } const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) { const t = n.nodeValue.trim(); const el = n.parentElement; if (t && /[A-Za-zÀ-ÿ]/.test(t) && el && !el.closest(SKIP) && vis(el)) out.push(t); }
      for (const el of document.querySelectorAll("[placeholder], [aria-label]")) if (vis(el) && !el.closest("[data-no-i18n], .hb-profile, .ch-icon-opt")) for (const a of ["placeholder", "aria-label"]) { const v = el.getAttribute(a); if (v && /[A-Za-z]/.test(v)) out.push(v); }
      return out;
    });
    texts.forEach((t) => seen.add(t));
    if (["home", "month", "chores", "meals", "food", "food detail", "settings", "timer", "chore form"].includes(where)) await h.shot(`i18n-${LANG}-${where.replace(/ /g, "-")}`);
  };
  const go = async (cls) => { await page.evaluate((c) => document.querySelector(c)?.click(), `.os-page-${cls}`); await h.sleep(1800); };
  const sidebar = (n, p) => page.evaluate(([a, b]) => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification(a, b), [n, p]);
  const click = (sel, text) => page.evaluate(([s, t]) => { const e = [...document.querySelectorAll(s)].find((x) => !t || x.textContent.trim() === t || x.textContent.includes(t)); if (e) e.click(); return !!e; }, [sel, text]);
  const closeAll = async () => { await page.evaluate(() => { document.querySelectorAll(".os-pop-overlay, .osl-overlay, .osp-overlay").forEach((o) => o.remove()); const ed = MM.getModules().withClass("MMM-OpenSky-EventEditor")[0]; if (ed.mode) ed.closeModal(); const st = MM.getModules().withClass("MMM-OpenSky-Settings")[0]; if (st.isOpen()) st.close(); }); await h.sleep(300); };

  await until(() => page.evaluate(() => document.querySelectorAll(".hd-week .hd-event").length > 0));
  // Home + its popups
  await go("home"); await look("home");
  await click(".hd-week .hd-event"); await look("event view");
  await click(".event-edit-btn"); await look("event edit");
  await page.evaluate(() => document.querySelector("#event-start-time + .osp-field")?.click()); await look("time picker"); await closeAll();
  await page.evaluate(() => document.querySelector(".hd-add").click()); await h.sleep(800);
  await page.evaluate(() => document.querySelector("#event-start-date + .osp-field")?.click()); await look("date picker"); await closeAll();
  await page.evaluate(() => document.querySelector(".hd-day:not(.hd-nextweek)").click()); await look("day list"); await closeAll();
  await page.evaluate(() => document.querySelector(".hd-lists .lc-add-item").click()); await look("list add");
  await click(".osl-btn", "Cancel"); await h.sleep(300);
  await page.evaluate(() => document.querySelector(".hd-lists .lc-item-text").click()); await look("list edit"); await click(".osl-btn", "Cancel");
  await page.evaluate(() => document.querySelector(".hd-lists .lc-check").click()); await look("undo"); await h.sleep(6000);
  // Calendar
  await go("calendar"); await look("month");
  await click(".os-view-agenda"); await look("agenda"); await click(".os-view-month");
  // Lists, Chores (+ edit popups), Meals (+ popups), Food (+ detail)
  await go("lists"); await look("lists");
  await go("chores"); await look("chores");
  await click(".ch-item", "Dishes"); await look("who did it"); await closeAll();
  await click(".ch-edit"); await look("chores edit");
  await click(".ch-add"); await h.sleep(400); await click(".ch-pop .os-chip", "Some days"); await look("chore form"); await closeAll();
  await click(".ch-col-head", "Kid"); await look("reward form"); await closeAll();
  await click(".ch-item", "Bed"); await h.sleep(500); await click(".ch-pop .os-pop-btn", "Delete"); await look("chore delete"); await closeAll();
  await click(".ch-edit");
  await go("meals"); await look("meals");
  await click(".ml-cell.set"); await look("meal slot"); await closeAll();
  await click(".ml-cell:not(.set)"); await click(".ml-pop .ml-remember"); await look("meal new"); await closeAll();
  await click(".ml-saved"); await look("saved meals"); await click(".ml-saved-row"); await look("saved meal"); await closeAll();
  await go("food"); await until(() => page.evaluate(() => document.querySelectorAll(".fd-card").length > 0)); await look("food");
  await click(".fd-card", "Tony"); await look("food detail"); await closeAll();
  await click(".fd-surprise"); await look("surprise"); await closeAll();
  await click(".fd-chip", "Favorites"); await look("food empty"); await click(".fd-chip", "Favorites");
  await page.evaluate(() => document.querySelector(".fd-sort + .osp-field")?.click()); await look("food sort"); await closeAll();
  // Word game, Timer
  await go("wordgame"); await look("word game");
  await go("timer"); await look("timer");
  await page.evaluate(() => document.querySelector(".timer-quickadd-btn")?.click()); await h.sleep(800); await look("timer running");
  await page.evaluate(() => document.querySelector(".timer-control-btn.pause")?.click()); await h.sleep(400); await look("timer paused");
  await page.evaluate(() => document.querySelector(".timer-control-btn.cancel")?.click()); await h.sleep(400);
  // Settings (all of it: scroll), the phone pairing card, photo frame
  await go("home");
  await sidebar("OPENSKY_SETTINGS_OPEN"); await h.sleep(1500); await look("settings");
  for (let i = 1; i <= 6; i++) { await page.evaluate((k) => { const b = document.querySelector(".ost-body"); b.scrollTop = (b.scrollHeight / 6) * k; }, i); await look(`settings ${i}`); }
  await page.evaluate(() => document.querySelector(".ost-add-web")?.click()); await look("web form");
  await closeAll();
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Setup")[0].sendSocketNotification("OS_SETUP_OPEN")); await h.sleep(1500); await look("pairing");
  await page.evaluate(() => document.querySelectorAll(".osu-overlay").forEach((o) => o.remove()));
  await sidebar("OPENSKY_FRAME_MINUTES", 0.03); await until(() => page.evaluate(() => !!document.querySelector(".os-frame.shown")), 60); await look("photo frame");

  const list = [...seen].sort();
  if (process.env.OPENSKY_I18N_COLLECT === "1") fs.writeFileSync(path.join(OUT, "i18n-seen.json"), JSON.stringify(list, null, 1));
  let english = [];
  const col = { es: 1, fr: 2, de: 3, pt: 4 }[LANG] || 1;
  english = require("../../lib/i18n/table.js").filter((r) => r[0] !== r[col]).map((r) => r[0]);   // (a phrase that's the same in this language is fine)
  const I = require("../../lib/client/i18n.js");
  const known = new Set(english);
  const left = list.filter((t) => known.has(t) || english.some((p) => /\{\w+\}/.test(p) && new RegExp(`^${p.split(/(\{\w+\})/).map((x) => (/^\{\w+\}$/.test(x) ? ".+?" : x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`).test(t)));
  ok(`${LANG}: the tour saw ${list.length} texts; none is an untranslated English phrase`, list.length > 150 && left.length === 0, left.slice(0, 40));
  ok(`${LANG}: the page says it's in that language (dates too)`, await page.evaluate(() => document.documentElement.lang || config.language) !== "en");
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => {
  s.pages = ["home", "calendar", "lists", "chores", "meals", "food", "wordgame", "timer"];
  const loc = { en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", pt: "pt-BR" }[LANG] || "en-US";
  s.locale = { ...(s.locale || {}), language: LANG, locale: loc };
};
module.exports.env = { OPENSKY_CHORES: CH, OPENSKY_MEALS: ML, OPENSKY_OVERPASS_URL: "http://127.0.0.1:8099/i" };
