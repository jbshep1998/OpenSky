// A stand-in RTSP camera for the tests: ffmpeg draws a test picture and sends it to this small server, which hands it to
// whoever plays rtsp(s)://127.0.0.1:<port>/<token>. With { tls: true } it's rtsps with a self-made certificate, like
// UniFi Protect's. Only the right token gets video ("404 Not Found" otherwise; "?enableSrtp" is refused, so a test
// notices if it wasn't taken off).
const net = require("net"), tls = require("tls"), dgram = require("dgram"), fs = require("fs"), os = require("os"), path = require("path");
const { spawn, execFileSync } = require("child_process");

module.exports = async function camera({ port, token, secure = false, codec = "libx264", size = "1200x1600" }) {
  const players = new Set(), seen = { plays: 0 };
  const udp = dgram.createSocket("udp4");
  await new Promise((r) => udp.bind(0, "127.0.0.1", r));
  udp.on("message", (rtp) => {
    const head = Buffer.from([0x24, 0, rtp.length >> 8, rtp.length & 255]);
    for (const s of players) s.write(Buffer.concat([head, rtp]));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cam-")), sdpFile = path.join(dir, "cam.sdp");
  const source = spawn("ffmpeg", ["-loglevel", "error", "-re", "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=15`, "-c:v", codec, "-preset", "ultrafast",
    "-pix_fmt", "yuv420p", "-g", "15", "-sdp_file", sdpFile, "-f", "rtp", `rtp://127.0.0.1:${udp.address().port}?pkt_size=1200`], { stdio: "ignore" });
  for (let i = 0; i < 100 && !(fs.existsSync(sdpFile) && /a=fmtp/.test(fs.readFileSync(sdpFile, "utf8"))); i++) await new Promise((r) => setTimeout(r, 100));
  const sdp = fs.readFileSync(sdpFile, "utf8").replace(/^SDP:\s*/, "").replace(/m=video \d+/, "m=video 0").trim() + "\r\na=control:track0\r\n";

  const serve = (s) => {
    let text = "";
    s.on("error", () => {});
    s.on("close", () => players.delete(s));
    s.on("data", (d) => {
      text += d.toString("latin1");
      for (let end; (end = text.indexOf("\r\n\r\n")) >= 0;) {
        const req = text.slice(0, end); text = text.slice(end + 4);
        const m = req.match(/([A-Z_]+) (\S+) RTSP\/1\.0/);
        if (!m) continue;
        const [, verb, url] = m, seq = (req.match(/CSeq: *(\d+)/i) || [])[1];
        const reply = (status, headers = "", body = "") => s.write(`RTSP/1.0 ${status}\r\nCSeq: ${seq}\r\n${headers}${body ? `Content-Length: ${Buffer.byteLength(body)}\r\n` : ""}\r\n${body}`);
        if (verb === "OPTIONS") reply("200 OK", "Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN, GET_PARAMETER\r\n");
        else if (!url.includes(`/${token}`) || /enableSrtp/i.test(url)) reply("404 Not Found");
        else if (verb === "DESCRIBE") reply("200 OK", `Content-Type: application/sdp\r\nContent-Base: ${url}/\r\n`, sdp);
        else if (verb === "SETUP") reply("200 OK", "Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\nSession: 1\r\n");
        else if (verb === "PLAY") { reply("200 OK", "Session: 1\r\n"); seen.plays++; players.add(s); }
        else { reply("200 OK", "Session: 1\r\n"); if (verb === "TEARDOWN") players.delete(s); }
      }
    });
  };
  let server;
  if (secure) {
    const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=camera", "-keyout", key, "-out", cert], { stdio: "ignore" });
    server = tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, serve);
    server.on("tlsClientError", () => {});
  } else server = net.createServer(serve);
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return {
    seen, port: server.address().port,
    watching: () => players.size,
    hangUp: () => { for (const s of players) s.destroy(); },
    close: () => { source.kill("SIGKILL"); udp.close(); for (const s of players) s.destroy(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  };
};
