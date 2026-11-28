"use strict";
const { q, one } = require("./common/db");
const H = require("./common/html");
const { encrypt } = require("./common/crypto");
const settings = require("./settings");
const archive = require("./archive");
const imap = require("./imap");
const P = "/invoicedesk";
const { esc } = H;

module.exports = function (routes, { get, post, page, deny, flashBack }) {
  const adminOnly = (ctx, res) => { if (!ctx.admin) { deny(res, "Nur für Administratoren."); return false; } return true; };
  get("/einstellungen", async (req, res, ctx) => {
    if (!ctx.admin && !ctx.firms("stammdaten").length) return deny(res);
    const smb = await settings.get("smb"), abl = await settings.get("ablage"), ueb = await settings.get("uebergabe"), ocr = await settings.get("ocr");
    const kan = await q("SELECT k.*, f.firma_key FROM idk_kanal k LEFT JOIN org_firma f ON f.id=k.feste_firma_id ORDER BY kanal_key");
    const firms = await q("SELECT id, firma_key, name FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv ORDER BY firma_key");
    const regeln = await q(`SELECT r.*, f.firma_key FROM idk_regel r JOIN org_firma f ON f.id=r.firma_id ORDER BY f.firma_key, r.regel_key, r.revision DESC`);
    const trig = await q("SELECT name, action, when_trigger FROM _sc_triggers WHERE action LIKE 'invoicedesk_%'").catch(() => []);
    let h = "";
    if (ctx.admin) {
      h += H.card("Ablage (SMB-Freigabe auf dem Fileserver)", H.form(req, `${P}/einstellungen/smb`,
        `<div class="row"><div class="col-md-4">${H.input("host", "Server", smb.host, { required: true })}</div><div class="col-md-2">${H.input("port", "Port", smb.port)}</div><div class="col-md-3">${H.input("share", "Freigabe", smb.share, { required: true })}</div><div class="col-md-3">${H.input("basis", "Basisordner", smb.basis)}</div></div>
         <div class="row"><div class="col-md-3">${H.input("domain", "Domäne", smb.domain)}</div><div class="col-md-3">${H.input("user", "Benutzer", smb.user, { required: true })}</div><div class="col-md-3">${H.input("password", "Passwort (leer = unverändert)", "", { type: "password" })}</div>
         <div class="col-md-3">${H.input("signing", "Signierung", smb.signing, { type: "select", options: ["required", "if-offered"] })}${H.input("encryption", "Verschlüsselung", smb.encryption, { type: "select", options: ["required", "if-offered"] })}</div></div>
         <div class="row"><div class="col-md-6">${H.input("pfad", "Pfadschema endgültige Ablage", abl.pfad, { help: "Platzhalter {firma} {bh} {besteuerung} {jahr} {monat}. Bilanz: Monat des Rechnungsdatums; Ist-Besteuerung: Monat des Zahlungsdatums (bis dahin <Firma>/_Offen)." })}</div>
         <div class="col-md-2">${H.input("eingang", "Eingangsordner", abl.eingang)}</div><div class="col-md-2">${H.input("offen", "Offen (Ist)", abl.offen)}</div><div class="col-md-2">${H.input("abgelehnt", "Abgelehnt", abl.abgelehnt)}</div></div>`) +
        `<div class="mt-2">${H.btnPost(req, `${P}/einstellungen/smb/test`, "Verbindung testen")}</div>`);
      h += H.card("Übergabe an Zahlungsmodul / OCR", H.form(req, `${P}/einstellungen/uebergabe`,
        H.input("aktiv", "Zahlungsanweisungen an saltcorn-hibiscus übergeben", ueb.aktiv, { type: "checkbox" }) + H.input("source_key", "Quellenschlüssel (wie in saltcorn-hibiscus angelegt)", ueb.source_key) +
        H.input("token", `Quellen-Token ${ueb.token ? "(gesetzt; leer = unverändert)" : "(nicht gesetzt)"}`, "", { type: "password" }) +
        H.input("ocr_aktiv", "Texterkennung (OCR) für Scans", ocr.aktiv, { type: "checkbox" }) + H.input("max_seiten", "OCR max. Seiten", ocr.max_seiten)));
      h += H.card("Hintergrundabläufe", `<p>Saltcorn-Trigger: ${trig.length ? trig.map((t) => `${esc(t.name)} (${esc(t.when_trigger)})`).join(", ") : "keine"}</p>` +
        H.btnPost(req, `${P}/einstellungen/trigger`, "Trigger anlegen/prüfen (IMAP-Abruf und Wartung, „Often“)") + " " + H.btnPost(req, `${P}/einstellungen/abruf`, "Jetzt alle Postfächer abrufen", "btn-outline-success btn-sm") +
        " " + H.btnPost(req, `${P}/einstellungen/wartung`, "Wartung jetzt ausführen", "btn-outline-secondary btn-sm"));
      h += H.card("E-Mail-Kanäle (IMAP)", H.table([{ label: "Schlüssel", key: "kanal_key" }, { label: "Typ", key: "typ" }, { label: "Server", key: (k) => (k.imap_host ? `${k.imap_user}@${k.imap_host}:${k.imap_port}` : "") }, { label: "Ordner", key: "ordner" },
        { label: "feste Firma", key: "firma_key" }, { label: "aktiv", key: (k) => (k.aktiv ? "ja" : "nein") }, { label: "letzter Abruf", key: (k) => H.fmtTs(k.letzter_abgleich) }, { label: "Marke", key: (k) => (k.letzte_uid ? `${k.letzte_uidvalidity}/${k.letzte_uid}` : "") },
        { label: "Fehler", key: "letzter_fehler" }, { label: "", raw: (k) => (k.typ === "IMAP" ? `<a class="btn btn-sm btn-outline-primary" href="${P}/einstellungen?kanal=${k.id}">bearbeiten</a> ` + H.btnPost(req, `${P}/einstellungen/kanal/${k.id}/test`, "testen") + " " + H.btnPost(req, `${P}/einstellungen/kanal/${k.id}/abruf`, "abrufen", "btn-outline-success btn-sm") : "") }], kan) +
        (() => { const k = kan.find((x) => String(x.id) === req.query.kanal) || { imap_port: 993, imap_tls: true, imap_tls_pruefen: true, aktiv: true, ordner: "INBOX" };
          return `<h6>${k.id ? "Kanal bearbeiten" : "Neuer IMAP-Kanal"}</h6>` + H.form(req, `${P}/einstellungen/kanal`, `<input type="hidden" name="id" value="${esc(k.id || "")}">
          <div class="row"><div class="col-md-3">${H.input("kanal_key", "Schlüssel", k.kanal_key, { required: true })}</div><div class="col-md-3">${H.input("imap_host", "IMAP-Server", k.imap_host, { required: true })}</div><div class="col-md-2">${H.input("imap_port", "Port", k.imap_port)}</div><div class="col-md-4">${H.input("ordner", "Ordner", k.ordner)}</div></div>
          <div class="row"><div class="col-md-4">${H.input("imap_user", "Benutzer", k.imap_user, { required: true })}</div><div class="col-md-4">${H.input("password", "Passwort (leer = unverändert)", "", { type: "password" })}</div><div class="col-md-4">${H.input("ziel_ordner", "nach Sicherung verschieben nach (optional)", k.ziel_ordner)}</div></div>
          <div class="row"><div class="col-md-4">${H.input("feste_firma_id", "Feste Empfängerfirma (Firmenpostfach)", k.feste_firma_id || "", { type: "select", options: [["", "– keine: nach Zustelladresse/Beleg (Sammelpostfach) –"], ...firms.map((f) => [f.id, f.firma_key])] })}</div>
          <div class="col-md-3">${H.input("abruf_ab", "Erstabruf ab Datum", H.isoDate(k.abruf_ab), { type: "date" })}</div><div class="col-md-5">${H.input("imap_tls", "TLS (IMAPS)", k.imap_tls, { type: "checkbox" })}${H.input("imap_tls_pruefen", "Zertifikat prüfen", k.imap_tls_pruefen, { type: "checkbox" })}${H.input("aktiv", "aktiv", k.aktiv, { type: "checkbox" })}</div></div>`); })());
    }
    const stFirms = ctx.admin ? firms : firms.filter((f) => ctx.has(f.id, "stammdaten"));
    h += H.card("Freigaberegeln (versioniert)", `<p class="small text-muted">Je Firma und Betrag muss genau eine gültige Regel zutreffen. Stufe 1 ist die Sachprüfung, danach Freigabestufen. Änderungen erzeugen eine neue Revision.</p>` +
      H.table([{ label: "Firma", key: "firma_key" }, { label: "Regel", key: "regel_key" }, { label: "Rev.", key: "revision" }, { label: "Betrag", key: (r) => `${r.betrag_von ?? "0"} – ${r.betrag_bis ?? "∞"} ${r.waehrung}` },
        { label: "Stufen", key: (r) => r.stufen.map((s) => s.art).join(" → ") }, { label: "Vier-Augen", key: (r) => (r.vier_augen ? "ja" : "nein") }, { label: "gültig", key: (r) => `${H.fmtTs(r.gueltig_ab)} – ${H.fmtTs(r.gueltig_bis)}` }], regeln) +
      (stFirms.length ? H.form(req, `${P}/einstellungen/regel`, `<div class="row"><div class="col-md-3">${H.input("firma_id", "Firma", "", { type: "select", options: stFirms.map((f) => [f.id, f.firma_key]) })}</div>
        <div class="col-md-3">${H.input("regel_key", "Regelschlüssel", "standard")}</div><div class="col-md-2">${H.input("betrag_von", "Betrag von", "")}</div><div class="col-md-2">${H.input("betrag_bis", "Betrag bis", "")}</div>
        <div class="col-md-2">${H.input("freigabestufen", "Freigabestufen", "1", { type: "select", options: ["1", "2", "3"] })}</div></div>`, "Regel / neue Revision speichern") : ""));
    page(req, res, "/einstellungen", "Einstellungen", h);
  });
  post("/einstellungen/smb", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const b = req.body, old = await settings.get("smb");
    await settings.set("smb", { host: b.host.trim(), port: Number(b.port) || 445, share: b.share.trim().replace(/^\/+|\/+$/g, ""), basis: (b.basis || "").trim().replace(/^\/+|\/+$/g, ""), domain: b.domain || "", user: b.user,
      secret: b.password ? encrypt(b.password) : old.secret, signing: b.signing, encryption: b.encryption }, ctx.uid);
    if (!/\{firma\}/.test(b.pfad) || !/\{jahr\}/.test(b.pfad) || !/\{monat\}/.test(b.pfad)) return flashBack(req, res, `${P}/einstellungen`, "Pfadschema muss {firma}, {jahr} und {monat} enthalten.");
    await settings.set("ablage", { pfad: b.pfad, eingang: b.eingang || "_Eingang", offen: b.offen || "_Offen", abgelehnt: b.abgelehnt || "_Abgelehnt" }, ctx.uid);
    flashBack(req, res, `${P}/einstellungen`, null, "Gespeichert.");
  });
  post("/einstellungen/smb/test", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    try { await archive.test(); flashBack(req, res, `${P}/einstellungen`, null, "SMB-Verbindung erfolgreich (Schreiben, Lesen, Löschen)."); } catch (e) { flashBack(req, res, `${P}/einstellungen`, "SMB-Test fehlgeschlagen: " + e.message); }
  });
  post("/einstellungen/uebergabe", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const b = req.body, old = await settings.get("uebergabe");
    await settings.set("uebergabe", { aktiv: !!b.aktiv, source_key: (b.source_key || "invoicedesk").trim(), token: b.token ? encrypt(b.token.trim()) : old.token }, ctx.uid);
    await settings.set("ocr", { aktiv: !!b.ocr_aktiv, max_seiten: Math.max(1, Math.min(10, Number(b.max_seiten) || 3)) }, ctx.uid);
    flashBack(req, res, `${P}/einstellungen`, null, "Gespeichert.");
  });
  post("/einstellungen/kanal", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const b = req.body;
    const vals = [b.kanal_key.trim(), b.imap_host.trim(), Number(b.imap_port) || 993, b.imap_user.trim(), b.ordner || "INBOX", b.ziel_ordner || null, b.feste_firma_id || null, b.abruf_ab || null, !!b.imap_tls, !!b.imap_tls_pruefen, !!b.aktiv];
    try {
      if (b.id) {
        await q(`UPDATE idk_kanal SET kanal_key=$2, imap_host=$3, imap_port=$4, imap_user=$5, ordner=$6, ziel_ordner=$7, feste_firma_id=$8, abruf_ab=$9, imap_tls=$10, imap_tls_pruefen=$11, aktiv=$12 WHERE id=$1`, [b.id, ...vals]);
        if (b.password) await q("UPDATE idk_kanal SET imap_secret=$2 WHERE id=$1", [b.id, encrypt(b.password)]);
      } else await q(`INSERT INTO idk_kanal(kanal_key,imap_host,imap_port,imap_user,ordner,ziel_ordner,feste_firma_id,abruf_ab,imap_tls,imap_tls_pruefen,aktiv,typ,adapter_ref,imap_secret) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'IMAP','imap:intern',$12)`, [...vals, encrypt(b.password || "")]);
    } catch (e) { return flashBack(req, res, `${P}/einstellungen`, "Kanal nicht gespeichert: " + e.message); }
    flashBack(req, res, `${P}/einstellungen`, null, "Kanal gespeichert.");
  });
  post("/einstellungen/kanal/:id/test", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const k = await one("SELECT * FROM idk_kanal WHERE id=$1", [req.params.id]);
    try { const s = await imap.test(k); flashBack(req, res, `${P}/einstellungen`, null, `IMAP ok: ${s.messages} Nachrichten, UIDVALIDITY ${s.uidValidity}.`); } catch (e) { flashBack(req, res, `${P}/einstellungen`, "IMAP-Test fehlgeschlagen: " + e.message); }
  });
  post("/einstellungen/kanal/:id/abruf", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const k = await one("SELECT * FROM idk_kanal WHERE id=$1", [req.params.id]);
    const r = await imap.fetchKanal(k);
    flashBack(req, res, `${P}/einstellungen`, r.fehler && r.fehler.length ? "Fehler: " + r.fehler.join("; ") : null, `${r.neu || 0} neue Nachricht(en) gesichert.`);
  });
  post("/einstellungen/abruf", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const r = await imap.fetchAll();
    flashBack(req, res, `${P}/einstellungen`, null, "Abruf: " + Object.entries(r).map(([k, v]) => `${k}: ${v.neu || 0} neu${v.fehler && v.fehler.length ? " (Fehler)" : ""}`).join(", "));
  });
  post("/einstellungen/wartung", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const r = await require("./jobs").wartung();
    flashBack(req, res, `${P}/einstellungen`, null, "Wartung: " + JSON.stringify(r));
  });
  post("/einstellungen/trigger", async (req, res, ctx) => {
    if (!adminOnly(ctx, res)) return;
    const Trigger = require("@saltcorn/data/models/trigger");
    for (const [name, action] of [["InvoiceDesk IMAP-Abruf", "invoicedesk_imap_abruf"], ["InvoiceDesk Wartung", "invoicedesk_wartung"]]) {
      const ex = await Trigger.findOne({ name });
      if (!ex) await Trigger.create({ name, action, when_trigger: "Often", configuration: {}, min_role: 1 });
    }
    flashBack(req, res, `${P}/einstellungen`, null, "Trigger angelegt.");
  });
  post("/einstellungen/regel", async (req, res, ctx) => {
    const b = req.body; const fid = Number(b.firma_id);
    if (!ctx.admin && !ctx.has(fid, "stammdaten")) return deny(res);
    const n = Math.max(1, Math.min(3, Number(b.freigabestufen) || 1));
    const stufen = [{ art: "Sachprüfung", recht: "sachpruefung" }, ...Array.from({ length: n }, () => ({ art: "Freigabe", recht: "freigabe" }))];
    const key = (b.regel_key || "standard").trim();
    await require("./common/db").tx(async (c) => {
      const last = await one("SELECT coalesce(max(revision),0) r FROM idk_regel WHERE firma_id=$1 AND regel_key=$2", [fid, key], c);
      await q("UPDATE idk_regel SET gueltig_bis=now() WHERE firma_id=$1 AND regel_key=$2 AND (gueltig_bis IS NULL OR gueltig_bis>now())", [fid, key], c);
      await q("INSERT INTO idk_regel(firma_id,regel_key,revision,betrag_von,betrag_bis,stufen,vier_augen,erstellt_von) VALUES($1,$2,$3,$4,$5,$6,true,$7)",
        [fid, key, last.r + 1, b.betrag_von || null, b.betrag_bis || null, JSON.stringify(stufen), ctx.uid], c);
    });
    flashBack(req, res, `${P}/einstellungen`, null, "Regel gespeichert.");
  });
};
