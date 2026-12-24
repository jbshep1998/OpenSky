/* MMM-OpenSky-Embed — a page that shows a web page: a Home Assistant dashboard, a camera, a family website…
 * With "browser": true it's the Browser page instead: any website, with bookmarks (browser-view.js).
 * One instance per embed page (config.js makes them from opensky.json → embeds and pages).
 * - Without a PIN: the page loads the first time it's shown and stays loaded (logins and live views keep going).
 * - With a PIN (secrets.json): a keypad first, EVERY time. Leaving the page, the auto-return to Home or the screen
 *   going to sleep lock it again and remove the page from the screen and memory. The address only reaches the
 *   page after the right PIN (the node helper checks it).
 * Small Back / Reload / keyboard buttons in the corner; a friendly card when the page can't load.
 * - Typing: a tap in any text box inside the page (also ones inside web components, like Home Assistant's) brings
 *   up OpenSky's on-screen keyboard, which types into the page like a real keyboard (MMM-OpenSky-Keyboard, with a
 *   "remote" target made here). The keyboard button opens it by hand for pages that don't say a box was tapped.
 */
Module.register("MMM-OpenSky-Embed", {
  defaults: {
    key: "smarthome",
    title: "Smart Home",
    url: null,          // public address (opensky.json); a private one or a PIN page's lives in secrets.json
    locked: false,      // true when a PIN is set (config.js knows from secrets.json, never the PIN itself)
    pinLength: 4,
    zoom: 1,            // e.g. 0.8 to fit more of a busy dashboard
    browser: false,     // the Browser page: an address box and bookmarks instead of one address
    keepOpenMinutes: 120   // the Browser page's "Keep open" button
  },

  getStyles() { return ["MMM-OpenSky-Embed.css"]; },

  getScripts() { return this.config.browser ? ["modules/opensky-lib/client/browser-address.js", this.file("browser-view.js")] : []; },

  start() {
    if (this.config.browser) Object.assign(this, window.OpenSkyBrowser);
    this.marks = [];
    this.visible = false;
    this.unlocked = false;
    this.entered = "";
    this.url = null;
    this.state = "idle";   // idle | locked | loading | open | error
    document.addEventListener("keydown", (e) => {
      if (!this.visible || this.state !== "locked" || e.ctrlKey || e.metaKey || e.altKey) return;
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if (/^[0-9]$/.test(e.key)) this.press(e.key);
      else if (e.key === "Backspace") this.press("back");
    });
  },

  getDom() {
    if (!this.root) {
      this.root = document.createElement("div");
      this.root.className = "oe-root";
      this.render();
    }
    return this.root;
  },

  // MMM-pages: shown / hidden
  resume() {
    this.visible = true;
    if (this.config.locked) { this.lock(); return; }
    if (!this.view && this.state !== "loading" && !(this.config.browser && this.state === "open")) this.load();
  },
  load() {
    this.state = "loading";
    this.render();
    this.sendSocketNotification("OS_EMBED_INIT", { key: this.config.key, url: this.config.url, browser: this.config.browser });
  },
  suspend() { this.visible = false; if (this.config.locked) this.lock(); },

  notificationReceived(n, p) {
    // the first page is never "resumed" by MMM-pages: start it once everything is on screen
    if (n === "DOM_OBJECTS_CREATED") { setTimeout(() => { if (!this.hidden && !this.visible) this.resume(); }, 500); return; }
    if (this.config.browser) { this.browserReset(n, p); return; }
    if (!this.config.locked) return;
    if (n === "OPENSKY_IDLE_RESET" || (n === "OPENSKY_SCREEN_SLEEP" && p)) this.lock();
  },

  socketNotificationReceived(n, p) {
    if (!p || p.key !== this.config.key) return;
    if (n === "OS_EMBED_OPEN") {
      this.busy = false;
      if (this.config.locked && !this.visible) return;   // left the page while the PIN was checked → stay locked
      if (p.bookmarks) this.marks = p.bookmarks;
      if (p.adBlock !== undefined) this.adBlock = p.adBlock;
      this.open(p.url);
    } else if (n.startsWith("OS_BROWSER_")) {
      if (this.config.browser) this.browserNotification(n, p);
    } else if (n === "OS_EMBED_LOCKED") {
      this.lock();
    } else if (n === "OS_EMBED_ERROR") {
      this.showError(p.message);
    } else if (n === "OS_EMBED_DENIED") {
      this.busy = false;
      this.entered = "";
      this.renderDots();
      if (p.error) return this.message(p.error, true);
      this.root.querySelector(".oe-dots")?.classList.remove("shake");
      void this.root.offsetWidth;
      this.root.querySelector(".oe-dots")?.classList.add("shake");
      if (p.wait) this.pause(p.wait);
      else this.message("Wrong PIN — try again", true);
    }
  },

  /* ---------------- the page ---------------- */
  open(url) {
    this.url = url;
    this.state = "open";
    this.unlocked = true;
    if (this.config.browser) return this.openBrowser();
    this.root.innerHTML = `
      <div class="oe-frame"></div>
      <div class="oe-tools">
        <button class="oe-tool oe-back" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button class="oe-tool oe-kbd" aria-label="Keyboard"><svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14.2h8"/></svg></button>
        <button class="oe-tool oe-reload" aria-label="Reload"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg></button>
        ${this.config.locked ? `<button class="oe-tool oe-lockbtn" aria-label="Lock"><svg viewBox="0 0 24 24"><rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg></button>` : ""}
      </div>`;
    const v = this.makeView(url);
    v.addEventListener("did-fail-load", (e) => {
      if (e.isMainFrame === false || e.errorCode === -3) return;   // -3 = aborted (normal while navigating)
      this.showError(`Couldn't open ${this.config.title}. Is it switched on and on the same Wi-Fi?`);
    });
    this.root.querySelector(".oe-frame").appendChild(v);
    this.root.querySelector(".oe-back").onclick = () => { if (v.canGoBack && v.canGoBack()) v.goBack(); };
    this.root.querySelector(".oe-reload").onclick = () => v.reload();
    // by hand: the keyboard types into whatever has the focus in the page (the page keeps its focus)
    this.root.querySelector(".oe-kbd").onclick = () => {
      const kb = this.keyboard();
      if (kb && kb.target && kb.target.remote && kb.root && !kb.root.hidden) { kb.hideKeyboard(); return; }
      v.focus();
      this.keyboardFor(v, { on: 1, byHand: 1 });
    };
    const lockBtn = this.root.querySelector(".oe-lockbtn");
    if (lockBtn) lockBtn.onclick = () => this.lock();
  },

  /** A <webview> that reports touches and text boxes. `partition` = its own cookies and storage. */
  makeView(url, partition) {
    const v = document.createElement("webview");
    v.className = "oe-view";
    if (partition) v.setAttribute("partition", partition);   // before the address: it can't change afterwards
    v.setAttribute("src", url);
    v.addEventListener("dom-ready", () => {
      if (!this.config.browser && this.config.zoom && this.config.zoom !== 1) v.setZoomFactor(this.config.zoom);
      // Touches inside the page never reach the screen, so the idle return to Home would kick someone out mid-use.
      // The page reports activity through its console (at most every 5 s), which the screen can hear.
      v.executeJavaScript(`(() => { if (window.__osTouch) return; window.__osTouch = 1; let last = 0;
        const ping = () => { const n = Date.now(); if (n - last > 5000) { last = n; console.debug("__opensky_activity__"); } };
        ["pointerdown", "touchstart", "keydown", "wheel"].forEach((t) => addEventListener(t, ping, { capture: true, passive: true })); })()`).catch(() => {});
      v.executeJavaScript(this.KEYBOARD_HELPER).catch(() => {});
    });
    v.addEventListener("console-message", (e) => {
      const m = String(e.message || "");
      if (m.includes("__opensky_activity__")) this.sendNotification("OPENSKY_ACTIVITY");
      else if (m.startsWith("__opensky_kb__")) { try { this.keyboardFor(v, JSON.parse(m.slice(14))); } catch (err) { /* not ours */ } }
    });
    this.view = v;
    return v;
  },

  /* ---------------- typing into the page ---------------- */
  // Runs inside the page: reports (through the console, which the screen hears) when a text box gets or loses the
  // focus — also inside web components (shadow DOM), as Home Assistant builds its boxes — and when one is tapped again.
  KEYBOARD_HELPER: `(() => { if (window.__osKb) return; window.__osKb = 1;
    const deep = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };
    const TYPES = ["text", "search", "email", "url", "tel", "password", "number", ""];
    const editable = (el) => !!el && !el.disabled && !el.readOnly && (el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TYPES.includes((el.getAttribute("type") || "").toLowerCase())));
    let on = false;
    const report = (again) => { const a = deep(), now = editable(a);
      if (now && (!on || again)) console.debug("__opensky_kb__" + JSON.stringify({ on: 1, empty: !(a.value || (a.isContentEditable && a.textContent)), type: (a.getAttribute && a.getAttribute("type")) || "",
        caps: !(a.getAttribute && (/^(none|off)$/i.test(a.getAttribute("autocapitalize") || "") || /user|email|login|password/i.test((a.getAttribute("autocomplete") || "") + " " + (a.getAttribute("name") || "")))), multi: a.tagName === "TEXTAREA" || !!a.isContentEditable }));
      else if (!now && on) console.debug('__opensky_kb__{"on":0}');
      on = now; };
    addEventListener("focusin", () => setTimeout(() => report(true), 0), true);
    addEventListener("focusout", () => setTimeout(() => report(false), 60), true);
    addEventListener("pointerup", () => setTimeout(() => report(true), 30), true);   // a box tapped again after the keyboard was hidden
  })()`,

  keyboard() { return MM.getModules().withClass("MMM-OpenSky-Keyboard")[0]; },

  /** Show / hide the on-screen keyboard for a text box inside the page (info from KEYBOARD_HELPER). */
  keyboardFor(v, info) {
    const kb = this.keyboard();
    if (!kb || !this.visible || v !== this.view) return;
    if (!info.on) { if (kb.target && kb.target.remote && kb.target.view === v) kb.hideKeyboard(); return; }
    const key = (code, ch) => { v.sendInputEvent({ type: "keyDown", keyCode: code }); if (ch) v.sendInputEvent({ type: "char", keyCode: ch }); v.sendInputEvent({ type: "keyUp", keyCode: code }); };
    const self = this;
    kb.showKeyboard({
      remote: true, view: v, empty: !!info.empty && !info.byHand && info.caps !== false, type: info.type || "", multi: !!info.multi,
      get isConnected() { return v.isConnected && v === self.view && self.visible; },
      insert: (text) => v.insertText(text).catch(() => {}),
      key: (name) => (name === "Enter" ? key("Enter", "\r") : key(name)),
      blur: () => v.executeJavaScript("(() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; if (a && a.blur) a.blur(); })()").catch(() => {})
    });
    // the keyboard covers the bottom of the page (it gets smaller): keep the box in sight
    setTimeout(() => v.executeJavaScript("(() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; if (a && a.scrollIntoView && a !== document.body) a.scrollIntoView({ block: 'nearest' }); })()").catch(() => {}), 250);
  },

  showError(message) {
    this.state = "error";
    this.root.classList.remove("ob");
    if (this.view) { this.view.remove(); this.view = null; }
    this.root.innerHTML = `
      <div class="oe-card oe-error">
        <div class="oe-icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg></div>
        <div class="oe-title"></div><div class="oe-sub"></div>
        <button class="oe-btn">Try again</button>
      </div>`;
    this.root.querySelector(".oe-title").textContent = this.config.title;
    this.root.querySelector(".oe-sub").textContent = message;
    this.root.querySelector(".oe-btn").onclick = () => {
      if (this.config.locked) this.lock();
      else this.load();
    };
  },

  /* ---------------- PIN ---------------- */
  lock() {
    this.unlocked = false;
    this.entered = "";
    this.busy = false;
    this.url = null;
    clearInterval(this._pauseTimer);
    this.pausedLeft = 0;
    if (this.view) { this.view.remove(); this.view = null; }   // the page is gone from the screen and memory
    if (this.config.browser) { this.keepOpen(false); this.pageUrl = null; this.root && this.root.classList.remove("ob"); }
    this.state = "locked";
    this.render();
  },

  press(k) {
    if (this.unlocked || this.busy || this.pausedLeft > 0) return;
    if (k === "back") this.entered = this.entered.slice(0, -1);
    else if (this.entered.length < this.config.pinLength) this.entered += k;
    this.message("");
    this.renderDots();
    if (this.entered.length === this.config.pinLength) {
      this.busy = true;
      this.sendSocketNotification("OS_EMBED_UNLOCK", { key: this.config.key, pin: this.entered, browser: this.config.browser });
      clearTimeout(this._busyTimer);
      this._busyTimer = setTimeout(() => { if (this.busy) { this.busy = false; this.entered = ""; this.renderDots(); this.message("Couldn't check the PIN — try again", true); } }, 6000);
    }
  },

  pause(secs) {
    this.pausedLeft = secs;
    const tick = () => {
      if (this.pausedLeft <= 0) { clearInterval(this._pauseTimer); this.message(""); this.root.classList.remove("oe-paused"); return; }
      this.message(`Too many tries — wait ${this.pausedLeft} s`, true);
      this.pausedLeft--;
    };
    this.root.classList.add("oe-paused");
    clearInterval(this._pauseTimer);
    tick();
    this._pauseTimer = setInterval(tick, 1000);
  },

  render() {
    const r = this.root;
    if (!r || this.state === "open" || this.state === "error") return;
    r.classList.remove("oe-paused");
    if (this.state !== "locked") { r.innerHTML = `<div class="oe-card"><div class="oe-sub">Loading ${this.config.title.replace(/[<>&]/g, "")}…</div></div>`; return; }
    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"];
    r.innerHTML = `
      <div class="oe-card">
        <div class="oe-icon"><svg viewBox="0 0 24 24"><rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg></div>
        <div class="oe-title"></div>
        <div class="oe-sub">Enter the PIN</div>
        <div class="oe-dots"></div>
        <div class="oe-msg" aria-live="polite"></div>
        <div class="oe-pad">${keys.map((k) => k === "" ? "<span></span>"
          : `<button class="oe-key${k === "back" ? " oe-del" : ""}" data-k="${k}" aria-label="${k === "back" ? "Delete" : k}">${k === "back"
            ? `<svg viewBox="0 0 24 24"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>` : k}</button>`).join("")}</div>
      </div>`;
    r.querySelector(".oe-title").textContent = this.config.title;
    r.querySelectorAll(".oe-key").forEach((b) => { b.onclick = () => this.press(b.dataset.k); });
    this.renderDots();
  },

  renderDots() {
    const d = this.root && this.root.querySelector(".oe-dots");
    if (d) d.innerHTML = Array.from({ length: this.config.pinLength }, (_, i) => `<i class="${i < this.entered.length ? "on" : ""}"></i>`).join("");
  },

  message(text, bad = false) {
    const m = this.root && this.root.querySelector(".oe-msg");
    if (!m) return;
    m.textContent = text;
    m.classList.toggle("bad", bad);
  }
});
