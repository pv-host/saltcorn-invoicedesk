"use strict";
// saltcorn-invoicedesk – Digitale Rechnungspruefung und -freigabe
const { detached } = require("./lib/common/db");
const { ensureSchema } = require("./lib/schema");
const ui = require("./lib/ui");
const imap = require("./lib/imap");
const jobs = require("./lib/jobs");

module.exports = {
  sc_plugin_api_version: 1,
  plugin_name: "saltcorn-invoicedesk",
  onLoad: async () => { await ensureSchema(); },
  routes: ui.routes,
  actions: {
    invoicedesk_imap_abruf: { description: "InvoiceDesk: alle aktiven IMAP-Kanäle abrufen", configFields: [], run: async () => detached(async () => { await ensureSchema(); return { json: await imap.fetchAll() }; }) },
    invoicedesk_wartung: { description: "InvoiceDesk: offene Eingänge verarbeiten, Zahlungsanweisungen übergeben, Status/Ablage abgleichen", configFields: [], run: async () => detached(async () => { await ensureSchema(); return { json: await jobs.wartung() }; }) },
  },
};
