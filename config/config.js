/* OpenSky — MagicMirror configuration builder.
 *
 * Don't edit this file to set up your family's screen: edit config/opensky.json (see opensky.example.json).
 * This file reads those settings and builds the module list MagicMirror needs.
 *
 * Secrets (API keys, tokens, PINs) are NEVER placed here: MagicMirror sends this whole config to every device on
 * the network (http://<pi>:8080/config). Modules read secrets from config/secrets.json on the Pi itself.
 */
const fs = require("fs");
const path = require("path");

// MagicMirror ≥ 2.38 evaluates this file from a string, so __dirname isn't the config folder: use its root path
const CONFIG_DIR = path.join(global.root_path || path.resolve(__dirname, ".."), "config");

function readSettings() {
  // OPENSKY_SETTINGS = another settings file (the test harness uses tools/fixtures/opensky.test.json)
  for (const file of [process.env.OPENSKY_SETTINGS, "opensky.json", "opensky.example.json"].filter(Boolean)) {
    const p = path.isAbsolute(file) ? file : path.join(CONFIG_DIR, file);
    if (!fs.existsSync(p)) continue;
    try {
      const settings = JSON.parse(fs.readFileSync(p, "utf8"));
      // (a file holding just null, a list or a number still gives a working screen)
      return { file, dir: path.dirname(p), settings: settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {} };
    } catch (e) {
      console.error(`[OpenSky] ${file} is not valid JSON (${e.message}) — fix it or delete it to use the example settings`);
    }
  }
  return { file: null, settings: {} };
}

// look.accent: a palette color name, or a color code (#rgb / #rrggbb → "#rrggbb"); anything else → null (peach).
// The same rule as lib/accent.js (the Settings panel) and OpenSkyAccent (the screen and the phone page).
function accentOf(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  if (/^[a-z]+$/.test(s)) return s;
  const m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  return m ? `#${m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1]}` : null;
}

const { file: settingsFile, dir: settingsDir, settings: s } = readSettings();
const locale = s.locale || {};

// Sidebar label + icon for every page OpenSky knows (order of `pages` in opensky.json = order in the sidebar)
const PAGE_INFO = {
  home: { label: "Home" },
  calendar: { label: "Calendar" },
  lists: { label: "Lists" },
  smarthome: { label: "Smart Home" },
  wordgame: { label: "Word Game" },
  timer: { label: "Timer" },
  chores: { label: "Chores" },
  meals: { label: "Meals" },
  food: { label: "Food" },
  music: { label: "Music" }
};

