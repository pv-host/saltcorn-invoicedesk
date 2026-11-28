"use strict";
// Exakte Betraege als ganze Cent (Number, sicher bis 9e13 EUR)
function toCents(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Math.round(v * 100);
  let s = String(v).trim().replace(/\s|€|EUR/gi, "");
  let neg = false;
  if (/^-/.test(s) || /-$/.test(s)) { neg = true; s = s.replace(/-/g, ""); }
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || /^\d+,\d+$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [i, f = ""] = s.split(".");
  const cents = parseInt(i, 10) * 100 + parseInt((f + "00").slice(0, 2), 10) + (f.length > 2 && parseInt(f[2], 10) >= 5 ? 1 : 0);
  return neg ? -cents : cents;
}
function fromCents(c) {
  if (c == null) return null;
  const neg = c < 0; c = Math.abs(c);
  return (neg ? "-" : "") + Math.floor(c / 100) + "." + String(c % 100).padStart(2, "0");
}
function fmtDe(c) {
  if (c == null) return "";
  const s = fromCents(c); const neg = s.startsWith("-");
  const [i, f] = s.replace("-", "").split(".");
  return (neg ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + f;
}
module.exports = { toCents, fromCents, fmtDe };
