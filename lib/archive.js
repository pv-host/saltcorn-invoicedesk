"use strict";
// SMB-Ablage (SMB 3.x, Signierung/Verschluesselung) ueber smb3-client.
const path = require("path").posix;
const settings = require("./settings");
const { decrypt, sha256 } = require("./common/crypto");

let mod = null;
const smbMod = async () => mod || (mod = await import("smb3-client"));

function sanitize(s, max = 40) {
  return String(s == null ? "" : s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue")
    .replace(/[^A-Za-z0-9.\-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, max) || "x";
}
const ymd = (d) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(d ? new Date(d) : new Date());

async function withClient(fn, cfgOverride) {
  const cfg = cfgOverride || (await settings.get("smb"));
  if (!cfg.host || !cfg.share || !cfg.user) throw new Error("SMB-Ablage ist nicht konfiguriert");
  const { Client } = await smbMod();
  const c = new Client({ host: cfg.host, port: Number(cfg.port) || 445, domain: cfg.domain || "", username: cfg.user,
    password: cfg.secret ? decrypt(cfg.secret) : cfg.password || "", signing: cfg.signing || "required", encryption: cfg.encryption || "required", connectTimeout: 10000, requestTimeout: 60000 });
  await c.connect();
  try { return await fn(c, cfg); } finally { try { await c.close(); } catch (_) {} }
}
const full = (cfg, rel) => [cfg.share, cfg.basis, rel].filter(Boolean).join("/").replace(/\/+/g, "/");

async function mkdirp(c, dir) {
  const parts = dir.split("/");
  let cur = parts.shift();
  for (const p of parts) {
    cur += "/" + p;
    try { await c.mkdir(cur); } catch (e) { if (e.code !== "EEXIST") throw e; }
  }
}
async function exists(c, p) { try { await c.stat(p); return true; } catch (e) { if (e.code === "ENOENT") return false; throw e; } }
// Freien Zielnamen finden: gleicher Inhalt => vorhandene Datei uebernehmen
async function freeName(c, target, hash) {
  const ext = path.extname(target), base = target.slice(0, target.length - ext.length);
  for (let i = 1; i < 100; i++) {
    const cand = i === 1 ? target : `${base}_${i}${ext}`;
    if (!(await exists(c, cand))) return { path: cand, existing: false };
    if (hash && sha256(await c.readFile(cand)) === hash) return { path: cand, existing: true };
  }
  throw new Error("Kein freier Dateiname: " + target);
}
// Datei schreiben (ueber temporaeren Namen), Inhalt per Hash pruefen
async function put(rel, buf) {
  const hash = sha256(buf);
  return withClient(async (c, cfg) => {
    const target = full(cfg, rel);
    await mkdirp(c, path.dirname(target));
    const fn = await freeName(c, target, hash);
    if (!fn.existing) {
      const tmp = path.join(path.dirname(target), `.ivd-tmp-${process.pid}-${Date.now()}`);
      await c.writeFile(tmp, buf);
      await c.rename(tmp, fn.path);
      if (sha256(await c.readFile(fn.path)) !== hash) throw new Error("Prüfsumme nach Ablage abweichend: " + fn.path);
    }
    return { ref: fn.path.slice(full(cfg, "").length + 1), hash };
  });
}
async function get(rel) { return withClient(async (c, cfg) => c.readFile(full(cfg, rel))); }
// Verschieben innerhalb der Freigabe; Ziel wird nicht ueberschrieben
async function move(fromRel, toRel, expectHash) {
  return withClient(async (c, cfg) => {
    const from = full(cfg, fromRel), target = full(cfg, toRel);
    if (from === target) return { ref: fromRel };
    await mkdirp(c, path.dirname(target));
    if (!(await exists(c, from))) {
      // Wiederanlauf: bereits verschoben?
      const fn = await freeName(c, target, expectHash);
      if (fn.existing) return { ref: fn.path.slice(full(cfg, "").length + 1) };
      throw new Error("Quelldatei fehlt in der Ablage: " + fromRel);
    }
    const fn = await freeName(c, target, expectHash);
    if (fn.existing) { await c.rm(from); return { ref: fn.path.slice(full(cfg, "").length + 1) }; }
    await c.rename(from, fn.path);
    if (expectHash && sha256(await c.readFile(fn.path)) !== expectHash) throw new Error("Prüfsumme nach Verschieben abweichend: " + fn.path);
    return { ref: fn.path.slice(full(cfg, "").length + 1) };
  });
}
async function test(cfg) {
  return withClient(async (c, cf) => {
    const dir = full(cf, "");
    await mkdirp(c, dir + "/_Test");
    const p = `${dir}/_Test/verbindungstest-${Date.now()}.txt`;
    await c.writeFile(p, Buffer.from("saltcorn-invoicedesk Verbindungstest"));
    const ok = (await c.readFile(p)).toString().includes("Verbindungstest");
    await c.rm(p);
    return ok;
  }, cfg);
}
module.exports = { put, get, move, test, sanitize, ymd };
