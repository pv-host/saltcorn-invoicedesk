"use strict";
// Gemeinsame Stammdaten-Oberflaeche fuer org_* (identisch in beiden Plugins)
const { q, one, tx } = require("./db");
const H = require("./html");
const { ctxOf, RECHTE, RECHT_LABEL, ZAHLUNGSRECHTE } = require("./org-auth");
const { normIban, validIban, validBic, maskIban, fmtIban } = require("./iban");

const TABS = [["/stammdaten", "Firmen"], ["/stammdaten/buchhaltung", "Buchhaltungen"], ["/stammdaten/adressen", "Eingangsadressen"], ["/stammdaten/rechte", "Firmenrechte"], ["/stammdaten/bank", "Bankverbindungen"]];
const keyOf = (s) => String(s || "").toUpperCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "SS").replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "FIRMA";

function orgRoutes(prefix, appTitle, topNav) {
  const P = prefix;
  const page = (req, res, active, body) => res.sendWrap(`${appTitle} – Stammdaten`, topNav(req, "/stammdaten") + H.nav(P, TABS, active) + body);
  const deny = (res, msg = "Keine Berechtigung") => res.status(403).sendWrap("Keine Berechtigung", H.alert(msg));
  const back = (res, url, msg, req) => { if (msg && req.flash) req.flash("danger", msg); res.redirect(P + url); };
  const canStamm = (ctx, firmaId) => ctx.admin || (firmaId ? ctx.has(firmaId, "stammdaten") : ctx.firms("stammdaten").length > 0);

  const routes = [];
  const get = (url, fn) => routes.push({ method: "get", url: P + url, callback: fn });
  const post = (url, fn) => routes.push({ method: "post", url: P + url, callback: fn });

  get("/stammdaten", async (req, res) => {
    const ctx = await ctxOf(req);
    if (!ctx.any) return deny(res);
    const rows = await q("SELECT * FROM org_firma ORDER BY ist_rechnungseingangsfirma DESC, name");
    const edit = req.query.id ? rows.find((r) => r.id === Number(req.query.id)) : null;
    const may = canStamm(ctx, edit && edit.ist_rechnungseingangsfirma ? edit.id : null);
    let body = H.table([
      { label: "Schlüssel", key: "firma_key" }, { label: "Name", key: "name" },
      { label: "Eigene Empfängerfirma", key: (r) => (r.ist_rechnungseingangsfirma ? "ja" : "nein") },
      { label: "USt-ID", key: "ust_id" }, { label: "Aktiv", key: (r) => (r.aktiv ? "ja" : "nein") },
      { label: "", raw: (r) => (canStamm(ctx, r.ist_rechnungseingangsfirma ? r.id : null) ? `<a href="${P}/stammdaten?id=${r.id}">bearbeiten</a>` : "") },
    ], rows);
    if (may) {
      const e = edit || { aktiv: true };
      body += H.card(edit ? `Firma ${edit.firma_key} bearbeiten` : "Neue Firma / neuer Lieferant", H.form(req, `${P}/stammdaten/firma`,
        `<input type="hidden" name="id" value="${H.esc(e.id || "")}">` +
        H.input("firma_key", "Schlüssel (A–Z, 0–9, -, _; unveränderlich)", e.firma_key, { help: "Wird in Ablagepfaden und Dateinamen verwendet." }) +
        H.input("name", "Name", e.name, { required: true }) +
        (ctx.admin ? H.input("ist_rechnungseingangsfirma", "Eigene Rechnungsempfängerfirma", e.ist_rechnungseingangsfirma, { type: "checkbox" }) : "") +
        H.input("ust_id", "USt-IdNr.", e.ust_id) + H.input("registerkennung", "Registerkennung", e.registerkennung) +
        H.input("anschrift", "Anschrift", e.anschrift, { type: "textarea", rows: 2 }) + H.input("aktiv", "aktiv", e.aktiv, { type: "checkbox" })));
    }
    page(req, res, "/stammdaten", body);
  });
  post("/stammdaten/firma", async (req, res) => {
    const ctx = await ctxOf(req); const b = req.body || {};
    const id = b.id ? Number(b.id) : null;
    const old = id ? await one("SELECT * FROM org_firma WHERE id=$1", [id]) : null;
    if (!canStamm(ctx, old && old.ist_rechnungseingangsfirma ? id : null)) return deny(res);
    const eing = ctx.admin ? !!b.ist_rechnungseingangsfirma : old ? old.ist_rechnungseingangsfirma : false;
    try {
      if (old) await q("UPDATE org_firma SET name=$2, ist_rechnungseingangsfirma=$3, ust_id=$4, registerkennung=$5, anschrift=$6, aktiv=$7 WHERE id=$1",
        [id, b.name, eing, b.ust_id || null, b.registerkennung || null, b.anschrift || null, !!b.aktiv]);
      else await q("INSERT INTO org_firma(firma_key,name,ist_rechnungseingangsfirma,ust_id,registerkennung,anschrift,aktiv) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [keyOf(b.firma_key || b.name), b.name, eing, b.ust_id || null, b.registerkennung || null, b.anschrift || null, !!b.aktiv]);
    } catch (e) { return back(res, "/stammdaten", "Speichern fehlgeschlagen: " + e.message, req); }
    res.redirect(P + "/stammdaten");
  });

  get("/stammdaten/buchhaltung", async (req, res) => {
    const ctx = await ctxOf(req);
    if (!ctx.any) return deny(res);
    const rows = await q("SELECT b.*, f.firma_key FROM org_buchhaltung b JOIN org_firma f ON f.id=b.firma_id ORDER BY f.firma_key, b.aktiv DESC");
    const firms = await q("SELECT id, firma_key, name FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv ORDER BY firma_key");
    const editable = firms.filter((f) => canStamm(ctx, f.id));
    const edit = req.query.id ? rows.find((r) => r.id === Number(req.query.id)) : null;
    let body = H.table([{ label: "Firma", key: "firma_key" }, { label: "Schlüssel", key: "bh_key" }, { label: "Bezeichnung", key: "bezeichnung" },
      { label: "Besteuerung / Ablagebasis", key: (r) => (r.besteuerung === "Ist" ? "Ist-Besteuerung (Zahlungsdatum)" : "Bilanz (Rechnungsdatum)") },
      { label: "FiBu-Mandant", key: "fibu_mandant" }, { label: "Aktiv", key: (r) => (r.aktiv ? "ja" : "nein") },
      { label: "", raw: (r) => (canStamm(ctx, r.firma_id) ? `<a href="${P}/stammdaten/buchhaltung?id=${r.id}">bearbeiten</a>` : "") }], rows);
    if (editable.length) {
      const e = edit || { aktiv: true, besteuerung: "Bilanz" };
      body += H.card(edit ? "Buchhaltung bearbeiten" : "Neue Buchhaltung", H.form(req, `${P}/stammdaten/buchhaltung`,
        `<input type="hidden" name="id" value="${H.esc(e.id || "")}">` +
        (edit ? "" : H.input("firma_id", "Firma", e.firma_id, { type: "select", options: editable.map((f) => [f.id, `${f.firma_key} – ${f.name}`]) }) + H.input("bh_key", "Schlüssel", "", { required: true })) +
        H.input("bezeichnung", "Bezeichnung", e.bezeichnung, { required: true }) +
        H.input("besteuerung", "Art der Buchhaltung", e.besteuerung, { type: "select", options: [["Bilanz", "Bilanz / Soll-Versteuerung – Ablage nach Rechnungsdatum"], ["Ist", "Ist-Besteuerung (EÜR) – Ablage nach Zahlungsdatum"]] }) +
        H.input("fibu_mandant", "FiBu-Mandant", e.fibu_mandant) + H.input("aktiv", "aktiv (höchstens eine aktive je Firma)", e.aktiv, { type: "checkbox" })));
    }
    page(req, res, "/stammdaten/buchhaltung", body);
  });
  post("/stammdaten/buchhaltung", async (req, res) => {
    const ctx = await ctxOf(req); const b = req.body || {};
    const old = b.id ? await one("SELECT * FROM org_buchhaltung WHERE id=$1", [b.id]) : null;
    const firmaId = old ? old.firma_id : Number(b.firma_id);
    if (!canStamm(ctx, firmaId)) return deny(res);
    try {
      if (old) await q("UPDATE org_buchhaltung SET bezeichnung=$2, besteuerung=$3, fibu_mandant=$4, aktiv=$5 WHERE id=$1", [old.id, b.bezeichnung, b.besteuerung, b.fibu_mandant || null, !!b.aktiv]);
      else await q("INSERT INTO org_buchhaltung(firma_id,bh_key,bezeichnung,besteuerung,fibu_mandant,aktiv) VALUES($1,$2,$3,$4,$5,$6)", [firmaId, keyOf(b.bh_key), b.bezeichnung, b.besteuerung, b.fibu_mandant || null, !!b.aktiv]);
    } catch (e) { return back(res, "/stammdaten/buchhaltung", "Speichern fehlgeschlagen (höchstens eine aktive Buchhaltung je Firma): " + e.message, req); }
    res.redirect(P + "/stammdaten/buchhaltung");
  });

  get("/stammdaten/adressen", async (req, res) => {
    const ctx = await ctxOf(req);
    if (!ctx.any) return deny(res);
    const rows = await q("SELECT a.*, f.firma_key FROM org_eingangsadresse a LEFT JOIN org_firma f ON f.id=a.firma_id ORDER BY a.adresse_norm");
    const firms = await q("SELECT id, firma_key, name FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv ORDER BY firma_key");
    let body = H.table([{ label: "Adresse", key: "adresse_norm" }, { label: "Typ", key: "typ" }, { label: "Firma", key: "firma_key" }, { label: "Bezeichnung", key: "bezeichnung" }, { label: "Aktiv", key: (r) => (r.aktiv ? "ja" : "nein") },
      { label: "", raw: (r) => (ctx.admin || (r.firma_id && canStamm(ctx, r.firma_id)) ? H.btnPost(req, `${P}/stammdaten/adressen/toggle`, r.aktiv ? "deaktivieren" : "aktivieren", "btn-outline-secondary btn-sm", { id: r.id }) : "") }], rows);
    if (ctx.admin || ctx.firms("stammdaten").length)
      body += H.card("Neue Eingangsadresse", H.form(req, `${P}/stammdaten/adressen`,
        H.input("adresse", "E-Mail-Adresse (Zustelladresse)", "", { required: true }) +
        H.input("firma_id", "Firma (leer = Sammeladresse)", "", { type: "select", options: [["", "– Sammeladresse (keine feste Firma) –"], ...firms.filter((f) => canStamm(ctx, f.id)).map((f) => [f.id, `${f.firma_key} – ${f.name}`])] }) +
        H.input("bezeichnung", "Bezeichnung", "")));
    page(req, res, "/stammdaten/adressen", body);
  });
  post("/stammdaten/adressen", async (req, res) => {
    const ctx = await ctxOf(req); const b = req.body || {};
    const firmaId = b.firma_id ? Number(b.firma_id) : null;
    if (firmaId ? !canStamm(ctx, firmaId) : !ctx.admin) return deny(res);
    try {
      await q("INSERT INTO org_eingangsadresse(firma_id,adresse_norm,bezeichnung,typ) VALUES($1,$2,$3,$4)", [firmaId, String(b.adresse || "").trim().toLowerCase(), b.bezeichnung || "", firmaId ? "Firmenadresse" : "Sammeladresse"]);
    } catch (e) { return back(res, "/stammdaten/adressen", "Adresse abgewiesen (bereits vergeben oder ungültig): " + e.message, req); }
    res.redirect(P + "/stammdaten/adressen");
  });
  post("/stammdaten/adressen/toggle", async (req, res) => {
    const ctx = await ctxOf(req);
    const a = await one("SELECT * FROM org_eingangsadresse WHERE id=$1", [req.body.id]);
    if (!a || !(ctx.admin || (a.firma_id && canStamm(ctx, a.firma_id)))) return deny(res);
    await q("UPDATE org_eingangsadresse SET aktiv=NOT aktiv WHERE id=$1", [a.id]);
    res.redirect(P + "/stammdaten/adressen");
  });

  get("/stammdaten/rechte", async (req, res) => {
    const ctx = await ctxOf(req);
    if (!ctx.admin && !ctx.firms("revision", "stammdaten").length) return deny(res);
    const visible = ctx.admin ? null : ctx.firms("revision", "stammdaten");
    const rows = (await q(`SELECT r.*, u.email, f.firma_key, v.email AS vertretung_email, e.email AS erteilt_email FROM org_firmenrecht r JOIN users u ON u.id=r.user_id
       LEFT JOIN org_firma f ON f.id=r.firma_id LEFT JOIN users v ON v.id=r.vertretung_fuer JOIN users e ON e.id=r.erteilt_von ORDER BY u.email, f.firma_key, r.recht`))
      .filter((r) => !visible || visible.includes(r.firma_id));
    const now = new Date();
    let body = H.table([{ label: "Person", key: "email" }, { label: "Firma", key: (r) => r.firma_key || "(instanzweit)" }, { label: "Recht", key: (r) => RECHT_LABEL[r.recht] || r.recht },
      { label: "gültig ab", key: (r) => H.fmtTs(r.gueltig_ab) }, { label: "gültig bis", key: (r) => H.fmtTs(r.gueltig_bis) }, { label: "Vertretung für", key: "vertretung_email" },
      { label: "erteilt von", key: "erteilt_email" },
      { label: "", raw: (r) => (ctx.admin && (!r.gueltig_bis || new Date(r.gueltig_bis) > now) ? H.btnPost(req, `${P}/stammdaten/rechte/ende`, "beenden", "btn-outline-danger btn-sm", { id: r.id }, "Recht jetzt beenden?") : "") }], rows);
    if (ctx.admin) {
      const users = await q("SELECT id, email FROM users ORDER BY email");
      const firms = await q("SELECT id, firma_key, name FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv ORDER BY firma_key");
      body += H.card("Recht erteilen", H.form(req, `${P}/stammdaten/rechte`,
        H.input("user_id", "Person", "", { type: "select", options: users.map((u) => [u.id, u.email]) }) +
        H.input("firma_id", "Firma", "", { type: "select", options: [["", "– instanzweit (nur „Zentraler Eingang“) –"], ...firms.map((f) => [f.id, `${f.firma_key} – ${f.name}`])] }) +
        H.input("recht", "Recht", "", { type: "select", options: [...RECHTE, "zentraler_eingang"].map((r) => [r, RECHT_LABEL[r]]) }) +
        H.input("gueltig_ab", "gültig ab (leer = sofort)", "", { type: "datetime-local" }) + H.input("gueltig_bis", "gültig bis (optional, z. B. für Vertretung)", "", { type: "datetime-local" }) +
        H.input("vertretung_fuer", "als Vertretung für (optional)", "", { type: "select", options: [["", "–"], ...users.map((u) => [u.id, u.email])] }) +
        `<p class="form-text">Zahlungsrechte (Freigabe, Zahlungslauf, Zahlungsprofil-Admin) können nicht an sich selbst vergeben werden.</p>`, "Recht erteilen"));
    }
    page(req, res, "/stammdaten/rechte", body);
  });
  post("/stammdaten/rechte", async (req, res) => {
    const ctx = await ctxOf(req); const b = req.body || {};
    if (!ctx.admin) return deny(res);
    const uid = Number(b.user_id);
    if (uid === ctx.uid && ZAHLUNGSRECHTE.includes(b.recht)) return back(res, "/stammdaten/rechte", "Selbstvergabe von Zahlungsrechten ist gesperrt.", req);
    const firmaId = b.recht === "zentraler_eingang" ? null : Number(b.firma_id) || null;
    if (b.recht !== "zentraler_eingang" && !firmaId) return back(res, "/stammdaten/rechte", "Firma fehlt.", req);
    try {
      await tx(async (c) => {
        const dup = await q(`SELECT id FROM org_firmenrecht WHERE user_id=$1 AND coalesce(firma_id,0)=coalesce($2,0) AND recht=$3 AND coalesce(vertretung_fuer,0)=coalesce($4,0)
            AND (gueltig_bis IS NULL OR gueltig_bis > coalesce($5::timestamptz, now())) AND ($6::timestamptz IS NULL OR gueltig_ab < $6::timestamptz)`,
          [uid, firmaId, b.recht, b.vertretung_fuer || null, b.gueltig_ab || null, b.gueltig_bis || null], c);
        if (dup.length) throw new Error("Zeitgleich bereits identisches Recht vorhanden");
        await q("INSERT INTO org_firmenrecht(user_id,firma_id,recht,gueltig_ab,gueltig_bis,vertretung_fuer,erteilt_von) VALUES($1,$2,$3,coalesce($4::timestamptz,now()),$5,$6,$7)",
          [uid, firmaId, b.recht, b.gueltig_ab || null, b.gueltig_bis || null, b.vertretung_fuer || null, ctx.uid], c);
      });
    } catch (e) { return back(res, "/stammdaten/rechte", "Abgewiesen: " + e.message, req); }
    res.redirect(P + "/stammdaten/rechte");
  });
  post("/stammdaten/rechte/ende", async (req, res) => {
    const ctx = await ctxOf(req);
    if (!ctx.admin) return deny(res);
    await q("UPDATE org_firmenrecht SET gueltig_bis=greatest(now(), gueltig_ab + interval '1 second') WHERE id=$1 AND (gueltig_bis IS NULL OR gueltig_bis>now())", [req.body.id]);
    res.redirect(P + "/stammdaten/rechte");
  });

  get("/stammdaten/bank", async (req, res) => {
    const ctx = await ctxOf(req);
    if (!ctx.any) return deny(res);
    const full = ctx.admin || ctx.firms("stammdaten", "zahlungsprofil_admin").length > 0;
    const rows = await q(`SELECT b.*, f.firma_key, f.ist_rechnungseingangsfirma, u.email AS pruefer, e.email AS erfasser FROM org_bankverbindung b JOIN org_firma f ON f.id=b.inhaber_firma_id
       LEFT JOIN users u ON u.id=b.geprueft_von LEFT JOIN users e ON e.id=b.erfasst_von ORDER BY f.firma_key, b.aktiv DESC, b.id DESC`);
    const firms = await q("SELECT id, firma_key, name, ist_rechnungseingangsfirma FROM org_firma WHERE aktiv ORDER BY ist_rechnungseingangsfirma DESC, firma_key");
    let body = `<p class="text-muted">Neue oder geänderte IBAN wird als neuer Datensatz erfasst. Bestätigung nur durch eine andere Person als die erfassende, mit Nachweis.</p>` +
      H.table([{ label: "Inhaberfirma", key: "firma_key" }, { label: "Konto-Schlüssel", key: "konto_key" }, { label: "Kontoinhaber", key: "kontoinhaber" },
        { label: "IBAN", key: (r) => (full ? fmtIban(r.iban_norm) : maskIban(r.iban_norm)) }, { label: "BIC", key: "bic" }, { label: "Status", key: "pruefstatus" },
        { label: "geprüft", key: (r) => (r.pruefer ? `${r.pruefer}, ${H.fmtTs(r.geprueft_am)} (${r.nachweis_ref})` : "") }, { label: "erfasst von", key: "erfasser" }, { label: "aktiv", key: (r) => (r.aktiv ? "ja" : "nein") },
        { label: "Aktion", raw: (r) => (canBank(ctx, r) ? (r.aktiv && r.pruefstatus !== "bestätigt" && r.erfasst_von !== ctx.uid
            ? `<form method="post" action="${P}/stammdaten/bank/bestaetigen" class="d-flex gap-1">${H.csrf(req)}<input type="hidden" name="id" value="${r.id}"><input class="form-control form-control-sm" name="nachweis_ref" placeholder="Nachweis (z. B. Rückruf 12.03., Brief)" required><button class="btn btn-sm btn-success">bestätigen</button></form>` : "") +
            (r.aktiv ? H.btnPost(req, `${P}/stammdaten/bank/sperren`, "sperren/deaktivieren", "btn-outline-danger btn-sm", { id: r.id }, "Bankverbindung sperren?") : "") : "") }], rows);
    if (ctx.admin || ctx.firms("stammdaten").length)
      body += H.card("Bankverbindung erfassen", H.form(req, `${P}/stammdaten/bank`,
        H.input("inhaber_firma_id", "Inhaberfirma (eigene Firma oder Lieferant)", "", { type: "select", options: firms.map((f) => [f.id, `${f.firma_key} – ${f.name}${f.ist_rechnungseingangsfirma ? " (eigene)" : ""}`]) }) +
        H.input("kontoinhaber", "Kontoinhaber", "", { required: true }) + H.input("iban", "IBAN", "", { required: true }) + H.input("bic", "BIC", "") +
        H.input("konto_key", "Konto-Schlüssel (leer = automatisch)", "")));
    page(req, res, "/stammdaten/bank", body);
  });
  function canBank(ctx, r) { return ctx.admin || (r.ist_rechnungseingangsfirma ? ctx.has(r.inhaber_firma_id, "stammdaten") : ctx.firms("stammdaten").length > 0); }
  post("/stammdaten/bank", async (req, res) => {
    const ctx = await ctxOf(req); const b = req.body || {};
    const f = await one("SELECT * FROM org_firma WHERE id=$1", [b.inhaber_firma_id]);
    if (!f || !canBank(ctx, { ...f, inhaber_firma_id: f.id })) return deny(res);
    const iban = normIban(b.iban);
    if (!validIban(iban)) return back(res, "/stammdaten/bank", "IBAN ungültig (Prüfziffer).", req);
    if (b.bic && !validBic(b.bic)) return back(res, "/stammdaten/bank", "BIC ungültig.", req);
    try {
      await q("INSERT INTO org_bankverbindung(inhaber_firma_id,konto_key,kontoinhaber,iban_norm,bic,erfasst_von) VALUES($1,$2,$3,$4,$5,$6)",
        [f.id, keyOf(b.konto_key || `${f.firma_key}-${iban.slice(-6)}`), b.kontoinhaber, iban, b.bic ? b.bic.toUpperCase() : null, ctx.uid]);
    } catch (e) { return back(res, "/stammdaten/bank", "Abgewiesen: " + e.message, req); }
    res.redirect(P + "/stammdaten/bank");
  });
  post("/stammdaten/bank/bestaetigen", async (req, res) => {
    const ctx = await ctxOf(req);
    const r = await one("SELECT b.*, f.ist_rechnungseingangsfirma FROM org_bankverbindung b JOIN org_firma f ON f.id=b.inhaber_firma_id WHERE b.id=$1", [req.body.id]);
    if (!r || !canBank(ctx, r)) return deny(res);
    if (r.erfasst_von === ctx.uid) return back(res, "/stammdaten/bank", "Bestätigung durch die erfassende Person ist nicht zulässig.", req);
    if (!String(req.body.nachweis_ref || "").trim()) return back(res, "/stammdaten/bank", "Nachweis fehlt.", req);
    await q("UPDATE org_bankverbindung SET pruefstatus='bestätigt', geprueft_von=$2, geprueft_am=now(), nachweis_ref=$3 WHERE id=$1 AND aktiv", [r.id, ctx.uid, String(req.body.nachweis_ref).trim()]);
    res.redirect(P + "/stammdaten/bank");
  });
  post("/stammdaten/bank/sperren", async (req, res) => {
    const ctx = await ctxOf(req);
    const r = await one("SELECT b.*, f.ist_rechnungseingangsfirma FROM org_bankverbindung b JOIN org_firma f ON f.id=b.inhaber_firma_id WHERE b.id=$1", [req.body.id]);
    if (!r || !canBank(ctx, r)) return deny(res);
    await q("UPDATE org_bankverbindung SET pruefstatus='gesperrt', aktiv=false WHERE id=$1", [r.id]);
    res.redirect(P + "/stammdaten/bank");
  });
  return routes;
}
module.exports = { orgRoutes, keyOf };
