"use strict";
// Fachlicher Ablauf: Versionen, Klaergruende, Regeln, Pruef-/Freigabestufen, Ablage, Ausgleich
const { q, one, tx } = require("./common/db");
const { hashJson } = require("./common/crypto");
const { toCents, fromCents } = require("./common/money");
const { normIban, validIban } = require("./common/iban");
const { keyOf } = require("./common/org-ui");
const J = require("./journal");
const archive = require("./archive");
const naming = require("./naming");

class Fehler extends Error {}
const normNr = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+/, "");
const BLOCK = { EMPF_UNBEKANNT: "Empfängerfirma unbekannt", EMPF_KONFLIKT: "Zustelladresse und Belegempfänger widersprechen sich", EMPF_MEHRDEUTIG: "Mehrere eigene Firmen im Beleg erkannt",
  DUBLETTE: "Dublettenverdacht (gleicher Lieferant und gleiche Rechnungsnummer)", PFLICHT: "Pflichtangaben fehlen", XML_FEHLER: "E-Rechnung nicht lesbar", KEINE_REGEL: "Keine eindeutige Freigaberegel",
  BH_FEHLT: "Keine aktive Buchhaltung der Empfängerfirma", ZURUECK: "Von der Sachprüfung zurückgegeben", KEIN_BELEG: "Kein Rechnungsinhalt erkannt", ZAHLDATEN: "Zahlungsdaten unvollständig" };
const HINT = { IBAN_NEU: "Lieferanten-IBAN noch nicht bestätigt (vor Freigabe erforderlich)", HASH_DUBLETTE: "Identische Datei bereits vorhanden (nur Hinweis)", OCR: "Daten per Texterkennung ermittelt – sorgfältig prüfen",
  SUMME: "Summenprüfung auffällig", TEILZAHLUNG: "Teilzahlung erfasst – Restbetrag offen" };

// ---------- Lieferant / Bankverbindung ----------
async function resolveSupplier(c, { name, ust_id, iban }) {
  if (ust_id) { const f = await one("SELECT id FROM org_firma WHERE upper(replace(ust_id,' ',''))=$1 ORDER BY ist_rechnungseingangsfirma, id LIMIT 1", [String(ust_id).toUpperCase().replace(/\s/g, "")], c); if (f) return f.id; }
  if (iban) { const f = await one("SELECT inhaber_firma_id AS id FROM org_bankverbindung WHERE iban_norm=$1 AND aktiv ORDER BY id DESC LIMIT 1", [normIban(iban)], c); if (f) return f.id; }
  if (!name) return null;
  const n = await one("SELECT id FROM org_firma WHERE lower(regexp_replace(name,'\\s+',' ','g'))=lower(regexp_replace($1,'\\s+',' ','g')) ORDER BY id LIMIT 1", [name.trim()], c);
  if (n) return n.id;
  let key = keyOf(name).slice(0, 28), k = key, i = 2;
  while (await one("SELECT 1 FROM org_firma WHERE firma_key=$1", [k], c)) k = `${key}-${i++}`;
  const r = await one("INSERT INTO org_firma(firma_key,name,ist_rechnungseingangsfirma,ust_id) VALUES($1,$2,false,$3) RETURNING id", [k, name.trim().slice(0, 200), ust_id || null], c);
  return r.id;
}
async function resolveBank(c, firmaId, { iban, bic, kontoinhaber }, userId) {
  if (!firmaId || !iban || !validIban(iban)) return null;
  const i = normIban(iban);
  const ex = await one("SELECT * FROM org_bankverbindung WHERE inhaber_firma_id=$1 AND iban_norm=$2 AND aktiv", [firmaId, i], c);
  if (ex) return ex;
  const f = await one("SELECT firma_key, name FROM org_firma WHERE id=$1", [firmaId], c);
  let key = keyOf(`${f.firma_key}-${i.slice(-6)}`), k = key, n = 2;
  while (await one("SELECT 1 FROM org_bankverbindung WHERE konto_key=$1", [k], c)) k = `${key}-${n++}`;
  return one("INSERT INTO org_bankverbindung(inhaber_firma_id,konto_key,kontoinhaber,iban_norm,bic,erfasst_von) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
    [firmaId, k, kontoinhaber || f.name, i, bic ? String(bic).toUpperCase() : null, userId || null], c);
}

