"use strict";
// Rechnungseingang: Phase 1 Sichern (Transport -> Ablage), Phase 2 Verarbeiten (Erkennung -> Belege)
const { q, one, tx } = require("./common/db");
const { sha256 } = require("./common/crypto");
const { normIban } = require("./common/iban");
const { isoDate } = require("./common/html");
const archive = require("./archive");
const naming = require("./naming");
const settings = require("./settings");
const erkennung = require("./erkennung");
const W = require("./workflow");
const J = require("./journal");

// Empfaengerhinweis aus Zustellweg: fester Kanal > Firmenadresse; Sammeladresse = kein Hinweis
async function hintFromAddresses(kanal, adressen) {
  if (kanal && kanal.feste_firma_id) return { firma_id: kanal.feste_firma_id, adresse_id: null, adresse: null };
  const norm = [...new Set((adressen || []).map((a) => String(a || "").trim().toLowerCase()).filter(Boolean))];
  if (!norm.length) return { firma_id: null };
  const rows = await q("SELECT * FROM org_eingangsadresse WHERE aktiv AND adresse_norm = ANY($1)", [norm]);
  const firms = [...new Set(rows.filter((r) => r.typ === "Firmenadresse").map((r) => r.firma_id))];
  const first = rows[0] || null;
  if (firms.length === 1) return { firma_id: firms[0], adresse_id: rows.find((r) => r.firma_id === firms[0]).id, adresse: rows.find((r) => r.firma_id === firms[0]).adresse_norm };
  return { firma_id: null, adresse_id: first ? first.id : null, adresse: first ? first.adresse_norm : norm[0], mehrdeutig: firms.length > 1 };
}

async function sichern({ kanal, import_key, meta = {}, files, user_id }) {
  const hint = await hintFromAddresses(kanal, meta.adressen);
  let e = await one(`INSERT INTO idk_eingang(kanal_id,import_key,uidvalidity,uid,message_id,empfangen_am,absender_mail,zugestellte_adresse,betreff,adresse_id,firma_hint_id,zustand,erfasst_von,fehlergrund)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'reserviert',$12,$13) ON CONFLICT (import_key) DO NOTHING RETURNING *`,
    [kanal.id, import_key, meta.uidvalidity || null, meta.uid || null, meta.message_id || null, meta.empfangen_am || new Date(), meta.absender || null, hint.adresse || (meta.adressen || [])[0] || null,
      meta.betreff || null, hint.adresse_id || null, hint.firma_id || null, user_id || null, hint.mehrdeutig ? "Zustelladressen mehrerer Firmen" : null]);
  if (!e) {
    e = await one("SELECT * FROM idk_eingang WHERE import_key=$1", [import_key]);
    if (!["reserviert", "fehler"].includes(e.zustand)) return { eingang: e, neu: false };
  }
  try {
    for (const f of files) {
      const hash = sha256(f.buffer);
      let d = await one("SELECT * FROM idk_datei WHERE eingang_id=$1 AND teil_key=$2", [e.id, f.teil_key]);
      if (d && d.gesichert_am) continue;
      const rel = await naming.stagingPath(e, f.teil_key, f.name);
      const r = await archive.put(rel, f.buffer);
      if (d) await q("UPDATE idk_datei SET speicher_ref=$2, sha256=$3, bytes=$4, gesichert_am=now(), zustand='staging' WHERE id=$1", [d.id, r.ref, hash, f.buffer.length]);
      else await q(`INSERT INTO idk_datei(eingang_id,teil_key,originalname,mime,bytes,sha256,speicher_key,speicher_ref,gesichert_am,zustand) VALUES($1,$2,$3,$4,$5,$6,'smb',$7,now(),'staging')`,
        [e.id, f.teil_key, String(f.name || "datei").slice(0, 200), f.mime || "application/octet-stream", f.buffer.length, hash, r.ref]);
    }
    e = await one("UPDATE idk_eingang SET zustand=$2, fehlergrund=$3 WHERE id=$1 RETURNING *", [e.id, files.length ? "gesichert" : "ohne_beleg", hint.mehrdeutig ? "Zustelladressen mehrerer Firmen" : null]);
    return { eingang: e, neu: true };
  } catch (err) {
    await q("UPDATE idk_eingang SET zustand='fehler', fehlergrund=$2 WHERE id=$1", [e.id, "Ablage: " + err.message]);
    throw err;
  }
}

