/* MMM-OpenSky-Calendar — the Calendar page's own parts, next to the month view (MMM-CalendarExt3, "CX3"):
 * - toolbar on the month title line: [+ Add Event] (only with an event editor)  [‹] [Today] [›]
 * - taps: an event → CALENDAR_EVENT_CLICKED, empty space in a day → CALENDAR_DAY_CLICKED {date, events}
 *   (the event editor shows them)
 * - two-line event names where a day has room (window.OpenSkyFit.cx3All after every redraw)
 * - back to this month on the idle reset (OPENSKY_IDLE_RESET)
 * - Agenda view (#5): a Month | Agenda switch; the agenda lists every event from today on, grouped by day, drawn
 *   a few weeks at a time as you scroll (events from CALENDAR_EVENTS, so it follows the profile filter too)
 * Event colors come from window.OpenSkyEventColors through CX3's eventTransformer (set in config.js).
 */
Module.register("MMM-OpenSky-Calendar", {
  defaults: {
    instanceId: "OPENSKY",
    canAddEvents: false,
    eventColors: null,
    view: "month"          // the view it opens with and returns to after the idle reset: "month" | "agenda"
  },

  getStyles() { return ["MMM-OpenSky-Calendar.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js"]; },

  start() {
    this.offset = 0;   // months from this month
    this.view = this.config.view === "agenda" ? "agenda" : "month";
    this.events = [];
    // One delegated listener survives every CX3 redraw (month change, refresh)
    this.onTap = (e) => {
      if (!e.target.closest || !e.target.closest(".CX3") || e.target.closest(".module.hidden")) return;
      const eventEl = e.target.closest(".event");
      if (eventEl) {
        e.stopPropagation();
        const ev = this.eventFromElement(eventEl);
        if (ev) this.sendNotification("CALENDAR_EVENT_CLICKED", ev);
        return;
      }
      // Empty space in a day: CX3 draws events in a week-wide layer over the cells, so find the cell under the finger
      const cell = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList && el.classList.contains("cell") && el.dataset.date);
      if (!cell) return;
      e.stopPropagation();
      const day = Number(cell.dataset.date);
      this.sendNotification("CALENDAR_DAY_CLICKED", { date: day, events: this.eventsForDay(day) });
    };
    document.addEventListener("click", this.onTap, true);
    // Re-fit event names after every CX3 redraw
    const refit = () => { clearTimeout(this.fitTimer); this.fitTimer = setTimeout(() => window.OpenSkyFit && window.OpenSkyFit.cx3All(), 150); };
    new MutationObserver((muts) => {
      if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches(".CX3, .week, .event") || n.querySelector?.(".week"))))) refit();
    }).observe(document.body, { childList: true, subtree: true });
    this.refit = refit;
  },

  notificationReceived(n, payload) {
    if (n === "DOM_OBJECTS_CREATED") {
      if (window.OpenSkyEventColors) window.OpenSkyEventColors.configure(this.config.eventColors);
      this.setView(this.view);
    } else if (n === "PAGE_CHANGED") {
      if (this.refit) this.refit();   // sizes are only measurable while visible
      if (this.view === "agenda") this.placeAgenda();
    } else if (n === "CALENDAR_EVENTS" && Array.isArray(payload)) {
      this.events = payload;
      if (this.view === "agenda") this.drawAgenda(true);
    } else if (n === "OPENSKY_HOLIDAYS" && payload) {   // holiday days / style changed: the month view's shaded days
      const key = JSON.stringify(payload);
      if (key !== this._holKey) { this._holKey = key; this.sendNotification("CX3_SET_CONFIG", { instanceId: this.config.instanceId }); }
    } else if (n === "OPENSKY_PAST_EVENTS") {   // Past events setting changed: redraw the month (its filter) and agenda
      this.sendNotification("CX3_SET_CONFIG", { instanceId: this.config.instanceId });
      if (this.view === "agenda") this.drawAgenda(true);
    } else if (n === "OPENSKY_IDLE_RESET") {
      if (this.offset !== 0) this.today();
      const home = this.config.view === "agenda" ? "agenda" : "month";
      if (this.view !== home) this.setView(home);
      else if (this.view === "agenda") this.drawAgenda(false);
    }
  },

  getDom() {
    const wrap = document.createElement("div");
    wrap.className = "os-cal-wrap";
    const bar = document.createElement("div");
    bar.className = "os-cal-nav";
    wrap.appendChild(bar);
    const button = (cls, html, onTap, label) => {
      const b = document.createElement("button");
      b.className = `os-nav-btn ${cls}`;
      b.innerHTML = html;
      b.setAttribute("aria-label", label);
      b.onclick = onTap;
      bar.appendChild(b);
    };
    if (this.config.canAddEvents) button("os-nav-add", `${this.svg("M12 5v14M5 12h14")}<span class="os-nav-text">Add Event</span>`, () => this.sendNotification("CALENDAR_ADD_EVENT", { date: new Date() }), "Add event");
    // Month | Agenda
    const seg = document.createElement("div");
    seg.className = "os-view-seg";
    seg.setAttribute("role", "tablist");
    for (const [v, label] of [["month", "Month"], ["agenda", "Agenda"]]) {
      const b = document.createElement("button");
      b.className = `os-view-btn os-view-${v}`;
      b.dataset.view = v;
      b.textContent = label;
      b.setAttribute("role", "tab");
      b.onclick = () => this.setView(v);
      seg.appendChild(b);
    }
    bar.appendChild(seg);
    button("os-nav-prev", this.svg("M15 5l-7 7 7 7"), () => this.move(-1), "Previous month");
    button("os-nav-today", `<span class="os-nav-text">Today</span>`, () => (this.view === "agenda" ? this.agendaTop() : this.today()), "Today");
    button("os-nav-next", this.svg("M9 5l7 7-7 7"), () => this.move(1), "Next month");
    // the agenda: covers the month view while it's chosen
    const ag = document.createElement("div");
    ag.className = "os-agenda";
    ag.hidden = true;
    ag.innerHTML = `<div class="os-ag-title">Agenda</div><div class="os-ag-list" tabindex="-1"></div>`;
    wrap.appendChild(ag);
    this.agendaEl = ag;
    this.barEl = bar;
    this.syncViewButtons();
    return wrap;
  },

  /* ---------------- Agenda ---------------- */
  setView(v) {
    this.view = v === "agenda" ? "agenda" : "month";
    document.body.classList.toggle("os-agenda-on", this.view === "agenda");
    this.syncViewButtons();
    if (!this.agendaEl) return;
    this.agendaEl.hidden = this.view !== "agenda";
    if (this.view === "agenda") { this.placeAgenda(); this.drawAgenda(false); } else if (this.refit) this.refit();
  },

  syncViewButtons() {
    if (!this.barEl) return;
    this.barEl.classList.toggle("os-in-agenda", this.view === "agenda");
    this.barEl.querySelectorAll(".os-view-btn").forEach((b) => { const on = b.dataset.view === this.view; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
  },

  // Over the month view's own box (measured: it fills the page area, whatever the screen size)
  placeAgenda() {
    const cx3 = document.querySelector(".CX3");
    if (!cx3 || !this.agendaEl) return;
    const r = cx3.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    Object.assign(this.agendaEl.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  },

  // back to today (also stops a list still coasting from a fling: overflow off and on again ends the fling)
  agendaTop() {
    const l = this.agendaEl && this.agendaEl.querySelector(".os-ag-list");
    if (!l) return;
    l.style.overflowY = "hidden";
    l.scrollTop = 0;
    setTimeout(() => { l.style.overflowY = ""; l.scrollTop = 0; }, 150);   // long enough for the screen to drop the fling
  },

  dayStart(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); },
  addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); },

  // day (ms of local midnight) → [{ ev, kind }] from today on. An event that spans days shows on each of them
  // (at most 60), with "until …" / "from …" times; all-day first, then by start time.
  agendaDays() {
    const today = this.dayStart(Date.now());
    const byDay = new Map();
    const seen = new Set();
    for (const raw of this.events) {
      const ev = { ...raw, startDate: Number(raw.startDate), endDate: Number(raw.endDate) };
      if (!Number.isFinite(ev.startDate) || !ev.title) continue;
      const allDay = ev.fullDayEvent === true || ev.fullDayEvent === "true";
      const end = Number.isFinite(ev.endDate) && ev.endDate > ev.startDate ? ev.endDate : ev.startDate + (allDay ? 864e5 : 1);
      if (end <= today) continue;
      if (end <= Date.now() && !allDay && document.body.classList.contains("os-past-hide")) continue;   // Past events: Hidden
      const key = `${ev.title}|${ev.startDate}|${ev.calendarName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const first = this.dayStart(ev.startDate), last = this.dayStart(end - 1);
      let d = Math.max(first, today);
      for (let i = 0; d <= last && i < 60; i++, d = this.addDays(d, 1)) {
        const kind = allDay ? "allday" : first === last ? "timed" : d === first ? "from" : d === last ? "until" : "allday";
        if (!byDay.has(d)) byDay.set(d, []);
        byDay.get(d).push({ ev, kind, allDay });
      }
    }
    const order = { allday: 0, from: 1, until: 1, timed: 1 };
    return [...byDay.entries()].sort((a, b) => a[0] - b[0])
      .map(([day, items]) => [day, items.sort((a, b) => (order[a.kind] - order[b.kind]) || (a.kind === "until" ? -1 : 0) || (a.ev.startDate - b.ev.startDate) || a.ev.title.localeCompare(b.ev.title))]);
  },

  dayLabel(day) {
    const loc = (typeof config !== "undefined" && config.locale) || "en-US";
    const today = this.dayStart(Date.now());
    const date = new Date(day).toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" });
    if (day === today) return ["Today", date];
    if (day === this.addDays(today, 1)) return ["Tomorrow", date];
    return [new Date(day).toLocaleDateString(loc, { weekday: "long" }), new Date(day).toLocaleDateString(loc, { month: "long", day: "numeric", year: new Date(day).getFullYear() === new Date().getFullYear() ? undefined : "numeric" })];
  },

  timeText(item) {
    const loc = (typeof config !== "undefined" && config.locale) || "en-US";
    const t = (ms) => new Date(ms).toLocaleTimeString(loc, { hour: "numeric", minute: "2-digit", hour12: !(typeof config !== "undefined" && config.timeFormat === 24) });
    const { ev, kind } = item;
    if (kind === "allday") return ["All day", ""];
    if (kind === "from") return [t(ev.startDate), "onwards"];
    if (kind === "until") return ["Until", t(ev.endDate)];
    return [t(ev.startDate), ev.endDate > ev.startDate ? t(ev.endDate) : ""];
  },

  // keep = keep the scroll position (new events arrived); else back to the top
  drawAgenda(keep) {
    if (!this.agendaEl || this.view !== "agenda") return;
    const list = this.agendaEl.querySelector(".os-ag-list");
    const top = keep ? list.scrollTop : 0;
    const was = keep ? this.agendaShown || 0 : 0;
    this.agendaData = this.agendaDays();
    this.agendaShown = 0;
    list.innerHTML = "";
    if (!this.agendaData.length) {
      list.innerHTML = `<div class="os-ag-empty">Nothing coming up</div>`;
      return;
    }
    this.moreAgenda(Math.max(was, 21));
    list.scrollTop = top;
    if (!this.agendaWatch) {
      this.agendaWatch = true;
      list.addEventListener("scroll", () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 900) this.moreAgenda(21); }, { passive: true });
    }
  },

  // the next n days that have events
  moreAgenda(n) {
    const list = this.agendaEl.querySelector(".os-ag-list");
    const EC = window.OpenSkyEventColors;
    const stop = Math.min(this.agendaData.length, this.agendaShown + n);
    for (let i = this.agendaShown; i < stop; i++) {
      const [day, items] = this.agendaData[i];
      const group = document.createElement("section");
      group.className = "os-ag-day";
      if (day === this.dayStart(Date.now())) group.classList.add("os-ag-today");
      const [big, small] = this.dayLabel(day);
      const head = document.createElement("div");
      head.className = "os-ag-head";
      head.innerHTML = `<span class="os-ag-dow"></span><span class="os-ag-date"></span>`;
      head.firstChild.textContent = big;
      head.lastChild.textContent = small;
      // holidayStyle "day": the holiday's name on the day's heading (instead of an event)
      const H = window.OpenSkyHolidays, dd = new Date(day);
      const hol = H && H.style === "day" && H.days ? H.days[`${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, "0")}-${String(dd.getDate()).padStart(2, "0")}`] : null;
      if (hol) { const t = document.createElement("span"); t.className = "os-ag-hol"; t.textContent = hol.join(" · "); head.appendChild(t); group.classList.add("os-ag-holiday"); }
      group.appendChild(head);
      for (const item of items) {
        const row = document.createElement("button");
        row.className = "os-ag-ev" + (!item.allDay && item.ev.endDate <= Date.now() ? " passed" : "");
        if (EC) row.style.cssText = EC.vars(item.ev);
        const [t1, t2] = this.timeText(item);
        row.innerHTML = `<span class="os-ag-time"><b></b><small></small></span><span class="os-ag-body"><span class="os-ag-name"></span><span class="os-ag-meta"></span></span>`;
        row.querySelector(".os-ag-time b").textContent = t1;
        row.querySelector(".os-ag-time small").textContent = t2;
        row.querySelector(".os-ag-name").textContent = item.ev.title;
        row.querySelector(".os-ag-meta").textContent = [item.ev.location, item.ev.calendarName].filter((x) => x && x !== "undefined").join(" · ");
        row.onclick = () => this.sendNotification("CALENDAR_EVENT_CLICKED", item.ev);
        group.appendChild(row);
      }
      list.appendChild(group);
    }
    this.agendaShown = stop;
  },

  move(dir) {
    this.offset += dir;
    this.sendNotification("CX3_SET_CONFIG", { instanceId: this.config.instanceId, monthIndex: this.offset });
  },

  today() {
    this.offset = 0;
    this.sendNotification("CX3_RESET", { instanceId: this.config.instanceId });
  },

  // CX3 keeps the event on the element's data attributes (dates are epoch milliseconds as strings). Title, place and
  // notes were made safe for HTML by config.js (eventTransformer): turn them back into the real text.
  eventFromElement(el) {
    const d = el.dataset;
    const text = (v) => (typeof v === "string" ? v.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))) : v);
    const start = Number(d.startDate), end = Number(d.endDate);
    if (!d.title || !Number.isFinite(start)) return null;
    return this.normalize({ title: text(d.title), calendarName: d.calendarName, startDate: start, endDate: Number.isFinite(end) ? end : start,
      fullDayEvent: d.fullDayEvent === "true", location: text(d.location), description: text(d.description), color: d.color });
  },

  normalize(ev) {
    const clean = (v) => (v && v !== "undefined" && v !== "false" ? String(v) : "");
    return { title: String(ev.title || "").trim(), calendarName: ev.calendarName || "", startDate: Number(ev.startDate), endDate: Number(ev.endDate),
      allDay: ev.fullDayEvent === true || ev.fullDayEvent === "true", location: clean(ev.location), description: clean(ev.description), color: ev.color || "" };
  },

  // Every event (from CX3's pool, i.e. every calendar) that touches the given day
  eventsForDay(dayStart) {
    const dayEnd = new Date(dayStart); dayEnd.setDate(dayEnd.getDate() + 1);
    const cx3 = MM.getModules().withClass("MMM-CalendarExt3")[0];
    const pool = cx3 && cx3.eventPool ? [...cx3.eventPool.values()].flat() : [];
    const seen = new Set();
    return pool.map((ev) => this.normalize(ev))
      .filter((ev) => { const end = ev.endDate > ev.startDate ? ev.endDate : ev.startDate + 1; return ev.startDate < dayEnd.getTime() && end > dayStart; })
      .filter((ev) => { const k = `${ev.title}|${ev.startDate}|${ev.calendarName}`; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => (b.allDay - a.allDay) || (a.startDate - b.startDate));
  },

  svg(d) {
    return `<svg class="os-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  }
});
