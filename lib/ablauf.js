"use strict";
// Pruef- und Freigabeablauf: Klaerung -> Sachpruefung -> Freigabe (1..n Stufen) -> Freigegeben -> Bezahlt
const { T, intern, heute, r2, idOf, protokoll } = require("./hilfen");
const rechte = require("./rechte");
const { normIban, validIban } = require("./iban");
const ablage = require("./ablage");
const { ZENTRAL } = ablage;

const OFFEN = ["Klärung", "Sachprüfung", "Freigabe"];
const DATENFELDER = ["empfaenger", "lieferant", "belegart", "rechnungsnr", "rechnungsdatum", "faellig_am", "netto", "steuer", "brutto", "zahlbetrag", "waehrung", "zahlungsart", "iban", "bic", "verwendungszweck"];

async function regelFuer(b) {
  const betrag = Math.abs(Number(b.brutto) || 0);
  // Firmenregeln vor Regeln „für alle Firmen“, danach der engste Betragsbereich
  const firma = Number(idOf(b.empfaenger));
  const tf = T("freigaberegel"); const hatAlle = tf.getFields().some((f) => f.name === "alle_firmen");
  const eigene = firma ? await tf.getRows({ firma }) : [];
  const globale = hatAlle ? (await tf.getRows({ alle_firmen: true })).filter((r) => Number(idOf(r.firma)) !== firma) : [];
  const spanne = (r) => (r.betrag_bis ?? 1e15) - (r.betrag_von ?? 0);
  const regeln = [...eigene, ...globale].filter((r) => r.aktiv !== false)
    .filter((r) => (r.betrag_von == null || betrag >= r.betrag_von) && (r.betrag_bis == null || betrag <= r.betrag_bis))
    .sort((a, c) => (Number(idOf(a.firma)) === firma ? 0 : 1) - (Number(idOf(c.firma)) === firma ? 0 : 1) || spanne(a) - spanne(c));
  return regeln[0] || { id: null, sachpruefung: true, freigabestufen: 1, vier_augen: true, bezeichnung: "Standard (keine Regel hinterlegt)" };
}
// Klaerungsgruende ermitteln (leer = Beleg ist pruefbereit)
async function klaergruende(b) {
  const g = [];
  const firma = b.empfaenger ? await T("firma").getRow({ id: idOf(b.empfaenger) }) : null;
  if (!firma || firma.kuerzel === ZENTRAL) g.push("Empfängerfirma zuordnen");
  else if (!firma.eigene_firma || firma.aktiv === false) g.push("Empfängerfirma ist keine aktive eigene Firma");
  const lief = b.lieferant ? await T("lieferant").getRow({ id: idOf(b.lieferant) }) : null;
  if (!lief) g.push("Lieferant zuordnen");
  if (!b.rechnungsnr) g.push("Rechnungsnummer fehlt");
  if (!b.rechnungsdatum) g.push("Rechnungsdatum fehlt");
  if (b.brutto == null) g.push("Bruttobetrag fehlt");
  if (b.netto != null && b.steuer != null && b.brutto != null && Math.round((b.netto + b.steuer) * 100) !== Math.round(b.brutto * 100)) g.push("Netto + Steuer ≠ Brutto");
  if (b.zahlungsart === "Überweisung") {
    if (!b.iban || !validIban(b.iban)) g.push("IBAN fehlt oder ist ungültig");
    else if (lief) {
      if (lief.iban_status === "gesperrt") g.push("Lieferant/IBAN ist gesperrt");
      else if (!lief.iban || normIban(lief.iban) !== normIban(b.iban)) g.push("IBAN weicht von der Lieferanten-IBAN ab – Stammdaten prüfen");
      else if (lief.iban_status !== "bestätigt") g.push("Lieferanten-IBAN noch nicht bestätigt (Stammdaten)");
    }
    if (!(Number(b.zahlbetrag ?? b.brutto) > 0)) g.push("Zahlbetrag muss positiv sein");
  }
  if (lief && b.rechnungsnr && b.empfaenger) {
    const dup = (await T("beleg").getRows({ lieferant: lief.id, empfaenger: idOf(b.empfaenger), rechnungsnr: b.rechnungsnr })).filter((x) => x.id < b.id && !["Abgelehnt", "Storniert"].includes(x.status)); // nur der spaeter eingegangene Beleg ist Dublettenverdacht
    if (dup.length) g.push(`Dublettenverdacht: ${dup.map((x) => x.eingangsnummer).join(", ")}`);
  }
  return g;
}
async function aufgabenSchliessen(belegId, status = "entfallen", ausser) {
  const ta = T("aufgabe");
  for (const a of await ta.getRows({ beleg: belegId, status: "offen" })) if (a.id !== ausser) await ta.updateRow({ status, erledigt_am: new Date() }, a.id, undefined, true);
}
// Personen ausschliessen, die bereits entschieden oder die Belegdaten geaendert haben (Vier-Augen)
async function ausgeschlossen(b, regel) {
  if (regel.vier_augen === false) return new Set();
  const s = new Set();
  if (b.daten_geaendert_von) s.add(idOf(b.daten_geaendert_von));
  for (const a of await T("aufgabe").getRows({ beleg: b.id, status: "erledigt" })) if (a.entscheidung === "Freigeben" && a.runde === b.runde) s.add(idOf(a.bearbeiter));
  return s;
}
async function aufgabenAnlegen(b, art, stufe, regel) {
  const rolle = art === "Klärung" ? "Erfassung" : art;
  let firma = idOf(b.empfaenger);
  let leute = firma ? await rechte.personen(firma, rolle) : [];
  if (art === "Klärung") {
    const z = await T("firma").getRow({ kuerzel: ZENTRAL });
    if (z && (!firma || !leute.length)) leute = [...leute, ...(await rechte.personen(z.id, "Erfassung"))];
  }
  const aus = art === "Klärung" ? new Set() : await ausgeschlossen(b, regel);
  leute = leute.filter((p) => !aus.has(p.benutzer));
  // vertrauliche Belege: nur Personen, die sie einsehen dürfen (Rolle „Vertraulich“ bzw. „Vertraulich lesen“ der Firma)
  if (b.vertraulich) { const ok = []; for (const p of leute) if (await rechte.darfVertraulich(p.benutzer, firma)) ok.push(p); leute = ok; }
  // Klärung ohne passende Person: wer vertrauliche Belege markieren darf, klärt sie
  if (b.vertraulich && art === "Klärung" && !leute.length && firma) leute = await rechte.personen(firma, "Vertraulich");
  const ta = T("aufgabe");
  for (const p of leute) {
    const ex = await ta.getRow({ beleg: b.id, art, stufe, bearbeiter: p.benutzer, status: "offen" });
    if (!ex) await ta.insertRow({ beleg: b.id, firma: firma || null, art, stufe, runde: b.runde || 1, bearbeiter: p.benutzer, vertretung_fuer: p.vertretung_fuer, status: "offen", angelegt_am: new Date(), ...(b.vertraulich ? { vertraulich: true } : {}) });
  }
  return leute.length;
}
async function setze(b, werte) {
  await intern(() => T("beleg").updateRow(werte, b.id));
  return { ...b, ...werte };
}
// Beleg (erneut) pruefen und in den passenden Schritt bringen
async function pruefen(belegId, { benutzer, grund } = {}) {
  let b = await T("beleg").getRow({ id: belegId });
  if (!b) throw new Error("Beleg nicht gefunden");
  if (!OFFEN.includes(b.status) && b.status) return b;
  await aufgabenSchliessen(b.id);
  const runde = (b.runde || 0) + 1;
  const g = await klaergruende(b);
  if (b.zahlbetrag == null && b.brutto != null) b = await setze(b, { zahlbetrag: b.brutto });
  if (g.length) {
    b = await setze(b, { status: "Klärung", stufe: 0, klaergruende: g.join("; "), runde });
    const n = await aufgabenAnlegen(b, "Klärung", 0);
    await protokoll(b, "Klärung", g.join("; ") + (n ? "" : ` – keine Person mit Rolle Erfassung${b.vertraulich ? " und Rolle Vertraulich" : ""}`), benutzer);
    return b;
  }
  const regel = await regelFuer(b);
  b = await setze(b, { regel: regel.id, klaergruende: null, runde });
  if (grund) await protokoll(b, "Prüfung gestartet", grund, benutzer);
  return weiter(b, regel, regel.sachpruefung !== false ? { art: "Sachprüfung", stufe: 0 } : { art: "Freigabe", stufe: 1 }, benutzer);
}
async function weiter(b, regel, { art, stufe }, benutzer) {
  const stufen = Number(regel.freigabestufen ?? 1);
  if (art === "Freigabe" && stufe > stufen) return freigeben(b, benutzer);
  b = await setze(b, { status: art, stufe });
  const n = await aufgabenAnlegen(b, art, stufe, regel);
  if (!n) {
    b = await setze(b, { status: "Klärung", stufe: 0, klaergruende: `Keine berechtigte Person für ${art}${art === "Freigabe" ? " Stufe " + stufe : ""} (Rollen/Vier-Augen-Prinzip${b.vertraulich ? "/Vertraulich" : ""} prüfen)` });
    await aufgabenAnlegen(b, "Klärung", 0);
    await protokoll(b, "Klärung", b.klaergruende, benutzer);
    return b;
  }
  await protokoll(b, art === "Sachprüfung" ? "Zur Sachprüfung" : `Zur Freigabe Stufe ${stufe}`, `${n} Aufgabe(n), Regel: ${regel.bezeichnung || regel.id}`, benutzer);
  return b;
}
async function freigeben(b, benutzer) {
  const zs = b.belegart === "Gutschrift" ? "nicht erforderlich" : b.zahlungsart === "Überweisung" ? "offen" : b.zahlungsart === "Lastschrift" ? "Lastschrift erwartet" : b.zahlungsart === "bereits bezahlt" ? "Zahlung bestätigen" : "nicht erforderlich";
  b = await setze(b, { status: "Freigegeben", stufe: null, freigegeben_von: benutzer || null, freigegeben_am: new Date(), zahlstatus: zs });
  await protokoll(b, "Freigegeben", `Zahlstatus: ${zs}`, benutzer);
  await ablage.abgleichen(b.id);
  return b;
}
// Entscheidung pruefen (Validate-Trigger auf aufgabe) – Fehlertext oder null
async function entscheidungPruefen(alt, neu, user) {
  if (!alt) return "Aufgaben werden vom Workflow angelegt";
  if (alt.status !== "offen") return "Aufgabe ist bereits erledigt";
  if (idOf(alt.bearbeiter) !== user.id) return "Diese Aufgabe ist einer anderen Person zugewiesen";
  const e = neu.entscheidung;
  const erlaubt = alt.art === "Klärung" ? ["Erneut prüfen", "Ablehnen"] : ["Freigeben", "Zurückgeben", "Ablehnen"];
  if (!erlaubt.includes(e)) return `Entscheidung wählen: ${erlaubt.join(", ")}`;
  if (["Zurückgeben", "Ablehnen"].includes(e) && !(neu.kommentar || "").trim()) return "Begründung im Kommentar erforderlich";
  const b = await T("beleg").getRow({ id: idOf(alt.beleg) });
  if (!b) return "Beleg nicht gefunden";
  if (b.status !== alt.art || (alt.art === "Freigabe" && b.stufe !== alt.stufe)) return "Beleg befindet sich nicht mehr in diesem Schritt";
  const rolle = alt.art === "Klärung" ? "Erfassung" : alt.art;
  const z = await T("firma").getRow({ kuerzel: ZENTRAL });
  const ok = (await rechte.hat(user.id, b.empfaenger, rolle)) || (alt.art === "Klärung" && z && (await rechte.hat(user.id, z.id, "Erfassung")));
  if (!ok) return `Keine gültige Rolle ${rolle} für diese Firma`;
  if (b.vertraulich && !(await rechte.darfVertraulich(user.id, b.empfaenger))) return "Vertraulicher Beleg: Rolle „Vertraulich“ oder „Vertraulich lesen“ für diese Firma erforderlich";
  if (alt.art !== "Klärung" && e === "Freigeben") {
    const regel = b.regel ? await T("freigaberegel").getRow({ id: idOf(b.regel) }) : await regelFuer(b);
    if ((await ausgeschlossen(b, regel || {})).has(user.id)) return "Vier-Augen-Prinzip: Sie haben die Belegdaten geändert oder bereits in einem früheren Schritt freigegeben";
  }
  return null;
}
// Entscheidung ausfuehren (Update-Trigger auf aufgabe)
async function entscheidungAusfuehren(a, user) {
  let b = await T("beleg").getRow({ id: idOf(a.beleg) });
  const uid = user ? user.id : idOf(a.bearbeiter);
  await aufgabenSchliessen(b.id, "entfallen", a.id);
  const was = `${a.art}${a.art === "Freigabe" ? " Stufe " + a.stufe : ""}: ${a.entscheidung}`;
  await protokoll(b, was, a.kommentar, uid);
  if (a.entscheidung === "Ablehnen") {
    b = await setze(b, { status: "Abgelehnt", stufe: null, zahlstatus: "nicht erforderlich", klaergruende: a.kommentar });
    await ablage.abgleichen(b.id);
    return b;
  }
  if (a.entscheidung === "Zurückgeben") {
    b = await setze(b, { status: "Klärung", stufe: 0, klaergruende: "Zurückgegeben: " + a.kommentar });
    await aufgabenAnlegen(b, "Klärung", 0);
    return b;
  }
  if (a.entscheidung === "Erneut prüfen") return pruefen(b.id, { benutzer: uid, grund: a.kommentar || "nach Klärung" });
  const regel = b.regel ? await T("freigaberegel").getRow({ id: idOf(b.regel) }) : await regelFuer(b);
  if (a.art === "Sachprüfung") return weiter(b, regel || {}, { art: "Freigabe", stufe: 1 }, uid);
  return weiter(b, regel || {}, { art: "Freigabe", stufe: (a.stufe || 1) + 1 }, uid);
}
async function bezahlt(b, datum, benutzer, quelle) {
  b = await setze(b, { status: "Bezahlt", bezahlt_am: datum || b.bezahlt_am || new Date() });
  await protokoll(b, "Bezahlt", quelle || "", benutzer);
  await ablage.abgleichen(b.id);
  return b;
}
// offene Aufgaben an aktuelle Rollen/Vertretungen anpassen (Wartung)
async function aufgabenAbgleichen() {
  const ta = T("aufgabe"); let neu = 0, weg = 0;
  for (const b of await T("beleg").getRows({ status: { in: OFFEN } })) {
    const offen = await ta.getRows({ beleg: b.id, status: "offen" });
    const art = b.status, stufe = b.status === "Freigabe" ? b.stufe : 0;
    const rolle = art === "Klärung" ? "Erfassung" : art;
    const zentral = art === "Klärung" ? await T("firma").getRow({ kuerzel: ZENTRAL }) : null;
    for (const a of offen) {
      // Klärung: Rolle Erfassung der Firma oder von ZENTRAL (z. B. nach Ende einer Vertretung entfällt die Aufgabe)
      const ok = ((await rechte.hat(idOf(a.bearbeiter), b.empfaenger, rolle)) || (art === "Klärung" && zentral && (await rechte.hat(idOf(a.bearbeiter), zentral.id, "Erfassung"))))
        && (!b.vertraulich || (await rechte.darfVertraulich(idOf(a.bearbeiter), b.empfaenger)));
      if (!ok) { await ta.updateRow({ status: "entfallen", erledigt_am: new Date(), kommentar: "Rolle nicht mehr gültig" }, a.id, undefined, true); weg++; }
    }
    const regel = b.regel ? await T("freigaberegel").getRow({ id: idOf(b.regel) }) : await regelFuer(b);
    const vor = (await ta.getRows({ beleg: b.id, status: "offen" })).length;
    await aufgabenAnlegen(b, art, stufe, regel || {});
    neu += (await ta.getRows({ beleg: b.id, status: "offen" })).length - vor;
  }
  return { neu, weg };
}
module.exports = { regelFuer, pruefen, entscheidungPruefen, entscheidungAusfuehren, bezahlt, freigeben, klaergruende, aufgabenAbgleichen, OFFEN, DATENFELDER };
