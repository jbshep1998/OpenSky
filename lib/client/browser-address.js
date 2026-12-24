/* What was typed in the Browser page's address box → the page to open: a web address (always https), or a search. */
(function (root) {
  const SEARCH = "https://duckduckgo.com/?q=";
  function toAddress(text) {
    const t = String(text || "").trim();
    if (!t) return null;
    if (/^https?:\/\/[^\s]+$/i.test(t)) return t.replace(/^https?:/i, "https:");
    // "allrecipes.com", "www.bbc.co.uk/food" (not "file:…", "javascript:…" or a sentence with a full stop)
    if (/^([a-z0-9\u00a1-\uffff-]+\.)+[a-z\u00a1-\uffff]{2,}(:\d+)?([/?#]\S*)?$/i.test(t)) return `https://${t}`;
    return SEARCH + encodeURIComponent(t);
  }
  if (typeof module === "object" && module.exports) module.exports = { toAddress };
  else root.OpenSkyAddress = toAddress;
})(typeof window !== "undefined" ? window : this);
