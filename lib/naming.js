"use strict";
// Einheitliche Ablagepfade und Dateinamen
const { sanitize, ymd } = require("./archive");
const settings = require("./settings");
const { toCents, fromCents } = require("./common/money");

async function stagingPath(eingang, teilKey, originalname) {
  const a = await settings.get("ablage");
  const d = ymd(eingang.empfangen_am);
  return `${a.eingang}/${d.slice(0, 4)}/${d.slice(5, 7)}/${d}_E${eingang.id}-${sanitize(teilKey, 12)}_${sanitize(originalname, 80)}`;
}
function fileName(ctx, rolle, idx, originalname) {
  const ext = ((String(originalname).match(/\.([A-Za-z0-9]{1,5})$/) || [])[1] || "bin").toLowerCase();
  const betrag = ctx.brutto != null ? fromCents(Math.abs(toCents(ctx.brutto))) + "EUR" : "0.00EUR";
  let art = ctx.belegart === "Gutschrift" ? "GS-" : ctx.belegart === "Korrektur" ? "KO-" : "";
  if (art && String(ctx.rechnungsnr || "").toUpperCase().startsWith(art.slice(0, 2))) art = ""; // kein doppeltes Praefix
  const parts = [ctx.belegdatum || ctx.eingangsdatum || "0000-00-00", sanitize(ctx.firma_key, 32), sanitize(ctx.lieferant_key || "UNBEKANNT", 32), art + sanitize(ctx.rechnungsnr || "ohne-Nr", 32), betrag, ctx.eingangsnummer];
  const suffix = rolle === "Original" ? "" : `_${rolle}-${String(idx).padStart(2, "0")}`;
  return parts.join("_") + suffix + "." + ext;
}
// Zielordner nach Zustand und Besteuerungsart
async function folder(ctx) {
  const a = await settings.get("ablage");
  const firma = sanitize(ctx.firma_key || "OHNE-FIRMA", 32);
  const fill = (dateIso) => a.pfad.replace(/\{firma\}/g, firma).replace(/\{bh\}/g, sanitize(ctx.bh_key || "", 32)).replace(/\{besteuerung\}/g, ctx.besteuerung === "Ist" ? "Ist" : "Bilanz")
    .replace(/\{jahr\}/g, dateIso.slice(0, 4)).replace(/\{monat\}/g, dateIso.slice(5, 7)).replace(/\/+/g, "/");
  if (ctx.ziel === "abgelehnt") return ctx.firma_key ? `${firma}/${a.abgelehnt}/${String(ctx.eingangsdatum).slice(0, 4)}` : `${a.abgelehnt}/${String(ctx.eingangsdatum).slice(0, 4)}`;
  if (ctx.ziel === "offen") return `${firma}/${a.offen}`;
  if (ctx.ziel === "final") return fill(ctx.besteuerung === "Ist" ? ctx.zahlungsdatum : ctx.belegdatum || ctx.eingangsdatum);
  throw new Error("Unbekanntes Ablageziel");
}
module.exports = { stagingPath, fileName, folder };