async function ownData() {
  const firms = await q("SELECT id, firma_key, name, ust_id FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv");
  const ibans = (await q("SELECT b.iban_norm FROM org_bankverbindung b JOIN org_firma f ON f.id=b.inhaber_firma_id WHERE f.ist_rechnungseingangsfirma")).map((r) => r.iban_norm);
  return { firms, ibans };
}
const nName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
// Belegempfaenger aus Dokument bestimmen. Bei Widerspruch zum Zustellweg bleibt der
// Beleg ohne Empfaenger in der zentralen Klaerung (keine Sicht fuer die falsche Firma).
async function recipientFromDoc(rec, own) {
  const d = rec.daten || {};
  const k = d.kaeufer || {};
  const hits = new Set();
  const ust = (s) => String(s || "").toUpperCase().replace(/\s/g, "");
  if (k.ust_id) own.firms.filter((f) => f.ust_id && ust(f.ust_id) === ust(k.ust_id)).forEach((f) => hits.add(f.id));
  if (!hits.size && k.email) { const a = await one("SELECT firma_id FROM org_eingangsadresse WHERE adresse_norm=$1 AND typ='Firmenadresse' AND aktiv", [String(k.email).toLowerCase()]); if (a) hits.add(a.firma_id); }
  if (!hits.size && k.name) own.firms.filter((f) => nName(f.name) === nName(k.name)).forEach((f) => hits.add(f.id));
  if (!hits.size && rec.text) {
    const T = rec.text.toUpperCase().replace(/\s/g, "");
    own.firms.filter((f) => f.ust_id && T.includes(ust(f.ust_id))).forEach((f) => hits.add(f.id));
    if (!hits.size) { const tn = nName(rec.text); own.firms.filter((f) => f.name && tn.includes(nName(f.name))).forEach((f) => hits.add(f.id)); }
  }
  return [...hits];
}

async function verarbeiten(eingangId) {
  const e = await one("SELECT * FROM idk_eingang WHERE id=$1", [eingangId]);
  if (!e || e.zustand !== "gesichert") return { skipped: true };
  const lock = await one("SELECT pg_try_advisory_lock(4711100, $1) AS ok", [e.id]);
  if (!lock.ok) return { skipped: true };
  try {
    const files = await q("SELECT * FROM idk_datei WHERE eingang_id=$1 AND zustand='staging' ORDER BY id", [e.id]);
    const own = await ownData();
    const maxMb = (await settings.get("erkennung")).max_mb || 25;
    const recs = [];
    for (const f of files) {
      let rec;
      try {
        if (f.bytes > maxMb * 1024 * 1024) throw new Error(`Datei größer als ${maxMb} MB`);
        const buf = await archive.get(f.speicher_ref);
        if (sha256(buf) !== f.sha256) throw new Error("Prüfsumme der gesicherten Datei abweichend");
        rec = await erkennung.recognize({ name: f.originalname, mime: f.mime, buffer: buf }, { ownIbans: own.ibans });
      } catch (err) { rec = { kind: erkennung.kind(f.originalname, f.mime, Buffer.alloc(0)), istRechnung: /\.xml$/i.test(f.originalname), daten: { xml_fehler: err.message }, positionen: [], fehler: err.message }; }
      await q("UPDATE idk_datei SET format=$2 WHERE id=$1", [f.id, rec.quelle_format || rec.kind]);
      recs.push({ f, rec });
    }
    // Gruppieren: E-Rechnungen und Rechnungs-PDF sind Originale; Rest Anlagen
    const originals = recs.filter((x) => x.rec.kind === "xml" || x.rec.eingebettet);
    const others = recs.filter((x) => !originals.includes(x));
    const groups = originals.map((x) => ({ orig: x, anlagen: [] }));
    for (const x of others) {
      const nr = W.normNr(x.rec.daten.rechnungsnr);
      const match = groups.find((g) => nr && W.normNr(g.orig.rec.daten.rechnungsnr) === nr) || (groups.length === 1 && x.rec.kind === "pdf" && (!nr || !x.rec.istRechnung) ? groups[0] : null);
      if (match) match.anlagen.push(x);
      else if ((x.rec.kind === "pdf" || x.rec.kind === "image") && x.rec.istRechnung) groups.push({ orig: x, anlagen: [] });
      else if (groups.length) groups[0].anlagen.push(x);
      else groups.push({ orig: x, anlagen: [], keinBeleg: true });
    }
    const created = [];
    for (const g of groups) created.push(await createBeleg(e, g, own));
    await q("UPDATE idk_eingang SET zustand=$2 WHERE id=$1", [e.id, groups.length ? (created.some((b) => b.pruefstatus === "klaerung") ? "klaerung" : "verarbeitet") : "ohne_beleg"]);
    return { belege: created.map((b) => b.eingangsnummer) };
  } catch (err) {
    await q("UPDATE idk_eingang SET zustand='fehler', fehlergrund=$2 WHERE id=$1", [e.id, "Verarbeitung: " + err.message]);
    throw err;
  } finally { await q("SELECT pg_advisory_unlock(4711100, $1)", [e.id]); }
}

