// Phone setup → Cameras, the way a person does it: add a camera (test it first), save, open it again (the address is
// never shown), remove it. The doorbell's ring: the switch shows the address to paste, saved with its token. Against a stand-in rtsps camera. Uses writable copies of the settings (tools/out).
// Needs ffmpeg and openssl.
const fs = require("fs"), path = require("path");
const standIn = require("../fixtures/rtsp-camera.js");
const OUT = path.join(__dirname, "..", "out");
const PORT = 8556, TOKEN = "TestersDoorToken9x";
const URL_OK = `rtsps://127.0.0.1:${PORT}/${TOKEN}?enableSrtp`;
const starting = standIn({ port: PORT, token: TOKEN, secure: true });

module.exports = async (page, h, app) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 100) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  const settings = () => JSON.parse(fs.readFileSync(path.join(OUT, "opensky.test.json"), "utf8"));
  const secrets = () => JSON.parse(fs.readFileSync(path.join(OUT, "secrets.test.json"), "utf8"));
  const cam = await starting;
  try {
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETUP_OPEN"));
    await until(() => page.evaluate(() => document.querySelectorAll(".osu-code span").length === 6));
    const code = await page.evaluate(() => [...document.querySelectorAll(".osu-code span")].map((s) => s.textContent).join(""));
    await app.evaluate(({ BrowserWindow }) => { const w = new BrowserWindow({ width: 390, height: 844, show: true }); w.loadURL("http://localhost:8091/"); });
    const phone = await app.waitForEvent("window", { timeout: 20000 });
    await phone.waitForLoadState();
    await until(() => phone.evaluate(() => !!document.querySelector(".code-input")));
    await phone.fill(".code-input", code);
    await until(() => phone.evaluate(() => !!document.querySelector("#cameras")));

    const tap = async (selector, label) => {
      const done = await phone.evaluate(([sel, t]) => { const b = [...document.querySelectorAll(sel)].find((x) => t == null || x.textContent.trim() === t); if (b) b.click(); return !!b; }, [selector, label]);
      if (!done) throw new Error(`nothing to tap: ${selector} "${label}"`);
      await h.sleep(350);
    };
    const sheet = () => phone.evaluate(() => {
      const s = document.querySelector(".sheet");
      if (!s) return null;
      const img = s.querySelector(".cam-shot img");
      return { err: s.querySelector(".err")?.textContent || "", picture: img && img.complete ? [img.naturalWidth, img.naturalHeight] : null, placeholder: s.querySelector("input[type=password]")?.placeholder, value: s.querySelector("input[type=password]")?.value };
    });
    const save = async () => { await tap(".bar .btn", "Save"); return until(() => phone.evaluate(() => /Saved ✓/.test(document.querySelector(".bar")?.textContent || ""))); };
    const test = async () => { await tap(".sheet .btn", "Test the camera"); await until(async () => { const s = await sheet(); return s.picture || s.err; }); return sheet(); };

    await phone.evaluate(() => document.querySelector('a[href="#cameras"]').click());
    await tap("#cameras .add", null);
    await phone.fill(".sheet input.input[type=text]", "Front Door");
    await phone.fill(".sheet input[type=password]", "http://192.168.1.9/video");
    await tap(".sheet-foot .btn", "Add");
    ok("an address that isn't RTSP isn't accepted, and the sheet says why", /starts with rtsp/.test((await sheet())?.err || ""), await sheet());
    await phone.fill(".sheet input[type=password]", URL_OK.replace(TOKEN, "NotTheRightToken42"));
    let s = await test();
    ok("Test the camera with a wrong address → a plain message, no picture", /doesn't know this address/.test(s.err) && !s.picture, s);
    await phone.fill(".sheet input[type=password]", URL_OK);
    s = await test();
    ok("Test the camera with the right address → its picture, before anything is saved", !s.err && s.picture && s.picture[0] === 810 && !(secrets().cameras || {})["front-door"], s);
    await phone.evaluate(() => document.querySelector(".sheet .cam-shot").scrollIntoView({ block: "center" })); await h.sleep(500);
    await phone.screenshot({ path: path.join(OUT, "camera-phone.png") });
    // the doorbell's ring: the switch shows the address to paste into the doorbell system
    const ringField = () => phone.evaluate(() => document.querySelector(".sheet .cam-ring input")?.value || "");
    const flip = () => tap(".sheet .switch-line .toggle", null);
    ok("the ring is off for a new camera: no ring address", (await phone.evaluate(() => document.querySelector(".sheet .switch-line .toggle")?.getAttribute("aria-checked"))) === "false" && !(await ringField()));
    const chime = () => phone.evaluate(() => document.querySelector(".sheet .cam-ring .toggle")?.getAttribute("aria-checked") || null);
    const flipChime = () => tap(".sheet .cam-ring .toggle", null);
    ok("…and no chime switch while the ring is off", (await chime()) === null);
    await flip();
    await until(ringField, 20);
    ok("switched on → a chime switch, on by default", (await chime()) === "true" && (await phone.evaluate(() => /Play a chime/.test(document.querySelector(".sheet .cam-ring").textContent))), await chime());
    const address = await ringField(), ringToken = address.split("/ring/")[1] || "";
    ok("switched on → a ring address: this computer's address, port 8095, a long random token", /^http:\/\/(?!127\.|localhost)[^/]+:8095\/ring\/[0-9a-f]{48}$/.test(address), address.replace(ringToken, "<token>"));
    ok("…and nothing is saved yet", !(secrets().cameras || {})["front-door"]);
    await flip(); await flip(); await until(ringField, 20);
    ok("off and on again: the same address", (await ringField()) === address);
    await phone.evaluate(() => document.querySelector(".sheet .cam-ring").scrollIntoView({ block: "end" })); await h.sleep(500);
    await phone.screenshot({ path: path.join(OUT, "camera-phone-ring.png") });
    await tap(".sheet-foot .btn", "Add");
    ok("save", await save());
    ok("saved: ring on in opensky.json, the ring token only in secrets.json",
      settings().cameras["front-door"].ring === true && secrets().cameras["front-door"].ringToken === ringToken && !JSON.stringify(settings()).includes(ringToken), { cameras: settings().cameras });
    ok("saved with the chime on: no \"ringSound\" on the camera", !("ringSound" in settings().cameras["front-door"]), settings().cameras);
    ok("saved: the camera and its page in opensky.json, the address only in secrets.json",
      settings().cameras["front-door"].title === "Front Door" && settings().pages.includes("front-door") && secrets().cameras["front-door"].url === URL_OK && !JSON.stringify(settings()).includes(TOKEN), { cameras: settings().cameras, pages: settings().pages });

    await phone.reload(); await phone.waitForLoadState();
    await until(() => phone.evaluate(() => !!document.querySelector("#cameras .row")));
    await phone.evaluate(() => document.querySelector('a[href="#cameras"]').click()); await h.sleep(300);
    await phone.screenshot({ path: path.join(OUT, "camera-phone-list.png") });
    ok("the list says the address is saved", await phone.evaluate(() => /Front Door/.test(document.querySelector("#cameras").textContent) && /Address saved/.test(document.querySelector("#cameras").textContent)));
    await tap("#cameras .row", null);
    s = await sheet();
    ok("opened again: the address isn't shown anywhere on the page", /Saved/.test(s.placeholder) && !s.value && !(await phone.evaluate(() => document.documentElement.outerHTML)).includes(TOKEN), s);
    s = await test();
    ok("…and can still be tested", !s.err && !!s.picture, s);
    await until(ringField, 20);
    ok("opened again: the switch is on, with the same ring address", (await ringField()) === address);
    ok("opened again: the chime switch is on", (await chime()) === "true", await chime());
    await flipChime();
    await tap(".sheet-foot .btn", "Done");
    await save();
    ok("chime off → saved as ringSound: false, the ring still on", settings().cameras["front-door"].ringSound === false && settings().cameras["front-door"].ring === true, settings().cameras);
    await tap("#cameras .row", null);
    await until(ringField, 20);
    ok("opened again: the chime switch is off", (await chime()) === "false", await chime());
    await flipChime();
    await tap(".sheet-foot .btn", "Done");
    await save();
    ok("chime on again → no \"ringSound\" on the camera", !("ringSound" in settings().cameras["front-door"]), settings().cameras);
    await tap("#cameras .row", null);
    await until(ringField, 20);
    await flip();
    ok("switched off: the address goes", !(await ringField()));
    ok("…and the chime switch with it", (await chime()) === null);
    await tap(".sheet-foot .btn", "Done");
    await save();
    ok("saved off: no \"ring\" on the camera", !("ring" in settings().cameras["front-door"]), settings().cameras);
    await tap("#cameras .row", null);
    await flip(); await until(ringField, 20);
    ok("switched on again later: the saved token is used again", (await ringField()) === address);
    await tap(".sheet-foot .btn", "Done");
    await save();
    ok("…and it is saved", settings().cameras["front-door"].ring === true && secrets().cameras["front-door"].ringToken === ringToken);
    await tap("#cameras .row", null);
    await tap(".sheet-foot .btn", "Remove");
    await save();
    ok("Remove: the camera, its page and its address are gone",
      !(settings().cameras || {})["front-door"] && !settings().pages.includes("front-door") && !(secrets().cameras || {})["front-door"], { cameras: settings().cameras, pages: settings().pages, secrets: Object.keys(secrets().cameras || {}) });
    ok("nothing is left streaming; the tokens never reach the log", (await until(() => cam.watching() === 0, 12)) && !h.serverLog().includes(TOKEN) && !h.serverLog().includes(ringToken));
  } finally { cam.close(); }

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