// ---------- Versionen ----------
const HASHED = ["aussteller_id", "empfaenger_id", "buchhaltung_id", "rechnungsnr", "belegdatum", "faellig_am", "waehrung", "netto", "steuer", "brutto", "zahlbetrag", "zahlungsart", "glaeubigerkonto_id", "original_hash", "daten"];
async function createVersion(c, belegId, v, userId, positionen = []) {
  const last = await one("SELECT coalesce(max(nr),0) AS nr FROM idk_version WHERE beleg_id=$1", [belegId], c);
  const rec = { ...v };
  for (const k of ["netto", "steuer", "brutto", "zahlbetrag"]) rec[k] = rec[k] == null || rec[k] === "" ? null : fromCents(toCents(rec[k]));
  if (rec.zahlbetrag == null && rec.brutto != null) rec.zahlbetrag = rec.brutto;
  const snap = {}; for (const k of HASHED) snap[k] = rec[k] == null ? null : rec[k];
  snap.positionen = positionen.map((p) => [p.pos_nr, p.leistung, p.netto]);
  const vh = hashJson(snap);
  const val = !rec.rechnungsnr || !rec.belegdatum || rec.brutto == null || !rec.aussteller_id ? "fehler" : (rec.daten && rec.daten.hinweise && rec.daten.hinweise.length) ? "warnung" : "ok";
  const row = await one(`INSERT INTO idk_version(beleg_id,nr,aussteller_id,empfaenger_id,buchhaltung_id,rechnungsnr,rechnungsnr_norm,belegdatum,faellig_am,waehrung,netto,steuer,brutto,zahlbetrag,
      zahlungsart,glaeubigerkonto_id,original_hash,quelle_format,daten,versionshash,validierung,erstellt_von) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
    [belegId, last.nr + 1, rec.aussteller_id || null, rec.empfaenger_id || null, rec.buchhaltung_id || null, rec.rechnungsnr || null, normNr(rec.rechnungsnr) || null, rec.belegdatum || null, rec.faellig_am || null,
      rec.waehrung || "EUR", rec.netto, rec.steuer, rec.brutto, rec.zahlbetrag, rec.zahlungsart || "Überweisung", rec.glaeubigerkonto_id || null, rec.original_hash || null, rec.quelle_format || null,
      JSON.stringify(rec.daten || {}), vh, val, userId || null], c);
  let i = 0;
  for (const p of positionen) {
    i++;
    await q(`INSERT INTO idk_position(version_id,pos_nr,leistung,menge,einheit,einzelpreis,netto,steuer_code,steuer_satz) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
      [row.id, String(p.pos_nr || i).slice(0, 20), String(p.leistung || "").slice(0, 500), numOrNull(p.menge), p.einheit || null, numOrNull(p.einzelpreis), numOrNull(p.netto) || 0, p.steuer_code || null, numOrNull(p.steuer_satz)], c);
  }
  await q("UPDATE idk_beleg SET aktuelle_version_id=$2, aussteller_firma_id=$3, empfaenger_firma_id=$4, buchhaltung_id=$5 WHERE id=$1", [belegId, row.id, row.aussteller_id, row.empfaenger_id, row.buchhaltung_id], c);
  return row;
}
const numOrNull = (v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(",", ".")); return isFinite(n) ? n : null; };

