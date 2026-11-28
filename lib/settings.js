"use strict";
const { q, one } = require("./common/db");
const DEFAULTS = {
  smb: { host: "", port: 445, domain: "", user: "", secret: null, share: "", basis: "Rechnungseingang", signing: "required", encryption: "required" },
  ablage: { pfad: "{firma}/{jahr}/{monat}", eingang: "_Eingang", offen: "_Offen", abgelehnt: "_Abgelehnt", zentral: "_Zentraler-Eingang" },
  uebergabe: { aktiv: true, source_key: "invoicedesk", token: null },
  ocr: { aktiv: true, max_seiten: 3 },
  erkennung: { max_mb: 25 },
};
async function get(key) {
  const r = await one("SELECT wert FROM idk_einstellung WHERE schluessel=$1", [key]);
  return { ...(DEFAULTS[key] || {}), ...((r && r.wert) || {}) };
}
async function set(key, value, userId) {
  await q(`INSERT INTO idk_einstellung(schluessel,wert,geaendert_von) VALUES($1,$2,$3)
           ON CONFLICT (schluessel) DO UPDATE SET wert=excluded.wert, geaendert_am=now(), geaendert_von=excluded.geaendert_von`, [key, JSON.stringify(value), userId || null]);
}
// Laufende Eingangsnummer ER-JJJJ-NNNNN (lueckenlos je Jahr, transaktionssicher)
async function nextNumber(client, year) {
  const key = "nummer_" + year;
  await q(`INSERT INTO idk_einstellung(schluessel,wert) VALUES($1,'0') ON CONFLICT DO NOTHING`, [key], client);
  const r = await one(`UPDATE idk_einstellung SET wert=to_jsonb((wert::text)::int + 1), geaendert_am=now() WHERE schluessel=$1 RETURNING wert`, [key], client);
  return `ER-${year}-${String(r.wert).padStart(5, "0")}`;
}
module.exports = { get, set, nextNumber, DEFAULTS };
