# saltcorn-invoicedesk 1.0.0 – Betriebshandbuch

Digitale Prüfung und Freigabe eingehender Rechnungen für mehrere eigene Empfängerfirmen in einer eigens dafür betriebenen Saltcorn-Instanz. Grundlage: Fach- und Technikkonzept 2.3. Zahlungsanweisungen werden optional an `saltcorn-hibiscus` übergeben; das Plugin selbst spricht nie mit einer Bank.

## Funktionsumfang

| Bereich | Umsetzung |
|---|---|
| Eingang | IMAP je Firmenpostfach (beliebig viele Kanäle, feste Empfängerfirma oder Sammeladresse), Datei-Upload als Rückfallebene |
| Formate | XRechnung UBL und CII, ZUGFeRD/Factur-X (eingebettetes XML in PDF), PDF mit Textschicht, PDF-Scan und Bilder (PNG/JPG/TIFF) mit OCR (Tesseract, Deutsch) |
| Erkennung | Empfängerfirma (Zustelladresse, USt-IdNr., Name), Lieferant, Rechnungsnummer, Datum, Beträge, IBAN, Fälligkeit, Belegart (Rechnung, Gutschrift, Korrektur), Lastschrifthinweis; Anlagen (z. B. Lieferschein) werden dem Beleg zugeordnet |
| Prüfung | Dublettenprüfung (gleiche Empfängerfirma, gleicher Lieferant, gleiche Rechnungsnummer; identischer Dateihash als Hinweis), Klärungsgründe (`EMPF_UNBEKANNT`, `EMPF_KONFLIKT`, `DUBLETTE`, `KEIN_BELEG`, Pflichtfelder) |
| Workflow | Sachprüfung → 1–3 Freigabestufen je Firma und Betragsband, Vier-Augen-Prinzip, Vertretung mit Nachweis, Rückgabe und Ablehnung nur mit Grund, revisionssicheres Journal |
| Ablage | SMB2/3-Freigabe auf dem Fileserver, strukturiert nach Firma/Jahr/Monat, getrennt nach Bilanzierung und Ist-Versteuerung, einheitliche Dateinamen |
| Zahlung | Zahlungsanweisung (PaymentInstruction v1) über eine Outbox an `saltcorn-hibiscus`, Statusrückmeldung, Ausgleich (Teil-/Restzahlung, Storno) |

Gutschriften und Lastschriftrechnungen erzeugen keine Überweisungsanweisung.

## Voraussetzungen

- Saltcorn ≥ 1.6 im Standardcontainer `saltcorn/saltcorn` (getestet mit 1.6.4), PostgreSQL ≥ 15 (getestet 17). Der Container braucht keine Zusatzpakete: alle Abhängigkeiten (IMAP, PDF, OCR, SMB) sind reine npm-Pakete und werden bei der Installation durch Saltcorn selbst geladen.
- Der Container braucht bei der Installation Zugriff auf die npm-Registry (oder einen Proxy/Mirror). Bei TLS-Inspektion: `NODE_EXTRA_CA_CERTS` und `npm_config_cafile` setzen.
- Umgebungsvariablen im Container:
  - `INVOICEDESK_SECRET_KEY` – mindestens 32 Zeichen, verschlüsselt IMAP-/SMB-Passwörter und Tokens (AES-256-GCM). Gleicher Wert in beiden Plugins, sicher aufbewahren, nicht ändern.
  - `TZ=Europe/Berlin` – Datumsbildung für Ordner und Fristen.
- Netz: IMAP(S) zu den Postfächern, SMB (TCP 445) zum Fileserver.
- Die Saltcorn-Instanz verarbeitet keine weiteren Daten.

## Installation über die Modulverwaltung

Saltcorn → Einstellungen → Module → „Plugin hinzufügen“:

| Quelle | Eintrag |
|---|---|
| `local` | Pfad im Container, z. B. `/opt/plugins/saltcorn-invoicedesk` (Ordner read-only einbinden) |
| `git` | URL eines Git-Repositorys mit diesem Ordner als Wurzel |
| `npm` | `saltcorn-invoicedesk` (erst nach Veröffentlichung) |

Beim Laden legt das Plugin seine Tabellen selbst an (`org_*` gemeinsam mit saltcorn-hibiscus, `idk_*`). Danach Saltcorn neu starten oder Plugin neu laden.

## Einrichtung (Reihenfolge)

