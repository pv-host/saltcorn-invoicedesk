"use strict";
// Native Saltcorn-Struktur von InvoiceDesk: Tabellen, Ansichten, Seiten, Trigger, Menue.
// Wird nur ergaenzt (fehlende Objekte), nie ueberschrieben – alle Objekte sind danach in Saltcorn frei anpassbar.
const { L, listConfig, showConfig, editConfig, filterConfig } = require("./aufbau");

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
    fields: [S("name", "Name", { required: true }), S("kuerzel", "Kürzel", { is_unique: true, description: "erscheint im Dateinamen" }), S("ust_id", "USt-IdNr."), S("steuernummer", "Steuernummer"),
      S("anschrift", "Anschrift"), S("email", "E-Mail"), S("kontoinhaber", "Kontoinhaber"), S("iban", "IBAN"), S("bic", "BIC"),
      opt("iban_status", "IBAN-Status", "ungeprüft,bestätigt,gesperrt", { default: "ungeprüft" }), K("iban_geaendert_von", "IBAN geändert von", "users"),
      K("iban_geprueft_von", "IBAN bestätigt von", "users"), D("iban_geprueft_am", "IBAN bestätigt am", false), S("iban_nachweis", "Nachweis der IBAN-Prüfung"), B("aktiv", "Aktiv", { default: true })] },
  { name: "firmenrolle", description: "Zuordnung Person ↔ Firma mit Rolle (Benutzergruppe). Änderungen wirken für Sichtbarkeit nach erneuter Anmeldung.", min_role_read: 1, min_role_write: 1, is_user_group: true,
    fields: [K("benutzer", "Person", "users", { required: true }), K("firma", "Firma", "firma", { required: true }),
      B("alle_firmen", "Für alle Firmen", { default: false, description: "Rolle gilt für jede Firma (auch künftig angelegte und ZENTRAL). Als Firma die Hauptfirma oder ZENTRAL wählen." }),
      opt("rolle", "Rolle", "Erfassung,Sachprüfung,Freigabe,Zahlung,Stammdaten,Lesen", { required: true }), K("vertretung_fuer", "Vertretung für", "users"),
      D("gueltig_ab", "Gültig ab"), D("gueltig_bis", "Gültig bis"), S("bemerkung", "Bemerkung"), B("aktiv", "Aktiv", { default: true })] },
  { name: "freigaberegel", description: "Freigabeweg je Firma und Betragsbereich", min_role_read: ALLE, alt: { min_role_read: 80 }, min_role_write: 1, ...FIRMA("firma"),
    fields: [K("firma", "Firma", "firma", { required: true }), S("bezeichnung", "Bezeichnung"), F("betrag_von", "Betrag ab (brutto)"), F("betrag_bis", "Betrag bis (brutto)"),
      B("sachpruefung", "Sachprüfung", { default: true }), I("freigabestufen", "Freigabestufen", { default: 1, attributes: { min: 0, max: 5 } }), B("vier_augen", "Vier-Augen-Prinzip", { default: true }), B("aktiv", "Aktiv", { default: true })] },
  { name: "postfach", description: "IMAP-Postfächer für den Rechnungseingang (Abruf über saltcorn-imap)", min_role_read: 1, min_role_write: 1,
    fields: [S("bezeichnung", "Bezeichnung", { required: true }), K("firma", "Firma (leer = Sammelpostfach)", "firma"), S("host", "IMAP-Server"), I("port", "Port", { default: 993 }),
      B("tls", "TLS", { default: true }), B("tls_pruefen", "Zertifikat prüfen", { default: true }), S("benutzer", "Benutzer"), S("passwort", "Passwort", { description: "wird verschlüsselt gespeichert" }),
      S("ordner", "Ordner", { default: "INBOX" }), S("ziel_ordner", "Nach Abruf verschieben nach"), D("abruf_ab", "Abruf ab"), B("aktiv", "Aktiv", { default: true }),
      S("uidvalidity", "UIDVALIDITY"), I("letzte_uid", "Letzte UID"), D("letzter_abruf", "Letzter Abruf", false), S("letzter_fehler", "Letzter Fehler")] },
  { name: "eingang", description: "Jede eingegangene Datei (E-Mail-Anhang oder Upload)", min_role_read: 1, min_role_write: 1, ...FIRMA("firma"),
    fields: [opt("quelle", "Quelle", "E-Mail,Upload", { default: "Upload" }), K("postfach", "Postfach", "postfach"), K("firma", "Firma", "firma"), S("mail_schluessel", "Nachrichtenschlüssel"), I("teil_nr", "Teil"),
      S("message_id", "Message-ID"), S("absender", "Absender"), S("adressen", "Empfängeradressen"), S("betreff", "Betreff"), D("empfangen_am", "Empfangen am", false),
      S("dateiname", "Dateiname"), FILE("datei", "Datei"), S("mime", "Dateityp"), I("groesse", "Größe"), S("sha256", "Prüfsumme"),
      opt("status", "Status", "neu,verarbeitet,Anlage,Duplikat,kein Beleg,Fehler", { default: "neu" }), S("hinweis", "Hinweis"), K("beleg", "Beleg", "beleg"), K("erfasst_von", "Erfasst von", "users"), S("ablage_pfad", "Ablagepfad")] },
  { name: "beleg", description: "Eingangsrechnung mit Prüf-/Freigabestatus (versioniert)", min_role_read: 1, min_role_write: 1, versioned: true, ...FIRMA("empfaenger"),
    fields: [S("eingangsnummer", "Eingangsnummer", { is_unique: true }), K("eingang", "Eingang", "eingang"), K("empfaenger", "Empfängerfirma", "firma"), K("lieferant", "Lieferant", "lieferant"),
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
      S("lieferant_name", "Lieferantenname", { calculated: true, stored: true, expression: "invoicedesk_lieferant(lieferant)" })] },
  { name: "beleg_position", description: "Rechnungspositionen (aus E-Rechnung oder manuell)", min_role_read: 1, min_role_write: 1, ...FIRMA("firma"),
    fields: [K("beleg", "Beleg", "beleg", { required: true }), K("firma", "Firma", "firma"), S("pos_nr", "Pos."), S("bezeichnung", "Bezeichnung"), F("menge", "Menge"), S("einheit", "Einheit"),
      { name: "einzelpreis", label: "Einzelpreis", type: "Float" }, F("netto", "Netto"), F("ust_satz", "USt %")] },
  { name: "aufgabe", description: "Arbeitsaufgaben je Person (Klärung, Sachprüfung, Freigabe)", min_role_read: 1, min_role_write: 1, ...FIRMA("firma"),
    fields: [K("beleg", "Beleg", "beleg", { required: true }), K("firma", "Firma", "firma"), opt("art", "Art", "Klärung,Sachprüfung,Freigabe"), I("stufe", "Stufe"), I("runde", "Prüfrunde"),
      K("bearbeiter", "Bearbeiter", "users"), K("vertretung_fuer", "Vertretung für", "users"), opt("status", "Status", "offen,erledigt,entfallen", { default: "offen" }),
      opt("entscheidung", "Entscheidung", "Freigeben,Zurückgeben,Ablehnen,Erneut prüfen"), S("kommentar", "Kommentar"), D("angelegt_am", "Angelegt am", false), D("erledigt_am", "Erledigt am", false)] },
  { name: "beleg_protokoll", description: "Verlauf je Beleg (nur vom Workflow geschrieben)", min_role_read: 1, min_role_write: 1, ...FIRMA("firma"),
    fields: [K("beleg", "Beleg", "beleg"), K("firma", "Firma", "firma"), D("zeit", "Zeit", false), K("benutzer", "Person", "users"), S("ereignis", "Ereignis"), S("details", "Details")] },
];

