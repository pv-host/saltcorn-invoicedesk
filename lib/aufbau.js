"use strict";
// Aufbau nativer Saltcorn-Strukturen (Tabellen, Felder, Ansichten, Seiten, Trigger, Menue).
// Grundsatz: nur FEHLENDE Objekte werden angelegt. Vorhandene Objekte (auch vom Anwender
// geaenderte) werden nie ueberschrieben oder geloescht.
// Diese Datei wird in mehrere Plugins kopiert (lib/aufbau.js) – Quelle: _gemeinsam/aufbau.js

const Table = require("@saltcorn/data/models/table");
const Field = require("@saltcorn/data/models/field");
const View = require("@saltcorn/data/models/view");
const Page = require("@saltcorn/data/models/page");
const Trigger = require("@saltcorn/data/models/trigger");
const Role = require("@saltcorn/data/models/role");
const { getState } = require("@saltcorn/data/db/state");

let rnd = 0;
const rid = (p = "x") => `${p}${Date.now().toString(36)}${(rnd++).toString(36)}`;

// ---------- Layout-Bausteine (Saltcorn-Builder-Format) ----------
// Rollenmarker 99 in den Spezifikationen = „alle angemeldeten Benutzer“: wird auf die niedrigste
// Berechtigungsstufe oberhalb von „public“ (100) aufgelöst, die in dieser Instanz existiert (Standard: 80 user).
const ALLE_MARKER = 99;
let ALLE_CACHE = null;
async function alleRolle() {
  const ids = (await Role.find({})).map((r) => +r.id).filter((i) => i < 100);
  ALLE_CACHE = Math.max(80, ...ids); return ALLE_CACHE;
}
const R = (v, dflt) => (v === ALLE_MARKER ? ALLE_CACHE || 80 : v ?? dflt);
const menuAufloesen = (it) => ({ ...it, ...(it.min_role !== undefined ? { min_role: R(it.min_role) } : {}), ...(it.subitems ? { subitems: it.subitems.map(menuAufloesen) } : {}) });
const L = {
  field: (field_name, fieldview = "as_text", configuration = {}) => ({ type: "field", field_name, fieldview, configuration, block: false, textStyle: "" }),
  join: (join_field, fieldview = "as_text") => ({ type: "join_field", join_field, fieldview, block: false, textStyle: "" }),
  text: (contents, textStyle = "") => ({ type: "blank", contents, block: false, textStyle, isFormula: {} }),
  html: (contents) => ({ type: "blank", contents, isHTML: true, block: false, textStyle: "" }),
  formula: (contents, textStyle = "") => ({ type: "blank", contents, isFormula: { text: true }, block: false, textStyle }),
  h: (contents, level = "h5") => ({ type: "blank", contents, block: false, textStyle: level }),
  br: () => ({ type: "line_break" }),
  action: (action_name, { label, style = "btn-primary", size = "btn-sm", confirm = false, configuration = {}, minRole = 100, showIf, cls } = {}) => {
    const o = { type: "action", action_name, action_label: label || action_name, action_style: style, action_size: size, confirm, configuration, rndid: rid("a"), block: false, minRole };
    if (cls) o.action_class = cls;
    if (showIf) o.showIfFormula = showIf;
    return o;
  },
  link: (view, label, { style = "btn btn-outline-primary btn-sm", popup = false, extra_state_fml = "", in_modal, cls } = {}) =>
    ({ type: "view_link", view, view_label: label, link_style: style, block: false, minRole: 100, in_modal: in_modal ?? popup, extra_state_fml, isFormula: {}, ...(cls ? { link_class: cls } : {}) }),
  embed: (view, { state = "shared", relation } = {}) => { const o = { type: "view", view, name: rid("v"), state, contents: "" }; if (relation) o.relation = relation; return o; },
  card: (title, contents, extra = {}) => ({ type: "card", title, contents, isFormula: {}, ...extra }),
  above: (...items) => ({ above: items.flat() }),
  besides: (items, widths, aligns) => ({ besides: items, widths: widths || items.map(() => Math.floor(12 / items.length)), breakpoints: items.map(() => "md"), aligns: aligns || items.map(() => "start"), style: {} }),
  // Zeile "Bezeichnung | Inhalt" wie im Saltcorn-Standardaufbau
  row: (label, contents, widths = [3, 9]) => ({
    widths, aligns: ["end", "start"], breakpoints: ["md", "md"], mobileAligns: ["start"], style: { "margin-bottom": "0.6rem" },
    besides: [{ above: [null, { type: "blank", contents: label, block: false, textStyle: "fw-bold", isFormula: {} }] }, { above: [null, contents] }],
  }),
  container: (contents, style = {}, cls = "") => ({ type: "container", contents, style, customClass: cls }),
};
// ---------- Gestaltung (Columns + Container) ----------
// Schaltflächen auf volle Spaltenbreite (Aktionen benötigen dafür block)
const breit = (k) => (k.type === "action" ? { ...k, block: true, action_class: "w-100" } : k.type === "view_link" ? { ...k, block: true, link_class: "w-100" } : k);
// Knopfleiste: Schaltflächen nebeneinander mit Abstand, umbrechend; abgesetzt vom Text darüber
L.knopfleiste = (...items) => L.container(L.above(...items.flat()), {}, "d-flex flex-wrap gap-2 align-items-center mt-3");
// Erklärender Text links, Schaltflächen rechts untereinander (gleich breit); auf schmalen Bildschirmen untereinander
L.erklaerung = (text, knoepfe, widths = [7, 5]) => L.besides([
  L.container(typeof text === "string" ? L.text(text) : text, {}, "text-muted pe-md-4 mb-3 mb-md-0"),
  L.container(L.above(...knoepfe.map(breit)), {}, "d-grid gap-2")], widths);