// ---------- Klaergruende ----------
async function computeReasons(c, beleg, v) {
  const d = v.daten || {};
  const res = [];
  const add = (code, extra) => res.push({ code, text: (BLOCK[code] || HINT[code]) + (extra ? ` – ${extra}` : ""), blockierend: !!BLOCK[code] });
  const cleared = new Set((d.geklaert || []).map((x) => x.code));
  if (d.xml_fehler) add("XML_FEHLER", d.xml_fehler);
  if (d.kein_beleg && !cleared.has("KEIN_BELEG")) add("KEIN_BELEG");
  if (d.empfaenger_konflikt && !d.empfaenger_bestaetigt) add("EMPF_KONFLIKT", d.empfaenger_konflikt);
  else if (!v.empfaenger_id) add(d.empfaenger_mehrdeutig ? "EMPF_MEHRDEUTIG" : "EMPF_UNBEKANNT");
  const missing = [!v.rechnungsnr && "Rechnungsnummer", !v.belegdatum && "Rechnungsdatum", v.brutto == null && "Bruttobetrag", !v.aussteller_id && "Aussteller"].filter(Boolean);
  if (missing.length) add("PFLICHT", missing.join(", "));
  if (v.empfaenger_id && !v.buchhaltung_id) add("BH_FEHLT");
  if (v.empfaenger_id && v.aussteller_id && v.rechnungsnr_norm && !cleared.has("DUBLETTE")) {
    const dup = await q(`SELECT b.eingangsnummer FROM idk_beleg b JOIN idk_version v ON v.id=b.aktuelle_version_id WHERE b.id<>$1 AND b.pruefstatus<>'abgelehnt'
        AND v.empfaenger_id=$2 AND v.aussteller_id=$3 AND v.rechnungsnr_norm=$4`, [beleg.id, v.empfaenger_id, v.aussteller_id, v.rechnungsnr_norm], c);
    if (dup.length) add("DUBLETTE", dup.map((x) => x.eingangsnummer).join(", "));
  }
  if (beleg.pruefstatus === "klaerung" && d.zurueck && !cleared.has("ZURUECK")) add("ZURUECK", d.zurueck);
  if (v.zahlungsart === "Überweisung" && beleg.belegart !== "Gutschrift") {
    if (!v.glaeubigerkonto_id) add("ZAHLDATEN", "IBAN des Lieferanten fehlt");
    else {
      const b = await one("SELECT pruefstatus, aktiv FROM org_bankverbindung WHERE id=$1", [v.glaeubigerkonto_id], c);
      if (!b || !b.aktiv || b.pruefstatus === "gesperrt") add("ZAHLDATEN", "Bankverbindung gesperrt/inaktiv");
      else if (b.pruefstatus !== "bestätigt") add("IBAN_NEU");
    }
  }
  if (v.original_hash) {
    const h = await q("SELECT 1 FROM idk_datei d JOIN idk_belegdatei bd ON bd.datei_id=d.id WHERE d.sha256=$1 AND bd.beleg_id<>$2 LIMIT 1", [v.original_hash, beleg.id], c);
    if (h.length) add("HASH_DUBLETTE");
  }
  if (/OCR/.test(v.quelle_format || "")) add("OCR");
  if ((d.hinweise || []).some((h) => /Summen/.test(h))) add("SUMME");
  return res;
}

// ---------- Regeln ----------
async function findRule(c, firmaId, brutto, waehrung = "EUR") {
  const rows = await q(`SELECT * FROM idk_regel r WHERE firma_id=$1 AND waehrung=$2 AND gueltig_ab<=now() AND (gueltig_bis IS NULL OR gueltig_bis>now())
      AND (betrag_von IS NULL OR $3::numeric>=betrag_von) AND (betrag_bis IS NULL OR $3::numeric<=betrag_bis)
      AND revision=(SELECT max(revision) FROM idk_regel x WHERE x.firma_id=r.firma_id AND x.regel_key=r.regel_key)`, [firmaId, waehrung, Math.abs(Number(brutto) || 0)], c);
  return rows.length === 1 ? rows[0] : { fehler: rows.length ? "Mehrere Regeln treffen zu: " + rows.map((r) => r.regel_key).join(", ") : "Keine gültige Regel" };
}

// Zustand nach Erfassung/Aenderung neu bestimmen (innerhalb Transaktion)
async function refresh(c, belegId, actor, { neueVersion = false } = {}) {
  const b = await one("SELECT * FROM idk_beleg WHERE id=$1 FOR UPDATE", [belegId], c);
  const v = await one("SELECT * FROM idk_version WHERE id=$1", [b.aktuelle_version_id], c);
  if (["freigegeben", "abgelehnt", "ausgeglichen"].includes(b.pruefstatus)) return b;
  const reasons = await computeReasons(c, b, v);
  let blocking = reasons.filter((r) => r.blockierend);
  let rule = null;
  if (!blocking.length) {
    rule = await findRule(c, v.empfaenger_id, v.brutto, v.waehrung);
    if (rule.fehler) { reasons.push({ code: "KEINE_REGEL", text: BLOCK.KEINE_REGEL + " – " + rule.fehler, blockierend: true }); blocking = [1]; rule = null; }
  }
  const vorher = b.pruefstatus;
  if (neueVersion) await q("UPDATE idk_aufgabe SET status='ungültig', erledigt_am=now(), grund='neue Version' WHERE version_id IN (SELECT id FROM idk_version WHERE beleg_id=$1) AND version_id<>$2 AND status='offen'", [belegId, v.id], c);
  if (blocking.length) {
    await q("UPDATE idk_aufgabe SET status='ungültig', erledigt_am=now(), grund='Klärung erforderlich' WHERE version_id=$1 AND status='offen' AND art<>'Klärung'", [v.id], c);
    const open = await one("SELECT id FROM idk_aufgabe WHERE version_id=$1 AND art='Klärung' AND status='offen'", [v.id], c);
    if (!open) await q("INSERT INTO idk_aufgabe(version_id,stufe,art,erforderliches_recht,status) VALUES($1,0,'Klärung',$2,'offen')", [v.id, v.empfaenger_id ? "eingang" : "zentraler_eingang"], c);
    await q("UPDATE idk_beleg SET pruefstatus='klaerung', klaergruende=$2 WHERE id=$1", [belegId, JSON.stringify(reasons)], c);
    if (vorher !== "klaerung") await J.log(c, { beleg_id: belegId, version_id: v.id, ereignis: "Klärung", vorher, nachher: "klaerung", ...actor, grund: blocking.map((r) => r.text).filter(Boolean).join("; ") });
    return b;
  }
  await q("UPDATE idk_aufgabe SET status='erledigt', erledigt_am=now(), entscheidung_von=$2, grund='Klärung abgeschlossen' WHERE version_id=$1 AND art='Klärung' AND status='offen'", [v.id, actor.akteur_id || null], c);
  const open = await one("SELECT * FROM idk_aufgabe WHERE version_id=$1 AND status='offen' AND art<>'Klärung'", [v.id], c);
  if (!open) {
    const stufen = rule.stufen || [];
    await q("INSERT INTO idk_aufgabe(version_id,regel_id,stufe,art,erforderliches_recht,status) VALUES($1,$2,1,$3,$4,'offen')", [v.id, rule.id, stufen[0].art, stufen[0].recht], c);
  }
  await q("UPDATE idk_beleg SET pruefstatus=$2, klaergruende=$3 WHERE id=$1", [belegId, open && open.stufe > 1 ? "freigabe" : "sachpruefung", JSON.stringify(reasons)], c);
  if (vorher !== "sachpruefung") await J.log(c, { beleg_id: belegId, version_id: v.id, ereignis: "Prüfung gestartet", vorher, nachher: "sachpruefung", ...actor, grund: rule ? `Regel ${rule.regel_key} Rev. ${rule.revision}` : null });
  return b;
}

