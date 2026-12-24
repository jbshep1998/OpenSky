// Unit test for config/config.js (the settings → MagicMirror config builder): every setting reaches the right
// module, private things never appear in the built config (which MagicMirror serves to the network).
const fs = require("fs"), os = require("os"), path = require("path");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cfg-"));
let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };

function build(settings, secrets = {}) {
  fs.writeFileSync(path.join(tmp, "opensky.json"), JSON.stringify(settings));
  fs.writeFileSync(path.join(tmp, "secrets.json"), JSON.stringify(secrets));
  process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
  process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
  global.root_path = path.join(__dirname, "..");
  const src = fs.readFileSync(path.join(__dirname, "..", "config", "config.js"), "utf8");
  const m = { exports: {} };
  new Function("module", "exports", "require", "__dirname", src)(m, m.exports, require, path.join(__dirname, "..", "config"));
  return m.exports;
}
const mod = (c, name) => c.modules.find((m) => m.module === name);
const errs = []; const origErr = console.error; console.error = (...a) => errs.push(a.join(" "));

const c = build({
  family: { name: "The Testers" }, locale: { timeFormat: 24, units: "metric", locale: "en-GB" },
  profiles: [{ name: "Mom", color: "pink" }, { name: " Zoe ", color: "#3b82f6" }, { name: "mom" }, { name: "Pic", photo: "data:image/jpeg;base64,AAAA" }, { name: "Bad", photo: "javascript:alert(1)" }, { name: "" }],
  pages: ["home", "calendar", "lists", "smarthome", "money", "wordgame", "timer", "nope"],
  calendar: { holidays: "GB", holidaysRegion: "GB-SCT", sources: [
    { name: "Family", type: "local", color: "blue" }, { name: "Shared", type: "caldav", color: "green" },
    { name: "Work", type: "google", calendarId: "primary" }, { name: "Club", type: "google", calendarId: "c@group.calendar.google.com", readOnly: true },
    { name: "Mom", profiles: ["mom", "Zoe", "Nobody"], colorFromProfile: true, color: "red" }, { name: "ZoeCal", profiles: ["zoe"], colorFromProfile: true, color: "red" }, { name: "ZoeOwn", profiles: ["zoe"], color: "red" }, { name: "Holidays", url: "https://x/evil.ics" }], service: { port: 5099 } },
  lists: { lists: [{ name: "Shopping", provider: "homeassistant", entity: "todo.shopping" }, { name: "Chores", profiles: ["Zoe"] }], columns: 3 },
  pickup: { trashDay: "monday", url: "secret" },
  embeds: { smarthome: { title: "Smart Home", url: "http://ha.local:8123" }, money: { title: "Money" } },
  wordgame: { source: "opensky", extraWords: ["emoji"] }, look: { accent: "teal" }, keyboard: { enabled: false }, header: {}
}, { embeds: { money: { url: "http://192.168.1.9/private", pin: "246810" } }, calendar: { sources: { Mom: "https://calendar.google.com/private-xyz/basic.ics" } } });
console.error = origErr;

const cals = mod(c, "MMM-OpenSky-Calendars").config.sources;
const byName = (n) => cals.find((s) => s.name === n);
ok("1 CalDAV source → the local calendar service on the chosen port", byName("Shared").url === "http://127.0.0.1:5099/Shared/calendar.ics");
ok("2 Google sources keep their calendarId; read-only kept", byName("Work").calendarId === "primary" && byName("Club").readOnly === true);
ok("3 holidays by country (+ region), no US Google feed; a user calendar can't take the name Holidays",
  byName("Holidays").type === "holidays" && byName("Holidays").country === "GB" && byName("Holidays").region === "GB-SCT" && cals.filter((s) => s.name === "Holidays").length === 1);
ok("4 a private pickup link → a pickup-role source with no url in the config", byName("Pickup").role === "pickup" && byName("Pickup").url === null);
const ed = mod(c, "MMM-OpenSky-EventEditor").config;
ok("5 editable: on-screen, CalDAV, Google (not the read-only one, not links); service port", JSON.stringify(ed.editable.map((e) => e.name)) === '["Family","Shared","Work"]' && ed.servicePort === 5099, ed.editable);
ok("6 lists: Home Assistant entity passed on; Lists page columns", mod(c, "MMM-OpenSky-Lists").config.lists[0].entity === "todo.shopping" && mod(c, "MMM-OpenSky-ListsPage").config.columns === 3);
const hdr = mod(c, "MMM-OpenSky-Header").config;
ok("8 profiles: trimmed, blank and repeated names dropped; the top bar gets name + color",
  JSON.stringify(hdr.profiles.slice(0, 2)) === '[{"name":"Mom","color":"pink"},{"name":"Zoe","color":"#3b82f6"}]', hdr.profiles);
