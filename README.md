# saltcorn-invoicedesk 2.0.0

Digitale Rechnungsprüfung und -freigabe für mehrere eigene Empfängerfirmen – als offene Saltcorn-Anwendung. Das Plugin legt beim ersten Laden normale Saltcorn-Tabellen, Ansichten, Seiten, Trigger und Menüeinträge an und liefert nur die Fachlogik (Aktionen, Formel-Funktionen, eine geschützte Dateiroute). Alles Angelegte lässt sich anschließend im Saltcorn-Builder anpassen und erweitern.

## Bausteine

| Paket | Aufgabe | Abhängigkeiten (npm, lädt Saltcorn selbst) |
|---|---|---|
| `saltcorn-smb-ablage` | Aktion `smb_ablegen`: Dateien eines Dateifelds auf einer SMB-3-Freigabe ablegen/verschieben | smb3-client |
| `saltcorn-erechnung` | Aktion `erechnung_auslesen`: XRechnung (UBL/CII), ZUGFeRD/Factur-X, PDF mit Text, PDF-Scan/Bild mit OCR | fast-xml-parser, pdfjs-dist, @napi-rs/canvas, tesseract.js |
| `saltcorn-imap` | Aktionen `imap_abrufen`, `imap_konto_abrufen`: IMAP-Konten aus einer Tabelle abrufen, Anhänge als Datensätze | imapflow, mailparser |
| `saltcorn-invoicedesk` | Workflow: Tabellen, Ansichten, Seiten, Trigger, Prüf-/Freigabelogik, Ablagestruktur | – |
| `saltcorn-hibiscus` | Zahlungsläufe an Hibiscus (XML-RPC oder SEPA-Datei), Umsatzabgleich | fast-xml-parser |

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
- Formel-Funktionen: `invoicedesk_ablageordner(...)`, `invoicedesk_dateiname(...)` – verwendet in den gespeicherten berechneten Feldern `beleg.ablage_ordner` und `beleg.ablage_dateiname`

„Einrichtung prüfen und ergänzen“ legt nur Fehlendes an; vorhandene, auch angepasste Objekte bleiben unverändert.

## Lizenz

MIT
