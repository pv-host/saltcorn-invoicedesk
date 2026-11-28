"use strict";
// Einheitliche Ablagestruktur und Dateinamen. Die Funktionen werden als Formel-Funktionen
// registriert und in den gespeicherten berechneten Feldern beleg.ablage_ordner / beleg.ablage_dateiname
// verwendet – die Formeln sind in Saltcorn (Tabelle beleg) anpassbar.
const { T, ymd, idOf, pluginApi, protokoll } = require("./hilfen");

function san(s, max = 40) {
  return String(s == null ? "" : s).replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue").replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9.\-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, max) || "x";
}
const ZENTRAL = "ZENTRAL";
// Ordner: {FIRMA}/{JJJJ}/{MM}; Bilanz nach Rechnungsdatum ab Freigabe, Ist nach Zahlungsdatum ab Zahlung
function ablageordner(kuerzel, besteuerung, status, rechnungsdatum, bezahlt_am, eingangsdatum) {
  const eg = ymd(eingangsdatum) || ymd(new Date());
  if (!kuerzel || kuerzel === ZENTRAL) return `_Zentraler-Eingang/${eg.slice(0, 4)}/${eg.slice(5, 7)}`;
  const K = san(kuerzel, 32);
  if (status === "Abgelehnt") return `${K}/_Abgelehnt/${eg.slice(0, 4)}`;
  const ist = String(besteuerung || "").startsWith("Ist");
  const d = ist ? (status === "Bezahlt" ? ymd(bezahlt_am) : null) : (["Freigegeben", "Bezahlt"].includes(status) ? ymd(rechnungsdatum) || eg : null);
  if (!d) return `${K}/_Offen`;
  return `${K}/${d.slice(0, 4)}/${d.slice(5, 7)}`;
}
// Dateiname: JJJJ-MM-TT_FIRMA_LIEFERANT_[GS-|KO-]Rechnungsnr_BetragEUR_Eingangsnummer (ohne Endung)
function dateiname(rechnungsdatum, kuerzel, lieferant, belegart, rechnungsnr, brutto, eingangsnummer) {
  let art = belegart === "Gutschrift" ? "GS-" : belegart === "Korrektur" ? "KO-" : "";
  if (art && String(rechnungsnr || "").toUpperCase().startsWith(art.slice(0, 2))) art = "";
  const betrag = brutto == null || brutto === "" ? "0.00" : Math.abs(Number(brutto)).toFixed(2);
  return [ymd(rechnungsdatum) || "0000-00-00", san(kuerzel || ZENTRAL, 32), san(lieferant || "UNBEKANNT", 32), art + san(rechnungsnr || "ohne-Nr", 32), betrag + "EUR", eingangsnummer || "ohne-Eingangsnr"].join("_");
}
const endung = (ref, fallback = "bin") => ((String(ref || "").match(/\.([A-Za-z0-9]{1,5})$/) || [])[1] || fallback).toLowerCase();

// Beleg mit Hauptdatei, XML und Anlagen auf der SMB-Freigabe ablegen bzw. verschieben
async function abgleichen(belegId) {
  const smb = pluginApi("saltcorn-smb-ablage");
  if (!smb || !smb.konfiguriert()) return { uebersprungen: "SMB-Ablage nicht installiert oder nicht konfiguriert" };
  const tb = T("beleg"), te = T("eingang");
  const b = await tb.getRow({ id: belegId });
  if (!b || !b.ablage_ordner || !b.ablage_dateiname) return { uebersprungen: "kein Zielpfad" };
  const File = require("@saltcorn/data/models/file");
  const lese = async (ref) => { const f = await File.findOne(ref); if (!f) throw new Error("Datei fehlt im Dateispeicher: " + ref); return f.get_contents(); };
  const sha = require("crypto");
  const hash = (buf) => sha.createHash("sha256").update(buf).digest("hex");
  const ziel = (suffix, ref, fb) => smb.relPath(b.ablage_ordner, `${b.ablage_dateiname}${suffix}.${endung(ref, fb)}`);
  const schritt = async (ref, bisher, zielpfad) => {
    if (!ref) return bisher;
    if (bisher === zielpfad) return bisher;
    const buf = await lese(ref);
    const r = bisher ? await smb.move(bisher, zielpfad, hash(buf), buf) : await smb.put(zielpfad, buf);
    return r.pfad;
  };
  try {
    const upd = {};
    const p1 = await schritt(b.datei, b.ablage_pfad, ziel("", b.datei, "pdf"));
    if (p1 !== b.ablage_pfad) upd.ablage_pfad = p1;
    if (b.xml_datei && b.xml_datei !== b.datei) {
      const p2 = await schritt(b.xml_datei, b.ablage_xml_pfad, ziel("", b.xml_datei, "xml"));
      if (p2 !== b.ablage_xml_pfad) upd.ablage_xml_pfad = p2;
    }
    const anlagen = (await te.getRows({ beleg: b.id, status: "Anlage" }, { orderBy: "id" }));
    let nr = 0;
    for (const a of anlagen) {
      nr++;
      const p = await schritt(a.datei, a.ablage_pfad, ziel(`_Anlage-${String(nr).padStart(2, "0")}`, a.datei || a.dateiname));
      if (p !== a.ablage_pfad) await te.updateRow({ ablage_pfad: p }, a.id, undefined, true);
    }
    const geaendert = Object.keys(upd).length > 0;
    await tb.updateRow({ ...upd, ablage_status: "abgelegt", ablage_fehler: null, abgelegt_am: geaendert ? new Date() : b.abgelegt_am || new Date() }, b.id, undefined, true);
    if (geaendert) await protokoll(b, "Ablage", `${b.ablage_ordner}/${b.ablage_dateiname}`);
    return { pfad: p1 };
  } catch (e) {
    await tb.updateRow({ ablage_status: "Fehler", ablage_fehler: String(e.message).slice(0, 500) }, b.id, undefined, true);
    return { error: e.message };
  }
}
module.exports = { ablageordner, dateiname, abgleichen, san, ZENTRAL };
