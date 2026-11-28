"use strict";
// IMAP-Abruf je Kanal (eigene Postfaecher je Firma oder Sammelpostfach). Postfach wird nur gelesen;
// optional werden verarbeitete Nachrichten in einen Zielordner verschoben.
const { ImapFlow } = require("imapflow");
const { simpleParser } = require("mailparser");
const { q, one } = require("./common/db");
const { decrypt } = require("./common/crypto");
const intake = require("./intake");

const SKIP = /\.(p7s|p7m|asc|sig|vcf|ics)$/i;
function client(k) {
  return new ImapFlow({ host: k.imap_host, port: Number(k.imap_port) || 993, secure: k.imap_tls !== false, tls: { rejectUnauthorized: k.imap_tls_pruefen !== false, minVersion: "TLSv1.2" },
    auth: { user: k.imap_user, pass: decrypt(k.imap_secret) || "" }, logger: false, socketTimeout: 120000, greetingTimeout: 15000 });
}
async function test(k) {
  const c = client(k); await c.connect();
  try { const st = await c.status(k.ordner || "INBOX", { messages: true, uidValidity: true, uidNext: true }); return st; } finally { await c.logout().catch(() => {}); }
}
function addressesOf(mail, raw) {
  const out = [];
  const add = (a) => { if (!a) return; for (const v of a.value || []) if (v.address) out.push(v.address); };
  add(mail.to); add(mail.cc);
  for (const h of ["delivered-to", "x-original-to", "envelope-to"]) { const v = mail.headers.get(h); if (v) [].concat(v).forEach((x) => out.push(String(x.text || x.value || x).replace(/[<>]/g, "").trim())); }
  return out;
}
async function fetchKanal(k, { limit = 50 } = {}) {
  const lock = await one("SELECT pg_try_advisory_lock(4711200, $1) AS ok", [k.id]);
  if (!lock.ok) return { skipped: "läuft bereits" };
  const c = client(k); let n = 0, errors = [];
  try {
    await c.connect();
    const box = k.ordner || "INBOX";
    const mb = await c.mailboxOpen(box);
    const uv = String(mb.uidValidity);
    let from = k.letzte_uidvalidity === uv && k.letzte_uid ? Number(k.letzte_uid) + 1 : 1;
    const search = { uid: `${from}:*` };
    if (from === 1 && k.abruf_ab) search.since = new Date(k.abruf_ab);
    const uids = (await c.search(search, { uid: true })).filter((u) => u >= from).sort((a, b) => a - b).slice(0, limit);
    let lastOk = from - 1;
    for (const uid of uids) {
      const msg = await c.fetchOne(String(uid), { source: true, internalDate: true, envelope: true }, { uid: true });
      if (!msg) continue;
      try {
        const mail = await simpleParser(msg.source, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
        let files = (mail.attachments || []).filter((a) => !SKIP.test(a.filename || "") && !/pkcs7-signature/.test(a.contentType || "") && !(a.contentDisposition === "inline" && /^image\//.test(a.contentType) && a.size < 50000))
          .map((a, i) => ({ teil_key: a.partId || a.checksum || String(i + 1), name: a.filename || `anhang-${i + 1}`, mime: a.contentType, buffer: a.content }));
        // Ohne verwertbaren Anhang: Nachricht selbst als Original sichern (Rechnung im Mailtext)
        if (!files.length) files = [{ teil_key: "eml", name: `${(mail.subject || "nachricht").slice(0, 60)}.eml`, mime: "message/rfc822", buffer: msg.source }];
        const import_key = `imap:${k.kanal_key}:${box}:${uv}:${uid}`;
        const r = await intake.sichern({ kanal: k, import_key, files, meta: { uidvalidity: uv, uid: String(uid), message_id: mail.messageId, empfangen_am: msg.internalDate || mail.date || new Date(),
          absender: mail.from && mail.from.value[0] ? mail.from.value[0].address : null, betreff: mail.subject, adressen: addressesOf(mail) } });
        if (r.neu) { try { await intake.verarbeiten(r.eingang.id); } catch (e) { errors.push(`UID ${uid}: ${e.message}`); } }
        lastOk = uid; n++;
        if (k.ziel_ordner) { try { await c.messageMove(String(uid), k.ziel_ordner, { uid: true }); } catch (e) { errors.push(`Verschieben UID ${uid}: ${e.message}`); } }
      } catch (e) { errors.push(`UID ${uid}: ${e.message}`); break; } // Sicherung fehlgeschlagen: Abrufmarke nicht weitersetzen
      await q("UPDATE idk_kanal SET letzte_uidvalidity=$2, letzte_uid=$3 WHERE id=$1", [k.id, uv, lastOk]);
    }
    await q("UPDATE idk_kanal SET letzter_abgleich=now(), letzte_uidvalidity=$2, letzter_fehler=$3 WHERE id=$1", [k.id, uv, errors.join("; ") || null]);
    return { neu: n, fehler: errors };
  } catch (e) {
    await q("UPDATE idk_kanal SET letzter_abgleich=now(), letzter_fehler=$2 WHERE id=$1", [k.id, e.message]);
    return { neu: n, fehler: [e.message] };
  } finally { await c.logout().catch(() => {}); await q("SELECT pg_advisory_unlock(4711200, $1)", [k.id]); }
}
async function fetchAll() {
  const ks = await q("SELECT * FROM idk_kanal WHERE typ='IMAP' AND aktiv ORDER BY id");
  const res = {};
  for (const k of ks) res[k.kanal_key] = await fetchKanal(k);
  return res;
}
module.exports = { fetchKanal, fetchAll, test };
