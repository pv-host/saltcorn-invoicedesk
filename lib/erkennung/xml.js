"use strict";
// XRechnung / EN 16931: UBL (Invoice, CreditNote) und UN/CEFACT CII (auch ZUGFeRD/Factur-X)
const { XMLParser } = require("fast-xml-parser");
const ARR = new Set(["InvoiceLine", "CreditNoteLine", "IncludedSupplyChainTradeLineItem", "TaxSubtotal", "ApplicableTradeTax", "PaymentMeans",
  "SpecifiedTradeSettlementPaymentMeans", "PaymentTerms", "SpecifiedTradePaymentTerms", "IncludedNote", "Note", "AdditionalDocumentReference", "SpecifiedTaxRegistration", "PartyTaxScheme", "AllowanceCharge", "SpecifiedTradeAllowanceCharge"]);
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, trimValues: true,
  processEntities: false, isArray: (name) => ARR.has(name) });
const t = (v) => { if (v == null) return null; if (Array.isArray(v)) return t(v[0]); if (typeof v === "object") return v["#text"] != null ? String(v["#text"]).trim() : null; return String(v).trim() || null; };
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const g = (o, ...p) => { let c = o; for (const k of p) { if (c == null) return null; c = Array.isArray(c) ? c[0] : c; c = c[k]; } return c; };
const ubDate = (s) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
const ciiDate = (v) => { const s = t(v); if (!s) return null; const m = s.match(/^(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : ubDate(s); };
const TYPE = (code) => (["381", "396", "532"].includes(String(code)) ? "Gutschrift" : ["384", "385"].includes(String(code)) ? "Korrektur" : "Rechnung");
// UNTDID 4461: 30/31/42/58 Ueberweisung, 49/59 Lastschrift, 48/54/55 Karte, 10 bar, 97 Verrechnung
const ZART = (code) => { const c = String(code || ""); if (["49", "59"].includes(c)) return "Lastschrift"; if (["10", "48", "54", "55"].includes(c)) return "bereits bezahlt"; if (c === "97") return "Verrechnung"; return "Überweisung"; };

function looksLikeInvoiceXml(buf) {
  const head = buf.subarray(0, 4000).toString("utf8");
  return /<(\w+:)?(Invoice|CreditNote|CrossIndustryInvoice)\b/.test(head) || /CrossIndustryInvoice|urn:oasis:names:specification:ubl/.test(buf.toString("utf8", 0, Math.min(buf.length, 20000)));
}
function parse(buf) {
  const s = buf.toString("utf8").replace(/^\uFEFF/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new Error("XML mit DOCTYPE/ENTITY wird aus Sicherheitsgründen abgewiesen");
  const doc = parser.parse(s);
  if (doc.Invoice || doc.CreditNote) return ubl(doc.Invoice || doc.CreditNote, !!doc.CreditNote);
  if (doc.CrossIndustryInvoice) return cii(doc.CrossIndustryInvoice);
  throw new Error("Kein bekanntes E-Rechnungsformat (UBL/CII)");
}
function ublParty(p) {
  if (!p) return {};
  const pt = arr(g(p, "PartyTaxScheme"));
  const vat = pt.map((x) => t(g(x, "CompanyID"))).find((x) => x && /^[A-Z]{2}/.test(x)) || null;
  const addr = g(p, "PostalAddress");
  return { name: t(g(p, "PartyLegalEntity", "RegistrationName")) || t(g(p, "PartyName", "Name")), ust_id: vat, steuernr: pt.map((x) => t(g(x, "CompanyID"))).find((x) => x && x !== vat) || null,
    email: t(g(p, "Contact", "ElectronicMail")) || t(g(p, "EndpointID")),
    anschrift: addr ? [t(g(addr, "StreetName")), [t(g(addr, "PostalZone")), t(g(addr, "CityName"))].filter(Boolean).join(" "), t(g(addr, "Country", "IdentificationCode"))].filter(Boolean).join(", ") : null };
}
function ubl(d, isCredit) {
  const typ = t(isCredit ? d.CreditNoteTypeCode : d.InvoiceTypeCode) || (isCredit ? "381" : "380");
  const lmt = d.LegalMonetaryTotal || {};
  const pm = arr(d.PaymentMeans)[0] || {};
  const lines = arr(isCredit ? d.CreditNoteLine : d.InvoiceLine).map((l, i) => ({
    pos_nr: t(l.ID) || String(i + 1), leistung: t(g(l, "Item", "Name")) || t(g(l, "Item", "Description")) || "", menge: t(isCredit ? l.CreditedQuantity : l.InvoicedQuantity),
    einheit: g(isCredit ? l.CreditedQuantity : l.InvoicedQuantity, "@unitCode") || null, einzelpreis: t(g(l, "Price", "PriceAmount")), netto: t(l.LineExtensionAmount),
    steuer_code: t(g(l, "Item", "ClassifiedTaxCategory", "ID")), steuer_satz: t(g(l, "Item", "ClassifiedTaxCategory", "Percent")) }));
  const taxTotal = arr(d.TaxTotal).map((x) => t(x.TaxAmount)).find(Boolean);
  return {
    format: "XRechnung-UBL", profil: t(d.CustomizationID), typcode: typ, belegart: TYPE(typ), rechnungsnr: t(d.ID), belegdatum: ubDate(t(d.IssueDate)),
    faellig_am: ubDate(t(d.DueDate)) || ubDate(t(g(pm, "PaymentDueDate"))), waehrung: t(d.DocumentCurrencyCode) || "EUR", leitweg_id: t(d.BuyerReference),
    netto: t(lmt.TaxExclusiveAmount) || t(lmt.LineExtensionAmount), steuer: taxTotal, brutto: t(lmt.TaxInclusiveAmount), zahlbetrag: t(lmt.PayableAmount),
    verkaeufer: ublParty(g(d, "AccountingSupplierParty", "Party")), kaeufer: ublParty(g(d, "AccountingCustomerParty", "Party")),
    zahlung: { code: t(pm.PaymentMeansCode), art: ZART(t(pm.PaymentMeansCode)), iban: t(g(pm, "PayeeFinancialAccount", "ID")), kontoinhaber: t(g(pm, "PayeeFinancialAccount", "Name")),
      bic: t(g(pm, "PayeeFinancialAccount", "FinancialInstitutionBranch", "ID")), verwendungszweck: t(pm.PaymentID), mandat: t(g(pm, "PaymentMandate", "ID")) },
    zahlungsbedingungen: arr(d.PaymentTerms).map((x) => t(x.Note)).filter(Boolean).join(" | ") || null,
    vorgaenger_nr: t(g(d, "BillingReference", "InvoiceDocumentReference", "ID")),
    positionen: lines,
  };
}
function ciiParty(p) {
  if (!p) return {};
  const regs = arr(p.SpecifiedTaxRegistration).map((r) => ({ id: t(r.ID), scheme: g(r.ID, "@schemeID") }));
  const a = p.PostalTradeAddress || {};
  return { name: t(p.Name), ust_id: (regs.find((r) => r.scheme === "VA") || {}).id || null, steuernr: (regs.find((r) => r.scheme === "FC") || {}).id || null,
    email: t(g(p, "URIUniversalCommunication", "URIID")) || t(g(p, "DefinedTradeContact", "EmailURIUniversalCommunication", "URIID")),
    anschrift: [t(a.LineOne), [t(a.PostcodeCode), t(a.CityName)].filter(Boolean).join(" "), t(a.CountryID)].filter(Boolean).join(", ") || null };
}
function cii(d) {
  const ex = d.ExchangedDocument || {}, tr = d.SupplyChainTradeTransaction || {};
  const ag = tr.ApplicableHeaderTradeAgreement || {}, st = tr.ApplicableHeaderTradeSettlement || {};
  const sum = st.SpecifiedTradeSettlementHeaderMonetarySummation || {};
  const pm = arr(st.SpecifiedTradeSettlementPaymentMeans)[0] || {};
  const terms = arr(st.SpecifiedTradePaymentTerms);
  const typ = t(ex.TypeCode) || "380";
  const profil = t(g(d, "ExchangedDocumentContext", "GuidelineSpecifiedDocumentContextParameter", "ID"));
  const taxTotal = arr(sum.TaxTotalAmount).map((x) => t(x)).find(Boolean);
  const lines = arr(tr.IncludedSupplyChainTradeLineItem).map((l, i) => {
    const prod = l.SpecifiedTradeProduct || {}, la = l.SpecifiedLineTradeAgreement || {}, ld = l.SpecifiedLineTradeDelivery || {}, ls = l.SpecifiedLineTradeSettlement || {};
    const tax = arr(ls.ApplicableTradeTax)[0] || {};
    return { pos_nr: t(g(l, "AssociatedDocumentLineDocument", "LineID")) || String(i + 1), leistung: t(prod.Name) || t(prod.Description) || "", menge: t(ld.BilledQuantity), einheit: g(ld.BilledQuantity, "@unitCode") || null,
      einzelpreis: t(g(la, "NetPriceProductTradePrice", "ChargeAmount")), netto: t(g(ls, "SpecifiedTradeSettlementLineMonetarySummation", "LineTotalAmount")),
      steuer_code: t(tax.CategoryCode), steuer_satz: t(tax.RateApplicablePercent) };
  });
  return {
    format: /zugferd|factur-x|urn:cen.eu:en16931:2017#compliant#urn:factur-x/i.test(profil || "") && !/xrechnung/i.test(profil || "") ? "ZUGFeRD-XML" : "XRechnung-CII",
    profil, typcode: typ, belegart: TYPE(typ), rechnungsnr: t(ex.ID), belegdatum: ciiDate(g(ex, "IssueDateTime", "DateTimeString")),
    faellig_am: terms.map((x) => ciiDate(g(x, "DueDateDateTime", "DateTimeString"))).find(Boolean) || null, waehrung: t(st.InvoiceCurrencyCode) || "EUR", leitweg_id: t(ag.BuyerReference),
    netto: t(sum.TaxBasisTotalAmount) || t(sum.LineTotalAmount), steuer: taxTotal, brutto: t(sum.GrandTotalAmount), zahlbetrag: t(sum.DuePayableAmount),
    verkaeufer: ciiParty(ag.SellerTradeParty), kaeufer: ciiParty(ag.BuyerTradeParty),
    zahlung: { code: t(pm.TypeCode), art: ZART(t(pm.TypeCode)), iban: t(g(pm, "PayeePartyCreditorFinancialAccount", "IBANID")), kontoinhaber: t(g(pm, "PayeePartyCreditorFinancialAccount", "AccountName")),
      bic: t(g(pm, "PayeeSpecifiedCreditorFinancialInstitution", "BICID")), verwendungszweck: t(st.PaymentReference), mandat: terms.map((x) => t(x.DirectDebitMandateID)).find(Boolean) || null },
    zahlungsbedingungen: terms.map((x) => t(x.Description)).filter(Boolean).join(" | ") || null,
    vorgaenger_nr: t(g(st, "InvoiceReferencedDocument", "IssuerAssignedID")),
    positionen: lines,
  };
}
// Lesefassung als einfache HTML-Tabelle
module.exports = { parse, looksLikeInvoiceXml };
