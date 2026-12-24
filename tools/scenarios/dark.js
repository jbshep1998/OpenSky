// The dark look: Settings → Look → Dark works at once; every page and the popups are checked for text that's hard to
// read (contrast below 3:1 against what's really behind it), in the dark look and — as a baseline — the light one.
// Screenshots: tools/out/dark-*.png. "Automatic" follows the sun (lib/client/sun.js, unit-tested).
const fs = require("fs"), path = require("path"), http = require("http");
const OUT = path.join(__dirname, "..", "out");
const CH = path.join(OUT, "dark-chores.test.json"), ML = path.join(OUT, "dark-meals.test.json");
const T = new Date(), key = `${T.getFullYear()}-${String(T.getMonth() + 1).padStart(2, "0")}-${String(T.getDate()).padStart(2, "0")}`;
fs.writeFileSync(CH, JSON.stringify({ version: 1, chores: [{ id: "c-bed-0001", name: "Make the bed", who: "Kid", icon: "bed", days: [], time: "morning", stars: 2 }, { id: "c-dish-001", name: "Dishes", who: "", icon: "dishes", days: [] }], done: { [key]: { "c-bed-0001": { by: "Kid", stars: 2 } } }, rewards: { Kid: { goal: 10, text: "Movie night" } } }));
fs.writeFileSync(ML, JSON.stringify({ version: 1, plan: { [key]: { dinner: { name: "Tacos" } } }, saved: [{ id: "m-1", name: "Tacos", ingredients: ["Tortillas"] }] }));
// lists with due dates (overdue, today, tomorrow), so their labels are checked too
const ymd = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
fs.writeFileSync(path.join(OUT, "lists.test.json"), JSON.stringify({ version: 1, lists: { Groceries: [{ id: "g1", text: "Milk", due: ymd(-2) }, { id: "g2", text: "Apples", due: ymd(0) }, { id: "g3", text: "Bread", due: ymd(1) }], Chores: [{ id: "c1", text: "Mow", due: ymd(9) }] } }));
const fake = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ elements: [{ type: "node", id: 1, lat: 42.361, lon: -71.058, tags: { amenity: "restaurant", name: "Tony's", cuisine: "pizza", opening_hours: "24/7" } }, { type: "node", id: 2, lat: 42.37, lon: -71.05, tags: { amenity: "cafe", name: "Bean There", opening_hours: "Mo 06:00-07:00" } }] })); });
fake.listen(8098, "127.0.0.1"); fake.unref();

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  // text that's hard to read: every visible element with its own text, against the first solid background behind it
  const lowContrast = () => page.evaluate(() => {
    const rgb = (s) => {
      const c = s.match(/color\(srgb ([^)]+)\)/);   // what color-mix() computes to
      if (c) { const p = c[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
      const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const bgOf = (el) => {
      const stack = [];
      for (let e = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.backgroundImage && cs.backgroundImage !== "none" && !/^url\(/.test(cs.backgroundImage)) return null;   // a gradient: can't tell, skip
        const c = rgb(cs.backgroundColor);
        if (c && c.a > 0) { stack.push(c); if (c.a >= 0.99) break; }
      }
      let out = { r: 255, g: 255, b: 255, a: 1 };
      if (!stack.length || stack[stack.length - 1].a < 0.99) out = getComputedStyle(document.body).backgroundColor ? rgb(getComputedStyle(document.body).backgroundColor) : out;
      for (const c of stack.reverse()) out = blend(c, out);
      return out;
    };
    const bad = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      if (el.closest(".cell:not(.focusMonth), .ch-item.done, .hd-event.passed, .CX3 .event.passed")) continue;   // faded on purpose (other months, done, over)
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) < 0.3) continue;
      let hidden = false;
      for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === "none" || Number(s.opacity) < 0.3 || s.visibility === "hidden") { hidden = true; break; } }
      if (hidden) continue;
      const at = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
      if (!at || (!el.contains(at) && !at.contains(el))) continue;   // covered by something else
      const fg = rgb(cs.color), bg = bgOf(el);
      if (!fg || !bg) continue;
      const c = blend(fg, bg), L1 = lum(c), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      if (ratio < 3) bad.push(`${(el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : el.tagName)} "${el.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)}`);
    }
    return bad;
  });
  const results = {};
  const check = async (name, theme) => { await h.sleep(700); const bad = await lowContrast(); results[`${theme}:${name}`] = bad; await h.shot(`${theme}-${name}`); return bad; };
  const go = async (cls) => { await page.evaluate((c) => document.querySelector(c)?.click(), `.os-page-${cls}`); await h.sleep(1800); };

  const tour = async (theme) => {
    await go("home"); await check("home", theme);
    await go("calendar"); await check("month", theme);
    await page.evaluate(() => document.querySelector(".os-view-agenda").click()); await check("agenda", theme);
    await page.evaluate(() => document.querySelector(".os-view-month").click());
    await go("lists"); await check("lists", theme);
    await go("chores"); await check("chores", theme);
    await go("meals"); await check("meals", theme);
    await go("food"); await until(() => page.evaluate(() => document.querySelectorAll(".fd-card").length > 0)); await check("food", theme);
    await go("wordgame"); await check("wordgame", theme);
    await go("timer"); await check("timer", theme);
    await go("home");
    await page.evaluate(() => document.querySelector(".hd-add").click()); await h.sleep(900); await check("editor", theme);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-EventEditor")[0].closeModal());
    await page.evaluate(() => document.querySelector(".hd-lists .lc-add-item").click()); await until(() => page.evaluate(() => document.body.classList.contains("kb-open"))); await check("list-popup", theme);
    await page.evaluate(() => [...document.querySelectorAll(".osl-btn")].find((b) => b.textContent === "Cancel").click()); await h.sleep(300);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN")); await h.sleep(1500); await check("settings", theme);
  };

  ok("starts light", !(await page.evaluate(() => document.body.classList.contains("os-dark"))));
  await tour("light");
  // Settings → Look → Dark: at once, and saved
  await until(() => page.evaluate(() => !!document.querySelector('[data-seg="theme"] button[data-v="dark"]')));
  await page.evaluate(() => document.querySelector('[data-seg="theme"] button[data-v="dark"]').click()); await h.sleep(800);
  const saved = await until(() => page.evaluate(() => { const m = MM.getModules().withClass("MMM-OpenSky-Settings")[0]; return m.prefs && m.prefs.prefs.theme === "dark"; }));
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  ok("Settings → Look → Dark: dark at once (no restart), and saved", saved && await page.evaluate(() => document.body.classList.contains("os-dark")) && bg === "rgb(15, 20, 27)", bg);
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close()); await h.sleep(300);
  await tour("dark");
  for (const theme of ["light", "dark"]) {
    const bad = Object.entries(results).filter(([k, v]) => k.startsWith(theme) && v.length);
    ok(`${theme}: no hard-to-read text on any page or popup`, !bad.length, Object.fromEntries(bad.map(([k, v]) => [k, v.slice(0, 8)])));
  }
  // Automatic follows the sun at home (Boston): what it shows now matches the sun
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_LOOK", { theme: "auto" })); await h.sleep(500);
  const auto = await page.evaluate(() => ({ dark: document.body.classList.contains("os-dark"), sun: window.OpenSkySun.isDark(new Date(), 42.3601, -71.0589) }));
  ok("Automatic: dark exactly when the sun is down at home", auto.dark === auto.sun, auto);

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "chores", "meals", "food", "wordgame", "timer"]; };
module.exports.env = { OPENSKY_CHORES: CH, OPENSKY_MEALS: ML, OPENSKY_OVERPASS_URL: "http://127.0.0.1:8098/i" };
