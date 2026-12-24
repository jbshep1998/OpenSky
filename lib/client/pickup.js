/* OpenSky curbside pickup schedule (trash, recycling, yard waste) — works in the browser (window.OpenSkyPickup)
 * and in Node (require) for tests.
 *
 * A schedule (built by config.js from opensky.json "pickup" + an optional city preset in lib/pickup-presets/):
 * {
 *   trashDay: 1,                          // 1 = Monday … 5 = Friday (null / missing = no trash pickup)
 *   recycling: { every: 1 }               // weekly with trash; or { every: 2, firstDate: "2026-01-05" } = every other week;
 *                                         // every: 0 = none; day: 1…5 = its own day (default: trash day);
 *                                         // alternate: true = glass one week, cardboard/tins/plastic the next
 *                                         //   (firstDate = a glass week; with every: 2, a recycling week)
 *   holidayRule: "shift-after",           // a weekday holiday pushes that day's and later routes one day later
 *                                         // ("none" = holidays change nothing)
 *   holidays: ["newyear", …],             // which holidays count (ids below); default = all US federal ones;
 *                                         // "calendar" = the days on the Holidays calendar (another country, or a
 *                                         // holiday calendar link): holidayDays { "2027-02-08": "Waitangi Day", … }
 *   yardWaste: {                          // optional
 *     when: "day-after-trash",            // or "same-day"
 *     weekly: [{ from, to, expected? }],  // date ranges with collection every week
 *     weeks: ["2026-10-05", …]            // or individual weeks (the MONDAY of each week)
 *   }
 *   — or the simple form the settings pages write:
 *   yardWaste: { day: 2 | "same" | "after",   // a weekday, or the trash day / the day after it
 *                every: 1 | 2, firstDate,     // every other week counts from firstDate's week
 *                months: [4, 11] }            // from April to November (may wrap: [11, 2])
 * }
 * collectionsOn(date, schedule) → { trash, recycling, recyclingKind: "glass" | "mixed" | null, yard, expected,
 *                                    moved: "Holiday name" | null }
 */