Alle Seiten unter `/invoicedesk/…`. Die Saltcorn-Rolle admin verwaltet Stammdaten und Einstellungen, erhält aber keine fachlichen Firmenrechte automatisch.

1. Stammdaten → Firmen (`/invoicedesk/stammdaten`): eigene Empfängerfirmen mit unveränderlichem Schlüssel (z. B. `ALPHA`), USt-IdNr., Anschrift, Kennzeichen „Eigene Rechnungsempfängerfirma“. Lieferanten werden ebenfalls als Firma geführt (ohne Kennzeichen), auch automatisch beim Eingang.
2. Stammdaten → Buchhaltungen: je Firma höchstens eine aktive Buchhaltung mit Art der Buchhaltung `Bilanz` oder `Ist`, optional FiBu-Mandant.
3. Stammdaten → Eingangsadressen: Zustelladresse je Firma (z. B. `rechnung-alpha@…`), leer = Sammeladresse.
4. Stammdaten → Firmenrechte: Personen je Firma Rechte zuweisen, optional befristet oder als Vertretung.
5. Stammdaten → Bankverbindungen: eigene Konten und Lieferantenkonten; neue/geänderte Konten müssen von einer zweiten Person bestätigt werden.
6. Einstellungen (`/invoicedesk/einstellungen`):
   - SMB: Server, Port, Freigabe, Basisordner, Domäne, Benutzer, Passwort, Signierung/Verschlüsselung (Standard `required`), „Verbindung testen“.
   - Ablage: Pfadschema (Standard `{firma}/{jahr}/{monat}`, weitere Platzhalter `{bh}`, `{besteuerung}`), Ordnernamen für Eingang, Offen, Abgelehnt.
   - IMAP-Kanäle: je Postfach Schlüssel, Server, Port, TLS, Zertifikat prüfen, Ordner, Benutzer, Passwort, optional Zielordner nach Sicherung, feste Empfängerfirma, Erstabruf ab Datum. „Testen“ und „Abrufen“ je Kanal.
   - Freigaberegeln: je Firma Betragsband (von/bis) und 1–3 Freigabestufen; jede Regeländerung erzeugt eine neue Revision.
   - Übergabe/OCR: Übergabe an saltcorn-hibiscus ein/aus, Quellenschlüssel und Quellen-Token (aus saltcorn-hibiscus → Quellen), OCR ein/aus, maximale OCR-Seiten.
   - „Trigger anlegen“: legt die Saltcorn-Trigger `InvoiceDesk IMAP-Abruf` und `InvoiceDesk Wartung` (Intervall „Often“) an.

## Rechte und Rollen

| Recht (je Firma) | Darf |
|---|---|
| Eingang | Belege hochladen, Eingänge der Firma sehen, Daten erfassen |
| Sachprüfung | sachlich/rechnerisch prüfen, zurückgeben |
| Freigabe | Freigabestufe entscheiden, ablehnen |
| Zahlungslauf | Zahlungsläufe in saltcorn-hibiscus bilden und bearbeiten |
| Zahlungsprofil-Admin | Hibiscus-Kontoprofile der Firma pflegen |
| Stammdaten | Stammdaten und Freigaberegeln der Firma pflegen |
| Revision (lesend) | alles der Firma lesen, nichts ändern |
| Zentraler Eingang (instanzweit) | Sammeleingang, Klärung ohne Empfängerfirma, Zuordnung zu einer Firma |

Regeln: Personen sehen nur Belege ihrer Firmen (sonst HTTP 403). Vier-Augen-Prinzip: Niemand entscheidet (auch nicht als Vertretung) zwei Stufen derselben Belegversion; wer die Belegdaten zuletzt geändert hat, darf nicht freigeben. Selbstvergabe von Zahlungsrechten ist gesperrt. Vertretungen sind befristete Rechte mit Verweis auf die vertretene Person und werden im Journal ausgewiesen.

## Arbeitsablauf

