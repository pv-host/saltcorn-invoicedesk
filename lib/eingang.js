"use strict";
// Verarbeitung eines Eingangs (E-Mail-Anhang oder Upload) zu einem Beleg – reihenfolgeunabhaengig
const db = require("@saltcorn/data/db");
const File = require("@saltcorn/data/models/file");
const { T, intern, ordnerSicherstellen, ymd, r2, idOf, pluginApi, protokoll } = require("./hilfen");
const { normIban, validIban } = require("./iban");
const ablauf = require("./ablauf");
const ablage = require("./ablage");
const { ZENTRAL, san } = ablage;

async function naechsteNummer(jahr) {
  // fortlaufend je Jahr; Eindeutigkeit sichert der Unique-Index (bei Kollision neuer Versuch)
  const r = await db.query(`SELECT coalesce(max(substring(eingangsnummer from 9)::int),0)+1 AS n FROM "${db.getTenantSchema()}"."beleg" WHERE eingangsnummer LIKE $1`, [`ER-${jahr}-%`]);
  return `ER-${jahr}-${String(r.rows[0].n).padStart(5, "0")}`;
}
const lower = (s) => String(s || "").toLowerCase();
async function firmaErmitteln(e, erk) {
  const tf = T("firma");
  const firmen = (await tf.getRows({})).filter((f) => f.eigene_firma && f.aktiv !== false);
  const k0 = erk && erk.daten && erk.daten.kaeufer;
  const ust = (s) => String(s || "").replace(/\s/g, "").toUpperCase();
  // USt-IdNr. des Rechnungsempfaengers hat Vorrang vor dem Postfach (fehlgeleitete Rechnungen)
  const perUst = k0 && k0.ust_id ? firmen.find((x) => x.ust_id && ust(x.ust_id) === ust(k0.ust_id)) : null;
  if (e.firma) {
    const f = await tf.getRow({ id: idOf(e.firma) });
    if (f && f.kuerzel !== ZENTRAL) return perUst && perUst.id !== f.id ? Object.assign(perUst, { _umgeleitet_von: f.kuerzel }) : f;
  }
  if (perUst) return perUst;
  const adr = lower(e.adressen).split(/[,\s]+/).filter(Boolean);
  let f = firmen.find((x) => x.email_rechnung && adr.includes(lower(x.email_rechnung)));
  const k = erk && erk.daten && erk.daten.kaeufer;
  if (!f && k && k.ust_id) f = firmen.find((x) => x.ust_id && x.ust_id.replace(/\s/g, "") === k.ust_id.replace(/\s/g, ""));
  if (!f && k && k.name) f = firmen.find((x) => lower(k.name).includes(lower(x.name)) || lower(x.name).includes(lower(k.name)));
  return f || (await tf.getRow({ kuerzel: ZENTRAL }));
}
async function lieferantErmitteln(d) {
  const tl = T("lieferant");
  const v = d.verkaeufer || {};
  const alle = await tl.getRows({});
  // eigene Firmen (Rechnungsempfaenger) sind nie Lieferant derselben Rechnung: deren USt-IdNr./Namen ausblenden
  const eigene = (await T("firma").getRows({})).filter((f) => f.eigene_firma);
  const eigUst = eigene.map((f) => String(f.ust_id || "").replace(/\s/g, "").toUpperCase()).filter(Boolean);
  const istEigen = (n) => !!n && eigene.some((f) => lower(f.name) === lower(n) || lower(n).includes(lower(f.name)));
  const ust = [v.ust_id, ...(d.ust_ids || [])].filter(Boolean).map((s) => s.replace(/\s/g, "").toUpperCase()).filter((u) => v.ust_id ? true : !eigUst.includes(u));
  let l = alle.find((x) => x.ust_id && ust.includes(x.ust_id.replace(/\s/g, "")));
  const iban = normIban((d.zahlung && d.zahlung.iban) || d.iban);
  if (!l && iban) l = alle.find((x) => x.iban && normIban(x.iban) === iban);
  const name = v.name || [d.aussteller_name, ...(d.namen_kandidaten || [])].find((n) => n && !istEigen(n)) || null;
  if (!l && name) l = alle.find((x) => lower(x.name) === lower(name)) || alle.find((x) => x.name.length > 4 && lower(name).includes(lower(x.name)));
  if (l || !name) return l || null;
  // neuen Lieferanten anlegen (IBAN unbestaetigt)
  let kz = san(name.replace(/\b(GmbH|AG|KG|OHG|UG|mbH|e\.?\s?K\.?|Co\.?)\b/gi, "").trim().split(/\s+/).slice(0, 2).join("-"), 20).toUpperCase();
  for (let i = 2; alle.some((x) => x.kuerzel === kz); i++) kz = kz.replace(/-\d+$/, "") + "-" + i;
  const id = await intern(() => tl.insertRow({ name: name.slice(0, 120), kuerzel: kz, ust_id: v.ust_id || ust[0] || null, steuernummer: v.steuernr || null, anschrift: v.anschrift || null, email: v.email || null,
    iban: iban && validIban(iban) ? iban : null, bic: (d.zahlung && d.zahlung.bic) || d.bic || null, kontoinhaber: (d.zahlung && d.zahlung.kontoinhaber) || null, iban_status: "ungeprüft", aktiv: true }));
  return tl.getRow({ id });
}
const istDatum = (s) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
function belegwerte(erk) {
  const d = erk.daten || {}, z = d.zahlung || {};
  const zart = z.art || d.zahlungsart || "Überweisung";
  return { belegart: d.belegart || "Rechnung", rechnungsnr: d.rechnungsnr ? String(d.rechnungsnr).slice(0, 60) : null, rechnungsdatum: istDatum(d.belegdatum), faellig_am: istDatum(d.faellig_am),
    netto: r2(d.netto), steuer: r2(d.steuer), brutto: r2(d.brutto), zahlbetrag: r2(d.zahlbetrag ?? d.brutto), waehrung: d.waehrung || "EUR",
    zahlungsart: ["Überweisung", "Lastschrift", "bereits bezahlt", "Verrechnung"].includes(zart) ? zart : "Überweisung",
    iban: normIban(z.iban || d.iban) || null, bic: z.bic || d.bic || null, verwendungszweck: z.verwendungszweck || null, format: erk.format };
}
async function positionenSchreiben(belegId, firmaId, pos) {
  const tp = T("beleg_position");
  for (const p of await tp.getRows({ beleg: belegId })) await tp.deleteRows({ id: p.id });
  let i = 0;
  for (const p of pos || []) {
    i++;
    await intern(() => tp.insertRow({ beleg: belegId, firma: firmaId, pos_nr: String(p.pos_nr || i).slice(0, 20), bezeichnung: String(p.leistung || "").slice(0, 500), menge: r2(p.menge), einheit: p.einheit || null,
      einzelpreis: p.einzelpreis != null ? Number(p.einzelpreis) : null, netto: r2(p.netto), ust_satz: r2(p.steuer_satz) }));
  }
}
async function eingebettetSichern(erk, e) {
  if (!erk.eingebettet_xml) return null;
  await ordnerSicherstellen("/invoicedesk/xml");
  const f = await File.from_contents(erk.eingebettet || "factur-x.xml", "application/xml", Buffer.from(erk.eingebettet_xml), undefined, 1, "/invoicedesk/xml");
  return f.path_to_serve;
}
// Hauptfunktion: verarbeitet einen Eingang (idempotent)
async function verarbeiten(eingangId, user) {
  const te = T("eingang"), tb = T("beleg");
  let e = await te.getRow({ id: eingangId });
  if (!e || !["neu", "Fehler"].includes(e.status || "neu")) return { uebersprungen: true };
  const schluessel = e.mail_schluessel || `upload:${e.id}`;
  const setE = (v) => te.updateRow(v, e.id, undefined, true);
  if (!e.mail_schluessel) await setE({ mail_schluessel: schluessel });
  if (!e.datei) { await setE({ status: "Fehler", hinweis: "keine Datei" }); return { error: "keine Datei" }; }
  try {
    const erkApi = pluginApi("saltcorn-erechnung");
    let erk;
    if (erkApi) {
      const f = await File.findOne(e.datei);
      erk = await erkApi.erkennen({ name: e.dateiname || f.filename, mime: e.mime || f.mimetype, buffer: await f.get_contents() });
    } else erk = { ist_rechnung: /\.(pdf|xml|png|jpe?g|tiff?)$/i.test(e.dateiname || e.datei), format: "unbekannt (saltcorn-erechnung fehlt)", daten: {}, positionen: [] };
    const geschwister = (await te.getRows({ mail_schluessel: schluessel })).filter((x) => x.id !== e.id);
    const belegeDerMail = [...new Set(geschwister.map((x) => idOf(x.beleg)).filter(Boolean))];
    if (!erk.ist_rechnung) {
      if (belegeDerMail.length) {
        await setE({ status: "Anlage", beleg: belegeDerMail[0], hinweis: "Anlage zur Rechnung derselben Nachricht" });
        await ablage.abgleichen(belegeDerMail[0]);
      } else await setE({ status: "kein Beleg", hinweis: "keine Rechnung erkannt – wird Anlage, falls in derselben Nachricht eine Rechnung folgt" });
      return { anlage: true };
    }
    const werte = belegwerte(erk);
    // gleiche Rechnung in derselben Nachricht (z. B. PDF + XRechnung): zusammenfuehren
    for (const bid of belegeDerMail) {
      const b = await tb.getRow({ id: bid });
      if (!b || (b.rechnungsnr && werte.rechnungsnr && b.rechnungsnr !== werte.rechnungsnr)) continue;
      const upd = {};
      if (erk.strukturiert && !b.xml_daten) {
        Object.assign(upd, Object.fromEntries(Object.entries(werte).filter(([, v]) => v != null)));
        upd.xml_daten = JSON.stringify({ ...erk, text: undefined, eingebettet_xml: undefined });
        upd.xml_datei = erk.art === "xml" ? e.datei : (await eingebettetSichern(erk, e)) || b.xml_datei;
        if (erk.art === "pdf") upd.datei = e.datei;
        upd.format = b.datei && erk.art === "xml" ? `${erk.format} + PDF` : erk.format;
      } else if (!erk.strukturiert && erk.art === "pdf" && b.datei === b.xml_datei) { upd.datei = e.datei; upd.format = `${b.format} + PDF`; }
      if (Object.keys(upd).length) {
        await intern(() => tb.updateRow(upd, b.id));
        if (erk.positionen && erk.positionen.length) await positionenSchreiben(b.id, idOf(b.empfaenger), erk.positionen);
      }
      await setE({ status: Object.keys(upd).length ? "verarbeitet" : "Anlage", beleg: b.id, hinweis: Object.keys(upd).length ? "mit vorhandenem Beleg zusammengeführt" : "weitere Fassung derselben Rechnung" });
      await protokoll(b, "Eingang ergänzt", `${e.dateiname} (${erk.format})`);
      if (["Klärung", "Sachprüfung", "Freigabe"].includes(b.status) && Object.keys(upd).length) await ablauf.pruefen(b.id, { grund: "Daten durch E-Rechnung ergänzt" });
      await ablage.abgleichen(b.id);
      return { beleg: b.id };
    }
    const firma = await firmaErmitteln(e, erk);
    const lief = await lieferantErmitteln(erk.daten || {});
    if (lief && werte.iban && !lief.iban && validIban(werte.iban)) await intern(() => T("lieferant").updateRow({ iban: werte.iban, bic: werte.bic || lief.bic, iban_status: "ungeprüft" }, lief.id));
    const eingangsdatum = e.empfangen_am || new Date();
    const neu = { eingangsnummer: null, eingang: e.id, empfaenger: firma ? firma.id : null, lieferant: lief ? lief.id : null, ...werte, eingangsdatum,
      datei: erk.art === "xml" ? e.datei : e.datei, xml_datei: erk.art === "xml" ? e.datei : null, status: "Klärung", stufe: 0, runde: 0, zahlstatus: "offen", ablage_status: "ausstehend" };
    if (erk.strukturiert) neu.xml_daten = JSON.stringify({ ...erk, text: undefined, eingebettet_xml: undefined });
    else neu.xml_daten = JSON.stringify({ ...erk, text: undefined });
    if (erk.eingebettet_xml) neu.xml_datei = await eingebettetSichern(erk, e);
    let id, letzter;
    for (let v = 0; v < 8 && !id; v++) {
      neu.eingangsnummer = await naechsteNummer(ymd(eingangsdatum).slice(0, 4));
      try { const r = await intern(() => tb.insertRow(neu)); if (r && typeof r === "object" && r.error) throw new Error(r.error); id = r; }
      catch (x) { letzter = x; if (!/unique|duplicate/i.test(x.message)) throw x; }
    }
    if (!id) throw letzter;
    await setE({ status: "verarbeitet", beleg: id, hinweis: erk.format, firma: firma ? firma.id : e.firma });
    if (erk.positionen && erk.positionen.length) await positionenSchreiben(id, firma ? firma.id : null, erk.positionen);
    const b = await tb.getRow({ id });
    await protokoll(b, "Eingang", `${e.quelle || ""} ${e.absender || ""} ${e.dateiname || ""} – ${erk.format}`.trim(), user ? user.id : e.erfasst_von);
    if (firma && firma._umgeleitet_von) await protokoll(b, "Empfänger nach Rechnungsdaten", `Eingang über ${firma._umgeleitet_von}, Rechnung adressiert an ${firma.kuerzel} (USt-IdNr.)`);
    // vorher eingegangene Nicht-Rechnungen derselben Nachricht werden Anlagen
    for (const g of geschwister.filter((x) => x.status === "kein Beleg")) await te.updateRow({ status: "Anlage", beleg: id, hinweis: "Anlage zur Rechnung derselben Nachricht" }, g.id, undefined, true);
    await ablauf.pruefen(id, { grund: "Eingang" });
    await ablage.abgleichen(id);
    return { beleg: id };
  } catch (err) {
    await setE({ status: "Fehler", hinweis: String(err.message).slice(0, 500) });
    return { error: err.message };
  }
}
module.exports = { verarbeiten, naechsteNummer };