const rows = [{ table: "firma", match: { kuerzel: "ZENTRAL" }, values: { name: "Zentraler Eingang (ohne Zuordnung)", eigene_firma: false, besteuerung: "Bilanz", aktiv: true } }];

// ---------- Ansichten ----------
const col = (label, seg) => ({ label, seg });
const editRow = (label, f, fv = "edit") => L.row(label, L.field(f, fv));
const ALLE_HINWEIS = L.text("Für alle Firmen: Rolle einmal für die Hauptfirma bzw. ZENTRAL erteilen und den Schalter setzen – sie gilt dann für jede Firma, auch für später angelegte. Ohne Schalter gilt sie nur für die gewählte Firma (ZENTRAL: nur nicht zugeordnete Eingänge).", "small text-muted");
const showRow = (label, f, fv = "as_text") => L.row(label, L.field(f, fv));
const AW = [5, 7];
// Ziel nach dem Speichern (ohne Referer – z. B. direkt aufgerufene Ansicht – führte "Back to referer" auf /undefined)
const NACH = (page) => ({ destination_type: "Page", page_when_done: page });
const ZUR_AKTE = { destination_type: "URL formula", dest_url_formula: '"/view/beleg_akte?id=" + id' };
const BE = "invoicedesk_betrag_eingabe"; // deutsche Betragseingabe (1.234,56)
const akteRow = (label, f, fv = "as_text") => L.row(label, L.field(f, fv), AW);
// Doppelt erfasste Belege löschen (Prüfung von Original, Rolle und Zahlstatus in der Aktion)
const DUP_LOESCHEN = () => L.action("invoicedesk_beleg_duplikat_loeschen", { label: "Als Duplikat löschen", style: "btn-outline-danger", confirm: true, showIf: 'status !== "Bezahlt"' });
const save = (label = "Speichern") => L.action("Save", { label, style: "btn-primary", size: "" });