1. Eingang: Der IMAP-Abruf sichert jede Nachricht unverändert (Original-EML) im Ordner `_Eingang/JJJJ/MM`, zerlegt Anhänge und erkennt die Belege. Nachrichten ohne Rechnung werden als `ohne_beleg` geführt. Upload: `/invoicedesk/upload`.
2. Klärung: Belege mit Klärungsgrund erscheinen unter Aufgaben. Belege ohne eindeutige Empfängerfirma sieht nur der zentrale Eingang, bis er eine Firma zuordnet.
3. Prüfung und Freigabe: Belegakte `/invoicedesk/beleg/<id>` mit Vorschau, Daten, Positionen, Dateien und Journal. Änderungen nach der Sachprüfung erzeugen eine neue Version und setzen den Workflow zurück.
4. Übergabe: Nach der letzten Freigabe entsteht eine Zahlungsanweisung in der Outbox; die Wartung überträgt sie und übernimmt den Status (`exported`, `handed_over`, `booked`). Widerruf ist möglich, solange Hibiscus noch nicht exportiert hat (`/invoicedesk/uebergabe`).
5. Ausgleich: Zahlung erfassen (Pflicht: Referenz), Teil-/Restzahlung, Überzahlung wird abgewiesen, Storno mit Grund. Umsatzhinweise aus Hibiscus werden angezeigt.
6. Ablage: siehe unten. Register `/invoicedesk/register` für die Suche.

## Ablage und Dateinamen

Dateiname, einheitlich für alle Belege:

```
<Belegdatum>_<FIRMA>_<LIEFERANT>_<[GS-|KO-]Rechnungsnr>_<Brutto>EUR_<ER-Nr>[_Anlage-NN].<ext>
2026-11-24_ALPHA_MUELLER_R-2026-1001_119.00EUR_ER-2026-00001.xml
2026-11-24_ALPHA_MUELLER_R-2026-1001_119.00EUR_ER-2026-00001_Anlage-01.pdf
```

Die ER-Nummer (`ER-JJJJ-NNNNN`) ist die lückenlose Eingangsnummer je Jahr. Fehlt das Belegdatum, wird das Eingangsdatum verwendet. Gutschriften erhalten `GS-`, Korrekturen `KO-` (kein doppeltes Präfix).

Ordner unter dem Basisordner der Freigabe:

| Zustand | Bilanzierung | Ist-Versteuerung |
|---|---|---|
| Eingang (noch nicht entschieden) | `_Eingang/JJJJ/MM` | `_Eingang/JJJJ/MM` |
| freigegeben | `FIRMA/JJJJ/MM` nach Belegdatum | `FIRMA/_Offen` |
| ausgeglichen | unverändert | `FIRMA/JJJJ/MM` nach Zahlungsmonat (letzte Zahlung) |
| abgelehnt | `FIRMA/_Abgelehnt/JJJJ` | `FIRMA/_Abgelehnt/JJJJ` |

Dateien werden erst bei der endgültigen Ablage verschoben; jeder Schritt wird mit Hash im Journal belegt. Der Dateiname enthält Firma, Lieferant, Nummer, Betrag und ER-Nummer, damit Belege auch außerhalb des Workflows im Explorer gefunden werden.

## Betrieb

- Trigger: `InvoiceDesk IMAP-Abruf` und `InvoiceDesk Wartung` (beide „Often“, ca. alle 5 Minuten). Die Jobs laufen außerhalb der Saltcorn-Triggertransaktion mit eigenen kurzen Transaktionen.
- Manuell: Einstellungen → „Jetzt alle Postfächer abrufen“, „Wartung jetzt ausführen“; Eingänge mit Zustand `fehler` → „erneut verarbeiten“.
- Fehlerbilder: `letzter_fehler` je Kanal in den Einstellungen, Fehlergrund je Eingang, Saltcorn-Crashlog.
- Sicherung: PostgreSQL-Dump plus SMB-Ablage; `INVOICEDESK_SECRET_KEY` getrennt sichern.

## Abweichungen vom Konzept 2.3

- IMAP- und SMB-Zugriff sind in das Plugin integriert (keine Drittmodule), damit die Instanz mit dem Standardcontainer auskommt.
- `idk_einstellung` als zusätzliche Tabelle für Einstellungen und Nummernkreise; `org_buchhaltung.besteuerung` als zusätzliche Spalte.
- IMAP-Kanal: nur Schalter „Zertifikat prüfen“, kein eigenes CA-Feld.
- Übergabe-Einstellungen enthalten auch die OCR-Felder.
- Konfliktbelege bleiben ohne Empfängerfirma, bis der zentrale Eingang entscheidet.
- SMB-Verzeichnislisten werden nicht benötigt (Zielpfade werden deterministisch gebildet).
- Saltcorn-Datumswerte (PlainDate) werden intern auf `JJJJ-MM-TT` normalisiert.

## Grenzen

OCR-Erkennung ist eine Unterstützung; Scanbelege landen bei fehlenden Pflichtfeldern in der Klärung. Die Prüfung der Rechnungsinhalte ist keine steuerliche Validierung nach KoSIT-Validator.
