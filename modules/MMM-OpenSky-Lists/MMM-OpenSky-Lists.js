/* MMM-OpenSky-Lists
 * The family's lists (groceries, to-dos…) from any provider — on-device (default, no account) or Todoist.
 * Broadcasts OPENSKY_LISTS { source: "opensky", lists } for the Home page's lists card, and answers its taps:
 *   OPENSKY_LIST_ADD {source, listId}           → "Add to …" popup
 *   OPENSKY_LIST_ADD_ITEMS {source, listId, items, from} → adds each item not already on the list (any case), then
 *     OPENSKY_LIST_ITEMS_ADDED {list, added, skipped, error, from}   (e.g. a meal's ingredients from the Meals page)
 *   OPENSKY_LIST_CHECK {source, listId, item}   → shown as done at once, with Undo; the provider is told after a few seconds
 *   OPENSKY_LIST_EDIT {source, listId, item}    → edit popup (Save / Done / Delete)
 * Lists that can hold due dates (list.dates) get an optional "Due date" field in both popups.
 *   OPENSKY_LISTS_REFRESH                       → fetch again (e.g. the Home page came back on screen)
 * Every change goes through the node helper (the page never sees a token). No visible DOM of its own; popups live on <body>.
 */
Module.register("MMM-OpenSky-Lists", {
  defaults: {
    lists: [],            // [{ name, color, provider, project? }] — built by config.js from opensky.json (no tokens)
    refreshMinutes: 2,
    undoSeconds: 5,
    firstDayOfWeek: 0
  },

  SOURCE: "opensky",

  getStyles() { return ["modules/opensky-lib/client/picker.css", "MMM-OpenSky-Lists.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/picker.js"]; },

  start() {
    this.lists = [];
    this.pending = null;        // check-off waiting for Undo: { listId, item, timer }
    this.committing = new Set(); // item ids sent to the provider, hidden until the next update
    this.calls = new Map();     // request id → resolve
    this.seq = 0;
    this.filter = [];           // profile names picked in the top bar; empty = every list
    this.sendSocketNotification("OS_LISTS_INIT", { lists: this.config.lists, refreshMinutes: this.config.refreshMinutes });
  },

  getDom() { return document.createElement("div"); },

  notificationReceived(n, p) {
    if (n === "OPENSKY_PROFILE_FILTER") { this.filter = Array.isArray(p && p.selected) ? p.selected : []; this.broadcast(); return; }
    if (n === "OPENSKY_IDLE_RESET" || n === "PAGE_CHANGED") { if (this.popup && !this.busy) this.closePopup(); return; }
    if (n === "OPENSKY_LISTS_REFRESH") { this.sendSocketNotification("OS_LISTS_REFRESH"); return; }
    if (!p || p.source !== this.SOURCE) return;   // another list provider's lists
    const list = this.lists.find((l) => l.id === p.listId);
    if (!list) return;
    if (n === "OPENSKY_LIST_ADD") this.openAdd(list);
    else if (n === "OPENSKY_LIST_ADD_ITEMS" && Array.isArray(p.items)) this.addItems(list, p.items, p.from);
    else if (n === "OPENSKY_LIST_CHECK" && p.item) this.checkOff(list, p.item);
    else if (n === "OPENSKY_LIST_EDIT" && p.item) this.openEdit(list, p.item);
  },

  socketNotificationReceived(n, p) {
    if (n === "OS_LISTS" && p && Array.isArray(p.lists)) {
      this.lists = p.lists;
      const present = new Set(this.lists.flatMap((l) => (l.items || []).map((it) => it.id)));
      this.committing.forEach((id) => { if (!present.has(id)) this.committing.delete(id); });   // gone for good
      this.broadcast();
    } else if (n === "OS_LIST_RESULT" && p && this.calls.has(p.id)) {
      this.calls.get(p.id)(p);
      this.calls.delete(p.id);
    }
  },

  // The lists as Home shows them: an item waiting for Undo is marked done, one being checked off is hidden
  broadcast() {
    const pend = this.pending;
    const linked = new Map(this.config.lists.map((l) => [l.name, l.profiles || []]));   // a list linked to nobody shows only when nothing is picked
    const lists = this.lists.filter((l) => !this.filter.length || (linked.get(l.id) || []).some((n) => this.filter.includes(n))).map((l) => ({
      ...l,
      items: (l.items || []).filter((it) => !this.committing.has(it.id))
        .map((it) => (pend && pend.listId === l.id && pend.item.id === it.id ? { ...it, done: true } : it))
    }));
    this.sendNotification("OPENSKY_LISTS", { source: this.SOURCE, lists });
  },

  call(op, listId, extra) {
    const id = `l${++this.seq}`;
    return new Promise((resolve) => {
      this.calls.set(id, resolve);
      this.sendSocketNotification("OS_LIST_OP", { id, op, listId, ...extra });
      setTimeout(() => { if (this.calls.has(id)) { this.calls.delete(id); resolve({ ok: false, error: "No answer from the lists service — try again" }); } }, 30000);
    });
  },

  /* ---------------- check off with Undo ---------------- */
  // Shown as done right away; the provider is told after undoSeconds, so Undo just cancels.
  // Checking a second item commits the first.
  checkOff(list, item) {
    if (this.pending && this.pending.item.id === item.id) return;
    this.commitPending();
    this.pending = { listId: list.id, item, timer: setTimeout(() => this.commitPending(), this.config.undoSeconds * 1000) };
    this.broadcast();
    this.showUndo(item.text);
  },

  async commitPending() {
    const p = this.pending;
    if (!p) return;
    clearTimeout(p.timer);
    this.pending = null;
    this.hideUndo();
    this.committing.add(p.item.id);
    this.broadcast();
    const r = await this.call("check", p.listId, { item: p.item });
    if (!r.ok) {
      this.committing.delete(p.item.id);
      this.broadcast();
      window.OpenSkyToast(`Couldn't check off “${p.item.text}”. ${r.error || ""}`.trim(), "error");
    }
  },

  undo() {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending = null;
    this.hideUndo();
    this.broadcast();
  },

  showUndo(text) {
    if (!this.undoBar) {
      const bar = document.createElement("div");
      bar.className = "osl-undo";
      bar.innerHTML = `<span class="osl-undo-text"></span><button class="osl-undo-btn">Undo</button>`;
      bar.querySelector(".osl-undo-btn").onclick = () => this.undo();
      document.body.appendChild(bar);
      this.undoBar = bar;
    }
    this.undoBar.querySelector(".osl-undo-text").textContent = `Checked off “${text}”`;
    this.undoBar.classList.add("show");
  },

  hideUndo() { if (this.undoBar) this.undoBar.classList.remove("show"); },

  /* ---------------- popups ---------------- */
  async addItems(list, items, from) {
    const have = new Set((list.items || []).map((it) => String(it.text).trim().toLowerCase()));
    const todo = [...new Set(items.map((t) => String(t || "").replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 40);
    let added = 0, skipped = 0, error = null;
    for (const text of todo) {
      if (have.has(text.toLowerCase())) { skipped++; continue; }
      const r = await this.call("add", list.id, { text });
      if (!r.ok) { error = r.error || "Couldn't add to the list"; break; }
      have.add(text.toLowerCase()); added++;
    }
    this.sendNotification("OPENSKY_LIST_ITEMS_ADDED", { list: list.title, added, skipped, error, from });
  },

  openAdd(list) {
    this.openPopup({
      title: `Add to ${list.title}`, value: "", placeholder: "Type an item…", list,
      buttons: [{ cls: "osl-cancel", label: "Cancel" }, { cls: "osl-primary", label: "Add", busy: "Adding…", main: true,
        run: (text, due) => this.call("add", list.id, { text, due }) }]
    });
  },

  openEdit(list, item) {
    if (this.pending && this.pending.item.id === item.id) return;
    this.openPopup({
      title: list.title, value: item.text, due: item.due, placeholder: "Item", list,
      buttons: [
        { cls: "osl-danger", label: "Delete", busy: "Deleting…", run: () => this.call("remove", list.id, { item }) },
        { cls: "osl-done", label: "Done ✓", run: () => { this.closePopup(); this.checkOff(list, item); return null; } },
        { cls: "osl-cancel", label: "Cancel" },
        { cls: "osl-primary", label: "Save", busy: "Saving…", main: true,
          run: (text, due) => (text === item.text && due === (item.due || "") ? null : this.call("edit", list.id, { item, text, due })) }
      ]
    });
  },

  openPopup({ title, value, due, placeholder, list, buttons }) {
    this.closePopup();
    const overlay = document.createElement("div");
    overlay.className = "osl-overlay";
    overlay.innerHTML = `
      <div class="osl-modal" role="dialog">
        <div class="osl-head"><span class="osl-title"></span><button class="osl-x" aria-label="Close">×</button></div>
        <input type="text" class="osl-input" maxlength="500" autocomplete="off" />
        <div class="osl-due" hidden>
          <span class="osl-due-label">Due date</span>
          <input type="date" class="osl-date" data-osp-title="Due date" />
          <button type="button" class="osl-btn osl-cancel osl-nodate">No date</button>
        </div>
        <div class="osl-error" hidden></div>
        <div class="osl-actions"></div>
      </div>`;
    overlay.querySelector(".osl-title").textContent = title;
    const EC = window.OpenSkyEventColors, c = EC && EC.colorOf(list.color);   // a palette name or a color code
    if (c) overlay.style.setProperty("--osl-accent", EC.pair(c)[1]);
    const input = overlay.querySelector(".osl-input");
    input.value = value;
    input.placeholder = placeholder;
    const date = overlay.querySelector(".osl-date"), noDate = overlay.querySelector(".osl-nodate");
    if (list.dates) {
      overlay.querySelector(".osl-due").hidden = false;
      date.value = due || "";
      const showNoDate = () => { noDate.hidden = !date.value; };
      date.addEventListener("change", showNoDate);
      noDate.onclick = () => { date.value = ""; showNoDate(); };
      showNoDate();
    }
    const err = overlay.querySelector(".osl-error");
    const actions = overlay.querySelector(".osl-actions");
    let main = null;
    buttons.forEach((b) => {
      const el = document.createElement("button");
      el.className = `osl-btn ${b.cls}`;
      el.textContent = b.label;
      el.onclick = async () => {
        if (this.busy) return;
        if (!b.run) { this.closePopup(); return; }
        const text = input.value.replace(/\s+/g, " ").trim();
        if (b.main && !text) { err.textContent = "Please type something first"; err.hidden = false; input.focus(); return; }
        const pending = b.run(text, list.dates ? date.value : undefined);
        if (!pending) { this.closePopup(); return; }
        this.busy = true;
        el.textContent = b.busy || "…";
        actions.querySelectorAll("button").forEach((x) => { x.disabled = true; });
        const r = await pending;
        this.busy = false;
        if (r.ok) { this.closePopup(); return; }
        el.textContent = b.label;
        actions.querySelectorAll("button").forEach((x) => { x.disabled = false; });
        err.textContent = r.error || "Something went wrong";
        err.hidden = false;
      };
      if (b.main) main = el;
      actions.appendChild(el);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && main) main.click();
      if (e.key === "Escape" && !this.busy) this.closePopup();
    });
    overlay.querySelector(".osl-x").onclick = () => { if (!this.busy) this.closePopup(); };
    // a tap outside closes it — only when the press started outside too (else a finger lifted off a button that moved
    // away under it closed the popup and lost the item)
    let pressedOutside = false;
    overlay.addEventListener("pointerdown", (e) => { pressedOutside = e.target === overlay; });
    overlay.addEventListener("click", (e) => { if (e.target === overlay && pressedOutside && !this.busy) this.closePopup(); });
    document.body.appendChild(overlay);
    if (list.dates && window.OpenSkyPicker) window.OpenSkyPicker.enhance(overlay, { firstDayOfWeek: this.config.firstDayOfWeek });
    this.popup = overlay;
    setTimeout(() => input.focus(), 50);   // (the on-screen keyboard follows the focus)
  },

  closePopup() {
    if (!this.popup) return;
    if (window.OpenSkyPicker) window.OpenSkyPicker.closeAll();
    this.popup.remove();
    this.popup = null;
    this.busy = false;
  }
});