// Curbside pickup: trash day, recycling and yard waste (settings pages) + an optional city preset
// (lib/pickup-presets/<name>.json) + the family's own overrides. Day names become 1 (Monday) … 5 (Friday).
const DAYS = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5 };
const weekday = (v) => { const n = DAYS[String(v || "").toLowerCase()] || Number(v); return n >= 1 && n <= 5 ? n : null; };
function pickupSchedule(p) {
  if (!p) return null;
  const trashDay = weekday(p.trashDay);
  if (p.trashDay && !trashDay) console.error(`[OpenSky] pickup.trashDay "${p.trashDay}" isn't a weekday — no trash icon`);
  let preset = {};
  if (p.preset) {
    const f = path.join(global.root_path || path.resolve(__dirname, ".."), "modules", "opensky-lib", "pickup-presets", `${String(p.preset).replace(/[^a-z0-9-]/gi, "")}.json`);
    try { preset = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { console.error(`[OpenSky] pickup preset "${p.preset}" not found (${f})`); }
  }
  const { _about, ...presetData } = preset;
  const own = { ...p }; delete own.preset; delete own.trashDay; delete own.url;
  if (own.recycling && typeof own.recycling === "object") { own.recycling = { ...own.recycling }; if ("day" in own.recycling) own.recycling.day = weekday(own.recycling.day); }
  if (own.yardWaste && typeof own.yardWaste === "object" && "day" in own.yardWaste) {
    const y = { ...own.yardWaste };
    y.day = y.day === "same" || y.day === "after" ? y.day : weekday(y.day);
    if (y.day) own.yardWaste = y; else delete own.yardWaste;   // "no yard waste"
  }
  const out = { ...presetData, ...own, trashDay };
  // which holidays move pickups a day (unless the preset / opensky.json lists them): the US federal ones for the US;
  // for another country or a holiday calendar link, the days on the Holidays calendar
  if (!Array.isArray(out.holidays)) {
    const c = s.calendar || {}, link = /^(https?|webcal):\/\//i.test(String(c.holidays || "").trim());
    const country = link ? null : c.holidays && c.holidays !== "none" ? String(c.holidays).toUpperCase() : null;
    if (link || (country && country !== "US")) out.holidays = "calendar";
    else if (c.holidays === "none" && s.locale && s.locale.country && String(s.locale.country).toUpperCase() !== "US") out.holidays = [];
  }
  const recycles = !out.recycling || out.recycling.every !== 0;
  // nothing to show: no trash day and no recycling / yard waste of its own
  if (!trashDay && !(recycles && out.recycling && out.recycling.day) && !(out.yardWaste && out.yardWaste.day && out.yardWaste.day !== "same" && out.yardWaste.day !== "after")) return null;
  return out;
}

// A folder setting may be relative to the settings file (e.g. the test fixture's "photos")
const folderPath = (f) => (!f ? null : /^[~/]/.test(f) ? f : path.join(settingsDir || CONFIG_DIR, f));

// Profiles (family members): name + color. Calendars and lists link to them by name ("profiles": ["Mom", "Family"]);
// the top bar shows one circle per profile and tapping it filters the calendars and lists.
const profiles = (Array.isArray(s.profiles) ? s.profiles : []).filter((p) => p && String(p.name || "").trim())
  .map((p) => ({ name: String(p.name).trim(), color: p.color || null, ...(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]{1,60000}$/.test(p.photo || "") ? { photo: p.photo } : {}) }))
  .filter((p, i, all) => all.findIndex((q) => q.name.toLowerCase() === p.name.toLowerCase()) === i);
const linkedProfiles = (v) => {   // a calendar's / list's profile names → the matching profile names (any case), no repeats
  const names = (Array.isArray(v) ? v : []).map((n) => profiles.find((p) => p.name.toLowerCase() === String(n).trim().toLowerCase())).filter(Boolean).map((p) => p.name);
  return [...new Set(names)];
};

// Calendar sources (a module with no screen of its own; any page can use the events)
const cal = s.calendar || {};
// "colorFromProfile": a calendar for exactly one person takes that person's color (and follows it when it changes)
const profileColor = (c) => {
  const ps = c.colorFromProfile ? linkedProfiles(c.profiles) : [];
  const p = ps.length === 1 ? profiles.find((q) => q.name === ps[0]) : null;
  return p && p.color ? p.color : null;
};
const calendarSources = (Array.isArray(cal.sources) ? cal.sources : []).filter((c) => c && c.name)
  .filter((c) => c.name !== "Pickup" && c.name !== "Holidays")   // (names OpenSky uses itself)
  .map((c) => ({ name: String(c.name), type: ["local", "caldav", "google", "outlook"].includes(c.type) ? c.type : "link", url: c.url || null, color: profileColor(c) || c.color || null, fetchMinutes: c.fetchMinutes || 5,
    profiles: linkedProfiles(c.profiles),
    ...(c.type === "google" ? { calendarId: String(c.calendarId || "primary"), readOnly: !!c.readOnly } : {}),
    ...(c.type === "outlook" ? { calendarId: String(c.calendarId || "default"), readOnly: !!c.readOnly } : {}) }));
