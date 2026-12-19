"use strict";
// Gemeinsame Hilfen: Tabellenzugriff, interner Kontext, Datumsformate, Zugriff auf Hilfs-Plugins
const { AsyncLocalStorage } = require("async_hooks");
const Table = require("@saltcorn/data/models/table");
const { getState } = require("@saltcorn/data/db/state");

const internStore = new AsyncLocalStorage();
// Aenderungen durch den Workflow selbst (Schutzpruefungen im Validate-Trigger entfallen)
const intern = (fn) => internStore.run(true, fn);
const istIntern = () => internStore.getStore() === true;

const T = (name) => { const t = Table.findOne({ name }); if (!t) throw new Error(`Tabelle ${name} fehlt – Einrichtung ausführen`); return t; };
// Datum als JJJJ-MM-TT (Europe/Berlin); versteht Date, ISO-Text und Saltcorn-PlainDate (Datumsfelder "nur Tag")
const ymd = (d) => {
  if (d == null || d === "") return null;
  if (typeof d === "object" && !(d instanceof Date) && "year" in d && "month" in d && "day" in d) return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const x = new Date(d);
  return isNaN(x.getTime()) ? null : new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(x);
};
const heute = () => ymd(new Date());
const r2 = (v) => (v == null || v === "" || isNaN(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const idOf = (v) => (v && typeof v === "object" ? v.id : v);

// Programmierschnittstelle eines anderen Plugins (nach Paketname)
function pluginApi(paket) {
  const st = getState();
  for (const [name, mod] of Object.entries(st.plugins || {})) {
    if (name === paket || name === paket.replace(/^saltcorn-/, "") || (mod && mod.plugin_name === paket)) return mod && mod.api ? mod.api : null;
  }
  return null;
}
async function protokoll(beleg, ereignis, details, benutzer) {
  try {
    const b = typeof beleg === "object" ? beleg : await T("beleg").getRow({ id: beleg });
    await T("beleg_protokoll").insertRow({ beleg: b.id, firma: idOf(b.empfaenger), vertraulich: !!b.vertraulich, zeit: new Date(), benutzer: benutzer || null, ereignis: String(ereignis).slice(0, 200), details: details ? String(details).slice(0, 2000) : null });
  } catch (e) { getState().log(2, "invoicedesk protokoll: " + e.message); }
}
// Ordner im Saltcorn-Dateispeicher sicherstellen (z. B. "/invoicedesk/xml")
async function ordnerSicherstellen(folder) {
  const File = require("@saltcorn/data/models/file");
  const parts = String(folder).split("/").filter(Boolean); let cur = "";
  for (const p of parts) {
    const next = cur ? `${cur}/${p}` : p;
    // Existenz direkt im Dateispeicher pruefen (File.findOne protokolliert fehlende Ordner als Fehler)
    const dbm = require("@saltcorn/data/db");
    const basis = require("path").join(dbm.connectObj.file_store, dbm.getTenantSchema());
    const ex = require("fs").existsSync(require("path").join(basis, next));
    if (!ex) { try { await File.new_folder(p, cur || "/"); } catch (_) {} }
    cur = next;
  }
}
module.exports = { ordnerSicherstellen, intern, istIntern, T, ymd, heute, r2, idOf, pluginApi, protokoll };
