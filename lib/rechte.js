"use strict";
// Firmenbezogene Rechte aus der Tabelle firmenrolle (immer frisch aus der Datenbank gelesen)
const { T, heute, idOf, ymd } = require("./hilfen");
const ROLLEN = ["Erfassung", "Sachprüfung", "Freigabe", "Zahlung", "Stammdaten", "Lesen", "Vertraulich", "Vertraulich lesen"];
// Vertrauliche Belege: „Vertraulich“ darf markieren und einsehen, „Vertraulich lesen“ nur einsehen
const VERTRAULICH = ["Vertraulich", "Vertraulich lesen"];

function gueltig(r, tag = heute()) {
  if (r.aktiv === false) return false;
  const ab = ymd(r.gueltig_ab);
  const bis = ymd(r.gueltig_bis);
  return (!ab || ab <= tag) && (!bis || bis >= tag);
}
// Zuordnung passt zur Firma: gleiche Firma oder Schalter „Für alle Firmen“
const fuer = (r, firmaId) => r.alle_firmen === true || (firmaId != null && Number(idOf(r.firma)) === Number(idOf(firmaId)));
async function rollen(benutzerId, firmaId) {
  if (!benutzerId) return new Set();
  const rows = await T("firmenrolle").getRows({ benutzer: benutzerId });
  return new Set(rows.filter((r) => gueltig(r) && (!firmaId || fuer(r, firmaId))).map((r) => r.rolle));
}
async function hat(benutzerId, firmaId, rolle) { return (await rollen(benutzerId, firmaId)).has(rolle); }
async function hatIrgendwo(benutzerId, rolle) {
  const rows = await T("firmenrolle").getRows({ benutzer: benutzerId, rolle });
  return rows.some((r) => gueltig(r));
}
// aktive Vertretungen mit „abwesend“ am Stichtag (die vertretene Person erhält dann keine neuen Aufgaben)
async function abwesend(firmaId, rolle, tag = heute()) {
  let rows = [];
  try { rows = await T("vertretung").getRows({ aktiv: true, abwesend: true }); } catch (e) { return new Set(); }
  return new Set(rows.filter((v) => ymd(v.gueltig_ab) <= tag && ymd(v.gueltig_bis) >= tag
    && (!v.firma || firmaId == null || Number(idOf(v.firma)) === Number(idOf(firmaId))) && (!v.rolle || v.rolle === rolle)).map((v) => Number(idOf(v.vertretene_person))));
}
// alle aktuell berechtigten Personen einer Firma fuer eine Rolle (inkl. gueltiger Vertretungen und Rollen „für alle Firmen“).
// Eigene Zuordnungen haben Vorrang vor Vertretungszuordnungen; abwesend vertretene Personen werden übergangen,
// solange mindestens eine andere Person verbleibt.
async function personen(firmaId, rolle) {
  const rows = (await T("firmenrolle").getRows({ rolle })).filter((r) => fuer(r, firmaId) && gueltig(r))
    .sort((a, b) => (a.vertretung_fuer ? 1 : 0) - (b.vertretung_fuer ? 1 : 0));
  const out = new Map();
  for (const r of rows) if (!out.has(Number(r.benutzer))) out.set(Number(r.benutzer), { benutzer: r.benutzer, vertretung_fuer: r.vertretung_fuer || null });
  const alle = [...out.values()];
  const weg = await abwesend(firmaId, rolle);
  const rest = alle.filter((p) => !weg.has(Number(p.benutzer)));
  return rest.length ? rest : alle;
}
// darf vertrauliche Belege der Firma einsehen (Administratoren immer)
async function darfVertraulich(benutzerId, firmaId) { const r = await rollen(benutzerId, firmaId); return VERTRAULICH.some((x) => r.has(x)); }
// Sitzungsbenutzer (req.user): gleiche Regel wie die Besitzformel der Tabelle beleg
function sitzungVertraulich(user, firmaId) {
  if (!user) return false; if (user.role_id === 1) return true;
  return (user.firmenrolle_by_benutzer || []).some((g) => (g.alle_firmen || Number(idOf(g.firma)) === Number(idOf(firmaId))) && VERTRAULICH.includes(g.rolle));
}
module.exports = { VERTRAULICH, darfVertraulich, sitzungVertraulich, ROLLEN, fuer, rollen, hat, hatIrgendwo, personen, gueltig, abwesend };
