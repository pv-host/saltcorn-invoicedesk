# saltcorn-invoicedesk 2.8.0

Digitale Rechnungsprüfung und -freigabe für mehrere eigene Empfängerfirmen – als offene Saltcorn-Anwendung. Das Plugin legt beim ersten Laden normale Saltcorn-Tabellen, Ansichten, Seiten, Trigger und Menüeinträge an und liefert nur die Fachlogik (Aktionen, Formel-Funktionen, eine geschützte Dateiroute). Alles Angelegte lässt sich anschließend im Saltcorn-Builder anpassen und erweitern.

## Bausteine

| Paket | Aufgabe | Abhängigkeiten (npm, lädt Saltcorn selbst) |
|---|---|---|
| `saltcorn-smb-ablage` | Aktion `smb_ablegen`: Dateien eines Dateifelds auf einer SMB-3-Freigabe ablegen/verschieben | smb3-client |
| `saltcorn-erechnung` (2.1.0) | Aktion `erechnung_auslesen`: XRechnung (UBL/CII), ZUGFeRD/Factur-X, PDF mit Text, PDF-Scan/Bild mit OCR | fast-xml-parser, pdfjs-dist, @napi-rs/canvas, tesseract.js |
| `saltcorn-imap` | Aktionen `imap_abrufen`, `imap_konto_abrufen`: IMAP-Konten aus einer Tabelle abrufen, Anhänge als Datensätze | imapflow, mailparser |
| `saltcorn-invoicedesk` (2.2.0) | Workflow: Tabellen, Ansichten, Seiten, Trigger, Prüf-/Freigabelogik, Ablagestruktur | – |
| `saltcorn-hibiscus` (2.1.0) | Zahlungsläufe an Hibiscus (XML-RPC oder SEPA-Datei), Umsatzabgleich | fast-xml-parser |

Jedes Paket ist eigenständig versioniert und weiterentwickelbar. Die Hilfspakete sind generisch (keine Rechnungslogik) und auch für andere Anwendungen nutzbar.

## Installation

Reihenfolge einhalten, weil `saltcorn-invoicedesk` die drei Hilfspakete als Abhängigkeit deklariert (sonst versucht Saltcorn, sie von npm zu laden):

1. `saltcorn-smb-ablage`, `saltcorn-erechnung`, `saltcorn-imap`
2. `saltcorn-invoicedesk`
3. optional `saltcorn-hibiscus` – legt dabei den Trigger „InvoiceDesk Zahlung an Hibiscus“ automatisch nach

Installation über Einstellungen → Module → „Plugin hinzufügen“ (Quelle `local` mit Pfad im Container, `git` oder – nach Veröffentlichung – `npm`). Die npm-Abhängigkeiten installiert Saltcorn im Container; dafür braucht der Container bei der Installation Zugang zur npm-Registry. Der Standardcontainer `saltcorn/saltcorn` reicht, es sind keine Systempakete nötig.

Danach als Administrator: Menü Rechnungen → Einrichtung → „Einrichtung prüfen und ergänzen“. Ausführliche Anleitung: Betriebshandbuch.

## Angelegte Struktur

- Tabellen: `firma`, `lieferant`, `firmenrolle` (Benutzergruppe), `freigaberegel`, `postfach`, `eingang`, `beleg` (versioniert), `beleg_position`, `aufgabe`, `beleg_protokoll`
- Seiten: `rechnungseingang`, `belege`, `stammdaten`, `einrichtung`
- 23 Ansichten (Listen, Bearbeiten, Akte, Aufgaben, Upload, Filter)
- Trigger: Postfächer abrufen (Often), Eingang prüfen/verarbeiten, Beleg schützen/geändert, Entscheidung prüfen/ausführen, Lieferant prüfen, Wartung (Hourly), Zahlung an Hibiscus
- Formel-Funktionen: `invoicedesk_ordner(...)`, `invoicedesk_name(...)` (ab 2.1.0; ältere `invoicedesk_ablageordner`/`invoicedesk_dateiname` bleiben) – verwendet in den gespeicherten berechneten Feldern `beleg.ablage_ordner` und `beleg.ablage_dateiname`

„Einrichtung prüfen und ergänzen“ legt nur Fehlendes an; vorhandene, auch angepasste Objekte bleiben unverändert.

## Änderungen

- 2.8.0: Ablage je Firma unter `FIRMA/Eingang/JJJJ/MM` (bzw. `_Offen`, `_Abgelehnt/JJJJ`, `_Duplikate/JJJJ`), Platz für `FIRMA/Ausgang` und `FIRMA/FiBu`. Dateiname `ER-JJ-NNNN_JJJJMMTT_LIEFERANT_Rechnungsnr` (erste 10 Zeichen), Eingangsnummer `ER-JJ-NNNN` (frühere `ER-JJJJ-NNNNN` werden fortgezählt). Die Wartung gleicht bei Standardformeln Ordner/Namen aller Belege an und verschiebt die Dateien (`ablage.neuOrdnen`).

