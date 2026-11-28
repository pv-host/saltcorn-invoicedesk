"use strict";
const fs = require("fs");
const { q, one, tx } = require("./common/db");
const H = require("./common/html");
const { ctxOf, RECHT_LABEL } = require("./common/org-auth");
const { orgRoutes } = require("./common/org-ui");
const { encrypt } = require("./common/crypto");
const { fmtDe, toCents, fromCents } = require("./common/money");
const { maskIban, fmtIban } = require("./common/iban");
const W = require("./workflow");
const intake = require("./intake");
const outbox = require("./outbox");
const archive = require("./archive");
const settings = require("./settings");
const P = "/invoicedesk";
const { esc } = H;
const VIEW = ["eingang", "sachpruefung", "freigabe", "zahlungslauf", "revision"];
const STATUS = { klaerung: ["Klärung", "warning"], sachpruefung: ["Sachprüfung", "info"], freigabe: ["Freigabe", "primary"], freigegeben: ["freigegeben", "success"], abgelehnt: ["abgelehnt", "dark"], ausgeglichen: ["ausgeglichen", "secondary"] };
const st = (s) => H.badge(...(STATUS[s] || [s]));
const euro = (v) => (v == null ? "" : fmtDe(toCents(v)) + " €");

function topNav(req, active) {
  return H.nav(P, [["", "Übersicht"], ["/register", "Register"], ["/aufgaben", "Meine Aufgaben"], ["/upload", "Upload"], ["/eingaenge", "Eingänge"], ["/uebergabe", "Übergabestatus"], ["/stammdaten", "Stammdaten"], ["/einstellungen", "Einstellungen"]], active);
}
const page = (req, res, active, title, body) => res.sendWrap(`InvoiceDesk – ${title}`, topNav(req, active) + `<h3>${esc(title)}</h3>` + body);
const deny = (res, msg = "Keine Berechtigung") => res.status(403).sendWrap("Keine Berechtigung", H.alert(msg));
const flashBack = (req, res, url, err, ok) => { if (req.flash) { if (err) req.flash("danger", err); if (ok) req.flash("success", ok); } res.redirect(url); };
function visSql(ctx, alias = "b", start = 1) {
  return { sql: `(${alias}.empfaenger_firma_id = ANY($${start}::int[]) OR ($${start + 1}::boolean AND ${alias}.empfaenger_firma_id IS NULL))`, params: [ctx.firms(...VIEW), ctx.zentral] };
}
async function belegVisible(ctx, b) { return b && (b.empfaenger_firma_id ? ctx.has(b.empfaenger_firma_id, ...VIEW) : ctx.zentral); }
const wrap = (fn) => async (req, res) => {
  if (!req.user || !req.user.id) return res.redirect("/auth/login?dest=" + encodeURIComponent(req.originalUrl));
  try { await fn(req, res, await ctxOf(req)); }
  catch (e) { if (e instanceof W.Fehler) return flashBack(req, res, req.get("Referer") || P, e.message); console.error("invoicedesk", e); res.status(500).sendWrap("Fehler", H.alert("Interner Fehler: " + e.message)); }
};

const routes = [];
const get = (u, fn) => routes.push({ method: "get", url: P + u, callback: wrap(fn) });
const post = (u, fn) => routes.push({ method: "post", url: P + u, callback: wrap(fn) });

// ---------- Uebersicht ----------
get("", async (req, res, ctx) => {
  if (!ctx.any) return deny(res, "Ihnen sind keine Firmenrechte zugeordnet.");
  const v = visSql(ctx);
  const counts = await q(`SELECT coalesce(f.firma_key,'(ohne Empfänger)') AS firma, b.pruefstatus, count(*)::int AS n FROM idk_beleg b LEFT JOIN org_firma f ON f.id=b.empfaenger_firma_id WHERE ${v.sql} GROUP BY 1,2 ORDER BY 1`, v.params);
  const firms = [...new Set(counts.map((c) => c.firma))];
  const tab = H.table([{ label: "Firma", key: "firma" }, ...Object.keys(STATUS).map((s) => ({ label: STATUS[s][0], raw: (r) => { const x = counts.find((c) => c.firma === r.firma && c.pruefstatus === s); return x ? `<a href="${P}/register?status=${s}">${x.n}</a>` : ""; } }))], firms.map((f) => ({ firma: f })));
  const tasks = await myTasks(ctx);
  const ob = await one(`SELECT count(*)::int n FROM idk_outbox o JOIN idk_version v ON v.id=o.version_id JOIN idk_beleg b ON b.id=v.beleg_id WHERE o.zustand='ausstehend' AND ${v.sql}`, v.params);
  page(req, res, "", "Übersicht", H.card("Belege nach Status", tab) + H.card(`Meine offenen Aufgaben (${tasks.length})`, taskTable(tasks)) +
    (ob.n ? H.alert(`${ob.n} freigegebene Zahlungsanweisung(en) warten auf Übergabe – siehe Übergabestatus.`, "warning") : ""));
});
async function myTasks(ctx) {
  const rows = await q(`SELECT a.*, b.id AS beleg_id, b.eingangsnummer, b.empfaenger_firma_id, b.pruefstatus, v.rechnungsnr, v.brutto, v.belegdatum, fe.firma_key, fa.name AS lieferant
     FROM idk_aufgabe a JOIN idk_version v ON v.id=a.version_id JOIN idk_beleg b ON b.id=v.beleg_id AND b.aktuelle_version_id=v.id
     LEFT JOIN org_firma fe ON fe.id=b.empfaenger_firma_id LEFT JOIN org_firma fa ON fa.id=v.aussteller_id WHERE a.status='offen' ORDER BY a.angelegt_am`);
  return rows.filter((r) => (r.empfaenger_firma_id ? ctx.has(r.empfaenger_firma_id, r.erforderliches_recht) : r.erforderliches_recht === "zentraler_eingang" && ctx.zentral) && (!r.zustaendig_user_id || r.zustaendig_user_id === ctx.uid));
}
const taskTable = (rows) => H.table([{ label: "Aufgabe", key: (r) => `${r.art}${r.art !== "Klärung" ? " Stufe " + r.stufe : ""}` }, { label: "Eingangsnr.", raw: (r) => `<a href="${P}/beleg/${r.beleg_id}">${esc(r.eingangsnummer)}</a>` },
  { label: "Firma", key: "firma_key" }, { label: "Lieferant", key: "lieferant" }, { label: "Rechnungsnr.", key: "rechnungsnr" }, { label: "Datum", key: (r) => H.fmtDate(r.belegdatum) }, { label: "Brutto", key: (r) => euro(r.brutto) }, { label: "seit", key: (r) => H.fmtTs(r.angelegt_am) }], rows, "Keine offenen Aufgaben");
