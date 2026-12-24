// Unit test for the Browser page's rules: the address box (lib/client/browser-address.js), the public-address check,
// the ad list, the filtering proxy (lib/browser-guard.js, over real sockets) and the bookmarks (lib/bookmarks.js).
// Run: node tools/test-browser.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");

const toAddress = require("../lib/client/browser-address.js").toAddress;
const guard = require("../lib/browser-guard.js");
const bookmarks = require("../lib/bookmarks.js");

let pass = 0, fail = 0;
const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
const SEARCH = "https://duckduckgo.com/?q=";

/* ---------------- the address box ---------------- */
ok("1a a bare domain becomes https", toAddress("allrecipes.com") === "https://allrecipes.com", toAddress("allrecipes.com"));
ok("1b a domain with a path and a port is kept", toAddress("www.bbc.co.uk/food") === "https://www.bbc.co.uk/food" && toAddress("example.org:8443/a?b=1#c") === "https://example.org:8443/a?b=1#c", [toAddress("www.bbc.co.uk/food"), toAddress("example.org:8443/a?b=1#c")]);
ok("1c http:// is upgraded to https://", toAddress("http://recipes.test/soup") === "https://recipes.test/soup" && toAddress("HTTP://Example.com") === "https://Example.com", [toAddress("http://recipes.test/soup"), toAddress("HTTP://Example.com")]);
ok("1d an https:// address is kept as it is", toAddress("https://a.test/x y".replace(" ", "%20")) === "https://a.test/x%20y");
ok("1e file: becomes a search", toAddress("file:///etc/passwd") === SEARCH + encodeURIComponent("file:///etc/passwd"), toAddress("file:///etc/passwd"));
ok("1f javascript: becomes a search", toAddress("javascript:alert(1)") === SEARCH + encodeURIComponent("javascript:alert(1)"), toAddress("javascript:alert(1)"));
ok("1g a word becomes a search", toAddress("chicken soup") === SEARCH + "chicken%20soup", toAddress("chicken soup"));
ok("1h a single word with no dot becomes a search", toAddress("recipes") === SEARCH + "recipes", toAddress("recipes"));
ok("1i a sentence with a full stop becomes a search", toAddress("best pie. really") === SEARCH + encodeURIComponent("best pie. really"), toAddress("best pie. really"));
ok("1j an empty box does nothing", toAddress("   ") === null && toAddress("") === null && toAddress(undefined) === null);
ok("1k surrounding spaces are ignored", toAddress("  allrecipes.com  ") === "https://allrecipes.com");

/* ---------------- which addresses are public ---------------- */
const fakeHome = guard.homeNetworks({
  eth0: [{ address: "192.168.50.7", family: "IPv4", internal: false }, { address: "8.8.4.4", family: "IPv4", internal: false }],
  wlan0: [{ address: "2606:4700:abcd:1234::10", family: "IPv6", internal: false }],
  lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }]
});
const notPublic = ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "172.31.255.255", "169.254.10.10", "100.64.0.1", "0.0.0.0",
  "::1", "fe80::1", "fc00::1", "fd12::1", "::ffff:192.168.1.1", "2002::1", "2001:db8::5", "::"];
const publicIps = ["8.8.8.8", "1.1.1.1", "2606:4700::1111"];
ok("2a private, loopback, link-local and special addresses are not public", notPublic.every((ip) => guard.isPublicAddress(ip, fakeHome) === false),
  notPublic.filter((ip) => guard.isPublicAddress(ip, fakeHome) !== false));
ok("2b ordinary internet addresses are public", publicIps.every((ip) => guard.isPublicAddress(ip, fakeHome) === true), publicIps.filter((ip) => guard.isPublicAddress(ip, fakeHome) !== true));
ok("2c this Pi's own IPv4 is not public", guard.isPublicAddress("8.8.4.4", fakeHome) === false);
ok("2d an address in the Pi's own IPv6 /64 is not public", guard.isPublicAddress("2606:4700:abcd:1234::99", fakeHome) === false);
ok("2e the rest of that IPv6 range (another /64) is public", guard.isPublicAddress("2606:4700:abcd:1235::99", fakeHome) === true);
ok("2f not an address → not public", guard.isPublicAddress("example.com", fakeHome) === false);

