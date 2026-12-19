"use strict";
// saltcorn-invoicedesk 2.0: Digitale Rechnungspruefung und -freigabe als native Saltcorn-Anwendung.
// Das Plugin legt Tabellen, Ansichten, Seiten, Trigger und Menue an (nur fehlende Objekte) und liefert
// die Workflow-Aktionen, Formel-Funktionen, Dateiansichten und eine geschuetzte Dateiauslieferung.
const File = require("@saltcorn/data/models/file");
const { getState } = require("@saltcorn/data/db/state");
const aufbau = require("./lib/aufbau");
const { spec } = require("./lib/struktur");
const { T, istIntern, intern, ymd, idOf, protokoll } = require("./lib/hilfen");
const rechte = require("./lib/rechte");
const ablauf = require("./lib/ablauf");
const ablage = require("./lib/ablage");
const eingang = require("./lib/eingang");
const { normIban, validIban } = require("./lib/iban");
const vertr = require("./lib/vertraulich");

const VERSION = require("./package.json").version;
const SCHUTZ = ["eingangsnummer", "eingang", "status", "stufe", "runde", "regel", "klaergruende", "freigegeben_von", "freigegeben_am", "datei", "xml_datei", "xml_daten", "format",
  "daten_geaendert_von", "daten_geaendert_am", "ablage_pfad", "ablage_xml_pfad", "ablage_status", "ablage_fehler", "abgelegt_am", "eingangsdatum"];
const ZAHLUNG = ["zahlstatus", "bezahlt_am"];