get("/aufgaben", async (req, res, ctx) => page(req, res, "/aufgaben", "Meine Aufgaben", taskTable(await myTasks(ctx))));

// ---------- Register ----------
get("/register", async (req, res, ctx) => {
  if (!ctx.any) return deny(res);
  const v = visSql(ctx);
  const where = [v.sql]; const params = [...v.params];
  const f = req.query;
  if (f.firma) { params.push(Number(f.firma)); where.push(`b.empfaenger_firma_id=$${params.length}`); }
  if (f.status) { params.push(f.status); where.push(`b.pruefstatus=$${params.length}`); }
  if (f.monat && /^\d{4}-\d{2}$/.test(f.monat)) { params.push(f.monat); where.push(`to_char(b.eingangsdatum,'YYYY-MM')=$${params.length}`); }
  if (f.zentral) where.push("b.empfaenger_firma_id IS NULL");
  if (f.q) { params.push("%" + f.q + "%"); where.push(`(b.eingangsnummer ILIKE $${params.length} OR v.rechnungsnr ILIKE $${params.length} OR fa.name ILIKE $${params.length} OR fa.firma_key ILIKE $${params.length})`); }
  const rows = await q(`SELECT b.*, v.rechnungsnr, v.belegdatum, v.brutto, v.quelle_format, fe.firma_key, fa.name AS lieferant, bh.besteuerung FROM idk_beleg b JOIN idk_version v ON v.id=b.aktuelle_version_id
     LEFT JOIN org_firma fe ON fe.id=b.empfaenger_firma_id LEFT JOIN org_firma fa ON fa.id=v.aussteller_id LEFT JOIN org_buchhaltung bh ON bh.id=b.buchhaltung_id
     WHERE ${where.join(" AND ")} ORDER BY b.id DESC LIMIT 500`, params);
  const firms = await q("SELECT id, firma_key FROM org_firma WHERE id = ANY($1::int[]) ORDER BY firma_key", [ctx.firms(...VIEW)]);
  const filter = `<form class="row g-2 mb-3" method="get" action="${P}/register">
    <div class="col-auto"><select class="form-select" name="firma"><option value="">alle Firmen</option>${firms.map((x) => `<option value="${x.id}"${String(x.id) === f.firma ? " selected" : ""}>${esc(x.firma_key)}</option>`).join("")}</select></div>
    <div class="col-auto"><select class="form-select" name="status"><option value="">alle Status</option>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}"${k === f.status ? " selected" : ""}>${l[0]}</option>`).join("")}</select></div>
    <div class="col-auto"><input class="form-control" type="month" name="monat" value="${esc(f.monat || "")}"></div>
    <div class="col-auto"><input class="form-control" name="q" placeholder="Nr., Rechnungsnr., Lieferant" value="${esc(f.q || "")}"></div>
    ${ctx.zentral ? `<div class="col-auto form-check mt-2"><input class="form-check-input" type="checkbox" name="zentral" value="1"${f.zentral ? " checked" : ""}> Zentraler Eingang</div>` : ""}
    <div class="col-auto"><button class="btn btn-secondary">Filtern</button></div></form>`;
  page(req, res, "/register", `Register (${rows.length})`, filter + H.table([
    { label: "Eingangsnr.", raw: (r) => `<a href="${P}/beleg/${r.id}">${esc(r.eingangsnummer)}</a>` }, { label: "Eingang", key: (r) => H.fmtDate(r.eingangsdatum) }, { label: "Firma", key: (r) => r.firma_key || "–" },
    { label: "Lieferant", key: "lieferant" }, { label: "Art", key: "belegart" }, { label: "Rechnungsnr.", key: "rechnungsnr" }, { label: "Datum", key: (r) => H.fmtDate(r.belegdatum) },
    { label: "Brutto", key: (r) => euro(r.brutto) }, { label: "Format", key: "quelle_format" }, { label: "Status", raw: (r) => st(r.pruefstatus) }, { label: "Ablage", key: "archiv_zustand" }], rows));
});

// ---------- Belegakte ----------
get("/beleg/:id", async (req, res, ctx) => {
  const b = await one("SELECT * FROM idk_beleg WHERE id=$1", [req.params.id]);
  if (!(await belegVisible(ctx, b))) return deny(res);
  await loadEditLists(req, ctx);
  const v = await one(`SELECT v.*, fa.name AS lieferant, fa.firma_key AS lieferant_key, fe.firma_key, fe.name AS firma_name, bh.bh_key, bh.besteuerung, k.iban_norm, k.pruefstatus AS konto_status, k.kontoinhaber
     FROM idk_version v LEFT JOIN org_firma fa ON fa.id=v.aussteller_id LEFT JOIN org_firma fe ON fe.id=v.empfaenger_id LEFT JOIN org_buchhaltung bh ON bh.id=v.buchhaltung_id
     LEFT JOIN org_bankverbindung k ON k.id=v.glaeubigerkonto_id WHERE v.id=$1`, [b.aktuelle_version_id]);
  const d = v.daten || {};
  const readOnly = !b.empfaenger_firma_id ? !ctx.zentral : !ctx.has(b.empfaenger_firma_id, "eingang", "sachpruefung", "freigabe", "zahlungslauf");
  const canEdit = ["klaerung", "sachpruefung", "freigabe"].includes(b.pruefstatus) && (b.empfaenger_firma_id ? ctx.has(b.empfaenger_firma_id, "eingang", "sachpruefung") : ctx.zentral);
  const fullIban = !readOnly;
  const files = await q("SELECT bd.rolle, bd.reihenfolge, d.* FROM idk_belegdatei bd JOIN idk_datei d ON d.id=bd.datei_id WHERE bd.beleg_id=$1 ORDER BY bd.rolle<>'Original', bd.reihenfolge", [b.id]);
  const pos = await q("SELECT * FROM idk_position WHERE version_id=$1 ORDER BY id", [v.id]);
  const tasks = await q(`SELECT a.*, u.email AS von, vp.email AS vertreten FROM idk_aufgabe a LEFT JOIN users u ON u.id=a.entscheidung_von LEFT JOIN users vp ON vp.id=a.vertretene_person
     WHERE a.version_id IN (SELECT id FROM idk_version WHERE beleg_id=$1) ORDER BY a.id`, [b.id]);
  const jr = await q("SELECT j.*, u.email, vp.email AS vertreten FROM idk_journal j LEFT JOIN users u ON u.id=j.akteur_id LEFT JOIN users vp ON vp.id=j.vertretene_person WHERE beleg_id=$1 ORDER BY j.id", [b.id]);
  const ob = await q("SELECT * FROM idk_outbox o WHERE version_id IN (SELECT id FROM idk_version WHERE beleg_id=$1) ORDER BY id", [b.id]);
  const aus = await q("SELECT a.*, u.email FROM idk_ausgleich a JOIN users u ON u.id=a.erfasst_von WHERE beleg_id=$1 ORDER BY id", [b.id]);
  const versions = await q("SELECT v.id, v.nr, v.erstellt_am, v.versionshash, u.email FROM idk_version v LEFT JOIN users u ON u.id=v.erstellt_von WHERE beleg_id=$1 ORDER BY nr", [b.id]);
  const open = tasks.find((t) => t.status === "offen" && t.version_id === v.id && t.art !== "Klärung");
  const o = await W.offen(null, b.id);
  let html = `<div class="mb-2">${st(b.pruefstatus)} ${H.badge(b.belegart)} ${H.badge(v.quelle_format || "", "light text-dark")} <span class="text-muted">Version ${v.nr} · Hash ${esc(v.versionshash.slice(0, 12))} · Ablage: ${esc(b.archiv_zustand)}</span></div>`;
  const reasons = b.klaergruende || [];
  if (reasons.length) html += `<div class="alert alert-${reasons.some((r) => r.blockierend) ? "warning" : "info"}"><ul class="mb-0">${reasons.map((r) => `<li>${r.blockierend ? "<strong>" : ""}${esc(r.text)}${r.blockierend ? "</strong>" : ""}</li>`).join("")}</ul></div>`;
  if (b.sperrgrund) html += H.alert("Grund: " + b.sperrgrund, "secondary");
  const kv = (rows) => `<table class="table table-sm"><tbody>${rows.map(([k, val]) => `<tr><th style="width:35%">${esc(k)}</th><td>${val}</td></tr>`).join("")}</tbody></table>`;
  html += `<div class="row"><div class="col-lg-6">` + H.card("Belegdaten", kv([
    ["Eingangsnummer", esc(b.eingangsnummer)], ["Empfängerfirma", esc(v.firma_key ? `${v.firma_key} – ${v.firma_name}` : "– unbekannt –")], ["Buchhaltung", esc(v.bh_key ? `${v.bh_key} (${v.besteuerung === "Ist" ? "Ist-Besteuerung" : "Bilanz"})` : "–")],
    ["Lieferant", esc(v.lieferant || "–") + (d.lieferant && d.lieferant.ust_id ? ` <span class="text-muted">${esc(d.lieferant.ust_id)}</span>` : "")], ["Rechnungsnr.", esc(v.rechnungsnr || "–")],
    ["Rechnungsdatum", H.fmtDate(v.belegdatum)], ["Fällig", H.fmtDate(v.faellig_am)], ["Netto / Steuer", `${euro(v.netto)} / ${euro(v.steuer)}`], ["Brutto", `<strong>${euro(v.brutto)}</strong>`],
    ["Zahlbetrag / offen", `${euro(v.zahlbetrag)} / ${fmtDe(o.offen)} €`], ["Zahlungsart", esc(v.zahlungsart)],
    ["Empfängerkonto", v.iban_norm ? `${esc(v.kontoinhaber)} · ${esc(fullIban ? fmtIban(v.iban_norm) : maskIban(v.iban_norm))} ${H.badge(v.konto_status, v.konto_status === "bestätigt" ? "success" : "warning")}` : "–"],
    ["Verwendungszweck", esc(d.verwendungszweck || "")], ["Zahlungsbedingungen", esc(d.zahlungsbedingungen || "")], ["Leitweg-ID / Profil", esc([d.leitweg_id, d.profil].filter(Boolean).join(" · "))],
    ["Belegempfänger lt. Dokument", esc(d.empfaenger_beleg ? [d.empfaenger_beleg.name, d.empfaenger_beleg.ust_id].filter(Boolean).join(" · ") : "")],
    ["Eingangsdatum", H.fmtDate(b.eingangsdatum)]]));
  html += H.card("Dateien", H.table([{ label: "Rolle", key: "rolle" }, { label: "Datei", raw: (f) => `<a href="${P}/datei/${f.id}">${esc(f.originalname)}</a>` }, { label: "Format", key: "format" },
    { label: "Größe", key: (f) => Math.ceil(f.bytes / 1024) + " KB" }, { label: "Ablage", raw: (f) => `<code style="font-size:.75em">${esc(f.speicher_ref)}</code>` },
    { label: "", raw: (f) => (canEdit && f.rolle !== "Original" ? H.btnPost(req, `${P}/beleg/${b.id}/abspalten`, "als eigener Beleg", "btn-outline-secondary btn-sm", { datei_id: f.id }) : "") }], files));
  if (pos.length) html += H.card("Positionen", H.table([{ label: "Pos.", key: "pos_nr" }, { label: "Leistung", key: "leistung" }, { label: "Menge", key: (p) => (p.menge != null ? `${Number(p.menge)} ${p.einheit || ""}` : "") },
    { label: "Einzelpreis", key: (p) => (p.einzelpreis != null ? Number(p.einzelpreis).toLocaleString("de-DE") : "") }, { label: "Netto", key: (p) => euro(p.netto) }, { label: "USt %", key: (p) => (p.steuer_satz != null ? Number(p.steuer_satz) : "") }], pos));
  html += `</div><div class="col-lg-6">`;
  if (open && !readOnly) {
    const may = ctx.has(b.empfaenger_firma_id, open.erforderliches_recht);
    html += H.card(`Entscheidung: ${open.art} Stufe ${open.stufe}`, may ? `<form method="post" action="${P}/beleg/${b.id}/entscheiden">${H.csrf(req)}<input type="hidden" name="aufgabe_id" value="${open.id}"><input type="hidden" name="version_id" value="${v.id}">
      <p class="small text-muted">Die Entscheidung gilt genau für Version ${v.nr} (Hash ${esc(v.versionshash.slice(0, 12))}).</p>${H.input("grund", "Bemerkung / Grund (bei Rückgabe oder Ablehnung Pflicht)", "", { type: "textarea", rows: 2 })}
      <button class="btn btn-success" name="entscheidung" value="ok">${open.art === "Sachprüfung" ? "sachlich richtig" : "freigeben"}</button>
      <button class="btn btn-outline-warning" name="entscheidung" value="zurueck">zurückgeben</button> <button class="btn btn-outline-danger" name="entscheidung" value="ablehnen" onclick="return confirm('Beleg ablehnen?')">ablehnen</button></form>`
      : `<p class="text-muted">Erforderlich: Recht „${esc(RECHT_LABEL[open.erforderliches_recht])}“.</p>`);
  }
  if (canEdit) html += editForm(req, b, v, d, reasons);
  if (["freigegeben"].includes(b.pruefstatus) && ctx.has(b.empfaenger_firma_id, "zahlungslauf", "freigabe")) {
    const hint = ob.map((x) => x.umsatz_hinweis).find(Boolean);
    html += H.card("Zahlungsausgleich (nur mit Kontoumsatzreferenz)", H.form(req, `${P}/beleg/${b.id}/ausgleich`,
      (hint ? H.alert(`Übergabemodul meldet passenden Kontoumsatz: ${H.fmtDate(H.isoDate(hint.datum))} ${hint.betrag || ""} € (Ref. ${hint.ref})`, "info") : "") +
      H.input("betrag", "Betrag", fromCents(o.offen), { required: true }) + H.input("wertstellung", "Wertstellung", hint && hint.datum ? H.isoDate(hint.datum) : "", { type: "date", required: true }) +
      H.input("umsatz_ref", "Kontoumsatzreferenz (z. B. Hibiscus-Umsatz-ID, Auszug/Position)", hint ? hint.ref : "", { required: true }) + H.input("umsatzposition", "Umsatzposition (optional)", ""), "Ausgleich buchen", "btn-outline-success"));
  }
  if (aus.length) html += H.card("Ausgleiche", H.table([{ label: "Wertstellung", key: (a) => H.fmtDate(a.wertstellung) }, { label: "Betrag", key: (a) => euro(a.betrag) }, { label: "Umsatzref.", key: "umsatz_ref" }, { label: "erfasst", key: (a) => `${a.email}, ${H.fmtTs(a.erfasst_am)}` },
    { label: "", raw: (a) => (!a.storno_von && Number(a.betrag) > 0 && ctx.has(b.empfaenger_firma_id, "zahlungslauf", "freigabe") && !aus.some((x) => x.storno_von === a.id) ? H.btnPost(req, `${P}/ausgleich/${a.id}/storno`, "stornieren", "btn-outline-danger btn-sm", {}, "Ausgleich stornieren?") : a.storno_von ? "Storno" : "") }], aus));
  if (ob.length) html += H.card("Zahlungsanweisung", H.table([{ label: "Rev.", key: "revision" }, { label: "Zustand", key: "zustand" }, { label: "Quittung", key: "receipt_ref" }, { label: "Status Übergabemodul", key: "ziel_status" }, { label: "Fehler", key: "letzter_fehler" },
    { label: "", raw: (x) => (["ausstehend", "angenommen"].includes(x.zustand) && ctx.has(b.empfaenger_firma_id, "freigabe", "zahlungslauf") ? H.btnPost(req, `${P}/uebergabe/${x.id}/widerruf`, "widerrufen", "btn-outline-danger btn-sm", {}, "Zahlungsanweisung widerrufen?") : "") }], ob));
  html += H.card("Aufgaben", H.table([{ label: "Art", key: (t) => `${t.art} ${t.stufe || ""}` }, { label: "Version", key: (t) => versions.find((x) => x.id === t.version_id)?.nr }, { label: "Status", key: "status" }, { label: "Recht", key: "erforderliches_recht" },
    { label: "Entschieden", key: (t) => (t.von ? `${t.von}${t.vertreten ? " i. V. " + t.vertreten : ""}, ${H.fmtTs(t.erledigt_am)}` : "") }, { label: "Grund", key: "grund" }], tasks));
  html += H.card("Journal", H.table([{ label: "Zeit", key: (j) => H.fmtTs(j.zeit) }, { label: "Ereignis", key: "ereignis" }, { label: "Wer", key: (j) => (j.email ? j.email + (j.vertreten ? " i. V. " + j.vertreten : "") : `System: ${j.systemquelle}`) },
    { label: "vorher → nachher", key: (j) => [j.vorher, j.nachher].filter(Boolean).join(" → ") }, { label: "Grund", key: "grund" }], jr));
  html += `</div></div>`;
  page(req, res, "/register", `Belegakte ${b.eingangsnummer}`, html);
});
function editForm(req, b, v, d, reasons) {
  const codes = new Set(reasons.map((r) => r.code));
  const klaer = [["", "–"], ...[["DUBLETTE", "Keine Dublette (bestätigen)"], ["KEIN_BELEG", "Ist ein Rechnungsbeleg"], ["ZURUECK", "Rückgabe erledigt"]].filter(([k]) => codes.has(k))];
  return H.card(b.pruefstatus === "klaerung" ? "Klärung / Daten bearbeiten (erzeugt neue Version)" : "Daten korrigieren (neue Version, Freigaben verfallen)",
    `<form method="post" action="${P}/beleg/${b.id}/bearbeiten">${H.csrf(req)}<input type="hidden" name="version_id" value="${v.id}">
     <div class="row"><div class="col-md-6">${H.input("empfaenger_id", "Empfängerfirma", v.empfaenger_id || "", { type: "select", options: [["", "– unbekannt –"], ...req._firms.map((f) => [f.id, `${f.firma_key} – ${f.name}`])] })}</div>
     <div class="col-md-6">${H.input("belegart", "Belegart", b.belegart, { type: "select", options: ["Rechnung", "Korrektur", "Gutschrift"] })}</div></div>
     ${codes.has("EMPF_KONFLIKT") ? H.input("empfaenger_bestaetigen", "Empfängerfirma trotz Konflikt bestätigen", false, { type: "checkbox" }) : ""}
     <div class="row"><div class="col-md-6">${H.input("aussteller_id", "Lieferant", v.aussteller_id || "", { type: "select", options: [["", "–"], ...req._suppliers.map((f) => [f.id, `${f.name} (${f.firma_key})`])] })}</div>
     <div class="col-md-6">${H.input("aussteller_neu", "oder neuer Lieferant (Name)", "")}</div></div>
     <div class="row"><div class="col-md-4">${H.input("rechnungsnr", "Rechnungsnr.", v.rechnungsnr)}</div><div class="col-md-4">${H.input("belegdatum", "Rechnungsdatum", H.isoDate(v.belegdatum), { type: "date" })}</div>
     <div class="col-md-4">${H.input("faellig_am", "fällig am", H.isoDate(v.faellig_am), { type: "date" })}</div></div>
     <div class="row"><div class="col-md-3">${H.input("netto", "Netto", v.netto)}</div><div class="col-md-3">${H.input("steuer", "Steuer", v.steuer)}</div><div class="col-md-3">${H.input("brutto", "Brutto", v.brutto)}</div><div class="col-md-3">${H.input("zahlbetrag", "Zahlbetrag", v.zahlbetrag)}</div></div>
     <div class="row"><div class="col-md-4">${H.input("zahlungsart", "Zahlungsart", v.zahlungsart, { type: "select", options: ["Überweisung", "Lastschrift", "bereits bezahlt", "Verrechnung", "keine Zahlung"] })}</div>
     <div class="col-md-5">${H.input("iban", "IBAN Lieferant", d.iban ? fmtIban(d.iban) : "")}</div><div class="col-md-3">${H.input("bic", "BIC", d.bic || "")}</div></div>
     <div class="row"><div class="col-md-6">${H.input("kontoinhaber", "Kontoinhaber", d.kontoinhaber || "")}</div><div class="col-md-6">${H.input("verwendungszweck", "Verwendungszweck", d.verwendungszweck || "")}</div></div>
     ${klaer.length > 1 ? H.input("klaeren", "Klärgrund erledigen", "", { type: "select", options: klaer }) : ""}${H.input("grund", "Begründung (Journal)", "")}
     <button class="btn btn-primary">Neue Version speichern</button></form>` +
    (b.pruefstatus === "klaerung" ? `<hr>` + H.btnPost(req, `${P}/beleg/${b.id}/ablehnen`, "Beleg ablehnen / kein Beleg", "btn-outline-danger btn-sm", { grund: "In Klärung abgelehnt" }, "Beleg ablehnen?") : ""));
}
async function loadEditLists(req, ctx) {
  const ids = ctx.zentral ? null : ctx.firms("eingang", "sachpruefung");
  req._firms = await q(`SELECT id, firma_key, name FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv ${ids ? "AND id = ANY($1::int[])" : ""} ORDER BY firma_key`, ids ? [ids] : []);
  req._suppliers = await q("SELECT id, firma_key, name FROM org_firma WHERE aktiv ORDER BY name LIMIT 2000");
}

post("/beleg/:id/entscheiden", async (req, res, ctx) => {
  await W.decide(ctx, { aufgabe_id: Number(req.body.aufgabe_id), version_id: Number(req.body.version_id), entscheidung: req.body.entscheidung, grund: (req.body.grund || "").trim() });
  flashBack(req, res, `${P}/beleg/${req.params.id}`, null, "Entscheidung gespeichert.");
});
post("/beleg/:id/bearbeiten", async (req, res, ctx) => {
  await W.edit(ctx, Number(req.params.id), req.body || {});
  flashBack(req, res, `${P}/beleg/${req.params.id}`, null, "Neue Version gespeichert.");
});
post("/beleg/:id/ablehnen", async (req, res, ctx) => { await W.rejectBeleg(ctx, Number(req.params.id), req.body.grund); res.redirect(`${P}/beleg/${req.params.id}`); });
post("/beleg/:id/ausgleich", async (req, res, ctx) => {
  const voll = await W.addAusgleich(ctx, Number(req.params.id), req.body || {});
  flashBack(req, res, `${P}/beleg/${req.params.id}`, null, voll ? "Beleg ausgeglichen." : "Teilausgleich gebucht.");
});
post("/ausgleich/:id/storno", async (req, res, ctx) => {
  const a = await one("SELECT beleg_id FROM idk_ausgleich WHERE id=$1", [req.params.id]);
  await W.stornoAusgleich(ctx, Number(req.params.id), "Storno durch Benutzer");
  res.redirect(`${P}/beleg/${a.beleg_id}`);
});
// Anlage als eigenen Beleg abspalten (z. B. zwei Rechnungen in einer Mail)
post("/beleg/:id/abspalten", async (req, res, ctx) => {
  const b = await one("SELECT * FROM idk_beleg WHERE id=$1", [req.params.id]);
  if (!(b.empfaenger_firma_id ? ctx.has(b.empfaenger_firma_id, "eingang", "sachpruefung") : ctx.zentral)) return deny(res);
  const bd = await one("SELECT * FROM idk_belegdatei WHERE beleg_id=$1 AND datei_id=$2 AND rolle<>'Original'", [b.id, req.body.datei_id]);
  if (!bd) throw new W.Fehler("Datei nicht gefunden.");
  const e = await one("SELECT * FROM idk_eingang WHERE id=$1", [b.eingang_id]);
  const f = await one("SELECT * FROM idk_datei WHERE id=$1", [bd.datei_id]);
  await q("DELETE FROM idk_belegdatei WHERE id=$1", [bd.id]);
  const buf = await archive.get(f.speicher_ref);
  const rec = await require("./erkennung").recognize({ name: f.originalname, mime: f.mime, buffer: buf });
  const own = { firms: await q("SELECT id, firma_key, name, ust_id FROM org_firma WHERE ist_rechnungseingangsfirma AND aktiv"), ibans: [] };
  const nb = await intake._createBeleg(e, { orig: { f, rec }, anlagen: [] }, own);
  await tx((c) => require("./journal").log(c, { beleg_id: b.id, ereignis: "Anlage abgespalten", nachher: nb.eingangsnummer, akteur_id: ctx.uid }));
  res.redirect(`${P}/beleg/${nb.id}`);
});
post("/beleg/:id/archiv", async (req, res, ctx) => { await W.syncArchive(Number(req.params.id)); res.redirect(`${P}/beleg/${req.params.id}`); });

// Dateidownload mit Firmenpruefung
get("/datei/:id", async (req, res, ctx) => {
  const f = await one("SELECT d.*, e.firma_hint_id FROM idk_datei d JOIN idk_eingang e ON e.id=d.eingang_id WHERE d.id=$1", [req.params.id]);
  if (!f) return deny(res);
  const b = await one("SELECT b.* FROM idk_belegdatei bd JOIN idk_beleg b ON b.id=bd.beleg_id WHERE bd.datei_id=$1", [f.id]);
  const ok = b ? await belegVisible(ctx, b) : f.firma_hint_id ? ctx.has(f.firma_hint_id, ...VIEW) : ctx.zentral;
  if (!ok) return deny(res);
  const buf = await archive.get(f.speicher_ref);
  res.setHeader("Content-Type", f.mime || "application/octet-stream");
  res.setHeader("Content-Disposition", `${/pdf|image/.test(f.mime) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.speicher_ref.split("/").pop())}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox");
  res.end(buf);
});

