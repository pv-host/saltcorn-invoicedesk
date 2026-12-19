"use strict";
// Datumsauswahl (Kalender des Browsers) für Datumsfelder – zeigt einen gespeicherten Wert korrekt an
// (Saltcorns „edit“ mit Date picker übergibt einen ISO-Zeitstempel, den das Datumsfeld nicht darstellt).
const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const p2 = (n) => String(n).padStart(2, "0");
function isoTag(v) {
  if (v == null || v === "") return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (typeof v === "object" && !(v instanceof Date) && typeof v.toJSON === "function") {
    const s = v.toJSON(); // Saltcorn liefert Tagesdaten (day_only) als eigenes Objekt mit toJSON() → "JJJJ-MM-TT"
    if (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  }
  const d = typeof v.getFullYear === "function" ? v : new Date(v);
  return isNaN(d) ? "" : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
// heutiger Tag (Europe/Berlin) als JJJJ-MM-TT
const heuteIso = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
// Tag als TT.MM.JJJJ (Zeitstempel in Europe/Berlin)
function tagDE(v) {
  if (v == null || v === "") return "";
  let iso = isoTag(v);
  if (v instanceof Date || (typeof v === "string" && /T/.test(v))) { const d = new Date(v); if (!isNaN(d)) iso = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(d); }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}.${m[2]}.${m[1]}` : "";
}
const eingabe = (nm, wert, attrs, cls, required, field) =>
  `<input type="date" class="form-control ${esc(cls || "")}" data-fieldname="${esc(field ? field.name : nm)}" name="${esc(nm)}" id="input${esc(nm)}" value="${esc(wert)}"${required ? " required" : ""}${attrs.readonly ? " readonly" : ""}${attrs.disabled ? " disabled" : ""}>`;
const fieldviews = {
  invoicedesk_datum: {
    type: "Date", isEdit: true, blockDisplay: true, description: "Datumsauswahl (Kalender) – Tag ohne Uhrzeit",
    run: (nm, v, attrs = {}, cls, required, field) => eingabe(nm, isoTag(v), attrs, cls, required, field),
  },
  invoicedesk_datum_heute: {
    type: "Date", isEdit: true, blockDisplay: true, description: "Datumsauswahl (Kalender) – leeres Feld mit dem heutigen Tag vorbelegt",
    run: (nm, v, attrs = {}, cls, required, field) => eingabe(nm, isoTag(v) || heuteIso(), attrs, cls, required, field),
  },
  invoicedesk_tag: {
    type: "Date", isEdit: false, description: "Datum als TT.MM.JJJJ (ohne Uhrzeit)",
    run: (v) => esc(tagDE(v)),
  },
};
module.exports = { fieldviews, isoTag, tagDE };