async function createBeleg(e, g, own) {
  const { f, rec } = g.orig;
  const d = rec.daten || {};
  const docFirms = await recipientFromDoc(rec, own);
  return tx(async (c) => {
    let empf = null; const daten = { ...d, positionen: undefined, text: undefined };
    if (e.firma_hint_id && docFirms.length && !docFirms.includes(e.firma_hint_id)) { empf = null; daten.empfaenger_zustellung_id = e.firma_hint_id; daten.empfaenger_konflikt = `Zustellung an ${await key(c, e.firma_hint_id)}, Beleg an ${await key(c, docFirms[0])}`; }
    else if (e.firma_hint_id) empf = e.firma_hint_id;
    else if (docFirms.length === 1) empf = docFirms[0];
    else if (docFirms.length > 1) daten.empfaenger_mehrdeutig = true;
    if (g.keinBeleg) daten.kein_beleg = true;
    const v = d.verkaeufer || {};
    const ustCands = (d.ust_ids || []).filter((u) => !own.firms.some((o) => o.ust_id && o.ust_id.replace(/\s/g, "").toUpperCase() === u.toUpperCase()));
    const supplierName = v.name || d.aussteller_name || null;
    const aussteller = await W.resolveSupplier(c, { name: supplierName, ust_id: v.ust_id || ustCands[0] || null, iban: (d.zahlung || {}).iban || d.iban });
    const z = d.zahlung || {};
    const iban = normIban(z.iban || d.iban || "") || null;
    daten.iban = iban; daten.bic = z.bic || d.bic || null; daten.kontoinhaber = z.kontoinhaber || supplierName; daten.verwendungszweck = z.verwendungszweck || null;
    daten.lieferant = { name: supplierName, ust_id: v.ust_id || ustCands[0] || null, anschrift: v.anschrift || null };
    if (d.kaeufer) daten.empfaenger_beleg = d.kaeufer;
    const zahlungsart = z.code ? z.art : d.zahlungsart || "Überweisung";
    const konto = zahlungsart === "Überweisung" && iban && aussteller ? await W.resolveBank(c, aussteller, { iban, bic: daten.bic, kontoinhaber: daten.kontoinhaber }, null) : null;
    const bh = empf && !daten.empfaenger_konflikt ? await one("SELECT id FROM org_buchhaltung WHERE firma_id=$1 AND aktiv", [empf], c) : null;
    const eingangsdatum = isoDate(e.empfangen_am);
    const nr = await require("./settings").nextNumber(c, eingangsdatum.slice(0, 4));
    const belegart = d.belegart || "Rechnung";
    const b = await one("INSERT INTO idk_beleg(eingangsnummer,eingang_id,eingangsdatum,belegart,pruefstatus) VALUES($1,$2,$3,$4,'klaerung') RETURNING *", [nr, e.id, eingangsdatum, belegart], c);
    if (d.vorgaenger_nr && aussteller) {
      const vg = await one("SELECT b.id FROM idk_beleg b JOIN idk_version v ON v.id=b.aktuelle_version_id WHERE v.aussteller_id=$1 AND v.rechnungsnr_norm=$2 AND b.id<>$3 LIMIT 1", [aussteller, W.normNr(d.vorgaenger_nr), b.id], c);
      if (vg) await q("UPDATE idk_beleg SET vorgaenger_id=$2 WHERE id=$1", [b.id, vg.id], c);
    }
    const ver = await W.createVersion(c, b.id, {
      aussteller_id: aussteller, empfaenger_id: empf, buchhaltung_id: bh ? bh.id : null, rechnungsnr: d.rechnungsnr || null, belegdatum: d.belegdatum || null, faellig_am: d.faellig_am || null,
      waehrung: d.waehrung || "EUR", netto: d.netto, steuer: d.steuer, brutto: d.brutto, zahlbetrag: d.zahlbetrag || d.brutto, zahlungsart, glaeubigerkonto_id: konto ? konto.id : null,
      original_hash: f.sha256, quelle_format: rec.quelle_format || rec.kind, daten }, null, rec.positionen || []);
    await q("INSERT INTO idk_belegdatei(beleg_id,version_id,datei_id,rolle,reihenfolge) VALUES($1,$2,$3,'Original',1)", [b.id, ver.id, f.id], c);
    let i = 1;
    for (const a of g.anlagen) await q("INSERT INTO idk_belegdatei(beleg_id,version_id,datei_id,rolle,reihenfolge) VALUES($1,$2,$3,'Anlage',$4)", [b.id, ver.id, a.f.id, i++], c);
    await J.log(c, { beleg_id: b.id, version_id: ver.id, ereignis: "Eingang erfasst", nachher: `${rec.quelle_format || rec.kind}`, systemquelle: "erkennung", grund: e.betreff || null });
    await W.refresh(c, b.id, { systemquelle: "erkennung" });
    return one("SELECT * FROM idk_beleg WHERE id=$1", [b.id], c);
  });
}
const key = async (c, id) => ((await one("SELECT firma_key FROM org_firma WHERE id=$1", [id], c)) || {}).firma_key;

