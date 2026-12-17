"use strict";
// Datumsauswahl (Kalender des Browsers) für Datumsfelder – zeigt einen gespeicherten Wert korrekt an
// (Saltcorns „edit“ mit Date picker übergibt einen ISO-Zeitstempel, den das Datumsfeld nicht darstellt).
const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const p2 = (n) => String(n).padStart(2, "0");
function isoTag(v) {
  if (v == null || v === "") return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (typeof v === "object" && !(typeof v.getFullYear === "function") && typeof v.toJSON === "function") {
    const s = v.toJSON(); // Saltcorn liefert Tagesdaten (day_only) als eigenes Objekt mit toJSON() → "JJJJ-MM-TT"
    if (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  }
  const d = typeof v.getFullYear === "function" ? v : new Date(v);
  return isNaN(d) ? "" : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
const fieldviews = {
  invoicedesk_datum: {
    type: "Date", isEdit: true, blockDisplay: true, description: "Datumsauswahl (Kalender) – Tag ohne Uhrzeit",
    run: (nm, v, attrs = {}, cls, required, field) =>
      `<input type="date" class="form-control ${esc(cls || "")}" data-fieldname="${esc(field ? field.name : nm)}" name="${esc(nm)}" id="input${esc(nm)}" value="${esc(isoTag(v))}"${required ? " required" : ""}${attrs.readonly ? " readonly" : ""}${attrs.disabled ? " disabled" : ""}>`,
  },
};
module.exports = { fieldviews, isoTag };