(function (root) {
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const mk = (y, m, d) => new Date(y, m - 1, d);
  const nthWeekday = (y, m, wd, n) => { const d = mk(y, m, 1); d.setDate(1 + ((wd - d.getDay() + 7) % 7) + (n - 1) * 7); return d; };
  const lastWeekday = (y, m, wd) => { const d = mk(y, m + 1, 0); d.setDate(d.getDate() - ((d.getDay() - wd + 7) % 7)); return d; };
  // Weekend holidays are observed on the Friday before (Saturday) or the Monday after (Sunday)
  const observed = (d) => { const o = new Date(d); if (o.getDay() === 6) o.setDate(o.getDate() - 1); else if (o.getDay() === 0) o.setDate(o.getDate() + 1); return o; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = (d) => { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };

  // Known holidays (id → name, date for a year). Massachusetts' Patriots' Day included for MA presets.
  const HOLIDAYS = {
    newyear: ["New Year's Day", (y) => observed(mk(y, 1, 1))],
    mlk: ["Martin Luther King Jr. Day", (y) => nthWeekday(y, 1, 1, 3)],
    presidents: ["Presidents' Day", (y) => nthWeekday(y, 2, 1, 3)],
    patriots: ["Patriots' Day", (y) => nthWeekday(y, 4, 1, 3)],
    memorial: ["Memorial Day", (y) => lastWeekday(y, 5, 1)],
    juneteenth: ["Juneteenth", (y) => observed(mk(y, 6, 19))],
    independence: ["Independence Day", (y) => observed(mk(y, 7, 4))],
    labor: ["Labor Day", (y) => nthWeekday(y, 9, 1, 1)],
    columbus: ["Columbus Day", (y) => nthWeekday(y, 10, 1, 2)],
    veterans: ["Veterans Day", (y) => observed(mk(y, 11, 11))],
    thanksgiving: ["Thanksgiving", (y) => nthWeekday(y, 11, 4, 4)],
    christmas: ["Christmas Day", (y) => observed(mk(y, 12, 25))]
  };
  const US_FEDERAL = ["newyear", "mlk", "presidents", "memorial", "juneteenth", "independence", "labor", "columbus", "veterans", "thanksgiving", "christmas"];

  const cache = new Map();
  function holidayOn(d, ids, days) {
    if (ids === "calendar") return (days && days[ymd(d)]) || null;
    if (!Array.isArray(ids)) return null;
    const key = ids.join(",");
    if (!cache.has(key)) cache.set(key, {});
    const byYear = cache.get(key), want = ymd(d);
    for (const y of [d.getFullYear() - 1, d.getFullYear(), d.getFullYear() + 1]) {
      byYear[y] = byYear[y] || ids.filter((id) => HOLIDAYS[id]).map((id) => [HOLIDAYS[id][0], ymd(HOLIDAYS[id][1](y))]);
      const hit = byYear[y].find(([, k]) => k === want);
      if (hit) return hit[0];
    }
    return null;
  }

  const wd15 = (n) => (Number(n) >= 1 && Number(n) <= 5 ? Number(n) : null);
  const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
  function normalize(s) {
    const trashDay = wd15(s.trashDay);
    const r = s.recycling || {};
    const every = r.every === 0 ? 0 : r.every === 2 && okDate(r.firstDate) ? 2 : 1;
    const alternate = !!r.alternate && okDate(r.firstDate);
    const y = s.yardWaste;
    let yardWaste = null;
    if (y && (y.day != null)) {   // the simple form (settings pages)
      const m = Array.isArray(y.months) && y.months.length === 2 ? y.months.map(Number) : [1, 12];
      yardWaste = { simple: true, day: y.day === "same" || y.day === "after" ? y.day : wd15(y.day), every: y.every === 2 && okDate(y.firstDate) ? 2 : 1, firstDate: y.firstDate,
        months: m.every((x) => x >= 1 && x <= 12) ? m : [1, 12] };
    } else if (y) yardWaste = { when: y.when === "same-day" ? "same-day" : "day-after-trash", weekly: y.weekly || [], weeks: y.weeks || [] };
    return {
      trashDay,
      recycling: { every, day: wd15(r.day) || trashDay, firstDate: r.firstDate, alternate },
      holidayRule: s.holidayRule === "none" ? "none" : "shift-after",
      holidays: Array.isArray(s.holidays) || s.holidays === "calendar" ? s.holidays : US_FEDERAL,
      holidayDays: s.holidayDays || null,
      yardWaste
    };
  }
  // weeks from firstDate's week to this one (negative before it)
  const weeksSince = (wk, firstDate) => Math.round((wk - monday(new Date(firstDate + "T12:00"))) / (7 * 86400000));
  const even = (n) => ((n % 2) + 2) % 2 === 0;

  // Weekday Mon=1..Sat=6 for a route day in a week: a holiday on/before it (Mon–Fri) pushes it one day later
  function shifted(weekMon, day, s) {
    if (s.holidayRule === "none") return day;
    for (let i = 1; i <= 5 && i <= day; i++) if (holidayOn(addDays(weekMon, i - 1), s.holidays, s.holidayDays)) return day + 1;
    return day;
  }
  function holidayInWeek(wk, s) { for (let i = 0; i < 5; i++) { const h = holidayOn(addDays(wk, i), s.holidays, s.holidayDays); if (h) return h; } return null; }

  function yardWeek(weekMon, s, day) {
    const yw = s.yardWaste, k = ymd(weekMon);
    if (!yw) return { on: false };
    if (yw.simple) {
      const [from, to] = yw.months, m = day.getMonth() + 1;
      const inSeason = from <= to ? m >= from && m <= to : m >= from || m <= to;
      return { on: inSeason && (yw.every === 1 || even(weeksSince(weekMon, yw.firstDate))) };
    }
    if (yw.weeks.includes(k)) return { on: true };
    for (const r of yw.weekly) if (k >= ymd(monday(new Date(r.from + "T12:00"))) && k <= r.to) return { on: true, expected: !!r.expected };
    return { on: false };
  }
  // the yard-waste weekday before holidays (null = none)
  function yardBase(s) {
    const yw = s.yardWaste, t = s.trashDay;
    const after = (d) => (d ? (d <= 4 ? d + 1 : 1) : null);   // the Friday route's goes to Monday
    if (yw.simple) return yw.day === "same" ? t : yw.day === "after" ? after(t) : yw.day;
    return yw.when === "same-day" ? t : after(t);
  }

  function collectionsOn(date, schedule) {
    const s = normalize(schedule || {});
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const out = { trash: false, recycling: false, recyclingKind: null, yard: false, expected: false, moved: null };
    const wk = monday(day), wd = (day.getDay() + 6) % 7 + 1;   // Mon=1 … Sun=7
    const moved = (d, base) => { if (d !== base && !out.moved) out.moved = holidayInWeek(wk, s); };
    if (s.trashDay) {
      const t = shifted(wk, s.trashDay, s);
      if (wd === t) { out.trash = true; moved(t, s.trashDay); }
    }
    const r = s.recycling;
    if (r.every && r.day) {
      const rd = shifted(wk, r.day, s);
      if (wd === rd) {
        if (r.every === 1 || even(weeksSince(wk, r.firstDate))) {
          out.recycling = true; moved(rd, r.day);
          // glass / cardboard take turns: on the recycling weeks, counted from firstDate (a glass week)
          if (r.alternate) out.recyclingKind = even(weeksSince(wk, r.firstDate) / r.every) ? "glass" : "mixed";
        }
      }
    }
    // Yard waste: the trash day, the day after it, or its own day
    if (s.yardWaste) {
      const yw = yardWeek(wk, s, day), base = yardBase(s);
      if (yw.on && base) {
        const yd = shifted(wk, base, s);
        if (wd === yd) { out.yard = true; out.expected = !!yw.expected; moved(yd, base); }
      }
    }
    return out;
  }

  const api = { collectionsOn, holidayOn: (d, ids = US_FEDERAL) => holidayOn(d, ids), HOLIDAYS, US_FEDERAL };
  // MagicMirror's window has Node integration (so `module` exists there too): always attach to window
  if (typeof window !== "undefined") window.OpenSkyPickup = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