// calendar.colors.calendars (a color per calendar name) wins over a source's own color, so a synced color goes in there too
const syncedColors = Object.fromEntries((Array.isArray(cal.sources) ? cal.sources : []).filter((c) => c && c.name && profileColor(c)).map((c) => [String(c.name), profileColor(c)]));
const eventColors = Object.keys(syncedColors).length ? { ...(cal.colors || {}), calendars: { ...((cal.colors || {}).calendars || {}), ...syncedColors } } : (cal.colors || null);
// CalDAV calendars are read through OpenSky's calendar service on this Pi (the account stays in secrets.json)
const servicePort = (cal.service && cal.service.port) || 5747;
calendarSources.filter((c) => c.type === "caldav").forEach((c) => { c.url = `http://127.0.0.1:${servicePort}/${encodeURIComponent(c.name)}/calendar.ics`; });
// Public holidays (calendar.holidays): "US" (Google's US list), another country's code (Nager.Date), a holiday calendar's
// link ("https://…" or "webcal://…"), or "none". calendar.holidayStyle "day": the days are shaded with the holiday's
// name instead of showing it as an event.
const holidayLink = /^(https?|webcal):\/\//i.test(String(cal.holidays || "").trim()) ? String(cal.holidays).trim().replace(/^webcal:/i, "https:") : null;
const holidayKind = holidayLink ? "link" : cal.holidays === "none" ? "none" : !cal.holidays || cal.holidays === "US" ? "US" : /^[A-Za-z]{2}$/.test(cal.holidays) ? "country" : "none";
const holidayStyle = cal.holidayStyle === "day" ? "day" : "event";
if (cal.holidays === "US") calendarSources.push({ name: "Holidays", url: "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics", color: "tan", fetchMinutes: 720 });
else if (holidayKind === "country") calendarSources.push({ name: "Holidays", type: "holidays", url: null, country: cal.holidays.toUpperCase(), region: cal.holidaysRegion || null, color: "tan", fetchMinutes: 720 });
else if (holidayKind === "link") calendarSources.push({ name: "Holidays", type: "link", url: holidayLink, color: "tan", fetchMinutes: 720 });

// Calendars that can be changed from the screen: the on-device calendar(s) and CalDAV accounts
// Lists (groceries, to-dos…): on-device by default; Todoist with a token in secrets.json
const listSettings = s.lists || {};
// Home's right side: two cards, top and bottom (opensky.json → home.cards). A card with nothing to show gives its place
// to the photos; "off" gives it to the other card.
const HOME_CARDS = ["lists", "photos", "chores", "forecast", "upnext", "meals", "off"];
function homeCards(c) {
  const a = Array.isArray(c) ? c.map((x) => String(x).toLowerCase()) : [];
  return [HOME_CARDS.includes(a[0]) ? a[0] : "lists", HOME_CARDS.includes(a[1]) ? a[1] : "photos"];
}
const familyLists = (Array.isArray(listSettings.lists) ? listSettings.lists : []).filter((l) => l && l.name)
  .map((l) => ({ name: String(l.name), color: l.color || null, profiles: linkedProfiles(l.profiles), provider: ["todoist", "homeassistant"].includes(l.provider) ? l.provider : "local",
    ...(l.project ? { project: String(l.project) } : {}), ...(l.projectId ? { projectId: String(l.projectId) } : {}),
    ...(l.entity ? { entity: String(l.entity) } : {}) }));
// Trash / recycling days from a calendar link (many cities and ReCollect publish one): opensky.json → pickup.url,
// or a private one in secrets.json → calendar.sources.Pickup (with pickup.url: "secret")
const pk = s.pickup || {};
if (pk.url) calendarSources.push({ name: "Pickup", type: "link", role: "pickup", url: pk.url === "secret" ? null : pk.url, color: "gray", fetchMinutes: 720 });
const editableCalendars = calendarSources.filter((c) => c.type === "local" || c.type === "caldav" || ((c.type === "google" || c.type === "outlook") && !c.readOnly))
  .map((c) => ({ name: c.name, type: c.type, ...(c.type === "google" || c.type === "outlook" ? { calendarId: c.calendarId } : {}) }));
const canAddEvents = editableCalendars.length > 0;

// Photo frame mode: photos.frameMinutes (default 10; 0 = off); never without photos
function frameMinutes(p) {
  if (p && p.enabled === false) return 0;
  const m = Number(p && p.frameMinutes);
  return p && "frameMinutes" in p && Number.isFinite(m) ? Math.max(0, Math.min(240, Math.round(m))) : 10;
}

