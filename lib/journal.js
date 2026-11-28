"use strict";
const { q } = require("./common/db");
const crypto = require("crypto");
const corr = () => crypto.randomUUID();
async function log(client, e) {
  await q(`INSERT INTO idk_journal(beleg_id,version_id,ereignis,vorher,nachher,akteur_id,systemquelle,vertretene_person,grund,korrelation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [e.beleg_id || null, e.version_id || null, e.ereignis, e.vorher || null, e.nachher || null, e.akteur_id || null, e.akteur_id ? null : e.systemquelle || "system", e.vertretene_person || null, e.grund || null, e.korrelation || corr()], client);
}
module.exports = { log, corr };
