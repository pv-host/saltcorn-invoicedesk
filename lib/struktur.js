"use strict";
// Native Saltcorn-Struktur von InvoiceDesk: Tabellen, Ansichten, Seiten, Trigger, Menue.
// Wird nur ergaenzt (fehlende Objekte), nie ueberschrieben – alle Objekte sind danach in Saltcorn frei anpassbar.
const { L, listConfig, showConfig, editConfig, filterConfig, einheitlicheListe, KNOPF } = require("./aufbau");

// Alle angemeldeten Benutzer (jede Saltcorn-Rolle außer „public“); die fachlichen Rechte kommen ausschließlich aus firmenrolle
const ALLE = 99;
const S = (name, label, x = {}) => ({ name, label, type: "String", ...x });
const opt = (name, label, options, x = {}) => S(name, label, { attributes: { options }, ...x });
// Anzeige von Verweisen in Auswahllisten (statt der ID)
const ANZEIGE = { users: "anzeige", firma: "kuerzel", lieferant: "name", beleg: "eingangsnummer", postfach: "bezeichnung", freigaberegel: "bezeichnung", hibiscus_konto: "bezeichnung", hibiscus_lauf: "laufnummer" };
const K = (name, label, ref, x = {}) => ({ name, label, type: `Key to ${ref}`, ...(ref === "users" ? { summary_alt: "email" } : {}), ...x, attributes: { ...(ANZEIGE[ref] ? { summary_field: ANZEIGE[ref] } : {}), ...(x.attributes || {}) } });
const D = (name, label, day = true, x = {}) => ({ name, label, type: "Date", attributes: day ? { day_only: true } : {}, ...x });
const F = (name, label, x = {}) => ({ name, label, type: "Float", attributes: { decimal_places: 2 }, ...x });
const I = (name, label, x = {}) => ({ name, label, type: "Integer", ...x });
const B = (name, label, x = {}) => ({ name, label, type: "Bool", ...x });
const FILE = (name, label, x = {}) => ({ name, label, type: "File", attributes: { min_role_read: 1, folder: "/invoicedesk/upload" }, ...x });

// Sichtbarkeit je Firma: Personen sehen nur Datensaetze der Firmen, denen sie in firmenrolle zugeordnet sind
// (Zuordnungen mit Schalter „Für alle Firmen“ gelten für jede Firma). ownership_alt: Formel bis 2.3.1 – wird beim Start ersetzt,
// solange sie nicht angepasst wurde.
const FIRMA = (feld) => ({ ownership_formula: `user.firmenrolle_by_benutzer.some(g=>g.alle_firmen||g.firma===${feld})`,
  ownership_alt: `user.firmenrolle_by_benutzer.map(g=>g.firma).includes(${feld})` });

// Freigaberegeln mit „Für alle Firmen“ sind für jede Person mit einer Zuordnung sichtbar
const FIRMA_REGEL = { ownership_formula: `alle_firmen||user.firmenrolle_by_benutzer.some(g=>g.alle_firmen||g.firma===firma)`,
  ownership_alt: [FIRMA("firma").ownership_formula, FIRMA("firma").ownership_alt] };
const ROLLEN = "Erfassung,Sachprüfung,Freigabe,Zahlung,Stammdaten,Lesen,Vertraulich,Vertraulich lesen";
// Vertrauliche Datensätze: zusätzlich Rolle „Vertraulich“ oder „Vertraulich lesen“ für die Firma (bzw. für alle Firmen)
const VR = (feld) => `user.firmenrolle_by_benutzer.some(g=>(g.alle_firmen||g.firma===${feld})&&(g.rolle==="Vertraulich"||g.rolle==="Vertraulich lesen"))`;
const FIRMA_V = (feld) => ({ ownership_formula: `${FIRMA(feld).ownership_formula}&&(!vertraulich||${VR(feld)})`, ownership_alt: [FIRMA(feld).ownership_formula, FIRMA(feld).ownership_alt] });
const BELEGSTATUS = "Klärung,Sachprüfung,Freigabe,Freigegeben,Abgelehnt,Bezahlt";
const ZAHLSTATUS = "offen,vorgemerkt,in Zahlungslauf,übertragen,ausgeführt,manuell bezahlt,Lastschrift erwartet,Zahlung bestätigen,storniert,nicht erforderlich";

// Personen: Anzeigefelder in der Saltcorn-Benutzertabelle (identisch in saltcorn-invoicedesk und saltcorn-hibiscus)
const PERSON_ANZEIGE = '((anzeigevorname || "") + " " + (anzeigename || "")).trim() || email';
const PERSONEN_TABELLE = { name: "users", fields: [S("anzeigevorname", "Anzeigevorname"), S("anzeigename", "Anzeigename"), S("sign", "Sign (Kürzel)"),
  S("anzeige", "Anzeige", { calculated: true, stored: true, expression: PERSON_ANZEIGE, description: "Vorname Name, ersatzweise E-Mail – wird in Listen und Auswahlfeldern angezeigt" })] };
