/* MMM-OpenSky-Chores — node helper: the chores on the Pi (lib/chores.js), shared with the phone setup page.
 *   OS_CH_BOARD {day}                → OS_CH_STATE {board}
 *   OS_CH_TOGGLE {day, id, by}       → OS_CH_STATE (+ OS_CH_TICKED {id, done})
 *   OS_CH_SAVE {chore} · OS_CH_REMOVE {id} · OS_CH_REWARD {who, goal, text} → OS_CH_STATE, or OS_CH_ERROR {message}
 * Any change (here or from the phone) sends the board again.
 * Home's today tile and Chores card: OS_CH_TODAY {day, total, left, people: [{name, color, anyone, total, left,
 * chores: [{id, name, icon, time, stars, weekly, done, by}]}]} — after the start, every change, and every board (so a
 * new day is picked up when the page asks).
 */
const NodeHelper = require("node_helper");
const path = require("path");
const chores = require(path.join(global.root_path, "modules", "opensky-lib", "chores.js"));

module.exports = NodeHelper.create({
  start() {
    this.cfg = { people: [], firstDay: 0 };
    this.day = null;
    chores.onChange(() => { if (this.day) this.send(); else this.today(); });
  },

  send() {
    try { this.sendSocketNotification("OS_CH_STATE", chores.board(this.day, this.cfg.people, this.cfg.firstDay)); } catch (e) { this.fail(e); }
    this.today();
  },

  // what's left today (for Home)
  today() {
    try {
      const d = new Date(), p = (n) => String(n).padStart(2, "0");
      const b = chores.board(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, this.cfg.people, this.cfg.firstDay);
      const people = b.columns.map((c) => ({ name: c.name, color: c.color, anyone: !!c.anyone, total: c.chores.length, left: c.chores.filter((x) => !x.done).length,
        chores: c.chores.map((x) => ({ id: x.id, name: x.name, icon: x.icon, time: x.time, stars: x.stars, weekly: !!x.weekly, done: x.done, by: x.by })) })).filter((c) => c.total);
      this.sendSocketNotification("OS_CH_TODAY", { day: b.day, total: people.reduce((a, c) => a + c.total, 0), left: people.reduce((a, c) => a + c.left, 0), people });
    } catch (e) { /* (Home just shows nothing) */ }
  },

  fail(e) { this.sendSocketNotification("OS_CH_ERROR", { message: e && e.message ? e.message : "Something went wrong" }); },

  socketNotificationReceived(n, p) {
    p = p || {};
    try {
      if (n === "OS_CH_INIT") {
        this.cfg = { people: Array.isArray(p.people) ? p.people : [], firstDay: p.firstDay === 1 ? 1 : 0 };
        this.today();
        return;
      }
      if (n === "OS_CH_TODAY") { this.today(); return; }
      if (n === "OS_CH_BOARD") { this.day = String(p.day || ""); this.send(); return; }
      if (n === "OS_CH_TOGGLE") {
        const done = chores.toggle(String(p.day), String(p.id), p.by, this.cfg.firstDay);
        this.sendSocketNotification("OS_CH_TICKED", { id: p.id, done });
        return;   // the change event sends the board
      }
      if (n === "OS_CH_SAVE") { chores.save(p.chore); this.sendSocketNotification("OS_CH_SAVED", { ok: true }); return; }
      if (n === "OS_CH_REMOVE") { chores.remove(String(p.id)); this.sendSocketNotification("OS_CH_SAVED", { ok: true }); return; }
      if (n === "OS_CH_REWARD") { chores.setReward(p.who, Number(p.goal) || 0, p.text); this.sendSocketNotification("OS_CH_SAVED", { ok: true }); return; }
      if (n === "OS_CH_LIST") { this.sendSocketNotification("OS_CH_LIST", chores.list()); }
    } catch (e) {
      this.fail(e);
      if (this.day) this.send();   // (back to what's really saved)
    }
  }
});