// ---------- Upload ----------
get("/upload", async (req, res, ctx) => {
  const firms = await q("SELECT id, firma_key, name FROM org_firma WHERE id = ANY($1::int[]) AND aktiv ORDER BY firma_key", [ctx.firms("eingang")]);
  if (!firms.length && !ctx.zentral) return deny(res, "Für den Upload ist das Recht „Eingang“ erforderlich.");
  page(req, res, "/upload", "Rechnung hochladen (Rückfallebene)", `<form method="post" action="${P}/upload" enctype="multipart/form-data">${H.csrf(req)}
    ${H.input("firma_id", "Empfängerfirma", "", { type: "select", options: [...(ctx.zentral ? [["", "– unbekannt (zentraler Eingang) –"]] : []), ...firms.map((f) => [f.id, `${f.firma_key} – ${f.name}`])] })}
    <div class="mb-2"><label class="form-label">Dateien (XRechnung-XML, ZUGFeRD-/PDF, Scan als PDF/JPG/PNG/TIFF; mehrere Dateien = ein Eingang)</label><input class="form-control" type="file" name="dateien" multiple required></div>
    <button class="btn btn-primary">Hochladen</button></form>`);
});
post("/upload", async (req, res, ctx) => {
  const firma = req.body.firma_id ? Number(req.body.firma_id) : null;
  if (firma ? !ctx.has(firma, "eingang") : !ctx.zentral) return deny(res);
  let fl = req.files && (req.files.dateien || req.files["dateien[]"]);
  if (!fl) throw new W.Fehler("Keine Datei übermittelt.");
  fl = Array.isArray(fl) ? fl : [fl];
  const files = fl.map((f) => ({ name: f.name, mime: f.mimetype, buffer: f.data && f.data.length ? f.data : fs.readFileSync(f.tempFilePath) }));
  const e = await intake.upload({ user: req.user, firma_id: firma, files });
  let r; try { r = await intake.verarbeiten(e.id); } catch (err) { return flashBack(req, res, `${P}/eingaenge`, "Gesichert, aber Verarbeitung fehlgeschlagen: " + err.message); }
  const bl = await q("SELECT id FROM idk_beleg WHERE eingang_id=$1 ORDER BY id", [e.id]);
  flashBack(req, res, bl.length === 1 ? `${P}/beleg/${bl[0].id}` : `${P}/register`, null, `Erfasst: ${(r.belege || []).join(", ")}`);
});

