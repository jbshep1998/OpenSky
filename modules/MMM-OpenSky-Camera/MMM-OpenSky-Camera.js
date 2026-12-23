/* MMM-OpenSky-Camera — a page with one camera's live view (a front door, a doorbell…).
 * One instance per camera (config.js makes them from opensky.json → cameras and pages).
 * The stream starts when the page is opened and stops when it's left: another page, the return to Home, the screen
 * going to sleep. After `pauseMinutes` without a touch it pauses by itself (for screens that never return to Home).
 * The camera's address stays on the Pi (secrets.json → cameras.<key>.url); this page only gets pictures.
 */
Module.register("MMM-OpenSky-Camera", {
  defaults: { key: "front-door", title: "Front Door", pauseMinutes: 5, ring: false, ringSeconds: 60, ringPort: null, ringSound: true, ringVolume: 0.6 },

  getStyles() { return ["MMM-OpenSky-Camera.css"]; },

  start() {
    this.sendSocketNotification("OS_CAM_HELLO", { key: this.config.key, ring: this.config.ring === true, port: this.config.ringPort });
    this.watching = false;
    this.lastTouch = Date.now();
    ["pointerdown", "touchstart", "keydown"].forEach((ev) => document.addEventListener(ev, () => { this.lastTouch = Date.now(); }, { capture: true, passive: true }));
    setInterval(() => {
      if (this.watching && Date.now() - this.lastTouch > this.config.pauseMinutes * 60 * 1000) { this.leave(); this.clearView(); this.say("paused", "Paused", "", "Keep watching"); }
    }, 5000);
  },

  getDom() {
    if (this.root) return this.root;
    this.root = document.createElement("div");
    this.root.className = "ocm-root";
    this.root.innerHTML = `
      <canvas class="ocm-view" hidden></canvas>
      <div class="ocm-live" hidden><i></i><span>Live</span></div>
      <div class="ocm-card">
        <div class="ocm-icon">${window.OpenSkyIcons ? window.OpenSkyIcons.svg("camera") : ""}</div>
        <div class="ocm-title" data-no-i18n></div><div class="ocm-status"></div><div class="ocm-sub"></div>
        <button class="ocm-btn" hidden></button>
      </div>`;
    this.root.querySelector(".ocm-title").textContent = this.config.title;
    this.root.querySelector(".ocm-btn").onclick = () => this.watch();
    return this.root;
  },

  // MMM-pages: shown / hidden
  resume() { this.watch(); },
  suspend() { this.leave(); this.clearView(); },

  notificationReceived(n, p) {
    // the first page is never "resumed" by MMM-pages: start it once everything is on screen
    if (n === "DOM_OBJECTS_CREATED") setTimeout(() => { if (!this.hidden && !this.watching) this.watch(); }, 500);
    else if (n === "OPENSKY_SCREEN_SLEEP") {
      // (the "Paused" card waits underneath: with a screen service, no message says the screen is back on)
      if (p) { this.asleep = this.watching; this.leave(); this.clearView(); if (this.asleep) this.say("paused", "Paused", "", "Keep watching"); }
      else if (this.asleep) { this.asleep = false; if (!this.hidden) this.watch(); }
    }
  },

  socketNotificationReceived(n, p) {
    if (!p || p.key !== this.config.key) return;
    if (n === "OS_CAM_RING") return this.rang();
    if (!this.watching) return;
    if (n === "OS_CAM_PICTURE") this.draw(p.jpeg);
    else if (n === "OS_CAM_RETRY") { this.root.querySelector(".ocm-live").hidden = true; this.say("connecting", "Reconnecting…"); }
    else if (n === "OS_CAM_ERROR") { this.watching = false; this.clearView(); this.say("error", "No picture", p.message, "Try again"); }
  },

  // someone rang: a chime, and the sidebar wakes the screen and turns to this page
  rang() {
    this.lastTouch = Date.now();
    if (this.config.ringSound !== false) this.chime();
    this.sendNotification("OPENSKY_DOORBELL", { key: this.config.key, seconds: this.config.ringSeconds });
    // already on this page but paused, or showing an error: MMM-pages won't "resume" it
    setTimeout(() => { if (!this.hidden && !this.watching) this.watch(); }, 800);
  },

  // "ding-dong"; no sound file (nobody has to touch the screen first: Electron
  // lets a page play by itself)
  chime() {
    try {
      if (!this.audio) this.audio = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = this.audio, volume = Math.min(1, Math.max(0.0001, Number(this.config.ringVolume) || 0.0001));
      if (ctx.state === "suspended") ctx.resume();
      [[659, 0], [523, 0.55]].forEach(([freq, at]) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain(), t0 = ctx.currentTime + at;
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 1.45);
      });
    } catch (e) { Log.warn(`${this.name}: no chime: ${e}`); }
  },

  watch() {
    this.watching = true;
    this.lastTouch = Date.now();
    this.say("connecting", "Connecting…");
    this.sendSocketNotification("OS_CAM_START", { key: this.config.key });
  },

  leave() {
    if (!this.watching) return;
    this.watching = false;
    this.sendSocketNotification("OS_CAM_STOP", { key: this.config.key });
    this.root.querySelector(".ocm-live").hidden = true;
  },

  async draw(jpeg) {
    const turn = this.turn;
    try {
      const pic = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
      if (this.watching && turn === this.turn) {   // (not one from before a reconnect)
        const c = this.root.querySelector(".ocm-view");
        if (c.width !== pic.width || c.height !== pic.height) { c.width = pic.width; c.height = pic.height; }
        c.getContext("2d").drawImage(pic, 0, 0);
        c.hidden = false;
        this.root.querySelector(".ocm-live").hidden = false;
        this.root.querySelector(".ocm-card").hidden = true;
      }
      pic.close();
    } catch (e) { /* a damaged picture: the next one replaces it */ }
    if (this.watching) this.sendSocketNotification("OS_CAM_SHOWN", { key: this.config.key });
  },

  // an old picture never stays up: it would look like what's outside right now
  clearView() { if (this.root) { const c = this.root.querySelector(".ocm-view"); c.hidden = true; c.width = c.height = 1; } },

  say(state, status, sub = "", button = "") {
    this.turn = (this.turn || 0) + 1;
    const q = (s) => this.root.querySelector(s);
    q(".ocm-card").hidden = false;
    q(".ocm-card").dataset.state = state;
    q(".ocm-status").textContent = status;
    q(".ocm-sub").textContent = sub;
    q(".ocm-btn").textContent = button;
    q(".ocm-btn").hidden = !button;
  }
});
