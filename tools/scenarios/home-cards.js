// Home's right side (2.5): two cards, top and bottom, each Lists, Photos, Chores, Forecast, Up next, Meals or Off
// (home.cards). Starts as Chores over Forecast: today's chores per person, ticked off right there (an "anyone" chore asks
// who did it); the forecast with the next hours and the coming days. Then the screen's Settings switches them at once
// and saves them: Up next (a countdown to the next event) over Meals, Up next alone (Off), a card with nothing to show
// giving its place to the photos, and back to the default (the setting removed).
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "out");
fs.mkdirSync(OUT, { recursive: true });
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = ymd(new Date());

const CHORES = path.join(OUT, "home-cards-chores.test.json");
fs.writeFileSync(CHORES, JSON.stringify({ version: 1, chores: [
  { id: "c-bed-0001", name: "Make the bed", who: "Kid", icon: "bed", days: [], time: "morning", stars: 2 },
  { id: "c-teeth-001", name: "Brush teeth", who: "Kid", icon: "teeth", days: [], time: "evening", stars: 1 },
  { id: "c-trash-001", name: "Trash out", who: "Mom", icon: "trash", days: [], time: "", stars: 1 },
  { id: "c-dish-0001", name: "Dishes", who: "", icon: "dishes", days: [], time: "evening", stars: 1 }
], done: {}, rewards: {} }));

const MEALS = path.join(OUT, "home-cards-meals.test.json");
const later = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return ymd(d); };
fs.writeFileSync(MEALS, JSON.stringify({ version: 1, plan: { [TODAY]: { dinner: { name: "Spaghetti", mealId: "" } }, [later(2)]: { dinner: { name: "Tacos", mealId: "" } } }, saved: [] }));

// the calendar: something in two hours (the next event), and tomorrow's dentist
const CAL = path.join(OUT, "home-cards-calendar.test.json");
const soon = new Date(Date.now() + 2 * 3600e3 + 30e3); soon.setSeconds(0, 0);
const tmr = new Date(); tmr.setDate(tmr.getDate() + 1); tmr.setHours(9, 0, 0, 0);
const ev = (title, start, mins, location = "") => ({ uid: title.replace(/\W/g, ""), calendar: "Testers", title, start: start.toISOString(), end: new Date(start.getTime() + mins * 60e3).toISOString(),
  allDay: false, description: "", location, updated: new Date().toISOString() });
