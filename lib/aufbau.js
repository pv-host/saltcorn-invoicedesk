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
const L = {
  field: (field_name, fieldview = "as_text", configuration = {}) => ({ type: "field", field_name, fieldview, configuration, block: false, textStyle: "" }),
  join: (join_field, fieldview = "as_text") => ({ type: "join_field", join_field, fieldview, block: false, textStyle: "" }),
  text: (contents, textStyle = "") => ({ type: "blank", contents, block: false, textStyle, isFormula: {} }),
  html: (contents) => ({ type: "blank", contents, isHTML: true, block: false, textStyle: "" }),
  formula: (contents, textStyle = "") => ({ type: "blank", contents, isFormula: { text: true }, block: false, textStyle }),
  h: (contents, level = "h5") => ({ type: "blank", contents, block: false, textStyle: level }),
  br: () => ({ type: "line_break" }),
  action: (action_name, { label, style = "btn-primary", size = "btn-sm", confirm = false, configuration = {}, minRole = 100, showIf } = {}) => {
    const o = { type: "action", action_name, action_label: label || action_name, action_style: style, action_size: size, confirm, configuration, rndid: rid("a"), block: false, minRole };
    if (showIf) o.showIfFormula = showIf;
    return o;
  },
  link: (view, label, { style = "btn btn-outline-primary btn-sm", popup = false, extra_state_fml = "", in_modal } = {}) =>
    ({ type: "view_link", view, view_label: label, link_style: style, block: false, minRole: 100, in_modal: in_modal ?? popup, extra_state_fml, isFormula: {} }),
  embed: (view, { state = "shared", relation } = {}) => { const o = { type: "view", view, name: rid("v"), state, contents: "" }; if (relation) o.relation = relation; return o; },
  card: (title, contents, extra = {}) => ({ type: "card", title, contents, isFormula: {}, ...extra }),
  above: (...items) => ({ above: items.flat() }),
  besides: (items, widths) => ({ besides: items, widths: widths || items.map(() => Math.floor(12 / items.length)), breakpoints: items.map(() => "md"), aligns: items.map(() => "start"), style: {} }),
  // Zeile "Bezeichnung | Inhalt" wie im Saltcorn-Standardaufbau
  row: (label, contents, widths = [3, 9]) => ({
    widths, aligns: ["end", "start"], breakpoints: ["md", "md"], mobileAligns: ["start"], style: { "margin-bottom": "0.6rem" },
    besides: [{ above: [null, { type: "blank", contents: label, block: false, textStyle: "fw-bold", isFormula: {} }] }, { above: [null, contents] }],
  }),
  container: (contents, style = {}) => ({ type: "container", contents, style, customClass: "" }),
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
      case "action": cols.push({ type: "Action", action_name: s.action_name, action_label: s.action_label, action_style: s.action_style, action_size: s.action_size, confirm: s.confirm, configuration: s.configuration, rndid: s.rndid, minRole: s.minRole }); break;
      case "view_link": cols.push({ type: "ViewLink", view: s.view, view_label: s.view_label, link_style: s.link_style, in_modal: s.in_modal, extra_state_fml: s.extra_state_fml, minRole: s.minRole }); break;
      case "dropdown_filter": cols.push({ type: "DropDownFilter", field_name: s.field_name, neutral_label: s.neutral_label, full_width: s.full_width, all_options: s.all_options !== false }); break; // all_options: keine Distinct-Abfrage (Eigentumsformel mit Firmenliste ist nicht in SQL uebersetzbar)
      case "toggle_filter": cols.push({ type: "ToggleFilter", field_name: s.field_name, value: s.value, label: s.label }); break;
      case "search_bar": cols.push({ type: "SearchBar" }); break;
    }
  };
  walk(layout);
  return cols;
}
// Listenansicht: spalten = [{label, seg}] mit seg aus L.field / L.join / L.action / L.link
function listConfig(spalten, default_state = {}) {
  const besides = spalten.map(({ label, seg }) => ({ contents: seg, header_label: label || "\u00a0", alignment: "Default", col_width_units: "px" }));
  const layout = { list_columns: true, besides };
  const columns = spalten.flatMap(({ label, seg }) => columnsFromLayout(seg).map((c) => ({ ...c, header_label: label || "\u00a0", alignment: "Default", col_width_units: "px" })));
  return { columns, layout, default_state: { _rows_per_page: 50, ...default_state }, _omit_header: false };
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
      tb = await Table.create(t.name, { min_role_read: t.min_role_read ?? 1, min_role_write: t.min_role_write ?? 1, versioned: !!t.versioned, is_user_group: !!t.is_user_group, description: t.description || "" });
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
async function ensureViews(views, log) {
  for (const v of views) {
    if (View.findOne({ name: v.name })) continue;
    const tb = v.table ? Table.findOne({ name: v.table }) : null;
    if (v.table && !tb) { log.push(`FEHLER Ansicht ${v.name}: Tabelle ${v.table} fehlt`); continue; }
    try {
      const configuration = typeof v.configuration === "function" ? await v.configuration(tb) : v.configuration;
      await View.create({ name: v.name, table_id: tb ? tb.id : null, viewtemplate: v.viewtemplate, configuration, min_role: v.min_role ?? 80, description: v.description || "", default_render_page: null, attributes: { page_title: v.title || "" } });
      log.push(`Ansicht ${v.name} angelegt`);
    } catch (e) { log.push(`FEHLER Ansicht ${v.name}: ${e.message}`); }
  }
  await getState().refresh_views(true);
}
async function ensurePages(pages, log) {
  for (const p of pages) {
    if (Page.findOne({ name: p.name })) continue;
    try {
      await Page.create({ name: p.name, title: p.title || p.name, description: p.description || "", min_role: p.min_role ?? 80, layout: p.layout, fixed_states: {}, attributes: {} });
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
  for (const it of items) {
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
async function ensure(spec) {
  const log = [];
  await ensureRoles(spec.roles, log);
  if (spec.tables) await ensureTables(spec.tables, log);
  if (spec.rows) await ensureRows(spec.rows, log);
  if (spec.views) await ensureViews(spec.views, log);
  if (spec.pages) await ensurePages(spec.pages, log);
  if (spec.triggers) await ensureTriggers(spec.triggers, log);
  if (spec.menu) await ensureMenu(spec.menu, log);
  return log;
}
module.exports = { ensure, L, listConfig, showConfig, editConfig, filterConfig, columnsFromLayout, rid };
