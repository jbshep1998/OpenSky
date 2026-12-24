/* MMM-OpenSky-Home
 * The Home page: the week ahead (left), and two cards on the right, top and bottom (home.cards in opensky.json;
 * Settings → Home cards, live via OPENSKY_HOME_CARDS_SET {cards}). Default: Lists on top, photos below.
 *   lists · photos · chores (today's, tick them off) · forecast (now, the next hours, the coming days) ·
 *   upnext (the next events, a countdown to the first) · meals (the week's meals) · off (the other card takes it all).
 * A card with nothing to show (no lists, no chores today, no forecast yet…) gives its place to the photos; with no photos
 * either, the other card takes the whole side.
 *
 * Calendar card: today + the next 6 days as tiles, plus a "Next Week" tile.
 *   - events: any calendar source that broadcasts CALENDAR_EVENTS (MagicMirror's standard)
 *   - colors: window.OpenSkyEventColors (calendar.colors in opensky.json)
 *   - tap an event → CALENDAR_EVENT_CLICKED, a day → CALENDAR_DAY_CLICKED, "Add Event" → CALENDAR_ADD_EVENT
 *     (the event editor module answers these; "Add Event" only shows when one is installed)
 *   - daily high (and low, with weather.showLow) + icon from the header's shared forecast (OPENSKY_WEATHER)
 *   - curbside pickup icons next to the "N events" counter (pickup in opensky.json, lib/client/pickup.js)
 * Lists card: whatever list providers broadcast as OPENSKY_LISTS { source, lists: [{ id, title, color, items, loaded, error }] }
 *   (an item with done: true is shown checked — e.g. while its Undo is offered).
 *   "Add item" → OPENSKY_LIST_ADD {source, listId}; circle → OPENSKY_LIST_CHECK {source, listId, item, el};
 *   text → OPENSKY_LIST_EDIT {source, listId, item}.
 * Photo card: a folder / USB stick (default) or Immich, via the node helper (/opensky-photo/<id>).
 *   Crossfades every photos.intervalSeconds, tap = next, pauses while another page is shown.
 * Meals (with the Meals page): each day tile shows its dinner (or its first meal) — OPENSKY_MEALS_WANTED {from, days}
 *   → MMM-OpenSky-Meals answers OPENSKY_MEALS {from, meals: {"YYYY-MM-DD": {slot: name}}}, and again on every change.
 * Chores (with the Chores page): today's tile shows what's left per person — OPENSKY_CHORES_WANTED → MMM-OpenSky-Chores
 *   answers OPENSKY_CHORES_TODAY {day, total, left, people: [{name, color, anyone, total, left}]}, and on every change.
 * Photo frame mode: OPENSKY_FRAME_REQUEST (from the sidebar after photos.frameMinutes without a touch) → the same
 *   photos full screen, with the time, date, weather and the next event in a corner; a touch ends it (the touch
 *   does nothing else). Replies OPENSKY_FRAME_STATE {on}. OPENSKY_FRAME_CLOSE ends it (sleep).
 */