// ---------- Eingaenge (Transport) ----------
get("/eingaenge", async (req, res, ctx) => {
  const ids = ctx.firms("eingang", "revision");
  if (!ids.length && !ctx.zentral && !ctx.admin) return deny(res);
  const rows = await q(`SELECT e.*, k.kanal_key, f.firma_key, (SELECT count(*) FROM idk_datei d WHERE d.eingang_id=e.id)::int AS dateien,
      (SELECT string_agg(b.eingangsnummer, ', ') FROM idk_beleg b WHERE b.eingang_id=e.id) AS belege FROM idk_eingang e JOIN idk_kanal k ON k.id=e.kanal_id LEFT JOIN org_firma f ON f.id=e.firma_hint_id
      WHERE (e.firma_hint_id = ANY($1::int[]) OR ($2 AND e.firma_hint_id IS NULL)) ORDER BY e.id DESC LIMIT 300`, [ids, ctx.zentral || ctx.admin]);
  page(req, res, "/eingaenge", "Eingänge (Transportvorgänge)", H.table([{ label: "ID", key: "id" }, { label: "Kanal", key: "kanal_key" }, { label: "empfangen", key: (r) => H.fmtTs(r.empfangen_am) },
    { label: "Absender", key: "absender_mail" }, { label: "Zustelladresse", key: "zugestellte_adresse" }, { label: "Firma (Zustellweg)", key: "firma_key" }, { label: "Betreff", key: "betreff" }, { label: "Dateien", key: "dateien" },
    { label: "Zustand", key: "zustand" }, { label: "Belege", key: "belege" }, { label: "Fehler", key: "fehlergrund" },
    { label: "", raw: (r) => (["fehler"].includes(r.zustand) ? H.btnPost(req, `${P}/eingaenge/${r.id}/neu`, "erneut verarbeiten", "btn-outline-primary btn-sm") : "") }], rows));
});
post("/eingaenge/:id/neu", async (req, res, ctx) => {
  const e = await one("SELECT * FROM idk_eingang WHERE id=$1", [req.params.id]);
  if (!e || !(e.firma_hint_id ? ctx.has(e.firma_hint_id, "eingang") : ctx.zentral || ctx.admin)) return deny(res);
  const files = await q("SELECT count(*)::int n, count(gesichert_am)::int g FROM idk_datei WHERE eingang_id=$1", [e.id]);
  if (files[0].n && files[0].n === files[0].g) await q("UPDATE idk_eingang SET zustand='gesichert', fehlergrund=NULL WHERE id=$1 AND zustand='fehler'", [e.id]);
  else throw new W.Fehler("Dateien sind nicht vollständig gesichert – erneuter Abruf über den Kanal erforderlich.");
  try { await intake.verarbeiten(e.id); flashBack(req, res, `${P}/eingaenge`, null, "Verarbeitet."); } catch (err) { flashBack(req, res, `${P}/eingaenge`, err.message); }
});

