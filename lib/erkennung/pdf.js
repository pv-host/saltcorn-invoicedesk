"use strict";
// PDF: eingebettete E-Rechnung (ZUGFeRD/Factur-X/XRechnung), Textschicht, Seitenrendering fuer OCR
let pdfjs = null;
const lib = async () => pdfjs || (pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"));
const XML_NAMES = /^(factur-x|zugferd-invoice|zugferd_invoice|xrechnung|order-x)\.xml$/i;

async function open(buf) {
  const { getDocument } = await lib();
  return getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0, stopAtErrors: false }).promise;
}
async function analyse(buf, { maxPages = 30 } = {}) {
  const doc = await open(buf);
  try {
    let attachments = [];
    try {
      const att = (await doc.getAttachments()) || {};
      attachments = Object.values(att).map((a) => ({ name: a.filename, content: Buffer.from(a.content) }));
    } catch (_) {}
    const embedded = attachments.find((a) => XML_NAMES.test(a.name)) || attachments.find((a) => /\.xml$/i.test(a.name) && /CrossIndustryInvoice|<(\w+:)?Invoice\b/.test(a.content.toString("utf8", 0, 5000)));
    const pages = [];
    const n = Math.min(doc.numPages, maxPages);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = "", out = [];
      for (const it of tc.items) { line += it.str; if (it.hasEOL) { out.push(line); line = ""; } else if (it.str && !/\s$/.test(it.str)) line += " "; }
      if (line) out.push(line);
      pages.push(out.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"));
      page.cleanup();
    }
    return { numPages: doc.numPages, text: pages.join("\n\f\n"), pageTexts: pages, embedded, attachments };
  } finally { await doc.destroy(); }
}
// Seiten als PNG rendern (fuer Scans)
async function renderPages(buf, { maxPages = 3, dpi = 250 } = {}) {
  const doc = await open(buf);
  const out = [];
  try {
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: dpi / 72 });
      const cf = doc.canvasFactory;
      const { canvas, context } = cf.create(Math.ceil(vp.width), Math.ceil(vp.height));
      context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport: vp }).promise;
      out.push(canvas.toBuffer("image/png"));
      cf.destroy({ canvas, context });
      page.cleanup();
    }
  } finally { await doc.destroy(); }
  return out;
}
module.exports = { analyse, renderPages };