// ---------- Entscheidungen ----------
async function decide(ctx, { aufgabe_id, version_id, entscheidung, grund }) {
  const post = await tx(async (c) => {
    const a = await one("SELECT * FROM idk_aufgabe WHERE id=$1 FOR UPDATE", [aufgabe_id], c);
    if (!a || a.status !== "offen") throw new Fehler("Aufgabe ist nicht mehr offen.");
    const v = await one("SELECT * FROM idk_version WHERE id=$1", [a.version_id], c);
    const b = await one("SELECT * FROM idk_beleg WHERE id=$1 FOR UPDATE", [v.beleg_id], c);
    if (Number(version_id) !== v.id || b.aktuelle_version_id !== v.id) throw new Fehler("Die angezeigte Version ist veraltet. Bitte neu laden.");
    if (a.art === "Klärung") throw new Fehler("Klärungsaufgaben werden über die Belegakte abgeschlossen.");
    if (!["sachpruefung", "freigabe"].includes(b.pruefstatus)) throw new Fehler("Beleg ist nicht in Prüfung.");
    const right = ctx.right(b.empfaenger_firma_id, a.erforderliches_recht);
    if (!right) throw new Fehler("Ihnen fehlt das Recht „" + a.erforderliches_recht + "“ für diese Firma.");
    if (a.zustaendig_user_id && a.zustaendig_user_id !== ctx.uid && right.vertretung_fuer !== a.zustaendig_user_id) throw new Fehler("Aufgabe ist einer anderen Person zugewiesen.");
    const rule = a.regel_id ? await one("SELECT * FROM idk_regel WHERE id=$1", [a.regel_id], c) : null;
    const me = [ctx.uid, right.vertretung_fuer].filter(Boolean);
    if (!grund && entscheidung !== "ok") throw new Fehler("Bitte einen Grund angeben.");
    // Vier-Augen: niemand (auch nicht vertretungsweise) entscheidet zwei Stufen derselben Version
    const prior = await q("SELECT entscheidung_von, vertretene_person FROM idk_aufgabe WHERE version_id=$1 AND status='erledigt' AND art<>'Klärung'", [v.id], c);
    const priorSet = new Set(prior.flatMap((p) => [p.entscheidung_von, p.vertretene_person]).filter(Boolean));
    if (entscheidung === "ok" && (rule ? rule.vier_augen : true)) {
      if (me.some((x) => priorSet.has(x))) throw new Fehler("Vier-Augen-Prinzip: Sie haben (ggf. als Vertretung) bereits eine Stufe dieser Version entschieden.");
      if (a.art === "Freigabe" && v.erstellt_von && me.includes(v.erstellt_von)) throw new Fehler("Vier-Augen-Prinzip: Wer die Belegdaten zuletzt geändert hat, darf nicht freigeben.");
    }
    const actor = { akteur_id: ctx.uid, vertretene_person: right.vertretung_fuer || null };
    if (entscheidung === "ok") {
      const stufen = (rule && rule.stufen) || [];
      const next = stufen[a.stufe];
      if (!next) await checkPaymentReady(c, b, v);
      await q("UPDATE idk_aufgabe SET status='erledigt', erledigt_am=now(), entscheidung_von=$2, vertretene_person=$3, grund=$4 WHERE id=$1", [a.id, ctx.uid, actor.vertretene_person, grund || null], c);
      await J.log(c, { beleg_id: b.id, version_id: v.id, ereignis: `${a.art} Stufe ${a.stufe} erteilt`, ...actor, grund });
      if (next) {
        await q("INSERT INTO idk_aufgabe(version_id,regel_id,stufe,art,erforderliches_recht,status) VALUES($1,$2,$3,$4,$5,'offen')", [v.id, a.regel_id, a.stufe + 1, next.art, next.recht], c);
        await q("UPDATE idk_beleg SET pruefstatus='freigabe' WHERE id=$1", [b.id], c);
        return { beleg_id: b.id };
      }
      await q("UPDATE idk_beleg SET pruefstatus='freigegeben' WHERE id=$1", [b.id], c);
      await J.log(c, { beleg_id: b.id, version_id: v.id, ereignis: "Freigegeben", vorher: b.pruefstatus, nachher: "freigegeben", ...actor });
      await require("./outbox").createForApproval(c, b, v, ctx.uid);
      return { beleg_id: b.id, archiv: true, outbox: true };
    }
    if (entscheidung === "zurueck") {
      await q("UPDATE idk_aufgabe SET status='zurückgegeben', erledigt_am=now(), entscheidung_von=$2, vertretene_person=$3, grund=$4 WHERE id=$1", [a.id, ctx.uid, actor.vertretene_person, grund], c);
      await J.log(c, { beleg_id: b.id, version_id: v.id, ereignis: `${a.art} Stufe ${a.stufe} zurückgegeben`, ...actor, grund });
      // Rueckgabe erzeugt eine neue (inhaltsgleiche) Version, damit fruehere Entscheidungen verfallen
      const daten = { ...(v.daten || {}), zurueck: grund, geklaert: ((v.daten || {}).geklaert || []).filter((x) => x.code !== "ZURUECK") };
      const pos = await q("SELECT * FROM idk_position WHERE version_id=$1 ORDER BY id", [v.id], c);
      await createVersion(c, b.id, { ...v, daten }, null, pos);
      await q("UPDATE idk_beleg SET pruefstatus='klaerung' WHERE id=$1", [b.id], c);
      await refresh(c, b.id, actor, { neueVersion: true });
      return { beleg_id: b.id };
    }
    if (entscheidung === "ablehnen") {
      await q("UPDATE idk_aufgabe SET status='abgelehnt', erledigt_am=now(), entscheidung_von=$2, vertretene_person=$3, grund=$4 WHERE id=$1", [a.id, ctx.uid, actor.vertretene_person, grund], c);
      await q("UPDATE idk_aufgabe SET status='ungültig', erledigt_am=now() WHERE version_id=$1 AND status='offen'", [v.id], c);
      await q("UPDATE idk_beleg SET pruefstatus='abgelehnt', sperrgrund=$2 WHERE id=$1", [b.id, grund], c);
      await J.log(c, { beleg_id: b.id, version_id: v.id, ereignis: "Abgelehnt", vorher: b.pruefstatus, nachher: "abgelehnt", ...actor, grund });
      return { beleg_id: b.id, archiv: true };
    }
    throw new Fehler("Unbekannte Entscheidung");
  });
  if (post.archiv) await syncArchive(post.beleg_id).catch(() => {});
  if (post.outbox) await require("./outbox").deliverForBeleg(post.beleg_id).catch(() => {});
  return post;
}
async function checkPaymentReady(c, b, v) {
  if (!v.buchhaltung_id) throw new Fehler("Keine Buchhaltung zugeordnet.");
  const bh = await one("SELECT * FROM org_buchhaltung WHERE id=$1 AND aktiv AND firma_id=$2", [v.buchhaltung_id, v.empfaenger_id], c);
  if (!bh) throw new Fehler("Buchhaltung ist inaktiv oder gehört nicht zur Empfängerfirma.");
  if (v.zahlungsart === "Überweisung" && b.belegart !== "Gutschrift" && toCents(v.zahlbetrag) > 0) {
    const k = v.glaeubigerkonto_id ? await one("SELECT * FROM org_bankverbindung WHERE id=$1", [v.glaeubigerkonto_id], c) : null;
    if (!k || !k.aktiv || k.pruefstatus !== "bestätigt") throw new Fehler("Freigabe gesperrt: Die Bankverbindung des Lieferanten ist nicht bestätigt (Stammdaten → Bankverbindungen).");
    if (k.inhaber_firma_id !== v.aussteller_id) throw new Fehler("Bankverbindung gehört nicht zum Aussteller.");
  }
}