// ---------- Uebergabestatus ----------
get("/uebergabe", async (req, res, ctx) => {
  const ids = ctx.firms("freigabe", "zahlungslauf", "revision");
  const rows = await q(`SELECT o.*, b.id AS beleg_id, b.eingangsnummer, f.firma_key FROM idk_outbox o JOIN idk_version v ON v.id=o.version_id JOIN idk_beleg b ON b.id=v.beleg_id JOIN org_firma f ON f.id=b.empfaenger_firma_id
     WHERE b.empfaenger_firma_id = ANY($1::int[]) ORDER BY o.id DESC LIMIT 500`, [ids]);
  const api = outbox.findApi();
  page(req, res, "/uebergabe", "Übergabestatus Zahlungsanweisungen", (api ? "" : H.alert("Kein Übergabemodul (saltcorn-hibiscus) aktiv – freigegebene Anweisungen bleiben „ausstehend“.", "warning")) +
    (ids.length ? H.btnPost(req, `${P}/uebergabe/senden`, "Ausstehende jetzt übergeben / Status abfragen", "btn-primary btn-sm mb-2") : "") +
    H.table([{ label: "Eingangsnr.", raw: (r) => `<a href="${P}/beleg/${r.beleg_id}">${esc(r.eingangsnummer)}</a>` }, { label: "Firma", key: "firma_key" }, { label: "Rev.", key: "revision" },
      { label: "Betrag", key: (r) => euro(r.payload.amount) }, { label: "Empfänger", key: (r) => `${r.payload.creditor_name} ${maskIban(r.payload.creditor_iban)}` }, { label: "Termin", key: (r) => H.fmtDate(r.payload.requested_date) },
      { label: "Zustand", key: "zustand" }, { label: "Quittung", key: "receipt_ref" }, { label: "Status Hibiscus-Modul", key: "ziel_status" }, { label: "Versuche", key: "versuche" }, { label: "Hinweis", key: "letzter_fehler" }], rows));
});
post("/uebergabe/senden", async (req, res, ctx) => {
  if (!ctx.firms("freigabe", "zahlungslauf").length) return deny(res);
  await q("UPDATE idk_outbox SET naechster_versuch=now() WHERE zustand='ausstehend'");
  const n = await outbox.deliverPending(); const s = await outbox.pollStatus();
  flashBack(req, res, `${P}/uebergabe`, null, `${n} übergeben, ${s} Statusänderungen.`);
});
post("/uebergabe/:id/widerruf", async (req, res, ctx) => {
  const r = await one("SELECT v.beleg_id FROM idk_outbox o JOIN idk_version v ON v.id=o.version_id WHERE o.id=$1", [req.params.id]);
  try { await outbox.revoke(ctx, Number(req.params.id)); flashBack(req, res, `${P}/beleg/${r.beleg_id}`, null, "Widerrufen."); } catch (e) { flashBack(req, res, `${P}/beleg/${r.beleg_id}`, e.message); }
});

module.exports = { routes, topNav, P };
// Stammdaten (gemeinsame Oberflaeche) und Einstellungen
routes.push(...orgRoutes(P, "InvoiceDesk", topNav));
require("./ui-settings")(routes, { get, post, page, deny, flashBack });