/* ---------------- the ad list ---------------- */
const sample = "# comment line\n127.0.0.1 localhost\n0.0.0.0 0.0.0.0\n0.0.0.0 ads.example.net # an ad\n0.0.0.0\ttracker.bad.org\n0.0.0.0 Mixed.Case.Example\nnot a line\n";
const parsed = guard.parseHosts(sample);
ok("3a parseHosts keeps the blocked names only (lowercased)", JSON.stringify(parsed) === JSON.stringify(["ads.example.net", "tracker.bad.org", "mixed.case.example"]), parsed);
const ads = guard.createAdList();
ads.add(parsed);
ok("3b a blocked name is blocked", ads.has("ads.example.net") === true && ads.has("ADS.example.net") === true);
ok("3c subdomains of a blocked name are blocked", ads.has("img.ads.example.net") === true && ads.has("a.b.tracker.bad.org") === true);
ok("3d the parent domain and look-alike names are not blocked", ads.has("example.net") === false && ads.has("notads.example.net") === false && ads.has("bad.org") === false);
ok("3e a trailing dot is handled", ads.has("ads.example.net.") === true);
ok("3f built-in ad networks are blocked without the full list", guard.createAdList().has("ad.doubleclick.net") === true && guard.createAdList().has("doubleclick.net") === true);
ok("3g allrecipes.com is not an ad host", guard.createAdList().has("allrecipes.com") === false);

/* ---------------- the filtering proxy, over real sockets ---------------- */
function connectTo(port, target) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: "127.0.0.1", port });
    let buf = "";
    s.on("error", reject);
    s.on("data", function onData(d) {
      buf += d.toString("latin1");
      const end = buf.indexOf("\r\n\r\n");
      if (end !== -1) { s.removeListener("data", onData); resolve({ status: buf.slice(0, buf.indexOf("\r\n")), socket: s, rest: buf.slice(end + 4) }); }
    });
    s.on("end", () => { if (buf.indexOf("\r\n\r\n") === -1) resolve({ status: buf.split("\r\n")[0] || "(closed)", socket: s, rest: "" }); });
    s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  });
}

