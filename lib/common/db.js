"use strict";
// Gemeinsame DB-Hilfen (identisch in saltcorn-invoicedesk und saltcorn-hibiscus)
let _db = null;
const sdb = () => _db || (_db = require("@saltcorn/data/db"));

// Saltcorn registriert fuer DATE einen eigenen Parser (PlainDate). Die Plugins arbeiten
// durchgaengig mit ISO-Datumsstrings "YYYY-MM-DD"; daher werden solche Werte normalisiert.
const isPlainDate = (v) => v && typeof v === "object" && !(v instanceof Date) && !Buffer.isBuffer(v) && v.constructor && v.constructor.name === "PlainDate";
function norm(rows) {
  for (const r of rows) for (const k of Object.keys(r)) if (isPlainDate(r[k])) { const s = r[k].toISOString(); r[k] = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; }
  return rows;
}
async function q(sql, params = [], client) {
  const r = await (client || sdb()).query(sql, params);
  return norm(r.rows || []);
}
async function one(sql, params = [], client) {
  const rows = await q(sql, params, client);
  return rows[0] || null;
}
async function tx(fn) {
  const client = await sdb().getClient();
  try {
    await client.query("BEGIN");
    const res = await fn(client);
    await client.query("COMMIT");
    return res;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch (_) {}
    throw e;
  } finally {
    client.release();
  }
}
// Saltcorn fuehrt geplante Trigger innerhalb von db.withTransaction aus (Request-Kontext-Client).
// Die Plugin-Jobs arbeiten mit eigenen, kurzen Transaktionen und Netzwerkzugriffen (IMAP, SMB, RPC);
// daher wird der Kontext-Client fuer die Dauer des Jobs ausgeblendet, damit alle Abfragen
// committete Daten sehen und keine lange Saltcorn-Transaktion offen bleibt.
async function detached(fn) {
  const d = sdb();
  const rc = typeof d.getRequestContext === "function" ? d.getRequestContext() : null;
  const saved = rc ? rc.client : null;
  if (rc && saved) rc.client = null;
  try { return await fn(); } finally { if (rc && saved) rc.client = saved; }
}
module.exports = { q, one, tx, sdb, detached };
