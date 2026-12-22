/* OpenSky-style dashboard card for Home Assistant.
 * Install: copy to /config/www/, add /local/opensky-dashboard.js as a JavaScript module resource, then use
 * a panel view holding one card: { type: "custom:opensky-dashboard", groups, climates, cameras, ... }.
 * theme: "light" or "dark" fixes the look; leave it out to follow Home Assistant.
 * Laid out for a 1920x1080 wall screen and scaled to fit any other size.
 */
(() => {
  const ICONS = {
    home: '<path d="M3 11l9-7 9 7M5 10v10h14V10"/>',
    therm: '<path d="M14 14.8V5a2 2 0 00-4 0v9.8a4 4 0 104 0z"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    cam: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  };
  const COLORS = { light: "#e0a100", plug: "#2f86d1", xmas: "#2f9e57", warm: "#e8663f" };
  const icon = (n, s = 28) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const DOWN = ["unavailable", "unknown", undefined];

  const CSS = `
  :host{--bg:#fff;--rail:#f4f5f7;--card:#fff;--tile:#f5f7f9;--line:#e3e6ea;--text:#1f2937;--sub:#5b6472;--accent:#c2410c;--mix:24%;--shadow:0 1px 2px rgba(0,0,0,.04),0 8px 28px rgba(31,41,55,.09);display:block}
  :host([dark]){--bg:#0f141b;--rail:#141a22;--card:#19202a;--tile:#212935;--line:#364153;--text:#e8ebf1;--sub:#b7bfcb;--accent:#ff9b73;--mix:30%;--shadow:0 8px 28px rgba(0,0,0,.35)}
  .screen{position:fixed;inset:0;z-index:7;background:var(--bg);overflow:hidden}
  .board{position:absolute;display:flex;transform-origin:0 0;color:var(--text);font-family:Inter,Roboto,system-ui,sans-serif}
  button{font-family:inherit;color:var(--text);border:0;cursor:pointer}button:active{transform:scale(.97)}button:disabled{cursor:default;transform:none}
  nav{width:92px;flex:none;display:flex;flex-direction:column;align-items:center;gap:10px;padding:16px 0;box-sizing:border-box;background:var(--rail);border-right:1px solid var(--line)}
  nav button{display:flex;flex-direction:column;align-items:center;gap:6px;width:76px;padding:12px 0;border-radius:18px;background:transparent;color:var(--sub);font-size:12px;font-weight:700}
  nav button.here{background:var(--tile);color:var(--accent)}
  main{flex:1;min-width:0;display:flex;flex-direction:column;gap:20px;padding:14px 24px 22px 20px;box-sizing:border-box}
  header{display:flex;align-items:center;gap:28px;height:58px;flex:none;font-size:32px;font-weight:800;white-space:nowrap}
  header h1{margin:0;font-size:32px}.people{font-size:20px;color:var(--sub);overflow:hidden;text-overflow:ellipsis}.grow{flex:1}
  .pill{padding:12px 24px;border-radius:999px;background:var(--tile);font-size:20px;color:var(--accent)}
  .alloff{height:52px;padding:0 28px;border-radius:26px;background:#c2410c;color:#fff;font-size:17px;font-weight:700}
  .cols{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1.62fr) minmax(0,1fr);gap:22px}
  section{display:flex;flex-direction:column;min-height:0;padding:18px 20px 20px;border-radius:26px;background:var(--card);box-shadow:var(--shadow)}
  h2{display:flex;align-items:center;gap:10px;margin:0 4px 14px;font-size:26px;font-weight:800}h2 svg{color:var(--accent)}
  .groups{flex:1;min-height:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:14px}
  .group{display:flex;flex-direction:column;gap:8px;padding:14px 12px;border-radius:20px;background:var(--tile);min-height:0;overflow-y:auto}
  .group h3{margin:0;padding:0 4px;font-size:25px}.note{padding:0 4px 4px;font-size:15px;font-weight:700;color:var(--sub)}
  .item{flex:none;display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:56px;padding:0 16px;border-radius:12px;background:var(--card);box-shadow:inset 5px 0 0 var(--line);text-align:left;font-size:17px;font-weight:700}
  .item.on{background:color-mix(in srgb,var(--c) var(--mix),var(--card));box-shadow:inset 5px 0 0 var(--c)}
  .item span:last-child{font-size:15px;color:var(--sub)}
  .right{display:flex;flex-direction:column;gap:22px;min-height:0}
  .floors{display:flex;flex-direction:column;gap:12px}
  .floor{display:flex;align-items:center;justify-content:space-between;padding:12px 20px;border-radius:20px;background:var(--tile)}
  .floor b{display:block;font-size:18px}.floor .now{font-size:40px;font-weight:800}
  .set{display:flex;align-items:center;gap:14px}
  .round{width:60px;height:60px;border-radius:50%;background:var(--card);font-size:30px}
  .target{min-width:86px;text-align:center;font-size:34px;font-weight:800}.target small{display:block;font-size:13px;color:var(--sub)}
  .cameras{flex:1}.cams{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
  .cam{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;border-radius:20px;background:var(--tile);overflow:hidden;font-size:20px;font-weight:800;padding:0}
  .cam img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .cam span{position:relative;font-size:15px;color:var(--sub)}
  .cam em{position:absolute;left:8px;bottom:8px;padding:5px 12px;border-radius:999px;background:rgba(0,0,0,.6);color:#fff;font-style:normal;font-size:15px}`;

  class OpenSkyDashboard extends HTMLElement {
    setConfig(config) {
      if (!Array.isArray(config.groups)) throw new Error("opensky-dashboard: add a 'groups' list");
      this._config = config;
      this._key = null;
    }

    set hass(hass) {
      this._hass = hass;
      this._render();
    }

    connectedCallback() {
      this._onResize = () => this._fit();
      window.addEventListener("resize", this._onResize);
      this._timer = setInterval(() => { this._key = null; this._render(); }, 15000); // clock, camera pictures
    }

    disconnectedCallback() {
      window.removeEventListener("resize", this._onResize);
      clearInterval(this._timer);
    }

    getCardSize() { return 12; }

    _state(id) { return this._hass.states[id]; }

    _watched() {
      const c = this._config;
      return [...c.groups.flatMap((g) => g.items.map((i) => i.entity)), ...(c.climates || []).map((x) => x.entity),
        ...(c.cameras || []).map((x) => x.entity), ...(c.people || []), c.weather].filter(Boolean);
    }

    _render() {
      if (!this._config || !this._hass) return;
      const t = this._config.theme; // "light", "dark", or follow Home Assistant
      const dark = t ? t === "dark" : !!this._hass.themes?.darkMode;
      const key = dark + this._watched().map((id) => { const s = this._state(id); return s ? s.state + s.last_updated : "-"; }).join();
      if (key === this._key) return; // nothing shown here changed
      this._key = key;
      if (!this.shadowRoot) {
        this.attachShadow({ mode: "open" });
        this.shadowRoot.innerHTML = `<style>${CSS}</style><div class="screen"><div class="board"></div></div>`;
        this.shadowRoot.addEventListener("click", (e) => this._click(e));
      }
      this.toggleAttribute("dark", dark);
      this.shadowRoot.querySelector(".board").innerHTML = this._html();
      this._fit();
    }

    _fit() {
      const board = this.shadowRoot?.querySelector(".board");
      if (!board) return;
      // Fill the screen's shape; scale down (or up) from a 1920x1080 design
      const w = window.innerWidth, h = window.innerHeight, z = Math.min(w / 1920, h / 1080);
      Object.assign(board.style, { width: w / z + "px", height: h / z + "px", transform: `scale(${z})` });
    }

    _html() {
      const c = this._config, now = new Date();
      const hour = now.getHours();
      const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
      const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      const temp = this._state(c.weather)?.attributes.temperature;
      const people = (c.people || []).map((id) => this._state(id)).filter(Boolean)
        .map((s) => `${esc(s.attributes.friendly_name)} ${s.state === "home" ? "home" : "away"}`).join(" · ");
      let on = 0;
      const groups = c.groups.map((g) => {
        let n = 0, total = 0;
        const items = g.items.map((it) => {
          const state = this._state(it.entity)?.state, gone = DOWN.includes(state), isOn = state === "on";
          if (!gone) total++;
          if (isOn) { n++; on++; }
          return `<button class="item${isOn ? " on" : ""}" style="--c:${COLORS[g.color] || COLORS.light}" data-toggle="${esc(it.entity)}" aria-pressed="${isOn}"${gone ? " disabled" : ""}><span>${esc(it.name)}</span><span>${gone ? "Unavailable" : isOn ? "On" : "Off"}</span></button>`;
        }).join("");
        return `<div class="group"><h3>${esc(g.name)}</h3><div class="note">${n} of ${total} on</div>${items}</div>`;
      }).join("");
      const floors = (c.climates || []).map((f) => {
        const s = this._state(f.entity), a = s?.attributes || {};
        const one = typeof a.temperature === "number"; // heat_cool mode has two targets: show, don't change
        const target = one ? `${a.temperature}°` : a.target_temp_low != null ? `${a.target_temp_low}–${a.target_temp_high}` : "–";
        const label = !s || DOWN.includes(s.state) ? "Unavailable" : { heat: "Heat to", cool: "Cool to", off: "Off" }[s.state] || "Set to";
        const btn = (d, text, aria) => `<button class="round" data-climate="${esc(f.entity)}" data-step="${d}" aria-label="${aria}"${one ? "" : " disabled"}>${text}</button>`;
        return `<div class="floor"><div><b>${esc(f.name)}</b><div class="now">${a.current_temperature ?? "–"}°</div></div><div class="set">${btn(-1, "−", "Lower temperature")}<div class="target">${target}<small>${label}</small></div>${btn(1, "+", "Raise temperature")}</div></div>`;
      }).join("");
      const cams = (c.cameras || []).map((cam) => {
        const s = this._state(cam.entity);
        if (!s || DOWN.includes(s.state) || !s.attributes.entity_picture) return `<div class="cam">${esc(cam.name)}<span>Unavailable</span></div>`;
        const src = s.attributes.entity_picture + "&t=" + Math.floor(now / 15000);
        return `<button class="cam" data-more="${esc(cam.entity)}" aria-label="${esc(cam.name)} camera"><img src="${esc(src)}" alt=""><em>${esc(cam.name)}</em></button>`;
      }).join("");
      const nav = [{ icon: "home", name: "Home", here: true }, ...(c.links || [])]
        .map((l) => `<button${l.here ? ' class="here"' : ""}${l.path ? ` data-go="${esc(l.path)}"` : ""}>${icon(ICONS[l.icon] ? l.icon : "menu")}<span>${esc(l.name)}</span></button>`).join("");
      return `<nav aria-label="Pages">${nav}</nav><main>
        <header><h1>${greet}</h1><span>${time}</span>${temp != null ? `<span>${Math.round(temp)}°</span>` : ""}<span class="people">${people}</span><span class="grow"></span>
          <span class="pill">${on} ${on === 1 ? "switch" : "switches"} on</span>${c.all_off ? '<button class="alloff" data-alloff>All outside lights off</button>' : ""}</header>
        <div class="cols"><section><h2>${icon("home", 26)}Switches</h2><div class="groups">${groups}</div></section>
        <div class="right"><section><h2>${icon("therm", 26)}Climate</h2><div class="floors">${floors}</div></section>
        <section class="cameras"><h2>${icon("cam", 26)}Cameras</h2><div class="cams">${cams}</div></section></div></div></main>`;
    }

    _click(e) {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      const h = this._hass, d = b.dataset;
      if (d.toggle) h.callService("homeassistant", "toggle", { entity_id: d.toggle });
      else if ("alloff" in d) h.callService("homeassistant", "turn_off", { entity_id: this._config.all_off });
      else if (d.climate) {
        const a = this._state(d.climate).attributes;
        const step = a.temperature_unit === "°C" || h.config?.unit_system?.temperature === "°C" ? 0.5 : 1;
        const next = Math.min(a.max_temp ?? 95, Math.max(a.min_temp ?? 45, a.temperature + step * Number(d.step)));
        h.callService("climate", "set_temperature", { entity_id: d.climate, temperature: next });
      } else if (d.more) {
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: d.more }, bubbles: true, composed: true }));
      } else if (d.go) {
        history.pushState(null, "", d.go);
        window.dispatchEvent(new CustomEvent("location-changed"));
      }
    }
  }

  if (!customElements.get("opensky-dashboard")) customElements.define("opensky-dashboard", OpenSkyDashboard);
})();
