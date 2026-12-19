"use strict";
// Anzeige vertraulicher Datensätze in Listen: Personen ohne Rolle „Vertraulich“/„Vertraulich lesen“ sehen „Vertraulich“
const { sitzungVertraulich } = require("./rechte");
const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KENNUNG = `<span class="badge bg-secondary">vertraulich</span>`;
const firmaDer = (row) => (row ? (row.firma !== undefined ? row.firma : row.empfaenger) : null);
const fieldviews = {
  invoicedesk_maske: {
    type: "String", isEdit: false, description: "Text – bei vertraulichen Datensätzen nur für Personen mit Rolle „Vertraulich“/„Vertraulich lesen“ sichtbar",
    run: (v, req, cfg = {}) => {
      const row = cfg.row || {};
      if (row.vertraulich && !sitzungVertraulich(req && req.user, firmaDer(row))) return "Vertraulich";
      return esc(v);
    },
  },
  invoicedesk_kennung: {
    type: "Bool", isEdit: false, description: "Kennzeichen „vertraulich“ (leer, wenn nicht vertraulich)",
    run: (v) => (v === true ? KENNUNG : ""),
  },
  invoicedesk_janein: {
    type: "Bool", isEdit: false, description: "Ja/Nein als Text (ja mit Kennzeichen „vertraulich“)",
    run: (v) => (v === true ? "ja " + KENNUNG : "nein"),
  },
};
module.exports = { fieldviews, KENNUNG };
