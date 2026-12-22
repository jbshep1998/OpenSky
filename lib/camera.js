/* OpenSky cameras (server side only): live video from an RTSP camera (a doorbell, UniFi Protect, Reolink…), through ffmpeg.
 *
 * The screen can't play RTSP itself, so while a camera page is open ffmpeg turns the stream into JPEG pictures
 * (any codec the camera uses: H.264, H.265…, no sound). Nothing runs when no one is watching.
 *   - The address lives in secrets.json → cameras.<key>.url: it usually holds a password or a private token, so it
 *     never reaches the page or the log (ffmpeg's own messages repeat it: they are only sorted into reasons here).
 *   - UniFi Protect hands out rtsps://…:7441/<token>?enableSrtp. ffmpeg doesn't need that extra layer inside the
 *     already encrypted connection, so "enableSrtp" is taken off. Its certificate is self-made: ffmpeg accepts it.
 * OPENSKY_FFMPEG = another ffmpeg (tests).
 */
const { spawn } = require("child_process");

const FIRST_PICTURE_MS = 20 * 1000;   // a camera sends a full picture every few seconds; give it time
const STALLED_MS = 12 * 1000;
const FPS = 12, MAX_W = 1600, MAX_H = 1080;
const MAX_PICTURE = 8 * 1024 * 1024;
const EOI = Buffer.from([0xff, 0xd9]);

const REASONS = {
  noffmpeg: "This screen needs a small program for cameras. On the Pi, run: sudo apt install ffmpeg",
  address: "The camera's address starts with rtsp:// or rtsps://",
  login: "The camera refused the sign-in — check the user name and password in its address",
  missing: "The camera doesn't know this address — copy it again from the camera's app",
  offline: "Couldn't reach the camera. Is it switched on and on the same network?",
  failed: "The camera's video couldn't be shown — check its address"
};

/** A typed address → the one ffmpeg gets, or null when it isn't an RTSP address. */
function cleanAddress(v) {
  const s = String(v == null ? "" : v).trim();
  if (!/^rtsps?:\/\/[^\s/?#]+\S*$/i.test(s) || s.length > 1000) return null;
  const [base, query] = [s.split("?")[0], s.split("?").slice(1).join("?")];
  const rest = query.split("&").filter((p) => p && !/^enableSrtp(=|$)/i.test(p)).join("&");
  return rest ? `${base}?${rest}` : base;
}

function ffmpegArgs(url, once) {
  const fit = `scale=w='min(${MAX_W},iw)':h='min(${MAX_H},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
  return ["-hide_banner", "-nostdin", "-loglevel", "error",
    // TCP: no lost packets (grey smears) on Wi-Fi, and no ports to open; the camera's sound isn't asked for
    "-rtsp_transport", "tcp", "-allowed_media_types", "video", "-timeout", "10000000",
    "-fflags", "nobuffer", "-flags", "low_delay", "-analyzeduration", "500000",
    "-i", url, "-map", "0:v:0", "-an", "-vf", once ? fit : `fps=${FPS},${fit}`, ...(once ? ["-frames:v", "1"] : []),
    "-c:v", "mjpeg", "-q:v", "5", "-f", "image2pipe", "pipe:1"];
}

// ffmpeg's messages → one of REASONS (the messages themselves hold the address: never pass them on)
function reasonFrom(messages) {
  const text = String(messages).replace(/rtsps?:\/\/\S+/gi, "");   // (a token may contain "404")
  if (/\b40[13]\b|Unauthorized|Forbidden/i.test(text)) return "login";
  if (/\b404\b|Not Found/i.test(text)) return "missing";
  if (/refused|No route|unreachable|timed out|resolve|not known|Input\/output error|reset by peer/i.test(text)) return "offline";
  return "failed";
}

/** Cuts ffmpeg's output into whole JPEG pictures. */
function pictureCutter(onPicture) {
  let buf = Buffer.alloc(0), from = 0;
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (let i; (i = buf.indexOf(EOI, from)) >= 0; from = 0) {
      onPicture(buf.subarray(0, i + 2));
      buf = buf.subarray(i + 2);
    }
    from = Math.max(0, buf.length - 1);   // (the end mark may be split over two chunks)
    if (buf.length > MAX_PICTURE) { buf = Buffer.alloc(0); from = 0; }
  };
}

/**
 * Start watching. onPicture(jpeg) for every picture; onEnd(reason, seen) once if it stops by itself (reason = a key of
 * REASONS, seen = whether there was a picture). Returns stop().
 */
function watch(address, { onPicture, onEnd, once = false }) {
  const url = cleanAddress(address);
  let done = false, seen = false, messages = "", timer = null, child = null;
  const kill = () => {
    if (!child || child.exitCode !== null || child.signalCode) return;
    child.kill("SIGTERM");
    const c = child;
    setTimeout(() => { if (c.exitCode === null && !c.signalCode) c.kill("SIGKILL"); }, 2000).unref();
  };
  const finish = (reason) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    kill();
    if (reason) onEnd(reason, seen);
  };
  const wait = (ms) => { clearTimeout(timer); timer = setTimeout(() => finish("offline"), ms); };
  if (!url) { setImmediate(() => finish("address")); return () => finish(null); }

  child = spawn(process.env.OPENSKY_FFMPEG || "ffmpeg", ffmpegArgs(url, once), { stdio: ["ignore", "pipe", "pipe"] });
  wait(FIRST_PICTURE_MS);
  const cut = pictureCutter((jpeg) => { if (done) return; seen = true; wait(STALLED_MS); onPicture(jpeg); });
  child.stdout.on("data", (d) => { if (!done) cut(d); });
  child.stderr.on("data", (d) => { messages = (messages + d).slice(-4000); });
  child.on("error", (e) => finish(e.code === "ENOENT" ? "noffmpeg" : "failed"));
  child.on("close", () => finish(reasonFrom(messages)));
  return () => finish(null);
}

/** One picture (phone setup's "Test"): resolves a JPEG, or rejects with a plain message. */
function snapshot(address) {
  return new Promise((resolve, reject) => {
    const stop = watch(address, {
      once: true,
      onPicture: (jpeg) => { resolve(Buffer.from(jpeg)); stop(); },
      onEnd: (reason) => reject(new Error(REASONS[reason]))
    });
  });
}

module.exports = { cleanAddress, watch, snapshot, pictureCutter, reasonFrom, REASONS };
