/* The Browser page (an embed page with "browser": true): an address box, bookmarks, text size and "Keep open".
 * These methods are added to MMM-OpenSky-Embed. The safety rules live on the Pi's side (lib/browser-guard.js);
 * what a website says (its title, its address) is only ever put on the screen as plain text. */
window.OpenSkyBrowser = {
  PARTITION: "persist:opensky-browser",   // as in lib/browser-guard.js
  SIZES: [0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75],

  // a touchscreen that acts as a mouse: dragging scrolls the page
  DRAG_SCROLL: `(() => { if (window.__osDrag) return; window.__osDrag = 1; let from = null, moved = false;
    addEventListener("pointerdown", (e) => { moved = false; from = e.pointerType === "mouse" && e.button === 0 && !e.target.closest("input,textarea,select,[contenteditable]") ? { x: e.clientX, y: e.clientY } : null; }, true);
    addEventListener("pointermove", (e) => { if (!from || !e.buttons) return; const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (!moved && Math.hypot(dx, dy) < 10) return; moved = true; scrollBy(-dx, -dy); from = { x: e.clientX, y: e.clientY }; e.preventDefault(); }, true);
    addEventListener("pointerup", () => { from = null; }, true);
    addEventListener("dragstart", (e) => { if (from) e.preventDefault(); }, true);
    addEventListener("click", (e) => { if (moved) { moved = false; e.preventDefault(); e.stopPropagation(); } }, true); })()`,

  icon(paths) { return `<svg viewBox="0 0 24 24">${paths}</svg>`; },

  keepingOpen() { return !!this.visible && this.state === "open" && (this.keepUntil || 0) > Date.now(); },

  openBrowser() {
    const b = (cls, label, paths) => `<button class="ob-btn ${cls}" aria-label="${label}">${this.icon(paths)}</button>`;
    this.root.classList.add("ob");
    this.root.innerHTML = `
      <div class="ob-bar">
        ${b("ob-back", "Back", '<path d="M15 5l-7 7 7 7"/>')}
        ${b("ob-fwd", "Forward", '<path d="M9 5l7 7-7 7"/>')}
        ${b("ob-reload", "Reload", '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>')}
        ${b("ob-home", "Bookmarks", '<path d="M6 3h12v18l-6-4-6 4z"/>')}
        <input class="ob-address" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" data-okb-caps="off" placeholder="Search or type an address" />
        ${b("ob-star", "Bookmark this page", '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>')}
        <button class="ob-btn ob-smaller" aria-label="Smaller text"><b>A−</b></button>
        <button class="ob-btn ob-bigger" aria-label="Bigger text"><b>A+</b></button>
        <button class="ob-keep" aria-pressed="false">Keep open</button>
        ${this.config.locked ? b("oe-lockbtn", "Lock", '<rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>') : ""}
      </div>
      <div class="ob-stage">
        <div class="oe-frame"></div>
        <div class="ob-start">
          <div class="ob-head">Bookmarks</div>
          <div class="ob-marks"></div>
          <button class="ob-ads" aria-pressed="false"></button>
          <button class="ob-clear">Clear browsing data</button>
          <div class="ob-note" aria-live="polite"></div>
        </div>
        <div class="ob-fail" hidden><div class="oe-sub"></div></div>
      </div>`;
    const q = (s) => this.root.querySelector(s);
    const input = q(".ob-address");
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const url = window.OpenSkyAddress(input.value);
      if (url) { input.blur(); this.visit(url); }
    });
    input.addEventListener("focus", () => input.select());
    q(".ob-back").onclick = () => { if (this.view && this.view.canGoBack()) this.view.goBack(); else this.startPage(); };
    q(".ob-fwd").onclick = () => { if (this.view && this.view.canGoForward()) this.view.goForward(); };
    q(".ob-reload").onclick = () => { if (this.view) { q(".ob-fail").hidden = true; this.view.reload(); } };
    q(".ob-home").onclick = () => this.startPage();
    q(".ob-star").onclick = () => {
      if (!this.pageUrl) return;
      const saved = this.marks.some((m) => m.url === this.pageUrl);
      this.sendSocketNotification(saved ? "OS_BROWSER_UNSTAR" : "OS_BROWSER_STAR", { key: this.config.key, url: this.pageUrl, title: this.view ? this.view.getTitle() : "" });
    };
    const size = (step) => {
      this.size = Math.max(0, Math.min(this.SIZES.length - 1, this.size + step));
      if (this.view) this.view.setZoomFactor(this.SIZES[this.size]);
    };
    q(".ob-smaller").onclick = () => size(-1);
    q(".ob-bigger").onclick = () => size(1);
    q(".ob-keep").onclick = () => this.keepOpen(!(this.keepUntil > Date.now()));
    q(".ob-ads").onclick = () => this.sendSocketNotification("OS_BROWSER_ADBLOCK", { key: this.config.key, on: !this.adBlock });
    this.drawAds();
    q(".ob-clear").onclick = () => this.sendSocketNotification("OS_BROWSER_CLEAR", { key: this.config.key });
    if (this.config.locked) q(".oe-lockbtn").onclick = () => this.lock();
    if (this.size === undefined) this.size = this.SIZES.indexOf(1);
    this.startPage();
  },

  drawAds() {
    const button = this.root && this.root.querySelector(".ob-ads");
    if (!button) return;
    button.textContent = this.adBlock ? "Block ads: on" : "Block ads: off";
    button.setAttribute("aria-pressed", String(!!this.adBlock));
  },

  keepOpen(on) {
    clearTimeout(this.keepTimer);
    this.keepUntil = on ? Date.now() + this.config.keepOpenMinutes * 60000 : 0;
    if (on) this.keepTimer = setTimeout(() => this.keepOpen(false), this.config.keepOpenMinutes * 60000);
    const k = this.root && this.root.querySelector(".ob-keep");
    if (k) { k.classList.toggle("on", on); k.setAttribute("aria-pressed", String(on)); }
  },

  /** The bookmarks: the page being looked at is closed. */
  startPage() {
    if (this.view) { this.view.remove(); this.view = null; }
    this.pageUrl = null;
    const q = (s) => this.root.querySelector(s);
    q(".ob-start").hidden = false;
    q(".ob-fail").hidden = true;
    q(".ob-address").value = "";
    q(".ob-note").textContent = "";
    this.drawMarks();
  },

  drawMarks() {
    const list = this.root && this.root.querySelector(".ob-marks");
    if (!list) return;
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    list.textContent = "";
    for (const m of this.marks || []) {
      const card = el("div", "ob-mark");
      const open = el("button", "ob-open");
      let site = "";
      try { site = new URL(m.url).hostname.replace(/^www\./, ""); } catch (e) { /* kept as is */ }
      open.append(el("b", "", m.title), el("span", "", site));
      open.onclick = () => this.visit(m.url);
      const gone = el("button", "ob-remove", "×");
      gone.setAttribute("aria-label", "Remove bookmark");
      gone.onclick = () => this.sendSocketNotification("OS_BROWSER_UNSTAR", { key: this.config.key, url: m.url });
      card.append(open, gone);
      list.append(card);
    }
    if (!list.children.length) list.append(el("p", "ob-empty", "No bookmarks yet. Open a page, then tap the star to save it."));
    this.drawStar();
  },

  drawStar() {
    const star = this.root && this.root.querySelector(".ob-star");
    if (!star) return;
    star.disabled = !this.pageUrl;
    star.classList.toggle("on", !!this.pageUrl && (this.marks || []).some((m) => m.url === this.pageUrl));
  },

  visit(url) {
    this.root.querySelector(".ob-start").hidden = true;
    this.root.querySelector(".ob-fail").hidden = true;
    this.root.querySelector(".ob-address").value = url;
    this.pageUrl = url;
    this.drawStar();
    if (this.view) { this.view.loadURL(url).catch(() => {}); return; }   // (failures arrive as did-fail-load)
    const v = this.makeView(url, this.PARTITION);
    v.setAttribute("allowpopups", "");   // so a "new window" link reaches the guard, which opens it here or not at all
    const moved = (e) => {
      if (v !== this.view || e.isMainFrame === false) return;
      this.pageUrl = e.url;
      const input = this.root.querySelector(".ob-address");
      if (document.activeElement !== input) input.value = e.url;
      this.drawStar();
    };
    v.addEventListener("did-navigate", moved);
    v.addEventListener("did-navigate-in-page", moved);
    v.addEventListener("did-start-navigation", (e) => { if (e.isMainFrame && !e.isInPlace) this.root.querySelector(".ob-fail").hidden = true; });
    v.addEventListener("did-fail-load", (e) => {
      if (e.isMainFrame === false || e.errorCode === -3 || v !== this.view) return;
      let host = "";
      try { host = new URL(e.validatedURL).hostname.replace(/^\[|\]$/g, ""); } catch (x) { /* no host */ }
      this.failed(null);
      this.sendSocketNotification("OS_BROWSER_WHY", { key: this.config.key, host });
    });
    v.addEventListener("dom-ready", () => {
      v.setZoomFactor(this.SIZES[this.size]);
      v.executeJavaScript(this.DRAG_SCROLL).catch(() => {});
    });
    this.root.querySelector(".oe-frame").appendChild(v);
  },

  failed(why) {
    const box = this.root && this.root.querySelector(".ob-fail");
    if (!box) return;
    box.hidden = false;
    box.querySelector(".oe-sub").textContent = {
      private: "That address is on your home network, so the browser doesn't open it.",
      nohttps: "This site has no secure connection, so it wasn't opened.",
      cert: "This site couldn't prove who it is, so it wasn't opened.",
      ad: "That address is on the ad block list."
    }[why] || "Couldn't open this page. Check the address and the internet connection.";
  },

  browserNotification(n, p) {
    if (n === "OS_BROWSER_MARKS") { this.marks = p.bookmarks; this.drawMarks(); }
    else if (n === "OS_BROWSER_ADBLOCK") { this.adBlock = p.on; this.drawAds(); }
    else if (n === "OS_BROWSER_WHY") this.failed(p.why);
    else if (n === "OS_BROWSER_CLEARED" && this.state === "open") {
      this.startPage();
      this.root.querySelector(".ob-note").textContent = p.ok ? "Browsing data cleared" : "Something went wrong";
    }
  },

  /** The screen's notifications; a doorbell's visit to the camera leaves the recipe where it is. */
  browserReset(n, p) {
    if (n === "OPENSKY_SCREEN_SLEEP" ? !p : n !== "OPENSKY_IDLE_RESET" || (p && p.doorbell)) return;
    this.keepOpen(false);
    this.size = this.SIZES.indexOf(1);
    if (this.config.locked) this.lock();
    else if (this.state === "open") this.startPage();
  }
};
