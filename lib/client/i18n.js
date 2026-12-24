/* OpenSky translations (screen, phone setup page and node helpers).
 *   t("Add Event") → the phrase in the screen's language, English when there's no translation.
 *   t("{n} events", { n: 3 }) → placeholders in braces; tn(n, "{n} event", "{n} events") picks singular / plural.
 * Languages live in lib/i18n/<code>.js (one file each, English phrase → translation); adding a language = adding a file
 * and its code to LANGS. tools/test-i18n.js fails when a language misses a phrase the code uses, or a placeholder.
 * The language: opensky.json → locale.language ("en", "es", "fr", "de", "pt"), which the screen gets as config.language.
 */
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api;
  else {
    root.OpenSkyI18n = root.OpenSkyI18n || api;   // (loaded by several modules: the first copy stays)
    if (typeof config !== "undefined" && config.language) root.OpenSkyI18n.set(config.language);
  }
})(typeof window !== "undefined" ? window : this, function () {
  const LANGS = ["en", "es", "fr", "de", "pt"];
  const NAMES = { en: "English", es: "Español", fr: "Français", de: "Deutsch", pt: "Português (Brasil)" };
  const dicts = { en: {} };
  let lang = "en";

  const fill = (s, vars) => (vars ? String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : String(s));
  const pick = (code) => { const c = String(code || "").toLowerCase().slice(0, 2); return LANGS.includes(c) ? c : "en"; };

  // phrases with {placeholders} → regular expressions (cached per language), longest first so the most specific wins
  const cache = {};
  function patterns(c) {
    if (cache[c] && cache[c].size === Object.keys(dicts[c]).length) return cache[c].list;
    const list = Object.keys(dicts[c]).filter((k) => /\{\w+\}/.test(k)).sort((a, b) => b.length - a.length).map((key) => {
      const names = [];
      const src = key.split(/(\{\w+\})/).map((part) => { const m = /^\{(\w+)\}$/.exec(part); if (m) { names.push(m[1]); return "(.+?)"; } return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("");
      return { key, names, re: new RegExp(`^${src}$`) };
    });
    cache[c] = { size: Object.keys(dicts[c]).length, list };
    return list;
  }

  return {
    LANGS, NAMES,
    /** Called by each lib/i18n/<code>.js */
    add(code, dict) { dicts[code] = Object.assign(dicts[code] || {}, dict); },
    set(code) { lang = pick(code); return lang; },
    get lang() { return lang; },
    pick,
    has(code) { return !!dicts[code]; },
    dict(code) { return dicts[code] || {}; },
    t(phrase, vars, code) { const d = dicts[code || lang] || {}; return fill(d[phrase] != null && d[phrase] !== "" ? d[phrase] : phrase, vars); },
    tn(n, one, many, vars, code) { return this.t(n === 1 ? one : many, { n, ...(vars || {}) }, code); },

    /** The text a page shows, translated: an exact phrase, or a pattern with {placeholders} ("{n} to do" → "3 to do").
     * Returns null when it isn't a known phrase. Placeholder values are kept as they are (names, numbers, times). */
    translate(text, code) {
      const c = code || lang;
      if (c === "en" || !dicts[c]) return null;
      const s = String(text), trimmed = s.trim();
      if (!trimmed) return null;
      const d = dicts[c];
      const wrap = (out) => s.replace(trimmed, out);   // keep surrounding spaces
      if (d[trimmed]) return wrap(d[trimmed]);
      const pats = patterns(c);
      for (const p of pats) {
        const m = p.re.exec(trimmed);
        if (!m) continue;
        const vars = {};
        p.names.forEach((n, i) => { vars[n] = this.translate(m[i + 1], c) || m[i + 1]; });   // a placeholder may be a phrase itself ("Closed · opens {time}")
        return wrap(fill(d[p.key], vars));
      }
      return null;
    },

    /** Translate everything shown under `root` now and whenever it changes (screen + phone page). Elements marked
     * data-no-i18n (and everything inside) are left alone: what the family typed — event titles, list items, names. */
    watch(root, skip) {
      const SKIP = (skip ? `${skip}, ` : "") + "[data-no-i18n], .hd-event-title, .os-ag-name, .os-ag-meta, .CX3 .title, .CX3 .event, .lc-item-text, .lc-list-title, .ch-name b, .ch-who b, .ml-name, .ml-saved-row, .fd-name, .fd-i, .fd-web, .os-frame-next span, .hd-meal, .hd-nw-name, .hb-title, .event-view-title, .event-detail-text, .day-event-title, .wg-tile, .wg-key, .okb, .ob-mark, input, textarea, script, style, .osu-code";
      const done = new WeakMap();   // text node → what we put there (so a re-render of the same English is noticed)
      const one = (node) => {
        if (node.nodeType !== 3) return;
        const el = node.parentElement;
        if (!el || el.closest(SKIP)) return;
        const v = node.nodeValue;
        if (done.get(node) === v) return;
        const out = this.translate(v);
        if (out != null && out !== v) { node.nodeValue = out; done.set(node, out); }
      };
      const attrs = (el) => {
        if (el.nodeType !== 1 || el.closest("[data-no-i18n]")) return;
        for (const a of ["placeholder", "aria-label", "title", "data-osp-title"]) {
          const v = el.getAttribute(a);
          if (!v || el.dataset[`i18n${a.replace(/-/g, "")}`] === v) continue;
          const out = this.translate(v);
          if (out != null) { el.setAttribute(a, out); el.dataset[`i18n${a.replace(/-/g, "")}`] = out; }
        }
      };
      const walk = (n) => {
        if (n.nodeType === 3) return one(n);
        if (n.nodeType !== 1 || n.closest && n.closest("script, style")) return;
        attrs(n);
        const tw = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let x = tw.nextNode(); x; x = tw.nextNode()) { if (x.nodeType === 3) one(x); else attrs(x); }
      };
      if (lang === "en") return;
      walk(root);
      new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === "characterData") one(m.target);
          else if (m.type === "attributes") attrs(m.target);
          else m.addedNodes.forEach(walk);
        }
      }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["placeholder", "aria-label", "title", "data-osp-title"] });
    }
  };


});