// Hinweistext in Formularen: eigene Zeile mit Abstand
L.hinweis = (text) => L.container(L.text(text), {}, "small text-muted mt-3");
// Zweizeilige Listenzelle: Hauptwert, darunter klein und grau ein Zusatzwert
L.zelle = (oben, unten) => ({ above: [{ ...oben, block: true }, { ...unten, block: true, textStyle: ["small", "text-muted"] }] });
// kein Zeilenumbruch (Datum, Nummern, Beträge)
L.nowrap = (seg) => ({ above: [{ ...seg, textStyle: ["text-nowrap"] }] }); // als Container, damit Saltcorn die Klasse auch in Listenzellen setzt
// Abschnitt (Karte) mit Abstand nach oben
L.karte = (title, contents, extra = {}) => L.card(title, contents, { class: "mt-3", ...extra });
// Seitenkopf: Titel und eine Zeile Erläuterung, darunter Trennlinie – auf jeder Plugin-Seite gleich
L.seitenkopf = (titel, text) => L.container(L.above({ ...L.h(titel, "h3"), block: true }, ...(text ? [L.container(L.text(text), {}, "text-muted")] : [])), {}, "pb-2 mb-1 border-bottom");
// Karten nebeneinander (gleich hoch) – als eigene Zeile mit demselben Abstand wie einzelne Karten
// (Saltcorn setzt Karten in Spalten sonst mt-4 und h-100 – dadurch ragten sie in die nächste Karte)
L.zeile = (karten, widths) => L.container({ ...L.besides(karten.map((k) => ({ ...k, class: "mt-0" })), widths), style: { "margin-bottom": "0" } }, {}, "mt-3");
// Hinweis zu einem einzelnen Feld: direkt unter dem Eingabefeld (Spalte der Eingabe)
L.feldhinweis = (text, widths = [3, 9]) => ({ ...L.row("", L.container(L.text(text), {}, "small text-muted")), widths, style: { "margin-top": "-0.3rem", "margin-bottom": "0.6rem" } });
// Abbrechen: schließt das Popup ohne Speichern (direkt aufgerufen: zurück)
L.abbrechen = (label = "Abbrechen") => L.html(`<button type="button" class="btn btn-outline-secondary" onclick="if(document.querySelector('#scmodal.show')&&window.close_saltcorn_modal){close_saltcorn_modal()}else{history.back()}">${label}</button>`);
// Knopfleiste der Formulare: links Speichern und Abbrechen, rechts (optional) Löschen; abgesetzt mit Abstand und Trennlinie
L.LEISTE = "mt-3 pt-3 border-top";
L.formleiste = ({ speichern, abbrechen, loeschen } = {}) => {
  const links = L.container(L.above(speichern, ...(abbrechen === false ? [] : [abbrechen || L.abbrechen()])), {}, "d-flex flex-wrap gap-2 align-items-center");
  return L.container(loeschen ? L.besides([links, loeschen], [8, 4], ["start", "end"]) : links, {}, L.LEISTE);
};

// Spalten aus Layout ableiten (Saltcorn benoetigt sie fuer Abfrage-Felder)
function columnsFromLayout(layout) {
  const cols = [];
  const walk = (s) => {
    if (!s) return;
    if (Array.isArray(s)) return s.forEach(walk);
    if (typeof s !== "object") return;
    if (s.above) walk(s.above);
    if (s.besides) walk(s.besides);
    if (s.contents && typeof s.contents === "object") walk(s.contents);
    if (s.tabs) walk(s.tabs);
    switch (s.type) {
      case "field": cols.push({ type: "Field", field_name: s.field_name, fieldview: s.fieldview, configuration: s.configuration || {}, block: false }); break;
      case "join_field": cols.push({ type: "JoinField", join_field: s.join_field, fieldview: s.fieldview, block: false }); break;
      case "action": cols.push({ type: "Action", action_name: s.action_name, action_label: s.action_label, action_style: s.action_style, action_size: s.action_size, confirm: s.confirm, configuration: s.configuration, rndid: s.rndid, minRole: s.minRole, ...(s.action_class ? { action_class: s.action_class } : {}), ...(s.block ? { block: true } : {}), ...(s.showIfFormula ? { showIfFormula: s.showIfFormula } : {}) }); break;
      case "view_link": cols.push({ type: "ViewLink", view: s.view, view_label: s.view_label, link_style: s.link_style, in_modal: s.in_modal, extra_state_fml: s.extra_state_fml, minRole: s.minRole, ...(s.link_class ? { link_class: s.link_class } : {}) }); break;
      case "dropdown_filter": cols.push({ type: "DropDownFilter", field_name: s.field_name, neutral_label: s.neutral_label, full_width: s.full_width, all_options: s.all_options !== false }); break; // all_options: keine Distinct-Abfrage (Eigentumsformel mit Firmenliste ist nicht in SQL uebersetzbar)
      case "toggle_filter": cols.push({ type: "ToggleFilter", field_name: s.field_name, value: s.value, label: s.label }); break;
      case "search_bar": cols.push({ type: "SearchBar" }); break;
    }
  };
  walk(layout);
  return cols;
}
// Listenansicht: spalten = [{label, seg}] mit seg aus L.field / L.join / L.action / L.link
// Listen: automatische Spaltenbreiten (kein Umbruch mitten im Wort), Zeilen hervorheben, Inhalte vertikal mittig
const LISTE = { _table_layout: "Auto", _hover_rows: true, _cell_valign: "Middle" };
function listConfig(spalten, default_state = {}) {
  const kopf = ({ label, breite, ausr }) => ({ header_label: label ? String(label).replace(/ /g, "\u00a0").replace(/-/g, "\u2011") : "\u00a0", alignment: ausr || "Default", col_width_units: "px", ...(breite ? { col_width: breite } : {}) });
  const besides = spalten.map((c) => ({ contents: c.seg, ...kopf(c) }));
  const layout = { list_columns: true, besides };
  const columns = spalten.flatMap((c) => columnsFromLayout(c.seg).map((x) => ({ ...x, ...kopf(c) })));
  return { columns, layout, default_state: { _rows_per_page: 50, ...LISTE, ...default_state }, _omit_header: false };
}
// Einheitliche Liste: Datenspalten | Aktionen (gleiche Breite) | Aktiv | Bearbeiten bzw. Öffnen (immer zuletzt, gleiche Breite)
const LAYOUT = 5;
// Kontrollkästchen mit Standardwert: Saltcorn 1.6 übernimmt bei neuen Datensätzen den Standardwert von Ja/Nein-Feldern
// nicht ins Formular (z. B. „Aktiv“ wäre leer). ivd_schalter setzt ihn vor, solange noch kein Wert gespeichert ist.
const SCHALTER = { ivd_schalter: { type: "Bool", isEdit: true, description: "Kontrollkästchen – bei neuen Datensätzen mit dem Standardwert des Feldes vorbelegt",
  run: (nm, v, attrs = {}, cls, required, field) => {
    const an = v == null ? !!(field && field.attributes && field.attributes.default === true) : !!v;
    const e = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    return `<input class="me-2 mt-1 ${e(cls || "")}" data-fieldname="${e(field ? field.name : nm)}" type="checkbox" name="${e(nm)}" id="input${e(nm)}"${an ? " checked" : ""}${attrs.readonly ? " readonly" : ""}>`;
  } } }; // Kennung des einheitlichen Layouts (attributes.ivd_layout) – umgestellte Ansichten werden nicht erneut ersetzt
