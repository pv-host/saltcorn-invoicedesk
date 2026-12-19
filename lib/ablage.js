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
// Ordner: {FIRMA}/Eingang/{JJJJ}/{MM} (Buchhaltungsmonat); Bilanz nach Rechnungsdatum ab Freigabe, Ist nach Zahlungsdatum ab Zahlung.
// Unter {FIRMA} bleiben weitere Bereiche frei, z. B. Ausgang (Ausgangsrechnungen) und FiBu (Monatsübergabe an den Steuerberater).
const BEREICH = "Eingang";
function ablageordner(kuerzel, besteuerung, status, rechnungsdatum, bezahlt_am, eingangsdatum) {
  const eg = ymd(eingangsdatum) || ymd(new Date());
  if (!kuerzel || kuerzel === ZENTRAL) return `_Zentraler-Eingang/${eg.slice(0, 4)}/${eg.slice(5, 7)}`;
  const K = `${san(kuerzel, 32)}/${BEREICH}`;
  if (status === "Abgelehnt") return `${K}/_Abgelehnt/${eg.slice(0, 4)}`;
  const ist = String(besteuerung || "").startsWith("Ist");
  const d = ist ? (status === "Bezahlt" ? ymd(bezahlt_am) : null) : (["Freigegeben", "Bezahlt"].includes(status) ? ymd(rechnungsdatum) || eg : null);
  if (!d) return `${K}/_Offen`;
  return `${K}/${d.slice(0, 4)}/${d.slice(5, 7)}`;
}
// Dateiname: Eingangsnummer_JJJJMMTT_LIEFERANT_Rechnungsnr (erste 10 Zeichen), ohne Endung – z. B. ER-26-0005_20261207_MUELLER_RE-2026-04
// Firma steht im Ordner, nicht im Namen. Parameter kuerzel, belegart und brutto bleiben für bestehende Formeln erhalten.
function dateiname(rechnungsdatum, kuerzel, lieferant, belegart, rechnungsnr, brutto, eingangsnummer) {
  const datum = (ymd(rechnungsdatum) || "0000-00-00").replace(/-/g, "");
  const nr = san(rechnungsnr || "ohne-Nr", 10).replace(/[-.]+$/, "") || "ohne-Nr";
  return [san(eingangsnummer || "ohne-Eingangsnr", 20), datum, san(lieferant || "UNBEKANNT", 32), nr].join("_");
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

// Standardformeln der gespeicherten Felder (nur dann gleicht die Wartung Namen und Ordner selbst ab)
const STANDARD = { ablage_ordner: "invoicedesk_ordner(empfaenger, status, rechnungsdatum, bezahlt_am, eingangsdatum)",
  ablage_dateiname: "invoicedesk_name(rechnungsdatum, empfaenger, lieferant, belegart, rechnungsnr, brutto, eingangsnummer)" };
// Belege, deren gespeicherter Ordner/Dateiname nicht mehr dem aktuellen Schema bzw. den Stammdaten entspricht
// (z. B. nach Update oder geändertem Lieferantenkürzel), neu berechnen und auf der SMB-Ablage verschieben
async function neuOrdnen() {
  const Table = require("@saltcorn/data/models/table");
  const tab = Table.findOne({ name: "beleg" });
  if (!tab) return { geprueft: 0, umbenannt: 0, fehler: 0 };
  const std = ["ablage_ordner", "ablage_dateiname"].every((n) => { const f = tab.fields.find((x) => x.name === n); return f && f.expression === STANDARD[n]; });
  if (!std) return { geprueft: 0, umbenannt: 0, fehler: 0, angepasst: true };
  const cache = new Map();
  const hole = async (t, id) => { if (id == null) return {}; const k = t + id; if (!cache.has(k)) cache.set(k, (await T(t).getRow({ id: +id })) || {}); return cache.get(k); };
  let geprueft = 0, umbenannt = 0, fehler = 0;
  for (const b of await tab.getRows({}, { orderBy: "id" })) {
    geprueft++;
    const f = await hole("firma", idOf(b.empfaenger)), l = await hole("lieferant", idOf(b.lieferant));
    const o = ablageordner(f.kuerzel, f.besteuerung, b.status, b.rechnungsdatum, b.bezahlt_am, b.eingangsdatum);
    const n = dateiname(b.rechnungsdatum, f.kuerzel, l.kuerzel, b.belegart, b.rechnungsnr, b.brutto, b.eingangsnummer);
    if (o === b.ablage_ordner && n === b.ablage_dateiname) continue;
    await tab.updateRow({}, b.id, undefined, true); // gespeicherte Formelfelder neu berechnen (ohne Trigger)
    const r = await abgleichen(b.id);
    if (r.error) fehler++; else umbenannt++;
  }
  return { geprueft, umbenannt, fehler };
}
module.exports = { ablageordner, dateiname, abgleichen, neuOrdnen, san, ZENTRAL, STANDARD };
