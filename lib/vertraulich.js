"use strict";
// Kreditorennummern der Lieferanten und Vertraulich-Kennzeichen der Belege
const { T, intern, idOf, protokoll } = require("./hilfen");

// Interne Kreditorennummer: nächste freie Nummer ab 70001 (Kreditorenbereich der Finanzbuchhaltung)
const KREDITOR_START = 70001;
async function naechsteKreditornr() {
  const db = require("@saltcorn/data/db");
  const { rows } = await db.query(`select max(kreditornr) as m from ${db.getTenantSchemaPrefix()}"lieferant"`);
  const m = rows[0] && rows[0].m != null ? Number(rows[0].m) : 0;
  return Math.max(KREDITOR_START, m + 1);
}
// Lieferanten ohne Nummer nachnummerieren (Reihenfolge der Anlage)
async function kreditorenNummerieren() {
  const tl = T("lieferant");
  if (!tl.getFields().some((f) => f.name === "kreditornr")) return 0;
  let n = 0;
  for (const l of await tl.getRows({ kreditornr: null }, { orderBy: "id" })) { await intern(async () => tl.updateRow({ kreditornr: await naechsteKreditornr() }, l.id)); n++; }
  return n;
}
// Kennzeichen eines Belegs auf Eingänge, Positionen und Verlauf übertragen (Besitzformeln dieser Tabellen prüfen es)
async function uebertragen(belegId) {
  const b = await T("beleg").getRow({ id: belegId }); if (!b) return;
  const v = !!b.vertraulich;
  for (const [tab, feld] of [["eingang", "beleg"], ["beleg_position", "beleg"], ["beleg_protokoll", "beleg"], ["aufgabe", "beleg"]]) {
    const t = T(tab); if (!t.getFields().some((f) => f.name === "vertraulich")) continue;
    for (const r of await t.getRows({ [feld]: b.id })) if (!!r.vertraulich !== v) await intern(() => t.updateRow({ vertraulich: v }, r.id, undefined, true));
  }
  // auch der Eingang, aus dem der Beleg entstanden ist
  if (b.eingang) { const te = T("eingang"); const e = await te.getRow({ id: idOf(b.eingang) }); if (e && !!e.vertraulich !== v) await intern(() => te.updateRow({ vertraulich: v }, e.id, undefined, true)); }
}
module.exports = { naechsteKreditornr, kreditorenNummerieren, uebertragen, KREDITOR_START };
