"use strict";
// Deutsche Zahlendarstellung: "." als Tausendertrennzeichen, "," als Dezimaltrennzeichen.
// Als Saltcorn-Feldansichten (fieldviews) für Float-Felder – in jeder Ansicht frei wählbar.
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function format(v, min = 2, max = 2) {
  if (v == null || v === "") return "";
  const n = typeof v === "number" ? v : Number(v);
  if (isNaN(n)) return String(v);
  const neg = n < 0;
  const f = Math.abs(n).toFixed(max);
  let [i, d = ""] = f.split(".");
  while (d.length > min && d.endsWith("0")) d = d.slice(0, -1);
  i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (neg ? "-" : "") + i + (d ? "," + d : "");
}
// Eingabe lesen: "1.234,56", "1234,56", "1234.56", "-12,5", "1 234,56 €"
function parse(v) {
  if (v == null) return undefined;
  if (typeof v === "number") return v;
  let s = String(v).trim().replace(/[\s€]|EUR/gi, "");
  if (!s) return null;
  const neg = /^-|-$/.test(s); s = s.replace(/-/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); // "1.234" = eintausendzweihundertvierunddreißig
  if (!/^\d*\.?\d+$/.test(s)) return undefined;
  const n = Number(s);
  return isNaN(n) ? undefined : neg ? -n : n;
}
const stellen = (attrs, std) => (attrs && attrs.decimal_places != null && attrs.decimal_places !== "" ? Number(attrs.decimal_places) : std);

const fieldviews = {
  invoicedesk_betrag: {
    type: "Float", isEdit: false, description: "Betrag deutsch: 1.234,56 (immer 2 Nachkommastellen)",
    run: (v) => (v == null || v === "" ? "" : `<span class="text-nowrap">${esc(format(v, 2, 2))}</span>`),
  },
  invoicedesk_zahl: {
    type: "Float", isEdit: false, description: "Zahl deutsch: 1.234,5 (Nachkommastellen nach Bedarf, höchstens 4)",
    run: (v) => (v == null || v === "" ? "" : esc(format(v, 0, 4))),
  },
  invoicedesk_preis: {
    type: "Float", isEdit: false, description: "Preis deutsch: 1.234,56 bzw. 0,1234 (2 bis 4 Nachkommastellen)",
    run: (v) => (v == null || v === "" ? "" : `<span class="text-nowrap">${esc(format(v, 2, 4))}</span>`),
  },
  invoicedesk_betrag_eingabe: {
    type: "Float", isEdit: true, blockDisplay: true, description: "Eingabe deutsch: 1.234,56 (Punkt als Tausender-, Komma als Dezimaltrennzeichen)",
    configFields: [{ name: "readonly", label: "Nur lesen", type: "Bool" }],
    run: (nm, v, attrs = {}, cls, required, field) => {
      const d = stellen(attrs, 2);
      const val = v == null || v === "" ? "" : format(v, d, Math.max(d, 2));
      return `<input type="text" inputmode="decimal" class="form-control text-end ${esc(cls || "")}" name="${esc(nm)}" data-fieldname="${esc(field ? field.name : nm)}" id="input${esc(nm)}" value="${esc(val)}"${required ? " required" : ""}${attrs.readonly ? " readonly" : ""}${attrs.disabled ? " disabled" : ""} title="z. B. 1.234,56" autocomplete="off">`;
    },
    read: (v) => parse(v),
  },
};
module.exports = { format, parse, fieldviews };
