"use strict";
const { q } = require("./common/db");
const { ensureOrgSchema } = require("./common/org-schema");
const SQL = [
  `CREATE TABLE IF NOT EXISTS idk_einstellung (schluessel text PRIMARY KEY, wert jsonb NOT NULL, geaendert_am timestamptz NOT NULL DEFAULT now(), geaendert_von integer REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS idk_kanal (
     id serial PRIMARY KEY, kanal_key text NOT NULL UNIQUE, typ text NOT NULL CHECK (typ IN ('IMAP','manuell')),
     adapter_ref text, ordner text, feste_firma_id integer REFERENCES org_firma(id), aktiv boolean NOT NULL DEFAULT true, letzter_abgleich timestamptz,
     imap_host text, imap_port integer, imap_tls boolean NOT NULL DEFAULT true, imap_tls_pruefen boolean NOT NULL DEFAULT true, imap_user text, imap_secret text,
     ziel_ordner text, abruf_ab date, letzte_uidvalidity text, letzte_uid bigint, letzter_fehler text)`,
  `CREATE TABLE IF NOT EXISTS idk_eingang (
     id serial PRIMARY KEY, kanal_id integer NOT NULL REFERENCES idk_kanal(id), import_key text NOT NULL UNIQUE,
     uidvalidity text, uid text, message_id text, empfangen_am timestamptz NOT NULL, absender_mail text, zugestellte_adresse text, betreff text,
     adresse_id integer REFERENCES org_eingangsadresse(id), firma_hint_id integer REFERENCES org_firma(id),
     zustand text NOT NULL CHECK (zustand IN ('reserviert','gesichert','verarbeitet','klaerung','fehler','ohne_beleg')),
     fehlergrund text, erfasst_von integer REFERENCES users(id), erfasst_am timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS idk_datei (
     id serial PRIMARY KEY, eingang_id integer NOT NULL REFERENCES idk_eingang(id), teil_key text NOT NULL, originalname text NOT NULL, mime text NOT NULL,
     bytes integer NOT NULL, sha256 text NOT NULL, speicher_key text NOT NULL, speicher_ref text NOT NULL, gesichert_am timestamptz,
     zustand text NOT NULL CHECK (zustand IN ('staging','abgelegt','abgelehnt_abgelegt','fehler')), format text, UNIQUE (eingang_id, teil_key))`,
  `CREATE INDEX IF NOT EXISTS idk_datei_sha ON idk_datei(sha256)`,
  `CREATE TABLE IF NOT EXISTS idk_beleg (
     id serial PRIMARY KEY, eingangsnummer text NOT NULL UNIQUE, eingang_id integer REFERENCES idk_eingang(id),
     aussteller_firma_id integer REFERENCES org_firma(id), empfaenger_firma_id integer REFERENCES org_firma(id), buchhaltung_id integer REFERENCES org_buchhaltung(id),
     eingangsdatum date NOT NULL, belegart text NOT NULL DEFAULT 'Rechnung' CHECK (belegart IN ('Rechnung','Korrektur','Gutschrift')),
     vorgaenger_id integer REFERENCES idk_beleg(id), aktuelle_version_id integer,
     pruefstatus text NOT NULL CHECK (pruefstatus IN ('klaerung','sachpruefung','freigabe','freigegeben','abgelehnt','ausgeglichen')),
     sperrgrund text, klaergruende jsonb NOT NULL DEFAULT '[]', archiv_zustand text NOT NULL DEFAULT 'staging', erstellt_am timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS idk_version (
     id serial PRIMARY KEY, beleg_id integer NOT NULL REFERENCES idk_beleg(id), nr integer NOT NULL,
     aussteller_id integer REFERENCES org_firma(id), empfaenger_id integer REFERENCES org_firma(id), buchhaltung_id integer REFERENCES org_buchhaltung(id),
     rechnungsnr text, rechnungsnr_norm text, belegdatum date, faellig_am date, waehrung text NOT NULL DEFAULT 'EUR',
     netto numeric(18,2), steuer numeric(18,2), brutto numeric(18,2), zahlbetrag numeric(18,2),
     zahlungsart text NOT NULL DEFAULT 'Überweisung' CHECK (zahlungsart IN ('Überweisung','Lastschrift','bereits bezahlt','Verrechnung','keine Zahlung')),
     glaeubigerkonto_id integer REFERENCES org_bankverbindung(id), original_hash text, quelle_format text,
     daten jsonb NOT NULL DEFAULT '{}', freigabedaten jsonb NOT NULL DEFAULT '{}', versionshash text NOT NULL,
     validierung text NOT NULL CHECK (validierung IN ('ok','warnung','fehler')), pruefbericht_ref text,
     erstellt_am timestamptz NOT NULL DEFAULT now(), erstellt_von integer REFERENCES users(id), UNIQUE (beleg_id, nr))`,
  `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='idk_beleg_version_fk') THEN
     ALTER TABLE idk_beleg ADD CONSTRAINT idk_beleg_version_fk FOREIGN KEY (aktuelle_version_id) REFERENCES idk_version(id); END IF; END $$`,
  `CREATE INDEX IF NOT EXISTS idk_version_dub ON idk_version(empfaenger_id, aussteller_id, rechnungsnr_norm)`,
  // Unveraenderlichkeit fachlicher Versionen
  `CREATE OR REPLACE FUNCTION idk_version_immutable() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'idk_version ist unveränderlich'; END $$ LANGUAGE plpgsql`,
  `DROP TRIGGER IF EXISTS idk_version_noupd ON idk_version`,
  `CREATE TRIGGER idk_version_noupd BEFORE UPDATE OR DELETE ON idk_version FOR EACH ROW EXECUTE FUNCTION idk_version_immutable()`,
  `CREATE TABLE IF NOT EXISTS idk_belegdatei (
     id serial PRIMARY KEY, beleg_id integer NOT NULL REFERENCES idk_beleg(id), version_id integer REFERENCES idk_version(id), datei_id integer NOT NULL REFERENCES idk_datei(id),
     rolle text NOT NULL CHECK (rolle IN ('Original','Anlage','Nachweis')), reihenfolge integer NOT NULL DEFAULT 1, zugeordnet_am timestamptz NOT NULL DEFAULT now(), UNIQUE (datei_id))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idk_belegdatei_ein_original ON idk_belegdatei(beleg_id) WHERE rolle='Original'`,
  `CREATE TABLE IF NOT EXISTS idk_position (
     id serial PRIMARY KEY, version_id integer NOT NULL REFERENCES idk_version(id), pos_nr text NOT NULL, leistung text NOT NULL,
     menge numeric(18,6), einheit text, einzelpreis numeric(18,6), netto numeric(18,2) NOT NULL, steuer_code text, steuer_satz numeric(7,3), steuerbetrag numeric(18,2),
     kostenstelle_ref text, projekt_ref text, UNIQUE (version_id, pos_nr))`,
  `CREATE TABLE IF NOT EXISTS idk_regel (
     id serial PRIMARY KEY, firma_id integer NOT NULL REFERENCES org_firma(id), regel_key text NOT NULL, revision integer NOT NULL, waehrung text NOT NULL DEFAULT 'EUR',
     betrag_von numeric(18,2), betrag_bis numeric(18,2), stufen jsonb NOT NULL, vier_augen boolean NOT NULL DEFAULT true,
     gueltig_ab timestamptz NOT NULL DEFAULT now(), gueltig_bis timestamptz, erstellt_von integer REFERENCES users(id), erstellt_am timestamptz NOT NULL DEFAULT now(),
     UNIQUE (firma_id, regel_key, revision))`,
  `CREATE TABLE IF NOT EXISTS idk_aufgabe (
     id serial PRIMARY KEY, version_id integer NOT NULL REFERENCES idk_version(id), regel_id integer REFERENCES idk_regel(id), stufe integer NOT NULL,
     art text NOT NULL CHECK (art IN ('Sachprüfung','Freigabe','Klärung')), zustaendig_user_id integer REFERENCES users(id),
     erforderliches_recht text NOT NULL, status text NOT NULL CHECK (status IN ('offen','erledigt','zurückgegeben','abgelehnt','ungültig')),
     angelegt_am timestamptz NOT NULL DEFAULT now(), erledigt_am timestamptz, entscheidung_von integer REFERENCES users(id), vertretene_person integer REFERENCES users(id), grund text)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idk_aufgabe_offen_u ON idk_aufgabe(version_id, stufe) WHERE status='offen'`,
  `CREATE TABLE IF NOT EXISTS idk_journal (
     id bigserial PRIMARY KEY, beleg_id integer REFERENCES idk_beleg(id), version_id integer REFERENCES idk_version(id), ereignis text NOT NULL,
     vorher text, nachher text, akteur_id integer REFERENCES users(id), systemquelle text, vertretene_person integer REFERENCES users(id),
     zeit timestamptz NOT NULL DEFAULT now(), grund text, korrelation text NOT NULL, CHECK (akteur_id IS NOT NULL OR systemquelle IS NOT NULL))`,
  `CREATE OR REPLACE FUNCTION idk_journal_appendonly() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'idk_journal ist nur anfügbar'; END $$ LANGUAGE plpgsql`,
  `DROP TRIGGER IF EXISTS idk_journal_noupd ON idk_journal`,
  `CREATE TRIGGER idk_journal_noupd BEFORE UPDATE OR DELETE ON idk_journal FOR EACH ROW EXECUTE FUNCTION idk_journal_appendonly()`,
  `CREATE TABLE IF NOT EXISTS idk_outbox (
     id serial PRIMARY KEY, version_id integer NOT NULL REFERENCES idk_version(id), source_key text NOT NULL, obligation_key text NOT NULL, revision integer NOT NULL,
     payload jsonb NOT NULL, payload_hash text NOT NULL,
     zustand text NOT NULL CHECK (zustand IN ('ausstehend','angenommen','abgewiesen','widerruf_angefragt','widerrufen')),
     versuche integer NOT NULL DEFAULT 0, naechster_versuch timestamptz, receipt_ref text, letzter_fehler text, ziel_status text, ziel_status_am timestamptz, umsatz_hinweis jsonb,
     geaendert_am timestamptz NOT NULL DEFAULT now(), UNIQUE (source_key, obligation_key, revision))`,
  `CREATE TABLE IF NOT EXISTS idk_ausgleich (
     id serial PRIMARY KEY, beleg_id integer NOT NULL REFERENCES idk_beleg(id), betrag numeric(18,2) NOT NULL, waehrung text NOT NULL DEFAULT 'EUR',
     umsatz_ref text NOT NULL, umsatzposition text, wertstellung date NOT NULL, erfasst_von integer NOT NULL REFERENCES users(id), erfasst_am timestamptz NOT NULL DEFAULT now(),
     storno_von integer REFERENCES idk_ausgleich(id), grund text)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idk_ausgleich_u ON idk_ausgleich(beleg_id, umsatz_ref, coalesce(umsatzposition,'')) WHERE storno_von IS NULL`,
];
let done = false;
async function ensureSchema() {
  if (done) return;
  await ensureOrgSchema();
  await q("SELECT pg_advisory_lock(4711002)");
  try { for (const s of SQL) await q(s); } finally { await q("SELECT pg_advisory_unlock(4711002)"); }
  await q(`INSERT INTO idk_einstellung(schluessel, wert) VALUES('schema_version', '1') ON CONFLICT (schluessel) DO NOTHING`);
  done = true;
}
module.exports = { ensureSchema };
