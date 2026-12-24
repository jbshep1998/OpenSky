// Unit test for lib/lists.js: the on-device provider, and the Todoist provider against a fake Todoist API (no account needed).
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-lists-"));
const SECRETS = path.join(tmp, "secrets.json");
process.env.OPENSKY_LOCAL_LISTS = path.join(tmp, "lists.json");
process.env.OPENSKY_SECRETS = SECRETS;

let passed = 0, failed = 0;
const ok = (name, cond, info) => { cond ? passed++ : failed++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); };
const fails = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

// fake Todoist API v1: two pages of projects, tasks with paging, close/update/delete, Bearer check
const tasks = [
  { id: "t1", content: "Milk", project_id: "p2", child_order: 2 },
  { id: "t2", content: "Eggs", project_id: "p2", child_order: 1 },
  { id: "t3", content: "Mow the lawn", project_id: "p1", child_order: 1 }
];
let nextId = 10; const calls = [], bodies = [];   // bodies: what each POST to a task sent
// Todoist's due object from the request's due fields (just enough of the real parsing for these tests)
const setDue = (t, b) => {
  if (b.due_string === "no date") { delete t.due; return; }
  const date = b.due_datetime || b.due_date;
  if (date) t.due = { ...(t.due || {}), date, is_recurring: !!b.due_string, string: b.due_string || date };
};
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    calls.push(`${req.method} ${url.pathname}`);
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj === undefined ? "" : JSON.stringify(obj)); };
    if (req.headers.authorization !== "Bearer good-token") return send(401, { error: "unauthorized" });
    if (req.method === "GET" && url.pathname === "/api/v1/projects") {
      return url.searchParams.get("cursor") ? send(200, { results: [{ id: "p2", name: "Groceries" }], next_cursor: null })
        : send(200, { results: [{ id: "p1", name: "Chores" }], next_cursor: "page2" });
    }
    if (req.method === "GET" && url.pathname === "/api/v1/tasks") {
      const mine = tasks.filter((t) => t.project_id === url.searchParams.get("project_id"));
      return url.searchParams.get("cursor") ? send(200, { results: mine.slice(1), next_cursor: null }) : send(200, { results: mine.slice(0, 1), next_cursor: mine.length > 1 ? "more" : null });
    }
    if (req.method === "POST" && url.pathname === "/api/v1/tasks") {
      const b = JSON.parse(body); bodies.push(b); tasks.push({ id: `t${nextId++}`, content: b.content, project_id: b.project_id, child_order: 9 }); setDue(tasks[tasks.length - 1], b); return send(200, tasks[tasks.length - 1]);
    }
    let m = url.pathname.match(/^\/api\/v1\/tasks\/([^/]+)(\/close)?$/);
    const i = m ? tasks.findIndex((t) => t.id === m[1]) : -1;
    if (m && i < 0) return send(404, { error: "not found" });
    if (m && req.method === "POST" && m[2]) { tasks.splice(i, 1); return send(204); }
    if (m && req.method === "POST") { const b = JSON.parse(body); bodies.push(b); tasks[i].content = b.content; setDue(tasks[i], b); return send(200, tasks[i]); }
    if (m && req.method === "DELETE") { tasks.splice(i, 1); return send(204); }
    send(404, {});
  });
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENSKY_TODOIST_API = `http://127.0.0.1:${server.address().port}/api/v1`;
  const lists = require(path.join(__dirname, "..", "lib", "lists.js"));

  // ---- on-device ----
  const g = { name: "Groceries" }, local = lists.provider(g);
  ok("1 default provider is on-device; an unknown one is refused", lists.provider({ name: "x", provider: "local" }) === local && /Unknown/.test(await fails(() => lists.provider({ name: "x", provider: "nope" }))));
  ok("2 a new list starts empty (no file yet)", (await local.items(g)).length === 0);
  await local.add(g, "  Milk  "); await local.add(g, "Bread");
  let items = await local.items(g);
  ok("3 add keeps order and tidies spaces", items.map((x) => x.text).join() === "Milk,Bread", items);
  ok("4 empty text is refused kindly", /type something/i.test(await fails(() => local.add(g, "   "))));
  await local.edit(g, items[1], "Rye bread");
  await local.check(g, items[0]);
  items = await local.items(g);
  ok("5 edit + check off", items.map((x) => x.text).join() === "Rye bread", items);
  ok("6 an item that's gone → clear message", /gone/.test(await fails(() => local.check(g, { id: "nope" }))));
  await local.remove(g, items[0]);
  ok("7 delete; other lists untouched", (await local.items(g)).length === 0 && (await local.items({ name: "Other" })).length === 0);
  fs.writeFileSync(process.env.OPENSKY_LOCAL_LISTS, "{ broken");
  items = await local.items(g);
  ok("8 damaged file → empty lists + a copy kept (no crash)", items.length === 0 && fs.readdirSync(tmp).some((f) => f.includes(".damaged-")));

  // ---- on-device due dates ----
  const d = { name: "Dated" };
  await local.add(d, "Taxes", "2027-04-15"); await local.add(d, "Someday", ""); await local.add(d, "Plain");
  items = await local.items(d);
  ok("D1 local: a date is kept and read back; no date → no due field", (await local.dates(d)) === true && items[0].due === "2027-04-15" && !("due" in items[1]) && !("due" in items[2]), items);
  await local.edit(d, items[0], "Taxes!");
  ok("D2 local: an edit without a date leaves it alone", (await local.items(d))[0].due === "2027-04-15");
  await local.edit(d, items[0], "Taxes!", "2027-04-16");
  const moved = (await local.items(d))[0].due;
  await local.edit(d, items[0], "Taxes!", "");
  ok("D3 local: change, then clear", moved === "2027-04-16" && !("due" in (await local.items(d))[0]));
  const before = fs.readFileSync(process.env.OPENSKY_LOCAL_LISTS, "utf8"), refused = [];
  for (const bad of ["2027-02-30", "2027-13-01", "tomorrow", "2027-4-5", "2027-04-15T10:00:00"]) {
    for (const msg of [await fails(() => local.add(d, "x", bad)), await fails(() => local.edit(d, items[2], "x", bad))]) refused.push(/date doesn't look right/.test(msg || ""));
  }
  ok("D4 a bad date is refused kindly, nothing saved", refused.every(Boolean) && fs.readFileSync(process.env.OPENSKY_LOCAL_LISTS, "utf8") === before, refused);

  // ---- Todoist ----
  const shop = { name: "Shopping", provider: "todoist", project: "groceries" }, todo = lists.provider(shop);
  ok("9 no token → says where to put it", /secrets\.json/.test(await fails(() => todo.items(shop))));
  fs.writeFileSync(SECRETS, JSON.stringify({ lists: { todoist: { token: "bad-token" } } }));
  ok("10 refused token → says what to check", /refused the API token/.test(await fails(() => todo.items(shop))));
  fs.writeFileSync(SECRETS, JSON.stringify({ lists: { todoist: { token: "good-token" } } }));
  fs.utimesSync(SECRETS, new Date(), new Date(Date.now() + 5000));   // make sure the change is seen
  items = await todo.items(shop);
  ok("11 project by name (any case, across pages) + all task pages, in Todoist's order", items.map((x) => x.text).join() === "Eggs,Milk", items);
  ok("12 an unknown project → names it", /No Todoist project called "Pets"/.test(await fails(() => todo.items({ name: "Pets", provider: "todoist" }))));
  await todo.add(shop, "Butter");
  await todo.edit(shop, items[0], "Brown eggs");
  await todo.check(shop, items[1]);
  items = await todo.items(shop);
  ok("13 add / edit / check off reach Todoist", items.map((x) => x.text).join() === "Brown eggs,Butter", items);
  await todo.remove(shop, items[1]);
  ok("14 delete; projectId works without a lookup", (await todo.items({ name: "x", provider: "todoist", projectId: "p2" })).map((x) => x.text).join() === "Brown eggs");
  ok("15 an item deleted in Todoist → clear message", /Not found in Todoist/.test(await fails(() => todo.check(shop, { id: "gone" }))));

  // due dates
  const dated = async (text) => (await todo.items(shop)).find((x) => x.text === text);
  const sent = () => bodies[bodies.length - 1];
  const noDueFields = (b) => !Object.keys(b).some((k) => k.startsWith("due"));
  await todo.add(shop, "Stamps", "2027-01-05");
  ok("D5 Todoist: create sends due_date, read back", (await todo.dates(shop)) === true && sent().due_date === "2027-01-05" && (await dated("Stamps")).due === "2027-01-05", sent());
  await todo.add(shop, "Glue", "");
  ok("D6 Todoist: no date → no due fields; a bad date never reaches Todoist", noDueFields(sent()) && /date doesn't/.test(await fails(() => todo.add(shop, "Bad", "2027-02-30"))) && !tasks.some((t) => t.content === "Bad"), sent());
  await todo.edit(shop, await dated("Stamps"), "Stamps x10", "2027-01-05");
  ok("D7 Todoist: unchanged date sends no due fields", noDueFields(sent()) && (await dated("Stamps x10")).due === "2027-01-05", sent());
  tasks.push({ id: "t50", content: "Dentist", project_id: "p2", child_order: 20, due: { date: "2027-01-08T17:00:00", is_recurring: false, string: "Jan 8 5pm" } });
  let it = await dated("Dentist");
  ok("D8 Todoist: a timed date is read back as day + time", it.due === "2027-01-08" && it.time === "17:00:00" && !it.repeat, it);
  await todo.edit(shop, it, "Dentist", "2027-01-09");
  ok("D9 Todoist: a new day keeps the time (due_datetime)", sent().due_datetime === "2027-01-09T17:00:00" && !("due_date" in sent()) && !("due_string" in sent()), sent());
  tasks.push({ id: "t51", content: "Bins", project_id: "p2", child_order: 21, due: { date: "2027-01-04", is_recurring: true, string: "every monday", lang: "en" } });
  it = await dated("Bins");
  await todo.edit(shop, it, "Bins", "2027-01-05");
  ok("D10 Todoist: a repeating task keeps its repeat (due_string + due_lang with the new date)", it.repeat === "every monday" && sent().due_date === "2027-01-05" && sent().due_string === "every monday" && sent().due_lang === "en", sent());
  await todo.edit(shop, await dated("Bins"), "Bins", "");
  ok("D11 Todoist: clearing sends due_string \"no date\" only", sent().due_string === "no date" && !("due_date" in sent()) && !("due_datetime" in sent()) && !(await dated("Bins")).due, sent());
  tasks.push({ id: "t52", content: "Call", project_id: "p2", child_order: 22, due: { date: "2027-01-08T12:30:00Z" } });
  ok("D12 Todoist: a fixed-moment (Z) time is shown on the Pi's clock", (await dated("Call")).due === "2027-01-08" && /^\d\d:30:00$/.test((await dated("Call")).time));

  server.close();
  ok("16 Todoist unreachable → friendly message", /Can't reach Todoist/.test(await fails(() => todo.items(shop))));

  // ---- Home Assistant to-do ----
  const haItems = [{ uid: "u1", summary: "Bread", status: "needs_action" }, { uid: "u2", summary: "Old", status: "completed" }];
  const haCalls = [];
  let haUid = 2;
  let features = 4 | 8 | 1 | 2;   // what GET /api/states/<entity> says the list can do
  const haServer = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (req.headers.authorization !== "Bearer ha-token") return send(401, {});
      if (req.method === "GET" && req.url === "/api/states/todo.shopping") return send(200, { entity_id: "todo.shopping", attributes: { supported_features: features } });
      if (req.method === "GET") return send(404, {});
      const b = JSON.parse(body || "{}"), svc = req.url.replace(/^\/api\/services\/todo\//, "");
      haCalls.push(`${svc} ${JSON.stringify(b)}`);
      if (b.entity_id !== "todo.shopping") return send(400, { message: "no such entity" });
      if (svc === "get_items?return_response") return send(200, { changed_states: [], service_response: { "todo.shopping": { items: haItems } } });
      if (svc === "add_item") { haItems.push({ uid: `u${++haUid}`, summary: b.item, status: "needs_action", ...(b.due_date ? { due: b.due_date } : {}) }); return send(200, []); }
      const it = haItems.find((x) => x.uid === (Array.isArray(b.item) ? b.item[0] : b.item));
      if (!it) return send(400, { message: "not found" });
      if (svc === "update_item") { if (b.status) it.status = b.status; if (b.rename) it.summary = b.rename; if ("due_date" in b) { if (b.due_date) it.due = b.due_date; else delete it.due; } return send(200, []); }
      if (svc === "remove_item") { haItems.splice(haItems.indexOf(it), 1); return send(200, []); }
      send(404, {});
    });
  });
  await new Promise((r) => haServer.listen(0, "127.0.0.1", r));
  const shopping = { name: "Shopping", provider: "homeassistant", entity: "todo.shopping" }, hap = lists.provider(shopping);
  ok("17 HA not set up → says what to add", /homeassistant\.url/.test(await fails(() => hap.items(shopping))));
  fs.writeFileSync(SECRETS, JSON.stringify({ homeassistant: { url: `http://127.0.0.1:${haServer.address().port}/`, token: "ha-token" } }));
  fs.utimesSync(SECRETS, new Date(), new Date(Date.now() + 10000));
  items = await hap.items(shopping);
  ok("18 HA: open items only, by uid", items.map((x) => x.text).join() === "Bread" && items[0].id === "u1", items);
  await hap.add(shopping, "Milk"); items = await hap.items(shopping);
  await hap.edit(shopping, items[0], "Rye bread"); await hap.check(shopping, items[1]);
  items = await hap.items(shopping);
  ok("19 HA: add / rename / check off use todo.add_item / update_item", items.map((x) => x.text).join() === "Rye bread" && haCalls.some((c) => /^update_item .*"rename":"Rye bread"/.test(c)) && haCalls.some((c) => /^update_item .*"status":"completed"/.test(c)), haCalls.slice(-3));
  await hap.remove(shopping, items[0]);
  ok("20 HA: delete uses todo.remove_item", (await hap.items(shopping)).length === 0);
  ok("21 HA: a missing or wrong entity is explained", /needs its Home Assistant list/.test(await fails(() => hap.items({ name: "X", provider: "homeassistant" }))) && /didn't accept/.test(await fails(() => hap.items({ name: "X", provider: "homeassistant", entity: "todo.nope" }))));
  // due dates
  const haSent = () => JSON.parse(haCalls[haCalls.length - 1].replace(/^\S+ /, ""));
  ok("D13 HA: no due date field unless supported_features has bit 16", (await hap.dates(shopping)) === false);
  features = 32 | 64;
  const only32 = await hap.dates(shopping);
  features = 16 | 1;
  ok("D14 HA: bit 16 → dates; unknown list or no entity → no", only32 === false && (await hap.dates(shopping)) === true && (await hap.dates({ name: "X", provider: "homeassistant", entity: "todo.nope" })) === false && (await hap.dates({ name: "X", provider: "homeassistant" })) === false);
  await hap.add(shopping, "Jam", "2027-01-05");
  const added = haSent();
  items = await hap.items(shopping);
  ok("D15 HA: add sends due_date, read back", added.due_date === "2027-01-05" && items[0].due === "2027-01-05", { added, items });
  await hap.edit(shopping, items[0], "Plum jam", "2027-01-05");
  const same = haSent();
  await hap.edit(shopping, items[0], "Plum jam", "2027-01-06");
  const changed = haSent();
  ok("D16 HA: update sends due_date only when it changed", !("due_date" in same) && changed.due_date === "2027-01-06", { same, changed });
  await hap.edit(shopping, (await hap.items(shopping))[0], "Plum jam", "");
  const cleared = haSent();
  ok("D17 HA: clearing sends due_date null", cleared.due_date === null && !("due" in (await hap.items(shopping))[0]), cleared);
  await hap.add(shopping, "Tea", "");
  ok("D18 HA: no date → no due_date; bad date refused", !("due_date" in haSent()) && /date doesn't/.test(await fails(() => hap.add(shopping, "x", "2027-02-30"))));
  haItems.push({ uid: "u90", summary: "Timed", status: "needs_action", due: "2027-01-07T18:00:00+00:00" });
  ok("D19 HA: a timed due is read back as its day", (await hap.items(shopping)).find((x) => x.text === "Timed").due === "2027-01-07");
  fs.writeFileSync(SECRETS, JSON.stringify({ homeassistant: { url: `http://127.0.0.1:${haServer.address().port}`, token: "wrong" } }));
  fs.utimesSync(SECRETS, new Date(), new Date(Date.now() + 20000));
  ok("22 HA: a refused token is explained", /refused the token/.test(await fails(() => hap.items(shopping))));
  haServer.close();

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
})().catch((e) => { console.log(`SUMMARY pass=${passed} fail=${failed + 1} (crashed: ${e.message})`); process.exit(1); });