const norm = (v) => (v == null || v === "" ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" && "id" in v ? String(v.id) : typeof v === "object" && "year" in v ? ymd(v) : String(v));
function gleich(a, b) {
  const leer = (x) => x == null || x === "";
  if (leer(a) && leer(b)) return true;
  if (leer(a) !== leer(b)) return false;
  const istDatum = (x) => x instanceof Date || (x && typeof x === "object" && "year" in x) || /^\d{4}-\d{2}-\d{2}/.test(String(x));
  if (istDatum(a) || istDatum(b)) return ymd(a) === ymd(b);
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  if (typeof a === "boolean" || typeof b === "boolean") return String(a) === String(b) || (a === true && b === "on");
  return norm(a) === norm(b);
}
const geaendert = (alt, neu, felder) => felder.filter((f) => f in neu && !gleich(alt ? alt[f] : null, neu[f]));
async function zentral() { return T("firma").getRow({ kuerzel: ablage.ZENTRAL }); }
async function darfDaten(user, firmaId) {
  const z = await zentral();
  return (await rechte.hat(user.id, firmaId, "Erfassung")) || (await rechte.hat(user.id, firmaId, "Sachprüfung")) || (z && (await rechte.hat(user.id, z.id, "Erfassung")));
}

// Schreibschutz für Tabellen, deren Zeilen ausschließlich der Workflow schreibt bzw. nur die Verwaltung pflegt.
// Saltcorn kennt je Tabelle nur EINE Eigentümerformel für Lesen und Schreiben; sie gibt Firmenmitgliedern Lesezugriff,
// würde ohne diesen Trigger aber auch Ändern/Löschen über Ansichten und REST-API erlauben.
const SCHREIBSCHUTZ = {
  admin: { text: "nur Administratoren", darf: async (u) => u.role_id === 1 },
  stammdaten: { text: "nur mit Rolle „Stammdaten“", darf: async (u) => u.role_id === 1 || (await rechte.hatIrgendwo(u.id, "Stammdaten")) },
};
async function schreibschutz({ table, user, row, old_row, configuration = {} }, loeschen) {
  if (istIntern() || !user) return; // Workflow, Hintergrundaufträge und andere Plugins (ohne Benutzer)
  const r = SCHREIBSCHUTZ[configuration.regel] || SCHREIBSCHUTZ.admin;
  if (await r.darf(user)) return;
  const tab = (table && table.name) || "Tabelle";
  const text = `${tab}: ${loeschen ? "Löschen" : old_row ? "Ändern" : "Anlegen"} ${r.text} – diese Daten pflegt der Workflow`;
  if (loeschen) throw new Error(text); // Delete-Trigger laufen vor dem Löschen; ein Fehler bricht das Löschen ab
  return { error: text };
}

const actions = {
  invoicedesk_schreibschutz: {
    description: "Validate-/Delete-Trigger: Anlegen, Ändern bzw. Löschen nur durch den Workflow oder berechtigte Personen (Regel admin oder stammdaten)",
    configFields: [{ name: "regel", label: "Regel", type: "String", required: true, attributes: { options: "admin,stammdaten" } }, { name: "loeschen", label: "Löschen prüfen", type: "Bool" }],
    run: async (a) => schreibschutz(a, !!(a.configuration && a.configuration.loeschen)),
  },
  invoicedesk_einrichten: {
    description: "InvoiceDesk-Struktur prüfen und fehlende Tabellen, Felder, Ansichten, Seiten, Trigger und Menüeinträge ergänzen",
    configFields: [],
    run: async ({ user }) => {
      if (user && user.role_id !== 1) return { error: "Nur für Administratoren" };
      const log = await aufbau.ensure(spec);
      await nachVersion(log);
      await getState().setConfig("invoicedesk_eingerichtet", VERSION);
      return { notify: log.length ? log.join("<br>") : "Struktur vollständig – nichts zu ergänzen" };
    },
  },
  invoicedesk_eingang_validieren: {
    description: "Validate-Trigger Tabelle eingang: Upload nur mit Rolle Erfassung der gewählten Firma",
    configFields: [],
    run: async ({ row, old_row, user }) => {
      if (istIntern() || !user) return;
      if (old_row) return user.role_id === 1 ? undefined : { error: "Eingänge ändert nur der Workflow (Upload neu anlegen bzw. „Erneut verarbeiten“)" };
      if (!row.firma) return { error: "Empfängerfirma wählen" };
      if (!row.datei) return { error: "Datei auswählen" };
      if (!(await darfDaten(user, row.firma))) return { error: "Keine Rolle Erfassung oder Sachprüfung für diese Firma" };
      if (row.vertraulich && user.role_id !== 1 && !(await rechte.hat(user.id, row.firma, "Vertraulich"))) return { error: "Als vertraulich markieren nur mit Rolle „Vertraulich“ für diese Firma" };
      return { set_fields: { quelle: "Upload", status: "neu", erfasst_von: user.id, empfangen_am: new Date() } };
    },
  },
  invoicedesk_eingang_verarbeiten: {
    description: "Eingang (E-Mail-Anhang/Upload) erkennen und als Beleg anlegen (Insert-Trigger oder Schaltfläche)",
    requireRow: true,
    configFields: [],
    run: async ({ row, user }) => {
      const te = T("eingang");
      const e = await te.getRow({ id: row.id });
      if (!e) return;
      if (e.datei && (!e.dateiname || !e.mime)) {
        const f = await File.findOne(e.datei);
        if (f) await te.updateRow({ dateiname: e.dateiname || f.filename, mime: e.mime || f.mimetype, groesse: e.groesse || (f.size_kb ? Math.round(f.size_kb * 1024) : null), mail_schluessel: e.mail_schluessel || `upload:${e.id}` }, e.id, undefined, true);
      }
      // Schaltfläche "Erneut verarbeiten": vorhandener Beleg wird neu eingelesen, nie ein zweiter angelegt
      const r = await eingang.verarbeiten(e.id, user, { erneut: !!(user && user.role_id === 1) });
      if (r.error) return { error: "Eingang: " + r.error };
      const n = await te.getRow({ id: e.id });
      if (r.duplikat) return { notify: n.hinweis || "Duplikat – kein neuer Beleg" };
      return r.beleg ? { notify: (n && n.hinweis) || "Beleg angelegt bzw. ergänzt" } : undefined;
    },
  },
  invoicedesk_beleg_validieren: {
    description: "Validate-Trigger Tabelle beleg: Workflowfelder schützen, Rechte und Vier-Augen-Prinzip sichern",
    configFields: [],
    run: async ({ row, old_row, updated_fields, user }) => {
      if (istIntern() || !user) return; // Workflow selbst bzw. Systemvorgaenge (z. B. Zahlstatus aus saltcorn-hibiscus)
      if (!old_row) return { error: "Belege entstehen über den Rechnungseingang (E-Mail oder Upload)" };
      const neu = updated_fields || row;
      const s = geaendert(old_row, neu, SCHUTZ);
      if (s.length) return { error: `Diese Felder setzt der Workflow: ${s.join(", ")}` };
      const set = {};
      // Vertraulich setzen oder aufheben: nur mit Rolle „Vertraulich“ der Firma (Administratoren immer)
      if (geaendert(old_row, neu, ["vertraulich"]).length && user.role_id !== 1 && !(await rechte.hat(user.id, old_row.empfaenger, "Vertraulich"))) return { error: "Vertraulich markieren oder aufheben nur mit Rolle „Vertraulich“ für diese Firma" };
      const z = geaendert(old_row, neu, ZAHLUNG);
      if (z.length) {
        if (!(await rechte.hat(user.id, old_row.empfaenger, "Zahlung"))) return { error: "Zahlungsangaben nur mit Rolle Zahlung" };
        if (old_row.status !== "Freigegeben") return { error: "Zahlung kann nur für freigegebene Belege erfasst werden" };
        if (neu.zahlstatus !== "manuell bezahlt" || !(neu.bezahlt_am || old_row.bezahlt_am)) return { error: "Zahlstatus „manuell bezahlt“ mit Zahlungsdatum erfassen" };
      }
      const d = geaendert(old_row, neu, ablauf.DATENFELDER);
      if (d.length) {
        if (!["Klärung", "Sachprüfung"].includes(old_row.status)) return { error: `Belegdaten sind im Status ${old_row.status} gesperrt` };
        if (!(await darfDaten(user, old_row.empfaenger))) return { error: "Keine Rolle Erfassung/Sachprüfung für diese Firma" };
        if (d.includes("empfaenger") && neu.empfaenger && !(await darfDaten(user, neu.empfaenger))) return { error: "Keine Rolle für die neue Empfängerfirma" };
        if (d.includes("iban") && neu.iban) { const i = normIban(neu.iban); if (!validIban(i)) return { error: "IBAN ist ungültig" }; set.iban = i; }
        set.daten_geaendert_von = user.id; set.daten_geaendert_am = new Date();
      }
      return Object.keys(set).length ? { set_fields: set } : undefined;
    },
  },
  invoicedesk_beleg_aktualisiert: {
    description: "Update-Trigger Tabelle beleg: Prüfung nach Datenänderung, Zahlungseingang, Ablage abgleichen",
    configFields: [],
    run: async ({ row, old_row, updated_fields, user }) => {
      if (istIntern() || !row || !row.id) return;
      const b = await T("beleg").getRow({ id: row.id });
      const neu = updated_fields || row;
      if (old_row && geaendert(old_row, neu, ["vertraulich"]).length) {
        await vertr.uebertragen(b.id);
        await protokoll(b, b.vertraulich ? "Als vertraulich markiert" : "Vertraulich aufgehoben", null, user && user.id);
        if (ablauf.OFFEN.includes(b.status)) await ablauf.aufgabenAbgleichen();
      }
      const d = old_row ? geaendert(old_row, neu, ablauf.DATENFELDER) : [];
      if (d.length && ablauf.OFFEN.includes(b.status)) { await ablauf.pruefen(b.id, { benutzer: user && user.id, grund: `Daten geändert: ${d.join(", ")}` }); return; }
      const zs = old_row && neu.zahlstatus !== undefined && neu.zahlstatus !== old_row.zahlstatus ? neu.zahlstatus : null;
      if (zs) {
        if (["ausgeführt", "manuell bezahlt"].includes(zs) && b.status === "Freigegeben") { await ablauf.bezahlt(b, b.bezahlt_am, user && user.id, zs === "ausgeführt" ? "Kontoumsatz (Hibiscus)" : "manuell erfasst"); return; }
        await protokoll(b, `Zahlstatus: ${zs}`, null, user && user.id);
      }
      await ablage.abgleichen(b.id);
    },
  },
  invoicedesk_pruefen: {
    description: "Beleg erneut prüfen (z. B. nach Korrektur von Stammdaten)",
    requireRow: true,
    configFields: [],
    run: async ({ row, user }) => {
      const b = await T("beleg").getRow({ id: row.id });
      if (!ablauf.OFFEN.includes(b.status)) return { error: `Beleg ist ${b.status}` };
      if (user && !(await darfDaten(user, b.empfaenger))) return { error: "Keine Rolle Erfassung/Sachprüfung für diese Firma" };
      const r = await ablauf.pruefen(b.id, { benutzer: user && user.id, grund: "manuell angestoßen" });
      return { notify: `Status: ${r.status}${r.klaergruende ? " – " + r.klaergruende : ""}`, reload_page: true };
    },
  },
  invoicedesk_entscheidung_pruefen: {
    description: "Validate-Trigger Tabelle aufgabe: Berechtigung, Schritt und Vier-Augen-Prinzip der Entscheidung prüfen",
    configFields: [],
    run: async ({ row, old_row, updated_fields, user }) => {
      if (istIntern() || !user) return;
      const neu = { ...(old_row || {}), ...(updated_fields || row) };
      const andere = Object.keys(updated_fields || {}).filter((k) => !["entscheidung", "kommentar", "id"].includes(k) && norm(updated_fields[k]) !== norm(old_row && old_row[k]));
      if (andere.length) return { error: `Nur Entscheidung und Kommentar sind änderbar (${andere.join(", ")})` };
      const err = await ablauf.entscheidungPruefen(old_row, neu, user);
      if (err) return { error: err };
      return { set_fields: { status: "erledigt", erledigt_am: new Date() } };
    },
  },
  invoicedesk_entscheidung_ausfuehren: {
    description: "Update-Trigger Tabelle aufgabe: Entscheidung im Beleg umsetzen",
    configFields: [],
    run: async ({ row, old_row, user }) => {
      if (istIntern() || !row) return;
      const a = await T("aufgabe").getRow({ id: row.id });
      if (a.status !== "erledigt" || (old_row && old_row.status !== "offen") || !a.entscheidung) return;
      await ablauf.entscheidungAusfuehren(a, user);
    },
  },
  invoicedesk_person_validieren: {
    description: "Validate-Trigger Tabelle users: Sign (Kürzel) eindeutig, Anzeigefelder bereinigen",
    configFields: [],
    run: async ({ row, old_row, updated_fields }) => {
      const neu = updated_fields || row || {};
      const r = {};
      for (const k of ["anzeigevorname", "anzeigename", "sign"]) if (typeof neu[k] === "string") { const v = neu[k].trim().replace(/\s+/g, " "); if (v !== neu[k]) r[k] = v || null; }
      const sign = (r.sign !== undefined ? r.sign : neu.sign) || null;
      if (sign) {
        if (!/^[A-Za-zÄÖÜäöüß0-9.\-]{1,10}$/.test(sign)) return { error: "Sign: höchstens 10 Zeichen, nur Buchstaben, Ziffern, Punkt oder Bindestrich" };
        const id = (old_row && old_row.id) || neu.id || row.id;
        const db = require("@saltcorn/data/db");
        const { rows } = await db.query(`select email from ${db.getTenantSchemaPrefix()}users where lower(sign) = lower($1) and id <> $2 limit 1`, [sign, id || 0]);
        if (rows.length) return { error: `Sign „${sign}“ ist bereits an ${rows[0].email} vergeben` };
      }
      return Object.keys(r).length ? { set_fields: r } : undefined;
    },
  },
  invoicedesk_lieferant_validieren: {
    description: "Validate-Trigger Tabelle lieferant: IBAN prüfen; geänderte IBAN wird ungeprüft",
    configFields: [],
    run: async ({ row, old_row, updated_fields, user }) => {
      if (istIntern()) return;
      const neu = updated_fields || row;
      // Rechte ausschließlich aus firmenrolle (frisch aus der Datenbank, unabhängig von der Saltcorn-Rolle)
      if (user && user.role_id !== 1 && !(await rechte.hatIrgendwo(user.id, "Stammdaten"))) return { error: "Lieferanten anlegen oder ändern nur mit Rolle „Stammdaten“ (Einrichtung → Personen, Firmen und Rollen)" };
      if (user && old_row && geaendert(old_row, neu, ["iban_status", "iban_geprueft_von", "iban_geprueft_am", "iban_geaendert_von"]).length) return { error: "IBAN-Status nur über „IBAN bestätigen“" };
      // Kreditorennummer: leer = nächste freie Nummer (ab 70001), sonst eindeutig
      const kn = {};
      if ("kreditornr" in neu || !old_row) {
        const k = neu.kreditornr;
        if (k == null || k === "") kn.kreditornr = await vertr.naechsteKreditornr();
        else {
          if (!/^\d{1,9}$/.test(String(k))) return { error: "Kreditorennummer: nur Ziffern" };
          const andere = (await T("lieferant").getRows({ kreditornr: +k })).filter((x) => !old_row || x.id !== old_row.id);
          if (andere.length) return { error: `Kreditorennummer ${k} ist bereits an „${andere[0].name}“ vergeben` };
        }
      }
      if (!("iban" in neu)) return Object.keys(kn).length ? { set_fields: kn } : undefined;
      const i = normIban(neu.iban);
      if (i && !validIban(i)) return { error: "IBAN ist ungültig (Prüfziffer)" };
      if (!old_row || normIban(old_row.iban) !== i) return { set_fields: { ...kn, iban: i || null, iban_status: "ungeprüft", iban_geaendert_von: user ? user.id : null, iban_geprueft_von: null, iban_geprueft_am: null } };
      return { set_fields: { ...kn, iban: i || null } };
    },
  },
  invoicedesk_iban_bestaetigen: {
    description: "IBAN eines Lieferanten bestätigen (Rolle Stammdaten, nicht die Person, die die IBAN geändert hat)",
    requireRow: true,
    configFields: [],
    run: async ({ row, user }) => {
      const tl = T("lieferant");
      const l = await tl.getRow({ id: row.id });
      if (!user || !(await rechte.hatIrgendwo(user.id, "Stammdaten"))) return { error: "Nur mit Rolle Stammdaten" };
      if (!l.iban || !validIban(l.iban)) return { error: "Keine gültige IBAN hinterlegt" };
      if (l.iban_status === "bestätigt") return { notify: "IBAN ist bereits bestätigt" };
      if (idOf(l.iban_geaendert_von) === user.id) return { error: "Vier-Augen-Prinzip: Bestätigung durch eine andere Person als die, die die IBAN erfasst hat" };
      await intern(() => tl.updateRow({ iban_status: "bestätigt", iban_geprueft_von: user.id, iban_geprueft_am: new Date() }, l.id));
      let n = 0;
      for (const b of await T("beleg").getRows({ lieferant: l.id, status: "Klärung" })) { await ablauf.pruefen(b.id, { benutzer: user.id, grund: "Lieferanten-IBAN bestätigt" }); n++; }
      return { notify: `IBAN bestätigt${n ? `, ${n} Beleg(e) erneut geprüft` : ""}`, reload_page: true };
    },
  },
  invoicedesk_ablage_abgleichen: {
    description: "Beleg und Anlagen auf der SMB-Freigabe ablegen bzw. in den aktuellen Zielordner verschieben",
    requireRow: true,
    configFields: [],
    run: async ({ row }) => {
      const r = await ablage.abgleichen(row.id);
      if (r.error) return { error: "Ablage: " + r.error };
      return { notify: r.uebersprungen || `Abgelegt: ${r.pfad}`, reload_page: true };
    },
  },
  invoicedesk_beleg_duplikat_loeschen: {
    description: "Doppelt erfassten Beleg löschen (nur mit vorhandenem Original, ohne angestoßene Zahlung; Rolle Erfassung oder Administrator)",
    requireRow: true,
    configFields: [],
    run: async ({ row, user }) => {
      const r = await require("./lib/duplikat").loeschen(row.id, user);
      if (r.error) return { error: r.error };
      return { notify: `${r.text}. Ablage: ${r.smbText}`, goto: `/view/beleg_akte?id=${r.original.id}` };
    },
  },
  invoicedesk_vertretung_abgleichen: {
    description: "Trigger Tabelle vertretung: Vertretungszuordnungen und offene Aufgaben sofort abgleichen",
    configFields: [{ name: "loeschen", label: "Delete-Trigger (Datensatz wird gerade gelöscht)", type: "Bool" }],
    run: async ({ row, configuration = {} }) => {
      // Delete-Trigger laufen vor dem Löschen: die betroffene Vertretung daher ausdrücklich ausnehmen
      const v = await require("./lib/vertretung").abgleichen({ ohne: configuration.loeschen && row ? row.id : undefined });
      const a = await ablauf.aufgabenAbgleichen();
      return { notify: `Vertretungen abgeglichen: ${v.aktiv} aktiv, Zuordnungen +${v.neu}/−${v.weg}, Aufgaben +${a.neu}/−${a.weg}` };
    },
  },
  invoicedesk_testdaten_zuruecksetzen: {
    description: "Ende der Testphase: alle Bewegungsdaten (Eingänge, Belege, Aufgaben, Verlauf, Hibiscus-Aufträge/-Läufe) samt Dateien und alle Lieferanten löschen; nur Einrichtung und Konfiguration bleiben",
    configFields: [],
    run: async ({ user }) => {
      if (!user || user.role_id !== 1) return { error: "Nur für Administratoren" };
      const R = require("./lib/reset");
      const r = await R.zuruecksetzen();
      console.log(`[invoicedesk] Testdaten zurückgesetzt von ${user.email}: ${r.tabellen.join(", ")}; Dateien ${r.dateien}; SMB ${r.smb}; offen ${r.smbRest.length}`);
      return { notify: `Testdaten zurückgesetzt: ${r.tabellen.length} Tabellen geleert (${r.lieferanten} Lieferanten gelöscht), ${r.dateien} Dateien in Saltcorn und ${r.smb} Dateien auf der SMB-Ablage gelöscht.`
        + (r.smbRest.length ? `<br>Bitte manuell prüfen (SMB): ${r.smbRest.slice(0, 20).join(", ")}${r.smbRest.length > 20 ? " …" : ""}` : "") + `<br>Abrufstand von ${r.abruf.postfaecher} Postfach/Postfächern zurückgesetzt.` + R.abrufHinweis(r.abruf)
        + "<br>Hibiscus: übertragene Testaufträge dort manuell löschen.", reload_page: true };
    },
  },
  invoicedesk_abrufstand_zuruecksetzen: {
    description: "Abrufstand aller IMAP-Postfächer löschen: der nächste Abruf liest die Ordner wieder ab „Abruf ab“ (bereits übernommene Nachrichten werden über den Nachrichtenschlüssel übersprungen)",
    configFields: [],
    run: async ({ user }) => {
      if (!user || user.role_id !== 1) return { error: "Nur für Administratoren" };
      const R = require("./lib/reset");
      const a = await R.abrufstandZuruecksetzen();
      console.log(`[invoicedesk] Abrufstand zurückgesetzt von ${user.email}: ${a.postfaecher} Postfächer`);
      return { notify: `Abrufstand von ${a.postfaecher} Postfach/Postfächern zurückgesetzt. Der nächste Abruf liest die Ordner wieder ab „Abruf ab“.` + R.abrufHinweis(a), reload_page: true };
    },
  },
  invoicedesk_wartung: {
    description: "Wartung: Aufgaben an Rollen/Vertretungen anpassen, liegengebliebene Eingänge und Ablagen nachholen, Ablageordner und Dateinamen an Schema und Stammdaten angleichen",
    configFields: [],
    run: async () => {
      const v = await require("./lib/vertretung").abgleichen();
      const a = await ablauf.aufgabenAbgleichen();
      let e = 0, ab = 0;
      const grenze = Date.now() - 5 * 60 * 1000;
      for (const x of await T("eingang").getRows({ status: "neu" })) if (!x.empfangen_am || new Date(x.empfangen_am).getTime() < grenze) { await eingang.verarbeiten(x.id); e++; }
      for (const b of await T("beleg").getRows({ ablage_status: { in: ["ausstehend", "Fehler"] } })) { await ablage.abgleichen(b.id); ab++; }
      const no = await ablage.neuOrdnen();
      await vertr.kreditorenNummerieren();
      return { notify: `Vertretungen: ${v.aktiv} aktiv (Zuordnungen +${v.neu}/−${v.weg}), Aufgaben +${a.neu}/−${a.weg}, Eingänge nachverarbeitet: ${e}, Ablage nachgeholt: ${ab}`
        + (no.umbenannt || no.fehler ? `, Ablage neu geordnet: ${no.umbenannt}${no.fehler ? ` (Fehler: ${no.fehler})` : ""}` : "") };
    },
  },
};

// Stammdaten für die Ablagefunktionen (kurz zwischengespeichert, da je Beleg mehrfach benötigt)
const STAMM = new Map();
async function stamm(tabelle, id) {
  if (id == null || id === "") return null;
  if (typeof id === "object") return id; // bereits verknüpfter Datensatz
  const k = tabelle + ":" + id, c = STAMM.get(k);
  if (c && Date.now() - c.t < 10000) return c.r;
  const r = await T(tabelle).getRow({ id: +id }); STAMM.set(k, { t: Date.now(), r }); return r;
}
const functions = {
  invoicedesk_ordner: { isAsync: true, description: "Ablageordner FIRMA/Eingang/JJJJ/MM aus Empfängerfirma (ID), Status und Datum",
    run: async (empfaenger, status, rd, bez, ed) => { const f = (await stamm("firma", empfaenger)) || {}; return ablage.ablageordner(f.kuerzel, f.besteuerung, status, rd, bez, ed); },
    arguments: [{ name: "empfaenger", type: "Integer" }, ...["status", "rechnungsdatum", "bezahlt_am", "eingangsdatum"].map((name) => ({ name, type: "String" }))] },
  invoicedesk_name: { isAsync: true, description: "Einheitlicher Dateiname ER-JJ-NNNN_JJJJMMTT_LIEFERANT_Rechnungsnr (10 Zeichen) ohne Endung; Lieferant als ID",
    run: async (rd, empfaenger, lieferant, art, nr, brutto, en) => { const f = (await stamm("firma", empfaenger)) || {}, l = (await stamm("lieferant", lieferant)) || {}; return ablage.dateiname(rd, f.kuerzel, l.kuerzel, art, nr, brutto, en); },
    arguments: [{ name: "rechnungsdatum", type: "String" }, { name: "empfaenger", type: "Integer" }, { name: "lieferant", type: "Integer" }, ...["belegart", "rechnungsnr", "brutto", "eingangsnummer"].map((name) => ({ name, type: "String" }))] },
  invoicedesk_lieferant: { isAsync: true, description: "Name des Lieferanten (ID)",
    run: async (lieferant) => (lieferant ? ((await stamm("lieferant", lieferant)) || {}).name || "" : ""),
    arguments: [{ name: "lieferant", type: "Integer" }] },
  invoicedesk_ablageordner: { run: ablage.ablageordner, isAsync: false, description: "Ablageordner nach Firma, Buchhaltung (Bilanz/Ist), Status und Datum",
    arguments: ["kuerzel", "besteuerung", "status", "rechnungsdatum", "bezahlt_am", "eingangsdatum"].map((name) => ({ name, type: "String" })) },
  invoicedesk_dateiname: { run: ablage.dateiname, isAsync: false, description: "Einheitlicher Dateiname ER-JJ-NNNN_JJJJMMTT_LIEFERANT_Rechnungsnr (10 Zeichen) ohne Endung",
    arguments: ["rechnungsdatum", "kuerzel", "lieferant", "belegart", "rechnungsnr", "brutto", "eingangsnummer"].map((name) => ({ name, type: "String" })) },
};

// ---------- geschuetzte Dateiauslieferung ----------
// Saltcorn prueft beim eigenen Dateiabruf nur Rolle bzw. Hochlader. Diese Route liefert eine Datei nur aus,
// wenn die anfragende Person den zugehoerigen Beleg bzw. Eingang sehen darf (Firmenzuordnung).
async function darfDatei(user, ref) {
  if (!user || !user.id) return false;
  if (user.role_id === 1) return true;
  const tb = T("beleg"), te = T("eingang");
  for (const f of ["datei", "xml_datei"]) if ((await tb.getRows({ [f]: ref }, { forUser: user, limit: 1 })).length) return true;
  // Eingänge vertraulicher Belege nur für Personen mit Rolle „Vertraulich“ bzw. „Vertraulich lesen“
  return (await te.getRows({ datei: ref }, { forUser: user, limit: 1 })).some((e) => !e.vertraulich || rechte.sitzungVertraulich(user, e.firma));
}
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const url = (ref, dl) => `/invoicedesk/datei?f=${encodeURIComponent(ref)}${dl ? "&dl=1" : ""}`;
const routes = [{
  url: "/invoicedesk/datei", method: "get",
  callback: async (req, res) => {
    const ref = String(req.query.f || "");
    if (!ref || !(await darfDatei(req.user, ref))) return res.status(404).send("Nicht gefunden");
    const f = await File.findOne(ref);
    if (!f) return res.status(404).send("Nicht gefunden");
    const mime = f.mimetype || "application/octet-stream";
    const inline = !req.query.dl && /^(application\/pdf|image\/(png|jpeg|gif|tiff))$/.test(mime);
    res.setHeader("Content-Type", inline ? mime : mime === "text/html" ? "application/octet-stream" : mime);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
    res.send(await f.get_contents());
  },
}];
const VERTR_TEXT = `<span class="badge bg-secondary">vertraulich</span>`;
const fileviews = {
  invoicedesk_vorschau: {
    isEdit: false, description: "Geschützte Vorschau (PDF/Bild) mit Download – Zugriff nach Firmenzuordnung",
    run: (filePath, file_name) => {
      if (!filePath) return "";
      const n = String(file_name || filePath);
      const dl = `<a class="btn btn-sm btn-outline-secondary mb-2" href="${esc(url(filePath, true))}">Herunterladen: ${esc(n.split("/").pop())}</a>`;
      if (/\.pdf$/i.test(n)) return `${dl}<iframe src="${esc(url(filePath))}" style="width:100%;height:80vh;border:1px solid #ccc" title="Rechnung"></iframe>`;
      if (/\.(png|jpe?g|gif)$/i.test(n)) return `${dl}<br><img src="${esc(url(filePath))}" style="max-width:100%" alt="Rechnung">`;
      return dl;
    },
  },
  invoicedesk_link: {
    isEdit: false, description: "Geschützter Download-Link – Zugriff nach Firmenzuordnung",
    // vertrauliche Eingänge (Liste „Letzte Eingänge“): kein Dateiname, kein Link – das Dokument steht in der Belegakte
    run: (filePath, file_name, cfg = {}) => (!filePath ? "" : cfg.row && cfg.row.vertraulich ? VERTR_TEXT
      : `<a href="${esc(url(filePath, true))}">${esc(String(file_name || filePath).split("/").pop())}</a>`),
  },
};

// einmalige Nacharbeiten nach einer Aktualisierung
async function nachVersion(log) {
  const n = await vertr.kreditorenNummerieren(); if (n) log.push(`${n} Lieferant(en) mit Kreditorennummer`);
  // Kennzeichen „vertraulich“ vertraulicher Belege auf Eingänge, Positionen, Verlauf und Aufgaben übertragen (idempotent)
  try { for (const b of await T("beleg").getRows({ vertraulich: true })) await vertr.uebertragen(b.id); } catch (e) { log.push("FEHLER Vertraulich übertragen: " + e.message); }
  // Lieferantenname am Beleg abgleichen (Maskierung vertraulicher Belege erfolgt in der Anzeige, nicht im gespeicherten Wert)
  try { const tb = T("beleg"); const db = require("@saltcorn/data/db");
    for (const b of await tb.getRows({})) { const soll = await functions.invoicedesk_lieferant.run(idOf(b.lieferant)); if ((b.lieferant_name || "") !== soll)
      await db.query(`update ${db.getTenantSchemaPrefix()}"beleg" set lieferant_name = $1 where id = $2`, [soll || null, b.id]); } } catch (e) { log.push("FEHLER Lieferantenname: " + e.message); }
}
async function onLoad() {
  try {
    const st = getState();
    if (!st) return;
    // bei jedem Start: beschädigte Ansichten (fehlende Spaltenliste) reparieren
    const rep = []; await aufbau.angleichen(spec, rep); await aufbau.repairViews(spec.views || [], rep); if (rep.length) st.log(2, "saltcorn-invoicedesk: " + rep.join("; "));
    const war = st.getConfig("invoicedesk_eingerichtet", null);
    if (war === VERSION) return;
    // Ersteinrichtung bzw. neue Version: fehlende Felder, Ansichten und Trigger ergänzen (vorhandene bleiben unverändert)
    const log = await aufbau.ensure(spec);
    await nachVersion(log); // idempotent (auch wenn frühere Versionen keine Kennung gespeichert haben)
    await st.setConfig("invoicedesk_eingerichtet", VERSION);
    if (log.length) st.log(2, `saltcorn-invoicedesk ${war ? "Aktualisierung " + war + " → " + VERSION : "Ersteinrichtung"}: ` + log.join("; "));
  } catch (e) { try { getState().log(1, "saltcorn-invoicedesk Ersteinrichtung: " + e.message); } catch (_) {} }
}

module.exports = { sc_plugin_api_version: 1, plugin_name: "saltcorn-invoicedesk", actions, functions, fileviews, fieldviews: { ...require("./lib/zahl").fieldviews, ...require("./lib/datum").fieldviews, ...aufbau.SCHALTER, ...require("./lib/maske").fieldviews }, routes, onLoad,
  dependencies: ["saltcorn-erechnung", "saltcorn-imap", "saltcorn-smb-ablage"] };
