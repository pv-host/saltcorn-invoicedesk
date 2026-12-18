"use strict";
// Testdaten zurücksetzen (Ende der Testphase): Bewegungsdaten mit Dateien und die Lieferanten löschen;
// erhalten bleiben nur Einrichtung und Konfiguration (Firmen, Personen/Rollen, Vertretungen, Freigaberegeln, Postfächer, Hibiscus-Konten/-Berechtigungen, Benutzer).
const crypto = require("crypto");
const db = require("@saltcorn/data/db");
const File = require("@saltcorn/data/models/file");
const Table = require("@saltcorn/data/models/table");
const { pluginApi } = require("./hilfen");

const BEWEGUNG = ["aufgabe", "beleg_protokoll", "beleg_position", "eingang", "beleg", "beleg__history", "hibiscus_protokoll", "hibiscus_auftrag", "hibiscus_lauf", "lieferant", "lieferant__history"];
const hash = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

async function zuruecksetzen() {
  const schema = db.getTenantSchemaPrefix ? db.getTenantSchemaPrefix() : "";
  const q = async (sql) => (await db.query(sql)).rows;
  const vorhanden = new Set((await q("select table_name from information_schema.tables where table_schema = current_schema()")).map((r) => r.table_name));
  const tabellen = BEWEGUNG.filter((t) => vorhanden.has(t));
  // Dateien sammeln: Saltcorn-Dateien und SMB-Ablagepfade
  const dateien = new Set(); const smbPfade = []; // [pfad, dateiRef]
  const sammeln = async (t, dateiFelder, pfade) => {
    if (!vorhanden.has(t)) return;
    const tb = Table.findOne({ name: t }); if (!tb) return;
    const namen = new Set(tb.getFields().map((f) => f.name));
    for (const r of await q(`select * from ${schema}"${t}"`)) {
      for (const f of dateiFelder) if (namen.has(f) && r[f]) dateien.add(r[f]);
      for (const [pf, df] of pfade) if (namen.has(pf) && r[pf]) smbPfade.push([r[pf], r[df]]);
    }
  };
  await sammeln("eingang", ["datei"], [["ablage_pfad", "datei"]]);
  await sammeln("beleg", ["datei", "xml_datei"], [["ablage_pfad", "datei"], ["ablage_xml_pfad", "xml_datei"]]);
  await sammeln("hibiscus_lauf", ["sepa_datei"], []);
  // SMB: nur löschen, wenn der Inhalt der Saltcorn-Datei entspricht (Schutz vor dem Löschen fremder Dateien)
  const smb = pluginApi("saltcorn-smb-ablage");
  let smbOk = 0; const smbRest = [];
  const gesehen = new Set();
  for (const [pfad, ref] of smbPfade) {
    if (gesehen.has(pfad)) continue; gesehen.add(pfad);
    if (!smb || !smb.konfiguriert() || typeof smb.remove !== "function") { smbRest.push(pfad); continue; }
    try {
      const f = ref && (await File.findOne(ref)); const buf = f ? await f.get_contents() : null;
      if (!buf) { smbRest.push(pfad); continue; }
      const r = await smb.remove(pfad, hash(buf));
      if (r && (r.geloescht || r.fehlt)) smbOk++; else smbRest.push(pfad);
    } catch (e) { smbRest.push(pfad); }
  }
  // Saltcorn-Dateien löschen
  let dOk = 0;
  for (const ref of dateien) { try { const f = await File.findOne(ref); if (f) { await f.delete(); dOk++; } } catch (_) {} }
  const lieferanten = vorhanden.has("lieferant") ? Number((await q(`select count(*)::int n from ${schema}"lieferant"`))[0].n) : 0;
  // Tabellen in einem Schritt leeren (ohne CASCADE: schlägt fehl, falls fremde Tabellen darauf verweisen)
  if (tabellen.length) await db.query(`TRUNCATE ${tabellen.map((t) => `${schema}"${t}"`).join(", ")} RESTART IDENTITY`);
  if (vorhanden.has("postfach")) await db.query(`update ${schema}"postfach" set letzter_fehler = null`);
  return { tabellen, dateien: dOk, smb: smbOk, smbRest, lieferanten };
}
module.exports = { zuruecksetzen, BEWEGUNG };