const views = [
  // Firmen
  { name: "firma_liste", table: "firma", viewtemplate: "List", min_role: 1, configuration: { ...listConfig([
    col("Kürzel", L.field("kuerzel")), col("Name", L.field("name")), col("Eigene Firma", L.field("eigene_firma", "show")), col("Buchhaltung", L.field("besteuerung")),
    col("Rechnungs-E-Mail", L.field("email_rechnung")), col("Aktiv", L.field("aktiv", "show")), col("", L.link("Own:firma_bearbeiten", "Bearbeiten"))], { _order_field: "kuerzel" }),
    view_to_create: "firma_bearbeiten", create_view_display: "Link", create_view_label: "Neue Firma" } },
  { name: "firma_bearbeiten", table: "firma", viewtemplate: "Edit", min_role: 1, configuration: editConfig(L.above(
    editRow("Kürzel", "kuerzel"), editRow("Name", "name"), editRow("Eigene Firma", "eigene_firma"), editRow("Buchhaltung", "besteuerung"), editRow("USt-IdNr.", "ust_id"), editRow("Steuernummer", "steuernummer"),
    editRow("Anschrift", "anschrift", "textarea"), editRow("Rechnungs-E-Mail", "email_rechnung"), editRow("Aktiv", "aktiv"), save()), NACH("einrichtung")) },
  // Lieferanten
  { name: "lieferant_liste", table: "lieferant", viewtemplate: "List", min_role: ALLE, configuration: { ...listConfig([
    col("Name", L.field("name")), col("Kürzel", L.field("kuerzel")), col("USt-IdNr.", L.field("ust_id")), col("IBAN", L.field("iban")), col("IBAN-Status", L.field("iban_status")),
    col("Aktiv", L.field("aktiv", "show")), col("", L.link("Own:lieferant_bearbeiten", "Bearbeiten")),
    col("", L.action("invoicedesk_iban_bestaetigen", { label: "IBAN bestätigen", style: "btn-outline-success", confirm: true }))], { _order_field: "name" }),
    view_to_create: "lieferant_bearbeiten", create_view_display: "Link", create_view_label: "Neuer Lieferant" } },
  { name: "lieferant_bearbeiten", table: "lieferant", viewtemplate: "Edit", min_role: ALLE, configuration: editConfig(L.above(
    editRow("Name", "name"), editRow("Kürzel", "kuerzel"), editRow("USt-IdNr.", "ust_id"), editRow("Steuernummer", "steuernummer"), editRow("Anschrift", "anschrift", "textarea"), editRow("E-Mail", "email"),
    editRow("Kontoinhaber", "kontoinhaber"), editRow("IBAN", "iban"), editRow("BIC", "bic"), editRow("Nachweis IBAN-Prüfung", "iban_nachweis", "textarea"), editRow("Aktiv", "aktiv"),
    L.text("Eine geänderte IBAN wird automatisch auf „ungeprüft“ gesetzt und muss von einer anderen Person mit Rolle Stammdaten bestätigt werden.", "small text-muted"), save()), NACH("stammdaten")) },
  // Personen (Saltcorn-Benutzer): Anzeigename, Anzeigevorname, Sign
  { name: "person_liste", table: "users", viewtemplate: "List", min_role: 1, configuration: { ...listConfig([
    col("E-Mail", L.field("email")), col("Anzeigevorname", L.field("anzeigevorname")), col("Anzeigename", L.field("anzeigename")), col("Sign", L.field("sign")),
    col("", L.link("Own:person_bearbeiten", "Bearbeiten"))], { _order_field: "email" }) } },
  { name: "person_bearbeiten", table: "users", viewtemplate: "Edit", min_role: 1, configuration: editConfig(L.above(
    L.row("E-Mail", L.field("email", "as_text")), editRow("Anzeigevorname", "anzeigevorname"), editRow("Anzeigename", "anzeigename"), editRow("Sign (Kürzel)", "sign"),
    L.text("Der Anzeigename erscheint in Listen, Akten und Auswahlfeldern statt der E-Mail-Adresse. Das Sign ist ein kurzes Handzeichen (z. B. PV) und muss eindeutig sein. Anmeldung, Passwort und Saltcorn-Rolle werden unter Einstellungen → Benutzer und Sicherheit gepflegt.", "small text-muted"), save()), NACH("einrichtung")) },
  // Rollen
  { name: "firmenrolle_liste", table: "firmenrolle", viewtemplate: "List", min_role: 1,
    nachruesten_feld: [{ feld: "alle_firmen", nach: "firma.kuerzel", spalte: { label: "Alle Firmen", seg: L.field("alle_firmen", "show") } }], configuration: { ...listConfig([
    col("Person", L.join("benutzer.anzeige")), col("Sign", L.join("benutzer.sign")), col("Firma", L.join("firma.kuerzel")), col("Alle Firmen", L.field("alle_firmen", "show")), col("Rolle", L.field("rolle")), col("Vertretung für", L.join("vertretung_fuer.anzeige")),
    col("Gültig ab", L.field("gueltig_ab", "show")), col("Gültig bis", L.field("gueltig_bis", "show")), col("Aktiv", L.field("aktiv", "show")),
    col("", L.link("Own:firmenrolle_bearbeiten", "Bearbeiten")), col("", L.action("Delete", { label: "Löschen", style: "btn-outline-danger", confirm: true }))]),
    view_to_create: "firmenrolle_bearbeiten", create_view_display: "Link", create_view_label: "Neue Zuordnung" } },
  { name: "firmenrolle_bearbeiten", table: "firmenrolle", viewtemplate: "Edit", min_role: 1,
    nachruesten_feld: [{ feld: "alle_firmen", nach: "firma", element: () => L.above(editRow("Für alle Firmen", "alle_firmen"), ALLE_HINWEIS) }], configuration: editConfig(L.above(
    L.row("Person", L.field("benutzer", "select")), L.row("Firma", L.field("firma", "select")), editRow("Für alle Firmen", "alle_firmen"), ALLE_HINWEIS, editRow("Rolle", "rolle"), L.row("Vertretung für", L.field("vertretung_fuer", "select")),
    editRow("Gültig ab", "gueltig_ab"), editRow("Gültig bis", "gueltig_bis"), editRow("Bemerkung", "bemerkung"), editRow("Aktiv", "aktiv"),
    L.text("Rollen: Erfassung (Eingang, Klärung), Sachprüfung, Freigabe, Zahlung, Stammdaten (Lieferanten/IBAN), Lesen. Sichtbarkeit wirkt ab der nächsten Anmeldung der Person.", "small text-muted"), save()), NACH("einrichtung")) },
  // Freigaberegeln
  { name: "freigaberegel_liste", table: "freigaberegel", viewtemplate: "List", min_role: ALLE, configuration: { ...listConfig([
    col("Firma", L.join("firma.kuerzel")), col("Bezeichnung", L.field("bezeichnung")), col("ab", L.field("betrag_von", "invoicedesk_betrag")), col("bis", L.field("betrag_bis", "invoicedesk_betrag")), col("Sachprüfung", L.field("sachpruefung", "show")),
    col("Stufen", L.field("freigabestufen")), col("Vier Augen", L.field("vier_augen", "show")), col("Aktiv", L.field("aktiv", "show")), col("", L.link("Own:freigaberegel_bearbeiten", "Bearbeiten"))]),
    view_to_create: "freigaberegel_bearbeiten", create_view_display: "Link", create_view_label: "Neue Regel" } },
  { name: "freigaberegel_bearbeiten", table: "freigaberegel", viewtemplate: "Edit", min_role: 1, configuration: editConfig(L.above(
    L.row("Firma", L.field("firma", "select")), editRow("Bezeichnung", "bezeichnung"), editRow("Betrag ab", "betrag_von", BE), editRow("Betrag bis", "betrag_bis", BE), editRow("Sachprüfung", "sachpruefung"),
    editRow("Freigabestufen", "freigabestufen"), editRow("Vier-Augen-Prinzip", "vier_augen"), editRow("Aktiv", "aktiv"), save()), NACH("stammdaten")) },
  // Postfaecher
  { name: "postfach_liste", table: "postfach", viewtemplate: "List", min_role: 1, configuration: { ...listConfig([
    col("Bezeichnung", L.field("bezeichnung")), col("Firma", L.join("firma.kuerzel")), col("Benutzer", L.field("benutzer")), col("Aktiv", L.field("aktiv", "show")),
    col("Letzter Abruf", L.field("letzter_abruf", "show")), col("Letzter Fehler", L.field("letzter_fehler")), col("", L.link("Own:postfach_bearbeiten", "Bearbeiten")),
    col("", L.action("imap_verbindung_testen", { label: "Testen", style: "btn-outline-secondary" })),
    col("", L.action("imap_konto_abrufen", { label: "Jetzt abrufen", style: "btn-outline-primary", configuration: "IMAPCFG" }))]),
    view_to_create: "postfach_bearbeiten", create_view_display: "Link", create_view_label: "Neues Postfach" } },
  { name: "postfach_bearbeiten", table: "postfach", viewtemplate: "Edit", min_role: 1, configuration: editConfig(L.above(
    editRow("Bezeichnung", "bezeichnung"), L.row("Firma", L.field("firma", "select")), editRow("IMAP-Server", "host"), editRow("Port", "port"), editRow("TLS", "tls"), editRow("Zertifikat prüfen", "tls_pruefen"),
    editRow("Benutzer", "benutzer"), editRow("Passwort", "passwort", "password"), editRow("Ordner", "ordner"), editRow("Danach verschieben nach", "ziel_ordner"), editRow("Abruf ab", "abruf_ab"), editRow("Aktiv", "aktiv"),
    L.text("Passwort leer lassen, um das gespeicherte zu behalten. Ohne Firma gilt das Postfach als Sammelpostfach; die Firma wird dann über Empfängeradresse oder E-Rechnung ermittelt.", "small text-muted"), save()), NACH("einrichtung")) },
  // Eingang
  { name: "eingang_liste", table: "eingang", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Empfangen", L.field("empfangen_am", "show")), col("Quelle", L.field("quelle")), col("Firma", L.join("firma.kuerzel")), col("Absender", L.field("absender")), col("Betreff", L.field("betreff")),
    col("Datei", L.field("datei", "invoicedesk_link")), col("Status", L.field("status")), col("Hinweis", L.field("hinweis")), col("Beleg", L.join("beleg.eingangsnummer")),
    col("", L.action("invoicedesk_eingang_verarbeiten", { label: "Erneut verarbeiten", style: "btn-outline-secondary", minRole: 1 }))], { _order_field: "id", _descending: true, _rows_per_page: 25 }) },
  { name: "eingang_upload", table: "eingang", viewtemplate: "Edit", min_role: ALLE, configuration: editConfig(L.above(
    L.row("Empfängerfirma", L.field("firma", "select", { where: "eigene_firma == true" })), L.row("Rechnungsdatei", L.field("datei", "upload")),
    L.text("Zulässig: XRechnung (XML), ZUGFeRD/Factur-X, PDF, Scan (PDF/Bild). Die Datei wird geprüft und als Beleg angelegt.", "small text-muted"), save("Hochladen")),
    { destination_type: "View", view_when_done: "eingang_liste", fixed: { quelle: "Upload", status: "neu" } }) },
  // Belege
  { name: "beleg_filter", table: "beleg", viewtemplate: "Filter", min_role: ALLE, configuration: filterConfig(L.besides([
    { type: "search_bar", has_dropdown: false, show_badges: false },
    { type: "dropdown_filter", field_name: "status", neutral_label: "Alle Status", full_width: true },
    { type: "dropdown_filter", field_name: "empfaenger", neutral_label: "Alle Firmen", full_width: true },
    { type: "dropdown_filter", field_name: "zahlstatus", neutral_label: "Alle Zahlstatus", full_width: true }], [6, 2, 2, 2])) },
  { name: "beleg_liste", table: "beleg", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Eingangsnr.", L.field("eingangsnummer")), col("Firma", L.join("empfaenger.kuerzel")), col("Lieferant", L.join("lieferant.name")), col("Rechnungsnr.", L.field("rechnungsnr")),
    col("Datum", L.field("rechnungsdatum", "show")), col("Brutto", L.field("brutto", "invoicedesk_betrag")), col("Status", L.field("status")), col("Zahlstatus", L.field("zahlstatus")), col("Ablage", L.field("ablage_status")),
    col("", L.link("Own:beleg_akte", "Öffnen"))], { _order_field: "id", _descending: true }) },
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
  { name: "beleg_akte", table: "beleg", viewtemplate: "Show", min_role: ALLE, nachruesten_aktion: [{ nach: "invoicedesk_ablage_abgleichen", element: DUP_LOESCHEN() }], configuration: showConfig(L.above(
    L.besides([
      L.above(
        L.h("Beleg", "h4"),
        akteRow("Eingangsnummer", "eingangsnummer"), L.row("Empfängerfirma", L.join("empfaenger.name"), AW), L.row("Lieferant", L.join("lieferant.name"), AW), akteRow("Belegart", "belegart"),
        akteRow("Rechnungsnummer", "rechnungsnr"), akteRow("Rechnungsdatum", "rechnungsdatum", "show"), akteRow("Fällig am", "faellig_am", "show"), akteRow("Netto", "netto", "invoicedesk_betrag"), akteRow("Steuer", "steuer", "invoicedesk_betrag"),
        akteRow("Brutto", "brutto", "invoicedesk_betrag"), akteRow("Zahlbetrag", "zahlbetrag", "invoicedesk_betrag"), akteRow("Zahlungsart", "zahlungsart"), akteRow("IBAN", "iban"), akteRow("Format", "format"),
        akteRow("Status", "status"), akteRow("Freigabestufe", "stufe"), akteRow("Klärungsgründe", "klaergruende"), akteRow("Zahlstatus", "zahlstatus"), akteRow("Bezahlt am", "bezahlt_am", "show"),
        akteRow("Ablage", "ablage_pfad"), akteRow("Ablagefehler", "ablage_fehler"),
        L.link("Own:beleg_bearbeiten", "Daten bearbeiten"), L.link("Own:beleg_zahlung", "Zahlung erfassen"),
        L.action("invoicedesk_pruefen", { label: "Prüfung erneut starten", style: "btn-outline-primary" }),
        L.action("invoicedesk_ablage_abgleichen", { label: "Ablage abgleichen", style: "btn-outline-secondary" }),
        DUP_LOESCHEN()),
      L.above(L.h("Dokument", "h4"), L.field("datei", "invoicedesk_vorschau"), L.field("xml_datei", "invoicedesk_link"))], [6, 6]),
    L.card("Erkannte Rechnungsdaten (Lesefassung)", L.field("xml_daten", "erechnung_lesefassung")),
    L.card("Positionen", L.embed("ChildList:position_liste.beleg_position.beleg")),
    L.card("Anlagen", L.embed("ChildList:anlage_liste_beleg.eingang.beleg")),
    L.card("Aufgaben", L.embed("ChildList:aufgabe_liste_beleg.aufgabe.beleg")),
    L.card("Verlauf", L.embed("ChildList:protokoll_liste_beleg.beleg_protokoll.beleg")))) },
  // Bearbeiten: links die Belegdaten, rechts weiterhin das Dokument (wie in der Akte)
  { name: "beleg_bearbeiten", table: "beleg", viewtemplate: "Edit", min_role: ALLE,
    // 2.3.0: Lesefassung aus dem Bearbeiten-Formular entfernen (nur die vom Plugin angelegte Karte)
    entfernen_feld: [{ field_name: "xml_daten", fieldview: "erechnung_lesefassung" }],
    // Layout des Plugins bis 2.1.0 (Feldreihenfolge): unverändert übernommene Ansichten werden auf das neue Layout umgestellt
    ersetzen_wenn: ["empfaenger", "lieferant", "belegart", "rechnungsnr", "rechnungsdatum", "faellig_am", "netto", "steuer", "brutto", "zahlbetrag", "zahlungsart", "iban", "bic", "verwendungszweck", "kommentar"],
    configuration: editConfig(L.besides([
      L.above(
        L.h("Belegdaten", "h4"),
        L.row("Eingangsnummer", L.field("eingangsnummer", "as_text"), AW), L.row("Status", L.field("status", "as_text"), AW), L.row("Klärungsgründe", L.field("klaergruende", "as_text"), AW),
        L.row("Empfängerfirma", L.field("empfaenger", "select"), AW), L.row("Lieferant", L.field("lieferant", "select"), AW), L.row("Belegart", L.field("belegart", "edit"), AW),
        L.row("Rechnungsnummer", L.field("rechnungsnr", "edit"), AW), L.row("Rechnungsdatum", L.field("rechnungsdatum", "edit"), AW), L.row("Fällig am", L.field("faellig_am", "edit"), AW),
        L.row("Netto", L.field("netto", BE), AW), L.row("Steuer", L.field("steuer", BE), AW), L.row("Brutto", L.field("brutto", BE), AW), L.row("Zahlbetrag", L.field("zahlbetrag", BE), AW),
        L.row("Zahlungsart", L.field("zahlungsart", "edit"), AW), L.row("IBAN", L.field("iban", "edit"), AW), L.row("BIC", L.field("bic", "edit"), AW),
        L.row("Verwendungszweck", L.field("verwendungszweck", "edit"), AW), L.row("Kommentar", L.field("kommentar", "textarea"), AW),
        L.text("Änderungen sind in Klärung und Sachprüfung möglich und starten die Prüfung neu. Wer Daten ändert, ist von der Freigabe ausgeschlossen (Vier-Augen-Prinzip).", "small text-muted"),
        L.br(), save(), L.link("Own:beleg_akte", "Abbrechen", { style: "btn btn-outline-secondary ms-2" })),
      // Dokument bleibt beim Scrollen sichtbar (die Lesefassung steht nur in der Akte)
      L.container(L.above(L.h("Dokument", "h4"), L.field("datei", "invoicedesk_vorschau"), L.field("xml_datei", "invoicedesk_link")),
        { position: "sticky", top: "0.5rem", "max-height": "98vh", "overflow-y": "auto" })], [6, 6]), ZUR_AKTE) },
  { name: "beleg_zahlung", table: "beleg", viewtemplate: "Edit", min_role: ALLE, configuration: editConfig(L.above(
    L.row("Zahlstatus", L.field("zahlstatus", "edit")), editRow("Bezahlt am", "bezahlt_am"),
    L.text("Nur für Personen mit Rolle Zahlung: Zahlstatus „manuell bezahlt“ mit Zahlungsdatum setzt den Beleg auf Bezahlt (z. B. Lastschrift, bereits bezahlt).", "small text-muted"), save()), ZUR_AKTE) },
  // Aufgaben
  { name: "aufgabe_meine", table: "aufgabe", viewtemplate: "List", min_role: ALLE, configuration: listConfig([
    col("Art", L.field("art")), col("Stufe", L.field("stufe")), col("Beleg", L.join("beleg.eingangsnummer")), col("Firma", L.join("firma.kuerzel")), col("Rechnungsnr.", L.join("beleg.rechnungsnr")),
    col("Brutto", L.join("beleg.brutto", "invoicedesk_betrag")), col("Seit", L.field("angelegt_am", "show")), col("", L.link("ParentShow:beleg_akte.beleg.beleg", "Beleg")),
    col("", L.link("Own:aufgabe_entscheiden", "Entscheiden", { style: "btn btn-primary btn-sm" }))], { _order_field: "id", include_fml: "bearbeiter === user.id && status === \"offen\"" }) },
  { name: "aufgabe_entscheiden", table: "aufgabe", viewtemplate: "Edit", min_role: ALLE, ersetzen_join: [{ von: "beleg.lieferant.name", nach: "beleg.lieferant_name" }], configuration: editConfig(L.above(
    L.row("Aufgabe", L.field("art", "as_text")), L.row("Stufe", L.field("stufe", "show")), L.row("Beleg", L.join("beleg.eingangsnummer")), L.row("Lieferant", L.join("beleg.lieferant_name")),
    L.row("Rechnungsnummer", L.join("beleg.rechnungsnr")), L.row("Brutto", L.join("beleg.brutto", "invoicedesk_betrag")), L.row("Klärungsgründe", L.join("beleg.klaergruende")),
    L.row("Entscheidung", L.field("entscheidung", "edit")), L.row("Kommentar", L.field("kommentar", "textarea")),
    L.text("Klärung: „Erneut prüfen“ nach Korrektur der Daten oder „Ablehnen“. Sachprüfung/Freigabe: „Freigeben“, „Zurückgeben“ (Begründung) oder „Ablehnen“ (Begründung).", "small text-muted"), save("Entscheidung speichern")),
    { destination_type: "View", view_when_done: "aufgabe_meine" }) },
];

