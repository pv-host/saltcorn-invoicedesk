"use strict";
// Firmenbezogene Rechte aus der Tabelle firmenrolle (immer frisch aus der Datenbank gelesen)
const { T, heute, idOf, ymd } = require("./hilfen");
const ROLLEN = ["Erfassung", "Sachprüfung", "Freigabe", "Zahlung", "Stammdaten", "Lesen"];

function gueltig(r, tag = heute()) {
  if (r.aktiv === false) return false;
  const ab = ymd(r.gueltig_ab);
  const bis = ymd(r.gueltig_bis);
  return (!ab || ab <= tag) && (!bis || bis >= tag);
}
async function rollen(benutzerId, firmaId) {
  if (!benutzerId) return new Set();
  const where = { benutzer: benutzerId };
  if (firmaId) where.firma = idOf(firmaId);
  const rows = await T("firmenrolle").getRows(where);
  return new Set(rows.filter((r) => gueltig(r)).map((r) => r.rolle));
}
async function hat(benutzerId, firmaId, rolle) { return (await rollen(benutzerId, firmaId)).has(rolle); }
async function hatIrgendwo(benutzerId, rolle) {
  const rows = await T("firmenrolle").getRows({ benutzer: benutzerId, rolle });
  return rows.some((r) => gueltig(r));
}
// alle aktuell berechtigten Personen einer Firma fuer eine Rolle (inkl. gueltiger Vertretungen)
async function personen(firmaId, rolle) {
  const rows = await T("firmenrolle").getRows({ firma: idOf(firmaId), rolle });
  const out = new Map();
  for (const r of rows.filter((x) => gueltig(x))) if (!out.has(r.benutzer)) out.set(r.benutzer, { benutzer: r.benutzer, vertretung_fuer: r.vertretung_fuer || null });
  return [...out.values()];
}
module.exports = { ROLLEN, rollen, hat, hatIrgendwo, personen, gueltig };