// Finished events (#31), everywhere events are shown: "fade" (the usual), "grey" (past days greyed out too), "hide"
function pastEvents(c) { const v = c && c.pastEvents; return v === "grey" || v === "hide" ? v : "fade"; }

// Timer buttons: whole minutes; anything else (one number instead of a list, words) → the usual buttons
function quickMinutes(v) {
  const list = (Array.isArray(v) ? v : [v]).map(Number).filter((m) => Number.isInteger(m) && m > 0 && m <= 24 * 60);
  return list.length ? list : [5, 10, 15, 30, 45, 60];
}

// Each page = the modules that appear on it.
const PAGES = {
  calendar: () => [
    {
      module: "MMM-CalendarExt3",          // month view (community module, MIT, pinned + OpenSky patch)
      position: "fullscreen_above",
      config: {
        mode: "month", instanceId: "OPENSKY", animationSpeed: 0,
        firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0,
        showHeader: true, customHeader: true, headerTitleOptions: { month: "long", year: "numeric" },
        maxEventLines: 3, showMore: true, fontSize: "20px", eventHeight: "38px",
        eventTimeOptions: { hour: "numeric", minute: "2-digit", hour12: locale.timeFormat !== 24 },
        cellDateOptions: { day: "numeric" }, displayEndTime: false, useSymbol: false, calendars: [],
        // calendar.pastEvents "hide" (#31): finished events leave the month view (the Sidebar sets body.os-past-hide,
        // so a change in Settings works at once)
        eventFilter: (ev) => !(ev.isPassed && typeof document !== "undefined" && document.body.classList.contains("os-past-hide")),
        // calendar.holidayStyle "day": a holiday's day is shaded, with its name (window.OpenSkyHolidays, from MMM-OpenSky-Calendars)
        manipulateDateCell: (cell) => {
          const H = typeof window !== "undefined" && window.OpenSkyHolidays;
          const old = cell.querySelector(".os-hol-name"); if (old) old.remove();
          cell.classList.remove("os-holiday");
          if (!H || H.style !== "day") return;
          const d = new Date(Number(cell.dataset.date)), k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          const names = H.days && H.days[k];
          if (!names || !names.length) return;
          cell.classList.add("os-holiday");
          const n = document.createElement("div");
          n.className = "os-hol-name"; n.textContent = names.join(" · "); n.title = names.join(" · ");
          const head = cell.querySelector(".cellHeader"); if (head) head.insertBefore(n, head.querySelector(".cellDate")); else cell.prepend(n);
        },
        // CX3 puts an event's title, place and notes into the page as HTML. Anyone who can name an event (a Google
        // invitation, a shared calendar link) must not be able to run code on the screen, so they go in as plain
        // text (MMM-OpenSky-Calendar decodes them again). A copy: CX3 hands the same event objects in on every redraw.
        // Plus a color class from the shared palette (window.OpenSkyEventColors, loaded by MMM-OpenSky-Calendar).
        eventTransformer: (ev) => {
          const esc = (v) => (typeof v === "string" ? v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`) : v);
          const out = { ...ev, title: esc(ev.title), description: esc(ev.description), location: esc(ev.location) };
          if (typeof window !== "undefined" && window.OpenSkyEventColors) {
            const c = window.OpenSkyEventColors.name(ev);
            // a palette name → its class; a color code → evc-custom, colored through CX3's --calendarColor (= out.color)
            if (c.startsWith("#")) { out.class = "evc-custom"; out.color = c; } else out.class = `evc-${c}`;
          }
          return out;
        }
      }
    },
    {
      module: "MMM-OpenSky-Calendar",
      position: "fullscreen_above",
      config: { instanceId: "OPENSKY", canAddEvents, eventColors, view: (s.calendar && s.calendar.view) === "agenda" ? "agenda" : "month" }
    }
  ],
  home: () => [{
    module: "MMM-OpenSky-Home",
    position: "fullscreen_above",
    config: {
      listsPage: pages.indexOf("lists") >= 0 ? pages.indexOf("lists") : null,
      canAddEvents,
      maxEventsPerDay: 4,
      eventColors,
      photos: {
        enabled: !(s.photos && s.photos.enabled === false),
        provider: (s.photos && s.photos.provider) || "folder",
        folder: folderPath(s.photos && s.photos.folder) || "~/Pictures",
        usb: !(s.photos && s.photos.usb === false),
        url: (s.photos && s.photos.url) || null,
        intervalSeconds: (s.photos && s.photos.intervalSeconds) || 30
      },
      pickup: pickupSchedule(s.pickup),
      meals: pages.includes("meals") && !(s.meals && s.meals.onHome === false),   // each day's dinner on its tile
      chores: pages.includes("chores") && !(s.chores && s.chores.onHome === false),   // today's chores left, on today's tile
      weatherLow: !!(s.weather && s.weather.showLow),   // day tiles: "45° 32°" instead of "45°"
      // the right side: a top and a bottom card (home.cards), and what the Chores / Meals cards need
      cards: homeCards(s.home && s.home.cards),
      choresOn: pages.includes("chores"),
      choresPage: pages.indexOf("chores") >= 0 ? pages.indexOf("chores") : null,
      mealsOn: pages.includes("meals"),
      mealsPage: pages.indexOf("meals") >= 0 ? pages.indexOf("meals") : null,
      calendarPage: pages.indexOf("calendar") >= 0 ? pages.indexOf("calendar") : null
    }
  }],
  lists: () => [{
    module: "MMM-OpenSky-ListsPage",
    position: "fullscreen_above",
    config: { columns: (s.lists && s.lists.columns) || 4 }
  }],
  wordgame: () => [{
    module: "MMM-OpenSky-WordGame",
    position: "fullscreen_above",
    config: {
      source: (s.wordgame && s.wordgame.source === "opensky") ? "opensky" : "nyt",
      extraWords: (s.wordgame && Array.isArray(s.wordgame.extraWords)) ? s.wordgame.extraWords : []
    }
  }],
  chores: () => [{
    module: "MMM-OpenSky-Chores",
    position: "fullscreen_above",
    config: { people: profiles, firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0 }
  }],
  meals: () => [{
    module: "MMM-OpenSky-Meals",
    position: "fullscreen_above",
    config: {
      slots: (Array.isArray(s.meals && s.meals.slots) ? s.meals.slots : ["dinner"]).filter((x) => ["breakfast", "lunch", "dinner", "snack"].includes(x)),
      list: (s.meals && typeof s.meals.list === "string" && s.meals.list) || "",
      firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0
    }
  }],
  food: () => [{
    module: "MMM-OpenSky-Food",
    position: "fullscreen_above",
    config: {
      provider: s.food && s.food.provider === "google" ? "google" : "osm",
      lat: Number.isFinite(s.location && s.location.latitude) ? s.location.latitude : null,   // (not `loc`: defined below)
      lon: Number.isFinite(s.location && s.location.longitude) ? s.location.longitude : null,
      radiusKm: Math.max(1, Math.min(40, Number(s.food && s.food.radiusKm) || 8)),
      units: locale.units === "metric" ? "metric" : "imperial"
    }
  }],
  timer: () => [{
    module: "MMM-OpenSky-Timer",
    position: "fullscreen_below",
    config: {
      quickAddButtons: quickMinutes(s.timer && s.timer.quickAddMinutes)
        .map((m) => ({ label: m % 60 === 0 && m >= 60 ? `+${m / 60} hr` : `+${m} min`, seconds: m * 60 })),
      alarm: { volume: (s.timer && s.timer.chimeVolume) ?? 0.6, repeatEverySeconds: 2.5, maxRingSeconds: 180 }
    }
  }],
  // the Music add-on (opensky addon music): the speaker name phones show — same rule as services/music/render.js
  music: () => [{
    module: "MMM-OpenSky-Music",
    position: "fullscreen_above",
    config: {
      name: String((s.music && s.music.name) || (s.family && s.family.name) || "OpenSky").replace(/[\u0000-\u001f"\\]/g, "").trim().slice(0, 40) || "OpenSky",
      spotify: !(s.music && s.music.spotify === false),
      airplay: !(s.music && s.music.airplay === false),
      // other speakers to control: Home Assistant media players (address + token stay in secrets.json)
      speakers: (s.music && Array.isArray(s.music.speakers) ? s.music.speakers : []).filter((e) => /^media_player\.[a-z0-9_]+$/.test(e)).slice(0, 8)
    }
  }]
};

// Embed pages (a web page on the screen: Home Assistant, a camera…): any key in opensky.json → embeds, listed in pages.
// A PIN (secrets.json → embeds.<key>.pin) locks the page; only whether one is set (and its length) is used here.
const embeds = (s.embeds && typeof s.embeds === "object") ? s.embeds : {};
function embedPin(key) {
  try {
    const sec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS || path.join(settingsDir || CONFIG_DIR, "secrets.json"), "utf8"));
    const pin = sec && sec.embeds && sec.embeds[key] && sec.embeds[key].pin;
    return pin != null && /^\d{4,8}$/.test(String(pin)) ? String(pin).length : 0;
  } catch (e) { return 0; }
}
for (const [key, e] of Object.entries(embeds)) {
  if (PAGES[key] || !/^[a-z][a-z0-9-]{0,30}$/.test(key) || !e) continue;
  const pinLength = embedPin(key);
  PAGE_INFO[key] = { label: String(e.title || (PAGE_INFO[key] || {}).label || key), icon: e.icon || (e.browser === true ? "globe" : key === "smarthome" ? "smarthome" : "embed") };
  PAGES[key] = () => [{
    module: "MMM-OpenSky-Embed",
    classes: `opensky-embed-${key}`,   // MMM-pages tells embed pages apart by this class
    position: "fullscreen_above",
    config: { key, title: PAGE_INFO[key].label, url: pinLength ? null : (e.url || null), locked: pinLength > 0, pinLength: pinLength || 4, zoom: Number(e.zoom) || 1,
      ...(e.browser === true ? { browser: true, url: null, keepOpenMinutes: Number(e.keepOpenMinutes) > 0 ? Math.min(Number(e.keepOpenMinutes), 720) : 120 } : {}) }
  }];
}

// Cameras (RTSP: a doorbell, UniFi Protect…): any key in opensky.json → cameras, listed in pages. The address is private
// (secrets.json → cameras.<key>.url) and never used here.
const cameras = (s.cameras && typeof s.cameras === "object") ? s.cameras : {};
for (const [key, c] of Object.entries(cameras)) {
  if (PAGES[key] || !/^[a-z][a-z0-9-]{0,30}$/.test(key) || !c) continue;
  if (c.url) console.error(`[OpenSky] cameras.${key}.url belongs in secrets.json, not in ${settingsFile} — ignored`);
  PAGE_INFO[key] = { label: String(c.title || key), icon: c.icon || "camera" };
  PAGES[key] = () => [{
    module: "MMM-OpenSky-Camera",
    classes: `opensky-camera-${key}`,   // MMM-pages tells camera pages apart by this class
    position: "fullscreen_above",
    config: {
      key, title: PAGE_INFO[key].label,
      // "ring": true — the doorbell's ring brings this page up (lib/ring.js)
      ...(c.ring === true ? {
        ring: true,
        ringSound: c.ringSound !== false,
        ringVolume: (s.timer && s.timer.chimeVolume) ?? 0.6,
        ringSeconds: Number(c.ringSeconds) > 0 ? Number(c.ringSeconds) : 60,
        ringPort: (s.doorbell && Number(s.doorbell.port)) || null
      } : {})
    }
  }];
}

const pages = (Array.isArray(s.pages) && s.pages.length ? s.pages : ["home", "timer"]).filter((p) => {
  if (PAGES[p]) return true;
  console.error(`[OpenSky] unknown page "${p}" in ${settingsFile} — skipped`);
  return false;
});
const pageModules = pages.map((p) => PAGES[p]());
const familyName = String((s.family && s.family.name) || "").trim();

const loc = s.location || {};
const units = locale.units === "metric" ? "metric" : "imperial";
const header = s.header || {};


// Modules shown on every page
const fixed = [
  { module: "MMM-OpenSky-Settings", config: {} },
  { module: "MMM-OpenSky-Setup", config: {} },
  ...(s.keyboard && s.keyboard.enabled === false ? [] : [{ module: "MMM-OpenSky-Keyboard", config: { layout: (s.keyboard && s.keyboard.layout) || "en" } }]),
  ...(familyLists.length ? [{ module: "MMM-OpenSky-Lists", config: { lists: familyLists, refreshMinutes: listSettings.refreshMinutes || 2 } }] : []),
  ...(calendarSources.length ? [{ module: "MMM-OpenSky-EventEditor", config: { editable: editableCalendars, servicePort, firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0 } }] : []),
  ...(calendarSources.length ? [{ module: "MMM-OpenSky-Calendars", config: { sources: calendarSources, holidayStyle } }] : []),
  {
    module: "MMM-OpenSky-Header",
    position: "top_bar",
    config: {
      title: familyName || "Our Family",
      profiles,
      time: { format12: locale.timeFormat !== 24, showSeconds: false, updateInterval: 1000 },
      weather: {
        provider: (s.weather && s.weather.provider) || "open-meteo",
        latitude: Number.isFinite(loc.latitude) ? loc.latitude : null,
        longitude: Number.isFinite(loc.longitude) ? loc.longitude : null,
        units, refreshMinutes: 15
      },
      countdown: {
        // US: built-in list (with Mother's Day, Halloween…); other countries: from the Holidays calendar
        holidays: header.holidays === "none" || holidayKind === "none" ? "none" : holidayKind === "US" ? "US" : "calendar",
        custom: Array.isArray(header.occasions) ? header.occasions : [],
        birthdays: header.birthdaysFromCalendar !== false
      },
      sports: header.sports && header.sports.team ? { league: header.sports.league || "nfl", team: header.sports.team } : null
    }
  },
  {
    module: "MMM-OpenSky-Sidebar",
    position: "fullscreen_above",
    config: {
      pages: pages.map((key, index) => ({ key, index, label: (PAGE_INFO[key] || {}).label || key, icon: (PAGE_INFO[key] || {}).icon || key })),
      familyInitial: (familyName.replace(/^the\s+/i, "")[0] || "H").toUpperCase(),
      idleReturnMinutes: (s.sidebar && Number.isFinite(s.sidebar.idleReturnMinutes)) ? s.sidebar.idleReturnMinutes : 5,
      screenServiceUrl: (s.screen && s.screen.serviceUrl) || null,
      frameMinutes: frameMinutes(s.photos),
      showSettings: true,
      accent: accentOf(s.look && s.look.accent),
      theme: ["dark", "auto"].includes(s.look && s.look.theme) ? s.look.theme : "light",
      pastEvents: pastEvents(s.calendar),
      dragToScroll: !(s.screen && s.screen.dragToScroll === false),   // a touchscreen that acts as a mouse scrolls too
      lat: Number.isFinite(s.location && s.location.latitude) ? s.location.latitude : null,
      lon: Number.isFinite(s.location && s.location.longitude) ? s.location.longitude : null,
      scale: (s.look && s.look.scale) || "auto"
    }
  }
];

let config = {
  address: process.env.OPENSKY_ADDRESS || "localhost",
  port: Number(process.env.OPENSKY_PORT) || 8080,
  basePath: "/",
  ipWhitelist: ["127.0.0.1", "::ffff:127.0.0.1", "::1"],
  language: locale.language || "en",
  locale: locale.locale || "en-US",
  timeFormat: locale.timeFormat === 24 ? 24 : 12,
  units,
  customCss: "css/opensky.css",
  // embed pages show web pages in a <webview> (it can show sites that refuse to be framed, like Home Assistant)
  electronOptions: { webPreferences: { webviewTag: true } },

  modules: [
    {
      module: "MMM-pages",
      config: {
        timings: { default: 0 },
        animationTime: 0,
        modules: pageModules.map((mods) => mods.map((m) => m.classes || m.module)),
        fixed: fixed.map((m) => m.module)
      }
    },
    ...fixed,
    ...pageModules.flat()
  ]
};

/*************** DO NOT EDIT THE LINE BELOW ***************/
if (typeof module !== "undefined") { module.exports = config; }
