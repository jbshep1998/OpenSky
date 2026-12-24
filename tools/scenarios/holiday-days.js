// Public holidays of another country, shown as shaded days (#33): calendar.holidays "NZ" (a fake Nager.Date),
// holidayStyle "day". The holiday's day is tinted with its name on Home, the month view and the agenda — not an
// event; the countdown pill still counts down to it; the trash day on it moves a day later. Then the screen's Settings:
// the country list, "Holidays show as" switched to Events at once (and saved), and the switch that stops holidays
// moving pickups.
const fs = require("fs"), path = require("path"), http = require("http");
const OUT = path.join(__dirname, "..", "out");
const PORT = 8095;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// the holiday: the next weekday after today (Home's week starts today, so it and the day after are on it)
const today = new Date(); today.setHours(0, 0, 0, 0);
const H = new Date(today); do H.setDate(H.getDate() + 1); while (H.getDay() === 0 || H.getDay() === 6);
const K = Math.round((H - today) / 864e5);   // its tile on Home (0 = today)
const DAYNAME = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][H.getDay()];
const NAME = "Test Waitangi Day";
const fake = http.createServer((req, res) => {
  const m = req.url.match(/PublicHolidays\/(\d{4})\/NZ$/);
  res.writeHead(m ? 200 : 404, { "Content-Type": "application/json" });
  res.end(m ? JSON.stringify(Number(m[1]) === H.getFullYear() ? [{ date: ymd(H), localName: NAME, name: NAME, global: true, counties: null }] : []) : "[]");
});
fake.listen(PORT, "127.0.0.1"); fake.unref();
// an event on the holiday (so the agenda has that day)
const CAL = path.join(OUT, "holiday-calendar.test.json");
fs.mkdirSync(OUT, { recursive: true });
const at = (h) => { const d = new Date(H); d.setHours(h, 0, 0, 0); return d.toISOString(); };
fs.writeFileSync(CAL, JSON.stringify({ version: 1, events: [{ uid: "picnic", calendar: "Testers", title: "Beach picnic", start: at(11), end: at(13), allDay: false, description: "", location: "", updated: new Date().toISOString() }] }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const settings = () => JSON.parse(fs.readFileSync(path.join(OUT, "opensky.test.json"), "utf8"));
  const tile = (k) => page.evaluate(([k, name]) => {
    const t = document.querySelectorAll(".hd-week .hd-day")[k];
    if (!t) return null;
    return { shaded: t.classList.contains("hd-holiday"), label: t.querySelector(".hd-hol-name")?.textContent || "", bg: getComputedStyle(t).backgroundColor,
      pill: [...t.querySelectorAll(".hd-event-title")].some((e) => e.textContent === name),
      trash: !!t.querySelector(".hd-pickup-trash"), trashTitle: t.querySelector(".hd-pickup-trash")?.getAttribute("title") || "" };
  }, [k, NAME]);

  ok("Home: the holiday's tile is shaded with its name, not shown as an event", await until(async () => { const t = await tile(K); return t && t.shaded && t.label === NAME && !t.pill; }), await tile(K));
  const t0 = await tile(K), t1 = await tile(K + 1);
  ok(`…the ${DAYNAME} trash moves to the next day (the holiday's own pickup is gone)`, t0 && !t0.trash && t1 && t1.trash && t1.trashTitle.includes(NAME), { holiday: t0, next: t1 });
  const cd = await page.evaluate(() => document.querySelector(".hb-countdown")?.textContent.replace(/\s+/g, " ").trim());
  ok("the countdown pill still counts down to it", (cd || "").includes(NAME), cd);
  await h.shot("holiday-days-home");

  await h.tap(".os-page-calendar"); await h.sleep(2500);
  const cell = () => page.evaluate(([d, name]) => {
    const c = document.querySelector(`.CX3 .cell[data-date="${d}"]`);
    return c ? { shaded: c.classList.contains("os-holiday"), label: c.querySelector(".os-hol-name")?.textContent || "", bg: getComputedStyle(c).backgroundColor,
      event: [...document.querySelectorAll(".CX3 .event")].some((e) => e.textContent.includes(name)) } : null;
  }, [H.getTime(), NAME]);
  const C = await cell();
  ok("month view: the day is tinted with the holiday's name, and there's no holiday event", C && C.shaded && C.label === NAME && !C.event && C.bg !== "rgba(0, 0, 0, 0)", C);
  await h.shot("holiday-days-month");
  await page.evaluate(() => document.querySelector(".os-view-agenda").click()); await h.sleep(800);
  const ag = await page.evaluate((name) => { const g = [...document.querySelectorAll(".os-ag-day")].find((x) => x.querySelector(".os-ag-hol")); return g ? { hol: g.querySelector(".os-ag-hol").textContent, evs: [...g.querySelectorAll(".os-ag-name")].map((e) => e.textContent) } : null; }, NAME);
  ok("agenda: the holiday's name on that day's heading, its event below, no holiday row", ag && ag.hol === NAME && ag.evs.includes("Beach picnic") && !ag.evs.includes(NAME), ag);
  await page.evaluate(() => document.querySelector(".os-view-month").click()); await h.sleep(500);

  // the screen's Settings
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector('[data-seg="holidayStyle"]')));
  const sel = await page.evaluate(() => { const s = document.querySelector('[data-pref="holidays"]'); const o = [...s.options]; return { value: s.value, n: o.length, nz: o.find((x) => x.value === "NZ")?.textContent, first: o[0].textContent, sorted: o.slice(1).every((x, i, a) => !i || a[i - 1].textContent.localeCompare(x.textContent) <= 0) }; });
  ok("Settings: Public holidays lists every country by name (A→Z), New Zealand picked", sel.value === "NZ" && sel.n > 150 && sel.nz === "New Zealand" && sel.first === "Off" && sel.sorted, sel);
  await page.evaluate(() => document.querySelector('[data-seg="holidayStyle"] button[data-v="event"]').click()); await h.sleep(900);
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close()); await h.sleep(1500);
  const C2 = await cell();
  ok("…Holidays show as → Events (at once, saved): the month view shows it as an event, the day isn't tinted", C2 && C2.event && !C2.shaded && !("holidayStyle" in (settings().calendar || {})), { C2, cal: settings().calendar });
  await h.tap(".os-page-home"); await h.sleep(1200);
  const t2 = await tile(K);
  ok("…Home: an event pill, no tint", t2 && t2.pill && !t2.shaded, t2);

  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector('.ost-toggle[data-id="holidayShift"]')));
  const was = await page.evaluate(() => document.querySelector('.ost-toggle[data-id="holidayShift"]').classList.contains("on"));
  await page.evaluate(() => document.querySelector('.ost-toggle[data-id="holidayShift"]').click()); await h.sleep(900);
  const after = await page.evaluate(() => ({ on: document.querySelector('.ost-toggle[data-id="holidayShift"]').classList.contains("on"), restart: !!document.querySelector(".ost-restart") }));
  ok("…'Holidays move pickups a day later': on by default; off → saved (pickup.holidayRule none), restart offered", was && !after.on && after.restart && settings().pickup.holidayRule === "none", { was, after, pickup: settings().pickup });
  await page.evaluate(() => document.querySelector('.ost-toggle[data-id="holidayShift"]').click()); await h.sleep(900);
  ok("…and back on (the setting is removed)", !("holidayRule" in settings().pickup));
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close()); await h.sleep(400);

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.env = { OPENSKY_HOLIDAYS_URL: `http://127.0.0.1:${PORT}/api/v3`, OPENSKY_LOCAL_CALENDAR: CAL };
module.exports.patchSettings = (s) => {
  s.calendar = { ...(s.calendar || {}), holidays: "NZ", holidayStyle: "day" };
  s.pickup = { trashDay: DAYNAME };
  s.header.occasions = []; s.header.birthdaysFromCalendar = false;
  s.pages = ["home", "calendar", "timer"];
};