fs.writeFileSync(CAL, JSON.stringify({ version: 1, events: [ev("Soccer practice", soon, 60, "Town field"), ev("Dentist", tmr, 30)] }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const settings = () => JSON.parse(fs.readFileSync(path.join(OUT, "opensky.test.json"), "utf8"));
  const cdp = await page.context().newCDPSession(page);
  const finger = async (sel, text) => {
    const c = await page.evaluate(([s, t]) => { const e = [...document.querySelectorAll(s)].find((x) => !t || x.textContent.includes(t)); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [sel, text]);
    if (!c) throw new Error(`not found: ${sel} ${text || ""}`);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [c] }); await h.sleep(120);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(500);
  };
  // the right side: which cards show, top to bottom, and their heights
  const side = () => page.evaluate(() => [...document.querySelectorAll(".hd-right > .hd-rcard")].filter((c) => !c.hidden && c.getBoundingClientRect().height > 0)
    .map((c) => ({ card: c.dataset.card || (c.classList.contains("hd-lists") ? "lists" : "photos"), h: Math.round(c.getBoundingClientRect().height),
      slot: ["top", "bottom", "full"].find((s) => c.classList.contains(`hd-slot-${s}`)) })));
  const names = (s) => s.map((x) => x.card).join(",");
  const choose = async (top, bottom) => {
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
    await until(() => page.evaluate(() => !!document.querySelector('[data-pref="homeTop"]')));
    await page.evaluate(([t, b]) => {
      const set = (sel, v) => { const s = document.querySelector(sel); s.value = v; s.dispatchEvent(new Event("change")); };
      set('[data-pref="homeTop"]', t); set('[data-pref="homeBottom"]', b);
    }, [top, bottom]);
    await h.sleep(900);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close()); await h.sleep(700);
  };

  // 1. Chores over Forecast (from opensky.json)
  await until(async () => names(await side()) === "chores,forecast");
  let S = await side();
  ok("opensky.json home.cards [chores, forecast]: Chores on top, Forecast below, no lists or photos", names(S) === "chores,forecast" && S[0].slot === "top" && S[1].slot === "bottom" && S[0].h > S[1].h, S);
  const chores = () => page.evaluate(() => [...document.querySelectorAll(".hd-x-chores .hd-ch-col")].map((c) => ({ who: c.querySelector(".hd-ch-who b").textContent,
    items: [...c.querySelectorAll(".hd-ch-item")].map((i) => (i.classList.contains("done") ? "✓" : "") + i.querySelector(".hd-ch-name").textContent) })));
  let C = await chores();
  ok("Chores card: a column per person, today's chores in it", JSON.stringify(C.map((c) => c.who)) === '["Mom","Kid","Anyone"]' && C[1].items.includes("Make the bed") && C[2].items.includes("Dishes"), C);
  ok("…the count on top", (await page.evaluate(() => document.querySelector(".hd-x-chores .hd-x-sub").textContent)) === "4 left");

  await finger(".hd-x-chores .hd-ch-item", "Make the bed");
  await until(async () => ((JSON.parse(fs.readFileSync(CHORES, "utf8")).done[TODAY] || {})["c-bed-0001"]));
  await h.sleep(600);
  C = await chores();
  const saved1 = JSON.parse(fs.readFileSync(CHORES, "utf8")).done[TODAY] || {};
  ok("a finger tap ticks a chore off on Home (saved, the same as the Chores page)", !!saved1["c-bed-0001"] && C[1].items.includes("✓Make the bed"), { C, saved: saved1 });
  ok("…today's tile counts it too", await page.evaluate(() => (document.querySelector(".hd-is-today .hd-chores") || {}).textContent || "").then((t) => /2.*1|3/.test(t.replace(/\s/g, ""))));

  await finger(".hd-x-chores .hd-ch-item", "Dishes");
  const asked = await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .ch-who-chips")));
  ok("an 'anyone' chore asks who did it", asked);
  if (asked) await finger(".ch-pop .os-chip", "Mom");
  await until(async () => ((JSON.parse(fs.readFileSync(CHORES, "utf8")).done[TODAY] || {})["c-dish-0001"]));
  await h.sleep(600);
  const saved2 = (JSON.parse(fs.readFileSync(CHORES, "utf8")).done[TODAY] || {})["c-dish-0001"];
  C = await chores();
  ok("…Mom did it: saved as hers, shown done with her name", saved2 && saved2.by === "Mom" && C[2].items.includes("✓Dishes · Mom"), { saved2, C });

  // 2. the forecast (a made-up one, so the test knows what to expect)
  const now = new Date(), hourKey = (d) => `${ymd(d)}T${pad(d.getHours())}:00`;
  const hourly = [...Array(25)].map((_, i) => { const d = new Date(now); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + i); return { time: hourKey(d), temp: 40 + (i % 6), id: i === 4 ? 500 : 800, rain: i === 4 ? 70 : 0 }; });
  const daily = Object.fromEntries([...Array(8)].map((_, i) => { const d = new Date(now); d.setDate(d.getDate() + i); return [ymd(d), { high: 50 + i, low: 30 + i, id: i === 1 ? 600 : 801, rain: i === 1 ? 80 : 5 }]; }));
  await page.evaluate((wx) => MM.getModules().withClass("MMM-OpenSky-Header")[0].sendNotification("OPENSKY_WEATHER", wx), { current: { temp: 44, id: 800, feels: 39, wind: 12 }, daily, hourly, units: "imperial" });
  await h.sleep(500);
  const F = await page.evaluate(() => { const c = document.querySelector(".hd-x-forecast"); return { now: c.querySelector(".hd-wx-now").textContent.replace(/\s+/g, " ").trim(),
    hours: [...c.querySelectorAll(".hd-fc-hour")].map((x) => x.textContent.replace(/\s+/g, " ").trim()),
    days: [...c.querySelectorAll(".hd-fc-day:not([hidden])")].map((x) => x.querySelector(".hd-fc-name").textContent + " " + x.querySelector(".hd-fc-lo").textContent + "/" + x.querySelector(".hd-fc-hi").textContent + (x.querySelector(".hd-fc-rain") ? " " + x.querySelector(".hd-fc-rain").textContent : "")),
    cut: (() => { const b = c.querySelector(".hd-fc-days"); return b.scrollHeight - b.clientHeight; })() }; });
  ok("Forecast card: now (feels like, wind), the next hours every 2 hours from now, rain chances", F.now.includes("44°") && F.now.includes("Feels like 39°") && F.now.includes("Wind 12 mph") &&
    F.hours.length >= 5 && F.hours[0].startsWith("Now") && F.hours[2].includes("70%"), F);
  ok("…the days: Today, Tomorrow (snow, 80%), lows and highs, only whole rows", F.days[0] === "Today 30°/50°" && F.days[1] === "Tomorrow 31°/51° 80%" && F.days.length >= 3 && F.cut <= 1, F);
  await h.shot("home-cards-chores-forecast");

  // 3. Settings → Up next over Meals: at once, and saved
  await choose("upnext", "meals");
  S = await side();
  ok("Settings → Up next over Meals: at once, saved in opensky.json", names(S) === "upnext,meals" && JSON.stringify(settings().home) === '{"cards":["upnext","meals"]}', { S, home: settings().home });
  const U = await page.evaluate(() => { const c = document.querySelector(".hd-x-upnext"); return { first: c.querySelector(".hd-un-main b").textContent, when: c.querySelector(".hd-un-main small").textContent,
    where: c.querySelector(".hd-un-where").textContent, count: c.querySelector(".hd-un-count").textContent, rows: [...c.querySelectorAll(".hd-un-row:not([hidden])")].map((r) => r.querySelector(".hd-un-name").textContent + " | " + r.querySelector(".hd-un-when").textContent) }; });
  ok("Up next: the next event with where and a countdown, then the ones after it", U.first === "Soccer practice" && U.where === "Town field" && /^In (2 h|1 h 59 min|1 h 58 min)$/.test(U.count) &&
    U.rows.some((r) => r.startsWith("Dentist | Tomorrow · 9")), U);
  const M = await page.evaluate(() => [...document.querySelectorAll(".hd-x-meals .hd-ml-row:not([hidden])")].map((r) => (r.classList.contains("today") ? "*" : "") + r.querySelector(".hd-ml-name").textContent));
  ok("Meals: the week's meals, today first and marked", M[0] === "*Spaghetti" && M[2] === "Tacos" && M[1] === "—", M);
  await h.shot("home-cards-upnext-meals");
  // the event opens like anywhere else (CALENDAR_EVENT_CLICKED, which the event view answers)
  await page.evaluate(() => { const m = MM.getModules().withClass("MMM-OpenSky-Home")[0], o = m.sendNotification.bind(m); window.__sent = []; m.sendNotification = (n, p) => { window.__sent.push([n, p && p.title]); return o(n, p); }; });
  await finger(".hd-un-first");
  const sent = await page.evaluate(() => window.__sent);
  ok("tapping the next event opens it (CALENDAR_EVENT_CLICKED)", sent.some((x) => x[0] === "CALENDAR_EVENT_CLICKED" && x[1] === "Soccer practice"), sent);
  await page.evaluate(() => document.querySelectorAll(".event-close-btn").forEach((b) => b.offsetParent && b.click())); await h.sleep(500);

  // 4. Off: the other card takes the whole side
  await choose("off", "upnext");
  S = await side();
  ok("top Off: Up next fills the whole side", names(S) === "upnext" && S[0].slot === "full", S);

  // 5. a card with nothing to show gives its place to the photos (no chores today)
  await choose("chores", "upnext");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Chores")[0].sendNotification("OPENSKY_CHORES_TODAY", { day: new Date().toISOString().slice(0, 10), total: 0, left: 0, people: [] }));
  await h.sleep(400);
  S = await side();
  ok("Chores with none today → the photos instead", names(S) === "photos,upnext", S);

  // 6. back to Lists over Photos: the setting is removed
  await choose("lists", "photos");
  S = await side();
  ok("back to Lists over Photos (the default): the setting is removed", names(S) === "lists,photos" && !("home" in settings()), { S, home: settings().home });

  // 7. dark look
  await page.evaluate(() => document.body.classList.add("os-dark"));
  await choose("forecast", "upnext");
  const dk = await page.evaluate(() => getComputedStyle(document.querySelector(".hd-fc-hours")).backgroundColor);
  ok("dark look: the cards are dark too", dk !== "rgb(245, 246, 248)", dk);
  await h.shot("home-cards-dark");
  await page.evaluate(() => document.body.classList.remove("os-dark"));
  await choose("lists", "photos");

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.env = { OPENSKY_CHORES: CHORES, OPENSKY_MEALS: MEALS, OPENSKY_LOCAL_CALENDAR: CAL };
module.exports.patchSettings = (s) => {
  s.pages = ["home", "calendar", "lists", "chores", "meals", "timer"];
  s.home = { cards: ["chores", "forecast"] };
  s.header.occasions = []; s.header.birthdaysFromCalendar = false;
};