const BREITE = { knopf: 120, aktion: 150, aktiv: 70 };
const KNOPF = "btn btn-outline-primary btn-sm";
function einheitlicheListe({ daten = [], aktionen = [], aktiv = null, bearbeiten = null, oeffnen = null, neu = null, state = {} }) {
  const sp = [...daten];
  for (const a of aktionen) sp.push({ label: "", seg: { ...a, action_style: `${a.action_style || "btn-primary"} text-nowrap`, action_size: "btn-sm", action_class: "w-100", block: true }, breite: BREITE.aktion });
  if (aktiv) sp.push({ label: "Aktiv", seg: L.field(aktiv, "show"), breite: BREITE.aktiv, ausr: "Center" });
  if (bearbeiten) sp.push({ label: "", seg: L.link("Own:" + bearbeiten, "Bearbeiten", { style: KNOPF, popup: true, cls: "w-100" }), breite: BREITE.knopf });
  if (oeffnen) sp.push({ label: "", seg: L.link(oeffnen.view, oeffnen.label || "Öffnen", { style: oeffnen.style || KNOPF, popup: !!oeffnen.popup, cls: "w-100" }), breite: BREITE.knopf });
  const cfg = listConfig(sp, state);
  if (neu) Object.assign(cfg, { view_to_create: neu.view, create_view_display: "Popup", create_view_label: neu.label, create_link_style: "btn btn-primary", create_link_size: "btn-sm" });
  return cfg;
}
// Bearbeiten-Formulare als Popup (50 % Breite), Akten 80 %
const POPUP = (titel, breite = 50) => ({ popup_title: titel, popup_width: breite, popup_width_units: "%", popup_minwidth: 380, popup_minwidth_units: "px" });
// Signatur einer Ansicht (Menge der Spalten) – erkennt unveränderte Plugin-Ansichten früherer Versionen
const signatur = (cfg) => [...new Set(((cfg || {}).columns || []).map((c) => `${c.type}:${c.field_name || c.join_field || c.view || c.action_name || ""}`))].sort().join("|");
// Fingerabdruck eines Layouts (ohne Zufallskennungen, Schlüssel sortiert) – erkennt unveränderte Plugin-Layouts früherer Versionen
// ohneSchalter: Feldansicht ivd_schalter wie „edit“ behandeln (vom Plugin selbst gesetzt, keine Anpassung)
function layoutSig(layout, ohneSchalter = false) {
  const norm = (o) => { if (Array.isArray(o)) return o.map(norm); if (!o || typeof o !== "object") return o;
    const r = {}; for (const k of Object.keys(o).sort()) { if (k === "rndid" || (k === "name" && o.type === "view")) continue; r[k] = ohneSchalter && k === "fieldview" && o[k] === "ivd_schalter" ? "edit" : norm(o[k]); } return r; };
  return require("crypto").createHash("sha1").update(JSON.stringify(norm(layout || {}))).digest("hex").slice(0, 16);
}
function showConfig(layout) { return { columns: columnsFromLayout(layout), layout, page_title: "" }; }
function editConfig(layout, extra = {}) {
  return { columns: columnsFromLayout(layout), layout, fixed: {}, auto_save: false, split_paste: false, destination_type: "Back to referer", view_when_done: null, ...extra };
}
function filterConfig(layout) { return { columns: columnsFromLayout(layout), layout }; }

// ---------- Anlegen (nur fehlende Objekte) ----------
async function ensureRoles(roles, log) {
  for (const r of roles || []) {
    const ex = await Role.findOne({ id: r.id });
    if (!ex) { await Role.create({ id: r.id, role: r.role }); log.push(`Rolle ${r.role} angelegt`); }
  }
}
async function ensureTables(tables, log) {
  // 1. Tabellen
  for (const t of tables) {
    let tb = Table.findOne({ name: t.name });
    if (!tb) {
      tb = await Table.create(t.name, { min_role_read: R(t.min_role_read, 1), min_role_write: R(t.min_role_write, 1), versioned: !!t.versioned, is_user_group: !!t.is_user_group, description: t.description || "" });
      log.push(`Tabelle ${t.name} angelegt`);
      t._neu = true;
    }
  }
  await getState().refresh_tables(true);
  // 2. Felder (Schluesselfelder setzen vorhandene Zieltabellen voraus, berechnete zuletzt)
  const ordered = (t) => [...t.fields.filter((f) => !f.calculated), ...t.fields.filter((f) => f.calculated)];
  for (const t of tables) {
    const tb = Table.findOne({ name: t.name });
    const have = new Set(tb.getFields().map((f) => f.name));
    for (const f of ordered(t)) {
      if (have.has(f.name)) continue;
      const def = { table: tb, name: f.name, label: f.label || f.name, type: f.type, required: !!f.required && !!t._neu, is_unique: !!f.is_unique, attributes: f.attributes || {}, description: f.description || "" };
      if (f.calculated) Object.assign(def, { calculated: true, expression: f.expression, stored: f.stored !== false });
      if (f.default !== undefined) def.attributes.default = f.default;
      try { await Field.create(def); log.push(`Feld ${t.name}.${f.name} angelegt`); }
      catch (e) { log.push(`FEHLER Feld ${t.name}.${f.name}: ${e.message}`); }
    }
    await getState().refresh_tables(true);
  }
  // 3. Tabelleneigenschaften, die Felder voraussetzen (nur bei neu angelegten Tabellen)
  for (const t of tables) {
    if (!t._neu) continue;
    const tb = Table.findOne({ name: t.name });
    const upd = {};
    if (t.ownership_formula) upd.ownership_formula = t.ownership_formula;
    if (t.ownership_field) { const f = tb.getFields().find((x) => x.name === t.ownership_field); if (f) upd.ownership_field_id = f.id; }
    if (Object.keys(upd).length) await tb.update(upd);
  }
  await getState().refresh_tables(true);
}
// Reparatur: Edit-/Show-Ansichten ohne Spaltenliste (columns) führen in Saltcorn beim Öffnen eines
// Datensatzes zu "Cannot read properties of undefined (reading 'map')". Spalten aus dem gespeicherten
// Layout neu ableiten – das Layout (auch eigene Anpassungen) bleibt unverändert.
async function repairViews(views, log) {
  for (const v of views) {
    const vw = View.findOne({ name: v.name });
    if (!vw || !["Edit", "Show"].includes(vw.viewtemplate)) continue;
    const cfg = vw.configuration || {};
    if (Array.isArray(cfg.columns) || !cfg.layout) continue;
    try {
      await View.update({ configuration: { ...cfg, columns: columnsFromLayout(cfg.layout) } }, vw.id);
      log.push(`Ansicht ${v.name}: fehlende Spaltenliste aus dem Layout wiederhergestellt`);
    } catch (e) { log.push(`FEHLER Ansicht ${v.name} reparieren: ${e.message}`); }
  }
}
async function ensureViews(views, log) {
  await repairViews(views, log);
  for (const v of views) {
    if (View.findOne({ name: v.name })) continue;
    const tb = v.table ? Table.findOne({ name: v.table }) : null;
    if (v.table && !tb) { log.push(`FEHLER Ansicht ${v.name}: Tabelle ${v.table} fehlt`); continue; }
    try {
      const configuration = typeof v.configuration === "function" ? await v.configuration(tb) : v.configuration;
      await View.create({ name: v.name, table_id: tb ? tb.id : null, viewtemplate: v.viewtemplate, configuration, min_role: R(v.min_role, 80), description: v.description || "", default_render_page: null, attributes: { page_title: v.title || "", ...(v.popup ? POPUP(v.popup, v.popup_breite) : {}), ...(v.ersetzen_sig || v.ersetzen_layout ? { ivd_layout: LAYOUT } : {}) } });
      log.push(`Ansicht ${v.name} angelegt`);
    } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
  }
  await getState().refresh_views(true);
}
async function ensurePages(pages, log) {
  for (const p of pages) {
    if (Page.findOne({ name: p.name })) continue;
    try {
      await Page.create({ name: p.name, title: p.title || p.name, description: p.description || "", min_role: R(p.min_role, 80), layout: p.layout, fixed_states: {}, attributes: p.ersetzen_layout ? { ivd_layout: LAYOUT } : {} });
      log.push(`Seite ${p.name} angelegt`);
    } catch (e) { log.push(`FEHLER Seite ${p.name}: ${e.message}`); }
  }
  await getState().refresh_pages(true);
}
async function ensureTriggers(triggers, log) {
  const actions = getState().actions || {};
  for (const t of triggers) {
    const ex = await Trigger.findOne({ name: t.name });
    if (ex) continue;
    if (!actions[t.action] && !["run_js_code", "modify_row", "insert_any_row"].includes(t.action)) { log.push(`HINWEIS Trigger ${t.name} nicht angelegt: Aktion ${t.action} fehlt (Plugin installieren und Einrichtung erneut ausführen)`); continue; }
    const tb = t.table ? Table.findOne({ name: t.table }) : null;
    try {
      await Trigger.create({ name: t.name, action: t.action, when_trigger: t.when_trigger, table_id: tb ? tb.id : null, configuration: t.configuration || {}, description: t.description || "", min_role: t.min_role ?? 100, channel: t.channel || null });
      log.push(`Trigger ${t.name} angelegt`);
    } catch (e) { log.push(`FEHLER Trigger ${t.name}: ${e.message}`); }
  }
  await getState().refresh_triggers(true);
}
// Menue: Eintraege nur ergaenzen; vorhandene Eintraege mit gleicher Bezeichnung bleiben unveraendert
async function ensureMenu(items, log) {
  const { save_menu_items } = require("@saltcorn/data/models/config");
  const cur = getState().getConfigCopy("menu_items", []) || [];
  let changed = false;
  for (const it0 of items) {
    const it = menuAufloesen(it0);
    let top = cur.find((m) => m.label === it.label);
    if (!top) { cur.push({ ...it, subitems: [...(it.subitems || [])] }); changed = true; log.push(`Menü ${it.label} angelegt`); continue; }
    for (const s of it.subitems || []) {
      top.subitems = top.subitems || [];
      if (!top.subitems.find((x) => x.label === s.label)) { top.subitems.push(s); changed = true; log.push(`Menüeintrag ${it.label} › ${s.label} angelegt`); }
    }
  }
  if (changed) await save_menu_items(cur);
}
// Datensaetze (z. B. Pseudo-Firma) nur anlegen, wenn Schluesselwert fehlt
async function ensureRows(rows, log) {
  for (const r of rows || []) {
    const tb = Table.findOne({ name: r.table }); if (!tb) continue;
    const ex = await tb.getRow(r.match);
    if (!ex) { await tb.insertRow({ ...r.match, ...r.values }); log.push(`Datensatz ${r.table} ${JSON.stringify(r.match)} angelegt`); }
  }
}

