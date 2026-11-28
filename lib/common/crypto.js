"use strict";
// AES-256-GCM fuer gespeicherte Zugangsdaten. Schluessel aus Umgebungsvariable,
// ersatzweise aus dem Saltcorn-Sitzungsgeheimnis abgeleitet.
const crypto = require("crypto");
function key() {
  const src =
    process.env.INVOICEDESK_SECRET_KEY ||
    process.env.SALTCORN_PLUGIN_SECRET_KEY ||
    process.env.SALTCORN_SESSION_SECRET ||
    (() => { try { return require("@saltcorn/data/db").connectObj.session_secret; } catch (_) { return null; } })();
  if (!src) throw new Error("Kein Schlüssel für Geheimnisse konfiguriert (INVOICEDESK_SECRET_KEY)");
  return crypto.createHash("sha256").update("ivd-secret-v1:" + src).digest();
}
function encrypt(plain) {
  if (plain == null || plain === "") return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}
function decrypt(blob) {
  if (!blob) return null;
  if (!String(blob).startsWith("v1:")) throw new Error("Unbekanntes Geheimnisformat");
  const raw = Buffer.from(String(blob).slice(3), "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const randomToken = (n = 32) => crypto.randomBytes(n).toString("base64url");
// Kanonisches JSON (sortierte Schluessel) fuer Hashes
function canon(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
}
const hashJson = (v) => sha256(canon(v));
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
module.exports = { encrypt, decrypt, sha256, randomToken, canon, hashJson, safeEqual };