Module.register("MMM-OpenSky-Home", {
  defaults: {
    listsPage: null,
    calendarAlertAfter: 2 * 60 * 1000,   // show "<calendar> isn't loading" after this long             // MMM-pages index of the Lists page ("See all"); null = no button
    canAddEvents: false,         // true when an event editor module is installed
    maxEventsPerDay: 4,
    eventColors: null,           // calendar.colors from opensky.json
    photos: { enabled: true, provider: "folder", folder: null, usb: true, url: null, intervalSeconds: 30 },
    pickup: null,                // resolved pickup schedule (see lib/client/pickup.js); null = no icons
    cards: ["lists", "photos"],  // the right side, top and bottom
    choresOn: false, choresPage: null, mealsOn: false, mealsPage: null, calendarPage: null
  },

  getStyles() { return ["modules/opensky-lib/client/list-columns.css", "MMM-OpenSky-Home.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/pickup.js"]; },

  start() {
    this.pools = new Map();      // sender identifier → events
    this.lists = new Map();      // list provider → lists
    this.weekOffset = 0;
    this.mealsByDay = {};
    this.choresToday = null;
    this.forecast = {};          // "YYYY-MM-DD" → { high, low, id, rain }
    this.hourly = [];            // [{ time: "YYYY-MM-DDTHH:MM", temp, id, rain }]
    this.lastDay = new Date().toDateString();
    setInterval(() => {          // midnight: back to this week
      const today = new Date().toDateString();
      if (today !== this.lastDay) { this.lastDay = today; this.weekOffset = 0; this.render(); }
      else if (this.overCount() !== this.drawnOver) this.renderCalendar();   // an event just ended: make room for the next
      else if (this.shownCards().some((c) => c === "upnext" || c === "forecast")) this.renderCards();   // countdowns, the next hours
    }, 60 * 1000);
  },

  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },

  resume() { this.startPhotos(); this.sendNotification("OPENSKY_LISTS_REFRESH"); this.render(); },
  suspend() { clearInterval(this.photoTimer); this.photoTimer = null; },

  notificationReceived(n, payload, sender) {
    // a calendar that keeps failing (wrong link, expired password…) gets a small notice — after 2 minutes, so a
    // Wi-Fi blip at start-up doesn't flash one
    if (n === "OPENSKY_CALENDAR_STATUS" && payload && typeof payload === "object") {
      this.calProblems = this.calProblems || {};
      const now = Date.now();
      for (const [name, st] of Object.entries(payload)) {
        if (st === "ok") delete this.calProblems[name];
        else if (!this.calProblems[name]) this.calProblems[name] = { since: now, message: String(st) };
        else this.calProblems[name].message = String(st);
      }
      this.renderCalAlert();
      clearTimeout(this._alertTimer);
      if (Object.keys(this.calProblems).length) this._alertTimer = setTimeout(() => this.renderCalAlert(), this.config.calendarAlertAfter + 1000);
      return;
    }
    if (n === "OPENSKY_PAST_EVENTS") { this.renderCalendar(); return; }   // Past events setting changed
    // the Holidays calendar's days: shaded tiles (holidayStyle "day") and the pickup days they move
    if (n === "OPENSKY_HOLIDAYS" && payload && payload.days) {
      const key = JSON.stringify(payload);
      if (key !== this._holKey) { this._holKey = key; this.holidays = payload; if (this.root) this.renderCalendar(); }
      return;
    }
    if (n === "OPENSKY_PICKUP_EVENTS" && Array.isArray(payload)) {
      const key = JSON.stringify(payload);
      if (key !== this._pickupKey) { this._pickupKey = key; this.pickupEvents = payload; this.renderCalendar(); }
      return;
    }
    if (n === "CALENDAR_EVENTS" && Array.isArray(payload) && sender) {
      this.pools.set(sender.identifier, payload);
      this.renderCalendar();
    } else if (n === "OPENSKY_WEATHER" && payload) {
      this.forecast = payload.daily || {};
      this.hourly = Array.isArray(payload.hourly) ? payload.hourly : [];
      this.currentWx = payload.current || null;
      this.wxUnits = payload.units;
      this.renderCalendar();
    } else if (n === "OPENSKY_MEALS" && payload && payload.meals) {
      this.mealsByDay = payload.meals;
      this.renderCalendar();
    } else if (n === "OPENSKY_CHORES_TODAY" && payload && Array.isArray(payload.people)) {
      this.choresToday = payload;
      this.renderCalendar();
    } else if (n === "OPENSKY_HOME_CARDS_SET" && payload && Array.isArray(payload.cards)) {
      this.config.cards = payload.cards.slice(0, 2);
      if (this.config.cards.includes("chores")) this.askChores(true);
      this.renderCards();
    } else if (n === "OPENSKY_FRAME_REQUEST") {
      this.openFrame();
    } else if (n === "OPENSKY_FRAME_CLOSE") {
      this.closeFrame();
    } else if (n === "OPENSKY_LISTS" && payload && payload.source) {
      this.lists.set(payload.source, Array.isArray(payload.lists) ? payload.lists : []);
      this.renderLists();
    } else if (n === "DOM_OBJECTS_CREATED") {
      if (window.OpenSkyEventColors) window.OpenSkyEventColors.configure(this.config.eventColors);
      this.render();
      this.startPhotos();
      this.sendNotification("OPENSKY_LISTS_REFRESH");
    } else if (n === "OPENSKY_IDLE_RESET") {
      if (this.weekOffset !== 0) { this.weekOffset = 0; this.renderCalendar(); }
    } else if (n === "PAGE_CHANGED") {
      setTimeout(() => { this.fitTitles(); this.fitCards(); }, 150);   // sizes are only measurable while the page is visible
    }
  },

  // Cut-off event names get a second line, but only while every pill (and "+N more") still fits
  fitTitles() {
    if (!this.root || !window.OpenSkyFit) return;
    this.root.querySelectorAll(".hd-day:not(.hd-nextweek)").forEach((tile) => {
      const pills = [...tile.querySelectorAll(".hd-event")];
      pills.forEach((p) => p.classList.remove("mf-two"));
      if (!pills.length || tile.getBoundingClientRect().height === 0) return;
      const inner = () => tile.getBoundingClientRect().bottom - parseFloat(getComputedStyle(tile).paddingBottom);
      const fits = () => { const last = tile.querySelector(".hd-day-events").lastElementChild; return last.getBoundingClientRect().bottom <= inner() + 0.5; };
      window.OpenSkyFit.grow(pills, ".hd-event-title", fits);
    });
  },

  getDom() {
    const root = document.createElement("div");
    root.className = "hd-root";
    root.innerHTML = `
      <section class="hd-card hd-calendar">
        <header class="hd-card-head">
          <span class="hd-card-label">${this.icon("calendar")} Calendar</span>
          <span class="hd-week-range"></span>
          <button class="hd-cal-alert" hidden></button>
          <span class="hd-nav">
            ${this.config.canAddEvents ? `<button class="hd-nav-btn hd-add">${this.icon("plus")} Add Event</button>` : ""}
            <button class="hd-nav-btn hd-prev" aria-label="Previous week">${this.icon("left")}</button>
            <button class="hd-nav-btn hd-today">Today</button>
            <button class="hd-nav-btn hd-next" aria-label="Next week">${this.icon("right")}</button>
          </span>
        </header>
        <div class="hd-week"></div>
      </section>
      <div class="hd-right">
        <section class="hd-card hd-lists hd-rcard" hidden>
          <header class="hd-card-head">
            <span class="hd-card-label">${this.icon("list")} Lists</span>
            ${Number.isInteger(this.config.listsPage) ? `<button class="hd-see-all">See all ${this.icon("right")}</button>` : ""}
          </header>
          <div class="hd-list-columns"></div>
        </section>
        ${["chores", "forecast", "upnext", "meals"].map((k) => `<section class="hd-card hd-rcard hd-x hd-x-${k}" data-card="${k}" hidden></section>`).join("")}
        ${this.photosOn() ? `<section class="hd-photo hd-rcard" aria-label="Family photos" hidden>
          <div class="hd-photo-empty">${this.icon("image")}<span class="hd-photo-msg">Photos will appear here</span></div>
        </section>` : ""}
      </div>`;
    root.querySelector(".hd-prev").onclick = () => { this.weekOffset--; this.renderCalendar(); };
    root.querySelector(".hd-next").onclick = () => { this.weekOffset++; this.renderCalendar(); };
    root.querySelector(".hd-today").onclick = () => { this.weekOffset = 0; this.renderCalendar(); };
    const add = root.querySelector(".hd-add");
    if (add) add.onclick = () => this.sendNotification("CALENDAR_ADD_EVENT", { date: new Date() });
    const seeAll = root.querySelector(".hd-see-all");
    if (seeAll) seeAll.onclick = () => this.sendNotification("PAGE_CHANGED", this.config.listsPage);
    const photo = root.querySelector(".hd-photo");
    if (photo) photo.onclick = () => { this.nextPhoto(); this.startPhotos(true); };   // tap = next (restarts the interval)
    this.root = root;
    setTimeout(() => this.render(), 0);
    return root;
  },

  render() { this.renderCalendar(); this.renderLists(); },

  /* ======================= the right side: two cards ======================= */
  // which card shows in each slot now: [top, bottom], null = empty (the other one takes the whole side)
  shownCards() {
    const want = (this.config.cards || ["lists", "photos"]).slice(0, 2);
    const has = (k) => {
      if (k === "lists") return this.allLists().length > 0;
      if (k === "photos") return this.photosOn();
      if (k === "chores") return !!(this.config.choresOn && this.choresToday && this.choresToday.total && this.choresToday.day === this.dateKey(new Date()));
      if (k === "forecast") return Object.keys(this.forecast || {}).length > 0;
      if (k === "upnext") return this.upcoming(new Date(), 6).length > 0;
      if (k === "meals") return !!(this.config.mealsOn && Object.values(this.mealsByDay || {}).some((m) => m && Object.values(m).some(Boolean)));
      return false;
    };
    const out = want.map((k) => (k !== "off" && has(k) ? k : null));
    // nothing to show: the photos instead (once)
    out.forEach((k, i) => { if (!k && want[i] !== "off" && has("photos") && !out.includes("photos") && !want.includes("photos")) out[i] = "photos"; });
    if (out[0] && out[0] === out[1]) out[1] = null;
    return out;
  },

  askChores(force) {
    if (!this.config.choresOn) return;
    if (force || this.choresAsked !== this.dateKey(new Date())) { this.choresAsked = this.dateKey(new Date()); this.sendNotification("OPENSKY_CHORES_WANTED"); }
  },

  renderCards() {
    if (!this.root) return;
    const right = this.root.querySelector(".hd-right");
    const [top, bottom] = this.shownCards();
    const el = (k) => (k === "lists" ? right.querySelector(".hd-lists") : k === "photos" ? right.querySelector(".hd-photo") : k ? right.querySelector(`.hd-x-${k}`) : null);
    const a = el(top), b = el(bottom);
    right.querySelectorAll(".hd-rcard").forEach((c) => { c.hidden = c !== a && c !== b; c.classList.remove("hd-slot-top", "hd-slot-bottom", "hd-slot-full"); });
    if (a) { right.appendChild(a); a.classList.add(b ? "hd-slot-top" : "hd-slot-full"); }
    if (b) { right.appendChild(b); b.classList.add(a ? "hd-slot-bottom" : "hd-slot-full"); }
    this.root.classList.toggle("hd-no-lists", top !== "lists" && bottom !== "lists");
    for (const k of [top, bottom]) if (k && this[`card_${k}`]) this[`card_${k}`](el(k));
    this.fitCards();
  },

  // a card's head: its icon and name, and an optional "See all" button to a page
  cardHead(icon, label, page, extra = "") {
    return `<header class="hd-card-head"><span class="hd-card-label">${this.icon(icon)} ${this.esc(label)}</span>${extra}
      ${Number.isInteger(page) ? `<button class="hd-see-all" data-page="${page}">See all ${this.icon("right")}</button>` : ""}</header>`;
  },
  wireSeeAll(card) {
    const b = card.querySelector(".hd-see-all");
    if (b) b.onclick = (e) => { e.stopPropagation(); this.sendNotification("PAGE_CHANGED", Number(b.dataset.page)); };
  },

  // rows that don't fit the card are left out (whole rows, never a cut-off one)
  fitCards() {
    if (!this.root) return;
    this.root.querySelectorAll(".hd-x:not([hidden]) .hd-fit").forEach((box) => {
      const rows = [...box.children];
      rows.forEach((r) => { r.hidden = false; });
      if (!box.clientHeight) return;
      for (let i = rows.length - 1; i > 0 && box.scrollHeight > box.clientHeight + 1; i--) rows[i].hidden = true;
    });
  },

  timeText(d, short) {
    const twelve = !(typeof config !== "undefined" && config.timeFormat === 24);
    const t = d.toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: twelve });
    return short ? t.replace(/:00(?= ?[AP]M)/i, "") : t;
  },

  /* ---- Chores: today's, per person; a tap ticks one off (the Chores page does the rest) ---- */
  card_chores(card) {
    const c = this.choresToday, EC = window.OpenSkyEventColors, icons = window.OpenSkyChoreIcons || {};
    const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
    const people = c.people.filter((p) => p.chores && p.chores.length);
    const status = c.left ? `${c.left} left` : "All done!";
    card.innerHTML = this.cardHead("check", "Chores", this.config.choresPage, `<span class="hd-x-sub${c.left ? "" : " hd-x-good"}">${status}</span>`) +
      `<div class="hd-ch-cols" style="--n:${Math.min(3, Math.max(1, people.length))}"></div>`;
    const cols = card.querySelector(".hd-ch-cols");
    for (const p of people) {
      const col = document.createElement("div");
      col.className = "hd-ch-col";
      const color = !p.anyone && p.color && EC && EC.colorOf(p.color), pair = color ? EC.pair(color) : null;
      col.innerHTML = `<div class="hd-ch-who"><span class="hd-ch-dot"${pair ? ` style="background:${pair[0]}"` : ""}></span><b></b><small>${p.left ? `${p.left} left` : "✓"}</small></div><div class="hd-ch-items"></div>`;
      col.querySelector("b").textContent = p.anyone ? (people.length > 1 || c.people.length > 1 ? "Anyone" : "Chores") : p.name;
      const items = col.querySelector(".hd-ch-items");
      for (const x of p.chores) {
        const r = document.createElement("button");
        r.className = "hd-ch-item" + (x.done ? " done" : "");
        r.dataset.id = x.id;
        r.innerHTML = `<span class="hd-ch-ic">${svg(icons[x.icon] || icons.star || "")}</span><span class="hd-ch-name"></span><span class="hd-ch-check">${svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>')}</span>`;
        r.querySelector(".hd-ch-name").textContent = x.name + (x.done && p.anyone && x.by ? ` · ${x.by}` : "");
        r.setAttribute("aria-pressed", String(!!x.done));
        r.onclick = () => {
          // shown at once, unless the Chores page asks who did it first
          if (x.done || !p.anyone) r.classList.toggle("done");
          this.sendNotification("OPENSKY_CHORE_TICK", { id: x.id });
        };
        items.appendChild(r);
      }
      cols.appendChild(col);
    }
    this.wireSeeAll(card);
  },

  /* ---- Forecast: now, the next hours, the coming days ---- */
  card_forecast(card) {
    const u = this.wxUnits === "metric" ? "km/h" : "mph";
    const cur = this.currentWx, now = new Date();
    const extra = cur && Number.isFinite(Number(cur.temp)) ? `<span class="hd-wx-now">${this.weatherIcon(cur.id)}<b>${Math.round(cur.temp)}°</b>${Number.isFinite(cur.feels) && cur.feels !== cur.temp ? `<small>Feels like ${cur.feels}°</small>` : ""}${Number.isFinite(cur.wind) ? `<small>Wind ${cur.wind} ${u}</small>` : ""}</span>` : "";
    // the next hours: hourly data every 2 hours, 3-hour data as it comes
    const hourKey = `${this.dateKey(now)}T${String(now.getHours()).padStart(2, "0")}:00`;
    const ahead = (this.hourly || []).filter((h) => h.time >= hourKey);
    const step = ahead.length > 1 && (new Date(ahead[1].time) - new Date(ahead[0].time)) <= 3600 * 1000 ? 2 : 1;
    const hours = ahead.filter((h, i) => i % step === 0).slice(0, 7);
    const drop = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>`;
    const rain = (r, min) => (Number.isFinite(r) && r >= min ? `<span class="hd-fc-rain">${drop}${r}%</span>` : "");
    const days = Object.keys(this.forecast).filter((k) => k >= this.dateKey(now)).sort().slice(0, 7);
    const lo = Math.min(...days.map((k) => this.forecast[k].low)), hi = Math.max(...days.map((k) => this.forecast[k].high)), span = Math.max(1, hi - lo);
    card.innerHTML = this.cardHead("sun", "Forecast", null, extra) + `
      ${hours.length ? `<div class="hd-fc-hours">${hours.map((h, i) => { const d = new Date(h.time); return `<div class="hd-fc-hour"><small>${i === 0 && h.time === hourKey ? "Now" : this.timeText(d, true)}</small>${this.weatherIcon(h.id)}<b>${h.temp}°</b>${rain(h.rain, 20)}</div>`; }).join("")}</div>` : ""}
      <div class="hd-fc-days hd-fit">${days.map((k, i) => { const f = this.forecast[k], d = new Date(`${k}T12:00`);
        const name = i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString(this.locale(), { weekday: "long" });
        const L = Number.isFinite(f.low), left = L ? ((f.low - lo) / span) * 100 : 0, right = ((hi - f.high) / span) * 100;
        return `<div class="hd-fc-day${i === 0 ? " today" : ""}"><span class="hd-fc-name">${name}</span>${this.weatherIcon(f.id)}<span class="hd-fc-r">${rain(f.rain, 20)}</span>
          <span class="hd-fc-lo">${L ? `${f.low}°` : ""}</span><span class="hd-fc-bar"><i style="left:${left.toFixed(1)}%;right:${right.toFixed(1)}%"></i></span><span class="hd-fc-hi">${f.high}°</span></div>`; }).join("")}</div>`;
  },

  /* ---- Up next: the next events, a countdown to the first ---- */
  // what's still to come (or going on now), soonest first, within two weeks
  upcoming(now, max) {
    const t = now.getTime(), today = this.dayStart(now).getTime(), until = today + 15 * 864e5;
    const hide = typeof document !== "undefined" && document.body.classList.contains("os-past-hide");
    return this.allEvents().filter((ev) => (ev.allDay ? ev.endDate > t || (ev.endDate === ev.startDate && ev.startDate >= today) : (ev.endDate > t || ev.startDate > t)) && ev.startDate < until && !(hide && this.isOver(ev)))
      .sort((a, b) => a.startDate - b.startDate || (b.allDay - a.allDay)).slice(0, max);
  },

  countdown(ev, now) {
    const today = this.dayStart(now).getTime(), dayOf = this.dayStart(new Date(ev.startDate)).getTime(), days = Math.round((dayOf - today) / 864e5);
    if (ev.allDay) return days <= 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
    const min = Math.round((ev.startDate - now.getTime()) / 60000);
    if (min <= 0) return ev.endDate > now.getTime() ? "Now" : "Starting now";
    if (min < 60) return `In ${min} min`;
    if (min < 6 * 60) { const h = Math.floor(min / 60), m = min % 60; return m ? `In ${h} h ${m} min` : `In ${h} h`; }
    if (days === 0) return `In ${Math.round(min / 60)} h`;
    return days === 1 ? "Tomorrow" : `In ${days} days`;
  },

  card_upnext(card) {
    const now = new Date(), evs = this.upcoming(now, 6);
    const day = (ev) => { const d = new Date(ev.startDate), n = Math.round((this.dayStart(d) - this.dayStart(now)) / 864e5);
      return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : d.toLocaleDateString(this.locale(), { weekday: "long" }); };
    const when = (ev) => (ev.allDay ? "All day" : ev.startDate < now.getTime() ? `Until ${this.timeText(new Date(ev.endDate), true)}` : this.timeText(new Date(ev.startDate), true));
    const first = evs[0];
    card.innerHTML = this.cardHead("clock", "Up next", this.config.calendarPage) + `
      <button class="hd-un-first"><span class="hd-un-bar"></span><span class="hd-un-main"><small></small><b></b><span class="hd-un-where"></span></span><span class="hd-un-count"></span></button>
      <div class="hd-un-list hd-fit"></div>`;
    const f = card.querySelector(".hd-un-first");
    f.querySelector(".hd-un-bar").style.background = window.OpenSkyEventColors ? window.OpenSkyEventColors.bar(first) : "#9ca3af";
    f.querySelector("small").textContent = `${day(first)} · ${when(first)}`;
    f.querySelector("b").textContent = first.title;
    f.querySelector(".hd-un-where").textContent = first.location || "";
    const cd = this.countdown(first, now);
    f.querySelector(".hd-un-count").textContent = cd;
    f.querySelector(".hd-un-count").classList.toggle("now", cd === "Now" || cd === "Starting now");
    f.onclick = () => this.sendNotification("CALENDAR_EVENT_CLICKED", first);
    const list = card.querySelector(".hd-un-list");
    for (const ev of evs.slice(1)) {
      const r = document.createElement("button");
      r.className = "hd-un-row";
      r.innerHTML = `<span class="hd-un-dot"></span><span class="hd-un-name"></span><span class="hd-un-when"></span>`;
      r.querySelector(".hd-un-dot").style.background = window.OpenSkyEventColors ? window.OpenSkyEventColors.bar(ev) : "#9ca3af";
      r.querySelector(".hd-un-name").textContent = ev.title;
      r.querySelector(".hd-un-when").textContent = `${day(ev)} · ${when(ev)}`;
      r.onclick = () => this.sendNotification("CALENDAR_EVENT_CLICKED", ev);
      list.appendChild(r);
    }
    this.wireSeeAll(card);
  },

  /* ---- Meals: the week's meals (the week shown on the left) ---- */
  card_meals(card) {
    const first = this.dayStart(new Date()); first.setDate(first.getDate() + this.weekOffset * 7);
    const todayKey = this.dateKey(new Date()), order = ["breakfast", "lunch", "dinner", "snack"];
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(first); d.setDate(first.getDate() + i);
      const m = this.mealsByDay[this.dateKey(d)] || {};
      const names = order.map((k) => m[k]).filter(Boolean);
      rows.push(`<button class="hd-ml-row${this.dateKey(d) === todayKey ? " today" : ""}${names.length ? "" : " empty"}"><span class="hd-ml-day"><b>${d.toLocaleDateString(this.locale(), { weekday: "short" })}</b><small>${d.getDate()}</small></span><span class="hd-ml-name">${names.length ? this.esc(names.join(" · ")) : "—"}</span></button>`);
    }
    card.innerHTML = this.cardHead("meal", "Meals", this.config.mealsPage) + `<div class="hd-ml-list hd-fit">${rows.join("")}</div>`;
    card.querySelectorAll(".hd-ml-row").forEach((r) => { r.onclick = () => { if (Number.isInteger(this.config.mealsPage)) this.sendNotification("PAGE_CHANGED", this.config.mealsPage); }; });
    this.wireSeeAll(card);
  },

  /* ======================= photos ======================= */
  photosOn() { return !!(this.config.photos && this.config.photos.enabled !== false); },

  startPhotos(restart = false) {
    if (!this.photosOn()) return;
    if (!this.photoInit) {
      this.photoInit = true;
      const p = this.config.photos;
      this.sendSocketNotification("PHOTO_INIT", { provider: p.provider, folder: p.folder, usb: p.usb, url: p.url });
    }
    if (this.photoTimer && !restart) return;
    clearInterval(this.photoTimer);
    if (!restart) this.nextPhoto();
    this.photoTimer = setInterval(() => this.nextPhoto(), Math.max(5, this.config.photos.intervalSeconds || 30) * 1000);
  },

  nextPhoto() {
    if (this.photoPending && Date.now() - this.photoPending < 20000) return;   // one request at a time
    this.photoPending = Date.now();
    this.sendSocketNotification("PHOTO_NEXT");
  },

  socketNotificationReceived(n, p) {
    if (n === "PHOTO") this.showPhoto(p);
    else if (n === "PHOTO_ERROR") {
      this.photoPending = 0;
      const msg = this.root && this.root.querySelector(".hd-photo-msg");
      if (msg && p && p.message) msg.textContent = p.message;   // e.g. "Add photos to ~/Pictures …"
    }
  },

  // Preload, then crossfade. Two portrait photos → side by side, each filling its half. A single photo close to the
  // card's shape fills the card; any other single photo is shown whole on a blurred copy of itself (no cropped heads).
  showPhoto(p) {
    if (p && p.photos && p.photos.length) this.hasPhotos = true;
    const card = this.frame ? this.frame.querySelector(".os-frame-photos") : this.root && this.root.querySelector(".hd-photo");
    const photos = ((p && p.photos) || []).filter((ph) => ph && ph.id).slice(0, 2);
    if (!card || !photos.length) { this.photoPending = 0; return; }
    const url = (ph) => `/opensky-photo/${encodeURIComponent(ph.id)}`;
    const load = (ph) => new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = url(ph); });
    Promise.all(photos.map(load)).then((imgs) => {
      this.photoPending = 0;
      const box = card.getBoundingClientRect();
      const layer = document.createElement("div");
      layer.className = "hd-ph-layer" + (photos.length === 2 ? " pair" : "");
      photos.forEach((ph, k) => {
        const img = imgs[k];
        const cellRatio = photos.length === 2 ? (box.width / 2) / box.height : box.width / box.height;
        const cover = box.height > 0 && Math.abs(img.naturalWidth / img.naturalHeight - cellRatio) < 0.45;
        const cell = document.createElement("div");
        cell.className = "hd-ph-cell" + (cover ? " cover" : "");
        cell.innerHTML = `<div class="hd-ph-blur"></div><img class="hd-ph-img" alt="">`;
        cell.querySelector(".hd-ph-blur").style.backgroundImage = `url("${url(ph)}")`;
        cell.querySelector(".hd-ph-img").src = url(ph);
        const caption = this.photoCaption(ph);
        if (caption) { const c = document.createElement("div"); c.className = "hd-ph-caption"; c.textContent = caption; cell.appendChild(c); }
        layer.appendChild(cell);
      });
      card.appendChild(layer);
      requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add("shown")));
      setTimeout(() => { [...card.querySelectorAll(".hd-ph-layer")].slice(0, -1).forEach((l) => l.remove()); card.querySelector(".hd-photo-empty")?.remove(); }, 1200);
    }).catch(() => { this.photoPending = 0; });
  },

  /* ======================= photo frame mode ======================= */
  openFrame() {
    if (this.frame || !this.photosOn() || !this.hasPhotos) { this.sendNotification("OPENSKY_FRAME_STATE", { on: !!this.frame }); return; }
    const f = document.createElement("div");
    f.className = "os-frame";
    f.setAttribute("role", "button");
    f.setAttribute("aria-label", "Photo frame: touch to go back");
    f.innerHTML = `<div class="hd-photo os-frame-photos"></div>
      <div class="os-frame-info"><div class="os-frame-time"></div><div class="os-frame-date"></div>
        <div class="os-frame-wx"></div><div class="os-frame-next"></div></div>`;
    // the touch that ends it does nothing else: the frame takes it, and goes only after the click has landed on it
    const end = (e) => { e.preventDefault(); e.stopPropagation(); };
    f.addEventListener("pointerdown", end);
    f.addEventListener("click", (e) => { end(e); this.closeFrame(); });
    document.body.appendChild(f);
    this.frame = f;
    requestAnimationFrame(() => f.classList.add("shown"));
    this.frameInfo();
    this.frameClock = setInterval(() => this.frameInfo(), 15000);
    this.photoPending = 0;
    this.nextPhoto();
    this.framePhotos = setInterval(() => this.nextPhoto(), Math.max(5, this.config.photos.intervalSeconds || 30) * 1000);
    this.sendNotification("OPENSKY_FRAME_STATE", { on: true });
  },

  closeFrame() {
    if (!this.frame) return;
    const f = this.frame;
    this.frame = null;
    clearInterval(this.frameClock); clearInterval(this.framePhotos);
    this.photoPending = 0;
    f.classList.remove("shown");
    setTimeout(() => f.remove(), 350);
    this.sendNotification("OPENSKY_FRAME_STATE", { on: false });
  },

  frameInfo() {
    if (!this.frame) return;
    const now = new Date(), q = (s) => this.frame.querySelector(s);
    q(".os-frame-time").textContent = now.toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: !(typeof config !== "undefined" && config.timeFormat === 24) });
    q(".os-frame-date").textContent = now.toLocaleDateString(this.locale(), { weekday: "long", month: "long", day: "numeric" });
    const wx = this.currentWx, day = this.forecast[this.dateKey(now)];
    q(".os-frame-wx").innerHTML = wx && Number.isFinite(Number(wx.temp)) ? `${this.weatherIcon(wx.id)}<span>${Math.round(wx.temp)}°</span>${day ? `<small>${day.high}° / ${day.low}°</small>` : ""}` : "";
    const next = this.nextEvent(now);
    const nx = q(".os-frame-next");
    nx.replaceChildren();
    if (next) {
      const when = document.createElement("small"), what = document.createElement("span");
      when.textContent = next.when; what.textContent = next.title;
      nx.append(when, what);
    }
  },

  // The next thing on the calendar (within a week): an event still to come today, or the next day's first one
  nextEvent(now) {
    const t = now.getTime(), today = new Date(now); today.setHours(0, 0, 0, 0);
    const week = today.getTime() + 8 * 864e5;
    const evs = this.allEvents().filter((ev) => (ev.allDay ? ev.endDate > t && ev.startDate >= today.getTime() : ev.startDate > t) && ev.startDate < week)
      .sort((a, b) => a.startDate - b.startDate || (b.allDay - a.allDay));
    const ev = evs[0];
    if (!ev) return null;
    const d = new Date(ev.startDate), dayDiff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 864e5);
    const dayWord = dayDiff === 0 ? "Today" : dayDiff === 1 ? "Tomorrow" : d.toLocaleDateString(this.locale(), { weekday: "long" });
    const time = ev.allDay ? "" : ` · ${d.toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: !(typeof config !== "undefined" && config.timeFormat === 24) })}`;
    return { title: ev.title, when: `${dayWord}${time}` };
  },

  photoCaption(p) {
    const d = p.date ? new Date(p.date) : null;
    const date = d && !isNaN(d) ? d.toLocaleDateString(this.locale(), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
    return [date, p.place].filter(Boolean).join(" · ");
  },

  /* ======================= calendar ======================= */
  allEvents() {
    const seen = new Set(), out = [];
    for (const list of this.pools.values()) {
      for (const raw of list) {
        const ev = this.normalize(raw);
        const key = `${ev.title}|${ev.startDate}|${ev.calendarName}`;
        if (!seen.has(key)) { seen.add(key); out.push(ev); }
      }
    }
    return out;
  },

  normalize(ev) {
    const clean = (v) => (v && v !== "undefined" && v !== "false" ? String(v) : "");
    const start = Number(ev.startDate), end = Number(ev.endDate);
    return {
      title: String(ev.title || "").trim(), calendarName: ev.calendarName || "",
      startDate: start, endDate: Number.isFinite(end) && end > 0 ? end : start,
      allDay: ev.fullDayEvent === true || ev.fullDayEvent === "true",
      location: clean(ev.location), description: clean(ev.description), color: ev.color || "", colorName: ev.colorName || null
    };
  },

  dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },

  eventsBetween(events, from, to) {
    return events
      .filter((ev) => { const end = ev.endDate > ev.startDate ? ev.endDate : ev.startDate + 1; return ev.startDate < to.getTime() && end > from.getTime(); })
      .sort((a, b) => (b.allDay - a.allDay) || (a.startDate - b.startDate));
  },

  isOver(ev) { return !ev.allDay && ev.endDate < Date.now(); },
  overCount() { return this.allEvents().filter((ev) => this.isOver(ev)).length; },

  // A day with more events than fit: what's still to come goes first, then the latest finished ones if there's room
  // (shown in the day's usual order).
  eventsThatFit(events, max) {
    if (events.length <= max) return events;
    const room = max - 1;                                  // the last line is "+N more"
    const coming = events.filter((ev) => !this.isOver(ev)).slice(0, room);
    const over = events.filter((ev) => this.isOver(ev)), spare = room - coming.length;
    const keep = new Set([...coming, ...(spare > 0 ? over.slice(-spare) : [])]);
    return events.filter((ev) => keep.has(ev));
  },

  renderCalAlert() {
    const el = this.root && this.root.querySelector(".hd-cal-alert");
    if (!el) return;
    const now = Date.now(), bad = Object.entries(this.calProblems || {}).filter(([, p]) => now - p.since >= this.config.calendarAlertAfter);
    el.hidden = !bad.length;
    if (!bad.length) return;
    el.textContent = bad.length === 1 ? `${bad[0][0]} isn't loading` : `${bad.length} calendars aren't loading`;
    el.onclick = () => window.OpenSkyToast(`${bad.map(([n, p]) => `${n}: ${p.message}`).join(" · ")} — fix it in Settings → Set up from your phone → Calendars`, "error");
  },

  renderCalendar() {
    if (!this.root) return;
    const week = this.root.querySelector(".hd-week");
    // Past events "Hidden" (Settings): finished events leave the tiles
    const hide = document.body.classList.contains("os-past-hide");
    const events = this.allEvents().filter((ev) => !(hide && this.isOver(ev)));
    this.drawnOver = this.overCount();
    const first = this.dayStart(new Date());
    first.setDate(first.getDate() + this.weekOffset * 7);
    const todayKey = this.dayStart(new Date()).getTime();
    const last = new Date(first); last.setDate(last.getDate() + 6);
    if (this.config.meals && this.mealsFrom !== this.dateKey(first)) {   // (the Meals page answers, and again on changes)
      this.mealsFrom = this.dateKey(first);
      this.sendNotification("OPENSKY_MEALS_WANTED", { from: this.mealsFrom, days: 7 });
    }
    if (this.config.chores || (this.config.cards || []).includes("chores")) this.askChores();   // (and again each new day)
    if (this.config.mealsOn && !this.config.meals && (this.config.cards || []).includes("meals") && this.mealsFrom !== this.dateKey(first)) {
      this.mealsFrom = this.dateKey(first);
      this.sendNotification("OPENSKY_MEALS_WANTED", { from: this.mealsFrom, days: 7 });
    }
    const fmt = (d, o) => d.toLocaleDateString(this.locale(), o);
    this.root.querySelector(".hd-week-range").textContent =
      `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: first.getMonth() === last.getMonth() ? undefined : "short", day: "numeric" })}`;
    this.root.querySelector(".hd-today").classList.toggle("active", this.weekOffset === 0);
    week.innerHTML = "";
    for (let i = 0; i < 7; i++) {
      const day = new Date(first); day.setDate(first.getDate() + i);
      const next = new Date(day); next.setDate(day.getDate() + 1);
      week.appendChild(this.dayTile(day, this.eventsBetween(events, day, next), day.getTime() === todayKey));
    }
    const nwStart = new Date(first); nwStart.setDate(first.getDate() + 7);
    const nwEnd = new Date(nwStart); nwEnd.setDate(nwStart.getDate() + 7);
    week.appendChild(this.nextWeekTile(nwStart, nwEnd, this.eventsBetween(events, nwStart, nwEnd)));
    this.fitTitles();
    this.renderCards();
  },

  dayTile(day, events, isToday) {
    const tile = document.createElement("div");
    const H = this.holidays, hol = H && H.style === "day" && H.days ? H.days[this.ymd(day)] : null;
    tile.className = "hd-day" + (isToday ? " hd-is-today" : "") + (hol ? " hd-holiday" : "");
    const weather = this.forecast[this.dateKey(day)];
    tile.innerHTML = `
      <div class="hd-day-head">
        <span class="hd-day-name">${day.toLocaleDateString(this.locale(), { weekday: "short" })}</span>
        <span class="hd-day-num">${day.getDate()}</span>
        <span class="hd-day-wx">${weather ? `${this.weatherIcon(weather.id)}<span>${weather.high}°</span>${this.config.weatherLow && Number.isFinite(weather.low) ? `<span class="hd-day-lo">${weather.low}°</span>` : ""}` : ""}</span>
      </div>
      <div class="hd-day-count"><span${hol ? ` class="hd-hol-name"` : ""}>${hol ? this.esc(hol.join(" · ")) : events.length ? `${events.length} event${events.length > 1 ? "s" : ""}` : ""}</span>${this.pickupIcons(day)}${isToday ? this.choresLeft(day) : ""}${this.mealOf(day)}</div>
      <div class="hd-day-events"></div>`;
    const list = tile.querySelector(".hd-day-events");
    const shown = this.eventsThatFit(events, this.config.maxEventsPerDay);
    shown.forEach((ev) => list.appendChild(this.eventPill(ev, day)));
    if (events.length > shown.length) {
      const more = document.createElement("button");
      more.className = "hd-more";
      more.textContent = `+${events.length - shown.length} more`;
      list.appendChild(more);
    }
    tile.onclick = (e) => { if (!e.target.closest(".hd-event")) this.sendNotification("CALENDAR_DAY_CLICKED", { date: day.getTime(), events }); };
    return tile;
  },

  // the day's dinner (or its first meal), small, on the "N events" line
  mealOf(day) {
    const m = this.config.meals && this.mealsByDay[this.dateKey(day)];
    const name = m && (m.dinner || m.lunch || m.breakfast || m.snack);
    if (!name) return "";
    const esc = String(name).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    return `<span class="hd-meal" title="${esc}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/></svg><span>${esc}</span></span>`;
  },

  // today's chores still to do: a small count per person in their color ("✓ 2 · 1"), or a check when all are done
  choresLeft(day) {
    const c = this.config.chores && this.choresToday;
    if (!c || !c.total || c.day !== this.dateKey(day)) return "";
    const esc = (x) => String(x).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
    const tick = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>`;
    if (!c.left) return `<span class="hd-chores hd-chores-done" title="All of today's chores are done">${tick}</span>`;
    const EC = window.OpenSkyEventColors, waiting = c.people.filter((p) => p.left);
    // more than two people with chores left: one total (the tile has room for little more than the dinner)
    if (waiting.length > 2) return `<span class="hd-chores" title="${c.left} chore${c.left > 1 ? "s" : ""} left today">${tick}<span class="hd-chore-n">${c.left}</span></span>`;
    const dots = waiting.map((p) => {
      const col = !p.anyone && p.color && EC && EC.colorOf(p.color);
      const pair = col ? EC.pair(col) : null;
      const who = p.anyone ? "Anyone" : p.name;
      return `<span class="hd-chore-n" title="${esc(who)} · ${p.left}"${pair ? ` style="background:${pair[0]};color:${pair[1]}"` : ""}>${p.left}</span>`;
    }).join("");
    return `<span class="hd-chores" title="${c.left} chore${c.left > 1 ? "s" : ""} left today">${tick}${dots}</span>`;
  },

  eventPill(ev, day) {
    const pill = document.createElement("button");
    pill.className = "hd-event" + (this.isOver(ev) ? " passed" : "");
    if (window.OpenSkyEventColors) pill.setAttribute("style", window.OpenSkyEventColors.vars(ev));
    pill.innerHTML = `<span class="hd-event-title"></span><span class="hd-event-time"></span>`;
    pill.querySelector(".hd-event-title").textContent = ev.title;
    pill.querySelector(".hd-event-time").textContent = this.when(ev, day);
    pill.onclick = () => this.sendNotification("CALENDAR_EVENT_CLICKED", ev);
    return pill;
  },

  when(ev, day) {
    if (ev.allDay) return "All day";
    const start = new Date(ev.startDate), end = new Date(ev.endDate);
    const twelve = !(typeof config !== "undefined" && config.timeFormat === 24);
    const t = (d) => d.toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: twelve }).replace(/:00(?= ?[AP]M)/, "");
    const onDay = (d) => d.toDateString() === day.toDateString();
    if (!onDay(start) && !onDay(end)) return "All day";
    if (!onDay(start)) return `Until ${t(end)}`;
    if (end.getTime() === start.getTime()) return t(start);
    return onDay(end) ? `${t(start)} – ${t(end)}` : `${t(start)} →`;
  },

  nextWeekTile(from, to, events) {
    const tile = document.createElement("div");
    tile.className = "hd-day hd-nextweek";
    const last = new Date(to); last.setDate(last.getDate() - 1);
    const f = (d) => d.toLocaleDateString(this.locale(), { month: "short", day: "numeric" });
    tile.innerHTML = `
      <div class="hd-day-head"><span class="hd-day-name hd-nw-title">Next Week</span></div>
      <div class="hd-day-count">${f(from)} – ${f(last)}${events.length ? ` · ${events.length} event${events.length === 1 ? "" : "s"}` : ""}</div>
      <div class="hd-nw-list"></div>`;
    const list = tile.querySelector(".hd-nw-list");
    events.slice(0, 5).forEach((ev) => {
      const row = document.createElement("div");
      row.className = "hd-nw-row";
      const bar = window.OpenSkyEventColors ? window.OpenSkyEventColors.bar(ev) : "#9ca3af";
      row.innerHTML = `<span class="hd-nw-dot" style="background:${bar}"></span><span class="hd-nw-day"></span><span class="hd-nw-name"></span>`;
      row.querySelector(".hd-nw-day").textContent = new Date(ev.startDate).toLocaleDateString(this.locale(), { weekday: "short" });
      row.querySelector(".hd-nw-name").textContent = ev.title;
      list.appendChild(row);
    });
    if (events.length > 5) {
      const more = document.createElement("div");
      more.className = "hd-nw-more";
      more.textContent = `+${events.length - 5} more`;
      list.appendChild(more);
    }
    tile.onclick = () => { this.weekOffset++; this.renderCalendar(); };
    return tile;
  },

  /* ======================= weather ======================= */
  dateKey(d) { const pad = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; },

  weatherIcon(id) {
    const hd = MM.getModules().withClass("MMM-OpenSky-Header")[0];
    return hd && typeof hd._svgForWeatherId === "function" && id != null ? `<span class="hd-wx-icon">${hd._svgForWeatherId(id)}</span>` : "";
  },

  /* ======================= lists ======================= */
  allLists() { return [...this.lists.entries()].flatMap(([source, lists]) => lists.map((l) => ({ ...l, source }))); },

  renderLists() {
    if (!this.root) return;
    const all = this.allLists();
    const card = this.root.querySelector(".hd-lists");
    this.renderCards();
    const cols = card.querySelector(".hd-list-columns");
    cols.style.setProperty("--list-count", Math.min(3, Math.max(1, all.length)));
    cols.innerHTML = "";
    all.slice(0, 3).forEach((list, idx) => {
      const send = (n, extra) => this.sendNotification(n, { source: list.source, listId: list.id, ...extra });
      cols.appendChild(window.OpenSkyListColumn.render(list, {
        add: () => send("OPENSKY_LIST_ADD"),
        check: (item, el) => send("OPENSKY_LIST_CHECK", { item, el }),
        edit: (item) => send("OPENSKY_LIST_EDIT", { item })
      }, { alt: idx % 2 === 1 }));
    });
  },

  /* ======================= curbside pickup ======================= */

  // "YYYY-MM-DD" → holiday name, for the pickup schedule (cached per holiday list)
  holidayNames() {
    const H = this.holidays;
    if (!H || !H.days) return {};
    if (this._holNamesFor !== H) { this._holNamesFor = H; this._holNames = Object.fromEntries(Object.entries(H.days).map(([k, n]) => [k, n[0]])); }
    return this._holNames;
  },
  esc(x) { return String(x).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]); },
  ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; },
  // Small icons next to the "N events" counter: trash can (+ recycling) on trash day, leaf on yard-waste days.
  // From a pickup calendar (calendar link with "role": "pickup"): what its events on that day say, by keyword
  pickupFromCalendar(day) {
    const c = { trash: false, recycling: false, recyclingKind: null, yard: false, expected: false, moved: null };
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime(), end = start + 86400000;
    for (const ev of this.pickupEvents || []) {
      const t = Number(ev.startDate);
      if (!(t >= start && t < end)) continue;
      const title = String(ev.title || "").toLowerCase();
      const glass = /glass|bottle/.test(title), mixed = /cardboard|paper|\btins?\b|\bcans?\b|plastic|mixed|commingled/.test(title);
      if (/recycl/.test(title) || glass || mixed) { c.recycling = true; if (glass !== mixed) c.recyclingKind = glass ? "glass" : "mixed"; }
      if (/yard|leaf|leaves|garden|green ?waste|compost|organic|brush|christmas tree/.test(title)) c.yard = true;
      if (/trash|garbage|refuse|rubbish|black bin|general waste|landfill|solid waste/.test(title) || (/waste|bin|collection|pickup|pick-up/.test(title) && !c.recycling && !c.yard)) c.trash = true;
    }
    return c;
  },

  pickupIcons(day) {
    const fromCal = this.pickupEvents && this.pickupEvents.length ? this.pickupFromCalendar(day) : null;
    if ((!this.config.pickup || !window.OpenSkyPickup) && !fromCal) return "";
    const sched = this.config.pickup && this.config.pickup.holidays === "calendar" ? { ...this.config.pickup, holidayDays: this.holidayNames() } : this.config.pickup;
    const rules = this.config.pickup && window.OpenSkyPickup ? window.OpenSkyPickup.collectionsOn(day, sched) : {};
    // both can be on: the calendar adds to the trash-day rules
    const c = fromCal ? { trash: !!(rules.trash || fromCal.trash), recycling: !!(rules.recycling || fromCal.recycling), recyclingKind: fromCal.recyclingKind || rules.recyclingKind || null,
      yard: !!(rules.yard || fromCal.yard), expected: !!rules.expected && !fromCal.yard, moved: rules.moved || null } : rules;
    const why = c.moved ? ` (moved a day for ${c.moved})` : "";
    // recycling shares the trash can's icon when it always comes with the trash (weekly, same day, one kind)
    const r = (this.config.pickup && this.config.pickup.recycling) || {};
    const together = !fromCal && c.trash && c.recycling && !c.recyclingKind && (r.every == null || r.every === 1) && (!r.day || r.day === this.config.pickup.trashDay);
    const svg = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    let html = "";
    if (c.trash) html += `<span class="hd-pickup hd-pickup-trash" title="${together ? "Trash & recycling" : "Trash"}${why}">${svg(`<path d="M4 7h16M10 3.5h4M6 7l1 13a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13"/><path d="M10 11v6M14 11v6"/>`)}</span>`;
    if (c.recycling && !together) {
      if (c.recyclingKind === "glass") html += `<span class="hd-pickup hd-pickup-glass" title="Recycling: glass${why}">${svg(`<path d="M10 2.5h4M10.5 2.5v4.2L8.4 9.6A3 3 0 0 0 8 11.1V20a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 16 20v-8.9a3 3 0 0 0-.4-1.5l-2.1-2.9V2.5"/><path d="M8 13.5h8"/>`)}</span>`;
      else if (c.recyclingKind === "mixed") html += `<span class="hd-pickup hd-pickup-box" title="Recycling: cardboard, tins &amp; plastic${why}">${svg(`<path d="M3.5 8 12 4l8.5 4v8.5L12 20.5l-8.5-4z"/><path d="M3.5 8 12 12l8.5-4M12 12v8.5"/><path d="m7.8 6 8.4 4"/>`)}</span>`;
      else html += `<span class="hd-pickup hd-pickup-recycle" title="Recycling${why}">${svg(`<path d="M7 19H4.8a1.8 1.8 0 0 1-1.6-2.7L5.4 12.5"/><path d="M11 19h8.2a1.8 1.8 0 0 0 1.6-2.7l-1.2-2.1"/><path d="M14 16l-3 3 3 3"/><path d="M8.3 7.8 10.5 4a1.8 1.8 0 0 1 3.1 0l1.2 2.1"/><path d="M13.4 6.5l4.2-.9.9 4.2"/><path d="M8.6 12.3 5.4 12.5 4.2 9.3"/>`)}</span>`;
    }
    if (c.yard) html += `<span class="hd-pickup hd-pickup-yard${c.expected ? " hd-pickup-expected" : ""}" title="Yard waste${c.expected ? " (expected — this year's schedule isn't published yet)" : why}">${svg(`<path d="M5 19c0-8 5-14 15-15 0 10-6 15-13 15"/><path d="M5 19c3-4 6-7 10-10"/>`)}</span>`;
    return html ? `<span class="hd-pickups">${html}</span>` : "";
  },

  /* ======================= icons ======================= */
  icon(name) {
    const p = {
      calendar: `<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>`,
      list: `<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/>`,
      image: `<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>`,
      check: `<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12.5 3 3 5-6"/>`,
      sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`,
      clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
      meal: `<path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/>`,
      left: `<path d="M15 5l-7 7 7 7"/>`, right: `<path d="M9 5l7 7-7 7"/>`, plus: `<path d="M12 5v14M5 12h14"/>`
    }[name];
    return `<svg class="hd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  }
});
