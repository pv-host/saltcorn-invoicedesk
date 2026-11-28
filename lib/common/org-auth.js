"use strict";
// Firmenbezogene Rechte. Saltcorn-Rolle "admin" (role_id 1) verwaltet Stammdaten
// und Rechte, erhaelt aber keine fachlichen Firmenrechte automatisch.
const { q } = require("./db");
const RECHTE = ["eingang", "sachpruefung", "freigabe", "zahlungslauf", "zahlungsprofil_admin", "stammdaten", "revision"];
const RECHT_LABEL = { eingang: "Eingang", sachpruefung: "Sachprüfung", freigabe: "Freigabe", zahlungslauf: "Zahlungslauf", zahlungsprofil_admin: "Zahlungsprofil-Admin", stammdaten: "Stammdaten", revision: "Revision (lesend)", zentraler_eingang: "Zentraler Eingang (instanzweit)" };
const ZAHLUNGSRECHTE = ["freigabe", "zahlungslauf", "zahlungsprofil_admin"];
const isAdmin = (user) => !!user && user.role_id === 1;

async function activeRights(userId, client) {
  if (!userId) return [];
  return q(`SELECT r.*, f.firma_key, f.name AS firma_name FROM org_firmenrecht r LEFT JOIN org_firma f ON f.id=r.firma_id
            WHERE r.user_id=$1 AND r.gueltig_ab<=now() AND (r.gueltig_bis IS NULL OR r.gueltig_bis>now())
              AND (r.firma_id IS NULL OR f.aktiv)`, [userId], client);
}
class Ctx {
  constructor(user, rights) { this.user = user; this.uid = user && user.id; this.rights = rights; }
  firms(...rechte) { return [...new Set(this.rights.filter((r) => r.firma_id && rechte.includes(r.recht)).map((r) => r.firma_id))]; }
  has(firmaId, ...rechte) { return this.rights.some((r) => r.firma_id === Number(firmaId) && rechte.includes(r.recht)); }
  // Liefert das verwendete Recht (fuer Vertretungsnachweis); eigenes Recht hat Vorrang
  right(firmaId, recht) {
    const rs = this.rights.filter((r) => r.firma_id === Number(firmaId) && r.recht === recht);
    return rs.find((r) => !r.vertretung_fuer) || rs[0] || null;
  }
  get zentral() { return this.rights.some((r) => r.recht === "zentraler_eingang"); }
  get admin() { return isAdmin(this.user); }
  get any() { return this.rights.length > 0 || this.admin; }
}
async function ctxOf(req, client) {
  const user = req.user && req.user.id ? req.user : null;
  return new Ctx(user, await activeRights(user && user.id, client));
}
module.exports = { RECHTE, RECHT_LABEL, ZAHLUNGSRECHTE, isAdmin, activeRights, ctxOf, Ctx };
