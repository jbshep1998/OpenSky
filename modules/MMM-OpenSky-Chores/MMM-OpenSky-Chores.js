/* MMM-OpenSky-Chores — the Chores page: a column per person with today's chores to tick off, a star per chore, the
 * week's stars and an optional reward ("20 stars = Movie night"). Chores are kept on the Pi (lib/chores.js) and can be
 * added and changed here (Edit) or on the phone setup page.
 * - tap a chore: done (tap again: not done). A chore for anyone asks who did it (they get the stars).
 * - ‹ Today ›: other days (a week back or ahead), e.g. to tick off yesterday's.
 * - Edit: a pencil on each chore, "+ Add a chore", and a tap on a person's name sets their reward.
 * - the auto-return goes back to today and leaves Edit.
 * Also tells Home what's left today: Home sends OPENSKY_CHORES_WANTED → OPENSKY_CHORES_TODAY {day, total, left, people},
 * and again on every change. Home's Chores card ticks one off with OPENSKY_CHORE_TICK {id} (today's; a chore for anyone
 * asks who did it, the same as here).
 */
Module.register("MMM-OpenSky-Chores", {
  defaults: {
    people: [],          // [{ name, color, photo }] (profiles in opensky.json)
    firstDayOfWeek: 0
  },

  getStyles() { return ["MMM-OpenSky-Chores.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/chore-icons.js"]; },

  // the pictures (lib/client/chore-icons.js): looked up when used — a getter here would be read once, at register time
  icons() { return window.OpenSkyChoreIcons || {}; },
  TIMES: { morning: "Morning", afternoon: "Afternoon", evening: "Evening", "": "Any time" },

  start() {
    this.offset = 0;           // days from today
    this.editing = false;
    this.board = null;
    this.popup = null;
    this.sendSocketNotification("OS_CH_INIT", { people: this.config.people, firstDay: this.config.firstDayOfWeek });
    this.ask();
    // a new day: show it (when the page was left on "today")
    this.today = this.ymd(new Date());
    setInterval(() => { const t = this.ymd(new Date()); if (t !== this.today) { this.today = t; this.ask(); } }, 60 * 1000);
  },

  /* ---------------- helpers ---------------- */
  ymd(d) { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },
  dayDate() { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + this.offset); return d; },
  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },
  svg(paths, cls = "") { return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`; },
  icon(name) { return this.svg(this.icons()[name] || this.icons().star); },
  esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); },
  person(name) { return this.config.people.find((p) => p.name === name) || null; },
  colorOf(name) {
    const p = this.person(name), EC = window.OpenSkyEventColors;
    const c = p && EC ? EC.colorOf(p.color) : null;
    return c ? EC.pair(c) : ["#f3f4f6", "#6b7280"];
  },
  ask() { this.sendSocketNotification("OS_CH_BOARD", { day: this.ymd(this.dayDate()) }); },

  /* ---------------- notifications ---------------- */
  notificationReceived(n, p) {
    if (n === "OPENSKY_IDLE_RESET") {
      this.closePopup();
      if (this.offset !== 0 || this.editing) { this.offset = 0; this.editing = false; this.ask(); this.render(); }
    } else if (n === "PAGE_CHANGED") {
      this.closePopup();
    } else if (n === "OPENSKY_CHORES_WANTED") {
      if (this.todayLeft) this.sendNotification("OPENSKY_CHORES_TODAY", this.todayLeft);
      this.sendSocketNotification("OS_CH_TODAY");
    } else if (n === "OPENSKY_CHORE_TICK" && p && p.id) {
      // from Home's Chores card: today's chore, ticked (or un-ticked) the same way as on this page
      const T = this.todayLeft;
      const col = T && T.people.find((c) => c.chores && c.chores.some((x) => x.id === p.id));
      const x = col && col.chores.find((y) => y.id === p.id);
      if (!x) return;
      if (!x.done && col.anyone && this.config.people.length) { this.whoDidIt(x, T.day); return; }
      this.sendSocketNotification("OS_CH_TOGGLE", { day: T.day, id: x.id, by: "" });
    }
  },

  socketNotificationReceived(n, p) {
    if (n === "OS_CH_TODAY") {
      const key = JSON.stringify(p);
      if (key !== this._todayKey) { this._todayKey = key; this.todayLeft = p; this.sendNotification("OPENSKY_CHORES_TODAY", p); }
    } else if (n === "OS_CH_STATE") {
      if (p.day !== this.ymd(this.dayDate())) return;   // an answer for a day no longer shown
      const before = this.board;
      this.board = p;
      this.render();
      this.celebrate(before, p);
    } else if (n === "OS_CH_ERROR") {
      window.OpenSkyToast(p.message, "error");
      this.popupBusy(false, p.message);
    } else if (n === "OS_CH_SAVED") {
      this.closePopup(true);
    } else if (n === "OS_CH_LIST" && this.onList) {
      this.onList(p);
    }
  },

  /* ---------------- drawing ---------------- */
  getDom() {
    if (!this.root) {
      this.root = document.createElement("div");
      this.root.className = "ch-root";
      this.root.innerHTML = `
        <header class="ch-head">
          <span class="ch-title">${this.svg('<path d="M9 5h11M9 12h11M9 19h11"/><path d="m3.5 5 1.2 1.2L7 4M3.5 12l1.2 1.2L7 11"/><circle cx="5" cy="19" r="1.4"/>')}Chores</span>
          <span class="ch-date"></span>
          <span class="ch-spacer"></span>
          <button class="ch-btn ch-add" hidden>${this.svg('<path d="M12 5v14M5 12h14"/>')}<span>Add a chore</span></button>
          <button class="ch-btn ch-edit"></button>
          <span class="ch-nav">
            <button class="ch-btn ch-prev" aria-label="Day before">${this.svg('<path d="M15 5l-7 7 7 7"/>')}</button>
            <button class="ch-btn ch-today">Today</button>
            <button class="ch-btn ch-next" aria-label="Day after">${this.svg('<path d="M9 5l7 7-7 7"/>')}</button>
          </span>
        </header>
        <div class="ch-cols"></div>
        <div class="ch-none" hidden></div>`;
      const q = (s) => this.root.querySelector(s);
      q(".ch-prev").onclick = () => this.move(-1);
      q(".ch-next").onclick = () => this.move(1);
      q(".ch-today").onclick = () => { this.offset = 0; this.ask(); this.render(); };
      q(".ch-edit").onclick = () => { this.editing = !this.editing; this.render(); };
      q(".ch-add").onclick = () => this.editChore(null);
    }
    this.render();
    return this.root;
  },

  move(d) {
    this.offset = Math.max(-7, Math.min(7, this.offset + d));
    this.ask();
    this.render();
  },

  render() {
    if (!this.root) return;
    const q = (s) => this.root.querySelector(s);
    const day = this.dayDate();
    q(".ch-date").textContent = this.offset === 0 ? `Today · ${day.toLocaleDateString(this.locale(), { weekday: "long", month: "long", day: "numeric" })}`
      : day.toLocaleDateString(this.locale(), { weekday: "long", month: "long", day: "numeric" });
    q(".ch-date").classList.toggle("ch-other-day", this.offset !== 0);
    q(".ch-prev").disabled = this.offset <= -7;
    q(".ch-next").disabled = this.offset >= 7;
    q(".ch-edit").textContent = this.editing ? "Done" : "Edit";
    q(".ch-edit").classList.toggle("on", this.editing);
    q(".ch-add").hidden = !this.editing;
    const cols = q(".ch-cols"), none = q(".ch-none");
    const b = this.board;
    if (!b || b.day !== this.ymd(day)) return;   // (the right day is on its way)
    const scroll = new Map([...cols.querySelectorAll(".ch-col")].map((c) => [c.dataset.who, c.querySelector(".ch-items").scrollTop]));
    cols.innerHTML = "";
    if (!b.total) {
      none.hidden = false;
      none.innerHTML = `<b>No chores yet.</b><span>Tap <b>Edit</b>, then <b>Add a chore</b> — or add them on your phone (Settings → Set up from your phone).</span>`;
      if (this.editing) none.querySelector("span").textContent = "Tap “Add a chore” above.";
    } else none.hidden = true;
    cols.style.setProperty("--ch-cols", Math.min(4, Math.max(1, b.columns.length)));
    for (const c of b.columns) cols.appendChild(this.column(c));
    cols.querySelectorAll(".ch-col").forEach((c) => { if (scroll.has(c.dataset.who)) c.querySelector(".ch-items").scrollTop = scroll.get(c.dataset.who); });
  },

  column(c) {
    const col = document.createElement("section");
    col.className = "ch-col" + (c.anyone ? " ch-anyone" : "");
    col.dataset.who = c.name;
    const [tint, solid] = c.anyone ? ["#f3f4f6", "#6b7280"] : this.colorOf(c.name);
    col.style.setProperty("--ch-c", solid);
    col.style.setProperty("--ch-tint", c.anyone ? "#f6f7f9" : `color-mix(in srgb, ${solid} 9%, white)`);
    col.style.setProperty("--ch-pale", tint);
    const left = c.chores.filter((x) => !x.done).length;
    const head = document.createElement("button");
    head.className = "ch-col-head";
    head.disabled = !this.editing || c.anyone;
    const avatar = c.anyone ? `<span class="ch-avatar ch-avatar-any">${this.svg('<circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.6"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M14.5 14.6c.8-.4 1.6-.6 2.5-.6 2.5 0 4.5 2 4.5 4.5"/>')}</span>`
      : c.photo ? `<span class="ch-avatar ch-avatar-photo" style="background-image:url('${this.esc(c.photo)}')"></span>`
        : `<span class="ch-avatar">${this.esc(Array.from(c.name)[0] || "?").toUpperCase()}</span>`;
    const tr = (x) => (window.OpenSkyI18n ? window.OpenSkyI18n.t(x) : x);   // (the column title is skipped by the translator: it's a name)
    const title = c.anyone ? tr(this.config.people.length ? "Anyone" : "Chores") : c.name;
    const goal = c.reward && c.reward.goal;
    const pct = goal ? Math.min(100, Math.round((c.stars / goal) * 100)) : 0;
    head.innerHTML = `${avatar}<span class="ch-who"><b></b><small></small></span>
      <span class="ch-stars" title="Stars this week">${this.svg(this.icons().star, "ch-star-ic")}<b>${c.stars}</b>${goal ? `<small>/ ${goal}</small>` : ""}</span>
      ${goal ? `<span class="ch-goal"><span class="ch-bar"><i style="width:${pct}%"></i></span><span class="ch-reward${c.stars >= goal ? " won" : ""}"></span></span>` : ""}
      ${this.editing && !c.anyone ? `<span class="ch-reward-edit">${goal ? "Change reward" : "Set a reward"}</span>` : ""}`;
    head.querySelector(".ch-who b").textContent = title;
    head.querySelector(".ch-who small").textContent = c.chores.length ? (left ? `${left} to do` : "All done!") : "Nothing today";
    const rw = head.querySelector(".ch-reward");
    if (rw) rw.textContent = c.stars >= goal ? `Earned: ${c.reward.text || "a reward"}!` : `${goal - c.stars} more for ${c.reward.text || "a reward"}`;
    if (!head.disabled) head.onclick = () => this.editReward(c);
    col.appendChild(head);

    const items = document.createElement("div");
    items.className = "ch-items";
    let lastTime = null;
    const times = new Set(c.chores.map((x) => x.time));
    for (const x of c.chores) {
      if (times.size > 1 && x.time !== lastTime) {
        const h = document.createElement("div");
        h.className = "ch-time";
        h.textContent = this.TIMES[x.time] || this.TIMES[""];
        items.appendChild(h);
        lastTime = x.time;
      }
      items.appendChild(this.row(x, c));
    }
    if (!c.chores.length) {
      const e = document.createElement("div");
      e.className = "ch-empty";
      e.textContent = "Nothing today";
      items.appendChild(e);
    }
    col.appendChild(items);
    return col;
  },

  row(x, c) {
    const r = document.createElement("button");
    r.className = "ch-item" + (x.done ? " done" : "");
    r.dataset.id = x.id;
    r.innerHTML = `<span class="ch-ic">${this.icon(x.icon)}</span>
      <span class="ch-name"><b></b><small></small></span>
      <span class="ch-pts">${"<i></i>".repeat(Math.min(5, x.stars))}</span>
      ${this.editing ? `<span class="ch-pencil">${this.svg('<path d="M16 3.5l4.5 4.5L8 20.5H3.5V16z"/>')}</span>` : `<span class="ch-check">${this.svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>')}</span>`}`;
    r.querySelector(".ch-name b").textContent = x.name;
    const notes = [];
    if (x.weekly) notes.push(x.done && x.doneDay !== this.ymd(this.dayDate()) ? `Done this week (${new Date(`${x.doneDay}T12:00`).toLocaleDateString(this.locale(), { weekday: "long" })})` : "Once this week");
    if (x.done && c.anyone && x.by) notes.push(`by ${x.by}`);
    r.querySelector(".ch-name small").textContent = notes.join(" · ");
    r.setAttribute("aria-pressed", String(x.done));
    r.onclick = () => (this.editing ? this.editChore(x.id) : this.tick(x, c));
    return r;
  },

  /* ---------------- ticking off ---------------- */
  tick(x, c) {
    const day = this.ymd(this.dayDate());
    if (!x.done && c.anyone && this.config.people.length) { this.whoDidIt(x, day); return; }
    this.mark(x.id, !x.done);
    this.sendSocketNotification("OS_CH_TOGGLE", { day, id: x.id, by: "" });
  },

  // show it at once (the Pi's answer redraws in a moment)
  mark(id, done) {
    const r = this.root && this.root.querySelector(`.ch-item[data-id="${CSS.escape(id)}"]`);
    if (r) { r.classList.toggle("done", done); if (done) { r.classList.add("pop"); setTimeout(() => r.classList.remove("pop"), 500); } }
  },

  whoDidIt(x, day) {
    const pop = this.openPopup(`Who did “${x.name}”?`);
    const chips = document.createElement("div");
    chips.className = "os-chips ch-who-chips";
    for (const p of this.config.people) {
      const b = document.createElement("button");
      b.className = "os-chip";
      const [, solid] = this.colorOf(p.name);
      b.style.setProperty("--chip", solid);
      b.innerHTML = `<span class="os-dot"></span><span></span>`;
      b.lastChild.textContent = p.name;
      b.onclick = () => { this.closePopup(); this.mark(x.id, true); this.sendSocketNotification("OS_CH_TOGGLE", { day, id: x.id, by: p.name }); };
      chips.appendChild(b);
    }
    pop.body.appendChild(chips);
    pop.actions([["Cancel", "", () => this.closePopup()]]);
  },

  // a reward reached with the last tick: a little celebration
  celebrate(before, now) {
    if (!before || before.day !== now.day) return;
    for (const c of now.columns) {
      const was = before.columns.find((x) => x.name === c.name);
      if (!c.reward || !was || was.stars >= c.reward.goal || c.stars < c.reward.goal) continue;
      window.OpenSkyToast(`${c.name} earned ${c.reward.text || "their reward"}!`, "success");
      const col = this.root.querySelector(`.ch-col[data-who="${CSS.escape(c.name)}"]`);
      if (!col) continue;
      const burst = document.createElement("div");
      burst.className = "ch-burst";
      for (let i = 0; i < 18; i++) {
        const s = document.createElement("i");
        s.style.setProperty("--a", `${i * 20}deg`);
        s.style.setProperty("--d", `${80 + (i % 3) * 40}px`);
        burst.appendChild(s);
      }
      col.appendChild(burst);
      setTimeout(() => burst.remove(), 1600);
    }
  },

  /* ---------------- popups (add / edit a chore, rewards) ---------------- */
  openPopup(title) {
    this.closePopup();
    const o = document.createElement("div");
    o.className = "os-pop-overlay ch-pop";
    o.innerHTML = `<div class="os-pop" role="dialog"><div class="os-pop-head"><span class="os-pop-title"></span><button class="os-pop-x" aria-label="Close">×</button></div>
      <div class="os-pop-body"></div><div class="os-pop-error" hidden></div><div class="os-pop-actions"></div></div>`;
    o.querySelector(".os-pop-title").textContent = title;
    o.querySelector(".os-pop-x").onclick = () => { if (!this.popBusy) this.closePopup(); };
    let pressedOutside = false;
    o.addEventListener("pointerdown", (e) => { pressedOutside = e.target === o; });
    o.addEventListener("click", (e) => { if (e.target === o && pressedOutside && !this.popBusy) this.closePopup(); });
    document.body.appendChild(o);
    this.popup = o;
    const body = o.querySelector(".os-pop-body"), acts = o.querySelector(".os-pop-actions");
    return {
      body,
      field: (label, el) => { const w = document.createElement("div"); w.innerHTML = `<div class="os-pop-label"></div>`; w.firstChild.textContent = label; w.appendChild(el); body.appendChild(w); return el; },
      actions: (list) => list.forEach(([label, cls, fn]) => { const b = document.createElement("button"); b.className = `os-pop-btn ${cls}`; b.textContent = label; b.onclick = fn; acts.appendChild(b); })
    };
  },

  closePopup(force) {
    if (!this.popup || (this.popBusy && !force)) return;
    this.popup.remove();
    this.popup = null;
    this.popBusy = false;
    this.sendNotification("HIDE_KEYBOARD");
  },

  popupBusy(on, error) {
    this.popBusy = on;
    if (!this.popup) return;
    this.popup.querySelectorAll(".os-pop-actions button").forEach((b) => { b.disabled = on; });
    const e = this.popup.querySelector(".os-pop-error");
    if (error) { e.textContent = error; e.hidden = false; } else if (on) e.hidden = true;
  },

  chips(options, value, multi, onpick) {
    const box = document.createElement("div");
    box.className = "os-chips";
    let cur = multi ? new Set(value) : value;
    const draw = () => box.querySelectorAll(".os-chip").forEach((b) => b.classList.toggle("on", multi ? cur.has(b.dataset.v) : b.dataset.v === cur));
    for (const [v, label, color] of options) {
      const b = document.createElement("button");
      b.className = "os-chip";
      b.dataset.v = v;
      if (color) { b.style.setProperty("--chip", color); b.innerHTML = `<span class="os-dot"></span><span></span>`; b.lastChild.textContent = label; } else b.textContent = label;
      b.onclick = () => { if (multi) { if (cur.has(v)) cur.delete(v); else cur.add(v); } else cur = v; draw(); onpick(multi ? [...cur] : cur); };
      box.appendChild(b);
    }
    draw();
    return box;
  },

  editChore(id) {
    this.sendSocketNotification("OS_CH_LIST");
    const known = this.board ? this.board.columns.flatMap((c) => c.chores.map((x) => ({ ...x, who: c.anyone ? "" : c.name }))) : [];
    const x = id ? known.find((k) => k.id === id) : null;
    // the full chore (days etc.) comes from the Pi; until then what the board knows
    const d = { id: id || undefined, name: x ? x.name : "", who: x ? x.who : (this.config.people[0] ? this.config.people[0].name : ""), icon: x ? x.icon : "star", days: [], weekly: x ? x.weekly : false, time: x ? x.time : "", stars: x ? x.stars : 1 };
    const pop = this.openPopup(id ? "Change chore" : "Add a chore");
    const input = document.createElement("input");
    input.className = "os-pop-input";
    input.maxLength = 60;
    input.placeholder = "e.g. Make the bed";
    input.value = d.name;
    pop.field("Chore", input);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    const people = this.config.people.map((p) => [p.name, p.name, this.colorOf(p.name)[1]]);
    if (people.length) pop.field("Who", this.chips([...people, ["", "Anyone", "#9ca3af"]], d.who, false, (v) => { d.who = v; }));
    // icons
    const icons = document.createElement("div");
    icons.className = "ch-icon-pick";
    Object.keys(this.icons()).forEach((k) => {
      const b = document.createElement("button");
      b.className = "ch-icon-opt" + (k === d.icon ? " on" : "");
      b.dataset.icon = k;
      b.setAttribute("aria-label", k);
      b.innerHTML = this.icon(k);
      b.onclick = () => { d.icon = k; icons.querySelectorAll(".ch-icon-opt").forEach((o) => o.classList.toggle("on", o === b)); };
      icons.appendChild(b);
    });
    pop.field("Picture", icons);
    // when
    const loc = this.locale(), first = this.config.firstDayOfWeek === 1 ? 1 : 0;
    const dayNames = Array.from({ length: 7 }, (_, i) => { const n = (i + first) % 7; return [String(n), new Date(2024, 0, 7 + n).toLocaleDateString(loc, { weekday: "short" })]; });
    const daysBox = document.createElement("div");
    const drawDays = () => {
      daysBox.replaceChildren();
      if (d.mode === "some") daysBox.appendChild(this.chips(dayNames, d.days.map(String), true, (v) => { d.days = v.map(Number); }));
    };
    d.mode = d.weekly ? "weekly" : "every";
    pop.field("When", this.chips([["every", "Every day"], ["some", "Some days"], ["weekly", "Once a week"]], d.mode, false, (v) => { d.mode = v; d.weekly = v === "weekly"; drawDays(); }));
    pop.body.appendChild(daysBox);
    pop.field("Time of day", this.chips([["", "Any time"], ["morning", "Morning"], ["afternoon", "Afternoon"], ["evening", "Evening"]], d.time, false, (v) => { d.time = v; }));
    const starsBox = this.chips([["1", "1 star"], ["2", "2 stars"], ["3", "3 stars"], ["4", "4"], ["5", "5"]], String(d.stars), false, (v) => { d.stars = Number(v); });
    pop.field("Stars", starsBox);
    // the full chore from the Pi (its days)
    this.onList = (list) => {
      const full = id && list.chores.find((c) => c.id === id);
      if (!full || !this.popup) return;
      Object.assign(d, { days: full.days, weekly: full.weekly });
      d.mode = full.weekly ? "weekly" : full.days.length ? "some" : "every";
      const whenChips = pop.body.querySelectorAll(".os-chips")[people.length ? 1 : 0];
      whenChips.querySelectorAll(".os-chip").forEach((b) => b.classList.toggle("on", b.dataset.v === d.mode));
      drawDays();
    };
    drawDays();
    const save = () => {
      d.name = input.value.replace(/\s+/g, " ").trim();
      if (!d.name) { this.popupBusy(false, "Please give the chore a name"); input.focus(); return; }
      if (d.mode === "some" && !d.days.length) { this.popupBusy(false, "Pick at least one day"); return; }
      this.popupBusy(true);
      this.sendSocketNotification("OS_CH_SAVE", { chore: { id: d.id, name: d.name, who: d.who, icon: d.icon, days: d.mode === "some" ? d.days : [], weekly: d.mode === "weekly", time: d.time, stars: d.stars } });
    };
    const acts = [];
    if (id) acts.push(["Delete", "danger", () => this.confirmDelete(id, d.name)]);
    acts.push(["Cancel", "", () => this.closePopup()], [id ? "Save" : "Add", "primary", save]);
    pop.actions(acts);
    if (!id) setTimeout(() => input.focus(), 50);
  },

  confirmDelete(id, name) {
    const pop = this.openPopup(`Delete “${name}”?`);
    const p = document.createElement("p");
    p.className = "ch-confirm";
    p.textContent = "Its ticks go too. Stars already earned this week stay.";
    pop.body.appendChild(p);
    pop.actions([["Cancel", "", () => this.closePopup()], ["Delete", "primary ch-danger", () => { this.popupBusy(true); this.sendSocketNotification("OS_CH_REMOVE", { id }); }]]);
  },

  editReward(c) {
    const pop = this.openPopup(`${c.name}'s reward`);
    let goal = (c.reward && c.reward.goal) || 20;
    const step = document.createElement("div");
    step.className = "ch-stepper";
    step.innerHTML = `<button class="os-pop-btn ch-minus" aria-label="Fewer">−</button><span class="ch-goal-n"></span><button class="os-pop-btn ch-plus" aria-label="More">+</button>`;
    const show = () => { step.querySelector(".ch-goal-n").textContent = `${goal} stars a week`; };
    step.querySelector(".ch-minus").onclick = () => { goal = Math.max(1, goal - (goal > 10 ? 5 : 1)); show(); };
    step.querySelector(".ch-plus").onclick = () => { goal = Math.min(999, goal + (goal >= 10 ? 5 : 1)); show(); };
    show();
    pop.field("Goal", step);
    const input = document.createElement("input");
    input.className = "os-pop-input";
    input.maxLength = 60;
    input.placeholder = "e.g. Movie night, a trip to the park";
    input.value = (c.reward && c.reward.text) || "";
    pop.field("Reward", input);
    const send = (g) => { this.popupBusy(true); this.sendSocketNotification("OS_CH_REWARD", { who: c.name, goal: g, text: input.value.replace(/\s+/g, " ").trim() }); };
    const acts = [];
    if (c.reward) acts.push(["No reward", "danger", () => send(0)]);
    acts.push(["Cancel", "", () => this.closePopup()], ["Save", "primary", () => send(goal)]);
    pop.actions(acts);
  }
});
