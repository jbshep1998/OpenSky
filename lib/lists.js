/* OpenSky lists (server side) — the family's lists, from whichever provider each list uses.
 * Used by MMM-OpenSky-Lists' node helper. The page never talks to a provider (or sees a token) itself.
 *
 * A list (from opensky.json → lists.lists):  { name, color?, provider: "local" | "todoist", project? }
 *   local   — kept on the Pi in config/lists.json (no account). Default.
 *   todoist — a Todoist project: "project" (its name; default: the list's name) or "projectId".
 *             Token: secrets.json → lists.todoist.token
 *   homeassistant — a Home Assistant to-do list: "entity" (e.g. "todo.shopping_list").
 *             Address + long-lived token: secrets.json → homeassistant.url / homeassistant.token
 *
 * Every provider answers the same calls:
 *   items(list)                → [{ id, text, due? }]   (open items, in the provider's order)
 *   dates(list)                → can this list's items have a due date?
 *   add(list, text, due?) · check(list, item) · edit(list, item, text, due?) · remove(list, item)
 * An item is { id, text } plus, when it has one, due: "YYYY-MM-DD". For add / edit, due "" means no date, and
 * leaving it out means "don't touch it". Errors carry a friendly message (shown on screen as a toast).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MM_ROOT = global.root_path || process.cwd();
const { secret } = require(path.join(__dirname, "secrets.js"));

/* ---------------- on-device lists ---------------- */
const FILE = process.env.OPENSKY_LOCAL_LISTS || path.join(MM_ROOT, "config", "lists.json");

function readStore() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
    return data && typeof data.lists === "object" && data.lists ? data : { version: 1, lists: {} };
  } catch (e) {
    if (e.code !== "ENOENT") {
      // damaged file: keep a copy for recovery, start empty rather than crash
      try { fs.copyFileSync(FILE, `${FILE}.damaged-${Date.now()}`); } catch (x) { /* ignore */ }
      console.error(`[OpenSky] lists.json unreadable (${e.message}); a copy was kept`);
    }
    return { version: 1, lists: {} };
  }
}

function writeStore(store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1));
  fs.renameSync(tmp, FILE);   // atomic: a power cut can't leave half a file
}

function cleanText(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) throw new Error("Please type something first");
  if (t.length > 500) throw new Error("That's a bit long — keep it under 500 characters");
  return t;
}

