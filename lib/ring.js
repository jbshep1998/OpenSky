/* OpenSky doorbell ring — a small web address a doorbell system calls when someone rings, so the camera can come up on
 * the screen (UniFi Protect: Alarm Manager → Ring → Webhook). Listens only when a camera has "ring" on.
 *   GET or POST /ring/<token>   (one long random token per camera: secrets.json → cameras.<key>.ringToken)
 * Only home-network callers are answered, and all a call can do is show that camera. Whatever it sends is ignored.
 */
const http = require("http");
const crypto = require("crypto");
const { localAddress } = require("./setup-access.js");

const PORT = 8095, AGAIN_MS = 3000;
const TOKEN = /^[A-Za-z0-9_-]{24,64}$/;
const digest = (t) => crypto.createHash("sha256").update(String(t)).digest();

// cameras(): [{ key, token }] — read on every call, so a changed secrets.json works at once
function listen({ port = PORT, cameras, onRing }) {
  const last = new Map();   // key → when it last rang (a system that sends twice shows once)
  const server = http.createServer((req, res) => {
    req.on("error", () => {});
    req.resume();   // (a POST's details and thumbnail: not needed)
    const answer = (status, body) => { res.writeHead(status, { "Content-Type": "text/plain", "Cache-Control": "no-store" }); res.end(body); };
    const m = /^\/ring\/([A-Za-z0-9_-]{24,64})\/?(\?.*)?$/.exec(req.url || "");
    if (!m || (req.method !== "GET" && req.method !== "POST") || !localAddress(req.socket.remoteAddress)) return answer(404, "Not found");
    const given = digest(m[1]);
    const cam = cameras().find((c) => TOKEN.test(c.token || "") && crypto.timingSafeEqual(digest(c.token), given));
    if (!cam) return answer(404, "Not found");
    answer(200, "OK");
    const now = Date.now();
    if (now - (last.get(cam.key) || 0) < AGAIN_MS) return;
    last.set(cam.key, now);
    onRing(cam.key);
  });
  server.requestTimeout = 10000;
  server.on("error", (e) => console.error(`[OpenSky] doorbell ring: ${e.code === "EADDRINUSE" ? `port ${port} is busy` : e.message}`));
  server.listen(port, "0.0.0.0", () => console.log(`[OpenSky] doorbell ring: listening on port ${port}`));
  return server;
}

module.exports = { listen, PORT, TOKEN };