const tables = [
  PERSONEN_TABELLE,
  { name: "firma", description: "Rechnungsempfänger (eigene Firmen) und Pseudo-Firma ZENTRAL für nicht zugeordnete Eingänge", min_role_read: ALLE, alt: { min_role_read: 80 }, min_role_write: 1,
    fields: [S("kuerzel", "Kürzel", { required: true, is_unique: true, description: "erscheint in Ablagepfad und Dateiname" }), S("name", "Name", { required: true }),
      B("eigene_firma", "Eigene Firma (Rechnungsempfänger)", { default: true }), opt("besteuerung", "Buchhaltung", "Bilanz,Ist", { default: "Bilanz", description: "Bilanz: Ablage nach Rechnungsdatum; Ist: nach Zahlungsdatum" }),
      S("ust_id", "USt-IdNr."), S("steuernummer", "Steuernummer"), S("anschrift", "Anschrift"), S("email_rechnung", "Rechnungs-E-Mail-Adresse"), B("aktiv", "Aktiv", { default: true })] },
  { name: "lieferant", description: "Rechnungssteller (Änderungen nur mit Rolle Stammdaten, geprüft im Trigger „InvoiceDesk Lieferant prüfen“)", min_role_read: ALLE, min_role_write: ALLE, alt: { min_role_read: 80, min_role_write: 1 },
    ownership_formula: `user.firmenrolle_by_benutzer.map(g=>g.rolle).includes("Stammdaten")`,
    fields: [S("name", "Name", { required: true }), I("kreditornr", "Kreditorennr.", { is_unique: true, description: "interne Kreditorennummer – leer lassen: nächste freie Nummer ab 70001" }), S("kuerzel", "Kürzel", { is_unique: true, description: "erscheint im Dateinamen" }), S("ust_id", "USt-IdNr."), S("steuernummer", "Steuernummer"),
      S("anschrift", "Anschrift"), S("email", "E-Mail"), S("kontoinhaber", "Kontoinhaber"), S("iban", "IBAN"), S("bic", "BIC"),
      opt("iban_status", "IBAN-Status", "ungeprüft,bestätigt,gesperrt", { default: "ungeprüft" }), K("iban_geaendert_von", "IBAN geändert von", "users"),
      K("iban_geprueft_von", "IBAN bestätigt von", "users"), D("iban_geprueft_am", "IBAN bestätigt am", false), S("iban_nachweis", "Nachweis der IBAN-Prüfung"), B("aktiv", "Aktiv", { default: true })] },
  { name: "firmenrolle", description: "Zuordnung Person ↔ Firma mit Rolle (Benutzergruppe). Änderungen wirken für Sichtbarkeit nach erneuter Anmeldung.", min_role_read: 1, min_role_write: 1, is_user_group: true,
    fields: [K("benutzer", "Person", "users", { required: true }), K("firma", "Firma", "firma", { required: true }),
      B("alle_firmen", "Für alle Firmen", { default: false, description: "Rolle gilt für jede Firma (auch künftig angelegte und ZENTRAL). Als Firma die Hauptfirma oder ZENTRAL wählen." }),
      opt("rolle", "Rolle", ROLLEN, { required: true }), K("vertretung_fuer", "Vertretung für", "users"),
      D("gueltig_ab", "Gültig ab"), D("gueltig_bis", "Gültig bis"), S("bemerkung", "Bemerkung"), B("aktiv", "Aktiv", { default: true }),
      K("aus_vertretung", "Aus Vertretung", "vertretung", { description: "automatisch aus einer Vertretung erzeugt (wird vom Workflow gepflegt)", attributes: { on_delete: "Cascade" } })] },
  { name: "vertretung", description: "Vertretungen: Im Zeitraum erhält die vertretende Person die Rollen und Aufgaben der vertretenen Person", min_role_read: 1, min_role_write: 1,
    fields: [K("vertretene_person", "Vertretene Person", "users", { required: true }), K("vertreter", "Vertretung durch", "users", { required: true }),
      D("gueltig_ab", "Von", true, { required: true }), D("gueltig_bis", "Bis", true, { required: true }), K("firma", "Nur Firma (leer = alle)", "firma"),
      opt("rolle", "Nur Rolle (leer = alle)", ROLLEN), B("abwesend", "Vertretene Person abwesend", { default: true, description: "erhält im Zeitraum keine neuen Aufgaben" }),
      S("bemerkung", "Bemerkung"), B("aktiv", "Aktiv", { default: true })] },
  { name: "freigaberegel", description: "Freigabeweg je Firma und Betragsbereich (mit „Für alle Firmen“ für jede Firma ohne eigene Regel)", min_role_read: ALLE, alt: { min_role_read: 80 }, min_role_write: 1, ...FIRMA_REGEL,
    fields: [K("firma", "Firma", "firma", { required: true }), B("alle_firmen", "Für alle Firmen", { default: false, description: "gilt für jede Firma ohne eigene passende Regel" }), S("bezeichnung", "Bezeichnung"), F("betrag_von", "Betrag ab (brutto)"), F("betrag_bis", "Betrag bis (brutto)"),
      B("sachpruefung", "Sachprüfung", { default: true }), I("freigabestufen", "Freigabestufen", { default: 1, attributes: { min: 0, max: 5 } }), B("vier_augen", "Vier-Augen-Prinzip", { default: true }), B("aktiv", "Aktiv", { default: true })] },
  { name: "postfach", description: "IMAP-Postfächer für den Rechnungseingang (Abruf über saltcorn-imap)", min_role_read: 1, min_role_write: 1,
    fields: [S("bezeichnung", "Bezeichnung", { required: true }), K("firma", "Firma (leer = Sammelpostfach)", "firma"), S("host", "IMAP-Server"), I("port", "Port", { default: 993 }),
      B("tls", "TLS", { default: true }), B("tls_pruefen", "Zertifikat prüfen", { default: true }), S("benutzer", "Benutzer"), S("passwort", "Passwort", { description: "wird verschlüsselt gespeichert" }),
      S("ordner", "Ordner", { default: "INBOX" }), S("ziel_ordner", "Nach Abruf verschieben nach"), D("abruf_ab", "Abruf ab"), B("aktiv", "Aktiv", { default: true }),
      S("uidvalidity", "UIDVALIDITY"), I("letzte_uid", "Letzte UID"), D("letzter_abruf", "Letzter Abruf", false), S("letzter_fehler", "Letzter Fehler")] },
  { name: "eingang", description: "Jede eingegangene Datei (E-Mail-Anhang oder Upload)", min_role_read: 1, min_role_write: 1, ...FIRMA_V("firma"),
    fields: [opt("quelle", "Quelle", "E-Mail,Upload", { default: "Upload" }), K("postfach", "Postfach", "postfach"), K("firma", "Firma", "firma"), S("mail_schluessel", "Nachrichtenschlüssel"), I("teil_nr", "Teil"),
      S("message_id", "Message-ID"), S("absender", "Absender"), S("adressen", "Empfängeradressen"), S("betreff", "Betreff"), D("empfangen_am", "Empfangen am", false),
      S("dateiname", "Dateiname"), FILE("datei", "Datei"), S("mime", "Dateityp"), I("groesse", "Größe"), S("sha256", "Prüfsumme"),
      opt("status", "Status", "neu,verarbeitet,Anlage,Duplikat,kein Beleg,Fehler", { default: "neu" }), S("hinweis", "Hinweis"), K("beleg", "Beleg", "beleg"), K("erfasst_von", "Erfasst von", "users"), S("ablage_pfad", "Ablagepfad"),
      B("vertraulich", "Vertraulich", { default: false, description: "Beleg vertraulich: Absender, Betreff und Datei nur für Rolle „Vertraulich“/„Vertraulich lesen“" })] },
  { name: "beleg", description: "Eingangsrechnung mit Prüf-/Freigabestatus (versioniert)", min_role_read: 1, min_role_write: 1, versioned: true, ...FIRMA_V("empfaenger"),
    fields: [S("eingangsnummer", "Eingangsnummer", { is_unique: true }), K("eingang", "Eingang", "eingang"), K("empfaenger", "Empfängerfirma", "firma"), K("lieferant", "Lieferant/Kreditor", "lieferant"),
      B("vertraulich", "Vertraulich", { default: false, description: "nur Personen mit Rolle „Vertraulich“/„Vertraulich lesen“ sehen den Beleg; andere sehen im Eingang nur „Vertraulich“" }),
      opt("belegart", "Belegart", "Rechnung,Gutschrift,Korrektur", { default: "Rechnung" }), S("rechnungsnr", "Rechnungsnummer"), D("rechnungsdatum", "Rechnungsdatum"), D("faellig_am", "Fällig am"), D("eingangsdatum", "Eingangsdatum", false),
      F("netto", "Netto"), F("steuer", "Steuer"), F("brutto", "Brutto"), F("zahlbetrag", "Zahlbetrag"), S("waehrung", "Währung", { default: "EUR" }),
      opt("zahlungsart", "Zahlungsart", "Überweisung,Lastschrift,bereits bezahlt,Verrechnung,keine Zahlung", { default: "Überweisung" }), S("iban", "IBAN"), S("bic", "BIC"), S("verwendungszweck", "Verwendungszweck"),
      S("format", "Format"), FILE("datei", "Rechnungsdokument"), FILE("xml_datei", "E-Rechnung (XML)"), S("xml_daten", "Erkannte Daten"),
      opt("status", "Status", BELEGSTATUS, { default: "Klärung" }), I("stufe", "Freigabestufe"), I("runde", "Prüfrunde"), K("regel", "Freigaberegel", "freigaberegel"), S("klaergruende", "Klärungsgründe"), S("kommentar", "Kommentar"),
      K("daten_geaendert_von", "Daten geändert von", "users"), D("daten_geaendert_am", "Daten geändert am", false), K("freigegeben_von", "Freigegeben von", "users"), D("freigegeben_am", "Freigegeben am", false),
      opt("zahlstatus", "Zahlstatus", ZAHLSTATUS, { default: "offen" }), D("bezahlt_am", "Bezahlt am"),
      S("ablage_pfad", "Ablagepfad"), S("ablage_xml_pfad", "Ablagepfad XML"), opt("ablage_status", "Ablagestatus", "ausstehend,abgelegt,Fehler", { default: "ausstehend" }), S("ablage_fehler", "Ablagefehler"), D("abgelegt_am", "Abgelegt am", false),
      // Formeln ohne Verknüpfungen (x.y): Saltcorn 1.6 verträgt verknüpfte gespeicherte Formeln in versionierten Tabellen mit Besitzformel nicht
      S("ablage_ordner", "Ablageordner", { calculated: true, stored: true, expression: "invoicedesk_ordner(empfaenger, status, rechnungsdatum, bezahlt_am, eingangsdatum)",
        expression_alt: "invoicedesk_ablageordner(empfaenger.kuerzel, empfaenger.besteuerung, status, rechnungsdatum, bezahlt_am, eingangsdatum)" }),
      S("ablage_dateiname", "Ablagedateiname", { calculated: true, stored: true, expression: "invoicedesk_name(rechnungsdatum, empfaenger, lieferant, belegart, rechnungsnr, brutto, eingangsnummer)",
        expression_alt: "invoicedesk_dateiname(rechnungsdatum, empfaenger.kuerzel, lieferant.kuerzel, belegart, rechnungsnr, brutto, eingangsnummer)" }),
      // Lieferantenname am Beleg: Aufgabenansichten zeigen ihn mit einer statt zwei Verknüpfungsstufen (Saltcorn 1.6 bricht bei zweistufigen Verknüpfungen für Nicht-Admins ab)
      // vertrauliche Belege: „Vertraulich“ statt des Namens (der Name erscheint auch in Eingangs- und Aufgabenlisten)
      S("lieferant_name", "Lieferantenname", { calculated: true, stored: true, expression: "invoicedesk_lieferant(lieferant)" })] },
  { name: "beleg_position", description: "Rechnungspositionen (aus E-Rechnung oder manuell)", min_role_read: 1, min_role_write: 1, ...FIRMA_V("firma"),
    fields: [K("beleg", "Beleg", "beleg", { required: true }), K("firma", "Firma", "firma"), S("pos_nr", "Pos."), S("bezeichnung", "Bezeichnung"), F("menge", "Menge"), S("einheit", "Einheit"),
      { name: "einzelpreis", label: "Einzelpreis", type: "Float" }, F("netto", "Netto"), F("ust_satz", "USt %"), B("vertraulich", "Vertraulich", { default: false, description: "vom Beleg übernommen" })] },
  { name: "aufgabe", description: "Arbeitsaufgaben je Person (Klärung, Sachprüfung, Freigabe)", min_role_read: 1, min_role_write: 1, ...FIRMA_V("firma"),
    fields: [K("beleg", "Beleg", "beleg", { required: true }), K("firma", "Firma", "firma"), opt("art", "Art", "Klärung,Sachprüfung,Freigabe"), I("stufe", "Stufe"), I("runde", "Prüfrunde"),
      K("bearbeiter", "Bearbeiter", "users"), K("vertretung_fuer", "Vertretung für", "users"), opt("status", "Status", "offen,erledigt,entfallen", { default: "offen" }),
      opt("entscheidung", "Entscheidung", "Freigeben,Zurückgeben,Ablehnen,Erneut prüfen"), S("kommentar", "Kommentar"), D("angelegt_am", "Angelegt am", false), D("erledigt_am", "Erledigt am", false),
      B("vertraulich", "Vertraulich", { default: false, description: "vom Beleg übernommen" })] },
  { name: "beleg_protokoll", description: "Verlauf je Beleg (nur vom Workflow geschrieben)", min_role_read: 1, min_role_write: 1, ...FIRMA_V("firma"),
    fields: [K("beleg", "Beleg", "beleg"), K("firma", "Firma", "firma"), D("zeit", "Zeit", false), K("benutzer", "Person", "users"), S("ereignis", "Ereignis"), S("details", "Details"), B("vertraulich", "Vertraulich", { default: false, description: "vom Beleg übernommen" })] },
];

