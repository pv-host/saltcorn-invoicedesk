"use strict";
// Vertretungen: Für jede aktive Vertretung (heute im Zeitraum) erhält die vertretende Person Kopien der eigenen
// Zuordnungen der vertretenen Person (optional nur eine Firma bzw. Rolle). Die Kopien sind über aus_vertretung
// gekennzeichnet, tragen „Vertretung für“ und werden nach Ablauf, Deaktivierung oder Löschen wieder entfernt.
// Keine Ketten: Zuordnungen, die selbst aus einer Vertretung stammen, werden nicht weitergegeben.
const { T, heute, idOf, ymd } = require("./hilfen");
const rechte = require("./rechte");

const aktivAm = (v, tag) => v.aktiv !== false && ymd(v.gueltig_ab) && ymd(v.gueltig_bis) && ymd(v.gueltig_ab) <= tag && ymd(v.gueltig_bis) >= tag;
const schluessel = (r) => [Number(idOf(r.firma)), r.alle_firmen === true, r.rolle].join("|");

// Soll-Zuordnungen einer Vertretung
async function soll(v, tf) {
  const quelle = (await tf.getRows({ benutzer: Number(idOf(v.vertretene_person)) })).filter((r) => !r.aus_vertretung && !r.vertretung_fuer && rechte.gueltig(r));
  const out = new Map();
  for (const r of quelle) {
    if (v.rolle && r.rolle !== v.rolle) continue;
    let firma = Number(idOf(r.firma)), alle = r.alle_firmen === true;
    if (v.firma) { if (!alle && firma !== Number(idOf(v.firma))) continue; firma = Number(idOf(v.firma)); alle = false; }
    const z = { benutzer: Number(idOf(v.vertreter)), firma, alle_firmen: alle, rolle: r.rolle, vertretung_fuer: Number(idOf(v.vertretene_person)),
      gueltig_ab: v.gueltig_ab, gueltig_bis: v.gueltig_bis, bemerkung: "automatisch aus Vertretung", aktiv: true, aus_vertretung: v.id };
    out.set(schluessel(z), z);
  }
  return out;
}

async function abgleichen({ ohne } = {}) {
  const tf = T("firmenrolle"); const tv = T("vertretung");
  const tag = heute(); let neu = 0, weg = 0;
  const vertretungen = await tv.getRows({});
  const gueltige = new Map(vertretungen.filter((v) => v.id !== ohne && aktivAm(v, tag) && Number(idOf(v.vertreter)) !== Number(idOf(v.vertretene_person))).map((v) => [v.id, v]));
  const ist = (await tf.getRows({})).filter((r) => r.aus_vertretung);
  // Zuordnungen abgelaufener/inaktiver/gelöschter Vertretungen entfernen
  for (const r of ist) if (!gueltige.has(Number(idOf(r.aus_vertretung)))) { await tf.deleteRows({ id: r.id }); weg++; }
  for (const v of gueltige.values()) {
    const s = await soll(v, tf);
    const vorhanden = ist.filter((r) => Number(idOf(r.aus_vertretung)) === v.id);
    for (const r of vorhanden) {
      const k = schluessel(r);
      if (!s.has(k)) { await tf.deleteRows({ id: r.id }); weg++; continue; }
      const z = s.get(k); s.delete(k);
      if (Number(idOf(r.benutzer)) !== z.benutzer || ymd(r.gueltig_ab) !== ymd(z.gueltig_ab) || ymd(r.gueltig_bis) !== ymd(z.gueltig_bis) || r.aktiv === false)
        await tf.updateRow({ benutzer: z.benutzer, gueltig_ab: z.gueltig_ab, gueltig_bis: z.gueltig_bis, aktiv: true, vertretung_fuer: z.vertretung_fuer }, r.id);
    }
    for (const z of s.values()) { await tf.insertRow(z); neu++; }
  }
  return { neu, weg, aktiv: gueltige.size };
}
module.exports = { abgleichen };
