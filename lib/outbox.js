"use strict";
// Versandwarteschlange PaymentInstruction v1 an das Uebergabemodul (saltcorn-hibiscus)
const { q, one, tx } = require("./common/db");
const { hashJson, decrypt } = require("./common/crypto");
const { toCents, fromCents } = require("./common/money");
const { isoDate } = require("./common/html");
const settings = require("./settings");
const J = require("./journal");

function findApi() {
  try {
    const st = require("@saltcorn/data/db/state").getState();
    for (const p of Object.values(st.plugins || {})) if (p && p.plugin_name === "saltcorn-hibiscus" && p.paymentInstructionApi && p.paymentInstructionApi.version === 1) return p.paymentInstructionApi;
  } catch (_) {}
  return null;
}
async function createForApproval(c, b, v, uid) {
  if (b.belegart === "Gutschrift" || v.zahlungsart !== "Überweisung" || !(toCents(v.zahlbetrag) > 0)) {
    await J.log(c, { beleg_id: b.id, version_id: v.id, ereignis: "Keine Überweisungsanweisung", systemquelle: "outbox", grund: `${b.belegart} / ${v.zahlungsart}` });
    return null;
  }
  const cfg = await settings.get("uebergabe");
  const firma = await one("SELECT firma_key FROM org_firma WHERE id=$1", [v.empfaenger_id], c);
  const konto = await one("SELECT * FROM org_bankverbindung WHERE id=$1", [v.glaeubigerkonto_id], c);
  const d = v.daten || {};
  const today = isoDate(new Date());
  let req = v.faellig_am ? isoDate(v.faellig_am) : today;
  if (req < today) req = today;
  const zweck = (d.verwendungszweck || `RE ${v.rechnungsnr} ${b.eingangsnummer}`).replace(/\s+/g, " ").slice(0, 140);
  const prev = await one("SELECT coalesce(max(revision),0) AS r FROM idk_outbox WHERE source_key=$1 AND obligation_key=$2", [cfg.source_key, b.eingangsnummer], c);
  const payload = {
    schema_version: 1, source_id: cfg.source_key, obligation_id: b.eingangsnummer, revision: prev.r + 1, company_key: firma.firma_key, debtor_account_key: null,
    creditor_name: (konto.kontoinhaber || "").slice(0, 70), creditor_iban: konto.iban_norm, creditor_bic: konto.bic || null, amount: fromCents(toCents(v.zahlbetrag)), currency: v.waehrung || "EUR",
    remittance: zweck, requested_date: req, approval_ref: `idk:${b.eingangsnummer}:V${v.nr}:${v.versionshash.slice(0, 16)}`, approved_at: new Date().toISOString(),
  };
  const row = await one(`INSERT INTO idk_outbox(version_id,source_key,obligation_key,revision,payload,payload_hash,zustand,naechster_versuch) VALUES($1,$2,$3,$4,$5,$6,'ausstehend',now()) RETURNING *`,
    [v.id, cfg.source_key, b.eingangsnummer, payload.revision, JSON.stringify(payload), hashJson(payload)], c);
  await J.log(c, { beleg_id: b.id, version_id: v.id, ereignis: "Zahlungsanweisung vorgemerkt", nachher: `Rev. ${payload.revision}`, akteur_id: uid });
  return row;
}
async function deliver(row) {
  const cfg = await settings.get("uebergabe");
  const api = findApi();
  const b = await one("SELECT b.id FROM idk_beleg b JOIN idk_version v ON v.beleg_id=b.id WHERE v.id=$1", [row.version_id]);
  const fail = async (msg, retry) => {
    await q("UPDATE idk_outbox SET versuche=versuche+1, letzter_fehler=$2, naechster_versuch=$3, geaendert_am=now() WHERE id=$1",
      [row.id, msg, retry ? new Date(Date.now() + Math.min(3600e3, 60e3 * 2 ** Math.min(row.versuche, 6))) : null]);
    return { ok: false, error: msg };
  };
  if (!cfg.aktiv) return fail("Übergabe deaktiviert", false);
  if (!api) return fail("Übergabe ausstehend: Modul saltcorn-hibiscus nicht installiert", true);
  if (!cfg.token) return fail("Übergabe ausstehend: Quellen-Token nicht konfiguriert", true);
  let r;
  try { r = await api.submit({ token: decrypt(cfg.token), instruction: row.payload }); } catch (e) { return fail("Übergabe fehlgeschlagen: " + e.message, true); }
  if (r && r.receipt_id) {
    await tx(async (c) => {
      await q("UPDATE idk_outbox SET zustand='angenommen', receipt_ref=$2, ziel_status=$3, ziel_status_am=now(), versuche=versuche+1, letzter_fehler=NULL, naechster_versuch=NULL, geaendert_am=now() WHERE id=$1",
        [row.id, r.receipt_id, r.status || "accepted"], c);
      await J.log(c, { beleg_id: b.id, version_id: row.version_id, ereignis: "Zahlungsanweisung angenommen", nachher: r.receipt_id, systemquelle: "outbox" });
    });
    return { ok: true, receipt_id: r.receipt_id };
  }
  const code = (r && r.error) || "unbekannt";
  if (code === "temporarily_unavailable") return fail("Empfänger vorübergehend nicht verfügbar", true);
  await tx(async (c) => {
    await q("UPDATE idk_outbox SET zustand='abgewiesen', versuche=versuche+1, letzter_fehler=$2, naechster_versuch=NULL, geaendert_am=now() WHERE id=$1", [row.id, `${code}: ${(r && r.message) || ""}`], c);
    await J.log(c, { beleg_id: b.id, version_id: row.version_id, ereignis: "Zahlungsanweisung abgewiesen", nachher: code, systemquelle: "outbox", grund: r && r.message });
  });
  return { ok: false, error: code };
}
async function deliverForBeleg(belegId) {
  const rows = await q("SELECT o.* FROM idk_outbox o JOIN idk_version v ON v.id=o.version_id WHERE v.beleg_id=$1 AND o.zustand='ausstehend'", [belegId]);
  for (const r of rows) await deliver(r);
}
async function deliverPending() {
  const rows = await q("SELECT * FROM idk_outbox WHERE zustand='ausstehend' AND (naechster_versuch IS NULL OR naechster_versuch<=now()) ORDER BY id LIMIT 100");
  let n = 0; for (const r of rows) if ((await deliver(r)).ok) n++;
  return n;
}
// Status beim Uebergabemodul abfragen (exportiert / uebergeben / Umsatz erkannt)
async function pollStatus() {
  const api = findApi(); const cfg = await settings.get("uebergabe");
  if (!api || !cfg.token) return 0;
  const rows = await q("SELECT o.*, v.beleg_id FROM idk_outbox o JOIN idk_version v ON v.id=o.version_id JOIN idk_beleg b ON b.id=v.beleg_id WHERE o.zustand IN ('angenommen','widerruf_angefragt') AND b.pruefstatus='freigegeben'");
  let n = 0;
  for (const r of rows) {
    let s; try { s = await api.status({ token: decrypt(cfg.token), source_id: r.source_key, obligation_id: r.obligation_key, revision: r.revision }); } catch (_) { continue; }
    if (!s || s.error) continue;
    if (s.status !== r.ziel_status || JSON.stringify(s.umsatz || null) !== JSON.stringify(r.umsatz_hinweis || null)) {
      await tx(async (c) => {
        await q("UPDATE idk_outbox SET ziel_status=$2, ziel_status_am=now(), umsatz_hinweis=$3, zustand=CASE WHEN $2='revoked' THEN 'widerrufen' ELSE zustand END, geaendert_am=now() WHERE id=$1", [r.id, s.status, s.umsatz ? JSON.stringify(s.umsatz) : null], c);
        await J.log(c, { beleg_id: r.beleg_id, version_id: r.version_id, ereignis: "Übergabestatus", vorher: r.ziel_status, nachher: s.status, systemquelle: "saltcorn-hibiscus" });
      });
      n++;
    }
  }
  return n;
}
async function revoke(ctx, outboxId) {
  const r = await one("SELECT o.*, b.empfaenger_firma_id, b.id AS beleg_id FROM idk_outbox o JOIN idk_version v ON v.id=o.version_id JOIN idk_beleg b ON b.id=v.beleg_id WHERE o.id=$1", [outboxId]);
  if (!r || !ctx.has(r.empfaenger_firma_id, "freigabe", "zahlungslauf")) throw new Error("Keine Berechtigung");
  if (r.zustand === "ausstehend") { await q("UPDATE idk_outbox SET zustand='widerrufen', geaendert_am=now() WHERE id=$1", [r.id]); }
  else {
    const api = findApi(); const cfg = await settings.get("uebergabe");
    if (!api) throw new Error("Übergabemodul nicht verfügbar");
    const s = await api.revoke({ token: decrypt(cfg.token), source_id: r.source_key, obligation_id: r.obligation_key, revision: r.revision });
    if (s.error) throw new Error("Widerruf abgewiesen: " + s.error + " " + (s.message || ""));
    await q("UPDATE idk_outbox SET zustand='widerrufen', ziel_status='revoked', geaendert_am=now() WHERE id=$1", [r.id]);
  }
  await tx((c) => J.log(c, { beleg_id: r.beleg_id, version_id: r.version_id, ereignis: "Zahlungsanweisung widerrufen", akteur_id: ctx.uid }));
}
module.exports = { createForApproval, deliver, deliverForBeleg, deliverPending, pollStatus, revoke, findApi };
