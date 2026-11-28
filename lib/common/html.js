"use strict";
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const csrf = (req) => (req.csrfToken ? `<input type="hidden" name="_csrf" value="${esc(req.csrfToken())}">` : "");
function table(cols, rows, empty = "Keine Einträge") {
  if (!rows.length) return `<p class="text-muted">${esc(empty)}</p>`;
  return `<div class="table-responsive"><table class="table table-sm table-striped align-middle"><thead><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${cols.map((c) => `<td>${c.raw ? c.raw(r) : esc(typeof c.key === "function" ? c.key(r) : r[c.key])}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
}
function input(name, label, value = "", opts = {}) {
  const type = opts.type || "text";
  if (type === "select")
    return `<div class="mb-2"><label class="form-label">${esc(label)}</label><select class="form-select" name="${esc(name)}"${opts.required ? " required" : ""}>${(opts.options || [])
      .map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(value ?? "") ? " selected" : ""}>${esc(l)}</option>`; })
      .join("")}</select>${opts.help ? `<div class="form-text">${esc(opts.help)}</div>` : ""}</div>`;
  if (type === "checkbox")
    return `<div class="form-check mb-2"><input class="form-check-input" type="checkbox" name="${esc(name)}" id="f_${esc(name)}" value="1"${value ? " checked" : ""}><label class="form-check-label" for="f_${esc(name)}">${esc(label)}</label></div>`;
  if (type === "textarea")
    return `<div class="mb-2"><label class="form-label">${esc(label)}</label><textarea class="form-control" name="${esc(name)}" rows="${opts.rows || 3}">${esc(value)}</textarea></div>`;
  return `<div class="mb-2"><label class="form-label">${esc(label)}</label><input class="form-control" type="${type}" name="${esc(name)}" value="${esc(value ?? "")}"${opts.required ? " required" : ""}${opts.placeholder ? ` placeholder="${esc(opts.placeholder)}"` : ""}${opts.step ? ` step="${esc(opts.step)}"` : ""}>${opts.help ? `<div class="form-text">${esc(opts.help)}</div>` : ""}</div>`;
}
const form = (req, action, inner, submit = "Speichern", cls = "btn-primary") =>
  `<form method="post" action="${esc(action)}">${csrf(req)}${inner}<button class="btn ${cls}" type="submit">${esc(submit)}</button></form>`;
const btnPost = (req, action, label, cls = "btn-outline-primary btn-sm", hidden = {}, confirm) =>
  `<form method="post" action="${esc(action)}" class="d-inline"${confirm ? ` onsubmit="return confirm('${esc(confirm)}')"` : ""}>${csrf(req)}${Object.entries(hidden)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("")}<button class="btn ${cls}" type="submit">${esc(label)}</button></form>`;
const card = (title, body) => `<div class="card mb-3"><div class="card-header"><strong>${esc(title)}</strong></div><div class="card-body">${body}</div></div>`;
const alert = (msg, cls = "danger") => `<div class="alert alert-${cls}">${esc(msg)}</div>`;
const badge = (t, cls = "secondary") => `<span class="badge bg-${cls}">${esc(t)}</span>`;
const fmtDate = (d) => { if (!d) return ""; const x = new Date(d); return isNaN(x) ? String(d) : x.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" }); };
const fmtTs = (d) => { if (!d) return ""; const x = new Date(d); return isNaN(x) ? String(d) : x.toLocaleString("de-DE", { timeZone: "Europe/Berlin" }); };
const isoDate = (d) => { if (!d) return ""; if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  if (typeof d === "string") { const m = d.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  if (d && typeof d.toISOString === "function" && !(d instanceof Date)) return String(d.toISOString()).slice(0, 10); const x = new Date(d); if (isNaN(x)) return ""; return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(x); };
function nav(prefix, items, active) {
  return `<ul class="nav nav-tabs mb-3">${items.map(([href, label]) => `<li class="nav-item"><a class="nav-link${href === active ? " active" : ""}" href="${esc(prefix + href)}">${esc(label)}</a></li>`).join("")}</ul>`;
}
module.exports = { esc, csrf, table, input, form, btnPost, card, alert, badge, fmtDate, fmtTs, isoDate, nav };