(async () => {
  // the lookup is injected: no real DNS
  const answers = {
    "private.test": [{ address: "10.0.0.5", family: 4 }],
    "home.test": [{ address: "192.168.1.1", family: 4 }],
    "mixed.test": [{ address: "8.8.8.8", family: 4 }, { address: "192.168.1.1", family: 4 }],
    "localhost": [{ address: "127.0.0.1", family: 4 }],
    "empty.test": []
  };
  const lookup = async (host) => { if (answers[host]) return answers[host]; const e = new Error("ENOTFOUND"); e.code = "ENOTFOUND"; throw e; };

  // a fake recipe site on this machine: the only thing a test host may reach
  const echo = net.createServer((s) => s.on("data", (d) => s.write(d)).on("error", () => {}));
  await new Promise((r) => echo.listen(0, "127.0.0.1", r));
  const echoPort = echo.address().port;

  const proxy = guard.createProxy({ ads: guard.createAdList(), lookup, testHosts: new Map([["recipes.test", { address: "127.0.0.1", port: echoPort }]]) });
  const port = await proxy.listen();
  const refused = async (target, status = "HTTP/1.1 403") => {
    const r = await connectTo(port, target);
    r.socket.destroy();
    return r.status.startsWith(status);
  };
  const extra = [];

  // plain http never leaves: a GET is answered 403 by the proxy itself
  const plain = await new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    let buf = "";
    s.on("data", (d) => { buf += d; });
    s.on("close", () => resolve(buf.split("\r\n")[0]));
    s.on("error", () => resolve("error"));
    s.write("GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n");
  });
  ok("4a plain http is refused (403, never leaves)", /^HTTP\/1\.1 403/.test(plain), plain);
  ok("4b port 80 is refused", await refused("example.com:80"), await connectTo(port, "example.com:80").then((r) => (r.socket.destroy(), r.status)));
  ok("4c localhost:443 is refused (a loopback name)", await refused("localhost:443") && proxy.why("localhost") === "private", proxy.why("localhost"));
  ok("4d a literal loopback address is refused", await refused("127.0.0.1:443") && proxy.why("127.0.0.1") === "private");
  ok("4e a literal IPv6 loopback is refused", await refused("[::1]:443"));
  ok("4f a name whose lookup gives a home address (10.x) is refused", await refused("private.test:443") && proxy.why("private.test") === "private", proxy.why("private.test"));
  ok("4g a name that resolves to a router address (192.168.x) is refused", await refused("home.test:443") && proxy.why("home.test") === "private");
  ok("4h mixed public + private answers are refused", await refused("mixed.test:443") && proxy.why("mixed.test") === "private", proxy.why("mixed.test"));
  ok("4i a name that doesn't resolve is refused", await refused("empty.test:443") && proxy.why("empty.test") === "unreachable", proxy.why("empty.test"));
  ok("4j an ad host is refused", await refused("doubleclick.net:443") && proxy.why("doubleclick.net") === "ad");
  ok("4k a subdomain of an ad host is refused", await refused("x.y.doubleclick.net:443") && proxy.why("x.y.doubleclick.net") === "ad");
  const t = await connectTo(port, "recipes.test:443");
  ok("4l a test host (the only way to reach loopback) tunnels", t.status === "HTTP/1.1 200 Connection Established", t.status);
  if (t.status === "HTTP/1.1 200 Connection Established") {
    const echoed = await new Promise((resolve) => {
      let got = "";
      t.socket.on("data", (d) => { got += d; if (got.includes("ping")) resolve(got); });
      t.socket.write("ping");
      setTimeout(() => resolve(got), 2000);
    });
    ok("4m the tunnel carries bytes both ways", echoed.includes("ping"), echoed);
  } else ok("4m the tunnel carries bytes both ways", false, "no tunnel");
  t.socket.destroy();
  // refusal note for the message on the screen is remembered and cleared on success
  ok("4n a refused name's reason is remembered (lowercased lookup)", proxy.why("LOCALHOST") === "private");
  proxy.close();
  echo.close();

  // a malformed CONNECT (no port, path, junk) is refused as well
  const proxy2 = guard.createProxy({ ads: guard.createAdList(), lookup });
  const port2 = await proxy2.listen();
  const r2 = await connectTo(port2, "recipes.test");
  ok("4o a CONNECT without a port is refused", r2.status.startsWith("HTTP/1.1 403"), r2.status);
  r2.socket.destroy();
  proxy2.close();

  /* ---------------- bookmarks ---------------- */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-bm-"));
  const file = path.join(dir, "bookmarks.json");
  process.env.OPENSKY_BOOKMARKS = file;
  ok("5a no file yet → an empty list", JSON.stringify(bookmarks.list()) === "[]");
  const a = bookmarks.add("https://allrecipes.com/", "  Allrecipes   \n  ");
  ok("5b add saves a bookmark with a tidy title", a.length === 1 && a[0].title === "Allrecipes" && a[0].url === "https://allrecipes.com/", a);
  ok("5c the file holds it (survives a restart)", (() => { try { return JSON.parse(fs.readFileSync(file, "utf8")).bookmarks.length === 1; } catch (e) { return false; } })());
  const dup = bookmarks.add("https://allrecipes.com/", "Again");
  ok("5d the same address twice is saved once", dup.length === 1 && dup[0].title === "Allrecipes", dup);
  const b2 = bookmarks.add("https://www.bbc.co.uk/food", "");
  ok("5e the newest bookmark comes first; no title → the site's name", b2[0].url === "https://www.bbc.co.uk/food" && b2[0].title === "www.bbc.co.uk", b2.map((b) => b.title));
  ok("5f http:// addresses are rejected (not saved)", bookmarks.add("http://insecure.test/", "x").length === 2);
  ok("5g other schemes and junk are rejected", bookmarks.add("javascript:alert(1)", "x").length === 2 && bookmarks.add("file:///etc/passwd", "x").length === 2 && bookmarks.add("not a url", "x").length === 2);
  ok("5h an address over 2000 characters is rejected", bookmarks.add("https://a.test/" + "x".repeat(2000), "x").length === 2);
  const rm = bookmarks.remove("https://allrecipes.com/");
  ok("5i remove deletes it (and the file agrees)", rm.length === 1 && rm[0].url === "https://www.bbc.co.uk/food" && JSON.parse(fs.readFileSync(file, "utf8")).bookmarks.length === 1);
  ok("5j removing one that isn't there changes nothing", bookmarks.remove("https://nope.test/").length === 1);
  // invalid entries already in the file are skipped on reading
  fs.writeFileSync(file, JSON.stringify({ version: 1, bookmarks: [{ url: "http://old.test/" }, { url: "https://ok.test/", title: "OK" }, "junk", null] }));
  const mixed = bookmarks.list();
  ok("5k bad entries in the file are skipped when read", mixed.length === 1 && mixed[0].url === "https://ok.test/", mixed);
  // a damaged file is set aside, never written over
  fs.writeFileSync(file, "{ this is not json");
  const damaged = bookmarks.list();
  const left = fs.readdirSync(dir);
  ok("5l a damaged file gives an empty list and is set aside, not overwritten", damaged.length === 0 && !fs.existsSync(file) && left.some((f) => f.startsWith("bookmarks.json.damaged-")), left);
  const after = bookmarks.add("https://fresh.test/", "Fresh");
  ok("5m after a damaged file, adding works again", after.length === 1 && after[0].url === "https://fresh.test/");
  // the list is capped
  for (let i = 0; i < 205; i++) bookmarks.add(`https://site${i}.test/`, `S${i}`);
  ok("5n no more than 200 bookmarks", bookmarks.list().length === 200, bookmarks.list().length);

  /* ---------------- the ad switch (ads are let through unless it is on) ---------------- */
  const adFile = path.join(dir, "ads.bookmarks.json");
  process.env.OPENSKY_BOOKMARKS = adFile;
  const savedAdFlag = () => { try { return JSON.parse(fs.readFileSync(adFile, "utf8")).adBlock; } catch (e) { return undefined; } };
  ok("6a no file yet → adBlock is false (ads are allowed by default)", bookmarks.adBlock() === false);
  fs.writeFileSync(adFile, JSON.stringify({ version: 1, bookmarks: [{ url: "https://allrecipes.com/", title: "Allrecipes" }] }));
  ok("6b a file with bookmarks but no adBlock setting → adBlock is false", bookmarks.adBlock() === false);
  const on = bookmarks.setAdBlock(true);
  ok("6c setAdBlock(true) returns true, adBlock() is true and the file holds adBlock true", on === true && bookmarks.adBlock() === true && savedAdFlag() === true, { on, saved: savedAdFlag() });
  ok("6d the bookmarks are kept when the switch is set", bookmarks.list().length === 1 && bookmarks.list()[0].url === "https://allrecipes.com/");
  bookmarks.add("https://www.bbc.co.uk/food", "BBC Food");
  ok("6e adBlock survives adding a bookmark", bookmarks.adBlock() === true && savedAdFlag() === true && bookmarks.list().length === 2);
  bookmarks.remove("https://allrecipes.com/");
  ok("6f adBlock survives removing a bookmark", bookmarks.adBlock() === true && savedAdFlag() === true && bookmarks.list().length === 1);
  ok("6g setAdBlock(false) turns it back off and the file agrees", bookmarks.setAdBlock(false) === false && bookmarks.adBlock() === false && savedAdFlag() === false);
  ok("6h only a real true counts as on", bookmarks.setAdBlock("yes") === false && bookmarks.adBlock() === false && bookmarks.setAdBlock(1) === false);
  ok("6i the switch's change does not drop the bookmarks", bookmarks.list().length === 1 && bookmarks.list()[0].url === "https://www.bbc.co.uk/food");

  // createAdList: when ads are allowed (enabled = false), nothing is blocked
  const allowed = guard.createAdList();
  allowed.add(parsed);
  allowed.enabled = false;
  ok("6j with ads allowed, the built-in ad networks are not blocked (has() is false)", allowed.has("doubleclick.net") === false && allowed.has("ad.doubleclick.net") === false && allowed.has("rubiconproject.com") === false);
  ok("6k with ads allowed, names from the full list are not blocked either", allowed.has("ads.example.net") === false && allowed.has("tracker.bad.org") === false);
  allowed.enabled = true;
  ok("6l turned back on, the same list blocks again", allowed.has("doubleclick.net") === true && allowed.has("ads.example.net") === true);

  // the proxy with ads allowed: an ad name is not refused as an ad
  const allowedProxy = guard.createProxy({ ads: Object.assign(guard.createAdList(), { enabled: false }), lookup });
  const allowedPort = await allowedProxy.listen();
  const tryAd = await connectTo(allowedPort, "doubleclick.net:443");
  tryAd.socket.destroy();
  ok("6m with ads allowed, the proxy does not refuse an ad name as an ad", allowedProxy.why("doubleclick.net") !== "ad", allowedProxy.why("doubleclick.net"));
  allowedProxy.close();

  // the user agent: Electron's and the app's names are removed, the browser's own parts stay
  const ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) magicmirror/2.31.0 Chrome/120.0.6099.109 Electron/28.1.0 Safari/537.36";
  const plainUa = guard.plainUserAgent(ua);
  ok("7a plainUserAgent keeps Mozilla, AppleWebKit, Chrome and Safari", /Mozilla\/5\.0/.test(plainUa) && /AppleWebKit\/537\.36/.test(plainUa) && /Chrome\/120\.0\.6099\.109/.test(plainUa) && /Safari\/537\.36/.test(plainUa), plainUa);
  ok("7b plainUserAgent drops magicmirror/x and Electron/x", !/magicmirror/i.test(plainUa) && !/Electron\//.test(plainUa), plainUa);
  ok("7c the result is the browser's own user agent", plainUa === "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.109 Safari/537.36", plainUa);
  const plainChrome = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.109 Safari/537.36";
  ok("7d a user agent with nothing to remove is unchanged", guard.plainUserAgent(plainChrome) === plainChrome);

  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("TEST ERROR:", e); console.log(`SUMMARY pass=${pass} fail=${fail + 1}`); process.exit(1); });