ok("8b profile photos: an image data URL is kept, anything else dropped",
  hdr.profiles.length === 4 && hdr.profiles[2].photo === "data:image/jpeg;base64,AAAA" && !("photo" in hdr.profiles[3]), hdr.profiles);
ok("9 calendars and lists link to profiles by name (any case); unknown names dropped; unlinked → []",
  JSON.stringify(byName("Mom").profiles) === '["Mom","Zoe"]' && byName("Family").profiles.length === 0
  && JSON.stringify(mod(c, "MMM-OpenSky-Lists").config.lists[1].profiles) === '["Zoe"]', byName("Mom").profiles);
const ec = mod(c, "MMM-OpenSky-Home").config.eventColors;
ok("10 a calendar for one person can take their color (colorFromProfile), also over a per-calendar color; for two people, or without the flag, it keeps its own",
  byName("ZoeCal").color === "#3b82f6" && ec.calendars.ZoeCal === "#3b82f6" && byName("ZoeOwn").color === "red" && !("ZoeOwn" in ec.calendars) && byName("Mom").color === "red" && !("Mom" in ec.calendars),
  { zoe: byName("ZoeCal").color, own: byName("ZoeOwn").color, mom: byName("Mom").color, ec });
const pages = mod(c, "MMM-pages").config.modules;
ok("7 pages in order; embed pages told apart by class; an unknown page skipped with a message",
  JSON.stringify(pages) === JSON.stringify([["MMM-OpenSky-Home"], ["MMM-CalendarExt3", "MMM-OpenSky-Calendar"], ["MMM-OpenSky-ListsPage"], ["opensky-embed-smarthome"], ["opensky-embed-money"], ["MMM-OpenSky-WordGame"], ["MMM-OpenSky-Timer"]]) && errs.some((e) => /unknown page "nope"/.test(e)), pages);
const money = c.modules.find((m) => m.classes === "opensky-embed-money").config;
ok("8 a PIN page: locked, PIN length only, no address", money.locked === true && money.pinLength === 6 && money.url === null);
ok("9 word game source + extra words; accent; keyboard off; 24 h / metric", mod(c, "MMM-OpenSky-WordGame").config.source === "opensky" && mod(c, "MMM-OpenSky-WordGame").config.extraWords[0] === "emoji" &&
  mod(c, "MMM-OpenSky-Sidebar").config.accent === "teal" && !mod(c, "MMM-OpenSky-Keyboard") && c.timeFormat === 24 && c.units === "metric");