// "YYYY-MM-DD" (a real day), "" for no date, undefined to leave it alone
function cleanDue(due) {
  if (due === undefined || due === null) return undefined;
  const d = String(due);
  if (d === "") return "";
  const t = new Date(`${d}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d) throw new Error("That date doesn't look right. Pick it again.");
  return d;
}

function localChange(list, fn) {
  const store = readStore();
  const items = Array.isArray(store.lists[list.name]) ? store.lists[list.name] : [];
  fn(items);
  store.lists[list.name] = items;
  writeStore(store);
}

function localFind(items, item) {
  const i = items.findIndex((x) => x.id === item.id);
  if (i < 0) throw new Error("That item is gone (it may have just been changed)");
  return i;
}

const local = {
  async items(list) {
    const items = readStore().lists[list.name];
    return (Array.isArray(items) ? items : []).map((x) => ({ id: x.id, text: x.text, ...(x.due ? { due: x.due } : {}) }));
  },
  async dates() { return true; },
  async add(list, text, due) {
    const t = cleanText(text), d = cleanDue(due);
    localChange(list, (items) => items.push({ id: crypto.randomUUID(), text: t, ...(d ? { due: d } : {}), created: new Date().toISOString() }));
  },
  async check(list, item) { localChange(list, (items) => items.splice(localFind(items, item), 1)); },
  async remove(list, item) { localChange(list, (items) => items.splice(localFind(items, item), 1)); },
  async edit(list, item, text, due) {
    const t = cleanText(text), d = cleanDue(due);
    localChange(list, (items) => {
      const it = items[localFind(items, item)];
      it.text = t;
      if (d) it.due = d; else if (d === "") delete it.due;
    });
  }
};

/* ---------------- Todoist (API v1) ---------------- */
const TODOIST = process.env.OPENSKY_TODOIST_API || "https://api.todoist.com/api/v1";
let projectIds = new Map();   // project name (lower case) → id, for this token
let projectToken = null;

function todoistToken() {
  const t = secret("lists.todoist.token");
  if (!t) throw new Error("Todoist isn't set up — add your API token to secrets.json (lists.todoist.token)");
  return t;
}

async function todoist(method, url, body) {
  const token = todoistToken();
  let res;
  try {
    res = await fetch(`${TODOIST}${url}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) {
    throw new Error("Can't reach Todoist. Check the internet and try again.");
  }
  if (res.status === 401 || res.status === 403) throw new Error("Todoist refused the API token — check lists.todoist.token in secrets.json");
  if (res.status === 404) throw Object.assign(new Error("Not found in Todoist (it may have just been changed)"), { status: 404 });
  if (res.status === 429) throw new Error("Todoist says slow down — try again in a minute");
  if (!res.ok) throw new Error(`Todoist error (HTTP ${res.status})`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

async function todoistAll(url) {
  const out = [];
  let cursor = null;
  do {
    const sep = url.includes("?") ? "&" : "?";
    const page = await todoist("GET", `${url}${sep}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...((page && page.results) || []));
    cursor = page && page.next_cursor;
  } while (cursor);
  return out;
}

async function projectId(list) {
  if (list.projectId) return String(list.projectId);
  const want = String(list.project || list.name);
  const token = todoistToken();
  if (token !== projectToken || !projectIds.has(want.toLowerCase())) {
    projectIds = new Map((await todoistAll("/projects")).map((p) => [String(p.name).toLowerCase(), p.id]));
    projectToken = token;
  }
  const id = projectIds.get(want.toLowerCase());
  if (!id) throw new Error(`No Todoist project called "${want}" — check the list's "project" in opensky.json`);
  return id;
}

// Todoist's due: { date: "2026-12-30" }, or with a time "2026-12-30T17:00:00" (no "Z": the same clock time anywhere;
// with "Z": a fixed moment, shown on the Pi's clock). Kept on the item so a new date keeps the time and the repeat.
const pad = (n) => String(n).padStart(2, "0");
function todoistDue(due) {
  if (!due || !due.date) return {};
  let day = String(due.date).slice(0, 10), time = String(due.date).slice(11, 19);
  if (/Z$/.test(due.date)) {
    const d = new Date(due.date);
    day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  return { due: day, ...(time ? { time } : {}), ...(due.is_recurring && due.string ? { repeat: due.string, ...(due.lang ? { lang: due.lang } : {}) } : {}) };
}
// the fields that change a task's date (none when it isn't changing)
function todoistDueChange(item, due) {
  const d = cleanDue(due);
  if (d === undefined || d === (item.due || "")) return {};
  if (d === "") return { due_string: "no date" };
  const when = item.time ? { due_datetime: `${d}T${item.time}` } : { due_date: d };
  return item.repeat ? { ...when, due_string: item.repeat, ...(item.lang ? { due_lang: item.lang } : {}) } : when;   // the repeat stays
}

const todo = {
  async dates() { return true; },
  async items(list) {
    const id = await projectId(list);
    const tasks = await todoistAll(`/tasks?project_id=${encodeURIComponent(id)}`);
    return tasks.filter((t) => !t.checked && !t.is_deleted)
      .sort((a, b) => (a.child_order ?? 0) - (b.child_order ?? 0))
      .map((t) => ({ id: String(t.id), text: t.content, ...todoistDue(t.due) }));
  },
  async add(list, text, due) {
    const content = cleanText(text), d = cleanDue(due);
    await todoist("POST", "/tasks", { content, project_id: await projectId(list), ...(d ? { due_date: d } : {}) });
  },
  async check(list, item) { await todoist("POST", `/tasks/${encodeURIComponent(item.id)}/close`); },
  async edit(list, item, text, due) { await todoist("POST", `/tasks/${encodeURIComponent(item.id)}`, { content: cleanText(text), ...todoistDueChange(item, due) }); },
  async remove(list, item) { await todoist("DELETE", `/tasks/${encodeURIComponent(item.id)}`); }
};

/* ---------------- Home Assistant to-do lists ---------------- */
async function ha(service, body, response) {
  const url = String(secret("homeassistant.url") || "").replace(/\/+$/, ""), token = secret("homeassistant.token");
  if (!url || !token) throw new Error("Home Assistant isn't set up — add homeassistant.url and homeassistant.token to secrets.json");
  let res;
  try {
    res = await fetch(`${url}/api/services/todo/${service}${response ? "?return_response" : ""}`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
  } catch (e) {
    throw new Error("Can't reach Home Assistant. Is it on, and is the address right?");
  }
  if (res.status === 401 || res.status === 403) throw new Error("Home Assistant refused the token — check homeassistant.token in secrets.json");
  if (res.status === 400) throw new Error("Home Assistant didn't accept that (does the to-do list exist?)");
  if (!res.ok) throw new Error(`Home Assistant error (HTTP ${res.status})`);
  return res.json().catch(() => null);
}
const entity = (list) => {
  const e = String(list.entity || "");
  if (!/^todo\.[a-z0-9_]+$/.test(e)) throw new Error(`"${list.name}" needs its Home Assistant list, e.g. "entity": "todo.shopping_list"`);
  return e;
};

// Only some Home Assistant lists take a due date (its Shopping List doesn't): TodoListEntityFeature.SET_DUE_DATE_ON_ITEM
const HA_DUE_DATE = 16;
async function haDates(list) {
  const url = String(secret("homeassistant.url") || "").replace(/\/+$/, ""), token = secret("homeassistant.token");
  if (!url || !token) return false;
  try {
    const res = await fetch(`${url}/api/states/${entity(list)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
    const state = res.ok ? await res.json() : null;
    return !!(Number(state && state.attributes && state.attributes.supported_features) & HA_DUE_DATE);
  } catch (e) { return false; }   // no date field until Home Assistant says it can
}

const homeassistant = {
  dates: haDates,
  async items(list) {
    const e = entity(list);
    const d = await ha("get_items", { entity_id: e, status: "needs_action" }, true);
    const items = (((d && d.service_response) || {})[e] || {}).items || [];
    return items.filter((it) => it.status !== "completed").map((it) => ({ id: String(it.uid || it.summary), text: it.summary, ...(it.due ? { due: String(it.due).slice(0, 10) } : {}) }));
  },
  async add(list, text, due) {
    const item = cleanText(text), d = cleanDue(due);
    await ha("add_item", { entity_id: entity(list), item, ...(d ? { due_date: d } : {}) });
  },
  async check(list, item) { await ha("update_item", { entity_id: entity(list), item: item.id, status: "completed" }); },
  async edit(list, item, text, due) {
    const rename = cleanText(text), d = cleanDue(due);
    const date = d === undefined || d === (item.due || "") ? {} : { due_date: d || null };
    await ha("update_item", { entity_id: entity(list), item: item.id, rename, ...date });
  },
  async remove(list, item) { await ha("remove_item", { entity_id: entity(list), item: [item.id] }); }
};

/* ---------------- public ---------------- */
const PROVIDERS = { local, todoist: todo, homeassistant };

module.exports = {
  FILE,
  PROVIDERS: Object.keys(PROVIDERS),
  provider(list) {
    const p = PROVIDERS[(list && list.provider) || "local"];
    if (!p) throw new Error(`Unknown list provider "${list.provider}"`);
    return p;
  }
};
