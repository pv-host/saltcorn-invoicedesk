"use strict";
// Texterkennung fuer Scans (tesseract.js, deutsch), ein wiederverwendeter Worker
const path = require("path");
const os = require("os");
let workerP = null, idleTimer = null;
async function worker() {
  if (!workerP) {
    workerP = (async () => {
      const { createWorker } = require("tesseract.js");
      const langPath = path.join(path.dirname(require.resolve("@tesseract.js-data/deu/package.json")), "4.0.0_best_int");
      return createWorker("deu", 1, { langPath, cachePath: path.join(os.tmpdir(), "ivd-tesseract"), gzip: true, logger: () => {} });
    })();
  }
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => { const w = workerP; workerP = null; try { (await w).terminate(); } catch (_) {} }, 5 * 60 * 1000);
  idleTimer.unref && idleTimer.unref();
  return workerP;
}
async function recognize(images) {
  const w = await worker();
  const texts = []; let conf = [];
  for (const img of images) {
    const r = await w.recognize(img);
    texts.push(r.data.text || ""); conf.push(r.data.confidence || 0);
  }
  return { text: texts.join("\n\f\n"), confidence: conf.length ? Math.round(conf.reduce((a, b) => a + b, 0) / conf.length) : 0 };
}
module.exports = { recognize };