// ---------- Seiten ----------
const pages = [
  { name: "rechnungseingang", title: "Rechnungseingang", min_role: ALLE, layout: L.above(
    L.card("Meine Aufgaben", L.embed("aufgabe_meine")),
    L.besides([L.card("Rechnung hochladen", L.embed("eingang_upload")), L.card("Hinweis", L.text("Rechnungen gehen primär per E-Mail an die Rechnungsadresse der jeweiligen Firma ein. Der Upload ist die Rückfallebene."))], [8, 4]),
    L.card("Letzte Eingänge", L.embed("eingang_liste"))) },
  { name: "belege", title: "Belege", min_role: ALLE, layout: L.above(L.embed("beleg_filter"), L.embed("beleg_liste")) },
  { name: "stammdaten", title: "Stammdaten", min_role: ALLE, layout: L.above(L.card("Lieferanten", L.embed("lieferant_liste")), L.card("Freigaberegeln", L.embed("freigaberegel_liste"))) },
  { name: "einrichtung", title: "InvoiceDesk-Einrichtung", min_role: 1, nachruesten: [{ view: "person_liste", vor: "firmenrolle_liste", element: () => L.card("Personen", L.embed("person_liste")) }], layout: L.above(
    L.card("Struktur und Verbindungen", L.above(
      L.text("Die Einrichtung ergänzt fehlende Tabellen, Felder, Ansichten, Seiten, Trigger und Menüeinträge. Vorhandene (auch angepasste) Objekte bleiben unverändert."),
      L.action("invoicedesk_einrichten", { label: "Einrichtung prüfen und ergänzen", style: "btn-primary", minRole: 1 }),
      L.action("smb_verbindung_testen", { label: "SMB-Ablage testen", style: "btn-outline-secondary", minRole: 1 }),
      L.action("invoicedesk_wartung", { label: "Wartung jetzt ausführen", style: "btn-outline-secondary", minRole: 1 }))),
    L.card("Firmen", L.embed("firma_liste")), L.card("Personen", L.embed("person_liste")), L.card("Personen, Firmen und Rollen", L.embed("firmenrolle_liste")), L.card("Postfächer (IMAP)", L.embed("postfach_liste"))) },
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
  { name: "InvoiceDesk Wartung", action: "invoicedesk_wartung", when_trigger: "Hourly", configuration: {} },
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
module.exports = { spec: { tables, rows, views, pages, triggers, menu }, IMAP, FIRMA };