// ---------- Bearbeiten (neue Version) ----------
async function edit(ctx, belegId, f) {
  return tx(async (c) => {
    const b = await one("SELECT * FROM idk_beleg WHERE id=$1 FOR UPDATE", [belegId], c);
    if (!["klaerung", "sachpruefung", "freigabe"].includes(b.pruefstatus)) throw new Fehler("Beleg ist abgeschlossen und kann nicht mehr geändert werden (Korrektur als neuen Beleg erfassen).");
    const v = await one("SELECT * FROM idk_version WHERE id=$1", [b.aktuelle_version_id], c);
    if (Number(f.version_id) !== v.id) throw new Fehler("Die angezeigte Version ist veraltet. Bitte neu laden.");
    const mayOld = b.empfaenger_firma_id ? ctx.firms("eingang", "sachpruefung").includes(b.empfaenger_firma_id) : ctx.zentral;
    if (!mayOld) throw new Fehler("Keine Berechtigung zur Bearbeitung.");
    const empf = f.empfaenger_id ? Number(f.empfaenger_id) : null;
    if (empf && empf !== b.empfaenger_firma_id && !ctx.zentral && !ctx.has(empf, "eingang")) throw new Fehler("Sie dürfen Belege dieser Empfängerfirma nicht zuordnen.");
    if (empf) { const ef = await one("SELECT 1 FROM org_firma WHERE id=$1 AND ist_rechnungseingangsfirma AND aktiv", [empf], c); if (!ef) throw new Fehler("Empfänger ist keine aktive eigene Firma."); }
    let aussteller = f.aussteller_id ? Number(f.aussteller_id) : v.aussteller_id;
    if (f.aussteller_neu) aussteller = await resolveSupplier(c, { name: f.aussteller_neu, ust_id: f.aussteller_ust || null });
    const bh = empf ? await one("SELECT id FROM org_buchhaltung WHERE firma_id=$1 AND aktiv", [empf], c) : null;
    const daten = { ...(v.daten || {}) };
    for (const k of ["verwendungszweck", "kontoinhaber"]) if (f[k] !== undefined) daten[k] = f[k];
    if (f.iban !== undefined) daten.iban = normIban(f.iban) || null;
    if (f.bic !== undefined) daten.bic = f.bic ? f.bic.toUpperCase() : null;
    if (empf && empf !== v.empfaenger_id) daten.empfaenger_bestaetigt = { von: ctx.uid, am: new Date().toISOString() };
    if (f.empfaenger_bestaetigen) daten.empfaenger_bestaetigt = { von: ctx.uid, am: new Date().toISOString() };
    if (f.klaeren) daten.geklaert = [...(daten.geklaert || []), { code: f.klaeren, von: ctx.uid, am: new Date().toISOString(), grund: f.grund || "" }];
    if (f.klaeren === "ZURUECK") delete daten.zurueck;
    if (daten.iban && !validIban(daten.iban)) throw new Fehler("IBAN ungültig.");
    const konto = daten.iban && aussteller ? await resolveBank(c, aussteller, { iban: daten.iban, bic: daten.bic, kontoinhaber: daten.kontoinhaber }, ctx.uid) : null;
    if (f.belegart && ["Rechnung", "Korrektur", "Gutschrift"].includes(f.belegart)) await q("UPDATE idk_beleg SET belegart=$2 WHERE id=$1", [b.id, f.belegart], c);
    const pos = await q("SELECT * FROM idk_position WHERE version_id=$1 ORDER BY id", [v.id], c);
    const nv = await createVersion(c, b.id, {
      ...v, aussteller_id: aussteller, empfaenger_id: empf, buchhaltung_id: bh ? bh.id : null,
      rechnungsnr: f.rechnungsnr ?? v.rechnungsnr, belegdatum: f.belegdatum || v.belegdatum, faellig_am: f.faellig_am === "" ? null : f.faellig_am || v.faellig_am,
      netto: f.netto ?? v.netto, steuer: f.steuer ?? v.steuer, brutto: f.brutto ?? v.brutto, zahlbetrag: f.zahlbetrag ?? v.zahlbetrag,
      zahlungsart: f.zahlungsart || v.zahlungsart, glaeubigerkonto_id: konto ? konto.id : daten.iban ? v.glaeubigerkonto_id : null, daten }, ctx.uid, pos);
    await J.log(c, { beleg_id: b.id, version_id: nv.id, ereignis: f.klaeren ? `Klärung: ${f.klaeren}` : "Neue Version", vorher: `V${v.nr}`, nachher: `V${nv.nr}`, akteur_id: ctx.uid, grund: f.grund || null });
    await refresh(c, b.id, { akteur_id: ctx.uid }, { neueVersion: true });
    return nv;
  });
}
async function rejectBeleg(ctx, belegId, grund) {
  await tx(async (c) => {
    const b = await one("SELECT * FROM idk_beleg WHERE id=$1 FOR UPDATE", [belegId], c);
    if (b.pruefstatus !== "klaerung") throw new Fehler("Direkte Ablehnung nur in Klärung; in der Prüfung über die Aufgabe ablehnen.");
    const ok = b.empfaenger_firma_id ? ctx.has(b.empfaenger_firma_id, "eingang", "sachpruefung") : ctx.zentral;
    if (!ok) throw new Fehler("Keine Berechtigung.");
    if (!grund) throw new Fehler("Grund fehlt.");
    await q("UPDATE idk_aufgabe SET status='abgelehnt', erledigt_am=now(), entscheidung_von=$2, grund=$3 WHERE version_id=$1 AND status='offen'", [b.aktuelle_version_id, ctx.uid, grund], c);
    await q("UPDATE idk_beleg SET pruefstatus='abgelehnt', sperrgrund=$2 WHERE id=$1", [b.id, grund], c);
    await J.log(c, { beleg_id: b.id, version_id: b.aktuelle_version_id, ereignis: "Abgelehnt (Klärung)", vorher: "klaerung", nachher: "abgelehnt", akteur_id: ctx.uid, grund });
  });
  await syncArchive(belegId).catch(() => {});
}