ok("10 header countdown follows the country's holiday calendar", mod(c, "MMM-OpenSky-Header").config.countdown.holidays === "calendar");
const served = JSON.stringify(c);
ok("11 nothing private in the built config (served to the network)", !/private|246810|192\.168\.1\.9|xyz/.test(served));
ok("12 security basics: localhost only, webview on", c.address === "localhost" && c.ipWhitelist.includes("127.0.0.1") && c.electronOptions.webPreferences.webviewTag === true);
const d = build({});
ok("13 empty settings → a working default (home + timer, no crash)", JSON.stringify(mod(d, "MMM-pages").config.modules) === JSON.stringify([["MMM-OpenSky-Home"], ["MMM-OpenSky-Timer"]]));
ok("13c Calendar page view: month by default, agenda when chosen", mod(c, "MMM-OpenSky-Calendar").config.view === "month" && mod(build({ pages: ["calendar"], calendar: { view: "agenda", sources: [{ name: "F", type: "local" }] } }), "MMM-OpenSky-Calendar").config.view === "agenda");
ok("13d photo frame: 10 min by default, as set, off without photos", mod(d, "MMM-OpenSky-Sidebar").config.frameMinutes === 10 && mod(build({ photos: { frameMinutes: 0 } }), "MMM-OpenSky-Sidebar").config.frameMinutes === 0 && mod(build({ photos: { frameMinutes: 30, enabled: false } }), "MMM-OpenSky-Sidebar").config.frameMinutes === 0);
ok("13d2 photos from Dropbox: the provider reaches the Home photo card; the folder stays the default", mod(build({ photos: { provider: "dropbox" } }), "MMM-OpenSky-Home").config.photos.provider === "dropbox" && mod(build({ photos: { provider: "dropbox" } }), "MMM-OpenSky-Home").config.photos.enabled === true && mod(d, "MMM-OpenSky-Home").config.photos.provider === "folder");
ok("13e meals: page config (slots filtered, list), dinner on Home unless turned off", (() => { const m = build({ pages: ["home", "meals"], meals: { slots: ["lunch", "brunch", "dinner"], list: "Shop" } }); const m2 = build({ pages: ["home", "meals"], meals: { onHome: false } }); return JSON.stringify(mod(m, "MMM-OpenSky-Meals").config.slots) === '["lunch","dinner"]' && mod(m, "MMM-OpenSky-Meals").config.list === "Shop" && mod(m, "MMM-OpenSky-Home").config.meals === true && mod(m2, "MMM-OpenSky-Home").config.meals === false && mod(d, "MMM-OpenSky-Home").config.meals === false; })());
ok("13f food: OpenStreetMap by default, home from location, radius kept in range", (() => { const m = build({ pages: ["food"], location: { latitude: 42.3, longitude: -71 }, food: { radiusKm: 99, provider: "google" } }); const c = mod(m, "MMM-OpenSky-Food").config; return c.lat === 42.3 && c.radiusKm === 40 && c.provider === "google" && mod(build({ pages: ["food"] }), "MMM-OpenSky-Food").config.provider === "osm"; })());
ok("13g Outlook calendars: type kept, default calendar, editable unless view-only", (() => { const m = build({ pages: ["calendar"], calendar: { sources: [{ name: "O", type: "outlook" }, { name: "R", type: "outlook", calendarId: "x", readOnly: true }] } }); const src = mod(m, "MMM-OpenSky-Calendars").config.sources; const ed = mod(m, "MMM-OpenSky-EventEditor").config.editable; return src[0].type === "outlook" && src[0].calendarId === "default" && JSON.stringify(ed.map((e) => e.name)) === '["O"]' && ed[0].calendarId === "default"; })());
ok("13h look: light by default; dark / auto kept; home for the sun", mod(d, "MMM-OpenSky-Sidebar").config.theme === "light" && mod(build({ look: { theme: "auto" }, location: { latitude: 1, longitude: 2 } }), "MMM-OpenSky-Sidebar").config.theme === "auto" && mod(build({ look: { theme: "auto" }, location: { latitude: 1, longitude: 2 } }), "MMM-OpenSky-Sidebar").config.lat === 1 && mod(build({ look: { theme: "neon" } }), "MMM-OpenSky-Sidebar").config.theme === "light");
ok("13b forecast lows: off by default, on with weather.showLow (#25)", mod(d, "MMM-OpenSky-Home").config.weatherLow === false && mod(build({ weather: { showLow: true } }), "MMM-OpenSky-Home").config.weatherLow === true);

