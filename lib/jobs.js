"use strict";
const { q } = require("./common/db");
const intake = require("./intake");
const outbox = require("./outbox");
const W = require("./workflow");
async function wartung() {
  const r = { verarbeitet: 0, uebergeben: 0, status: 0, ablage: 0, fehler: [] };
  try { r.verarbeitet = (await intake.verarbeiteOffene()).length; } catch (e) { r.fehler.push(e.message); }
  try { r.uebergeben = await outbox.deliverPending(); } catch (e) { r.fehler.push(e.message); }
  try { r.status = await outbox.pollStatus(); } catch (e) { r.fehler.push(e.message); }
  const ab = await q("SELECT id FROM idk_beleg WHERE (archiv_zustand IN ('staging','fehler') AND pruefstatus IN ('freigegeben','abgelehnt','ausgeglichen')) OR (archiv_zustand='offen' AND pruefstatus='ausgeglichen') LIMIT 50");
  for (const b of ab) { try { await W.syncArchive(b.id); r.ablage++; } catch (e) { r.fehler.push(`Ablage ${b.id}: ${e.message}`); } }
  return r;
}
module.exports = { wartung };