const rows = [{ table: "firma", match: { kuerzel: "ZENTRAL" }, values: { name: "Zentraler Eingang (ohne Zuordnung)", eigene_firma: false, besteuerung: "Bilanz", aktiv: true } }];

// ---------- Ansichten ----------
const col = (label, seg, x = {}) => ({ label, seg, ...x });
const MITTE = { ausr: "Center" }, RECHTS = { ausr: "Right" };
const SIG = require("./signaturen.json"); // Spaltensignaturen der Plugin-Ansichten bis 2.4.0 (für die Umstellung auf das einheitliche Layout)
const editRow = (label, f, fv = "edit") => L.row(label, L.field(f, fv));
const ALLE_HINWEIS = L.feldhinweis("Für alle Firmen: Rolle einmal für die Hauptfirma bzw. ZENTRAL erteilen und den Schalter setzen – sie gilt dann für jede Firma, auch für später angelegte. Ohne Schalter gilt sie nur für die gewählte Firma (ZENTRAL: nur nicht zugeordnete Eingänge).");
const showRow = (label, f, fv = "as_text") => L.row(label, L.field(f, fv));
const AW = [5, 7];
// Ziel nach dem Speichern (ohne Referer – z. B. direkt aufgerufene Ansicht – führte "Back to referer" auf /undefined)
const ROLLTXT_ALT = "Rollen: Erfassung (Eingang, Klärung), Sachprüfung, Freigabe, Zahlung, Stammdaten (Lieferanten/IBAN), Lesen. Sichtbarkeit wirkt ab der nächsten Anmeldung der Person. Vertretungen werden unter „Vertretungen“ erfasst; die daraus erzeugten Zuordnungen (Spalte „Vertretung für“) pflegt der Workflow selbst.";
const ROLLTXT = "Rollen: Erfassung (Eingang, Klärung), Sachprüfung, Freigabe, Zahlung, Stammdaten (Lieferanten/Kreditoren, IBAN), Lesen, Vertraulich (Belege als vertraulich markieren und einsehen), Vertraulich lesen (vertrauliche Belege einsehen). Vertrauliche Belege sehen nur Personen mit einer der beiden Vertraulich-Rollen, zusätzlich zu ihrer fachlichen Rolle. Sichtbarkeit wirkt ab der nächsten Anmeldung der Person. Vertretungen werden unter „Vertretungen“ erfasst; die daraus erzeugten Zuordnungen (Spalte „Vertretung für“) pflegt der Workflow selbst.";
const NACH = (page) => ({ destination_type: "Page", page_when_done: page });
const ZUR_AKTE = { destination_type: "URL formula", dest_url_formula: '"/view/beleg_akte?id=" + id' };
const BE = "invoicedesk_betrag_eingabe"; // deutsche Betragseingabe (1.234,56)
const akteRow = (label, f, fv = "as_text") => L.row(label, L.field(f, fv), AW);
// Doppelt erfasste Belege löschen (Prüfung von Original, Rolle und Zahlstatus in der Aktion)
const DUP_LOESCHEN = () => L.action("invoicedesk_beleg_duplikat_loeschen", { label: "Als Duplikat löschen", style: "btn-outline-danger", confirm: true, showIf: 'status !== "Bezahlt"' });
const save = (label = "Speichern") => L.action("Save", { label, style: "btn-primary", size: "" });
// Einheitliche Knopfleiste der Bearbeiten-Formulare: links Speichern, rechts (optional) Löschen – nur bei vorhandenem Datensatz
// Knopfleiste abgesetzt (Abstand und Trennlinie) unter Feldern und Hinweisen
// Speichern | Abbrechen (schließt das Popup) … rechts Löschen
const knoepfe = (loeschen = false, label = "Speichern", abbrechen) => L.formleiste({ speichern: save(label), abbrechen,
  loeschen: loeschen ? L.action("Delete", { label: "Löschen", style: "btn-outline-danger", size: "", confirm: true, showIf: "!!id" }) : null });
const ZUR_AKTE_LINK = () => L.link("Own:beleg_akte", "Abbrechen", { style: "btn btn-outline-secondary", popup: true });
const LAY = require("./layouts.json"); // Fingerabdrücke der Plugin-Layouts bis 2.5.0 (unveränderte Formulare, Akten und Seiten werden umgestellt)
const NW = L.nowrap, Z = L.zelle;
const TAG = "invoicedesk_tag", HEUTE = "invoicedesk_datum_heute", DAT = "invoicedesk_datum", MASKE = "invoicedesk_maske";
const LK = "Lieferant/Kreditor";
const KREDITOR_HINWEIS = L.feldhinweis("Leer lassen: nächste freie Kreditorennummer ab 70001 wird vergeben. Eigene Nummern müssen eindeutig sein.");
const VERTR_HINWEIS = L.feldhinweis("Nur mit Rolle „Vertraulich“ für die Firma. Vertrauliche Belege sehen nur Personen mit Rolle „Vertraulich“ oder „Vertraulich lesen“; im Rechnungseingang erscheint für alle anderen „Vertraulich“.");
const BELEGE_LINK = () => L.link("Own:lieferant_akte", "Belege", { style: KNOPF, popup: true, cls: "w-100" });
const REGEL_HINWEIS = L.feldhinweis("Für alle Firmen: Regel einmal (Firma = Hauptfirma oder ZENTRAL) anlegen und den Schalter setzen – sie gilt dann für jede Firma ohne eigene passende Regel. Firmenbezogene Regeln haben Vorrang.");