// Event names come from anyone who can send an invitation: the month view (CX3 draws them as HTML) gets plain text,
// and a tapped event reads back exactly as it was named
const cx3 = mod(c, "MMM-CalendarExt3").config;
const evil = { title: `Party <img src=x onerror="alert(1)"> & 'cake'`, location: "<b>Gym</b>", description: "<script>x()</script>", startDate: "1", endDate: "2" };
const shown = cx3.eventTransformer(evil);
ok("14 month view: event title, place and notes can't carry HTML", !/[<>"']/.test(shown.title + shown.location + shown.description) && evil.title.startsWith("Party <img"),
  shown.title);
let calModule = null;
global.Module = { register: (n, o) => { calModule = o; } };
require(path.join(__dirname, "..", "modules", "MMM-OpenSky-Calendar", "MMM-OpenSky-Calendar.js"));
const back = calModule.eventFromElement.call(calModule, { dataset: { ...shown, startDate: "1", endDate: "2", fullDayEvent: "false" } });
ok("15 tapping that event gives back the real title, place and notes (the editor finds it by title)",
  back.title === evil.title && back.location === evil.location && back.description === evil.description, back.title);

// Odd but plausible hand edits give a working screen, never a crash (MagicMirror can't start without its config)
const timerOf = (cfg) => mod(cfg, "MMM-OpenSky-Timer").config.quickAddButtons.map((b) => b.seconds / 60).join(",");
let odd = null;
try {
  odd = [build(null), build({ family: { name: 1990 }, pages: ["timer", "cams"], timer: { quickAddMinutes: 10 }, embeds: { cams: { title: 7, url: "http://x" } } }),
    build({ pages: ["timer"], timer: { quickAddMinutes: ["5", "soon", -3] } })];
} catch (e) { odd = e.message; }
ok("16 odd settings (a null file, a number for the family name / a page name, one timer minute) → no crash", Array.isArray(odd) &&
  mod(odd[1], "MMM-OpenSky-Header").config.title === "1990" && timerOf(odd[1]) === "10" && timerOf(odd[2]) === "5" &&
  mod(odd[1], "MMM-OpenSky-Embed").config.title === "7", typeof odd === "string" ? odd : undefined);

// accent color: a palette name or any color code; the config, the Pi (lib/accent.js) and the screen + phone
// Public holidays (#33): a country, a pasted link, off; shaded days; pickups follow the chosen holidays (or not)
ok("13g holidays: a pasted link (webcal → https) is the Holidays calendar, the countdown follows it; holidayStyle reaches the calendars",
  (() => { const m = build({ pages: ["calendar"], calendar: { holidays: "webcal://example.org/nz.ics", holidayStyle: "day" } }); const h = mod(m, "MMM-OpenSky-Calendars").config; const src = h.sources.find((x) => x.name === "Holidays");
    return src && src.type === "link" && src.url === "https://example.org/nz.ics" && h.holidayStyle === "day" && mod(m, "MMM-OpenSky-Header").config.countdown.holidays === "calendar"; })());
ok("13h holidays off: no Holidays calendar, no countdown holidays; style defaults to events",
  (() => { const m = build({ pages: ["calendar"], calendar: { holidays: "none", sources: [{ name: "F", type: "local" }] } }); const h = mod(m, "MMM-OpenSky-Calendars").config;
    return !h.sources.some((x) => x.name === "Holidays") && h.holidayStyle === "event" && mod(m, "MMM-OpenSky-Header").config.countdown.holidays === "none"; })());
const pk = (st) => mod(build({ pages: ["home"], ...st }), "MMM-OpenSky-Home").config.pickup;
ok("13i pickups: US → US federal holidays; NZ or a link → the Holidays calendar's days; an own (or preset) list wins; holidayRule none kept",
  pk({ pickup: { trashDay: "monday" } }).holidays === undefined && pk({ calendar: { holidays: "US" }, pickup: { trashDay: "monday" } }).holidays === undefined &&
  pk({ calendar: { holidays: "NZ" }, pickup: { trashDay: "monday" } }).holidays === "calendar" && pk({ calendar: { holidays: "https://x.org/h.ics" }, pickup: { trashDay: "monday" } }).holidays === "calendar" &&
  JSON.stringify(pk({ calendar: { holidays: "NZ" }, pickup: { trashDay: "monday", holidays: ["christmas"] } }).holidays) === "[\"christmas\"]" &&
  pk({ calendar: { holidays: "NZ" }, pickup: { trashDay: "monday", holidayRule: "none" } }).holidayRule === "none" &&
  JSON.stringify(pk({ calendar: { holidays: "none" }, locale: { country: "NZ" }, pickup: { trashDay: "monday" } }).holidays) === "[]");
// Home's right side (2.5): home.cards → [top, bottom]; anything unknown → the default (lists, photos)
{
  const hc = (st) => build({ pages: ["home", "chores", "meals"], ...st }).modules.find((m) => m.module === "MMM-OpenSky-Home").config;
  const a = hc({}), b = hc({ home: { cards: ["Forecast", "upnext"] } }), c = hc({ home: { cards: ["weather", "off"] } }), d = hc({ home: { cards: "chores" } });
  ok("15 home cards: default lists/photos; any case; unknown → default per slot; off kept; Chores/Meals pages known",
    JSON.stringify(a.cards) === '["lists","photos"]' && JSON.stringify(b.cards) === '["forecast","upnext"]' && JSON.stringify(c.cards) === '["lists","off"]' &&
    JSON.stringify(d.cards) === '["lists","photos"]' && a.choresOn && a.mealsOn && a.choresPage === 1 && a.mealsPage === 2 && a.calendarPage === null, { a: a.cards, b: b.cards, c: c.cards });
}
// (OpenSkyAccent in opensky-client.js) follow the same rule
const accentIn = (v) => mod(build({ look: { accent: v } }), "MMM-OpenSky-Sidebar").config.accent;
const cases = [["teal", "teal"], [" Teal ", "teal"], ["#3B82F6", "#3b82f6"], ["#abc", "#aabbcc"], ["3b82f6", null], ["#12345", null],
  ["red;background:url(x)", null], ["#3b82f6\"><b>", null], ["", null], [7, null]];
const got = cases.map(([v]) => accentIn(v));
ok("17 accent: names and color codes (#rrggbb, #rgb, any case) reach the screen; anything else → peach (null)",
  got.every((g, i) => g === cases[i][1]), got);
const libAccent = require(path.join(__dirname, "..", "lib", "accent.js"));
global.window = {}; global.document = { addEventListener() {} };   // (just enough of a page for opensky-client.js)
require(path.join(__dirname, "..", "lib", "client", "opensky-client.js"));
const SA = global.window.OpenSkyAccent;
const same = cases.filter(([v]) => typeof v === "string").every(([v, want]) => libAccent.normalize(v) === want && SA.normalize(v) === want);
ok("18 the Pi's rule (lib/accent.js) and the screen/phone's (OpenSkyAccent) agree; a typed code may leave out the #; light colors are flagged",
  same && SA.code("3B82F6") === "#3b82f6" && SA.code("teal") === null && SA.hex("teal") === "#11998e" && SA.hex("peach") === "#e8663f" &&
  SA.light("#fff4cc") && SA.light("#ffffff") && !SA.light("#e8663f") && !SA.light("#1d4ed8"));
delete global.window; delete global.document;


// cameras: a page each, told apart by class; the address (private) is never in the config, even put in the wrong file
const camErrs = []; console.error = (...a) => camErrs.push(a.join(" "));
const cm = build({ pages: ["home", "front-door", "cam2", "nocam"], cameras: { "front-door": { title: "Front Door", url: "rtsps://10.0.0.1:7441/WrongFileToken" }, cam2: {}, "Bad Key": { title: "x" }, home: { title: "Not Home" } } },
  { cameras: { "front-door": { url: "rtsps://10.0.0.1:7441/SecretCamToken?enableSrtp" } } });
console.error = origErr;
const camMods = cm.modules.filter((m) => m.module === "MMM-OpenSky-Camera");
ok("19 cameras: a page each (class opensky-camera-<key>) with its key and title; bad names skipped; a camera can't take over a built-in page",
  JSON.stringify(mod(cm, "MMM-pages").config.modules) === JSON.stringify([["MMM-OpenSky-Home"], ["opensky-camera-front-door"], ["opensky-camera-cam2"]]) &&
  JSON.stringify(camMods.map((m) => [m.classes, m.config])) === JSON.stringify([["opensky-camera-front-door", { key: "front-door", title: "Front Door" }], ["opensky-camera-cam2", { key: "cam2", title: "cam2" }]]), camMods);
ok("19b cameras: no address in the config, even when wrongly put in opensky.json (which is reported, without the address)",
  !/rtsp|SecretCamToken|WrongFileToken|7441/i.test(JSON.stringify(cm)) && camErrs.some((e) => /cameras\.front-door\.url belongs in secrets\.json/.test(e)) && !/WrongFileToken/.test(camErrs.join()), camErrs);

// the Browser page: an embeds entry with browser:true → a browser page (no address, Keep open 120 minutes by default)
const br = build({ pages: ["home", "browser"], embeds: { browser: { title: "Browser", icon: "globe", browser: true } } });
const brm = br.modules.find((m) => m.classes === "opensky-embed-browser").config;
ok("20 the Browser page: browser on, no address, Keep open 120 minutes by default", brm.browser === true && brm.url === null && brm.keepOpenMinutes === 120, brm);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SUMMARY pass=${passed} fail=${failed}`);