- 2.4.0: Zentrale Rollen – neues Feld `firmenrolle.alle_firmen` („Für alle Firmen“). Eine Zuordnung mit Schalter gilt für jede Firma (inkl. ZENTRAL und künftiger Firmen) in Sichtbarkeit (Ownership-Formeln), Rechteprüfung und Aufgabenverteilung. Bestehende Installationen: Feld, Spalte in `firmenrolle_liste`, Zeile in `firmenrolle_bearbeiten` und die Ownership-Formeln werden beim Start ergänzt bzw. ersetzt, sofern sie nicht angepasst wurden (neuer Migrationsbaustein `nachruesten_feld`, `ownership_alt`).
- 2.3.1:
  - Fehlerbehebung „Aufgabe entscheiden“: Bei Nicht-Administratoren blieb der Lieferant leer und es erschien „Unknown error“. Ursache: Saltcorn 1.6 bricht zweistufige Verknüpfungen (Aufgabe → Beleg → Lieferant) für Nicht-Admins ab.
  - Neues gespeichertes Formelfeld `beleg.lieferant_name` (Funktion `invoicedesk_lieferant`). Die Ansicht zeigt jetzt `beleg.lieferant_name`; bestehende Installationen werden beim Update automatisch umgestellt.
- 2.3.0:
  - Neue Aktion `invoicedesk_beleg_duplikat_loeschen` („Als Duplikat löschen“ in der Belegakte) löscht doppelt erfasste Belege.
    - Voraussetzungen: Es gibt ein nicht abgelehntes Original derselben Firma (gleicher Lieferant und gleiche Rechnungsnummer, gleicher Eingang oder identische Datei), und es ist keine Zahlung vorgemerkt oder ausgeführt.
    - Berechtigt sind Personen mit Rolle Erfassung der Firma sowie Administratoren.
    - Positionen und Aufgaben werden gelöscht. Verlauf und Eingänge werden dem Original zugeordnet; die Eingänge erhalten den Status „Duplikat“.
    - SMB: Mit dem Original identische Dateien werden gelöscht, abweichende nach `FIRMA/_Duplikate/JJJJ/` verschoben (benötigt saltcorn-smb-ablage ≥ 2.1.0, sonst wird immer verschoben).
  - `beleg_bearbeiten`: Die Lesefassung wird nicht mehr angezeigt; die Plugin-Karte wird beim Start automatisch entfernt.
  - Positionen aus PDF-Rechnungen und Scans werden übernommen (mit saltcorn-erechnung ≥ 2.2.0).

- 2.2.0: „Daten bearbeiten“ (`beleg_bearbeiten`) zweispaltig: links die änderbaren Belegdaten mit Eingangsnummer, Status und Klärungsgründen, rechts weiterhin das Dokument (PDF/Bild-Vorschau, XML-Link, Lesefassung), beim Scrollen sichtbar; „Abbrechen“ zurück zur Akte. Unveränderte Ansichten werden beim Start automatisch umgestellt, angepasste bleiben erhalten.
- 2.1.0:
  - Dubletten: Gleiche Datei, gleiche Nachricht/Anhang oder gleicher Lieferant + Rechnungsnummer ergeben Eingangsstatus „Duplikat“; erneute Verarbeitung legt keinen weiteren Beleg an.
  - Rollen: Arbeitsansichten, Seiten und Tabellen für alle angemeldeten Saltcorn-Rollen (auch eigene); fachliche Rechte nur über `firmenrolle`. Bestehende Installationen werden beim Start angepasst.
  - Lieferanten anlegen/ändern mit Firmenrolle „Stammdaten“; Speichern führt zurück zur Seite Stammdaten.
  - Umgehung eines Saltcorn-1.6.4-Fehlers („Not authorized“ beim Speichern durch Nicht-Administratoren): Ablageformeln ohne Verknüpfungsfelder (`invoicedesk_ordner`, `invoicedesk_name`), automatische Umstellung.
  - Deutsches Zahlenformat (1.234,56) in Anzeige und Eingabe, Feldansichten `invoicedesk_betrag`, `invoicedesk_zahl`, `invoicedesk_preis`, `invoicedesk_betrag_eingabe`.
  - Personen: Felder `anzeigevorname`, `anzeigename`, `sign` und berechnetes `anzeige` an `users`, Ansichten `person_liste`/`person_bearbeiten`, Sign eindeutig; Anzeige statt E-Mail in Listen und Auswahlfeldern.
- 2.0.1: Bearbeiten-/Anzeige-Ansichten des Plugins, deren Konfiguration keine Spaltenliste mehr enthält (Fehler „Cannot read properties of undefined (reading 'map')“), werden beim Start aus dem gespeicherten Layout repariert; eigene Layoutanpassungen bleiben erhalten.

## Lizenz

MIT
