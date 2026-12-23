/* MMM-OpenSky-Camera node helper — runs a camera's stream (lib/camera.js) while its page is open, and only then.
 * The address is read here, from secrets.json → cameras.<key>.url; the page only ever gets pictures.
 *   OS_CAM_START {key} → OS_CAM_PICTURE {key, jpeg}… | OS_CAM_RETRY {key} (the picture stopped; trying once more)
 *                        | OS_CAM_ERROR {key, message}
 *   OS_CAM_SHOWN {key}  — the page drew a picture: send the next (the newest one, so a slow screen never falls behind).
 *                         A page that stops answering (closed, reloaded) ends the stream after ABANDONED_MS.
 *   OS_CAM_STOP {key}
 * Doorbell ring (lib/ring.js), for cameras with "ring" on: OS_CAM_HELLO {key, ring, port} → OS_CAM_RING {key}
 */
const NodeHelper = require("node_helper");
const path = require("path");
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));
const camera = require(path.join(global.root_path, "modules", "opensky-lib", "camera.js"));
const ring = require(path.join(global.root_path, "modules", "opensky-lib", "ring.js"));

const ABANDONED_MS = 15 * 1000, RETRY_MS = 1500;

module.exports = NodeHelper.create({
  start() { this.live = null; this.ringers = new Set(); this.server = null; },   // one stream at a time: { key, stop, ready, next, sentAt, retry }

  stop() { this.end(); if (this.server) this.server.close(); },   // MagicMirror is closing

  socketNotificationReceived(n, p) {
    const key = p && typeof p.key === "string" && /^[a-z][a-z0-9-]{0,30}$/.test(p.key) ? p.key : null;
    if (!key) return;
    if (n === "OS_CAM_HELLO") this.hello(key, p);
    else if (n === "OS_CAM_START") this.begin(key);
    else if (this.live && this.live.key === key) {
      if (n === "OS_CAM_STOP") this.end();
      else if (n === "OS_CAM_SHOWN") { this.live.ready = true; this.live.sentAt = 0; this.pass(this.live); }
    }
  },

  hello(key, p) {
    if (p.ring !== true) return this.ringers.delete(key);
    this.ringers.add(key);
    if (this.server) return;
    const port = Number.isInteger(p.port) && p.port > 1023 && p.port < 65536 ? p.port : ring.PORT;
    this.server = ring.listen({
      port,
      cameras: () => [...this.ringers].map((k) => ({ key: k, token: secret(`cameras.${k}.ringToken`) })),
      onRing: (k) => { console.log(`[OpenSky] doorbell ring: "${k}"`); this.sendSocketNotification("OS_CAM_RING", { key: k }); }
    });
    this.server.on("error", () => { this.server = null; });
  },

  begin(key) {
    this.end();
    const address = secret(`cameras.${key}.url`);
    if (!address) return this.sendSocketNotification("OS_CAM_ERROR", { key, message: "This camera has no address yet — add it in phone setup, under Cameras" });
    const live = { key, stop: null, ready: true, next: null, sentAt: 0, retry: null };
    this.live = live;
    const run = () => {
      live.stop = camera.watch(address, {
        onPicture: (jpeg) => {
          if (this.live !== live) return;
          if (live.sentAt && Date.now() - live.sentAt > ABANDONED_MS) { console.log("[OpenSky] camera: the page is gone, stream stopped"); return this.end(); }
          live.next = jpeg;
          this.pass(live);
        },
        onEnd: (reason, seen) => {
          if (this.live !== live) return;
          console.log(`[OpenSky] camera "${key}": stream ended (${reason})`);
          if (seen) {   // it worked a moment ago (a Wi-Fi hiccup, the camera restarted)
            live.next = null;   // (never an old picture after "Reconnecting…")
            this.sendSocketNotification("OS_CAM_RETRY", { key });
            live.retry = setTimeout(run, RETRY_MS);
            return;
          }
          this.live = null;
          this.sendSocketNotification("OS_CAM_ERROR", { key, message: camera.REASONS[reason] });
        }
      });
    };
    run();
  },

  pass(live) {
    if (!live.ready || !live.next) return;
    const jpeg = live.next;
    live.next = null; live.ready = false; live.sentAt = Date.now();
    this.sendSocketNotification("OS_CAM_PICTURE", { key: live.key, jpeg });
  },

  end() {
    const live = this.live;
    this.live = null;
    if (!live) return;
    clearTimeout(live.retry);
    if (live.stop) live.stop();
  }
});
