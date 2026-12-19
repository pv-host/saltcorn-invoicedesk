"use strict";
// Doppelt erfasste Belege löschen: nur wenn ein Original existiert und noch keine Zahlung angestoßen wurde.
// Saltcorn-Daten: Beleg, Positionen, Aufgaben werden gelöscht, Protokoll und Eingänge auf das Original umgehängt
// (die Versionstabelle beleg__history bleibt erhalten). SMB: identische Dateien werden gelöscht, abweichende nach
// <Firma>/Eingang/_Duplikate/<Jahr>/ verschoben.
const crypto = require("crypto");
const File = require("@saltcorn/data/models/file");
const db = require("@saltcorn/data/db");
const { T, intern, idOf, pluginApi, protokoll } = require("./hilfen");
const rechte = require("./rechte");

const GESPERRT = ["in Zahlungslauf", "übertragen", "ausgeführt", "manuell bezahlt", "vorgemerkt"];
const norm = (s) => String(s || "").toLowerCase().replace(/[\s\-_/.]/g, "");
const hash = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const betrag = (v) => (v == null ? "–" : Number(v).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");

async function dateiHash(ref) {
  if (!ref) return null;
  try { const f = await File.findOne(ref); return f ? hash(await f.get_contents()) : null; } catch (_) { return null; }
}

// Original suchen: gleiche Firma und (gleiche Lieferant+Rechnungsnummer, gleicher Eingang oder identische Datei)
async function originalSuchen(b) {
  const tb = T("beleg");
  const kand = (await tb.getRows({ empfaenger: idOf(b.empfaenger) }, { orderBy: "id" })).filter((x) => x.id !== b.id && x.status !== "Abgelehnt");
  const nr = norm(b.rechnungsnr);
  let treffer = kand.filter((x) => nr && idOf(x.lieferant) && idOf(x.lieferant) === idOf(b.lieferant) && norm(x.rechnungsnr) === nr);
  let grund = "gleicher Lieferant und gleiche Rechnungsnummer";
  if (!treffer.length && b.eingang) { treffer = kand.filter((x) => idOf(x.eingang) === idOf(b.eingang)); grund = "gleicher Eingang"; }
  if (!treffer.length && b.datei) {
    const h = await dateiHash(b.datei);
    if (h) for (const x of kand) if (x.datei === b.datei || (await dateiHash(x.datei)) === h) { treffer = [x]; grund = "identisches Rechnungsdokument"; break; }
  }
  if (!treffer.length) return null;
  // bevorzugt das am weitesten bearbeitete, sonst das älteste
  const rang = (x) => (x.status === "Bezahlt" ? 4 : x.status === "Freigegeben" ? 3 : x.status === "In Freigabe" ? 2 : 1);
  treffer.sort((a, c) => rang(c) - rang(a) || a.id - c.id);
  return { original: treffer[0], grund };
}

async function pruefen(belegId, user) {
  const b = await T("beleg").getRow({ id: belegId });
  if (!b) return { error: "Beleg nicht gefunden" };
  if (user && user.role_id !== 1) {
    const z = await T("firma").getRow({ kuerzel: require("./ablage").ZENTRAL });
    const darf = (await rechte.hat(user.id, idOf(b.empfaenger), "Erfassung")) || (z && (await rechte.hat(user.id, z.id, "Erfassung")));
    if (!darf) return { error: "Löschen nur mit Rolle Erfassung dieser Firma (bzw. des zentralen Eingangs) oder als Administrator" };
  }
  if (b.status === "Bezahlt" || GESPERRT.includes(b.zahlstatus))
    return { error: `Beleg kann nicht gelöscht werden (Status ${b.status}, Zahlstatus ${b.zahlstatus})` + (b.zahlstatus === "vorgemerkt" ? " – Zahlungsauftrag zuerst unter Zahlungsverkehr stornieren" : "") };
  try {
    const offen = (await T("hibiscus_auftrag").getRows({ quelle_tabelle: "beleg", quelle_id: b.id })).filter((a) => a.status !== "storniert");
    if (offen.length) return { error: `Zahlungsauftrag ${offen[0].referenz || offen[0].id} (${offen[0].status}) vorhanden – zuerst stornieren` };
  } catch (_) { /* saltcorn-hibiscus nicht installiert */ }
  const o = await originalSuchen(b);
  if (!o) return { error: "Kein Original gefunden – nur doppelt erfasste Belege können gelöscht werden. Andere Belege bitte ablehnen." };
  return { b, ...o };
}

// SMB-Dateien des Duplikats bereinigen
async function smbBereinigen(b, original, anlagen) {
  const smb = pluginApi("saltcorn-smb-ablage");
  const dateien = [[b.datei, b.ablage_pfad], [b.xml_datei !== b.datei ? b.xml_datei : null, b.ablage_xml_pfad], ...anlagen.map((a) => [a.datei, a.ablage_pfad])].filter((x) => x[1]);
  if (!dateien.length) return "keine Dateien abgelegt";
  if (!smb || !smb.konfiguriert()) return `SMB nicht konfiguriert – ${dateien.length} Datei(en) bitte manuell prüfen: ${dateien.map((d) => d[1]).join(", ")}`;
  const origAnl = await T("eingang").getRows({ beleg: original.id, status: "Anlage" });
  const origPfade = new Set([original.ablage_pfad, original.ablage_xml_pfad, ...origAnl.map((a) => a.ablage_pfad)].filter(Boolean));
  const origHashes = new Set((await Promise.all([original.datei, original.xml_datei, ...origAnl.map((a) => a.datei)].map(dateiHash))).filter(Boolean));
  const fa = await T("firma").getRow({ id: idOf(b.empfaenger) });
  const kuerzel = require("./ablage").san((fa && fa.kuerzel) || "Unbekannt", 32);
  const jahr = String(new Date().getFullYear());
  const out = [];
  for (const [ref, pfad] of dateien) {
    if (origPfade.has(pfad)) { out.push(`${pfad}: gehört auch zum Original, bleibt`); continue; }
    let buf = null; try { const f = ref && (await File.findOne(ref)); buf = f ? await f.get_contents() : null; } catch (_) {}
    if (!buf) { try { buf = await smb.get(pfad); } catch (_) {} }
    if (!buf) { out.push(`${pfad}: nicht lesbar, bleibt`); continue; }
    const h = hash(buf);
    if (origHashes.has(h) && typeof smb.remove === "function") {
      const r = await smb.remove(pfad, h);
      out.push(`${pfad}: ${r.geloescht ? "gelöscht (identisch mit Original)" : r.fehlt ? "nicht vorhanden" : "Inhalt abweichend, bleibt"}`);
    } else {
      const ziel = smb.relPath(`${kuerzel}/Eingang/_Duplikate/${jahr}`, pfad.split("/").pop());
      const r = await smb.move(pfad, ziel, h, buf);
      out.push(`${pfad}: verschoben nach ${r.pfad}`);
    }
  }
  return out.join("; ");
}

async function loeschen(belegId, user) {
  const p = await pruefen(belegId, user);
  if (p.error) return p;
  const { b, original, grund } = p;
  const te = T("eingang");
  const anlagen = await te.getRows({ beleg: b.id });
  let smbText;
  try { smbText = await smbBereinigen(b, original, anlagen.filter((a) => a.status === "Anlage")); }
  catch (e) { return { error: "SMB-Ablage: " + e.message + " – Beleg wurde nicht gelöscht" }; }
  const text = `${b.eingangsnummer} (Rechnung ${b.rechnungsnr || "–"}, ${betrag(b.brutto)}, Status ${b.status}) als Duplikat von ${original.eingangsnummer} gelöscht – ${grund}`;
  const ablauf = async () => intern(async () => {
    for (const e of anlagen) await te.updateRow({ beleg: original.id, status: "Duplikat", hinweis: String(`Beleg ${b.eingangsnummer} als Duplikat von ${original.eingangsnummer} gelöscht`).slice(0, 250) }, e.id, undefined, true);
    for (const pr of await T("beleg_protokoll").getRows({ beleg: b.id }))
      await T("beleg_protokoll").updateRow({ beleg: original.id, ereignis: `[${b.eingangsnummer}] ${pr.ereignis || ""}`.slice(0, 200) }, pr.id, undefined, true);
    await T("aufgabe").deleteRows({ beleg: b.id });
    await T("beleg_position").deleteRows({ beleg: b.id });
    await T("beleg").deleteRows({ id: b.id });
    await protokoll(original, "Duplikat gelöscht", `${text}. Ablage: ${smbText}`, user && user.id);
    if (original.vertraulich) await require("./vertraulich").uebertragen(original.id); // übernommene Eingänge/Verlauf erben „vertraulich“
  });
  try { if (typeof db.withTransaction === "function") await db.withTransaction(ablauf); else await ablauf(); }
  catch (e) { return { error: `Löschen fehlgeschlagen: ${e.message}. Ablage: ${smbText}` }; }
  return { ok: true, original, text, smbText };
}

module.exports = { pruefen, loeschen, originalSuchen };
