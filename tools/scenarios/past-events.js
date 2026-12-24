// Past events (#31): one setting, Faded / Greyed out / Hidden, for events that are over — on the month view, the agenda
// and Home. Starts from opensky.json (calendar.pastEvents "grey"), then the screen's Settings panel switches it, at
// once (no restart), and saves it. Its own on-device calendar: yesterday's lunch, something early this morning (over),
// and tomorrow's zoo trip.
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "out");
const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
const CAL = path.join(OUT, "past-calendar.test.json");
const ev = (title, start, end) => ({ uid: title.replace(/\W/g, ""), calendar: "Testers", title, start: start.toISOString(), end: end.toISOString(), allDay: false, description: "", location: "", updated: new Date().toISOString() });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(CAL, JSON.stringify({ version: 1, events: [
  ev("Yesterday lunch", at(-1, 12), at(-1, 13)),
  ev("Early swim", at(0, 0, 0), at(0, 0, 1)),          // over (unless the test runs in the first minute after midnight)
  ev("Zoo trip", at(1, 10), at(1, 11))
] }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const settings = () => JSON.parse(fs.readFileSync(path.join(OUT, "opensky.test.json"), "utf8"));
  // what each place shows: the month view's events (and how they look), the agenda's today, Home's today tile
  const look = () => page.evaluate(() => {
    const cs = (e) => (e ? getComputedStyle(e) : null);
    const evt = (name) => [...document.querySelectorAll(".CX3 .event")].find((e) => (e.querySelector(".title") || e).textContent.includes(name));
    const pastCell = document.querySelector(".CX3 .cell.past"), todayCell = document.querySelector(".CX3 .cell.today");
    const y = evt("Yesterday lunch"), d = evt("Zoo trip");
    return {
      body: document.body.className.split(/\s+/).filter((c) => c.startsWith("os-past-")).join(),
      month: { yesterday: y ? { passed: y.classList.contains("passed"), filter: cs(y).filter, opacity: cs(y).opacity } : null, dentist: d ? cs(d).filter : null,
        pastBg: cs(pastCell).backgroundColor, todayBg: cs(todayCell).backgroundColor },
      home: [...document.querySelectorAll(".hd-week .hd-is-today .hd-event")].map((p) => p.querySelector(".hd-event-title").textContent + (p.classList.contains("passed") ? `*${getComputedStyle(p).filter === "none" ? "" : "grey"}` : ""))
    };
  });
  const agendaToday = async () => {
    await page.evaluate(() => document.querySelector(".os-view-agenda").click()); await h.sleep(500);
    const r = await page.evaluate(() => [...document.querySelectorAll(".os-ag-today .os-ag-ev")].map((e) => e.querySelector(".os-ag-name").textContent + (e.classList.contains("passed") ? "*" : "")));
    await page.evaluate(() => document.querySelector(".os-view-month").click()); await h.sleep(500);
    return r;
  };
  const choose = async (v) => {
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
    await until(() => page.evaluate(() => !!document.querySelector('[data-seg="pastEvents"]')));
    await page.evaluate((val) => document.querySelector(`[data-seg="pastEvents"] button[data-v="${val}"]`).click(), v);
    await h.sleep(900);
    const on = await page.evaluate(() => document.querySelector('[data-seg="pastEvents"] button.on')?.dataset.v);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close());
    await h.sleep(1200);   // the month view redraws
    return on;
  };

  for (let i = 0; i < 30 && !(await page.evaluate(() => document.querySelectorAll(".hd-week .hd-event").length)); i++) await h.sleep(500);
  let L = await look();
  ok("Home, set to Greyed out in opensky.json: this morning's finished event is grey (and every other finished one)", L.body === "os-past-grey" && L.home.includes("Early swim*grey") && L.home.every((x) => !x.includes("*") || x.endsWith("*grey")), L);
  await h.tap(".os-page-calendar"); await h.sleep(2500);
  L = await look();
  ok("month view, Greyed out: the days already gone are grey, today and later aren't; yesterday's event has no color",
    L.month.pastBg === "rgb(228, 230, 234)" && L.month.todayBg !== L.month.pastBg && /grayscale\(1\)/.test(L.month.yesterday?.filter) && L.month.dentist === "none", L.month);
  await h.shot("past-grey");

  let on = await choose("fade");
  L = await look();
  ok("Settings → Faded (works at once, saved): grey days gone, yesterday's event faded in its own color",
    on === "fade" && L.body === "" && L.month.pastBg !== "rgb(228, 230, 234)" && L.month.yesterday?.passed && L.month.yesterday.filter === "none" && Number(L.month.yesterday.opacity) < 0.8 && !("pastEvents" in (settings().calendar || {})), { on, L, cal: settings().calendar });
  ok("…Home: faded, not grey", L.home.includes("Early swim*"), L.home);
  const agF = await agendaToday();
  ok("…agenda: this morning's event is there, faded", agF.includes("Early swim*"), agF);

  on = await choose("hide");
  L = await look();
  ok("Settings → Hidden: yesterday's event leaves the month view, tomorrow's stays; saved", on === "hide" && L.body === "os-past-hide" && !L.month.yesterday && L.month.dentist === "none" && settings().calendar.pastEvents === "hide", { on, L, cal: settings().calendar });
  ok("…Home: this morning's finished event is gone", !L.home.some((x) => x.startsWith("Early swim")), L.home);
  const agH = await agendaToday();
  ok("…agenda: gone there too", !agH.some((x) => x.startsWith("Early swim")), agH);
  await h.shot("past-hidden");

  on = await choose("grey");
  L = await look();
  ok("Settings → Greyed out: everything back, grey; saved", on === "grey" && L.body === "os-past-grey" && /grayscale\(1\)/.test(L.month.yesterday?.filter) && settings().calendar.pastEvents === "grey", { on, cal: settings().calendar });

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.env = { OPENSKY_LOCAL_CALENDAR: CAL };
module.exports.patchSettings = (s) => { s.calendar = { ...(s.calendar || {}), pastEvents: "grey" }; s.pages = ["home", "calendar", "timer"]; };