// Upload (Rueckfallebene): ein Eingang je Upload-Vorgang
async function upload({ user, firma_id, files }) {
  let kanal = await one("SELECT * FROM idk_kanal WHERE kanal_key='upload'");
  if (!kanal) kanal = await one("INSERT INTO idk_kanal(kanal_key,typ,adapter_ref) VALUES('upload','manuell','upload') ON CONFLICT (kanal_key) DO UPDATE SET typ='manuell' RETURNING *");
  const import_key = `upload:${user.id}:${Date.now()}:${require("crypto").randomBytes(4).toString("hex")}`;
  const { eingang } = await sichern({ kanal: { ...kanal, feste_firma_id: firma_id || null }, import_key, user_id: user.id,
    meta: { empfangen_am: new Date(), absender: user.email, betreff: "Datei-Upload", adressen: [] }, files: files.map((f, i) => ({ teil_key: String(i + 1), ...f })) });
  return eingang;
}
async function verarbeiteOffene(limit = 20) {
  const rows = await q("SELECT id FROM idk_eingang WHERE zustand='gesichert' ORDER BY id LIMIT $1", [limit]);
  const out = [];
  for (const r of rows) { try { out.push(await verarbeiten(r.id)); } catch (e) { out.push({ error: e.message }); } }
  return out;
}
module.exports = { sichern, verarbeiten, upload, verarbeiteOffene, hintFromAddresses, _createBeleg: createBeleg };
