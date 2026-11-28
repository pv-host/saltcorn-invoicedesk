"use strict";
const LEN = { DE: 22, AT: 20, CH: 21, NL: 18, BE: 16, FR: 27, IT: 27, ES: 24, LU: 20, DK: 18, PL: 28, CZ: 24, LI: 21, GB: 22, IE: 22, SE: 24, FI: 18, PT: 25 };
const normIban = (s) => String(s || "").replace(/[\s-]/g, "").toUpperCase();
function validIban(s) {
  const i = normIban(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(i)) return false;
  if (LEN[i.slice(0, 2)] && LEN[i.slice(0, 2)] !== i.length) return false;
  const r = (i.slice(4) + i.slice(0, 4)).replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let m = 0;
  for (const d of r) m = (m * 10 + Number(d)) % 97;
  return m === 1;
}
const validBic = (s) => /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(String(s || "").toUpperCase());
const maskIban = (s) => { const i = normIban(s); return i.length > 8 ? i.slice(0, 4) + " **** " + i.slice(-4) : i; };
const fmtIban = (s) => normIban(s).replace(/(.{4})/g, "$1 ").trim();
module.exports = { normIban, validIban, validBic, maskIban, fmtIban };