// ---------- Ausgleich ----------
async function offen(c, belegId) {
  const r = await one(`SELECT v.zahlbetrag, coalesce((SELECT sum(betrag) FROM idk_ausgleich a WHERE a.beleg_id=b.id),0) AS ausgeglichen
      FROM idk_beleg b JOIN idk_version v ON v.id=b.aktuelle_version_id WHERE b.id=$1`, [belegId], c);
  return { soll: toCents(r.zahlbetrag) || 0, ist: toCents(r.ausgeglichen) || 0, offen: (toCents(r.zahlbetrag) || 0) - (toCents(r.ausgeglichen) || 0) };
}
async function addAusgleich(ctx, belegId, f) {
  const res = await tx(async (c) => {
    const b = await one("SELECT * FROM idk_beleg WHERE id=$1 FOR UPDATE", [belegId], c);
    if (!ctx.has(b.empfaenger_firma_id, "zahlungslauf", "freigabe")) throw new Fehler("Keine Berechtigung für den Ausgleich.");
    if (b.pruefstatus !== "freigegeben") throw new Fehler("Ausgleich nur für freigegebene, offene Belege.");
    if (!String(f.umsatz_ref || "").trim()) throw new Fehler("Kontoumsatzreferenz ist Pflicht.");
    if (!f.wertstellung) throw new Fehler("Wertstellung fehlt.");
    const betrag = toCents(f.betrag);
    const o = await offen(c, b.id);
    if (!betrag || betrag <= 0) throw new Fehler("Betrag ungültig.");
    if (betrag > o.offen) throw new Fehler("Betrag übersteigt den offenen Betrag " + fromCents(o.offen) + " – bitte als Klärung behandeln.");
    try {
      await q("INSERT INTO idk_ausgleich(beleg_id,betrag,umsatz_ref,umsatzposition,wertstellung,erfasst_von,grund) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [b.id, fromCents(betrag), f.umsatz_ref.trim(), f.umsatzposition || null, f.wertstellung, ctx.uid, f.grund || null], c);
    } catch (e) { throw new Fehler("Diese Umsatzposition ist dem Beleg bereits zugeordnet."); }
    const voll = betrag === o.offen;
    await J.log(c, { beleg_id: b.id, version_id: b.aktuelle_version_id, ereignis: voll ? "Ausgeglichen" : "Teilausgleich", nachher: fromCents(betrag), akteur_id: ctx.uid, grund: `Umsatz ${f.umsatz_ref}` });
    if (voll) await q("UPDATE idk_beleg SET pruefstatus='ausgeglichen' WHERE id=$1", [b.id], c);
    return voll;
  });
  if (res) await syncArchive(belegId).catch(() => {});
  return res;
}
async function stornoAusgleich(ctx, ausgleichId, grund) {
  await tx(async (c) => {
    const a = await one("SELECT * FROM idk_ausgleich WHERE id=$1 AND storno_von IS NULL AND betrag>0", [ausgleichId], c);
    if (!a) throw new Fehler("Ausgleich nicht gefunden.");
    const b = await one("SELECT * FROM idk_beleg WHERE id=$1 FOR UPDATE", [a.beleg_id], c);
    if (!ctx.has(b.empfaenger_firma_id, "zahlungslauf", "freigabe")) throw new Fehler("Keine Berechtigung.");
    if (await one("SELECT 1 FROM idk_ausgleich WHERE storno_von=$1", [a.id], c)) throw new Fehler("Bereits storniert.");
    await q("INSERT INTO idk_ausgleich(beleg_id,betrag,umsatz_ref,umsatzposition,wertstellung,erfasst_von,storno_von,grund) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [a.beleg_id, "-" + a.betrag, a.umsatz_ref, "STORNO-" + a.id, a.wertstellung, ctx.uid, a.id, grund || "Storno"], c);
    if (b.pruefstatus === "ausgeglichen") await q("UPDATE idk_beleg SET pruefstatus='freigegeben' WHERE id=$1", [b.id], c);
    await J.log(c, { beleg_id: b.id, ereignis: "Ausgleich storniert", vorher: a.umsatz_ref, akteur_id: ctx.uid, grund });
  });
}

// ---------- Ablage synchronisieren (idempotent, nach Commit) ----------
async function syncArchive(belegId) {
  const b = await one(`SELECT b.*, v.belegdatum, v.rechnungsnr, v.brutto, fe.firma_key, fa.firma_key AS lieferant_key, bh.bh_key, bh.besteuerung,
      (SELECT max(wertstellung) FROM idk_ausgleich a WHERE a.beleg_id=b.id AND a.storno_von IS NULL) AS zahlungsdatum
      FROM idk_beleg b JOIN idk_version v ON v.id=b.aktuelle_version_id LEFT JOIN org_firma fe ON fe.id=v.empfaenger_id LEFT JOIN org_firma fa ON fa.id=v.aussteller_id
      LEFT JOIN org_buchhaltung bh ON bh.id=v.buchhaltung_id WHERE b.id=$1`, [belegId]);
  if (!b) return;
  let ziel = null;
  if (b.pruefstatus === "abgelehnt") ziel = "abgelehnt";
  else if (b.pruefstatus === "freigegeben") ziel = b.besteuerung === "Ist" ? "offen" : "final";
  else if (b.pruefstatus === "ausgeglichen") ziel = "final";
  if (!ziel) return;
  const ctx = { ...b, ziel, belegdatum: b.belegdatum ? require("./common/html").isoDate(b.belegdatum) : null, eingangsdatum: require("./common/html").isoDate(b.eingangsdatum),
    zahlungsdatum: b.zahlungsdatum ? require("./common/html").isoDate(b.zahlungsdatum) : null };
  if (ziel === "final" && b.besteuerung === "Ist" && !ctx.zahlungsdatum) ctx.ziel = "offen";
  const dir = await naming.folder(ctx);
  const files = await q("SELECT bd.rolle, bd.reihenfolge, d.* FROM idk_belegdatei bd JOIN idk_datei d ON d.id=bd.datei_id WHERE bd.beleg_id=$1 ORDER BY bd.rolle<>'Original', bd.reihenfolge, d.id", [belegId]);
  const cnt = {};
  let ok = true;
  for (const f of files) {
    cnt[f.rolle] = (cnt[f.rolle] || 0) + 1;
    const target = `${dir}/${naming.fileName(ctx, f.rolle, cnt[f.rolle], f.originalname)}`;
    if (f.speicher_ref === target) continue;
    try {
      const r = await archive.move(f.speicher_ref, target, f.sha256);
      await q("UPDATE idk_datei SET speicher_ref=$2, zustand=$3, gesichert_am=now() WHERE id=$1", [f.id, r.ref, ziel === "abgelehnt" ? "abgelehnt_abgelegt" : "abgelegt"]);
    } catch (e) { ok = false; await q("UPDATE idk_beleg SET archiv_zustand='fehler' WHERE id=$1", [belegId]); throw e; }
  }
  if (ok) await q("UPDATE idk_beleg SET archiv_zustand=$2 WHERE id=$1", [belegId, ctx.ziel === "offen" ? "offen" : ctx.ziel === "abgelehnt" ? "abgelehnt" : "abgelegt"]);
}
module.exports = { Fehler, BLOCK, HINT, normNr, resolveSupplier, resolveBank, createVersion, computeReasons, findRule, refresh, decide, edit, rejectBeleg, offen, addAusgleich, stornoAusgleich, syncArchive };