// Ja/Nein-Felder mit Standardwert: Feldansicht ivd_schalter (Vorbelegung bei neuen Datensätzen); liefert die Anzahl
function schalterSetzen(vw, cfg) {
  const tb = Table.findOne({ id: vw.table_id }); const mitStd = new Set(tb ? tb.getFields().filter((f) => f.type && f.type.name === "Bool" && (f.attributes || {}).default === true).map((f) => f.name) : []);
  let n = 0;
  const lauf = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(lauf);
    if ((o.type === "field" || o.type === "Field") && mitStd.has(o.field_name) && (o.fieldview || "edit") === "edit") { o.fieldview = "ivd_schalter"; n++; }
    Object.values(o).forEach(lauf); };
  lauf(cfg.layout); lauf(cfg.columns);
  return n;
}
// Neue Listenkonfiguration übernehmen; Konfigurationen vorhandener Aktionen (z. B. IMAP-Zuordnung) und eigene Listeneinstellungen bleiben erhalten
function listeUebernehmen(istCfg, sollCfg) {
  const cfg = JSON.parse(JSON.stringify(sollCfg));
  const alt = {}; const sammeln = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(sammeln); if (o.type === "action" && o.action_name && o.configuration && Object.keys(o.configuration).length) alt[o.action_name] = o.configuration; Object.values(o).forEach(sammeln); };
  sammeln((istCfg || {}).layout);
  const anz = {}; const zaehlen = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(zaehlen); if (o.type === "action") anz[o.action_name] = (anz[o.action_name] || 0) + 1; Object.values(o).forEach(zaehlen); };
  zaehlen(cfg.layout); for (const k of Object.keys(anz)) if (anz[k] > 1) delete alt[k]; // gleiche Aktion mehrfach (z. B. Klärung): Plugin-Konfiguration behalten
  const setzen = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(setzen); if ((o.type === "action" || o.type === "Action") && alt[o.action_name]) o.configuration = alt[o.action_name]; Object.values(o).forEach(setzen); };
  setzen(cfg.layout); setzen(cfg.columns);
  if ((istCfg || {}).default_state) cfg.default_state = { ...cfg.default_state, ...istCfg.default_state };
  return cfg;
}
// Angleichen bestehender Installationen an neue Plugin-Standards. Geändert wird nur, was noch auf dem
// alten Standard des Plugins steht – eigene Anpassungen (andere Rollen, Feldansichten, Ziele) bleiben erhalten.
const STANDARD_FV = new Set([undefined, null, "", "as_text", "show", "edit", "password"]);
function feldansichten(cfg) {
  // Feld (bzw. Verknüpfung) -> plugin-eigene Feldansicht aus der Spezifikation
  const m = new Map();
  const walk = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(walk);
    const k = o.field_name || o.join_field; if (k && o.fieldview && /^(invoicedesk|hibiscus|imap)_/.test(o.fieldview)) m.set(k, o.fieldview);
    Object.values(o).forEach(walk); };
  walk(cfg); return m;
}
function fvSetzen(cfg, m) {
  let n = 0;
  const walk = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(walk);
    const k = o.field_name || o.join_field;
    // Standard-Feldansicht bzw. die frühere Datumsauswahl (wird zur vorbelegten Datumsauswahl, wenn die Spezifikation das vorsieht)
    if (k && m.has(k) && (STANDARD_FV.has(o.fieldview) || (o.fieldview === "invoicedesk_datum" && m.get(k) === "invoicedesk_datum_heute")) && (o.type === "field" || o.type === "join_field" || o.type === "Field" || o.type === "JoinField")) { o.fieldview = m.get(k); n++; }
    Object.values(o).forEach(walk); };
  walk(cfg); return n;
}
// Verknuepfte Personenspalten: alter Standard "x.email" -> "x.anzeige", sofern die Spezifikation das so vorsieht
function joinsSetzen(cfg, sollCfg) {
  const soll = new Set(); const sammeln = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(sammeln); if (o.join_field) soll.add(o.join_field); Object.values(o).forEach(sammeln); };
  sammeln(sollCfg);
  let n = 0;
  const walk = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(walk);
    if (typeof o.join_field === "string" && o.join_field.endsWith(".email")) { const neu = o.join_field.replace(/\.email$/, ".anzeige"); if (soll.has(neu) && !soll.has(o.join_field)) { o.join_field = neu; n++; } }
    Object.values(o).forEach(walk); };
  walk(cfg); return n;
}
// Neue Elemente (z. B. Karte „Personen“) in vorhandene Seiten einfügen, wenn die Ansicht dort noch fehlt
function enthaeltView(o, view) { if (!o || typeof o !== "object") return false; if (Array.isArray(o)) return o.some((x) => enthaeltView(x, view)); if (o.type === "view" && o.view === view) return true; return Object.values(o).some((x) => enthaeltView(x, view)); }
function einfuegen(node, vor, el, inKarte = false) {
  if (!node || !Array.isArray(node.above)) return false;
  const hat = (x) => enthaeltView(x, vor) || hatAktion(x, vor); // vor: Ansicht oder Aktion
  const i = node.above.findIndex(hat); if (i < 0) return false;
  const k = node.above[i];
  // inKarte: in die Karte der Ansicht vor deren Inhalt (z. B. Suchfeld über der Liste)
  if (inKarte && k && k.type === "card" && k.contents) { k.contents = Array.isArray(k.contents.above) ? (einfuegen(k.contents, vor, el) ? k.contents : { above: [el, ...k.contents.above] }) : { above: [el, k.contents] }; return true; }
  if (k && Array.isArray(k.above) && einfuegen(k, vor, el, inKarte)) return true;
  node.above.splice(i, 0, el); return true;
}
function hatAktion(o, name) { if (!o || typeof o !== "object") return false; if (Array.isArray(o)) return o.some((x) => hatAktion(x, name)); if (o.type === "action" && o.action_name === name) return true; return Object.values(o).some((x) => hatAktion(x, name)); }
function aktionEinfuegen(o, nach, el) {
  if (!o || typeof o !== "object") return false;
  if (Array.isArray(o.above)) { const i = o.above.findIndex((x) => x && x.type === "action" && x.action_name === nach); if (i >= 0) { o.above.splice(i + 1, 0, el); return true; } }
  return Object.values(o).some((x) => (Array.isArray(x) ? x.some((y) => aktionEinfuegen(y, nach, el)) : aktionEinfuegen(x, nach, el)));
}
async function angleichen(spec, log) {
  const A = await alleRolle();
  const veraltet = (x) => x !== null && x !== undefined && +x >= 80 && +x < A; // alter Standard (80) bzw. kleiner als die heutige „alle“-Stufe
  // Tabellenrechte
  for (const t of spec.tables || []) {
    const tb = Table.findOne({ name: t.name }); if (!tb) continue;
    const upd = {};
    if (t.alt) for (const k of ["min_role_read", "min_role_write"]) if (t[k] === ALLE_MARKER && tb[k] !== A && (tb[k] === t.alt[k] || veraltet(tb[k]))) upd[k] = A;
    if (t.ownership_alt && [].concat(t.ownership_alt).includes(tb.ownership_formula) && t.ownership_formula && tb.ownership_formula !== t.ownership_formula && [...t.ownership_formula.matchAll(/includes\((\w+)\)/g)].every((m) => tb.getFields().some((f) => f.name === m[1]))) upd.ownership_formula = t.ownership_formula;
    if (Object.keys(upd).length) { try { await tb.update(upd); log.push(`Tabelle ${t.name}: ${Object.entries(upd).map(([k, v]) => `${k}=${v}`).join(", ")}`); } catch (e) { log.push(`FEHLER Tabelle ${t.name}: ${e.message}`); } }
    // neue Auswahlwerte (z. B. Status "Duplikat") ergänzen
    for (const f of t.fields || []) {
      const fld = tb.getFields().find((x) => x.name === f.name); if (!fld) continue;
      // Anzeige in Auswahlfeldern (z. B. Person: E-Mail -> Anzeigename), nur wenn noch der alte Standard gesetzt ist
      const sf = f.attributes && f.attributes.summary_field;
      if (sf && f.summary_alt && (fld.attributes || {}).summary_field === f.summary_alt) {
        try { await fld.update({ attributes: { ...fld.attributes, summary_field: sf } }); log.push(`Feld ${t.name}.${f.name}: Anzeige ${sf}`); } catch (e) { log.push(`FEHLER Feld ${t.name}.${f.name}: ${e.message}`); }
      }
      if (f.calculated && f.expression_alt && fld.expression === f.expression_alt && f.expression !== fld.expression) {
        try { await fld.update({ expression: f.expression }); log.push(`Feld ${t.name}.${f.name}: Formel aktualisiert`); } catch (e) { log.push(`FEHLER Feld ${t.name}.${f.name}: ${e.message}`); }
      }
      const soll = f.attributes && typeof f.attributes.options === "string" ? f.attributes.options.split(",") : null; if (!soll) continue;
      if (typeof (fld.attributes || {}).options !== "string") continue;
      const ist = fld.attributes.options.split(",").map((x) => x.trim());
      const fehlt = soll.filter((x) => !ist.includes(x)); if (!fehlt.length) continue;
      try { await fld.update({ attributes: { ...fld.attributes, options: [...ist, ...fehlt].join(",") } }); log.push(`Feld ${t.name}.${f.name}: Auswahl ${fehlt.join(", ")} ergänzt`); } catch (e) { log.push(`FEHLER Feld ${t.name}.${f.name}: ${e.message}`); }
    }
  }
  // Ansichten: Rolle, Feldansichten, Ziel nach dem Speichern
  for (const v of spec.views || []) {
    const vw = View.findOne({ name: v.name }); if (!vw) continue;
    const upd = {}; const was = [];
    if (v.min_role === ALLE_MARKER && veraltet(vw.min_role)) { upd.min_role = A; was.push("für alle Benutzer"); }
    const sollCfg = typeof v.configuration === "function" ? null : v.configuration;
    // Popup-Einstellungen nur setzen, wenn noch keine Popup-Breite gepflegt ist
    if (v.popup && !(vw.attributes || {}).popup_width) {
      const pp = POPUP(v.popup, v.popup_breite);
      try { await View.update({ attributes: { ...(vw.attributes || {}), ...pp } }, vw.id); vw.attributes = { ...(vw.attributes || {}), ...pp }; log.push(`Ansicht ${v.name}: als Popup (${pp.popup_width} %)`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Ja/Nein-Felder mit Standardwert in Bearbeiten-Formularen vorbelegen (einmalig je Ansicht)
    // Stufe 2 (2.7.0): erneut, weil das Ersetzen von Formularen in 2.5.0/2.6.0 die Vorbelegung entfernt hatte
    if (vw.viewtemplate === "Edit" && (vw.attributes || {}).ivd_schalter !== 2) {
      const cfg = JSON.parse(JSON.stringify(vw.configuration || {}));
      const n = schalterSetzen(vw, cfg);
      const at = { ...(vw.attributes || {}), ivd_schalter: 2 };
      try { await View.update(n ? { configuration: cfg, attributes: at } : { attributes: at }, vw.id); vw.attributes = at; if (n) { vw.configuration = cfg; log.push(`Ansicht ${v.name}: ${n} Ja/Nein-Feld(er) mit Standardwert`); } } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Akten und Formulare: nur wenn das Layout exakt einem früheren Plugin-Standard entspricht (Fingerabdruck), sonst unverändert
    if (sollCfg && v.ersetzen_layout && (vw.attributes || {}).ivd_layout !== LAYOUT) {
      const ist = layoutSig((vw.configuration || {}).layout);
      if (v.ersetzen_layout.concat([layoutSig(sollCfg.layout)]).includes(ist) || v.ersetzen_layout.includes(layoutSig((vw.configuration || {}).layout, true))) {
        const cfg = vw.viewtemplate === "List" ? listeUebernehmen(vw.configuration, sollCfg) : JSON.parse(JSON.stringify(sollCfg));
        if (vw.viewtemplate === "Edit") schalterSetzen(vw, cfg);
        try { const at = { ...(vw.attributes || {}), ivd_layout: LAYOUT }; await View.update({ configuration: cfg, attributes: at }, vw.id); vw.configuration = cfg; vw.attributes = at; log.push(`Ansicht ${v.name}: neues Layout`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
        continue;
      }
    }
    // Links auf Popup-Formulare im Popup öffnen (einmalig je Ansicht, danach frei änderbar)
    // Stufe 2 (2.6.0): zusätzlich Links auf die neu als Popup geöffneten Akten (popup_neu); bereits umgestellte Ansichten nur dafür
    const plStufe = (vw.attributes || {}).ivd_popup_links;
    if (plStufe !== 2) {
      const popups = new Set((spec.views || []).filter((x) => x.popup && (!plStufe || x.popup_neu)).map((x) => x.name));
      const ziel = (vn) => String(vn || "").split(":").pop().split(".")[0];
      let n = 0; const cfg = JSON.parse(JSON.stringify(vw.configuration || {}));
      const lauf = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(lauf);
        if ((o.type === "view_link" || o.type === "ViewLink") && popups.has(ziel(o.view)) && !o.in_modal) { o.in_modal = true; n++; }
        Object.values(o).forEach(lauf); };
      lauf(cfg.layout); lauf(cfg.columns);
      if (cfg.view_to_create && popups.has(cfg.view_to_create) && cfg.create_view_display === "Link") { cfg.create_view_display = "Popup"; n++; }
      const at = { ...(vw.attributes || {}), ivd_popup_links: 2 };
      try { await View.update(n ? { configuration: cfg, attributes: at } : { attributes: at }, vw.id); vw.attributes = at; if (n) { vw.configuration = cfg; log.push(`Ansicht ${v.name}: ${n} Link(s) als Popup`); } } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Einheitliches Layout: unveränderte Plugin-Ansichten früherer Versionen (gleiche Spaltensignatur) werden ersetzt,
    // Konfigurationen vorhandener Aktionen (z. B. tage_voraus, IMAP-Zuordnung) bleiben erhalten. Angepasste Ansichten bleiben unverändert.
    // Spaltenfolge: Liste mit exakt den Spaltenköpfen eines früheren Plugin-Standards erhält die neue Spaltenfolge (eigene Anpassungen bleiben)
    if (sollCfg && v.ersetzen_spalten && vw.viewtemplate === "List") {
      const kopf = (cfg) => (((cfg || {}).layout || {}).besides || []).map((c) => String(c.header_label || "").replace(/[\u00a0\u2011]/g, (z) => (z === "\u00a0" ? " " : "-")).trim()).join("|");
      const ist = kopf(vw.configuration);
      if (ist !== kopf(sollCfg) && v.ersetzen_spalten.some((s) => s.join("|") === ist)) {
        const cfg = listeUebernehmen(vw.configuration, sollCfg);
        try { await View.update({ configuration: cfg }, vw.id); vw.configuration = cfg; log.push(`Ansicht ${v.name}: neue Spaltenfolge`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
      }
    }
    if (sollCfg && v.ersetzen_sig) {
      const ist = signatur(vw.configuration);
      // nur Ansichten vor 2.6.0 (ab 2.6.0 entscheidet allein der Fingerabdruck des Layouts)
      if (((vw.attributes || {}).ivd_layout || 0) < 4 && v.ersetzen_sig.concat([signatur(sollCfg)]).includes(ist)) {
        const cfg = listeUebernehmen(vw.configuration, sollCfg);
        if (vw.viewtemplate === "Edit") schalterSetzen(vw, cfg);
        try { const at = { ...(vw.attributes || {}), ivd_layout: LAYOUT }; await View.update({ configuration: cfg, attributes: at }, vw.id); vw.configuration = cfg; vw.attributes = at; log.push(`Ansicht ${v.name}: einheitliches Layout`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
        continue;
      }
    }
    // Layout-Umstellung: nur wenn die Ansicht noch genau die Felder des früheren Plugin-Layouts enthält (keine eigenen Anpassungen)
    if (sollCfg && v.ersetzen_wenn) {
      const ist = ((vw.configuration || {}).columns || []).filter((c) => c.type === "Field").map((c) => c.field_name);
      if (ist.join(",") === v.ersetzen_wenn.join(",")) {
        try { await View.update({ configuration: JSON.parse(JSON.stringify(sollCfg)), ...(upd.min_role ? { min_role: upd.min_role } : {}) }, vw.id); log.push(`Ansicht ${v.name}: neues Layout`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
        continue;
      }
    }
    // Felder entfernen: Feld (bzw. die Karte, die nur dieses Feld enthält) aus dem Layout nehmen
    for (const n of v.entfernen_feld || []) {
      const cfg0 = vw.configuration || {};
      const treffer = (x) => x && x.type === "field" && x.field_name === n.field_name && (!n.fieldview || x.fieldview === n.fieldview);
      const nurFeld = (x) => treffer(x) || (x && x.type === "card" && treffer(x.contents)) || (x && Array.isArray(x.above) && x.above.length === 1 && nurFeld(x.above[0]));
      const weg = (o) => {
        if (!o || typeof o !== "object") return 0; let k = 0;
        if (Array.isArray(o.above)) { const vor = o.above.length; o.above = o.above.filter((x) => !nurFeld(x)); k += vor - o.above.length; }
        for (const x of Object.values(o)) k += Array.isArray(x) ? x.reduce((s2, y) => s2 + weg(y), 0) : weg(x);
        return k;
      };
      if (!cfg0.layout) continue;
      const cfg = JSON.parse(JSON.stringify(cfg0));
      if (!weg(cfg.layout)) continue;
      cfg.columns = (cfg.columns || []).filter((c) => !(c.type === "Field" && c.field_name === n.field_name && (!n.fieldview || c.fieldview === n.fieldview)));
      try { await View.update({ configuration: cfg }, vw.id); vw.configuration = cfg; log.push(`Ansicht ${v.name}: Feld ${n.field_name} entfernt`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Verknüpfungen ersetzen (z. B. zweistufige Joins, die Saltcorn für Nicht-Admins nicht auflöst)
    for (const n of v.ersetzen_join || []) {
      const cfg = JSON.parse(JSON.stringify(vw.configuration || {}));
      let k = 0; const tausch = (o) => { if (!o || typeof o !== "object") return; if (Array.isArray(o)) return o.forEach(tausch); if (o.join_field === n.von) { o.join_field = n.nach; k++; } Object.values(o).forEach(tausch); };
      tausch(cfg); if (!k) continue;
      try { await View.update({ configuration: cfg }, vw.id); vw.configuration = cfg; log.push(`Ansicht ${v.name}: Verknüpfung ${n.von} → ${n.nach}`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Felder nachrüsten: neues Feld hinter einem vorhandenen Feld/Join einfügen (Edit: Zeile, Liste: Spalte), sofern es fehlt
    for (const n of v.nachruesten_feld || []) {
      const cfg0 = vw.configuration || {};
      if (!cfg0.layout) continue;
      const hatFeld = (o) => !!o && typeof o === "object" && ((o.type === "field" && o.field_name === n.feld) || (o.type === "join_field" && o.join_field === n.feld) || (o.type === "view_link" && o.view === n.feld) || Object.values(o).some((x) => (Array.isArray(x) ? x.some(hatFeld) : hatFeld(x))));
      if (hatFeld(cfg0.layout)) continue;
      const ziel = (o) => !!o && typeof o === "object" && (((o.type === "field" || o.type === "join_field") && (o.field_name === n.nach || o.join_field === n.nach)) || Object.values(o).some((x) => (Array.isArray(x) ? x.some(ziel) : ziel(x))));
      const cfg = JSON.parse(JSON.stringify(cfg0));
      let neueSpalten = null;
      const rein = (o) => {
        if (!o || typeof o !== "object") return false;
        if (n.spalte && o.list_columns && Array.isArray(o.besides)) {
          const i = o.besides.findIndex(ziel); if (i < 0) return false;
          o.besides.splice(n.vor ? i : i + 1, 0, { contents: n.spalte.seg, header_label: n.spalte.label, alignment: "Default", col_width_units: "px" });
          neueSpalten = { i, cols: columnsFromLayout(n.spalte.seg).map((c) => ({ ...c, header_label: n.spalte.label, alignment: "Default", col_width_units: "px" })) };
          return true;
        }
        if (!n.spalte && Array.isArray(o.above)) {
          const i = o.above.findIndex(ziel);
          if (i >= 0) {
            // tiefste Liste mit dem Zielfeld (z. B. Karte in Spalten), Formularzeilen „Bezeichnung | Inhalt“ selbst nicht aufteilen
            const x = o.above[i];
            const zeile = x && Array.isArray(x.besides) && Array.isArray(x.aligns) && x.aligns[0] === "end";
            if (!zeile && x && typeof x === "object" && Object.values(x).some((y) => (Array.isArray(y) ? y.some(rein) : rein(y)))) return true;
            if (!x.above) { const el = typeof n.element === "function" ? n.element() : n.element; o.above.splice(n.vor ? i : i + 1, 0, el); neueSpalten = { cols: columnsFromLayout(el) }; return true; }
          }
        }
        return Object.values(o).some((x) => (Array.isArray(x) ? x.some(rein) : rein(x)));
      };
      if (!rein(cfg.layout)) continue;
      const cols = cfg.columns || [];
      if (neueSpalten.i !== undefined) {
        const j = cols.findIndex((c) => c.join_field === n.nach || c.field_name === n.nach);
        cols.splice(j >= 0 ? (n.vor ? j : j + 1) : cols.length, 0, ...neueSpalten.cols);
      } else cols.push(...neueSpalten.cols);
      cfg.columns = cols;
      try { await View.update({ configuration: cfg }, vw.id); vw.configuration = cfg; log.push(`Ansicht ${v.name}: Feld ${n.feld} ergänzt`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Aktionen nachrüsten: Schaltfläche hinter einer vorhandenen Aktion einfügen, sofern sie in der Ansicht fehlt
    for (const n of v.nachruesten_aktion || []) {
      const cfg0 = vw.configuration || {};
      if (!cfg0.layout || hatAktion(cfg0.layout, n.element.action_name)) continue;
      const cfg = JSON.parse(JSON.stringify(cfg0));
      if (!aktionEinfuegen(cfg.layout, n.nach, n.element)) continue;
      cfg.columns = [...(cfg.columns || []), ...columnsFromLayout(n.element)];
      try { await View.update({ configuration: cfg }, vw.id); vw.configuration = cfg; log.push(`Ansicht ${v.name}: Schaltfläche ${n.element.action_label} ergänzt`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    // Beschriftungen früherer Versionen ersetzen – nur wörtlich unveränderte (Zeilen, Spaltenköpfe, Schaltflächen, Popup-Titel)
    // Zwei Listenspalten zu einer zweizeiligen Spalte zusammenlegen, nur wenn beide noch im Plugin-Standard stehen
    for (const zl of v.zusammenlegen || []) {
      const lay = (vw.configuration || {}).layout;
      if (!lay || !lay.list_columns || !Array.isArray(lay.besides)) continue;
      const nur = (c, f) => c && c.contents && c.contents.type === "field" && c.contents.field_name === f && STANDARD_FV.has(c.contents.fieldview);
      const i = lay.besides.findIndex((c) => nur(c, zl.erste) && c.header_label === zl.label1), j = lay.besides.findIndex((c) => nur(c, zl.zweite) && c.header_label === zl.label2);
      if (i < 0 || j < 0) continue;
      const cfg = JSON.parse(JSON.stringify(vw.configuration));
      const b = cfg.layout.besides; b[i].contents = L.zelle(b[i].contents, b[j].contents); b[i].header_label = zl.label; b.splice(j, 1);
      try { await View.update({ configuration: cfg }, vw.id); vw.configuration = cfg; log.push(`Ansicht ${v.name}: Spalten „${zl.label}“ zusammengelegt`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
    }
    if (v.texte_ersetzen) {
      const cfg = JSON.parse(JSON.stringify(vw.configuration || {})); let k = 0;
      const KEYS = new Set(["contents", "header_label", "view_label", "create_view_label", "action_label", "title"]);
      const norm = (x) => String(x).replace(/[\u00a0\u202f]/g, " ").replace(/\u2011/g, "-"); // geschützte Leer-/Bindestriche wie normale behandeln
      const lauf = (o) => { if (!o || typeof o !== "object") return; for (const key of Object.keys(o)) { const x = o[key];
        if (typeof x === "string" && KEYS.has(key)) { for (const [a, b] of v.texte_ersetzen) if (x === a || (a !== "" && norm(x) === norm(a))) { o[key] = b; k++; } } else lauf(x); } };
      lauf(cfg);
      const at = { ...(vw.attributes || {}) }; let t = 0;
      for (const [a, b] of v.texte_ersetzen) if (at.popup_title === a || (a !== "" && at.popup_title && norm(at.popup_title) === norm(a))) { at.popup_title = b; t++; }
      if (k || t) { try { await View.update({ ...(k ? { configuration: cfg } : {}), ...(t ? { attributes: at } : {}) }, vw.id); if (k) vw.configuration = cfg; vw.attributes = at; log.push(`Ansicht ${v.name}: ${k + t} Beschriftung(en) aktualisiert`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); } }
    }
    if (sollCfg) {
      const cfg = JSON.parse(JSON.stringify(vw.configuration || {}));
      const n = fvSetzen(cfg, feldansichten(sollCfg));
      if (n) was.push(`${n} Feldansicht(en) aktualisiert`);
      const j = joinsSetzen(cfg, sollCfg);
      if (j) was.push(`${j} Personenspalte(n) mit Anzeigename`);
      if (sollCfg.destination_type && sollCfg.destination_type !== "Back to referer" && cfg.destination_type === "Back to referer" && !cfg.view_when_done) {
        for (const k of ["destination_type", "page_when_done", "dest_url_formula", "view_when_done"]) if (sollCfg[k] !== undefined) cfg[k] = sollCfg[k];
        was.push("Ziel nach dem Speichern");
      }
      if (was.length > (upd.min_role ? 1 : 0)) upd.configuration = cfg;
    }
    if (Object.keys(upd).length) { try { await View.update(upd, vw.id); log.push(`Ansicht ${v.name}: ${was.join(", ")}`); } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); } }
  }
  for (const p of spec.pages || []) {
    const pg = Page.findOne({ name: p.name });
    if (pg && p.nachruesten) {
      const lay = JSON.parse(JSON.stringify(pg.layout || {})); let neu = 0;
      for (const n of p.nachruesten) {
        if (n.aktion ? hatAktion(lay, n.aktion) : (enthaeltView(lay, n.view) || !View.findOne({ name: n.view }))) continue;
        const el = typeof n.element === "function" ? n.element() : n.element;
        if (!einfuegen(lay, n.vor, el, !!n.inKarte)) { if (Array.isArray(lay.above)) lay.above.push(el); else continue; }
        neu++; log.push(`Seite ${p.name}: ${n.view || n.aktion} ergänzt`);
      }
      if (neu) { try { await Page.update(pg.id, { layout: lay }); pg.layout = lay; } catch (e) { log.push(`FEHLER Seite ${p.name}: ${e.message}`); } }
    }
    // Texte früherer Versionen ersetzen – nur wörtlich unveränderte Textbausteine, eigene Texte bleiben
    if (pg && p.texte_ersetzen) {
      const lay = JSON.parse(JSON.stringify(pg.layout || {})); let n = 0;
      const lauf = (o) => { if (!o || typeof o !== "object") return; for (const k of Object.keys(o)) { const v = o[k];
        if (typeof v === "string") { for (const [a, b] of p.texte_ersetzen) if (v === a) { o[k] = b; n++; } } else lauf(v); } };
      lauf(lay);
      if (n) { try { await Page.update(pg.id, { layout: lay }); pg.layout = lay; log.push(`Seite ${p.name}: ${n} Text(e) aktualisiert`); } catch (e) { log.push(`FEHLER Seite ${p.name}: ${e.message}`); } }
    }
    // Seitenaufbau: unveränderte Plugin-Seiten früherer Versionen (Fingerabdruck) erhalten das neue Layout, angepasste bleiben unverändert
    if (pg && p.ersetzen_layout && (pg.attributes || {}).ivd_layout !== LAYOUT) {
      const ist = layoutSig(pg.layout);
      if (p.ersetzen_layout.concat([layoutSig(p.layout)]).includes(ist)) {
        try { await Page.update(pg.id, { layout: JSON.parse(JSON.stringify(p.layout)), attributes: { ...(pg.attributes || {}), ivd_layout: LAYOUT } }); log.push(`Seite ${p.name}: neues Layout`); } catch (e) { log.push(`FEHLER Seite ${p.name}: ${e.message}`); }
      }
    }
    if (pg && p.min_role === ALLE_MARKER && veraltet(pg.min_role)) { try { await Page.update(pg.id, { min_role: A }); log.push(`Seite ${p.name}: für alle Benutzer`); } catch (e) { log.push(`FEHLER Seite ${p.name}: ${e.message}`); } }
  }
  // Menü
  const { save_menu_items } = require("@saltcorn/data/models/config");
  const cur = getState().getConfigCopy("menu_items", []) || [];
  let geaendert = 0;
  for (const it of spec.menu || []) {
    const top = cur.find((m) => m.label === it.label); if (!top) continue;
    if (it.min_role === ALLE_MARKER && veraltet(top.min_role)) { top.min_role = A; geaendert++; }
    for (const s of it.subitems || []) { const x = (top.subitems || []).find((y) => y.label === s.label); if (x && s.min_role === ALLE_MARKER && veraltet(x.min_role)) { x.min_role = A; geaendert++; } }
  }
  if (geaendert) { await save_menu_items(cur); log.push(`Menü: ${geaendert} Einträge für alle Benutzer`); }
  await getState().refresh_views(true); await getState().refresh_pages(true); await getState().refresh_tables(true);
}
async function ensure(spec) {
  const log = [];
  await ensureRoles(spec.roles, log);
  await alleRolle();
  if (spec.tables) await ensureTables(spec.tables, log);
  if (spec.rows) await ensureRows(spec.rows, log);
  if (spec.views) await ensureViews(spec.views, log);
  if (spec.pages) await ensurePages(spec.pages, log);
  if (spec.triggers) await ensureTriggers(spec.triggers, log);
  if (spec.menu) await ensureMenu(spec.menu, log);
  await angleichen(spec, log);
  return log;
}
module.exports = { layoutSig, LISTE, ensure, repairViews, angleichen, alleRolle, ALLE_MARKER, L, listConfig, einheitlicheListe, SCHALTER, POPUP, signatur, BREITE, KNOPF, showConfig, editConfig, filterConfig, columnsFromLayout, rid };
