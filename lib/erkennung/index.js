"use strict";
// Einstieg Erkennung: liefert normalisierte Belegdaten je Datei
const xml = require("./xml");
const text = require("./text");
const pdf = require("./pdf");
const settings = require("../settings");

function kind(name, mime, buf) {
  const n = String(name || "").toLowerCase();
  if (buf.subarray(0, 5).toString() === "%PDF-" || /\.pdf$/.test(n)) return "pdf";
  if (/\.(xml)$/.test(n) || /xml/.test(mime || "") || /^\s*<\?xml/.test(buf.subarray(0, 100).toString())) return xml.looksLikeInvoiceXml(buf) ? "xml" : "other";
  if (/\.(png|jpe?g|tiff?)$/.test(n) || /^image\/(png|jpeg|tiff)/.test(mime || "")) return "image";
  return "other";
}
async function recognize({ name, mime, buffer }, opts = {}) {
  const k = kind(name, mime, buffer);
  const ocrCfg = await settings.get("ocr");
  if (k === "xml") {
    const d = xml.parse(buffer);
    return { kind: k, istRechnung: true, daten: d, quelle_format: d.format, positionen: d.positionen };
  }
  if (k === "pdf") {
    const a = await pdf.analyse(buffer);
    if (a.embedded) {
      try {
        const d = xml.parse(a.embedded.content);
        const fmt = /xrechnung/i.test(d.profil || "") ? "ZUGFeRD/XRechnung" : "ZUGFeRD/Factur-X";
        return { kind: k, istRechnung: true, daten: { ...d, format: fmt }, quelle_format: fmt, positionen: d.positionen, eingebettet: a.embedded.name, text: a.text };
      } catch (e) { /* defekte Einbettung: als PDF behandeln */ }
    }
    let t = a.text, fmt = "PDF-Text", conf = null;
    const chars = t.replace(/\s/g, "").length;
    if (chars < 40 * Math.min(a.numPages, 3) && ocrCfg.aktiv) {
      const imgs = await pdf.renderPages(buffer, { maxPages: Number(ocrCfg.max_seiten) || 3 });
      const o = await require("./ocr").recognize(imgs);
      t = o.text; fmt = "PDF-Scan (OCR)"; conf = o.confidence;
    }
    const d = text.extract(t, opts);
    return { kind: k, istRechnung: text.looksLikeInvoice(t), daten: { ...d, format: fmt, ocr_konfidenz: conf }, quelle_format: fmt, positionen: [], text: t };
  }
  if (k === "image") {
    if (!ocrCfg.aktiv) return { kind: k, istRechnung: true, daten: { format: "Bild-Scan", hinweise: ["OCR deaktiviert"] }, quelle_format: "Bild-Scan", positionen: [] };
    const o = await require("./ocr").recognize([buffer]);
    const d = text.extract(o.text, opts);
    return { kind: k, istRechnung: text.looksLikeInvoice(o.text), daten: { ...d, format: "Bild-Scan (OCR)", ocr_konfidenz: o.confidence }, quelle_format: "Bild-Scan (OCR)", positionen: [], text: o.text };
  }
  return { kind: k, istRechnung: false, daten: {}, positionen: [] };
}
module.exports = { recognize, kind };
