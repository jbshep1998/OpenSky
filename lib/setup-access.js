/* OpenSky settings from a computer: the password that keeps the setup page open on the home network.
 * Stored in secrets.json → setup.access {salt, hash, key}: the password only as a scrypt hash; `key` signs the
 * sign-in cookies, so they survive a restart and all stop working when the password is changed or turned off. */
const crypto = require("crypto");

const MIN_LENGTH = 8;
const scrypt = (password, salt) => new Promise((resolve, reject) => crypto.scrypt(password, salt, 32, (e, k) => (e ? reject(e) : resolve(k))));

async function create(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { salt, hash: (await scrypt(password, salt)).toString("hex"), key: crypto.randomBytes(32).toString("hex") };
}

const valid = (a) => !!(a && typeof a.salt === "string" && /^[a-f0-9]{64}$/.test(a.hash || "") && /^[a-f0-9]{64}$/.test(a.key || ""));

async function check(access, password) {
  if (!valid(access) || typeof password !== "string" || !password || password.length > 200) return false;
  return crypto.timingSafeEqual(await scrypt(password, access.salt), Buffer.from(access.hash, "hex"));
}

const sign = (access, expires) => crypto.createHmac("sha256", access.key).update(String(expires)).digest("hex");
const token = (access, ms) => { const expires = Date.now() + ms; return `${expires}.${sign(access, expires)}`; };
function tokenOk(access, t) {
  const m = String(t || "").match(/^(\d{13})\.([a-f0-9]{64})$/);
  return !!(m && valid(access) && Number(m[1]) > Date.now() && crypto.timingSafeEqual(Buffer.from(m[2], "hex"), Buffer.from(sign(access, m[1]), "hex")));
}

// this computer or a home-network address (the password is never accepted from the internet)
function localAddress(address) {
  const a = String(address || "").toLowerCase().replace(/^::ffff:/, "");
  if (a === "::1" || /^f[cd][0-9a-f]{2}:/.test(a) || a.startsWith("fe80:")) return true;
  const p = a.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return false;
  return p[0] === 10 || p[0] === 127 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);   // (100.64/10: Tailscale)
}

module.exports = { MIN_LENGTH, create, valid, check, token, tokenOk, localAddress };