const views = [
  // Firmen
  { name: "firma_liste", table: "firma", viewtemplate: "List", min_role: 1, ersetzen_sig: SIG.firma_liste, configuration: einheitlicheListe({
    daten: [col("Kürzel", L.field("kuerzel")), col("Name", L.field("name")), col("Eigene Firma", L.field("eigene_firma", "show"), MITTE), col("Buchhaltung", L.field("besteuerung")), col("Rechnungs-E-Mail", L.field("email_rechnung"))],
    aktiv: "aktiv", bearbeiten: "firma_bearbeiten", neu: { view: "firma_bearbeiten", label: "Neue Firma" }, state: { _order_field: "kuerzel" } }) },
  { name: "firma_bearbeiten", table: "firma", viewtemplate: "Edit", min_role: 1, popup: "Firma bearbeiten", configuration: editConfig(L.above(
    editRow("Kürzel", "kuerzel"), editRow("Name", "name"), editRow("Eigene Firma", "eigene_firma"), editRow("Buchhaltung", "besteuerung"), editRow("USt-IdNr.", "ust_id"), editRow("Steuernummer", "steuernummer"),
    editRow("Anschrift", "anschrift", "textarea"), editRow("Rechnungs-E-Mail", "email_rechnung"), editRow("Aktiv", "aktiv"), knoepfe()), NACH("einrichtung")) },
  // Lieferanten
  { name: "lieferant_liste", table: "lieferant", viewtemplate: "List", min_role: ALLE, ersetzen_sig: SIG.lieferant_liste,
    nachruesten_feld: [{ feld: "kreditornr", nach: "name", vor: true, spalte: { label: "Kreditorennr.", seg: NW(L.field("kreditornr", "show")) } },
      { feld: "Own:lieferant_akte", nach: "iban_status", spalte: { label: " ", seg: BELEGE_LINK() } }],
    texte_ersetzen: [["Neuer Lieferant", "Neuer Lieferant/Kreditor"], ["", " "]], zusammenlegen: [{ erste: "name", zweite: "kuerzel", label1: "Name", label2: "Kürzel", label: "Name / Kürzel" }], configuration: einheitlicheListe({
    daten: [col("Kreditorennr.", NW(L.field("kreditornr", "show"))), col("Name / Kürzel", Z(L.field("name"), L.field("kuerzel"))), col("USt-IdNr.", L.field("ust_id")), col("IBAN", L.field("iban")), col("IBAN-Status", L.field("iban_status")), col(" ", BELEGE_LINK(), { breite: 120 })],
    aktionen: [L.action("invoicedesk_iban_bestaetigen", { label: "IBAN bestätigen", style: "btn-outline-success", confirm: true })],
    aktiv: "aktiv", bearbeiten: "lieferant_bearbeiten", neu: { view: "lieferant_bearbeiten", label: "Neuer Lieferant/Kreditor" }, state: { _order_field: "name" } }) },
  { name: "lieferant_bearbeiten", table: "lieferant", viewtemplate: "Edit", min_role: ALLE, popup: "Lieferant/Kreditor bearbeiten", texte_ersetzen: [["Lieferant bearbeiten", "Lieferant/Kreditor bearbeiten"]],
    nachruesten_feld: [{ feld: "kreditornr", nach: "name", vor: true, element: () => L.above(editRow("Kreditorennr.", "kreditornr"), KREDITOR_HINWEIS) }], configuration: editConfig(L.above(
    editRow("Kreditorennr.", "kreditornr"), KREDITOR_HINWEIS, editRow("Name", "name"), editRow("Kürzel", "kuerzel"), editRow("USt-IdNr.", "ust_id"), editRow("Steuernummer", "steuernummer"), editRow("Anschrift", "anschrift", "textarea"), editRow("E-Mail", "email"),
    editRow("Kontoinhaber", "kontoinhaber"), editRow("IBAN", "iban"), editRow("BIC", "bic"), editRow("Nachweis IBAN-Prüfung", "iban_nachweis", "textarea"), editRow("Aktiv", "aktiv"),
    L.hinweis("Eine geänderte IBAN wird automatisch auf „ungeprüft“ gesetzt und muss von einer anderen Person mit Rolle Stammdaten bestätigt werden."), knoepfe()), NACH("stammdaten")) },
  // Suche und Akte je Lieferant/Kreditor: Stammdaten und alle Belege (nur die, die die Person sehen darf)
  { name: "lieferant_filter", table: "lieferant", viewtemplate: "Filter", min_role: ALLE, configuration: filterConfig(L.besides([
    { type: "search_bar", has_dropdown: false, show_badges: false }, { type: "dropdown_filter", field_name: "iban_status", neutral_label: "Alle IBAN-Status", full_width: true }], [9, 3])) },
  { name: "beleg_liste_lieferant", table: "beleg", viewtemplate: "List", min_role: ALLE, configuration: einheitlicheListe({
    daten: [col("Eingangsnr.", NW(L.field("eingangsnummer"))), col("Firma", L.join("empfaenger.kuerzel")), col("Rechnungsnr.", L.field("rechnungsnr")), col("Datum", NW(L.field("rechnungsdatum", TAG))),
      col("Brutto", NW(L.field("brutto", "invoicedesk_betrag")), RECHTS), col("Status / Zahlung", Z(L.field("status"), L.field("zahlstatus"))), col("Bezahlt am", NW(L.field("bezahlt_am", TAG))), col(" ", L.field("vertraulich", "invoicedesk_kennung"))],
    oeffnen: { view: "Own:beleg_akte", label: "Öffnen", popup: true }, state: { _order_field: "rechnungsdatum", _descending: true, _rows_per_page: 25 } }) },
  { name: "lieferant_akte", table: "lieferant", viewtemplate: "Show", min_role: ALLE, popup: "Lieferant/Kreditor", popup_breite: 80, configuration: showConfig(L.above(
    L.zeile([L.karte("Lieferant/Kreditor", L.above(L.row("Kreditorennr.", L.field("kreditornr", "show"), AW), L.row("Name", L.field("name"), AW), L.row("Kürzel", L.field("kuerzel"), AW),
      L.row("USt-IdNr.", L.field("ust_id"), AW), L.row("Steuernummer", L.field("steuernummer"), AW), L.row("Anschrift", L.field("anschrift"), AW), L.row("E-Mail", L.field("email"), AW))),
    L.karte("Bankverbindung", L.above(L.row("Kontoinhaber", L.field("kontoinhaber"), AW), L.row("IBAN", L.field("iban"), AW), L.row("BIC", L.field("bic"), AW), L.row("IBAN-Status", L.field("iban_status"), AW), L.row("Aktiv", L.field("aktiv", "show"), AW)))], [6, 6]),
    L.karte("Belege (neueste zuerst)", L.embed("ChildList:beleg_liste_lieferant.beleg.lieferant")))) },
  // Personen (Saltcorn-Benutzer): Anzeigename, Anzeigevorname, Sign – Sperren/Freischalten in der Saltcorn-Benutzerverwaltung
  { name: "person_liste", table: "users", viewtemplate: "List", min_role: 1, ersetzen_sig: SIG.person_liste, configuration: einheitlicheListe({
    daten: [col("E-Mail", L.field("email")), col("Anzeigevorname", L.field("anzeigevorname")), col("Anzeigename", L.field("anzeigename")), col("Sign", L.field("sign"))],
    bearbeiten: "person_bearbeiten", state: { _order_field: "email" } }) },
  { name: "person_bearbeiten", table: "users", viewtemplate: "Edit", min_role: 1, popup: "Person bearbeiten", configuration: editConfig(L.above(
    L.row("E-Mail", L.field("email", "as_text")), editRow("Anzeigevorname", "anzeigevorname"), editRow("Anzeigename", "anzeigename"), editRow("Sign (Kürzel)", "sign"),
    L.hinweis("Der Anzeigename erscheint in Listen, Akten und Auswahlfeldern statt der E-Mail-Adresse. Das Sign ist ein kurzes Handzeichen (z. B. PV) und muss eindeutig sein. Anmeldung, Passwort, Sperre und Saltcorn-Rolle werden unter Einstellungen → Benutzer und Sicherheit gepflegt."), knoepfe()), NACH("einrichtung")) },
  // Rollen
  { name: "firmenrolle_liste", table: "firmenrolle", viewtemplate: "List", min_role: 1, ersetzen_sig: SIG.firmenrolle_liste,
    nachruesten_feld: [{ feld: "alle_firmen", nach: "firma.kuerzel", spalte: { label: "Alle Firmen", seg: L.field("alle_firmen", "show") } }], configuration: einheitlicheListe({
    daten: [col("Person", L.join("benutzer.anzeige")), col("Sign", L.join("benutzer.sign")), col("Firma", L.join("firma.kuerzel")), col("Alle Firmen", L.field("alle_firmen", "show"), MITTE), col("Rolle", L.field("rolle")),
      col("Vertretung für", L.join("vertretung_fuer.anzeige")), col("Gültig ab", NW(L.field("gueltig_ab", TAG))), col("Gültig bis", NW(L.field("gueltig_bis", TAG)))],
    aktiv: "aktiv", bearbeiten: "firmenrolle_bearbeiten", neu: { view: "firmenrolle_bearbeiten", label: "Neue Zuordnung" } }) },
  { name: "firmenrolle_bearbeiten", table: "firmenrolle", viewtemplate: "Edit", min_role: 1, popup: "Zuordnung bearbeiten", ersetzen_sig: SIG.firmenrolle_bearbeiten, texte_ersetzen: [[ROLLTXT_ALT, ROLLTXT]],
    nachruesten_feld: [{ feld: "alle_firmen", nach: "firma", element: () => L.above(editRow("Für alle Firmen", "alle_firmen"), ALLE_HINWEIS) }], configuration: editConfig(L.above(
    L.row("Person", L.field("benutzer", "select")), L.row("Firma", L.field("firma", "select")), editRow("Für alle Firmen", "alle_firmen"), ALLE_HINWEIS, editRow("Rolle", "rolle"),
    editRow("Gültig ab", "gueltig_ab", HEUTE), editRow("Gültig bis", "gueltig_bis", DAT), L.feldhinweis("„Gültig bis“ leer lassen: unbefristet."), editRow("Bemerkung", "bemerkung"), editRow("Aktiv", "aktiv"),
    L.hinweis(ROLLTXT),
    knoepfe(true)), NACH("einrichtung")) },
  // Vertretungen: erzeugen für den Zeitraum automatisch Zuordnungen des Vertreters (Spalte „Vertretung für“)
  { name: "vertretung_liste", table: "vertretung", viewtemplate: "List", min_role: 1, configuration: einheitlicheListe({
    daten: [col("Vertretung durch", L.join("vertreter.anzeige")), col("Vertritt", L.join("vertretene_person.anzeige")), col("Firma (leer = alle)", L.join("firma.kuerzel")), col("Rolle (leer = alle)", L.field("rolle")),
      col("Von", NW(L.field("gueltig_ab", TAG))), col("Bis", NW(L.field("gueltig_bis", TAG))), col("Abwesend", L.field("abwesend", "show"), MITTE)],
    aktiv: "aktiv", bearbeiten: "vertretung_bearbeiten", neu: { view: "vertretung_bearbeiten", label: "Neue Vertretung" }, state: { _order_field: "gueltig_ab", _descending: true } }) },
  { name: "vertretung_bearbeiten", table: "vertretung", viewtemplate: "Edit", min_role: 1, popup: "Vertretung bearbeiten", configuration: editConfig(L.above(
    L.row("Vertretene Person", L.field("vertretene_person", "select")), L.row("Vertretung durch", L.field("vertreter", "select")), editRow("Von", "gueltig_ab", HEUTE), editRow("Bis", "gueltig_bis", HEUTE),
    L.row("Nur Firma", L.field("firma", "select")), editRow("Nur Rolle", "rolle"), editRow("Vertretene Person abwesend", "abwesend"), editRow("Bemerkung", "bemerkung"), editRow("Aktiv", "aktiv"),
    L.hinweis("Im Zeitraum erhält die vertretende Person automatisch alle Rollen der vertretenen Person (optional nur für eine Firma bzw. Rolle) und deren offene Aufgaben. „Abwesend“: Die vertretene Person bekommt in dieser Zeit keine neuen Aufgaben; ihre offenen Aufgaben bleiben zusätzlich bestehen. Ohne „Abwesend“ arbeiten beide parallel. Nach Ablauf werden die erzeugten Zuordnungen entfernt. Sichtbarkeit wirkt ab der nächsten Anmeldung."),
    knoepfe(true)), NACH("einrichtung")) },
  // Freigaberegeln
  { name: "freigaberegel_liste", table: "freigaberegel", viewtemplate: "List", min_role: ALLE, ersetzen_sig: SIG.freigaberegel_liste, configuration: einheitlicheListe({
    daten: [col("Firma", L.join("firma.kuerzel")), col("Global", L.field("alle_firmen", "show"), MITTE), col("Bezeichnung", L.field("bezeichnung"), { breite: 140 }), col("ab", L.field("betrag_von", "invoicedesk_betrag"), RECHTS), col("bis", L.field("betrag_bis", "invoicedesk_betrag"), RECHTS),
      col("Sachprüfung", L.field("sachpruefung", "show"), { ausr: "Center", breite: 120 }), col("Stufen", L.field("freigabestufen"), MITTE), col("Vier Augen", L.field("vier_augen", "show"), MITTE)],
    aktiv: "aktiv", bearbeiten: "freigaberegel_bearbeiten", neu: { view: "freigaberegel_bearbeiten", label: "Neue Regel" } }) },
  { name: "freigaberegel_bearbeiten", table: "freigaberegel", viewtemplate: "Edit", min_role: 1, popup: "Freigaberegel bearbeiten", ersetzen_sig: SIG.freigaberegel_bearbeiten, configuration: editConfig(L.above(
    L.row("Firma", L.field("firma", "select")), editRow("Für alle Firmen", "alle_firmen"), REGEL_HINWEIS, editRow("Bezeichnung", "bezeichnung"), editRow("Betrag ab", "betrag_von", BE), editRow("Betrag bis", "betrag_bis", BE), editRow("Sachprüfung", "sachpruefung"),
    editRow("Freigabestufen", "freigabestufen"), editRow("Vier-Augen-Prinzip", "vier_augen"), editRow("Aktiv", "aktiv"), knoepfe()), NACH("stammdaten")) },
  // Postfaecher
  { name: "postfach_liste", table: "postfach", viewtemplate: "List", min_role: 1, ersetzen_sig: SIG.postfach_liste, configuration: einheitlicheListe({
    daten: [col("Bezeichnung", L.field("bezeichnung")), col("Firma", L.join("firma.kuerzel")), col("Benutzer", L.field("benutzer")), col("Letzter Abruf / Fehler", Z(NW(L.field("letzter_abruf", "show")), L.field("letzter_fehler")))],
    aktionen: [L.action("imap_verbindung_testen", { label: "Testen", style: "btn-outline-secondary" }), L.action("imap_konto_abrufen", { label: "Jetzt abrufen", style: "btn-outline-primary", configuration: "IMAPCFG" })],
    aktiv: "aktiv", bearbeiten: "postfach_bearbeiten", neu: { view: "postfach_bearbeiten", label: "Neues Postfach" } }) },
  { name: "postfach_bearbeiten", table: "postfach", viewtemplate: "Edit", min_role: 1, popup: "Postfach bearbeiten", configuration: editConfig(L.above(
    editRow("Bezeichnung", "bezeichnung"), L.row("Firma", L.field("firma", "select")), editRow("IMAP-Server", "host"), editRow("Port", "port"), editRow("TLS", "tls"), editRow("Zertifikat prüfen", "tls_pruefen"),
    editRow("Benutzer", "benutzer"), editRow("Passwort", "passwort", "imap_passwort"), editRow("Ordner", "ordner"), editRow("Danach verschieben nach", "ziel_ordner"), editRow("Abruf ab", "abruf_ab", HEUTE), editRow("Aktiv", "aktiv"),
    L.hinweis("Das Passwortfeld zeigt nur die Länge des gespeicherten Passworts; unverändert gespeichert bleibt es erhalten. Ohne Firma gilt das Postfach als Sammelpostfach; die Firma wird dann über Empfängeradresse oder E-Rechnung ermittelt."), knoepfe()), NACH("einrichtung")) },
  // Eingang
  { name: "eingang_liste", table: "eingang", viewtemplate: "List", min_role: ALLE, ersetzen_sig: SIG.eingang_liste,
    nachruesten_feld: [{ feld: "beleg.lieferant_name", nach: "firma.kuerzel", spalte: { label: LK, seg: L.join("beleg.lieferant_name", MASKE) } }], configuration: einheitlicheListe({
    daten: [col("Empfangen / Quelle", Z(NW(L.field("empfangen_am", "show")), L.field("quelle"))), col("Firma", L.join("firma.kuerzel")), col(LK, L.join("beleg.lieferant_name", MASKE)), col("Absender / Betreff", Z(L.field("absender", MASKE), L.field("betreff", MASKE))),
      col("Datei / Hinweis", Z({ ...L.field("datei", "invoicedesk_link"), textStyle: ["text-break"] }, L.field("hinweis"))), col("Status", L.field("status")), col("Beleg", NW(L.join("beleg.eingangsnummer")))],
    aktionen: [L.action("invoicedesk_eingang_verarbeiten", { label: "Erneut verarbeiten", style: "btn-outline-secondary", minRole: 1 })], state: { _order_field: "id", _descending: true, _rows_per_page: 25 } }) },
  { name: "eingang_upload", table: "eingang", viewtemplate: "Edit", min_role: ALLE,
    nachruesten_feld: [{ feld: "vertraulich", nach: "datei", element: () => L.above(L.row("Vertraulich", L.field("vertraulich", "edit")), VERTR_HINWEIS) }], configuration: editConfig(L.above(
    L.row("Empfängerfirma", L.field("firma", "select", { where: "eigene_firma == true" })), L.row("Rechnungsdatei", L.field("datei", "upload")), L.row("Vertraulich", L.field("vertraulich", "edit")), VERTR_HINWEIS,
    L.hinweis("Zulässig: XRechnung (XML), ZUGFeRD/Factur-X, PDF, Scan (PDF/Bild). Die Datei wird geprüft und als Beleg angelegt."), knoepfe(false, "Hochladen", false)),
    { destination_type: "View", view_when_done: "eingang_liste", fixed: { quelle: "Upload", status: "neu" } }) },
  // Belege
  { name: "beleg_filter", table: "beleg", viewtemplate: "Filter", min_role: ALLE, configuration: filterConfig(L.besides([
    { type: "search_bar", has_dropdown: false, show_badges: false },
    { type: "dropdown_filter", field_name: "status", neutral_label: "Alle Status", full_width: true },
    { type: "dropdown_filter", field_name: "empfaenger", neutral_label: "Alle Firmen", full_width: true },
    { type: "dropdown_filter", field_name: "zahlstatus", neutral_label: "Alle Zahlstatus", full_width: true }], [6, 2, 2, 2])) },
  { name: "beleg_liste", table: "beleg", viewtemplate: "List", min_role: ALLE, ersetzen_sig: SIG.beleg_liste, texte_ersetzen: [["Lieferant / Rechnungsnr.", "Lieferant/Kreditor / Rechnungsnr."], ["", " "]],
    nachruesten_feld: [{ feld: "vertraulich", nach: "lieferant.name", spalte: { label: " ", seg: L.field("vertraulich", "invoicedesk_kennung") } }], configuration: einheitlicheListe({
    daten: [col("Eingangsnr.", NW(L.field("eingangsnummer"))), col("Firma", L.join("empfaenger.kuerzel")), col("Lieferant/Kreditor / Rechnungsnr.", Z(L.join("lieferant.name"), L.field("rechnungsnr"))),
      col(" ", L.field("vertraulich", "invoicedesk_kennung")), col("Datum", NW(L.field("rechnungsdatum", TAG))), col("Brutto", NW(L.field("brutto", "invoicedesk_betrag")), RECHTS), col("Status / Zahlung", Z(L.field("status"), L.field("zahlstatus"))), col("Ablage", L.field("ablage_status"))],
    oeffnen: { view: "Own:beleg_akte", label: "Öffnen", popup: true }, state: { _order_field: "id", _descending: true } }) },
  { name: "position_liste", table: "beleg_position", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Pos.", L.field("pos_nr")), col("Bezeichnung", L.field("bezeichnung")), col("Menge", L.field("menge", "invoicedesk_zahl")), col("Einheit", L.field("einheit")), col("Einzelpreis", L.field("einzelpreis", "invoicedesk_preis")),
    col("Netto", L.field("netto", "invoicedesk_betrag")), col("USt %", L.field("ust_satz", "invoicedesk_zahl"))], { _order_field: "id" }) },
  { name: "aufgabe_liste_beleg", table: "aufgabe", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Art", L.field("art")), col("Stufe", L.field("stufe")), col("Person", L.join("bearbeiter.anzeige")), col("Status", L.field("status")), col("Entscheidung", L.field("entscheidung")),
    col("Kommentar", L.field("kommentar")), col("Erledigt", L.field("erledigt_am", "show"))], { _order_field: "id" }) },
  { name: "protokoll_liste_beleg", table: "beleg_protokoll", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Zeit", L.field("zeit", "show")), col("Person", L.join("benutzer.anzeige")), col("Ereignis", L.field("ereignis")), col("Details", L.field("details"))], { _order_field: "id" }) },
  { name: "anlage_liste_beleg", table: "eingang", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Datei", L.field("datei", "invoicedesk_link")), col("Status", L.field("status")), col("Hinweis", L.field("hinweis")), col("Ablagepfad", L.field("ablage_pfad"))], { _order_field: "id" }) },
  // Belegakte (Popup 80 %): oben die Schaltflächen, darunter Belegdaten | Dokument, danach die Abschnitte als Karten
  { name: "beleg_akte", table: "beleg", viewtemplate: "Show", min_role: ALLE, popup: "Beleg", popup_breite: 80, popup_neu: true, texte_ersetzen: [["Lieferant", LK]],
    nachruesten_feld: [{ feld: "lieferant.kreditornr", nach: "lieferant.name", element: () => L.row("Kreditorennr.", L.join("lieferant.kreditornr", "show"), AW) },
      { feld: "vertraulich", nach: "eingangsnummer", element: () => L.row("Vertraulich", L.field("vertraulich", "invoicedesk_janein"), AW) }],
    nachruesten_aktion: [{ nach: "invoicedesk_ablage_abgleichen", element: DUP_LOESCHEN() }], configuration: showConfig(L.above(
    L.container(L.above(
      L.link("Own:beleg_bearbeiten", "Daten bearbeiten", { style: "btn btn-primary btn-sm", popup: true }), L.link("Own:beleg_zahlung", "Zahlung erfassen", { popup: true }),
      L.action("invoicedesk_pruefen", { label: "Prüfung erneut starten", style: "btn-outline-primary" }),
      L.action("invoicedesk_ablage_abgleichen", { label: "Ablage abgleichen", style: "btn-outline-secondary" }),
      DUP_LOESCHEN()), {}, "d-flex flex-wrap gap-2 align-items-center pb-3 mb-1 border-bottom"),
    L.besides([
      L.above(
        L.karte("Beleg", L.above(
          akteRow("Eingangsnummer", "eingangsnummer"), akteRow("Vertraulich", "vertraulich", "invoicedesk_janein"), L.row("Empfängerfirma", L.join("empfaenger.name"), AW), L.row(LK, L.join("lieferant.name"), AW),
          L.row("Kreditorennr.", L.join("lieferant.kreditornr", "show"), AW), akteRow("Belegart", "belegart"),
          akteRow("Rechnungsnummer", "rechnungsnr"), akteRow("Rechnungsdatum", "rechnungsdatum", TAG), akteRow("Fällig am", "faellig_am", TAG), akteRow("Format", "format"))),
        L.karte("Beträge und Zahlung", L.above(
          akteRow("Netto", "netto", "invoicedesk_betrag"), akteRow("Steuer", "steuer", "invoicedesk_betrag"), akteRow("Brutto", "brutto", "invoicedesk_betrag"), akteRow("Zahlbetrag", "zahlbetrag", "invoicedesk_betrag"),
          akteRow("Zahlungsart", "zahlungsart"), akteRow("IBAN", "iban"), akteRow("Zahlstatus", "zahlstatus"), akteRow("Bezahlt am", "bezahlt_am", TAG)))),
      L.above(
        L.karte("Dokument", L.above(L.field("datei", "invoicedesk_vorschau"), L.container(L.field("xml_datei", "invoicedesk_link"), {}, "mt-2"))),
        L.karte("Status und Ablage", L.above(
          akteRow("Status", "status"), akteRow("Freigabestufe", "stufe"), L.row("Klärungsgründe", { ...L.field("klaergruende"), textStyle: ["text-break"] }, AW), L.row("Ablage", { ...L.field("ablage_pfad"), textStyle: ["text-break"] }, AW), L.row("Ablagefehler", { ...L.field("ablage_fehler"), textStyle: ["text-break"] }, AW))))], [6, 6]),
    L.karte("Erkannte Rechnungsdaten (Lesefassung)", L.field("xml_daten", "erechnung_lesefassung")),
    L.karte("Positionen", L.embed("ChildList:position_liste.beleg_position.beleg")),
    L.karte("Aufgaben", L.embed("ChildList:aufgabe_liste_beleg.aufgabe.beleg")),
    L.karte("Anlagen", L.embed("ChildList:anlage_liste_beleg.eingang.beleg")),
    L.karte("Verlauf", L.embed("ChildList:protokoll_liste_beleg.beleg_protokoll.beleg")))) },
  // Bearbeiten: links die Belegdaten, rechts weiterhin das Dokument (wie in der Akte)
  { name: "beleg_bearbeiten", table: "beleg", viewtemplate: "Edit", min_role: ALLE, popup: "Beleg bearbeiten", popup_breite: 80, popup_neu: true, texte_ersetzen: [["Lieferant", LK]],
    nachruesten_feld: [{ feld: "vertraulich", nach: "lieferant", element: () => L.above(L.row("Vertraulich", L.field("vertraulich", "edit"), AW), { ...VERTR_HINWEIS, widths: AW }) }],
    // 2.3.0: Lesefassung aus dem Bearbeiten-Formular entfernen (nur die vom Plugin angelegte Karte)
    entfernen_feld: [{ field_name: "xml_daten", fieldview: "erechnung_lesefassung" }],
    // Layout des Plugins bis 2.1.0 (Feldreihenfolge): unverändert übernommene Ansichten werden auf das neue Layout umgestellt
    ersetzen_wenn: ["empfaenger", "lieferant", "belegart", "rechnungsnr", "rechnungsdatum", "faellig_am", "netto", "steuer", "brutto", "zahlbetrag", "zahlungsart", "iban", "bic", "verwendungszweck", "kommentar"],
    configuration: editConfig(L.besides([
      L.above(
        L.karte("Belegdaten", L.above(
        L.row("Eingangsnummer", L.field("eingangsnummer", "as_text"), AW), L.row("Status", L.field("status", "as_text"), AW), L.row("Klärungsgründe", L.field("klaergruende", "as_text"), AW),
        L.row("Empfängerfirma", L.field("empfaenger", "select"), AW), L.row(LK, L.field("lieferant", "select"), AW), L.row("Vertraulich", L.field("vertraulich", "edit"), AW), { ...VERTR_HINWEIS, widths: AW }, L.row("Belegart", L.field("belegart", "edit"), AW),
        L.row("Rechnungsnummer", L.field("rechnungsnr", "edit"), AW), L.row("Rechnungsdatum", L.field("rechnungsdatum", HEUTE), AW), L.row("Fällig am", L.field("faellig_am", DAT), AW),
        L.row("Netto", L.field("netto", BE), AW), L.row("Steuer", L.field("steuer", BE), AW), L.row("Brutto", L.field("brutto", BE), AW), L.row("Zahlbetrag", L.field("zahlbetrag", BE), AW),
        L.row("Zahlungsart", L.field("zahlungsart", "edit"), AW), L.row("IBAN", L.field("iban", "edit"), AW), L.row("BIC", L.field("bic", "edit"), AW),
        L.row("Verwendungszweck", L.field("verwendungszweck", "edit"), AW), L.row("Kommentar", L.field("kommentar", "textarea"), AW))),
        L.hinweis("Änderungen sind in Klärung und Sachprüfung möglich und starten die Prüfung neu. Wer Daten ändert, ist von der Freigabe ausgeschlossen (Vier-Augen-Prinzip)."),
        knoepfe(false, "Speichern", ZUR_AKTE_LINK())),
      // Dokument bleibt beim Scrollen sichtbar (die Lesefassung steht nur in der Akte)
      L.container(L.karte("Dokument", L.above(L.field("datei", "invoicedesk_vorschau"), L.container(L.field("xml_datei", "invoicedesk_link"), {}, "mt-2"))),
        { position: "sticky", top: "0.5rem", "max-height": "98vh", "overflow-y": "auto" })], [6, 6]), ZUR_AKTE) },
  { name: "beleg_zahlung", table: "beleg", viewtemplate: "Edit", min_role: ALLE, popup: "Zahlung erfassen", configuration: editConfig(L.above(
    L.row("Zahlstatus", L.field("zahlstatus", "edit")), editRow("Bezahlt am", "bezahlt_am", HEUTE),
    L.hinweis("Nur für Personen mit Rolle Zahlung: Zahlstatus „manuell bezahlt“ mit Zahlungsdatum setzt den Beleg auf Bezahlt (z. B. Lastschrift, bereits bezahlt)."), knoepfe(false, "Speichern", ZUR_AKTE_LINK())), ZUR_AKTE) },
  // Aufgaben
  // 2.9.1: Spaltenfolge Beleg/Firma, Lieferant/Kreditor, Rechnungsnr., Brutto, Art/Stufe, Seit (unveränderte Ansichten der Vorversion werden umgestellt)
  { name: "aufgabe_meine", table: "aufgabe", viewtemplate: "List", min_role: ALLE, ersetzen_sig: SIG.aufgabe_meine,
    ersetzen_spalten: [["Art / Stufe", "Beleg / Firma", "Rechnungsnr.", "Brutto", "Vertretung für", "Seit", "", ""]], configuration: einheitlicheListe({
    daten: [col("Beleg / Firma", Z(NW(L.join("beleg.eingangsnummer")), L.join("firma.kuerzel"))), col(LK, L.join("beleg.lieferant_name", MASKE)), col("Rechnungsnr.", L.join("beleg.rechnungsnr")),
      col("Brutto", NW(L.join("beleg.brutto", "invoicedesk_betrag")), RECHTS), col("Art / Stufe", Z(L.field("art"), L.field("stufe"))), col("Seit", NW(L.field("angelegt_am", "show"))), col("Vertretung für", L.join("vertretung_fuer.anzeige")),
      col("", L.link("ParentShow:beleg_akte.beleg.beleg", "Beleg", { cls: "w-100", popup: true }), { breite: 120 })],
    oeffnen: { view: "Own:aufgabe_entscheiden", label: "Entscheiden", style: "btn btn-primary btn-sm", popup: true }, state: { _order_field: "id", include_fml: "bearbeiter === user.id && status === \"offen\"" } }) },
  { name: "aufgabe_entscheiden", table: "aufgabe", viewtemplate: "Edit", min_role: ALLE, popup: "Aufgabe entscheiden", texte_ersetzen: [["Lieferant", LK]], ersetzen_join: [{ von: "beleg.lieferant.name", nach: "beleg.lieferant_name" }], configuration: editConfig(L.above(
    L.karte("Aufgabe und Beleg", L.above(L.row("Aufgabe", L.field("art", "as_text")), L.row("Stufe", L.field("stufe", "show")), L.row("Beleg", L.join("beleg.eingangsnummer")), L.row(LK, L.join("beleg.lieferant_name")),
    L.row("Rechnungsnummer", L.join("beleg.rechnungsnr")), L.row("Brutto", L.join("beleg.brutto", "invoicedesk_betrag")), L.row("Klärungsgründe", L.join("beleg.klaergruende")))),
    L.karte("Entscheidung", L.above(L.row("Entscheidung", L.field("entscheidung", "edit")), L.row("Kommentar", L.field("kommentar", "textarea")))),
    L.hinweis("Klärung: „Erneut prüfen“ nach Korrektur der Daten oder „Ablehnen“. Sachprüfung/Freigabe: „Freigeben“, „Zurückgeben“ (Begründung) oder „Ablehnen“ (Begründung)."), knoepfe(false, "Entscheidung speichern")),
    { destination_type: "View", view_when_done: "aufgabe_meine" }) },
];

// ---------- Seiten ----------
const TESTDATEN_ALT = "Löscht alle Bewegungsdaten (Eingänge, Belege mit Positionen, Aufgaben, Verlauf, Hibiscus-Aufträge und -Läufe) samt der zugehörigen Dateien in Saltcorn und auf der SMB-Ablage. Firmen, Personen, Rollen, Vertretungen, Freigaberegeln, Lieferanten, Postfächer und Hibiscus-Konten bleiben erhalten. Die Eingangsnummern beginnen wieder bei 00001. Nur für Administratoren; nicht rückgängig zu machen.";
const TESTDATEN_272 = "Löscht alle Bewegungsdaten (Eingänge, Belege mit Positionen, Aufgaben, Verlauf, Hibiscus-Aufträge und -Läufe) samt der zugehörigen Dateien in Saltcorn und auf der SMB-Ablage sowie alle Lieferanten. Erhalten bleiben nur Einrichtung und Konfiguration: Firmen, Personen, Rollen, Vertretungen, Freigaberegeln, Postfächer (mit Abrufstand), Hibiscus-Konten und -Berechtigungen, Benutzer und Moduleinstellungen. Die Eingangsnummern beginnen wieder bei 00001. Nur für Administratoren; nicht rückgängig zu machen.";
const TESTDATEN_280 = "Löscht alle Bewegungsdaten (Eingänge, Belege mit Positionen, Aufgaben, Verlauf, Hibiscus-Aufträge und -Läufe) samt der zugehörigen Dateien in Saltcorn und auf der SMB-Ablage sowie alle Lieferanten. Erhalten bleiben nur Einrichtung und Konfiguration: Firmen, Personen, Rollen, Vertretungen, Freigaberegeln, Postfächer (mit Abrufstand), Hibiscus-Konten und -Berechtigungen, Benutzer und Moduleinstellungen. Die Eingangsnummern beginnen wieder bei ER-JJ-0001. Nur für Administratoren; nicht rückgängig zu machen.";
const TESTDATEN_TEXT = "Löscht alle Bewegungsdaten (Eingänge, Belege mit Positionen, Aufgaben, Verlauf, Hibiscus-Aufträge und -Läufe) samt der zugehörigen Dateien in Saltcorn und auf der SMB-Ablage sowie alle Lieferanten und setzt den Abrufstand der Postfächer zurück. Erhalten bleiben nur Einrichtung und Konfiguration: Firmen, Personen, Rollen, Vertretungen, Freigaberegeln, Postfächer, Hibiscus-Konten und -Berechtigungen, Benutzer und Moduleinstellungen. Vorher „Abruf ab“ im Postfach auf den Start des Echtbetriebs setzen, sonst werden auch die Testmails erneut abgerufen. Die Eingangsnummern beginnen wieder bei ER-JJ-0001. Nur für Administratoren; nicht rückgängig zu machen.";
const ABRUF_KARTE = L.karte("Abrufstand der Postfächer", L.erklaerung(
  "Jedes Postfach merkt sich die zuletzt abgerufene Nachricht (UID) und liest danach nur neuere Nachrichten. „Abrufstand zurücksetzen“ löscht diese Marke für alle Postfächer: der nächste Abruf liest den Ordner wieder ab dem Tag „Abruf ab“. Bereits übernommene Nachrichten werden übersprungen. Nachrichten, die nach dem Abruf in einen Zielordner verschoben wurden, liegen nicht mehr im Abrufordner.",
  [L.action("invoicedesk_abrufstand_zuruecksetzen", { label: "Abrufstand zurücksetzen", style: "btn-outline-warning", confirm: true, minRole: 1 })], [8, 4]));
const TESTDATEN_KARTE = L.karte("Testphase beenden", L.erklaerung(
  TESTDATEN_TEXT,
  [L.action("invoicedesk_testdaten_zuruecksetzen", { label: "Testdaten zurücksetzen", style: "btn-outline-danger", confirm: true, minRole: 1 })], [8, 4]));
const STAMM_TEXT = "Lieferanten/Kreditoren mit Kreditorennummer und Bankverbindung – Suche nach Name, Kürzel, USt-IdNr. oder IBAN, „Belege“ zeigt alle Rechnungen des Lieferanten – sowie die Freigaberegeln je Firma.";
// Seiten: Abschnitte als Karten; Erläuterung und Schaltflächen in Spalten (Columns + Container) mit Abstand
const pages = [
  { name: "rechnungseingang", title: "Rechnungseingang", min_role: ALLE, layout: L.above(
    L.seitenkopf("Rechnungseingang", "Eigene Aufgaben, Upload als Rückfallebene und die zuletzt eingegangenen Dateien."),
    L.karte("Meine Aufgaben", L.embed("aufgabe_meine")),
    L.zeile([L.karte("Rechnung hochladen", L.embed("eingang_upload")),
      L.karte("Hinweis", L.container(L.above(L.text("Rechnungen gehen primär per E-Mail an die Rechnungsadresse der jeweiligen Firma ein."), L.br(), L.br(),
        L.text("Der Upload ist die Rückfallebene, z. B. für Rechnungen per Post (Scan) oder aus Portalen.")), {}, "text-muted"))], [8, 4]),
    L.karte("Letzte Eingänge", L.embed("eingang_liste"))) },
  { name: "belege", title: "Belege", min_role: ALLE, layout: L.above(
    L.seitenkopf("Belege", "Alle Eingangsrechnungen mit Status, Zahlung und Ablage – „Öffnen“ zeigt die Belegakte."),
    L.karte("Alle Belege", L.above(L.embed("beleg_filter"), L.container(L.embed("beleg_liste"), {}, "mt-3")))) },
  { name: "stammdaten", title: "Stammdaten", min_role: ALLE,
    nachruesten: [{ view: "lieferant_filter", vor: "lieferant_liste", inKarte: true, element: () => L.container(L.embed("lieferant_filter"), {}, "mb-3") }],
    texte_ersetzen: [["Lieferanten mit Bankverbindung und die Freigaberegeln je Firma.", STAMM_TEXT], ["Lieferanten", "Lieferanten/Kreditoren"]],
    layout: L.above(L.seitenkopf("Stammdaten", STAMM_TEXT),
      L.karte("Lieferanten/Kreditoren", L.above(L.container(L.embed("lieferant_filter"), {}, "mb-3"), L.embed("lieferant_liste"))), L.karte("Freigaberegeln", L.embed("freigaberegel_liste"))) },
  { name: "einrichtung", title: "InvoiceDesk-Einrichtung", min_role: 1, nachruesten: [{ view: "person_liste", vor: "firmenrolle_liste", element: () => L.karte("Personen", L.embed("person_liste")) },
    { view: "vertretung_liste", vor: "postfach_liste", element: () => L.karte("Vertretungen", L.embed("vertretung_liste")) },
    { aktion: "invoicedesk_abrufstand_zuruecksetzen", vor: "invoicedesk_testdaten_zuruecksetzen", element: () => ABRUF_KARTE },
    { aktion: "invoicedesk_testdaten_zuruecksetzen", element: () => TESTDATEN_KARTE }], texte_ersetzen: [[TESTDATEN_ALT, TESTDATEN_TEXT], [TESTDATEN_272, TESTDATEN_TEXT], [TESTDATEN_280, TESTDATEN_TEXT]], layout: L.above(
    L.seitenkopf("InvoiceDesk-Einrichtung", "Struktur und Verbindungen, Firmen, Personen mit Rollen, Vertretungen und Postfächer."),
    L.karte("Struktur und Verbindungen", L.erklaerung(L.above(
      L.text("Die Einrichtung ergänzt fehlende Tabellen, Felder, Ansichten, Seiten, Trigger und Menüeinträge. Vorhandene (auch angepasste) Objekte bleiben unverändert."), L.br(), L.br(),
      L.text("Der SMB-Test prüft Freigabe, Zugangsdaten und Schreibrecht der Ablage. Die Wartung (sonst stündlich) passt offene Aufgaben an Rollen und Vertretungen an und holt liegengebliebene Eingänge und Ablagen nach.")), [
      L.action("invoicedesk_einrichten", { label: "Einrichtung prüfen und ergänzen", style: "btn-primary", minRole: 1 }),
      L.action("smb_verbindung_testen", { label: "SMB-Ablage testen", style: "btn-outline-secondary", minRole: 1 }),
      L.action("invoicedesk_wartung", { label: "Wartung jetzt ausführen", style: "btn-outline-secondary", minRole: 1 })], [8, 4])),
    L.karte("Firmen", L.embed("firma_liste")), L.karte("Personen", L.embed("person_liste")), L.karte("Personen, Firmen und Rollen", L.embed("firmenrolle_liste")), L.karte("Vertretungen", L.embed("vertretung_liste")),
    L.karte("Postfächer (IMAP)", L.embed("postfach_liste")), ABRUF_KARTE, TESTDATEN_KARTE) },
];

// ---------- Trigger ----------
const IMAP = { konten_tabelle: "postfach", ziel_tabelle: "eingang", datei_feld: "datei", konto_feld: "postfach", schluessel_feld: "mail_schluessel", teil_feld: "teil_nr",
  zuordnung: "quelle=text:E-Mail\nstatus=text:neu\nfirma=konto.firma\nabsender=absender\nbetreff=betreff\nempfangen_am=empfangen_am\nmessage_id=message_id\nadressen=adressen\ndateiname=dateiname\nmime=mime\ngroesse=groesse\nsha256=sha256",
  datei_ordner: "/invoicedesk/eingang/{jahr}/{monat}", datei_rolle: 1, limit: 50 };
const triggers = [
  { name: "InvoiceDesk Postfächer abrufen", action: "imap_abrufen", when_trigger: "Often", configuration: IMAP, description: "Ruft alle aktiven Postfächer ab (saltcorn-imap)" },
  { name: "InvoiceDesk Postfach Passwort schützen", action: "imap_passwort_schuetzen", table: "postfach", when_trigger: "Validate", configuration: { feld: "passwort" } },
  { name: "InvoiceDesk Eingang prüfen", action: "invoicedesk_eingang_validieren", table: "eingang", when_trigger: "Validate", configuration: {} },
  { name: "InvoiceDesk Eingang verarbeiten", action: "invoicedesk_eingang_verarbeiten", table: "eingang", when_trigger: "Insert", configuration: {} },
  { name: "InvoiceDesk Beleg schützen", action: "invoicedesk_beleg_validieren", table: "beleg", when_trigger: "Validate", configuration: {} },
  { name: "InvoiceDesk Beleg geändert", action: "invoicedesk_beleg_aktualisiert", table: "beleg", when_trigger: "Update", configuration: {} },
  { name: "InvoiceDesk Entscheidung prüfen", action: "invoicedesk_entscheidung_pruefen", table: "aufgabe", when_trigger: "Validate", configuration: {} },
  { name: "InvoiceDesk Entscheidung ausführen", action: "invoicedesk_entscheidung_ausfuehren", table: "aufgabe", when_trigger: "Update", configuration: {} },
  { name: "InvoiceDesk Person prüfen", action: "invoicedesk_person_validieren", table: "users", when_trigger: "Validate", configuration: {} },
  { name: "InvoiceDesk Lieferant prüfen", action: "invoicedesk_lieferant_validieren", table: "lieferant", when_trigger: "Validate", configuration: {} },
  // Schreibschutz (Saltcorn: eine Eigentümerformel für Lesen UND Schreiben – Ändern/Löschen hier zusätzlich begrenzt)
  { name: "InvoiceDesk Freigaberegel schützen", action: "invoicedesk_schreibschutz", table: "freigaberegel", when_trigger: "Validate", configuration: { regel: "admin" } },
  { name: "InvoiceDesk Freigaberegel Löschen schützen", action: "invoicedesk_schreibschutz", table: "freigaberegel", when_trigger: "Delete", configuration: { regel: "admin", loeschen: true } },
  { name: "InvoiceDesk Verlauf schützen", action: "invoicedesk_schreibschutz", table: "beleg_protokoll", when_trigger: "Validate", configuration: { regel: "admin" } },
  { name: "InvoiceDesk Verlauf Löschen schützen", action: "invoicedesk_schreibschutz", table: "beleg_protokoll", when_trigger: "Delete", configuration: { regel: "admin", loeschen: true } },
  { name: "InvoiceDesk Positionen schützen", action: "invoicedesk_schreibschutz", table: "beleg_position", when_trigger: "Validate", configuration: { regel: "admin" } },
  { name: "InvoiceDesk Positionen Löschen schützen", action: "invoicedesk_schreibschutz", table: "beleg_position", when_trigger: "Delete", configuration: { regel: "admin", loeschen: true } },
  { name: "InvoiceDesk Aufgaben Löschen schützen", action: "invoicedesk_schreibschutz", table: "aufgabe", when_trigger: "Delete", configuration: { regel: "admin", loeschen: true } },
  { name: "InvoiceDesk Eingang Löschen schützen", action: "invoicedesk_schreibschutz", table: "eingang", when_trigger: "Delete", configuration: { regel: "admin", loeschen: true } },
  { name: "InvoiceDesk Beleg Löschen schützen", action: "invoicedesk_schreibschutz", table: "beleg", when_trigger: "Delete", configuration: { regel: "admin", loeschen: true } },
  { name: "InvoiceDesk Lieferant Löschen schützen", action: "invoicedesk_schreibschutz", table: "lieferant", when_trigger: "Delete", configuration: { regel: "stammdaten", loeschen: true } },
  { name: "InvoiceDesk Wartung", action: "invoicedesk_wartung", when_trigger: "Hourly", configuration: {} },
  { name: "InvoiceDesk Vertretung angelegt", action: "invoicedesk_vertretung_abgleichen", table: "vertretung", when_trigger: "Insert", configuration: {} },
  { name: "InvoiceDesk Vertretung geändert", action: "invoicedesk_vertretung_abgleichen", table: "vertretung", when_trigger: "Update", configuration: {} },
  { name: "InvoiceDesk Vertretung gelöscht", action: "invoicedesk_vertretung_abgleichen", table: "vertretung", when_trigger: "Delete", configuration: { loeschen: true } },
  { name: "InvoiceDesk Zahlung an Hibiscus", action: "hibiscus_auftrag_vormerken", table: "beleg", when_trigger: "Update", description: "Freigegebene Überweisungen als Hibiscus-Auftrag vormerken (saltcorn-hibiscus)",
    configuration: { bedingung: `status === "Freigegeben" && zahlungsart === "Überweisung" && belegart !== "Gutschrift" && zahlstatus === "offen"`, konto: "empfaenger.kuerzel", name: "lieferant.kontoinhaber || lieferant.name",
      iban: "iban", bic: "bic", betrag: "zahlbetrag", zweck: "rechnungsnr + \" \" + eingangsnummer", termin: "faellig_am", referenz: "eingangsnummer", status_feld: "zahlstatus", datum_feld: "bezahlt_am" } },
];

const menu = [{ label: "Rechnungen", type: "Header", min_role: ALLE, location: "Standard", subitems: [
  { label: "Rechnungseingang", type: "Page", pagename: "rechnungseingang", min_role: ALLE },
  { label: "Belege", type: "Page", pagename: "belege", min_role: ALLE },
  { label: "Stammdaten", type: "Page", pagename: "stammdaten", min_role: ALLE },
  { label: "Einrichtung", type: "Page", pagename: "einrichtung", min_role: 1 }] }];

// IMAP-Konfiguration in Schaltflaeche "Jetzt abrufen" einsetzen
for (const v of views) if (v.name === "postfach_liste") {
  const fix = (o) => { if (o && typeof o === "object") for (const k of Object.keys(o)) { if (o[k] === "IMAPCFG") o[k] = IMAP; else fix(o[k]); } };
  fix(v.configuration);
}
// Unveränderte Plugin-Formulare, -Akten und -Seiten früherer Versionen (Fingerabdruck) auf das neue Layout umstellen
for (const v of views) if (LAY.views[v.name]) v.ersetzen_layout = LAY.views[v.name];
for (const p of pages) if (LAY.pages[p.name]) p.ersetzen_layout = LAY.pages[p.name];
module.exports = { spec: { tables, rows, views, pages, triggers, menu }, IMAP, FIRMA, ROLLEN };
