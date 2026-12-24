/* OpenSky phone setup — the page the phone opens (served by MMM-OpenSky-Setup's node helper on the Pi).
 * Pair with the code on the screen, then edit the family's settings. Secrets (links, passwords, tokens) are
 * write-only: the Pi says which are set, never what they are. No libraries; everything is built with el().
 */
(() => {
  "use strict";
  const $app = document.getElementById("app");
  let S = null;              // opensky.json being edited
  let CH = { chores: [], rewards: {}, icons: {} };   // chores.json (saved with the settings when changed)
  let chDirty = false, renames = [];
  let ML = { saved: [] }, mlDirty = false;   // saved meals (meals.json)
  let shown = {};            // saved secrets that are only addresses, shown as plain text
  let secretsSet = new Set(); // dotted paths of secrets already saved on the Pi
  let pending = {};          // secret changes to send: path → value | null (remove)
  let info = {};             // { presets, timezone, service }
  let dirty = false, saved = false, busy = false;
  let rev = "";              // which opensky.json this page loaded
  let current = location.hash.slice(1) || "family";   // the section shown on a wide screen

  /* ---------------- tiny helpers ---------------- */
  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "html") e.innerHTML = v;   // only ever used with fixed markup (icons)
      else if (k === "style") String(v).split(";").forEach((d) => { const i = d.indexOf(":"); if (i > 0) e.style.setProperty(d.slice(0, i).trim(), d.slice(i + 1).trim()); });   // (CSP: no style attributes)
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  // When the screen can't be reached the browser only says "Load failed" / "Failed to fetch": say what to check instead
  const OFFLINE = "Can't reach the screen. Check this phone is on the same Wi-Fi as the screen and that setup is still open there (Settings → Set up from your phone), then try again.";
  const api = async (method, url, body) => {
    let r;
    try { r = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-OpenSky": "1" }, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new Error(OFFLINE); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && d.pair) { showPair(); throw new Error("Please pair again"); }
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  };
  const palette = () => (window.OpenSkyEventColors && window.OpenSkyEventColors.PALETTE) || { blue: ["#b9ddff", "#2e8bd6"] };
  const COLORS = ["blue", "pink", "green", "orange", "purple", "teal", "red", "yellow", "emerald", "indigo", "tan", "gray"];
  const hex = (name) => name === "peach" ? "#e8663f" : /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(name || "") ? name : (palette()[name] || palette().blue)[1];   // (a color code shows as itself)
  const ICON = {
    logo: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>`,
    family: `<svg viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9v11h14V9"/><path d="M10 20v-5h4v5"/></svg>`,
    calendar: `<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 9.5h18"/></svg>`,
    lists: `<svg viewBox="0 0 24 24"><path d="M3.5 6.5l1.5 1.5 3-3M3.5 12.5l1.5 1.5 3-3M3.5 18.5l1.5 1.5 3-3"/><path d="M12 7h8.5M12 13h8.5M12 19h8.5"/></svg>`,
    photos: `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>`,
    pages: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="18" rx="2"/><rect x="14" y="3" width="7" height="8" rx="2"/><rect x="14" y="15" width="7" height="6" rx="2"/></svg>`,
    cameras: `<svg viewBox="0 0 24 24"><rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="M15.5 11l5.5-3v8l-5.5-3"/></svg>`,
    web: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`,
    extras: `<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z"/></svg>`,
    plus: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`,
    up: `<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>`,
    down: `<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>`,
    trash: `<svg viewBox="0 0 24 24"><path d="M4 7h16M10 3.5h4M6 7l1 13h10l1-13"/></svg>`,
    check: `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
    meals: `<svg viewBox="0 0 24 24"><path d="M4 13h16a8 8 0 0 1-16 0z"/><path d="M12 13V9M9 5.5c0 1 1 1.5 1 2.5M14 4.5c0 1 1 1.5 1 2.5M3 21h18"/></svg>`,
    chores: `<svg viewBox="0 0 24 24"><path d="M10 6h10.5M10 12h10.5M10 18h10.5"/><path d="m3.5 6 1.5 1.5L8 4.5M3.5 12l1.5 1.5 3-3"/><path d="m6 16.2.8 1.6 1.7.3-1.2 1.2.3 1.7L6 20.2l-1.6.8.3-1.7-1.2-1.2 1.7-.3z"/></svg>`,
    lock: `<svg viewBox="0 0 24 24"><rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg>`,
    chevron: `<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>`,
    backup: `<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>`
  };
  const icon = (n, cls = "ic") => el("span", { class: cls, html: ICON[n] });
  const change = () => { dirty = true; saved = false; renderBar(); };
  const setSecret = (p, v) => { pending[p] = v; change(); };
  const isSet = (p) => (p in pending ? pending[p] !== null && pending[p] !== "" : secretsSet.has(p) || [...secretsSet].some((x) => x.startsWith(p + ".")));

  const WIDE = "(min-width: 900px)";
  const wide = () => matchMedia(WIDE).matches;

  let toastTimer;
  function toast(msg, kind = "") {
    let t = document.querySelector(".toast");
    if (!t) { t = el("div", { class: "toast", role: "status" }); document.body.append(t); }
    t.textContent = msg; t.className = `toast show ${kind}`;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = `toast ${kind}`; }, kind === "bad" ? 8000 : 2600);   // problems stay long enough to read
  }

  /* ---------------- form controls ---------------- */
  const field = (label, input, hint) => el("label", { class: "field" }, el("span", { class: "label" }, label), input, hint ? el("span", { class: "hint" }, hint) : null);
  function text(value, onchange, attrs = {}) {
    return el("input", { type: "text", class: "input", value: value || "", autocomplete: "off", ...attrs, oninput: (e) => onchange(e.target.value) });
  }
  // An address (not a credential): plain text showing what is saved
  function addressInput(path, placeholder) {
    return el("input", { type: "url", class: "input", autocomplete: "off", autocapitalize: "off", inputmode: "url",
      placeholder: isSet(path) && !shown[path] && !(path in pending) ? "Saved ✓ — type to replace" : placeholder,   // (kept hidden: it has a login in it)
      value: path in pending ? (pending[path] || "") : (shown[path] || ""), oninput: (e) => setSecret(path, e.target.value.trim()) });
  }
  function secretInput(path, placeholder) {
    return el("input", { type: "password", class: "input", autocomplete: "off", placeholder: isSet(path) ? "Saved ✓ — type to replace" : placeholder, oninput: (e) => setSecret(path, e.target.value) });
  }
  function seg(options, value, onpick) {
    const box = el("div", { class: "seg", role: "radiogroup" });
    options.forEach(([v, label]) => box.append(el("button", { type: "button", class: v === value ? "on" : "", role: "radio", "aria-checked": String(v === value), onclick: () => { [...box.children].forEach((b) => { b.className = ""; b.setAttribute("aria-checked", "false"); }); const b = box.children[options.findIndex((o) => o[0] === v)]; b.className = "on"; b.setAttribute("aria-checked", "true"); onpick(v); } }, label)));
    return box;
  }
  function toggle(on, onflip, label) {
    const b = el("button", { type: "button", class: `toggle${on ? " on" : ""}`, role: "switch", "aria-checked": String(!!on), "aria-label": label }, el("span"));
    b.onclick = () => { const v = !b.classList.contains("on"); b.classList.toggle("on", v); b.setAttribute("aria-checked", String(v)); onflip(v); };
    return b;
  }
  function chips(value, onpick, colors = COLORS) {
    const box = el("div", { class: "chips" });
    colors.forEach((c) => box.append(el("button", { type: "button", class: `chip${c === value ? " on" : ""}`, style: `--c:${hex(c)}`, "aria-label": c, onclick: (e) => { box.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); onpick(c); } })));
    return box;
  }
  // a calendar's or list's color: a palette chip, or any color as a code (the phone's color picker or typed)
  function colorField(value, onpick) {
    const A = window.OpenSkyAccent, custom = /^#/.test(value || "") ? value : "";
    const box = chips(custom ? "" : value, (c) => { code.value = ""; code.classList.remove("bad"); picker.value = A.hex(c); onpick(c); });
    const useCode = (c) => { box.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); onpick(c); };
    const picker = el("input", { type: "color", class: "color-pick", value: custom || A.hex(value || "blue"), "aria-label": "Pick any color",
      oninput: (e) => { code.value = e.target.value; code.classList.remove("bad"); useCode(e.target.value); } });
    const code = el("input", { type: "text", class: "input hex-input", value: custom, placeholder: "#8cbfc4", maxlength: "7", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Color code",
      oninput: (e) => { const c = A.code(e.target.value); e.target.classList.remove("bad"); if (c) { picker.value = c; useCode(c); } },
      onblur: (e) => { e.target.classList.toggle("bad", !!e.target.value.trim() && !A.code(e.target.value)); } });
    return el("div", { class: "field" }, el("span", { class: "label" }, "Color"), box, el("div", { class: "hex-row" }, picker, code));
  }
  // the same icons as the screen's sidebar (OpenSkyIcons in opensky-client.js)
  function iconPicker(value, onpick) {
    const box = el("div", { class: "icon-grid" });
    const names = (window.OpenSkyIcons && window.OpenSkyIcons.webPage) || ["embed"];
    names.forEach((n) => box.append(el("button", { type: "button", class: `icon-pick${n === value ? " on" : ""}`, "aria-label": n, html: window.OpenSkyIcons ? window.OpenSkyIcons.svg(n) : "",
      onclick: (e) => { box.querySelectorAll(".icon-pick").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); onpick(n); } })));
    return box;
  }

  function select(options, value, onpick) {
    const s = el("select", { class: "input", onchange: (e) => onpick(e.target.value) });
    options.forEach(([v, label]) => s.append(el("option", { value: v, selected: v === value }, label)));
    return s;
  }
  const section = (id, iconName, title, sub, ...body) => el("section", { class: "card", id }, el("header", { class: "card-head" }, icon(iconName, "card-ic"), el("div", {}, el("h2", {}, title), sub ? el("p", {}, sub) : null)), ...body);
  const row = (dotColor, title, sub, onclick, extra) => el("button", { type: "button", class: "row", onclick }, el("span", { class: "dot", style: `--c:${dotColor}` }), el("span", { class: "row-main" }, el("b", {}, title), sub ? el("small", {}, sub) : null), extra || icon("chevron", "row-go"));

  /* ---------------- bottom sheet ---------------- */
  function sheet(title, build, actions) {
    const close = () => { back.classList.remove("show"); setTimeout(() => back.remove(), 250); document.body.classList.remove("noscroll"); };
    const body = el("div", { class: "sheet-body" });
    const foot = el("div", { class: "sheet-foot" });
    const back = el("div", { class: "sheet-back", onclick: (e) => { if (e.target === back) close(); } },
      el("div", { class: "sheet", role: "dialog", "aria-label": title }, el("div", { class: "grab" }), el("h3", {}, title), body, foot));
    build(body);
    actions.forEach(([label, cls, fn]) => foot.append(el("button", { type: "button", class: `btn ${cls}`, onclick: () => { if (fn() !== false) close(); } }, label)));
    document.body.append(back);
    document.body.classList.add("noscroll");
    requestAnimationFrame(() => back.classList.add("show"));
    return close;
  }

  /* ---------------- sign in with the settings password ---------------- */
  async function showPair(err) {
    let password = false;
    try { password = (await (await fetch("/api/access")).json()).password; } catch (e) { /* the code page says what's wrong */ }
    if (password) showSignIn(); else showCode(err);
  }

  function showSignIn() {
    const input = el("input", { type: "password", class: "input", autocomplete: "current-password", "aria-label": "Password" });
    const remember = el("input", { type: "checkbox", checked: true });
    const msg = el("p", { class: "pair-msg", role: "alert" });
    const form = el("form", { class: "signin", onsubmit: async (e) => {
      e.preventDefault();
      if (!input.value || busy) return;
      busy = true;
      try { await api("POST", "/api/login", { password: input.value, remember: remember.checked }); busy = false; load(); }
      catch (x) { busy = false; msg.textContent = x.message; msg.className = "pair-msg bad"; input.select(); }
    } }, field("Password", input), el("label", { class: "check" }, remember, "Stay signed in on this computer"), msg,
      el("button", { type: "submit", class: "btn primary block" }, "Sign in"));
    $app.replaceChildren(el("div", { class: "pair" },
      el("img", { class: "brand-icon", src: "icon.png", alt: "OpenSky" }),
      el("h1", {}, "OpenSky settings"),
      el("p", { class: "lead" }, "Enter your settings password."),
      form,
      el("button", { type: "button", class: "link", onclick: () => showCode() }, "Forgot it? Use the code on the screen")));
    input.focus();
  }

  /* ---------------- pairing ---------------- */
  function showCode(err) {
    $app.innerHTML = "";
    const input = el("input", { class: "code-input", inputmode: "numeric", pattern: "[0-9]*", maxlength: "6", autocomplete: "one-time-code", "aria-label": "Pairing code" });
    const boxes = el("div", { class: "code-boxes", onclick: () => input.focus() });
    const draw = () => { boxes.innerHTML = ""; for (let i = 0; i < 6; i++) boxes.append(el("span", { class: i === input.value.length ? "cur" : "" }, input.value[i] || "")); };
    const msg = el("p", { class: "pair-msg" }, err || "");
    const go = el("button", { type: "button", class: "btn primary big", disabled: true }, "Connect");
    const submit = async () => {
      if (input.value.length !== 6 || busy) return;
      busy = true; go.textContent = "Connecting…"; go.disabled = true;
      try { await api("POST", "/api/pair", { code: input.value }); busy = false; load(); }
      catch (e) { busy = false; msg.textContent = e.message; msg.className = "pair-msg bad"; input.value = ""; draw(); go.textContent = "Connect"; boxes.classList.remove("shake"); void boxes.offsetWidth; boxes.classList.add("shake"); }
    };
    input.addEventListener("input", () => { input.value = input.value.replace(/\D/g, "").slice(0, 6); draw(); go.disabled = input.value.length !== 6; msg.textContent = ""; if (input.value.length === 6) submit(); });
    go.onclick = submit;
    $app.append(el("div", { class: "pair" },
      el("img", { class: "brand-icon", src: "icon.png", alt: "OpenSky" }),
      el("h1", {}, "Connect to your OpenSky"),
      el("p", { class: "lead" }, "Type the 6-digit code shown on the screen."),
      el("div", { class: "code-wrap" }, boxes, input), msg, go,
      el("p", { class: "fine" }, "Only phones that know the code can change your screen. The code changes every time setup opens.")));
    draw();
    setTimeout(() => input.focus(), 300);
  }

  /* ---------------- main ---------------- */
  async function load() {   // (returns a promise; the backup restore waits on it)
    try {
      const d = await api("GET", "/api/state");
      S = d.settings; rev = d.rev || ""; secretsSet = new Set(d.secretsSet || []); shown = d.shown || {}; pending = {}; info = d; dirty = false; saved = false;
      CH = d.chores && Array.isArray(d.chores.chores) ? d.chores : { chores: [], rewards: {}, icons: {} }; chDirty = false; renames = [];
      ML = d.meals && Array.isArray(d.meals.saved) ? d.meals : { saved: [] }; mlDirty = false;
      speak();
      if (!S.meals || typeof S.meals !== "object") S.meals = {};
      for (const k of ["family", "locale", "location", "weather", "header", "calendar", "lists", "photos", "pickup", "wordgame", "embeds", "cameras"]) if (!S[k] || typeof S[k] !== "object") S[k] = {};
      if (!Array.isArray(S.pages)) S.pages = ["home", "calendar", "lists", "timer"];
      if (!Array.isArray(S.profiles)) S.profiles = [];
      if (!Array.isArray(S.calendar.sources)) S.calendar.sources = [];
      if (!Array.isArray(S.lists.lists)) S.lists.lists = [];
      render();
    } catch (e) { if (!/pair/i.test(e.message)) $app.replaceChildren(el("div", { class: "pair" }, el("h1", {}, "Couldn't load"), el("p", { class: "lead" }, e.message), el("button", { class: "btn primary big", onclick: load }, "Try again"))); }
  }

  const NAV = [["Your screen", [["family", "Family"], ["calendars", "Calendars"], ["lists", "Lists"], ["chores", "Chores"], ["meals", "Meals"], ["food", "Food"], ["photos", "Photos"]]],
    ["Display", [["pages", "Pages"], ["web", "Web pages"], ["cameras", "Cameras"], ["extras", "Extras"]]],
    ["System", [["backup", "Backup"], ["access", "Sign-in and access"]]]];
  function showSection(id) {
    current = NAV.some(([, items]) => items.some(([k]) => k === id)) ? id : "family";
    document.querySelectorAll(".card").forEach((c) => c.classList.toggle("current", c.id === current));
    document.querySelectorAll(".jump a").forEach((a) => a.classList.toggle("current", a.getAttribute("href") === `#${current}`));
  }

  function render() {
    const y = window.scrollY;
    $app.innerHTML = "";
    $app.append(
      el("header", { class: "top" }, el("div", { class: "brand" }, el("img", { class: "brand-icon sm", src: "icon.png", alt: "" }), el("div", {}, el("b", {}, "OpenSky"), el("small", {}, S.family.name || "Setup")))),
      el("nav", { class: "jump" }, ...NAV.flatMap(([group, items]) => [el("span", { class: "group" }, group), ...items.map(([id, t]) => el("a", { href: `#${id}`, onclick: () => { showSection(id); if (wide()) window.scrollTo(0, 0); } }, t))])),
      familyCard(), calendarsCard(), listsCard(), choresCard(), mealsCard(), foodCard(), photosCard(), pagesCard(), webCard(), camerasCard(), extrasCard(), backupCard(), accessCard(),
      el("p", { class: "fine end" }, "Changes reach the screen when you tap Finish."),
      el("div", { class: "bar" }));
    renderBar();
    showSection(current);
    window.scrollTo(0, y);
  }

  function renderBar() {
    const bar = document.querySelector(".bar");
    if (!bar) return;
    bar.innerHTML = "";
    // on a computer with a password, one button saves and updates the screen, and the page stays
    const desk = wide() && info.access && info.access.password;
    if (dirty) {
      bar.append(el("span", { class: "bar-note" }, "Unsaved changes"));
      if (wide()) bar.append(el("button", { type: "button", class: "btn", onclick: () => { dirty = false; load(); } }, "Discard"));
      bar.append(el("button", { type: "button", class: "btn primary", onclick: desk ? async () => { if (await save()) apply(); } : save }, desk ? "Save and update screen" : "Save"));
    } else {
      bar.append(el("span", { class: "bar-note" }, saved ? "Saved ✓" : "All saved"));
      if (!desk) bar.append(el("button", { type: "button", class: "btn primary", onclick: finish }, "Finish"));
      else if (saved) bar.append(el("button", { type: "button", class: "btn primary", onclick: apply }, "Update screen"));
    }
  }

  async function apply() {
    try {
      const r = await api("POST", "/api/done");
      saved = false; renderBar();
      toast(r.restarting ? "Saved — the screen is restarting" : "Saved. Restart OpenSky on the Pi to see the changes (opensky restart).", "good");
    } catch (e) { toast(e.message, "bad"); }
  }

  async function save() {
    if (busy) return false;
    busy = true;
    const btn = document.querySelector(".bar .btn.primary"); if (btn) { btn.textContent = "Saving…"; btn.disabled = true; }
    try {
      const r = await api("POST", "/api/save", { settings: S, rev, secrets: pending, ...(chDirty ? { chores: { chores: CH.chores, rewards: CH.rewards } } : {}), ...(renames.length ? { renames } : {}), ...(mlDirty ? { meals: { saved: ML.saved } } : {}) });
      rev = r.rev || ""; secretsSet = new Set(r.secretsSet || []); shown = r.shown || {}; pending = {}; dirty = false; saved = true; busy = false; chDirty = false; renames = [];
      if (r.chores && Array.isArray(r.chores.chores)) CH = r.chores;
      if (r.meals && Array.isArray(r.meals.saved)) ML = r.meals;
      mlDirty = false;   // (as saved: new chores now have their ids, so their ticks stay theirs)
      toast("Saved", "good"); render();
      return true;
    } catch (e) { busy = false; toast(e.message, "bad"); renderBar(); return false; }
  }

  async function finish() {
    if (busy) return;
    busy = true;
    try {
      const r = await api("POST", "/api/done");
      $app.innerHTML = "";
      $app.append(el("div", { class: "pair done" }, el("div", { class: "logo good" }, icon("check")),
        el("h1", {}, "All set!"),
        el("p", { class: "lead" }, r.restarting ? "Your screen is restarting with the new settings — give it about half a minute." : "Saved. Restart OpenSky on the Pi to see the changes (opensky restart)."),
        el("p", { class: "fine" }, "To change things later: Settings → Set up from your phone.")));
    } catch (e) { busy = false; toast(e.message, "bad"); }
  }

  /* ---------------- sections ---------------- */
  function familyCard() {
    const loc = S.location, place = el("div", { class: "place" });
    const drawPlace = () => {
      place.innerHTML = "";
      place.append(el("div", { class: "place-now" }, el("b", {}, loc.name || "Not set"), el("small", {}, loc.latitude != null ? "Weather, °F/°C and clock follow this" : "Needed for the weather")),
        el("button", { type: "button", class: "btn small", onclick: pickPlace }, loc.name ? "Change" : "Choose"));
    };
    const pickPlace = () => {
      let results = el("div", { class: "results" });
      const q = text("", () => {}, { placeholder: "Town or city, e.g. Boston", enterkeyhint: "search" });
      const search = async () => {
        results.replaceChildren(el("p", { class: "hint" }, "Looking…"));
        try {
          const d = await api("GET", `/api/geocode?q=${encodeURIComponent(q.value)}`);
          results.replaceChildren(...(d.results.length ? d.results.map((r) => el("button", { type: "button", class: "row", onclick: () => { applyPlace(r); close(); } },
            el("span", { class: "row-main" }, el("b", {}, r.name), el("small", {}, [r.admin1, r.country].filter(Boolean).join(", "))), icon("chevron", "row-go"))) : [el("p", { class: "hint" }, "Nothing found — try a nearby bigger town.")]));
        } catch (e) { results.replaceChildren(el("p", { class: "hint bad" }, e.message)); }
      };
      q.addEventListener("keydown", (e) => { if (e.key === "Enter") search(); });
      const close = sheet("Where are you?", (b) => { b.append(el("div", { class: "search" }, q, el("button", { type: "button", class: "btn primary", onclick: search }, "Search")), results); setTimeout(() => q.focus(), 300); }, [["Cancel", "", () => {}]]);
    };
    const applyPlace = (r) => {
      const us = r.country_code === "US";
      loc.name = us && r.admin1 ? `${r.name}, ${r.admin1}` : [r.name, r.country].filter(Boolean).join(", ");
      loc.latitude = Math.round(r.latitude * 10000) / 10000; loc.longitude = Math.round(r.longitude * 10000) / 10000;
      S.locale.units = ["US", "LR", "MM"].includes(r.country_code) ? "imperial" : "metric";
      if (r.country_code) { S.locale.country = r.country_code; if (S.calendar.holidays !== "none" && !/^(https?|webcal):/i.test(String(S.calendar.holidays || ""))) S.calendar.holidays = r.country_code; }
      S.locale.timeFormat = ["US", "CA", "AU", "NZ", "PH", "IN", "MX"].includes(r.country_code) ? 12 : 24;
      if (r.timezone && info.timezone && r.timezone !== info.timezone) toast(`Heads-up: the Pi's clock is set to ${info.timezone}`, "");
      change(); render();
    };
    drawPlace();
    return section("family", "family", "Your family", "Shown at the top of the screen",
      field("Family name", text(S.family.name, (v) => { S.family.name = v; change(); }, { placeholder: "e.g. The Smiths", maxlength: "40" })),
      peopleCard(),
      el("div", { class: "field" }, el("span", { class: "label" }, "Town (for the weather)"), place),
      el("div", { class: "two" },
        field("Temperature", seg([["imperial", "°F"], ["metric", "°C"]], S.locale.units || "imperial", (v) => { S.locale.units = v; change(); })),
        field("Clock", seg([[12, "12-hour"], [24, "24-hour"]], S.locale.timeFormat === 24 ? 24 : 12, (v) => { S.locale.timeFormat = v; change(); }))),
      field("Week starts on", seg([[0, "Sunday"], [1, "Monday"]], S.locale.firstDayOfWeek === 1 ? 1 : 0, (v) => { S.locale.firstDayOfWeek = v; change(); })),
      field("Language", select(Object.entries((window.OpenSkyI18n && window.OpenSkyI18n.NAMES) || { en: "English" }), (S.locale.language || "en").slice(0, 2), (v) => {
        S.locale.language = v;
        S.locale.locale = `${v}-${S.locale.country || { en: "US", es: "ES", fr: "FR", de: "DE", pt: "BR" }[v]}`;   // dates and times on the screen
        change(); speak(); render();
      }), "The screen and this page; dates follow it too."));
  }
  // this page in the family's language (the screen's is set when it restarts)
  function speak() {
    const I = window.OpenSkyI18n;
    if (!I) return;
    I.set((S && S.locale && S.locale.language) || "en");
    document.documentElement.lang = I.lang;
    // (the family's own names in the rows — calendars, lists, people, chores, meals — stay as typed)
    if (!speak.watching && I.lang !== "en") { speak.watching = true; I.watch(document.body, ".row-main > b, .person, .brand small, .place-now b"); }
  }

  /* ---------------- people (profiles): name + color; calendars and lists link to them by name ---------------- */
  const linked = (x) => (Array.isArray(x.profiles) ? x.profiles : []);
  const countFor = (name) => [S.calendar.sources.filter((c) => linked(c).includes(name)).length, S.lists.lists.filter((l) => linked(l).includes(name)).length];
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  // "Who is it for?": one round button per person (initial on their color); several can be on. Nothing shown until there are people.
  function whoField(selected, onchange) {
    if (!S.profiles.length) return document.createDocumentFragment();
    const on = new Set(selected), box = el("div", { class: "people-pick" });
    S.profiles.forEach((p) => {
      const b = el("button", { type: "button", class: `person${on.has(p.name) ? " on" : ""}`, "aria-label": p.name, "aria-pressed": String(on.has(p.name)), onclick: () => {
        if (on.has(p.name)) on.delete(p.name); else on.add(p.name);
        b.classList.toggle("on", on.has(p.name)); b.setAttribute("aria-pressed", String(on.has(p.name)));
        onchange(S.profiles.map((q) => q.name).filter((n) => on.has(n)));
      } }, el("span", { class: "initial", style: `--c:${hex(p.color || "blue")}` }, Array.from(p.name)[0].toUpperCase()), p.name);
      box.append(b);
    });
    return el("div", { class: "field" }, el("span", { class: "label" }, "Who is it for?"), box, el("span", { class: "hint" }, "Tapping a person's circle at the top of the screen shows only their calendars and lists."));
  }
  function whoColor(st) {
    const syncBox = el("div"), colorBox = el("div");
    const onePerson = () => (st.who.length === 1 ? S.profiles.find((q) => q.name === st.who[0]) : null);
    const drawColor = () => colorBox.replaceChildren(...(st.sync && onePerson() ? [] : [colorField(st.color, (v) => { st.color = v; })]));
    const drawSync = () => {
      const p = onePerson();
      syncBox.replaceChildren(...(p ? [el("div", { class: "line top" }, el("span", {}, el("b", {}, `Use ${p.name}'s color`), el("small", {}, "The calendar's color follows theirs")),
        toggle(st.sync, (v) => { st.sync = v; drawColor(); }, `Use ${p.name}'s color`))]
        : S.profiles.length ? [el("p", { class: "hint" }, "Choose one person to use their color for this calendar.")] : []));
      drawColor();
    };
    drawSync();
    return el("div", {}, whoField(st.who, (n) => { st.who = n; drawSync(); }), syncBox, colorBox);
  }
  const setLinks = (x, names) => { if (names.length) x.profiles = names; else delete x.profiles; };

  function peopleCard() {
    const rows = el("div", { class: "rows" });
    S.profiles.forEach((p, i) => { const [c, l] = countFor(p.name); rows.append(row(hex(p.color || "blue"), p.name, `${plural(c, "calendar")} · ${plural(l, "list")}`, () => editPerson(i))); });
    if (!S.profiles.length) rows.append(el("p", { class: "empty" }, "No one yet."));
    return el("div", { class: "field", id: "people" }, el("span", { class: "label" }, "People"),
      el("span", { class: "hint" }, "A circle for each person at the top of the screen; tap it to see just their calendars and lists."),
      rows, el("button", { type: "button", class: "add", onclick: addPerson }, icon("plus"), "Add a person"),
      S.profiles.length ? el("span", { class: "hint" }, "Choose who each calendar and list is for when you add or change it below.") : null);
  }

  // A person's photo: chosen on the phone, cropped to a square and shrunk to 128px so it stays small in opensky.json
  function photoField(current, onchange) {
    let photo = current || "";
    const prev = el("span", { class: "photo-prev" }), msg = el("span", { class: "hint" });
    const paint = () => { prev.style.backgroundImage = photo ? `url("${photo}")` : ""; rm.hidden = !photo; };
    const file = el("input", { type: "file", accept: "image/*", class: "hidden-file", onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const bmp = await createImageBitmap(f), side = Math.min(bmp.width, bmp.height), c = document.createElement("canvas");
        c.width = c.height = 128;
        c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
        photo = c.toDataURL("image/jpeg", 0.85); msg.textContent = ""; onchange(photo); paint();
      } catch (x) { msg.textContent = "That file isn't a picture this phone can read."; }
    } });
    const rm = el("button", { type: "button", class: "btn", onclick: () => { photo = ""; onchange(""); paint(); } }, "Remove photo");
    paint();
    return el("div", { class: "field" }, el("span", { class: "label" }, "Photo"),
      el("div", { class: "photo-row" }, prev, el("button", { type: "button", class: "btn", onclick: () => file.click() }, "Choose a photo"), rm, file), msg);
  }

  function addPerson() {
    const d = { name: "", color: COLORS[S.profiles.length % COLORS.length], photo: "" };
    const err = el("p", { class: "err" });
    sheet("Add a person", (b) => b.append(field("Name", text("", (v) => { d.name = v.trim(); }, { placeholder: "e.g. Mom, Zoe", maxlength: "20" })), colorField(d.color, (c) => { d.color = c; }), photoField("", (v) => { d.photo = v; }), err),
      [["Cancel", "", () => {}], ["Add", "primary", () => {
        const bad = nameOk(d.name, S.profiles.map((p) => p.name));
        if (bad) { err.textContent = bad; return false; }
        S.profiles.push(d.photo ? { name: d.name, color: d.color, photo: d.photo } : { name: d.name, color: d.color }); change(); render();
      }]]);
  }

  function editPerson(i) {
    const p = S.profiles[i], was = p.name;
    let name = p.name, color = p.color || "blue", photo = p.photo || "";
    const err = el("p", { class: "err" });
    sheet(p.name, (b) => b.append(field("Name", text(p.name, (v) => { name = v.trim(); }, { maxlength: "20" })), colorField(color, (c) => { color = c; }), photoField(photo, (v) => { photo = v; }), err),
      [["Remove", "danger", () => {   // their calendars and lists stay; they just aren't linked to this person any more
        S.profiles.splice(i, 1);
        [...S.calendar.sources, ...S.lists.lists].forEach((x) => { setLinks(x, linked(x).filter((n) => n !== was)); if (linked(x).length !== 1) delete x.colorFromProfile; });
        change(); render();
      }], ["Done", "primary", () => {
        const bad = nameOk(name, S.profiles.filter((_, j) => j !== i).map((q) => q.name));
        if (bad) { err.textContent = bad; return false; }
        p.name = name; p.color = color;
        if (photo) p.photo = photo; else delete p.photo;
        if (name !== was) {
          [...S.calendar.sources, ...S.lists.lists].forEach((x) => setLinks(x, linked(x).map((n) => (n === was ? name : n))));
          // their chores, ticks and reward follow them (the Pi renames the ticks when this is saved)
          CH.chores.forEach((c) => { if (c.who === was) c.who = name; });
          if (CH.rewards[was]) { CH.rewards[name] = CH.rewards[was]; delete CH.rewards[was]; }
          renames.push([was, name]); chDirty = true;
        }
        change(); render();
      }]]);
  }

  const shownColor = (c) => { const p = c.colorFromProfile && linked(c).length === 1 ? S.profiles.find((q) => q.name === linked(c)[0]) : null; return (p && p.color) || c.color; };

  function calendarsCard() {
    const cal = S.calendar, list = el("div", { class: "rows" });
    const kind = (c) => c.type === "local" ? "On this screen · add & edit on the screen" : c.type === "caldav" ? "iCloud / CalDAV · add & edit" : c.type === "google" ? `Google${c.readOnly ? " · view only" : " · add & edit"}` : c.type === "outlook" ? `Outlook${c.readOnly ? " · view only" : " · add & edit"}` : "Calendar link · read-only";
    cal.sources.forEach((c, i) => list.append(row(hex(shownColor(c) || "blue"), c.name, kind(c), () => editCalendar(i))));
    if (!cal.sources.length) list.append(el("p", { class: "empty" }, "No calendars yet."));
    // Public holidays: a country (its name in the phone's language), a holiday calendar's link, or off; and how they show
    const holidaysBox = el("div");
    const isLink = (v) => /^(https?|webcal):\/\//i.test(String(v || "").trim());
    let linkMode = isLink(cal.holidays);
    function drawHolidays() {
      let dn = null; try { dn = new Intl.DisplayNames([document.documentElement.lang || navigator.language || "en", "en"], { type: "region" }); } catch (e) { /* codes */ }
      const name = (c) => { try { return (dn && dn.of(c)) || c; } catch (e) { return c; } };
      const countries = (info.countries || ["US"]).map((c) => [c, name(c)]).sort((a, b) => a[1].localeCompare(b[1]));
      const cur = linkMode ? "link" : cal.holidays === "none" ? "none" : String(cal.holidays || "US").toUpperCase();
      const rows = [field("Public holidays", select([["none", "Off"], ["link", "My own holiday calendar (a link)"], ...countries], cur, (v) => {
        linkMode = v === "link";
        if (!linkMode) { cal.holidays = v; if (v !== S.locale.country) delete cal.holidaysRegion; }
        else if (!isLink(cal.holidays)) cal.holidays = "none";   // until a link is pasted
        change(); drawHolidays();
      }), "On the calendar and the countdown pill. They also move trash & recycling days (Extras).")];
      if (linkMode) rows.push(field("Holiday calendar link", el("input", { type: "url", class: "input", autocomplete: "off", autocapitalize: "off", inputmode: "url", placeholder: "https://… or webcal://… (.ics)", value: isLink(cal.holidays) ? cal.holidays : "",
        oninput: (e) => { const v = e.target.value.trim(); cal.holidays = isLink(v) ? v : "none"; change(); } }), "Any public holiday calendar, e.g. one from Google Calendar or your government's website."));
      if (cur !== "none") rows.push(field("Holidays show as", seg([["event", "Events"], ["day", "Shaded days"]], cal.holidayStyle === "day" ? "day" : "event", (v) => { if (v === "day") cal.holidayStyle = "day"; else delete cal.holidayStyle; change(); }),
        "Shaded days: the day is tinted, with the holiday's name, instead of an event."));
      holidaysBox.replaceChildren(...rows);
    }
    drawHolidays();
    return section("calendars", "calendar", "Calendars", "Each with its own color",
      list,
      el("button", { type: "button", class: "add", onclick: addCalendar }, icon("plus"), "Add a calendar"),
      holidaysBox,
      field("Calendar page opens on", seg([["month", "Month"], ["agenda", "Agenda"]], cal.view === "agenda" ? "agenda" : "month", (v) => { cal.view = v; change(); }),
        "Agenda: every event from today on, in order. The page has a switch for both."),
      field("Past events", seg([["fade", "Faded"], ["grey", "Greyed out"], ["hide", "Hidden"]], ["grey", "hide"].includes(cal.pastEvents) ? cal.pastEvents : "fade", (v) => { if (v === "fade") delete cal.pastEvents; else cal.pastEvents = v; change(); }),
        "Events that are over, on the calendar and Home. Greyed out also greys the days already gone."));
  }

  function nameOk(name, taken) {
    if (!name) return "Please give it a name";
    if (/[.]/.test(name)) return "Names can't contain a dot";
    if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) return "That name is already used";
    return null;
  }

  function addCalendar() {
    const d = { kind: "link", name: "", link: "", server: "icloud", url: "", user: "", pass: "", remote: "",
      g: null, gcals: null, gcal: "", gurl: "", cid: "", csec: "", gaddr: "", gbusy: false, gerr: "",
      o: null, ocals: null, ocal: "", ocid: "", ocode: null, obusy: false, oerr: "" };
    d.st = { color: COLORS[S.calendar.sources.length % COLORS.length], who: [], sync: false };
    const err = el("p", { class: "err" });
    sheet("Add a calendar", (b) => {
      const parts = el("div");
      const draw = () => {
        parts.replaceChildren(
          ...(d.kind === "google" ? [googleBox()] : []),
          ...(d.kind === "outlook" ? [outlookBox()] : []),
          ...((d.kind !== "google" || d.gcals) && (d.kind !== "outlook" || d.ocals) ? [
            field("Name", text(d.name, (v) => { d.name = v.trim(); d.named = true; }, { placeholder: d.kind === "local" ? "e.g. Family" : "e.g. Mom, School, Soccer" })),
            whoColor(d.st)] : []),
          ...(d.kind === "link" ? [
            field("Calendar link", el("textarea", { class: "input", rows: "3", placeholder: "https://… or webcal://…", oninput: (e) => { d.link = e.target.value.trim(); } }), "Kept private on the Pi."),
            el("details", { class: "help" }, el("summary", {}, "Where do I find the link?"),
              el("p", {}, el("b", {}, "Google: "), "on a computer, Settings → your calendar → Integrate calendar → Secret address in iCal format."),
              el("p", {}, el("b", {}, "Outlook: "), "Settings → Calendar → Shared calendars → Publish a calendar → the ICS link."),
              el("p", {}, el("b", {}, "iCloud (read-only): "), "Calendar app → ⓘ next to the calendar → Public Calendar → Share link."),
              el("p", {}, "School and team calendars usually have an “iCal”, “ICS” or “Subscribe” link."))
          ] : []),
          ...(d.kind === "caldav" ? [
            field("Service", select([["icloud", "iCloud"], ["fastmail", "Fastmail"], ["other", "Nextcloud / other CalDAV"]], d.server, (v) => { d.server = v; draw(); })),
            ...(d.server === "other" ? [field("Server address", text(d.url, (v) => { d.url = v.trim(); }, { placeholder: "https://your-server/remote.php/dav/", inputmode: "url" }))] : []),
            field(d.server === "icloud" ? "Apple ID (email)" : "Username", text(d.user, (v) => { d.user = v.trim(); }, { inputmode: "email", autocapitalize: "off" })),
            field(d.server === "icloud" ? "App-specific password" : "Password (an app password if you have one)", el("input", { type: "password", class: "input", autocomplete: "off", oninput: (e) => { d.pass = e.target.value.trim(); } }),
              d.server === "icloud" ? "Not your Apple ID password: make one at appleid.apple.com → Sign-In and Security → App-Specific Passwords." : null),
            field("Calendar's name in your calendar app", text(d.remote, (v) => { d.remote = v.trim(); }, { placeholder: "Same as the name above if empty" }))
          ] : []),
          ...(d.kind === "local" ? [el("p", { class: "hint" }, "Events are kept on the Pi — no account needed. Add and edit them right on the screen.")] : []),
          err);
      };
      // Google: sign in once (guided), then pick one of the account's calendars
      const googleBox = () => {
        const box = el("div", { class: "gbox" });
        const run = async (fn) => { d.gbusy = true; d.gerr = ""; draw(); try { await fn(); } catch (e) { d.gerr = e.message; } d.gbusy = false; draw(); };
        if (!d.g) { box.append(el("p", { class: "hint" }, "Checking Google…")); api("GET", "/api/google").then((g) => { d.g = g; draw(); }, (e) => { d.gerr = e.message; d.g = { clientSet: false, signedIn: false }; draw(); }); return box; }
        if (d.g.signedIn) {
          if (!d.gcals && !d.gbusy && !d.gerr) run(async () => { d.gcals = (await api("GET", "/api/google/calendars")).calendars; });
          if (d.gcals) {
            const taken = (n) => S.calendar.sources.some((x) => x.name.toLowerCase() === n.toLowerCase());
            const pick = (id) => { d.gcal = id; const c = d.gcals.find((x) => x.id === id); if (c && !d.named) d.name = c.primary ? (taken("Family") ? "Google" : "Family") : c.name.slice(0, 30); };
            if (!d.gcal && d.gcals.length) pick(d.gcals[0].id);
            box.append(el("p", { class: "good-note" }, "Signed in to Google ✓"),
              field("Which Google calendar?", select(d.gcals.map((c) => [c.id, `${c.primary ? "Main calendar" : c.name}${c.canEdit ? "" : " (view only)"}`]), d.gcal, (v) => { pick(v); draw(); })));
          }
        } else {
          box.append(el("details", { class: "help", open: !d.g.clientSet },
            el("summary", {}, "First: your own Google key (once, about 5 minutes)"),
            el("p", {}, "Google asks every MagicMirror screen to have its own key. On a computer, open console.cloud.google.com and:"),
            el("ol", { class: "steps" },
              el("li", {}, "Create a project (any name, e.g. OpenSky)."),
              el("li", {}, "APIs & Services → Library → “Google Calendar API” → Enable."),
              el("li", {}, "APIs & Services → OAuth consent screen (Google also calls it “Google Auth platform”) → Get started: app name “OpenSky”, your email, audience “External”."),
              el("li", {}, "OAuth consent screen → Branding: app name, support email, home page and privacy policy links (any web address, e.g. https://github.com/CosmoJM/OpenSky), add that domain (github.com) under Authorized domains, and your email → Save. Google won't let you publish without these."),
              el("li", {}, "APIs & Services → OAuth consent screen → Audience → Publish app → In production (otherwise the sign-in stops working after 7 days)."),
              el("li", {}, "OAuth consent screen → Clients → Create client → type “Desktop app” → copy the Client ID and Client secret below.")),
            el("p", {}, "More detail: ", el("a", { href: "https://cosmojm.github.io/OpenSky/google-calendar.html", target: "_blank", rel: "noopener" }, "the Google Calendar setup guide"), ".")));
          if (!d.g.clientSet) box.append(
            field("Client ID", text(d.cid, (v) => { d.cid = v.trim(); }, { placeholder: "….apps.googleusercontent.com", autocapitalize: "off" })),
            field("Client secret", el("input", { type: "password", class: "input", autocomplete: "off", value: d.csec, oninput: (e) => { d.csec = e.target.value.trim(); } })));
          if (!d.gurl) box.append(el("button", { type: "button", class: "btn primary block", disabled: d.gbusy, onclick: () => run(async () => { d.gurl = (await api("POST", "/api/google/start", d.g.clientSet ? {} : { clientId: d.cid, clientSecret: d.csec })).url; d.g.clientSet = true; }) }, d.gbusy ? "One moment…" : "Get the Google sign-in"));
          else box.append(
            el("a", { class: "btn primary block", href: d.gurl, target: "_blank", rel: "noopener" }, "Sign in with Google"),
            el("p", { class: "hint" }, "Google may say it hasn't verified the app — it's your own key: tap Advanced → Go to OpenSky, then allow both permissions. At the end your browser shows a page that can't be reached (http://127.0.0.1…). That's expected: copy that whole address and paste it here."),
            el("textarea", { class: "input", rows: "3", placeholder: "http://127.0.0.1:53682/?code=…", oninput: (e) => { d.gaddr = e.target.value.trim(); } }, d.gaddr),
            el("button", { type: "button", class: "btn primary block", disabled: d.gbusy, onclick: () => run(async () => { const r = await api("POST", "/api/google/finish", { address: d.gaddr }); d.gcals = r.calendars; d.g.signedIn = true; }) }, d.gbusy ? "Signing in…" : "Finish sign-in"));
        }
        if (d.gerr) box.append(el("p", { class: "err" }, d.gerr));
        return box;
      };
      // Outlook / Microsoft 365: sign in with a code (on any phone or computer), then pick one of the account's calendars
      const outlookBox = () => {
        const box = el("div", { class: "gbox" });
        const run = async (fn) => { d.obusy = true; d.oerr = ""; draw(); try { await fn(); } catch (e) { d.oerr = e.message; d.ocode = null; } d.obusy = false; draw(); };
        if (!d.o) { box.append(el("p", { class: "hint" }, "Checking Outlook…")); api("GET", "/api/outlook").then((o) => { d.o = o; d.ocid = o.clientId || ""; draw(); }, (e) => { d.oerr = e.message; d.o = { signedIn: false }; draw(); }); return box; }
        if (d.o.signedIn && !d.ocals && !d.obusy && !d.oerr) run(async () => { d.ocals = (await api("GET", "/api/outlook/calendars")).calendars; });
        if (d.ocals) {
          const taken = (n) => S.calendar.sources.some((x) => x.name.toLowerCase() === n.toLowerCase());
          const pick = (id) => { d.ocal = id; const c = d.ocals.find((x) => x.id === id); if (c && !d.named) d.name = (c.primary ? (taken("Family") ? "Outlook" : "Family") : c.name).slice(0, 30); };
          if (!d.ocal && d.ocals.length) pick((d.ocals.find((c) => c.primary) || d.ocals[0]).id);
          box.append(el("p", { class: "good-note" }, "Signed in to Outlook ✓"),
            field("Which Outlook calendar?", select(d.ocals.map((c) => [c.id, `${c.name}${c.canEdit ? "" : " (view only)"}`]), d.ocal, (v) => { pick(v); draw(); })));
        } else if (!d.o.signedIn) {
          box.append(el("p", { class: "hint" }, "Advanced: needs a free app registration with Microsoft (about 10 minutes on a computer). Only want to see an Outlook calendar? Add its published link (ICS) under Link instead."),
            el("details", { class: "help", open: !d.ocid },
            el("summary", {}, "First: register OpenSky with Microsoft (once, about 5 minutes)"),
            el("p", {}, "On a computer, open portal.azure.com (sign in with the same Microsoft account) and:"),
            el("ol", { class: "steps" },
              el("li", {}, "Search “App registrations” → New registration: name “OpenSky”; supported accounts: “Accounts in any organizational directory and personal Microsoft accounts”; no redirect address → Register."),
              el("li", {}, "Authentication → Advanced settings → “Allow public client flows” → Yes → Save."),
              el("li", {}, "API permissions → Add a permission → Microsoft Graph → Delegated → Calendars.ReadWrite → Add."),
              el("li", {}, "Overview → copy the Application (client) ID below.")),
            el("p", {}, "More detail: ", el("a", { href: "https://cosmojm.github.io/OpenSky/outlook-calendar.html", target: "_blank", rel: "noopener" }, "the Outlook setup guide"), ".")));
          if (!d.ocode) box.append(
            field("Application (client) ID", text(d.ocid, (v) => { d.ocid = v.trim(); }, { placeholder: "1a2b3c4d-…", autocapitalize: "off" })),
            el("button", { type: "button", class: "btn primary block", disabled: d.obusy, onclick: () => run(async () => {
              d.ocode = await api("POST", "/api/outlook/start", { clientId: d.ocid });
              // wait for the sign-in, asking the Pi every few seconds (stops when this sheet is gone)
              const every = Math.max(3, d.ocode.interval || 5) * 1000, until = Date.now() + (d.ocode.expiresIn || 900) * 1000;
              const tick = async () => {
                if (!document.body.contains(box) && !document.querySelector(".gbox .ocode")) return;
                if (!d.ocode || d.ocals) return;
                if (Date.now() > until) { d.oerr = "The code has expired — get a new one"; d.ocode = null; draw(); return; }
                try { const r = await api("POST", "/api/outlook/poll"); if (r.calendars) { d.ocals = r.calendars; d.o.signedIn = true; d.ocode = null; draw(); return; } }
                catch (e) { d.oerr = e.message; d.ocode = null; draw(); return; }
                setTimeout(tick, every);
              };
              setTimeout(tick, every);
            }) }, d.obusy ? "One moment…" : "Get a sign-in code"));
          else box.append(
            el("p", {}, "On this phone or any computer, open ", el("a", { href: d.ocode.link, target: "_blank", rel: "noopener" }, d.ocode.link.replace(/^https?:\/\//, "")), " and enter:"),
            el("div", { class: "ocode" }, d.ocode.code),
            el("p", { class: "hint" }, "Then sign in with your Microsoft account and accept. This page carries on by itself when you're done."));
        }
        if (d.oerr) box.append(el("p", { class: "err" }, d.oerr));
        return box;
      };
      b.append(seg([["link", "Link"], ["google", "Google"], ["outlook", "Outlook"], ["caldav", "iCloud…"], ["local", "On screen"]], d.kind, (v) => { d.kind = v; draw(); }), parts);
      draw();
    }, [["Cancel", "", () => {}], ["Add", "primary", () => {
      const bad = nameOk(d.name, S.calendar.sources.map((c) => c.name)) ||
        (d.kind === "link" && !/^(https?|webcal):\/\/\S+$/i.test(d.link) ? "Paste the calendar's link (it starts with https:// or webcal://)" : null) ||
        (d.kind === "caldav" && (!d.user || !d.pass) ? "Please fill in the username and password" : null) ||
        (d.kind === "google" && !d.gcal ? "Sign in to Google and pick a calendar first" : null) ||
        (d.kind === "outlook" && !d.ocal ? "Sign in to Outlook and pick a calendar first" : null) ||
        (d.kind === "caldav" && d.server === "other" && !/^https?:\/\//.test(d.url) ? "Please add the server address" : null);
      if (bad) { err.textContent = bad; return false; }
      const src = { name: d.name, color: d.st.color };
      setLinks(src, d.st.who);
      if (d.st.sync && d.st.who.length === 1) src.colorFromProfile = true;
      if (d.kind === "local") src.type = "local";
      if (d.kind === "outlook") { src.type = "outlook"; src.calendarId = d.ocal; const c = (d.ocals || []).find((x) => x.id === d.ocal); if (c && !c.canEdit) src.readOnly = true; }
      if (d.kind === "google") { src.type = "google"; src.calendarId = d.gcal; const c = (d.gcals || []).find((x) => x.id === d.gcal); if (c && !c.canEdit) src.readOnly = true; }
      if (d.kind === "caldav") {
        src.type = "caldav";
        const url = d.server === "icloud" ? "https://caldav.icloud.com/" : d.server === "fastmail" ? "https://caldav.fastmail.com/" : d.url;
        pending[`calendar.caldav.${d.name}`] = { url, username: d.user, password: d.pass, calendar: d.remote || d.name };
      }
      if (d.kind === "link") pending[`calendar.sources.${d.name}`] = d.link;
      S.calendar.sources.push(src);
      change(); render();
    }]]);
  }

  function editCalendar(i) {
    const c = S.calendar.sources[i];
    const st = { color: c.color || "blue", who: linked(c), sync: !!c.colorFromProfile };
    sheet(c.name, (b) => {
      b.append(whoColor(st));
      if (c.type !== "local" && c.type !== "caldav" && c.type !== "google" && c.type !== "outlook") b.append(field("Replace the link", el("textarea", { class: "input", rows: "2", placeholder: isSet(`calendar.sources.${c.name}`) ? "Saved ✓ — paste a new link to replace it" : "https://… or webcal://…", oninput: (e) => { if (e.target.value.trim()) pending[`calendar.sources.${c.name}`] = e.target.value.trim(); } })));
      if (c.type === "caldav") b.append(field("New password", el("input", { type: "password", class: "input", placeholder: "Saved ✓ — type to replace", oninput: (e) => { if (e.target.value.trim()) pending[`calendar.caldav.${c.name}`] = { password: e.target.value.trim() }; } })));
      if (c.type === "local") b.append(el("p", { class: "hint" }, "Removing it here takes it off the screen. Its events stay saved on the Pi."));
    }, [["Remove", "danger", () => {
      S.calendar.sources.splice(i, 1);
      if (isSet(`calendar.sources.${c.name}`)) pending[`calendar.sources.${c.name}`] = null;
      if (isSet(`calendar.caldav.${c.name}`)) pending[`calendar.caldav.${c.name}`] = null;
      change(); render();
    }], ["Done", "primary", () => { c.color = st.color; setLinks(c, st.who); if (st.sync && st.who.length === 1) c.colorFromProfile = true; else delete c.colorFromProfile; change(); render(); }]]);
  }

  function listsCard() {
    const L = S.lists, rows = el("div", { class: "rows" });
    const where = (l) => l.provider === "todoist" ? `Todoist${l.project && l.project !== l.name ? ` · project “${l.project}”` : ""}` : l.provider === "homeassistant" ? `Home Assistant · ${l.entity || "?"}` : "On this screen";
    L.lists.forEach((l, i) => rows.append(row(hex(l.color || "blue"), l.name, where(l), () => editList(i))));
    if (!L.lists.length) rows.append(el("p", { class: "empty" }, "No lists yet."));
    const usesTodoist = L.lists.some((l) => l.provider === "todoist"), usesHA = L.lists.some((l) => l.provider === "homeassistant");
    return section("lists", "lists", "Lists", "Groceries, to-dos… the first three show on Home",
      rows,
      el("button", { type: "button", class: "add", onclick: addList }, icon("plus"), "Add a list"),
      usesTodoist ? field("Todoist API token", secretInput("lists.todoist.token", "Paste your token"), "Todoist → Settings → Integrations → Developer → API token.") : null,
      usesHA ? field("Home Assistant address", addressInput("homeassistant.url", "http://homeassistant.local:8123")) : null,
      usesHA ? field("Home Assistant token", secretInput("homeassistant.token", "Paste a long-lived access token"), "In Home Assistant: your profile → Security → Long-lived access tokens → Create token.") : null);
  }

  function addList() {
    const d = { name: "", color: COLORS[(S.lists.lists.length + 3) % COLORS.length], who: [], provider: "local", project: "", entity: "" };
    const err = el("p", { class: "err" });
    sheet("Add a list", (b) => {
      const extra = el("div");
      const draw = () => extra.replaceChildren(...(d.provider === "todoist" ? [field("Todoist project", text(d.project, (v) => { d.project = v.trim(); }, { placeholder: "Same as the list's name if empty" }))]
        : d.provider === "homeassistant" ? [field("Home Assistant to-do list", text(d.entity, (v) => { d.entity = v.trim().toLowerCase(); }, { placeholder: "todo.shopping_list", autocapitalize: "off" }), "Its entity ID (Settings → Entities in Home Assistant). Address and token go below the lists.")]
        : [el("p", { class: "hint" }, "Kept on the Pi — no account needed.")]));
      b.append(field("Name", text("", (v) => { d.name = v.trim(); }, { placeholder: "e.g. Groceries" })),
        colorField(d.color, (c) => { d.color = c; }), whoField(d.who, (n) => { d.who = n; }),
        field("Kept in", seg([["local", "This screen"], ["todoist", "Todoist"], ["homeassistant", "Home Assistant"]], d.provider, (v) => { d.provider = v; draw(); })), extra, err);
      draw();
    }, [["Cancel", "", () => {}], ["Add", "primary", () => {
      const bad = nameOk(d.name, S.lists.lists.map((l) => l.name)) || (d.provider === "homeassistant" && !/^todo\.[a-z0-9_]+$/.test(d.entity) ? "The list's entity ID looks like todo.shopping_list" : null);
      if (bad) { err.textContent = bad; return false; }
      const l = { name: d.name, color: d.color };
      setLinks(l, d.who);
      if (d.provider === "todoist") { l.provider = "todoist"; if (d.project && d.project !== d.name) l.project = d.project; }
      if (d.provider === "homeassistant") { l.provider = "homeassistant"; l.entity = d.entity; }
      S.lists.lists.push(l);
      if (!S.pages.includes("lists") && S.lists.lists.length > 3) S.pages.splice(Math.min(3, S.pages.length), 0, "lists");
      change(); render();
    }]]);
  }

  function editList(i) {
    const l = S.lists.lists[i];
    let color = l.color || "blue", who = linked(l);
    sheet(l.name, (b) => {
      b.append(colorField(color, (v) => { color = v; }), whoField(who, (n) => { who = n; }));
      if (l.provider !== "todoist") b.append(el("p", { class: "hint" }, "Removing the list takes it off the screen; its items stay saved on the Pi."));
    }, [["Remove", "danger", () => { S.lists.lists.splice(i, 1); change(); render(); }], ["Done", "primary", () => { l.color = color; setLinks(l, who); change(); render(); }]]);
  }

  // Upload to / delete from the Pi's photo folder (the folder as last saved)
  function photoManager() {
    const box = el("div", { class: "pm" }), grid = el("div", { class: "pm-grid" }), msg = el("p", { class: "hint" }), count = el("p", { class: "hint" }, "Looking…");
    const file = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", multiple: true, hidden: true, onchange: async (e) => {
      const files = [...e.target.files]; e.target.value = "";
      if (!files.length) return;
      let done = 0, failed = 0, why = "";
      add.disabled = true;
      for (const f of files) {
        msg.className = "hint"; msg.textContent = `Adding ${done + failed + 1} of ${files.length}…`;
        try {
          let r;
          try { r = await fetch(`/api/photos?name=${encodeURIComponent(f.name)}`, { method: "POST", credentials: "same-origin", headers: { "X-OpenSky": "1", "Content-Type": "application/octet-stream" }, body: f }); }
          catch (x) { throw new Error(OFFLINE); }
          if (r.status === 401) { showPair(); return; }
          if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || `Error ${r.status}`);
          done++;
        } catch (x) { failed++; why = why || `${f.name}: ${x.message}`; }
      }
      msg.className = failed ? "hint bad" : "hint";
      const added = `Added ${done} photo${done === 1 ? "" : "s"}${done ? " to the slideshow" : ""}.`;
      msg.textContent = failed ? `${added} ${failed} couldn't be added — ${why}` : added;
      add.disabled = false;
      load();
    } });
    const ask = (p) => sheet("Delete this photo?", (b) => b.append(el("img", { class: "pm-big", src: `/api/photos/${p.id}`, alt: "" }), el("p", { class: "hint" }, `${p.name} will be deleted from the Pi. It can't be brought back.`)), [
      ["Keep it", "", () => {}],
      ["Delete", "danger", () => { api("POST", "/api/photos/delete", { id: p.id }).then(load).catch((x) => { msg.className = "hint bad"; msg.textContent = x.message; }); }]]);
    // Thumbnails are the photos themselves (full size), so only a few at a time: hundreds would choke the phone
    const PAGE = 24;
    let showing = PAGE;
    const add = el("button", { type: "button", class: "btn primary block", onclick: () => file.click() }, "Add photos from this phone");
    const more = el("button", { type: "button", class: "btn block", hidden: true, onclick: () => { showing += PAGE; load(); } }, "Show more");
    async function load() {
      try {
        const d = await api("GET", "/api/photos");
        more.hidden = d.photos.length <= showing;
        grid.replaceChildren(...d.photos.slice(0, showing).map((p) => el("button", { type: "button", class: "pm-item", "aria-label": `Delete ${p.name}`, onclick: () => ask(p) },
          el("img", { src: `/api/photos/${p.id}`, loading: "lazy", alt: "" }), icon("trash", "pm-x"))));
        const where = d.folder ? ` in ${d.folder}` : "";
        count.textContent = d.photos.length ? `${d.photos.length} photo${d.photos.length === 1 ? "" : "s"}${where} — tap one to delete it` : `No photos${where} yet`;
      } catch (x) { count.textContent = x.message; }
    }
    box.append(add, file, msg, count, grid, more, el("p", { class: "hint" }, "Shows the folder as last saved. Photos on a USB stick are managed on the stick."));
    load();
    return box;
  }

  // Dropbox photos use the same connection as Dropbox backups
  function dropboxPhotos() {
    const status = el("p", { class: "hint" }, "Looking…");
    api("GET", "/api/dropbox").then((d) => {
      status.className = d.connected ? "good-note" : "hint bad";
      status.textContent = d.connected ? "Dropbox is connected ✓" : "Dropbox isn't connected yet. Connect it under Backup → Connect Dropbox.";
    }, (x) => { status.className = "hint bad"; status.textContent = x.message; });
    return el("div", {}, status,
      el("p", { class: "hint" }, "Put photos in the Photos folder inside your app's folder in Dropbox. New ones show up within about 10 minutes."));
  }

  function photosCard() {
    const P = S.photos, body = el("div");
    const mode = P.enabled === false ? "off" : P.provider === "immich" || P.provider === "dropbox" ? P.provider : "folder";
    const draw = (m) => body.replaceChildren(...(m === "folder" ? [
      field("Folder on the Pi", text(P.folder || "~/Pictures", (v) => { P.folder = v.trim(); change(); }), "Add photos below, copy them over the network — or use a USB stick:"),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "USB stick"), el("small", {}, "Photos in a folder named “OpenSky” on a stick")), toggle(P.usb !== false, (v) => { P.usb = v; change(); }, "USB stick")),
      photoManager()
    ] : m === "immich" ? [
      field("Immich address", text(P.url, (v) => { P.url = v.trim(); change(); }, { placeholder: "http://192.168.1.20:2283", inputmode: "url", autocapitalize: "off" })),
      field("Immich API key", secretInput("photos.immich.apiKey", "Paste the key"), "In Immich: Account Settings → API Keys.")
    ] : m === "dropbox" ? [dropboxPhotos()] : [el("p", { class: "hint" }, "No photo card — the lists get more room.")]));
    draw(mode);
    return section("photos", "photos", "Photos", "A slideshow on the Home page",
      seg([["folder", "On the Pi"], ["dropbox", "Dropbox"], ["immich", "Immich"], ["off", "Off"]], mode, (m) => { P.enabled = m !== "off"; if (m !== "off") P.provider = m; change(); draw(m); }),
      body,
      field("Change photo every", select([[15, "15 seconds"], [30, "30 seconds"], [60, "1 minute"], [300, "5 minutes"]], Number(P.intervalSeconds) || 30, (v) => { P.intervalSeconds = Number(v); change(); })),
      field("Photo frame after", select([[0, "Never"], [5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"]], "frameMinutes" in P ? Number(P.frameMinutes) : 10, (v) => { P.frameMinutes = Number(v); change(); }),
        "Without a touch for this long, the screen shows the photos full screen, with the time and what's next. A touch goes back."));
  }

  /* ---------------- chores (chores.json, saved with the settings) ---------------- */
  const choreChange = () => { chDirty = true; change(); render(); };
  const choreIcon = (n) => `<svg viewBox="0 0 24 24">${(CH.icons || {})[n] || (CH.icons || {}).star || ""}</svg>`;
  function choreWhen(c) {
    const loc = (S.locale && S.locale.locale) || undefined;
    const dn = (d) => new Date(2024, 0, 7 + d).toLocaleDateString(loc, { weekday: "short" });
    const when = c.weekly ? "Once a week" : c.days && c.days.length ? c.days.map(dn).join(", ") : "Every day";
    return [c.who || "Anyone", when, { morning: "Morning", afternoon: "Afternoon", evening: "Evening" }[c.time], `${c.stars || 1}★`].filter(Boolean).join(" · ");
  }
  function choresCard() {
    const on = S.pages.includes("chores");
    const box = el("div", { class: "rows" });
    const personColor = (name) => { const p = S.profiles.find((q) => q.name === name); return hex((p && p.color) || "gray"); };
    CH.chores.forEach((c, i) => box.append(row(personColor(c.who), c.name, choreWhen(c), () => editChore(i))));
    if (!CH.chores.length) box.append(el("p", { class: "empty" }, "No chores yet."));
    const rewards = S.profiles.map((p) => { const r = CH.rewards[p.name]; return row(hex(p.color || "blue"), `${p.name}'s reward`, r ? `${r.goal} stars a week → ${r.text || "a reward"}` : "None", () => editReward(p.name)); });
    return section("chores", "chores", "Chores", "Jobs for each person, with stars and rewards",
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Chores page"), el("small", {}, on ? "On the screen" : "Off — turn it on to see the chores")),
        toggle(on, (v) => { if (v) S.pages.splice(Math.max(1, S.pages.indexOf("lists") + 1), 0, "chores"); else S.pages.splice(S.pages.indexOf("chores"), 1); change(); render(); }, "Chores page")),
      on ? el("div", { class: "line" }, el("span", {}, el("b", {}, "Chores on Home"), el("small", {}, "Today's tile shows how many are left")),
        toggle(!(S.chores && S.chores.onHome === false), (v) => { if (v) { if (S.chores) delete S.chores.onHome; } else S.chores = { ...(S.chores || {}), onHome: false }; change(); }, "Chores on Home")) : null,
      box,
      el("button", { type: "button", class: "add", onclick: () => editChore(-1) }, icon("plus"), "Add a chore"),
      S.profiles.length ? el("div", { class: "rows" }, ...rewards) : el("p", { class: "hint" }, "Add people under Family to give each their own chores, stars and rewards."));
  }
  function editChore(i) {
    const c = i >= 0 ? { ...CH.chores[i], days: [...(CH.chores[i].days || [])] } : { name: "", who: S.profiles[0] ? S.profiles[0].name : "", icon: "star", days: [], weekly: false, time: "", stars: 1 };
    let mode = c.weekly ? "weekly" : c.days.length ? "some" : "every";
    const err = el("p", { class: "err" });
    const daysBox = el("div");
    const loc = (S.locale && S.locale.locale) || undefined, first = S.locale && S.locale.firstDayOfWeek === 1 ? 1 : 0;
    const drawDays = () => {
      daysBox.replaceChildren();
      if (mode !== "some") return;
      const b = el("div", { class: "seg days" });
      for (let k = 0; k < 7; k++) {
        const d = (k + first) % 7;
        b.append(el("button", { type: "button", class: c.days.includes(d) ? "on" : "", onclick: (e) => { c.days = c.days.includes(d) ? c.days.filter((x) => x !== d) : [...c.days, d].sort(); e.currentTarget.classList.toggle("on"); } },
          new Date(2024, 0, 7 + d).toLocaleDateString(loc, { weekday: "short" })));
      }
      daysBox.append(b);
    };
    drawDays();
    const icons = el("div", { class: "icon-grid" });
    Object.keys(CH.icons || {}).forEach((n) => icons.append(el("button", { type: "button", class: `icon-pick${n === c.icon ? " on" : ""}`, "aria-label": n, html: choreIcon(n),
      onclick: (e) => { icons.querySelectorAll(".icon-pick").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); c.icon = n; } })));
    sheet(i >= 0 ? "Change chore" : "Add a chore", (b) => b.append(
      field("Chore", text(c.name, (v) => { c.name = v; }, { placeholder: "e.g. Make the bed", maxlength: "60" })),
      S.profiles.length ? field("Who", seg([...S.profiles.map((p) => [p.name, p.name]), ["", "Anyone"]], c.who || "", (v) => { c.who = v; })) : null,
      field("Picture", icons),
      field("When", seg([["every", "Every day"], ["some", "Some days"], ["weekly", "Once a week"]], mode, (v) => { mode = v; drawDays(); })), daysBox,
      field("Time of day", seg([["", "Any"], ["morning", "Morning"], ["afternoon", "Afternoon"], ["evening", "Evening"]], c.time || "", (v) => { c.time = v; })),
      field("Stars", seg([[1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]], c.stars || 1, (v) => { c.stars = Number(v); })), err),
      [...(i >= 0 ? [["Delete", "danger", () => { CH.chores.splice(i, 1); choreChange(); }]] : []), ["Cancel", "", () => {}], [i >= 0 ? "Done" : "Add", "primary", () => {
        c.name = String(c.name || "").replace(/\s+/g, " ").trim();
        if (!c.name) { err.textContent = "Please give the chore a name"; return false; }
        if (mode === "some" && !c.days.length) { err.textContent = "Pick at least one day"; return false; }
        const out = { ...c, weekly: mode === "weekly", days: mode === "some" ? c.days : [] };
        if (i >= 0) CH.chores[i] = out; else CH.chores.push(out);
        choreChange();
      }]]);
  }
  function editReward(name) {
    const r = CH.rewards[name] || { goal: 20, text: "" };
    let goal = r.goal, what = r.text;
    const err = el("p", { class: "err" });
    sheet(`${name}'s reward`, (b) => b.append(
      field("Stars a week", el("input", { type: "number", class: "input", min: "1", max: "999", inputmode: "numeric", value: String(goal), oninput: (e) => { goal = Number(e.target.value); } })),
      field("Reward", text(what, (v) => { what = v; }, { placeholder: "e.g. Movie night", maxlength: "60" }), "When they reach the stars in a week, the screen celebrates."), err),
      [...(CH.rewards[name] ? [["No reward", "danger", () => { delete CH.rewards[name]; choreChange(); }]] : []), ["Cancel", "", () => {}], ["Done", "primary", () => {
        if (!(goal >= 1 && goal <= 999)) { err.textContent = "Between 1 and 999 stars"; return false; }
        CH.rewards[name] = { goal: Math.round(goal), text: String(what || "").trim() };
        choreChange();
      }]]);
  }

  /* ---------------- meals (which meals, ingredients list; saved meals in meals.json) ---------------- */
  function mealsCard() {
    const on = S.pages.includes("meals"), M = S.meals;
    const slots = Array.isArray(M.slots) && M.slots.length ? M.slots : ["dinner"];
    const box = el("div", { class: "seg slots" });
    [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["snack", "Snack"]].forEach(([v, label]) => box.append(el("button", { type: "button", class: slots.includes(v) ? "on" : "", onclick: (e) => {
      const cur = Array.isArray(M.slots) && M.slots.length ? [...M.slots] : ["dinner"];
      const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
      if (!next.length) return;   // at least one
      M.slots = ["breakfast", "lunch", "dinner", "snack"].filter((x) => next.includes(x)); e.currentTarget.classList.toggle("on"); change();
    } }, label)));
    const listNames = S.lists.lists.map((l) => l.name);
    const rows = el("div", { class: "rows" });
    ML.saved.forEach((m, i) => rows.append(row(hex("orange"), m.name, m.ingredients.length ? m.ingredients.join(", ") : "No ingredients", () => editSavedMeal(i))));
    if (!ML.saved.length) rows.append(el("p", { class: "empty" }, "No saved meals yet — they're also added from the screen."));
    return section("meals", "meals", "Meals", "The week's meals; ingredients can go on a list",
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Meals page"), el("small", {}, on ? "On the screen" : "Off — turn it on to plan the week")),
        toggle(on, (v) => { if (v) S.pages.splice(Math.max(1, S.pages.indexOf("lists") + 1), 0, "meals"); else S.pages.splice(S.pages.indexOf("meals"), 1); change(); render(); }, "Meals page")),
      field("Which meals", box),
      listNames.length ? field("Ingredients go to", select([["", `The first list (${listNames[0]})`], ...listNames.map((n) => [n, n])], M.list || "", (v) => { if (v) M.list = v; else delete M.list; change(); })) : null,
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Dinner on Home"), el("small", {}, "Each day's dinner on its tile")),
        toggle(M.onHome !== false, (v) => { if (v) delete M.onHome; else M.onHome = false; change(); }, "Dinner on Home")),
      el("span", { class: "label" }, "Saved meals"), rows,
      el("button", { type: "button", class: "add", onclick: () => editSavedMeal(-1) }, icon("plus"), "Add a saved meal"));
  }
  function editSavedMeal(i) {
    const m = i >= 0 ? { ...ML.saved[i] } : { name: "", ingredients: [] };
    let ing = (m.ingredients || []).join("\n");
    const err = el("p", { class: "err" });
    sheet(i >= 0 ? m.name : "Add a saved meal", (b) => b.append(
      field("Meal", text(m.name, (v) => { m.name = v; }, { placeholder: "e.g. Tacos", maxlength: "80" })),
      field("Ingredients", el("textarea", { class: "input", rows: "6", placeholder: "One per line", oninput: (e) => { ing = e.target.value; } }, ing), "\"Add to …\" on the screen puts these on your list."), err),
      [...(i >= 0 ? [["Delete", "danger", () => { ML.saved.splice(i, 1); mlDirty = true; change(); render(); }]] : []), ["Cancel", "", () => {}], [i >= 0 ? "Done" : "Add", "primary", () => {
        m.name = String(m.name || "").replace(/\s+/g, " ").trim();
        if (!m.name) { err.textContent = "Please give the meal a name"; return false; }
        const out = { ...m, ingredients: ing.split("\n").map((x) => x.trim()).filter(Boolean) };
        if (i >= 0) ML.saved[i] = out; else ML.saved.push(out);
        mlDirty = true; change(); render();
      }]]);
  }

  /* ---------------- food (places to eat nearby) ---------------- */
  function foodCard() {
    if (!S.food || typeof S.food !== "object") S.food = {};
    const F = S.food, on = S.pages.includes("food"), metric = S.locale && S.locale.units === "metric";
    const key = el("div");
    const drawKey = (p) => key.replaceChildren(...(p === "google" ? [field("Google Places API key", secretInput("food.google.apiKey", "Paste the key"),
      "Google Cloud → APIs & Services → enable “Places API (New)” → Credentials → API key. About 9 searches a month (refreshed monthly), usually within Google's free monthly credit.")] : []));
    drawKey(F.provider === "google" ? "google" : "osm");
    const radii = metric ? [[3, "3 km"], [5, "5 km"], [8, "8 km"], [12, "12 km"], [20, "20 km"]] : [[3.2, "2 miles"], [4.8, "3 miles"], [8, "5 miles"], [12.1, "7.5 miles"], [16.1, "10 miles"]];
    const cur = Number(F.radiusKm) || 8;
    const opts = radii.some(([v]) => Math.abs(v - cur) < 0.05) ? radii : [...radii, [cur, metric ? `${cur} km` : `${Math.round(cur * 0.621371 * 10) / 10} miles`]];
    return section("food", "food", "Food", "Places to eat near home",
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Food page"), el("small", {}, on ? "On the screen" : "Off — turn it on to see places nearby")),
        toggle(on, (v) => { if (v) S.pages.splice(Math.max(1, S.pages.length - (S.pages.includes("timer") ? 1 : 0)), 0, "food"); else S.pages.splice(S.pages.indexOf("food"), 1); change(); render(); }, "Food page")),
      field("How far", select(opts.map(([v, l]) => [v, l]), opts.find(([v]) => Math.abs(v - cur) < 0.05)[0], (v) => { F.radiusKm = Number(v); change(); }), "Around the town set under Family."),
      field("Places from", seg([["osm", "OpenStreetMap (free)"], ["google", "Google"]], F.provider === "google" ? "google" : "osm", (v) => { if (v === "google") F.provider = "google"; else delete F.provider; change(); drawKey(v); })),
      key);
  }

  function pagesCard() {
    const names = { home: "Home", calendar: "Calendar", lists: "Lists", chores: "Chores", meals: "Meals", food: "Food", wordgame: "Word Game", timer: "Timer", music: "Music" };
    for (const [k, e] of [...Object.entries(S.embeds), ...Object.entries(S.cameras)]) names[k] = (e && e.title) || k;
    const all = [...S.pages.filter((p) => names[p]), ...Object.keys(names).filter((k) => !S.pages.includes(k))];
    const box = el("div", { class: "rows" });
    all.forEach((k) => {
      const on = S.pages.includes(k), i = S.pages.indexOf(k);
      box.append(el("div", { class: `pagerow${on ? "" : " off"}` },
        el("span", { class: "row-main" }, el("b", {}, names[k])),
        on ? el("span", { class: "order" },
          el("button", { type: "button", class: "mini", "aria-label": "Up", disabled: i === 0, onclick: () => { S.pages.splice(i, 1); S.pages.splice(i - 1, 0, k); change(); render(); }, html: ICON.up }),
          el("button", { type: "button", class: "mini", "aria-label": "Down", disabled: i === S.pages.length - 1, onclick: () => { S.pages.splice(i, 1); S.pages.splice(i + 1, 0, k); change(); render(); }, html: ICON.down })) : null,
        toggle(on, (v) => { if (v) S.pages.push(k); else if (S.pages.length > 1) S.pages.splice(S.pages.indexOf(k), 1); change(); render(); }, names[k])));
    });
    return section("pages", "pages", "Pages", "The buttons down the left side, top to bottom. The first is where the screen goes back to when idle.", box);
  }

  function webRow(k, e, sub, onclick, extra) {
    const r = row("#6b7280", (e && e.title) || k, sub, onclick, extra);
    const ic = el("span", { class: "row-icon", html: window.OpenSkyIcons ? window.OpenSkyIcons.svg((e && e.icon) || (k === "smarthome" ? "smarthome" : "embed")) : "" });
    r.querySelector(".dot").replaceWith(ic);
    return r;
  }

  function webCard() {
    const rows = el("div", { class: "rows" });
    Object.entries(S.embeds).forEach(([k, e]) => rows.append(webRow(k, e, isSet(`embeds.${k}.pin`) ? "Locked with a PIN" : e && e.browser ? "Any website, with bookmarks" : (e && e.url) || "Private address", () => editWeb(k), isSet(`embeds.${k}.pin`) ? icon("lock", "row-go") : null)));
    if (!Object.keys(S.embeds).length) rows.append(el("p", { class: "empty" }, "None yet."));
    return section("web", "web", "Web pages", "A page of its own for a Home Assistant dashboard, a camera, a website…",
      rows, el("button", { type: "button", class: "add", onclick: addWeb }, icon("plus"), "Add a web page"),
      Object.values(S.embeds).some((e) => e && e.browser) ? null : el("button", { type: "button", class: "add", onclick: addBrowser }, icon("plus"), "Add the web browser"));
  }

  // the Browser page: an embed page with "browser": true (address box and bookmarks, on the screen)
  function addBrowser() {
    let pin = "";
    const err = el("p", { class: "err" });
    sheet("Add the web browser", (b) => b.append(
      el("p", { class: "hint" }, "A page for looking things up and reading recipes. It only opens secure websites, and never anything on your home network."),
      field("PIN (optional)", el("input", { type: "password", class: "input", inputmode: "numeric", maxlength: "8", placeholder: "4–8 digits to lock the page", oninput: (e) => { pin = e.target.value.replace(/\D/g, ""); } }), "With a PIN, the page asks for it every time it opens."),
      err), [["Cancel", "", () => {}], ["Add", "primary", () => {
      if (pin && !/^\d{4,8}$/.test(pin)) { err.textContent = "A PIN is 4 to 8 digits"; return false; }
      let key = "browser";
      while (S.embeds[key] || S.cameras[key]) key += "-2";
      S.embeds[key] = { title: "Browser", icon: "globe", browser: true };
      if (pin) pending[`embeds.${key}.pin`] = pin;
      if (!S.pages.includes(key)) S.pages.splice(Math.max(1, S.pages.length - 1), 0, key);
      change(); render();
    }]]);
  }

  function addWeb() {
    const d = { title: "", url: "", pin: "", icon: "globe" };
    const err = el("p", { class: "err" });
    sheet("Add a web page", (b) => b.append(
      field("Button label", text("", (v) => { d.title = v.trim(); }, { placeholder: "e.g. Smart Home", maxlength: "14" })),
      field("Address", text("", (v) => { d.url = v.trim(); }, { placeholder: "http://homeassistant.local:8123", inputmode: "url", autocapitalize: "off" })),
      el("div", { class: "field" }, el("span", { class: "label" }, "Icon"), iconPicker(d.icon, (i) => { d.icon = i; })),
      field("PIN (optional)", el("input", { type: "password", class: "input", inputmode: "numeric", maxlength: "8", placeholder: "4–8 digits to lock the page", oninput: (e) => { d.pin = e.target.value.replace(/\D/g, ""); } }), "With a PIN, the page asks for it every time it opens."),
      err), [["Cancel", "", () => {}], ["Add", "primary", () => {
      let key = d.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "web";
      if (/^[^a-z]/.test(key)) key = `web-${key}`;
      const reserved = ["home", "calendar", "lists", "wordgame", "timer", "settings"];
      while (S.embeds[key] || S.cameras[key] || reserved.includes(key)) key += "-2";
      const bad = !d.title ? "Please give it a label" : !/^https?:\/\/\S+$/i.test(d.url) ? "The address starts with http:// or https://" : d.pin && !/^\d{4,8}$/.test(d.pin) ? "A PIN is 4 to 8 digits" : null;
      if (bad) { err.textContent = bad; return false; }
      S.embeds[key] = d.pin ? { title: d.title, icon: d.icon } : { title: d.title, icon: d.icon, url: d.url };
      if (d.pin) { pending[`embeds.${key}.url`] = d.url; pending[`embeds.${key}.pin`] = d.pin; }
      if (!S.pages.includes(key)) S.pages.splice(Math.max(1, S.pages.length - 1), 0, key);
      change(); render();
    }]]);
  }

  function editWeb(k) {
    const e = S.embeds[k];
    sheet((e && e.title) || k, (b) => b.append(el("p", { class: "hint" }, isSet(`embeds.${k}.pin`) ? "This page is locked with a PIN." : e && e.browser ? "Any website, with bookmarks" : `Address: ${(e && e.url) || "private"}`)),
      [["Remove", "danger", () => {
        delete S.embeds[k];
        S.pages = S.pages.filter((p) => p !== k);
        if (isSet(`embeds.${k}`)) pending[`embeds.${k}`] = null;
        change(); render();
      }], ["Done", "primary", () => {}]]);
  }

  // Cameras: the address (it holds a password or a private token) goes to secrets.json and is never shown again
  function camerasCard() {
    const rows = el("div", { class: "rows" });
    Object.entries(S.cameras).forEach(([k, c]) => rows.append(webRow(k, { title: (c && c.title) || k, icon: (c && c.icon) || "camera" }, isSet(`cameras.${k}.url`) ? "Address saved" : "No address yet", () => cameraSheet(k))));
    if (!Object.keys(S.cameras).length) rows.append(el("p", { class: "empty" }, "None yet."));
    return section("cameras", "cameras", "Cameras", "A live view of a doorbell or another camera, on a page of its own. It only streams while the page is open.",
      rows, el("button", { type: "button", class: "add", onclick: () => cameraSheet(null) }, icon("plus"), "Add a camera"));
  }

  function cameraSheet(k) {
    const c = k ? S.cameras[k] || {} : {}, saved = !!k && isSet(`cameras.${k}.url`);
    const d = { title: k ? c.title || k : "", url: "", ring: c.ring === true, sound: c.ringSound !== false, token: "" };
    // the doorbell's ring: the address to paste into the doorbell system (its token is made here, saved with the rest)
    const ringBox = el("div", { class: "cam-ring" });
    const showRing = async () => {
      ringBox.replaceChildren();
      if (!d.ring) return;
      try {
        const r = await api("POST", "/api/camera/ring", { key: k || "" });
        if (!d.ring) return;
        d.token = (k && pending[`cameras.${k}.ringToken`]) || r.token || d.token || Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
        d.saved = d.token === r.token;
        ringBox.replaceChildren(field("Ring address", el("input", { type: "text", class: "input", readonly: true, value: r.base + d.token, onclick: (e) => e.target.select() }),
          "UniFi Protect: Alarm Manager → Create Alarm → Ring → your doorbell → Webhook → Custom Webhook. Paste this address. It works once you save these settings."),
          el("div", { class: "switch-line" }, el("span", {}, "Play a chime"), toggle(d.sound, (v) => { d.sound = v; }, "Play a chime")));
      } catch (e) { ringBox.replaceChildren(el("p", { class: "err" }, e.message)); }
    };
    const err = el("p", { class: "err" }), shot = el("div", { class: "cam-shot" });
    const test = el("button", { type: "button", class: "btn", onclick: async () => {
      err.textContent = ""; shot.replaceChildren(); test.disabled = true; test.textContent = "Connecting…";
      try {
        const waiting = k && pending[`cameras.${k}.url`];   // (changed, but not saved on the Pi yet)
        const r = await api("POST", "/api/camera/test", d.url || waiting ? { url: d.url || waiting } : { key: k });
        shot.append(el("img", { src: r.picture, alt: "" }), el("p", { class: "hint" }, "It works — this is the camera right now."));
      } catch (e) { err.textContent = e.message; }
      test.disabled = false; test.textContent = "Test the camera";
    } }, "Test the camera");
    const save = () => {
      const bad = !d.title ? "Please give it a label" : (d.url || !saved) && !/^rtsps?:\/\/\S+$/i.test(d.url) ? "The camera's address starts with rtsp:// or rtsps://" : null;
      if (bad) { err.textContent = bad; return false; }
      let key = k;
      if (!key) {
        key = d.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "camera";
        if (/^[^a-z]/.test(key)) key = `camera-${key}`;
        const reserved = ["home", "calendar", "lists", "chores", "meals", "food", "music", "smarthome", "wordgame", "timer", "settings"];
        while (S.embeds[key] || S.cameras[key] || reserved.includes(key)) key += "-2";
        if (!S.pages.includes(key)) S.pages.splice(Math.max(1, S.pages.length - (S.pages[S.pages.length - 1] === "timer" ? 1 : 0)), 0, key);
      }
      S.cameras[key] = { ...c, title: d.title };
      if (d.ring) S.cameras[key].ring = true; else delete S.cameras[key].ring;
      if (d.sound) delete S.cameras[key].ringSound; else S.cameras[key].ringSound = false;
      if (d.ring && d.token && !d.saved) pending[`cameras.${key}.ringToken`] = d.token;
      if (d.url) pending[`cameras.${key}.url`] = d.url;
      change(); render();
    };
    sheet(k ? d.title : "Add a camera", (b) => b.append(
      field("Button label", text(d.title, (v) => { d.title = v.trim(); }, { placeholder: "e.g. Front Door", maxlength: "14" })),
      field("Camera address (RTSP)", el("input", { type: "password", class: "input", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: saved ? "Saved ✓ — type to replace" : "rtsps://…", oninput: (e) => { d.url = e.target.value.trim(); } }),
        "UniFi Protect: the camera → Settings → Share Livestream → Secure RTSPS Output. Pick Medium and copy the address."),
      test, shot, err,
      el("div", { class: "switch-line" }, el("span", {}, "Show this camera when the doorbell rings"), toggle(d.ring, (v) => { d.ring = v; showRing(); }, "Show this camera when the doorbell rings")),
      ringBox),
    [k ? ["Remove", "danger", () => {
      delete S.cameras[k];
      S.pages = S.pages.filter((p) => p !== k);
      if (isSet(`cameras.${k}`)) pending[`cameras.${k}`] = null;
      delete pending[`cameras.${k}.url`];
      delete pending[`cameras.${k}.ringToken`];
      change(); render();
    }] : ["Cancel", "", () => {}], [k ? "Done" : "Add", "primary", save]]);
    showRing();
  }

  // accent color: a palette chip, or any color as a code (#rrggbb) — typed, or picked with the phone's color picker
  function accentField() {
    const A = window.OpenSkyAccent;
    const now = (S.look && S.look.accent) || "peach", custom = /^#/.test(now) ? now : "";
    const set = (c) => { S.look = S.look || {}; if (c === "peach") delete S.look.accent; else S.look.accent = c; change(); };
    const warn = el("span", { class: "hint bad", hidden: true }, "That color is very light: white text on buttons will be hard to read.");
    const showWarn = (c) => { warn.hidden = !(c && A.light(c)); };
    const box = chips(custom ? "" : now, (c) => { code.value = ""; code.classList.remove("bad"); picker.value = A.hex(c); showWarn(null); set(c); }, ["peach", ...COLORS.filter((c) => c !== "gray")]);
    const useCode = (c) => { box.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); showWarn(c); set(c); };
    const picker = el("input", { type: "color", class: "color-pick", value: A.hex(now), "aria-label": "Pick any color",
      oninput: (e) => { code.value = e.target.value; code.classList.remove("bad"); useCode(e.target.value); } });
    const code = el("input", { type: "text", class: "input hex-input", value: custom, placeholder: "#3b82f6", maxlength: "7", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Color code",
      oninput: (e) => { const c = A.code(e.target.value); e.target.classList.remove("bad"); if (c) { picker.value = c; useCode(c); } },
      onblur: (e) => { e.target.classList.toggle("bad", !!e.target.value.trim() && !A.code(e.target.value)); } });
    showWarn(custom || null);
    return el("div", { class: "field" }, el("span", { class: "label" }, "Accent color (buttons, highlights)"), box,
      el("div", { class: "hex-row" }, picker, code), el("span", { class: "hint" }, "Or any color: tap the swatch to pick one, or type its code (e.g. your team's color)."), warn);
  }

  function extrasCard() {
    const pk = S.pickup, hd = S.header, wg = S.wordgame, w = S.weather;
    if (!hd.sports || typeof hd.sports !== "object") hd.sports = { league: "nfl", team: "" };
    const days = [["", "No pickup icons"], ["monday", "Monday"], ["tuesday", "Tuesday"], ["wednesday", "Wednesday"], ["thursday", "Thursday"], ["friday", "Friday"]];
    // recycling + yard waste, like the trash day (hidden while a city schedule decides them)
    const pickupBox = el("div");
    const WEEKDAYS = days.slice(1);
    const MONTHS = [...Array(12)].map((_, i) => [String(i + 1), new Date(2026, i, 1).toLocaleDateString(undefined, { month: "long" })]);
    const dateIn = (value, onpick) => el("input", { type: "date", class: "input", value: value || "", onchange: (e) => onpick(e.target.value) });
    function drawPickup() {
      if (pk.preset) return pickupBox.replaceChildren();
      const r = pk.recycling || {}, y = pk.yardWaste && pk.yardWaste.day ? pk.yardWaste : null;
      const setR = (patch) => { pk.recycling = { ...r, ...patch }; for (const k of Object.keys(pk.recycling)) if (pk.recycling[k] === undefined) delete pk.recycling[k]; change(); drawPickup(); };
      const rDay = r.every === 0 ? "none" : r.day || "same";
      const how = r.alternate ? (r.every === 2 ? "alt2" : "alt") : r.every === 2 ? "2" : "1";
      const rows = [];
      if (pk.trashDay) rows.push(el("div", { class: "line" }, el("span", {}, el("b", {}, "Holidays move pickups a day later"), el("small", {}, "Turn off if pickups don't change on holidays where you live")),
        toggle(pk.holidayRule !== "none", (v) => { if (v) delete pk.holidayRule; else pk.holidayRule = "none"; change(); }, "Holidays move pickups a day later")));
      rows.push(field("Recycling", select([["same", pk.trashDay ? "Same day as the trash" : "Not set"], ["none", "No recycling pickup"], ...WEEKDAYS], rDay,
        (v) => setR(v === "none" ? { every: 0 } : { every: r.every === 0 ? 1 : r.every, day: v === "same" ? undefined : v }))));
      if (rDay !== "none") {
        rows.push(field("How often", select([["1", "Every week"], ["2", "Every other week"], ["alt", "Every week: glass one week, cardboard / tins / plastic the next"], ["alt2", "Every other week, glass and cardboard taking turns"]], how,
          (v) => setR({ every: v === "2" || v === "alt2" ? 2 : 1, alternate: v.startsWith("alt") || undefined })),
          "Glass weeks show a bottle, the others a box."));
        if (how !== "1") rows.push(field(r.alternate ? "A glass week (any day in it)" : "A recycling week (any day in it)", dateIn(r.firstDate, (v) => setR({ firstDate: v || undefined })), "Pick a date from a week you know — the rest are counted from it."));
      }
      const setY = (patch) => { pk.yardWaste = patch === null ? undefined : { every: 1, months: [4, 11], ...(y || {}), ...patch }; if (!pk.yardWaste) delete pk.yardWaste; change(); drawPickup(); };
      rows.push(field("Yard waste", select([["", "No yard waste pickup"], ["same", "Same day as the trash"], ["after", "The day after the trash"], ...WEEKDAYS], y ? y.day : "", (v) => setY(v ? { day: v } : null))));
      if (y) {
        rows.push(field("How often", seg([["1", "Every week"], ["2", "Every other week"]], y.every === 2 ? "2" : "1", (v) => setY({ every: Number(v) }))));
        if (y.every === 2) rows.push(field("A yard-waste week (any day in it)", dateIn(y.firstDate, (v) => setY({ firstDate: v || undefined }))));
        const m = Array.isArray(y.months) ? y.months : [4, 11];
        rows.push(el("div", { class: "two" },
          field("From", select(MONTHS, String(m[0]), (v) => setY({ months: [Number(v), m[1]] }))),
          field("Until", select(MONTHS, String(m[1]), (v) => setY({ months: [m[0], Number(v)] })))));
      }
      pickupBox.replaceChildren(...rows);
    }
    drawPickup();
    const weatherKey = el("div");
    const drawWeather = (p) => weatherKey.replaceChildren(...(p === "openweathermap" ? [field("OpenWeatherMap API key", secretInput("weather.openweathermap.apiKey", "Paste the key"))] : []));
    drawWeather(w.provider || "open-meteo");
    return section("extras", "extras", "Extras", null,
      accentField(),
      field("Look", seg([["light", "Light"], ["dark", "Dark"], ["auto", "Automatic"]], ["dark", "auto"].includes(S.look && S.look.theme) ? S.look.theme : "light", (v) => { S.look = S.look || {}; if (v === "light") delete S.look.theme; else S.look.theme = v; change(); }),
        "Automatic: dark from sunset to sunrise."),
      field("Trash day", select(days, pk.trashDay || "", (v) => { pk.trashDay = v; change(); drawPickup(); })),
      (info.presets || []).length ? field("City pickup schedule", select([["", "None — just my trash day"], ...info.presets.map((p) => [p, p.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/ (\w\w)$/, (m) => m.toUpperCase())])], pk.preset || "", (v) => { pk.preset = v; change(); drawPickup(); }), "Adds recycling, yard waste and holiday delays.") : null,
      pickupBox,
      field("Or a pickup calendar link", el("input", { type: "password", class: "input", autocomplete: "off", inputmode: "url",
        placeholder: isSet("calendar.sources.Pickup") ? "Saved ✓ — paste a new link to replace it" : "https://… (your city or ReCollect)",
        oninput: (e) => { const v = e.target.value.trim(); pending["calendar.sources.Pickup"] = v; pk.url = v ? "secret" : (isSet("calendar.sources.Pickup") ? "secret" : ""); if (!pk.url) delete pk.url; change(); } }),
        "Many cities publish trash & recycling days as a calendar. Its events become the icons. Kept private (it can contain your address)."),
      el("div", { class: "two" },
        field("Sports league", select([["nfl", "NFL"], ["college-football", "College football"], ["nba", "NBA"], ["wnba", "WNBA"], ["mens-college-basketball", "College basketball"], ["mlb", "MLB"], ["nhl", "NHL"], ["mls", "MLS"], ["nwsl", "NWSL"], ["epl", "Premier League"]], hd.sports.league || "nfl", (v) => { hd.sports.league = v; change(); })),
        field("Team code", text(hd.sports.team, (v) => { hd.sports.team = v.trim().toUpperCase(); change(); }, { placeholder: "e.g. NE", maxlength: "5", autocapitalize: "characters" }), "Game-day pill. Empty = off.")),
      field("Word game", seg([["nyt", "NYT's daily word"], ["opensky", "OpenSky's words"]], wg.source === "opensky" ? "opensky" : "nyt", (v) => { wg.source = v; change(); })),
      ...musicFields(),
      field("Weather from", seg([["open-meteo", "Open-Meteo (free)"], ["openweathermap", "OpenWeatherMap"]], w.provider || "open-meteo", (v) => { w.provider = v; change(); drawWeather(v); })),
      weatherKey,
      field("Forecast on Home", seg([["high", "High"], ["both", "High and low"]], w.showLow ? "both" : "high", (v) => { w.showLow = v === "both"; change(); })),
      ...homeCardFields());
  }

  // Home's right side: a top and a bottom card (opensky.json → home.cards)
  function homeCardFields() {
    const OK = ["lists", "photos", "chores", "forecast", "upnext", "meals", "off"];
    const cur = Array.isArray(S.home && S.home.cards) ? S.home.cards : [];
    const cards = [OK.includes(cur[0]) ? cur[0] : "lists", OK.includes(cur[1]) ? cur[1] : "photos"];
    const opts = [["lists", "Lists"], ["photos", "Photos"], ["chores", "Chores"], ["forecast", "Forecast"], ["upnext", "Up next"], ["meals", "Meals"], ["off", "Off"]]
      .filter(([v]) => (v !== "chores" || S.pages.includes("chores") || cards.includes("chores")) && (v !== "meals" || S.pages.includes("meals") || cards.includes("meals")));
    const set = (i, v) => {
      cards[i] = v;
      if (cards[0] === "lists" && cards[1] === "photos") { if (S.home) { delete S.home.cards; if (!Object.keys(S.home).length) delete S.home; } }
      else { S.home = S.home && typeof S.home === "object" ? S.home : {}; S.home.cards = cards.slice(); }
      change();
    };
    return [el("div", { class: "two" },
      field("Home, right side: top", select(opts, cards[0], (v) => set(0, v))),
      field("Bottom", select(opts, cards[1], (v) => set(1, v)))),
      el("span", { class: "hint" }, "Lists, photos, today's chores, the forecast, what's up next or the week's meals. A card with nothing to show shows your photos instead.")];
  }

  // Music page: this screen as a speaker (the add-on: name, AirPlay / Spotify) and other speakers to control
  // (Home Assistant media players). Shown once the Music page is on, or the add-on is installed.
  function musicFields() {
    const inst = (info.addons && info.addons.music) || {};
    if (!S.pages.includes("music") && !inst.spotify && !inst.airplay) return [];
    if (!S.music || typeof S.music !== "object") S.music = {};
    const M = S.music;
    if (!Array.isArray(M.speakers)) M.speakers = [];
    const others = el("div", { class: "rows" });
    let found = null;   // [{ id, name, state }] once looked up
    const drawOthers = () => {
      const list = found ? [...found, ...M.speakers.filter((id) => !found.some((f) => f.id === id)).map((id) => ({ id, name: id, state: "not found" }))]
        : M.speakers.map((id) => ({ id, name: id, state: "" }));
      others.replaceChildren(...list.map((sp) => el("div", { class: "line" },
        el("span", {}, el("b", {}, sp.name), el("small", {}, sp.state && sp.state !== "unknown" ? `${sp.id} · ${sp.state}` : sp.id)),
        toggle(M.speakers.includes(sp.id), (v) => { M.speakers = v ? [...M.speakers.filter((x) => x !== sp.id), sp.id] : M.speakers.filter((x) => x !== sp.id); change(); }, sp.name))));
      if (found && !found.length) others.append(el("p", { class: "hint" }, "Home Assistant has no speakers (media players)."));
    };
    drawOthers();
    const haSet = isSet("homeassistant.url") && isSet("homeassistant.token");
    const find = el("button", { type: "button", class: "btn block", onclick: async (e) => {
      if (Object.keys(pending).some((k) => k.startsWith("homeassistant."))) return toast("Save first, then look for speakers", "bad");
      const b = e.currentTarget; b.disabled = true; b.textContent = "Looking…";
      try { found = (await api("GET", "/api/music/speakers")).speakers; drawOthers(); }
      catch (x) { toast(x.message, "bad"); }
      b.disabled = false; b.textContent = "Find my speakers";
    } }, "Find my speakers");
    return [
      el("h4", { class: "sub-title" }, "Music"),
      !inst.spotify && !inst.airplay ? el("p", { class: "hint" }, "To use this screen as a speaker, on the Pi open Terminal and type  opensky addon music. Other speakers (below) work without it.") : null,
      field("Speaker name", text(M.name || "", (v) => { M.name = v.trim(); if (!M.name) delete M.name; change(); }, { placeholder: S.family.name || "OpenSky", maxlength: "40" }), "What phones show in the AirPlay and Spotify speaker lists."),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "AirPlay"), el("small", {}, "iPhone, iPad, Mac")), toggle(M.airplay !== false, (v) => { M.airplay = v; change(); }, "AirPlay")),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Spotify Connect"), el("small", {}, "Needs Spotify Premium")), toggle(M.spotify !== false, (v) => { M.spotify = v; change(); }, "Spotify Connect")),
      el("h4", { class: "sub-title" }, "Other speakers to control"),
      el("p", { class: "hint" }, "Sonos, HomePod, Echo, Google speakers… through Home Assistant: the Music page gets a tab for each, with its song, buttons and volume."),
      ...(haSet ? [] : [field("Home Assistant address", addressInput("homeassistant.url", "http://homeassistant.local:8123")),
        field("Home Assistant token", secretInput("homeassistant.token", "Paste a long-lived access token"), "In Home Assistant: your profile → Security → Long-lived access tokens → Create token. Save, then Find my speakers.")]),
      others, find
    ];
  }

  function backupCard() {
    const link = el("a", { class: "btn primary block", href: "/api/backup", download: "" }, "Download a backup");
    const file = el("input", { type: "file", accept: "application/json,.json", class: "hidden-file", onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      let backup;
      try { backup = JSON.parse(await f.text()); } catch (x) { return toast("That file isn't an OpenSky backup", "bad"); }
      if (!backup || backup.opensky !== "backup") return toast("That file isn't an OpenSky backup", "bad");
      const when = backup.created ? new Date(backup.created).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "an earlier day";
      sheet("Restore this backup?", (b) => b.append(
        el("p", { class: "hint" }, `From ${when}. It replaces this screen's settings${backup.data && Object.keys(backup.data).length ? ", calendar events on the screen, lists and word-game stats" : ""}${backup.secrets ? ", and its passwords and keys" : ""}.`),
        el("p", { class: "hint" }, "The current files are kept as .bak copies on the Pi.")),
      [["Cancel", "", () => {}], ["Restore", "primary", () => {
        api("POST", "/api/restore", { backup }).then(() => { toast("Restored — tap Finish to restart the screen", "good"); load().then(() => { saved = true; renderBar(); }); }, (x) => toast(x.message, "bad"));
      }]]);
    } });
    // automatic nightly backups to a place this Pi can reach (USB stick, network folder…)
    S.backup = S.backup || {};
    const auto = el("div", { class: "auto-backup" });
    const drawAuto = (places, st) => {
      const opts = [["", "Off — no automatic backups"], ...places.map((p) => [p.path, `${p.label}${p.freeMB != null ? ` · ${p.freeMB >= 1024 ? `${Math.round(p.freeMB / 1024)} GB` : `${p.freeMB} MB`} free` : ""}`])];
      if (S.backup.destination && !places.some((p) => p.path === S.backup.destination)) opts.push([S.backup.destination, `${S.backup.destination === "dropbox" ? "Dropbox" : S.backup.destination} (not available right now)`]);
      const last = st && st.last ? `${st.ok ? "Last backup" : "Last try"}: ${new Date(st.last).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${st.ok ? " ✓" : ` — ${st.error}`}` : "No automatic backup yet.";
      auto.replaceChildren(
        el("h4", { class: "sub-title" }, "Automatic backups"),
        field("Back up every night to", select(opts, S.backup.destination || "", (v) => { if (v) S.backup.destination = v; else delete S.backup.destination; change(); }),
          "USB sticks and network folders the Pi can see right now. Plug in a stick (or open a network folder on the Pi) and reload to see it here."),
        el("div", { class: "two" },
          field("Time", select([["01:00", "1 AM"], ["02:00", "2 AM"], ["03:00", "3 AM"], ["04:00", "4 AM"], ["05:00", "5 AM"]], S.backup.time || "03:00", (v) => { S.backup.time = v; change(); })),
          field("Keep", select([[7, "7 backups"], [14, "14 backups"], [30, "30 backups"], [90, "90 backups"]], Number(S.backup.keep) || 14, (v) => { S.backup.keep = Number(v); change(); }))),
        el("div", { class: "line top" }, el("span", {}, el("b", {}, "Include passwords & keys"), el("small", {}, "A complete copy; keep that place private")),
          toggle(!!S.backup.includeSecrets, (v) => { S.backup.includeSecrets = v; change(); }, "Include passwords in automatic backups")),
        dropboxBox(),
        el("p", { class: `hint${st && st.ok === false ? " bad" : ""}` }, last),
        el("button", { type: "button", class: "btn block", onclick: async (e) => {
          if (dirty) return toast("Save first, then back up", "bad");
          e.currentTarget.disabled = true;
          try { const r = await api("POST", "/api/backup/run"); toast("Backed up ✓", "good"); drawAuto(places, r.status); }
          catch (x) { toast(x.message, "bad"); api("GET", "/api/backup/places").then((d) => drawAuto(d.places, d.status), () => {}); }
        } }, "Back up now"));
    };
    const loadAuto = () => Promise.all([api("GET", "/api/backup/places"), api("GET", "/api/dropbox")]).then(([d, x]) => { dbx = x; drawAuto(d.places, d.status); },
      (e) => auto.replaceChildren(el("p", { class: "hint bad" }, e.message)));

    // Dropbox: connect once (guided), then it's one of the places above; its backups can be restored from here
    let dbx = { connected: false, appKey: "" };
    const dropboxBox = () => el("div", { class: "dropbox-box" }, ...(dbx.connected ? [
      el("p", { class: "good-note" }, "Dropbox is connected ✓"),
      el("button", { type: "button", class: "btn block", onclick: restoreFromDropbox }, "Restore from Dropbox"),
      el("button", { type: "button", class: "link", onclick: disconnectDropbox }, "Disconnect Dropbox")
    ] : [el("button", { type: "button", class: "btn block", onclick: connectDropbox }, "Connect Dropbox")]));

    function connectDropbox() {
      let key = dbx.appKey, code = "", link = "", err = "", working = false;
      const close = sheet("Connect Dropbox", (b) => {
        const run = async (fn) => { working = true; err = ""; draw(); try { await fn(); } catch (e) { err = e.message; } working = false; draw(); };
        const draw = () => b.replaceChildren(
          el("p", { class: "hint" }, "Backups go to a folder of their own. OpenSky can't see anything else in your Dropbox."),
          el("details", { class: "help", open: !dbx.appKey && !link },
            el("summary", {}, "First: your own Dropbox app key (once, about 5 minutes)"),
            el("ol", { class: "steps" },
              el("li", {}, el("a", { href: "https://www.dropbox.com/developers/apps/create", target: "_blank", rel: "noopener" }, "Open Dropbox's Create app page"), el("span", {}, " and sign in.")),
              el("li", {}, "Choose “Scoped access”, then “App folder”. Give it a name nobody else has used, like “OpenSky Smith family” → Create app."),
              el("li", {}, "Permissions tab: tick files.metadata.read, files.content.write and files.content.read → Submit."),
              el("li", {}, "Settings tab: copy the App key below. The App secret isn't needed."))),
          ...(link ? [
            el("a", { class: "btn primary block", href: link, target: "_blank", rel: "noopener" }, "Allow OpenSky in Dropbox"),
            el("p", { class: "hint" }, "Dropbox then shows a code. Copy it, come back here and paste it."),
            field("Code from Dropbox", text(code, (v) => { code = v.trim(); }, { autocapitalize: "off", spellcheck: "false" })),
            el("button", { type: "button", class: "btn primary block", disabled: working, onclick: () => run(async () => {
              await api("POST", "/api/dropbox/finish", { code });
              close();
              S.backup.destination = "dropbox"; change();
              toast("Dropbox connected — tap Save to back up there every night", "good");
              loadAuto();
            }) }, working ? "One moment…" : "Connect")
          ] : [
            field("App key", text(key, (v) => { key = v.trim(); }, { autocapitalize: "off", spellcheck: "false" })),
            el("button", { type: "button", class: "btn primary block", disabled: working, onclick: () => run(async () => { link = (await api("POST", "/api/dropbox/start", { appKey: key })).url; }) }, working ? "One moment…" : "Next")
          ]),
          err ? el("p", { class: "hint bad" }, err) : "");
        draw();
      }, [["Cancel", "", () => {}]]);
    }

    function disconnectDropbox() {
      sheet("Disconnect Dropbox?", (b) => b.append(el("p", { class: "hint" }, "Backups already in Dropbox stay there. New ones stop until you choose another place.")),
        [["Cancel", "", () => {}], ["Disconnect", "primary", () => {
          api("POST", "/api/dropbox/disconnect").then(() => {
            if (S.backup.destination === "dropbox") { delete S.backup.destination; change(); }
            toast("Dropbox disconnected", "good"); loadAuto();
          }, (x) => toast(x.message, "bad"));
        }]]);
    }

    async function restoreFromDropbox(e) {
      const btn = e.currentTarget; btn.disabled = true;
      let names;
      try { names = (await api("GET", "/api/dropbox/backups")).backups; } catch (x) { return toast(x.message, "bad"); } finally { btn.disabled = false; }
      if (!names.length) return toast("No backups in Dropbox yet", "bad");
      const day = (n) => new Date(`${n.slice(15, 25)}T12:00`).toLocaleDateString([], { dateStyle: "full" });
      let name = names[0];
      sheet("Restore from Dropbox", (b) => b.append(
        field("Backup from", select(names.map((n) => [n, day(n)]), name, (v) => { name = v; })),
        el("p", { class: "hint" }, "It replaces this screen's settings, lists and other data, and its passwords if the backup has them."),
        el("p", { class: "hint" }, "The current files are kept as .bak copies on the Pi.")),
      [["Cancel", "", () => {}], ["Restore", "primary", () => {
        api("POST", "/api/dropbox/restore", { name }).then(() => { toast("Restored — tap Finish to restart the screen", "good"); load().then(() => { saved = true; renderBar(); }); }, (x) => toast(x.message, "bad"));
      }]]);
    }

    auto.append(el("p", { class: "hint" }, "Looking for places to back up to…"));
    loadAuto();

    return section("backup", "backup", "Backup", "Keep a copy of this screen's setup — handy for a new SD card or a new Pi",
      el("h4", { class: "sub-title" }, "Download a copy"),
      el("div", { class: "line top" }, el("span", {}, el("b", {}, "Include passwords & keys"), el("small", {}, "Keep that file somewhere private")),
        toggle(false, (v) => { link.setAttribute("href", v ? "/api/backup?secrets=1" : "/api/backup"); }, "Include passwords")),
      link,
      el("button", { type: "button", class: "btn block", onclick: () => file.click() }, "Restore from a backup"), file, auto);
  }

  /* ---------------- sign-in and access ---------------- */
  function accessCard() {
    const a = info.access || {};
    const box = el("div");
    const draw = () => {
      const pass = (auto) => el("input", { type: "password", class: "input", autocomplete: auto, maxlength: "200" });
      const now = pass("current-password"), next = pass("new-password"), again = pass("new-password");
      const err = el("p", { class: "err", role: "alert" });
      const send = async (body, done) => {
        err.textContent = "";
        try { const r = await api("POST", "/api/access", body); a.password = r.password; a.signedIn = r.password; toast(done, "good"); draw(); renderBar(); }
        catch (x) { err.textContent = x.message; }
      };
      const form = el("form", { onsubmit: (e) => {
        e.preventDefault();
        if (next.value.length < 8) { err.textContent = "Use at least 8 characters"; return; }
        if (next.value !== again.value) { err.textContent = "The two passwords don't match"; return; }
        send({ password: next.value, current: now.value }, "Password saved");
      } },
        a.password && a.signedIn ? field("Current password", now) : null,
        field(a.password ? "New password" : "Password", next, "At least 8 characters."),
        field("Type it again", again), err,
        el("button", { type: "submit", class: "btn primary block" }, a.password ? "Change password" : "Turn on"));
      box.replaceChildren(
        el("p", { class: "hint" }, a.password ? "On. Bookmark this address on your computer:" : "Set a password to open these settings from a computer at any time, without the code on the screen."),
        a.password ? el("p", { class: "address" }, a.address) : null,
        el("p", { class: "hint" }, "Home network only. The connection isn't encrypted, so don't reuse an important password."),
        form,
        ...(a.password ? [el("button", { type: "button", class: "btn block", onclick: () => {
          send({ off: true, current: now.value }, "Turned off");
        } }, "Turn off")] : []),
        ...(a.signedIn ? [el("button", { type: "button", class: "btn block", onclick: async () => { try { await api("POST", "/api/logout"); } catch (x) { return toast(x.message, "bad"); } dirty = false; S = null; showPair(); } }, "Sign out")] : []));
    };
    draw();
    return section("access", "lock", "Sign-in and access", "Settings from your computer", box);
  }

  /* ---------------- start ---------------- */
  window.addEventListener("hashchange", () => showSection(location.hash.slice(1)));
  matchMedia(WIDE).addEventListener("change", () => renderBar());
  // Return in a pop-up presses its main button, Escape closes it
  document.addEventListener("keydown", (e) => {
    const back = [...document.querySelectorAll(".sheet-back.show")].pop();
    if (!back) return;
    if (e.key === "Escape") { e.preventDefault(); back.click(); }
    else if (e.key === "Enter" && !e.defaultPrevented && e.target.tagName === "INPUT") {
      const main = back.querySelector(".sheet-foot .btn.primary");
      if (main) { e.preventDefault(); main.click(); }
    }
  });
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  // the screen's language, before pairing (the pairing page itself): not private, so asked without the pairing
  fetch("/api/lang").then((r) => r.json()).then((d) => { if (!S && d && d.language) { S = null; const I = window.OpenSkyI18n; if (I) { I.set(d.language); document.documentElement.lang = I.lang; if (I.lang !== "en" && !speak.watching) { speak.watching = true; I.watch(document.body, ".row-main > b, .person, .brand small, .place-now b"); } } } }).catch(() => {}).finally(() => load());

})();
