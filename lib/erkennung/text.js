"use strict";
// Heuristische Felderkennung aus deutschem Rechnungstext (PDF-Text oder OCR)
const { normIban, validIban } = require("../common/iban");
const { toCents, fromCents } = require("../common/money");
const DATE = /(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{2,4})/;
function deDate(s) {
  const m = String(s || "").match(DATE); if (!m) return null;
  let [_, d, mo, y] = m; if (y.length === 2) y = "20" + y;
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return isNaN(new Date(iso)) || +mo > 12 || +d > 31 ? null : iso;
}
const AMT = "(-?\\d{1,3}(?:[.\\s]\\d{3})*,\\d{2}|-?\\d+,\\d{2}|-?\\d{1,3}(?:,\\d{3})*\\.\\d{2}|-?\\d+\\.\\d{2})";
function lastAmount(text, labels) {
  const re = new RegExp(`(?:${labels})[^\\n\\d-]{0,40}?${AMT}\\s*(?:€|EUR)?`, "gi");
  let m, last = null; while ((m = re.exec(text))) last = m[1];
  return last ? toCents(last.replace(/\s/g, "")) : null;
}
function extract(text, { ownIbans = [] } = {}) {
  const T = String(text || "").replace(/\r/g, "");
  const lines = T.split("\n").map((l) => l.trim()).filter(Boolean);
  const r = { hinweise: [] };
  let m = T.match(/(?:Rechnungs?|Beleg|Invoice|Gutschrifts?)[-\s]?(?:nummer|nr\.?|no\.?|number)\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-\/._]{1,30})/i);
  if (m) r.rechnungsnr = m[1].replace(/[.,]$/, "");
  m = T.match(new RegExp(`(?:Rechnungsdatum|Belegdatum|Datum der Rechnung|Invoice date|Datum)\\s*[:.]?\\s*(\\d{1,2}\\.\\s?\\d{1,2}\\.\\s?\\d{2,4})`, "i"));
  r.belegdatum = m ? deDate(m[1]) : deDate((T.match(DATE) || [])[0]);
  m = T.match(/(?:zahlbar bis|fällig (?:am|bis)|Fälligkeit|Zahlungsziel)[^\d\n]{0,20}(\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4})/i);
  if (m) r.faellig_am = deDate(m[1]);
  const brutto = lastAmount(T, "Gesamtbetrag|Rechnungsbetrag|Endbetrag|Bruttobetrag|Gesamtsumme|Summe brutto|Brutto|zu zahlen(?:der Betrag)?|Zahlbetrag|Gesamt|Total");
  const netto = lastAmount(T, "Nettobetrag|Summe netto|Netto|Zwischensumme");
  const steuer = lastAmount(T, "(?:MwSt|USt|Umsatzsteuer|Mehrwertsteuer)\\.?(?:\\s*\\d{1,2}(?:,\\d+)?\\s*%)?");
  if (brutto != null) r.brutto = fromCents(brutto);
  if (netto != null) r.netto = fromCents(netto);
  if (steuer != null && steuer !== brutto) r.steuer = fromCents(steuer);
  if (r.brutto && r.netto && r.steuer && toCents(r.netto) + toCents(r.steuer) !== toCents(r.brutto)) r.hinweise.push("Summenprüfung Netto + Steuer ≠ Brutto");
  const ibans = [...new Set((T.match(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g) || []).map(normIban).filter(validIban))];
  const fremd = ibans.filter((i) => !ownIbans.includes(i));
  if (fremd.length) r.iban = fremd[0];
  if (fremd.length > 1) r.hinweise.push("Mehrere IBAN im Beleg gefunden");
  m = T.match(/\bBIC\b\s*[:.]?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/);
  if (m) r.bic = m[1];
  r.ust_ids = [...new Set((T.match(/\b(?:DE|AT)\s?(?:U\s?)?\d{8,9}\b/g) || []).map((s) => s.replace(/\s/g, "")))];
  if (/Gutschrift/i.test(lines.slice(0, 15).join(" "))) r.belegart = "Gutschrift";
  else if (/Rechnungskorrektur|Korrekturrechnung|Stornorechnung/i.test(T)) r.belegart = "Korrektur";
  if (/SEPA[- ]Lastschrift|per Lastschrift|wird .{0,40}(abgebucht|eingezogen)|Bankeinzug/i.test(T)) r.zahlungsart = "Lastschrift";
  else if (/bereits (bezahlt|beglichen)|Betrag erhalten|per Kreditkarte bezahlt|PayPal bezahlt/i.test(T)) r.zahlungsart = "bereits bezahlt";
  // Aussteller: erste Zeile mit Rechtsform, sonst erste Textzeile
  const rf = /\b(GmbH|AG|KG|OHG|UG|e\.\s?K\.|e\.\s?V\.|GbR|mbH|SE|Ltd|Inc|PartG)\b/;
  r.aussteller_name = (lines.slice(0, 25).find((l) => rf.test(l) && l.length < 80) || lines[0] || "").replace(/\s{2,}.*/, "").slice(0, 80) || null;
  return r;
}
function looksLikeInvoice(text) { return /Rechnung|Invoice|Gutschrift|Rechnungsnummer|Betrag/i.test(text || ""); }
module.exports = { extract, looksLikeInvoice, deDate };
