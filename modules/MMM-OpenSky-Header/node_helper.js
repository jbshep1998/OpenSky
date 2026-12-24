/* MMM-OpenSky-Header node helper
 * - WEATHER_FETCH {provider, latitude, longitude, units} → WEATHER_RESULT {ok, current, daily} | {ok:false, error}
 *   (OpenWeatherMap's key comes from secrets.json, never from the page)
 * - GAME_FETCH {league, team, ymd} → GAME_RESULT {ok, event|null, next|null}: ESPN's public scoreboard: the game
 *   on that day, and the next one still to be played. ESPN refuses requests from the page itself (browser origin)
 *   but not from the server.
 */
const NodeHelper = require("node_helper");
const path = require("path");
// The shared library sits at <MagicMirror>/modules/opensky-lib (resolve from MagicMirror's root, not this file:
// in development this module folder is a link into the OpenSky repo)
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { fetchWeather } = lib("weather.js");
const { secret } = lib("secrets.js");

// OpenSky league name → ESPN "sport/league" path
const LEAGUES = {
  nfl: "football/nfl", "college-football": "football/college-football",
  nba: "basketball/nba", wnba: "basketball/wnba", "mens-college-basketball": "basketball/mens-college-basketball",
  mlb: "baseball/mlb", nhl: "hockey/nhl", mls: "soccer/usa.1", nwsl: "soccer/usa.nwsl", epl: "soccer/eng.1"
};

// Without a group, ESPN's college scoreboards list only ranked teams (FBS = 80, Division I basketball = 50)
const GROUPS = { "college-football": 80, "mens-college-basketball": 50 };
// ESPN takes one day or one month (a range of days is refused), and ignores a limit much over 500
async function scoreboard(league, dates) {
  const group = GROUPS[league] ? `&groups=${GROUPS[league]}` : "";
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${LEAGUES[league]}/scoreboard?dates=${dates}&limit=500${group}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).events || [];
}

const playsIn = (ev, team) => (ev.competitions?.[0]?.competitors || []).some((c) => c.team?.abbreviation === team);
// Still to be played: not started, and not postponed or canceled
function upcoming(ev) {
  const type = ev.competitions?.[0]?.status?.type || ev.status?.type || {};
  return (type.state || "pre") === "pre" && !/POSTPONED|CANCELED|CANCELLED|SUSPENDED|FORFEIT/.test(type.name || "");
}

// Where to look for the next game, in order. A month at a time; college basketball plays more than 500 games in
// under two weeks, so a month would be cut off and it goes a day at a time (three weeks covers its breaks).
function searchDates(league, ymd) {
  const y = +ymd.slice(0, 4), m = +ymd.slice(4, 6) - 1, d = +ymd.slice(6);
  const fmt = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, "");
  if (league === "mens-college-basketball") return Array.from({ length: 21 }, (_, n) => fmt(Date.UTC(y, m, d + n)));
  return [0, 1, 2].map((n) => fmt(Date.UTC(y, m + n, 1)).slice(0, 6));
}

// The team's earliest game still to be played, from the day `ymd` on (not the one already on the pill)
async function findNextGame(league, team, ymd, skipId) {
  for (const dates of searchDates(league, ymd)) {
    const found = (await scoreboard(league, dates))
      .filter((e) => e.id !== skipId && playsIn(e, team) && upcoming(e))
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))[0];
    if (found) return found;
  }
  return null;
}

module.exports = NodeHelper.create({
  async socketNotificationReceived(n, p) {
    if (n === "WEATHER_FETCH") {
      try {
        const w = await fetchWeather({ ...p, apiKey: secret("weather.openweathermap.apiKey") });
        this.sendSocketNotification("WEATHER_RESULT", { ok: true, current: w.current, daily: w.daily, hourly: w.hourly || [] });
      } catch (e) {
        this.sendSocketNotification("WEATHER_RESULT", { ok: false, error: e.message });
      }
      return;
    }
    if (n !== "GAME_FETCH" || !p || !/^\d{8}$/.test(p.ymd || "") || !/^[A-Z0-9]{2,5}$/.test(p.team || "")) return;
    if (!LEAGUES[p.league]) return this.sendSocketNotification("GAME_RESULT", { ok: false, error: `unknown league "${p.league}" (use one of: ${Object.keys(LEAGUES).join(", ")})` });
    try {
      const event = (await scoreboard(p.league, p.ymd)).find((e) => playsIn(e, p.team)) || null;
      // A game that hasn't started is the next game itself
      const next = event && upcoming(event) ? null : await this.nextGame(p.league, p.team, p.ymd, event?.id);
      this.sendSocketNotification("GAME_RESULT", { ok: true, event, next, nextFailed: next === undefined });
    } catch (e) {
      this.sendSocketNotification("GAME_RESULT", { ok: false, error: e.message });
    }
  },

  // The next game changes rarely, and the pill asks every minute during a game: look it up at most once an hour.
  // A failed lookup must not take the live score away, so it keeps the last answer.
  async nextGame(league, team, ymd, skipId) {
    const key = `${league} ${team} ${ymd} ${skipId || ""}`, c = this._next;
    if (c && c.key === key && Date.now() - c.at < 60 * 60 * 1000 && !(c.event && Date.parse(c.event.date) <= Date.now())) return c.event;
    try {
      this._next = { key, at: Date.now(), event: await findNextGame(league, team, ymd, skipId) };
    } catch (e) {
      console.warn(`MMM-OpenSky-Header: next game lookup failed: ${e.message}`);
      return c && c.key === key ? c.event : undefined;   // undefined: not known, ask again soon
    }
    return this._next.event;
  }
});
