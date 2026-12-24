/* MMM-OpenSky-Calendars — the family's calendar sources (no screen of its own).
 * Fetches each source on the Pi (node helper) and broadcasts all events together as CALENDAR_EVENTS, the standard
 * MagicMirror notification, so the Home page, the month view and the header's birthday countdown all see them.
 * Each event carries calendarName (the source's name) and color (its color: palette or code), like MagicMirror's calendar.
 * Status for a settings page: OPENSKY_CALENDAR_STATUS { name: "ok" | "error message" }.
 */
Module.register("MMM-OpenSky-Calendars", {
  defaults: {
    sources: [],          // [{ name, type: "local" | "link" | "caldav", url (public links only), color, fetchMinutes }]
    days: 400,            // how far ahead (and back) to keep events
    holidayStyle: "event" // "day": the Holidays calendar shades its days (with the name) instead of showing events
  },

  getScripts() { return ["modules/opensky-lib/client/opensky-client.js"]; },

  start() {
    this.events = new Map();   // source name → events
    this.status = {};
    this.filter = [];          // profile names picked in the top bar; empty = everything
    this.holidayStyle = this.config.holidayStyle === "day" ? "day" : "event";
    document.body.classList.toggle("os-holiday-days", this.holidayStyle === "day");
    this.sendSocketNotification("OS_CAL_START", {
      // everything a source type needs (holidays: country/region; google: calendarId) — no colors, no secrets here
      sources: this.config.sources.map((s) => ({ name: s.name, type: s.type || "link", url: s.url || null, fetchMinutes: s.fetchMinutes,
        country: s.country, region: s.region, calendarId: s.calendarId })),
      days: this.config.days
    });
  },

  socketNotificationReceived(n, p) {
    if (n === "OS_CAL_EVENTS") {
      this.events.set(p.name, Array.isArray(p.events) ? p.events : []);
      this.status[p.name] = "ok";
      this.broadcast();
    } else if (n === "OS_CAL_ERROR") {
      this.status[p.name] = p.message;
      Log.warn(`${this.name}: ${p.name}: ${p.message}`);
      this.sendNotification("OPENSKY_CALENDAR_STATUS", { ...this.status });
    }
  },

  broadcast() {
    let list = [];
    const pickup = [];
    const holidays = {};   // "YYYY-MM-DD" → [names] from the Holidays calendar
    for (const src of this.config.sources) {
      const evs = this.events.get(src.name) || [];
      if (src.name === "Holidays") {
        for (const ev of evs) {
          const allDay = ev.fullDayEvent === true || ev.fullDayEvent === "true";
          if (!allDay || !ev.title) continue;
          const s0 = new Date(Number(ev.startDate)), e0 = Number(ev.endDate) > Number(ev.startDate) ? Number(ev.endDate) : Number(ev.startDate) + 864e5;
          for (let d = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate()), i = 0; d.getTime() < e0 && i < 14; d.setDate(d.getDate() + 1), i++) {
            const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            const name = String(ev.title).trim();
            if (!(holidays[k] = holidays[k] || []).includes(name)) holidays[k].push(name);
          }
        }
        if (this.holidayStyle === "day") continue;   // shaded days instead of events
      }
      // a trash/recycling calendar isn't shown as events: the Home page turns it into pickup icons
      if (src.role === "pickup") { evs.forEach((ev) => pickup.push({ title: ev.title, startDate: ev.startDate, fullDayEvent: ev.fullDayEvent })); continue; }
      const EC = window.OpenSkyEventColors, own = EC ? EC.colorOf(src.color) : null;   // a palette name or a color code
      const color = own ? EC.pair(own)[1] : "";
      // symbol: [] — MagicMirror's calendar always sets it and CalendarExt3 requires it (calls symbol.join)
      for (const ev of evs) list.push({ ...ev, calendarName: src.name, color, colorName: src.color || null, symbol: [] });
    }
    // the holiday days first (the month view reads window.OpenSkyHolidays when CALENDAR_EVENTS redraws it)
    window.OpenSkyHolidays = { style: this.holidayStyle, days: holidays };
    this.sendNotification("OPENSKY_HOLIDAYS", window.OpenSkyHolidays);
    const out = this.applyFilter(list);
    out.sort((a, b) => Number(a.startDate) - Number(b.startDate));
    this.sendNotification("CALENDAR_EVENTS", out);
    if (this.config.sources.some((src) => src.role === "pickup")) this.sendNotification("OPENSKY_PICKUP_EVENTS", pickup);
    this.sendNotification("OPENSKY_CALENDAR_STATUS", { ...this.status });
  },

  /* Profile filter (the circles in the top bar): keep an event when its calendar is linked to the picked profile.
   * Holidays always stay; a calendar linked to nobody shows only when nobody is picked. */
  applyFilter(list) {
    if (!this.filter.length) return list;
    const src = new Map(this.config.sources.map((s) => [s.name, s]));
    return list.filter((ev) => {
      const s = src.get(ev.calendarName) || {};
      return s.type === "holidays" || ev.calendarName === "Holidays" || (s.profiles || []).some((p) => this.filter.includes(p));
    });
  },

  notificationReceived(n, p) {
    // Settings → Holidays show as (works at once)
    if (n === "OPENSKY_HOLIDAY_STYLE_SET") {
      this.holidayStyle = p && p.style === "day" ? "day" : "event";
      document.body.classList.toggle("os-holiday-days", this.holidayStyle === "day");
      this.broadcast();
      return;
    }
    if (n === "OPENSKY_PROFILE_FILTER") { this.filter = Array.isArray(p && p.selected) ? p.selected : []; if (this.events.size) this.broadcast(); return; }
    // a page that asks again (e.g. after a reload) gets the current list
    if (n === "OPENSKY_CALENDAR_REFRESH" && this.events.size) this.broadcast();
    // after an edit: fetch that source again now (instead of at its next interval)
    if (n === "OPENSKY_CALENDAR_REFETCH") this.sendSocketNotification("OS_CAL_REFETCH", p || {});
  }
});
