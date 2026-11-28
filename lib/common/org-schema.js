"use strict";
// Allgemeine Stammdaten org_* (Schema-Version 1). Wird idempotent von jedem der
// beiden Plugins angelegt; kein Plugin loescht oder veraendert fremde Daten.
const { q } = require("./db");
const ORG_SQL = [
  `CREATE TABLE IF NOT EXISTS org_firma (
     id serial PRIMARY KEY,
     firma_key text NOT NULL UNIQUE CHECK (firma_key ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
     name text NOT NULL,
     ist_rechnungseingangsfirma boolean NOT NULL DEFAULT false,
     aktiv boolean NOT NULL DEFAULT true,
     ust_id text, registerkennung text, anschrift text)`,
  `CREATE TABLE IF NOT EXISTS org_buchhaltung (
     id serial PRIMARY KEY,
     firma_id integer NOT NULL REFERENCES org_firma(id),
     bh_key text NOT NULL UNIQUE,
     bezeichnung text NOT NULL,
     fibu_mandant text,
     besteuerung text NOT NULL DEFAULT 'Bilanz' CHECK (besteuerung IN ('Bilanz','Ist')),
     aktiv boolean NOT NULL DEFAULT true)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS org_buchhaltung_eine_aktive ON org_buchhaltung(firma_id) WHERE aktiv`,
  `CREATE TABLE IF NOT EXISTS org_eingangsadresse (
     id serial PRIMARY KEY,
     firma_id integer REFERENCES org_firma(id),
     adresse_norm text NOT NULL UNIQUE CHECK (adresse_norm = lower(adresse_norm)),
     bezeichnung text NOT NULL DEFAULT '',
     typ text NOT NULL CHECK (typ IN ('Firmenadresse','Sammeladresse')),
     aktiv boolean NOT NULL DEFAULT true,
     CHECK ((typ='Firmenadresse' AND firma_id IS NOT NULL) OR (typ='Sammeladresse' AND firma_id IS NULL)))`,
  `CREATE TABLE IF NOT EXISTS org_firmenrecht (
     id serial PRIMARY KEY,
     user_id integer NOT NULL REFERENCES users(id),
     firma_id integer REFERENCES org_firma(id),
     recht text NOT NULL CHECK (recht IN ('eingang','sachpruefung','freigabe','zahlungslauf','zahlungsprofil_admin','stammdaten','revision','zentraler_eingang')),
     gueltig_ab timestamptz NOT NULL DEFAULT now(),
     gueltig_bis timestamptz,
     vertretung_fuer integer REFERENCES users(id),
     erteilt_von integer NOT NULL REFERENCES users(id),
     erteilt_am timestamptz NOT NULL DEFAULT now(),
     CHECK ((recht='zentraler_eingang') = (firma_id IS NULL)),
     CHECK (gueltig_bis IS NULL OR gueltig_bis > gueltig_ab),
     CHECK (vertretung_fuer IS NULL OR vertretung_fuer <> user_id))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS org_firmenrecht_offen_u ON org_firmenrecht(user_id, coalesce(firma_id,0), recht, coalesce(vertretung_fuer,0)) WHERE gueltig_bis IS NULL`,
  `CREATE TABLE IF NOT EXISTS org_bankverbindung (
     id serial PRIMARY KEY,
     inhaber_firma_id integer NOT NULL REFERENCES org_firma(id),
     konto_key text NOT NULL UNIQUE,
     kontoinhaber text NOT NULL,
     iban_norm text NOT NULL CHECK (iban_norm ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$'),
     bic text,
     waehrung text NOT NULL DEFAULT 'EUR',
     pruefstatus text NOT NULL DEFAULT 'ungeprüft' CHECK (pruefstatus IN ('ungeprüft','bestätigt','gesperrt')),
     geprueft_von integer REFERENCES users(id),
     geprueft_am timestamptz,
     nachweis_ref text,
     erfasst_von integer REFERENCES users(id),
     erfasst_am timestamptz NOT NULL DEFAULT now(),
     aktiv boolean NOT NULL DEFAULT true,
     CHECK (pruefstatus <> 'bestätigt' OR (geprueft_von IS NOT NULL AND geprueft_am IS NOT NULL AND coalesce(nachweis_ref,'') <> '')))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS org_bankverbindung_aktiv_u ON org_bankverbindung(inhaber_firma_id, iban_norm) WHERE aktiv`,
  `COMMENT ON TABLE org_firma IS 'org-schema 1 (saltcorn-invoicedesk / saltcorn-hibiscus)'`,
];
async function ensureOrgSchema() {
  // Advisory-Lock verhindert parallele Anlage durch beide Plugins
  await q("SELECT pg_advisory_lock(4711001)");
  try { for (const s of ORG_SQL) await q(s); } finally { await q("SELECT pg_advisory_unlock(4711001)"); }
}
module.exports = { ensureOrgSchema };
