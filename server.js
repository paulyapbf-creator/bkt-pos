'use strict';

const BUILD_VERSION = '1.2.31-build.20260712';

require('dotenv').config();

// Use Google DNS so MongoDB SRV lookups work on restrictive networks
const dns = require('dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const express   = require('express');
const http      = require('http');
const WebSocket = require('ws');
const cors      = require('cors');
const path      = require('path');

const PORT = process.env.PORT || 3000;
const app    = express();
const server = http.createServer(app);
const wss    = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Build version — registered first, no middleware can block this
app.get('/api/version', (req, res) => res.json({ version: BUILD_VERSION, ts: Date.now() }));

// ─── App Update endpoints (no auth — device must reach server over TCP/IP) ────
const UPDATES_DIR = path.join(__dirname, 'updates');
const APK_FILE    = path.join(UPDATES_DIR, 'app-release.apk');
const APK_INFO    = path.join(UPDATES_DIR, 'version.json');

app.get('/api/app-update/info', (req, res) => {
  const fs = require('fs');
  try {
    if (!fs.existsSync(APK_FILE)) return res.json({ available: false });
    const stat = fs.statSync(APK_FILE);
    let ver = {};
    try { ver = JSON.parse(fs.readFileSync(APK_INFO, 'utf8')); } catch {}
    res.json({
      available:  true,
      version:    ver.version  || 'unknown',
      notes:      ver.notes    || '',
      size:       stat.size,
      filename:   'bkthouse-pos.apk',
      updatedAt:  stat.mtime,
    });
  } catch (e) {
    res.status(500).json({ error: 'Failed to read update info' });
  }
});

app.get('/api/app-update/apk', (req, res) => {
  const fs = require('fs');
  if (!fs.existsSync(APK_FILE)) return res.status(404).json({ error: 'No APK available' });
  const stat = fs.statSync(APK_FILE);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="bkthouse-pos.apk"');
  res.setHeader('Content-Length', stat.size);
  fs.createReadStream(APK_FILE).pipe(res);
});

// Simple update page — open in any Android browser to download APK
app.get('/update', (req, res) => {
  const fs = require('fs');
  let ver = {}; let sizeMb = '?';
  try { ver = JSON.parse(fs.readFileSync(APK_INFO, 'utf8')); } catch {}
  try { sizeMb = (fs.statSync(APK_FILE).size / 1024 / 1024).toFixed(1); } catch {}
  res.setHeader('Content-Type', 'text/html');
  res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BKT POS Update</title>
<style>body{font-family:sans-serif;background:#1a1a2e;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;}
.card{background:#16213e;border-radius:16px;padding:32px 24px;max-width:360px;width:90%;text-align:center;}
h2{margin:0 0 8px;font-size:22px;}
.ver{color:#aaa;font-size:14px;margin-bottom:8px;}
.notes{font-size:13px;color:#ccc;margin-bottom:24px;line-height:1.5;}
a.btn{display:block;background:#27ae60;color:#fff;text-decoration:none;border-radius:10px;padding:16px;font-size:17px;font-weight:700;}
.sub{color:#aaa;font-size:12px;margin-top:10px;}
.size{color:#888;font-size:12px;margin-top:6px;}</style></head>
<body><div class="card">
<h2>📲 BKT POS Update</h2>
<div class="ver">v${ver.version || 'unknown'}</div>
<div class="notes">${ver.notes || ''}</div>
<a class="btn" href="/api/app-update/apk">⬇ Download (${sizeMb} MB)</a>
<div class="sub">Works on both phone and tablet</div>
<div class="size">Tap Download, then install from notification</div>
</div></body></html>`);
});


const LOGS_DIR = path.join(UPDATES_DIR, "logs");
app.post("/api/diagnostic-log", (req, res) => {
  const fs = require("fs");
  try {
    if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(LOGS_DIR, "diagnostic_" + ts + ".txt");
    let body = "";
    req.on("data", chunk => { body += chunk.toString(); });
    req.on("end", () => {
      fs.writeFileSync(file, body, "utf8");
      console.log("[diagnostic-log] saved:", file);
      res.json({ ok: true, file: path.basename(file) });
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/diagnostic-logs", (req, res) => {
  const fs = require("fs");
  if (!fs.existsSync(LOGS_DIR)) return res.json([]);
  const files = fs.readdirSync(LOGS_DIR)
    .filter(f => f.endsWith(".txt"))
    .sort().reverse()
    .map(f => { const s = fs.statSync(path.join(LOGS_DIR, f)); return { name: f, size: s.size, mtime: s.mtime }; });
  res.json(files);
});

app.get("/api/diagnostic-logs/:file", (req, res) => {
  const fs = require("fs");
  const file = path.join(LOGS_DIR, path.basename(req.params.file));
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Not found" });
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.send(fs.readFileSync(file, "utf8"));
});

app.delete("/api/diagnostic-logs/:file", (req, res) => {
  const fs = require("fs");
  const file = path.join(LOGS_DIR, path.basename(req.params.file));
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Not found" });
  fs.unlinkSync(file);
  res.json({ ok: true });
});

// ─── Admin routes (served independently, before tenant blocking) ─────────────
app.get('/admin', (req, res) => res.sendFile(path.join(posPath, 'admin.html')));
app.get('/admin.html', (req, res) => res.sendFile(path.join(posPath, 'admin.html')));
app.get('/admin.js', (req, res) => res.sendFile(path.join(posPath, 'admin.js')));

// ─── SaaS: Block disabled/missing tenants from accessing POS pages ───────────
const BLOCKED_PAGE = (title, msg) => `<!DOCTYPE html><html><body style="background:#0f0f1a;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;"><div style="text-align:center;"><h1>${title}</h1><p style="color:#aaa;">${msg}</p></div></body></html>`;

app.use(async (req, res, next) => {
  if (!isSaasMode) return next();
  // Allow API calls through (tenant middleware handles those separately)
  if (req.path.startsWith('/api/')) return next();

  // Only gate HTML pages — let static assets (.js, .css, images, fonts) through
  const ext = req.path.split('.').pop().toLowerCase();
  const isPage = req.path === '/' || ['html', 'htm'].includes(ext);
  if (!isPage) return next();

  // URL param takes priority over cookie (cookie may be stale from a disabled tenant)
  const qs = new URLSearchParams(req.url.split('?')[1] || '');
  const slug = qs.get('store') || qs.get('tenant') || parseCookie(req.headers.cookie, 'bkt_tenant');

  if (!slug) {
    return res.status(403).send(BLOCKED_PAGE('Store Not Found', 'Please use the link provided by your administrator to access the POS.'));
  }

  const tenant = await saasDb?.collection('tenants').findOne({ slug });
  if (!tenant) {
    return res.status(404).send(BLOCKED_PAGE('Store Not Found', 'This store does not exist. Please check your link.'));
  }
  if (tenant.status === 'disabled') {
    return res.status(403).send(BLOCKED_PAGE('Access Disabled', 'This store has been disabled. Please contact the administrator.'));
  }

  // Set/refresh tenant cookie so subsequent page navigations work without ?store=
  const currentCookie = parseCookie(req.headers.cookie, 'bkt_tenant');
  if (currentCookie !== slug) {
    res.setHeader('Set-Cookie', `bkt_tenant=${slug}; Path=/; SameSite=Strict; Max-Age=86400`);
  }

  // Detect Android app via user agent and serve HTML with native-app class injected
  const ua = req.headers['user-agent'] || '';
  const appMode = ua.includes('BKT-POS-App') || qs.get('app') === '1';
  console.log(`[app-detect] appMode=${appMode} path=${req.path} ua=${ua.substring(0,30)}`);
  if (appMode) {
    const htmlFile = req.path === '/' ? 'index.html' : req.path.replace(/^\//, '');
    const htmlPath = path.join(posPath, htmlFile);
    try {
      let html = require('fs').readFileSync(htmlPath, 'utf8');
      html = html.replace('<html lang="en">', '<html lang="en" class="native-app">');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.send(html);
    } catch (e) { console.error('[app-detect] Error:', e.message); }
  }

  next();
});

// No-cache headers for HTML pages so browser always gets latest version
app.use((req, res, next) => {
  const ext = req.path.split('.').pop().toLowerCase();
  if (req.path === '/' || ['html', 'htm'].includes(ext)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

// Disable caching for ALL static files so app always gets latest JS/CSS
const staticOpts = { maxAge: 0, etag: false, lastModified: false, setHeaders: (res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}};
app.use('/kds', express.static(path.join(__dirname, 'public'), staticOpts));
// Serve POS files — supports both local dev layout (../pos) and single-repo layout (./pos)
const { existsSync, readFileSync } = require('fs');
const posPath = existsSync(path.join(__dirname, 'pos'))
  ? path.join(__dirname, 'pos')
  : path.join(__dirname, '..', 'pos');

app.use(express.static(posPath, staticOpts));
app.get('/api/version', (req, res) => res.json({ version: BUILD_VERSION }));
app.get('/dashboard', (req, res) => res.redirect('/dashboard.html'));

// ─── SaaS multi-tenant ───────────────────────────────────────────────────────
const isSaasMode = process.env.SAAS_MODE === 'true';
let saasClient = null;  // shared MongoClient for all tenants
let saasDb = null;      // the 'saas' registry database
const tenantStores = new Map(); // slug -> store object

function parseCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.split(';').find(c => c.trim().startsWith(name + '='));
  return match ? match.split('=')[1].trim() : null;
}

// ─── Storage layer ────────────────────────────────────────────────────────────
// File-based when no MONGODB_URI (local / Android).
// MongoDB when MONGODB_URI is set (cloud / Railway).

function createFileStore() {
  const fs        = require('fs');
  const DATA_FILE = path.join(__dirname, 'data.json');

  function load() {
    try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
    catch { return { activeBills: {}, orderHistory: [], kdsHistory: [], menuItems: [], settings: {} }; }
  }
  function save(data) { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }

  return {
    async getBill(table)       { return load().activeBills[table] || null; },
    async getAllBills()         { return load().activeBills; },
    async saveBill(t, bill)    { const d = load(); d.activeBills[t] = bill; save(d); },
    async deleteBill(t)        { const d = load(); delete d.activeBills[t]; save(d); },
    async getSettings()        { return load().settings || {}; },
    async saveSettings(s)      { const d = load(); d.settings = s; save(d); },
    async deleteSettings()     { const d = load(); d.settings = {}; save(d); },
    async getMenuItems()       { return load().menuItems || []; },
    async saveMenuItems(items) { const d = load(); d.menuItems = items; save(d); },
    async addOrderHistory(o)   {
      const d = load();
      d.orderHistory.unshift(o);
      if (d.orderHistory.length > 3000) d.orderHistory.length = 3000;
      save(d);
    },
    async getOrderHistory(from, to) {
      let hist = load().orderHistory || [];
      if (from) hist = hist.filter(o => o.timestamp >= from);
      if (to)   hist = hist.filter(o => o.timestamp <= to);
      return hist;
    },
    async deleteOrderHistory() { const d = load(); d.orderHistory = []; save(d); },
    async deleteOrderById(id)  { const d = load(); d.orderHistory = (d.orderHistory || []).filter(o => o.id !== id); save(d); },
    async updateOrderById(id, updates) { const d = load(); const i = (d.orderHistory || []).findIndex(o => o.id === id); if (i >= 0) { d.orderHistory[i] = { ...d.orderHistory[i], ...updates }; save(d); } },
    async addKdsHistory(e)     {
      const d = load();
      if (!d.kdsHistory) d.kdsHistory = [];
      d.kdsHistory.unshift(e);
      if (d.kdsHistory.length > 200) d.kdsHistory.length = 200;
      save(d);
    },
    async getKdsHistory()      { return load().kdsHistory || []; },
    async deleteKdsHistory()   { const d = load(); d.kdsHistory = []; save(d); },
    async getUsers()           { return load().users || []; },
    async saveUsers(users)     { const d = load(); d.users = users; save(d); },
    async connect()            { console.log('Using file-based storage (data.json)'); },
    close() {},
  };
}

function createMongoStore() {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(process.env.MONGODB_URI);
  let db;

  const col = name => db.collection(name);
  function strip(doc) { if (!doc) return null; const { _id, ...rest } = doc; return rest; }

  return {
    async connect() {
      await client.connect();
      db = client.db('pos');
      await col('orderHistory').createIndex({ timestamp: -1 });
      await col('kdsHistory').createIndex({ servedAt: -1 });
      console.log('MongoDB connected');
    },

    async getBill(table) {
      return strip(await col('bills').findOne({ _id: table }));
    },
    async getAllBills() {
      const docs = await col('bills').find({}).toArray();
      return Object.fromEntries(docs.map(d => [d._id, strip(d)]));
    },
    async saveBill(table, bill) {
      await col('bills').replaceOne({ _id: table }, { _id: table, ...bill }, { upsert: true });
    },
    async deleteBill(table)     { await col('bills').deleteOne({ _id: table }); },

    async getSettings() {
      return strip(await col('settings').findOne({ _id: 'main' })) || {};
    },
    async saveSettings(s) {
      await col('settings').replaceOne({ _id: 'main' }, { _id: 'main', ...s }, { upsert: true });
    },
    async deleteSettings() { await col('settings').deleteOne({ _id: 'main' }); },

    async getMenuItems() {
      const doc = await col('settings').findOne({ _id: 'menu' });
      return doc ? doc.items : [];
    },
    async saveMenuItems(items) {
      await col('settings').replaceOne({ _id: 'menu' }, { _id: 'menu', items }, { upsert: true });
    },

    async addOrderHistory(o)    { await col('orderHistory').insertOne({ ...o }); },
    async getOrderHistory(from, to) {
      const query = {};
      if (from || to) {
        query.timestamp = {};
        if (from) query.timestamp.$gte = from;
        if (to)   query.timestamp.$lte = to;
      }
      return (await col('orderHistory').find(query).sort({ timestamp: -1 }).limit(3000).toArray()).map(strip);
    },
    async deleteOrderHistory()  { await col('orderHistory').deleteMany({}); },
    async deleteOrderById(id)   { await col('orderHistory').deleteOne({ id }); },
    async updateOrderById(id, updates) { await col('orderHistory').updateOne({ id }, { $set: updates }); },

    async addKdsHistory(e)      { await col('kdsHistory').insertOne({ ...e }); },
    async getKdsHistory() {
      return (await col('kdsHistory').find({}).sort({ servedAt: -1 }).limit(200).toArray()).map(strip);
    },
    async deleteKdsHistory()    { await col('kdsHistory').deleteMany({}); },

    async getUsers() {
      return (await col('users').find({}).toArray()).map(strip);
    },
    async saveUsers(users) {
      await col('users').deleteMany({});
      if (users.length > 0) await col('users').insertMany(users.map(u => ({ ...u })));
    },

    close() { return client.close(); },
  };
}

// ─── Supabase store ───────────────────────────────────────────────────────────

function createSupabaseStore() {
  const { createClient } = require('@supabase/supabase-js');
  const WebSocket = require('ws');
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, {
    realtime: { transport: WebSocket },
  });

  return {
    async connect() { console.log('Supabase connected'); },

    async getBill(table) {
      const { data } = await sb.from('bills').select('data').eq('table_name', table).maybeSingle();
      return data ? data.data : null;
    },
    async getAllBills() {
      const { data } = await sb.from('bills').select('table_name, data');
      if (!data) return {};
      return Object.fromEntries(data.map(r => [r.table_name, r.data]));
    },
    async saveBill(table, bill) {
      await sb.from('bills').upsert({ table_name: table, data: bill, updated_at: new Date().toISOString() });
    },
    async deleteBill(table) {
      await sb.from('bills').delete().eq('table_name', table);
    },

    async getSettings() {
      const { data } = await sb.from('settings').select('data').eq('key', 'main').maybeSingle();
      return data ? data.data : {};
    },
    async saveSettings(s) {
      await sb.from('settings').upsert({ key: 'main', data: s });
    },
    async deleteSettings() {
      await sb.from('settings').delete().eq('key', 'main');
    },

    async getMenuItems() {
      const { data } = await sb.from('settings').select('data').eq('key', 'menu').maybeSingle();
      return data ? data.data.items : [];
    },
    async saveMenuItems(items) {
      await sb.from('settings').upsert({ key: 'menu', data: { items } });
    },

    async addOrderHistory(o) {
      await sb.from('order_history').upsert({ id: o.id, data: o, timestamp: o.timestamp || Date.now() });
    },
    async getOrderHistory(from, to) {
      let q = sb.from('order_history').select('data').order('timestamp', { ascending: false }).limit(3000);
      if (from) q = q.gte('timestamp', from);
      if (to)   q = q.lte('timestamp', to);
      const { data } = await q;
      return (data || []).map(r => r.data);
    },
    async deleteOrderHistory() {
      await sb.from('order_history').delete().gte('timestamp', 0);
    },
    async deleteOrderById(id) {
      await sb.from('order_history').delete().eq('id', id);
    },
    async updateOrderById(id, updates) {
      const { data } = await sb.from('order_history').select('data').eq('id', id).maybeSingle();
      if (!data) return;
      await sb.from('order_history').update({ data: { ...data.data, ...updates } }).eq('id', id);
    },

    async addKdsHistory(e) {
      await sb.from('kds_history').insert({ data: e, served_at: e.servedAt || Date.now() });
    },
    async getKdsHistory() {
      const { data } = await sb.from('kds_history').select('data').order('served_at', { ascending: false }).limit(200);
      return (data || []).map(r => r.data);
    },
    async deleteKdsHistory() {
      await sb.from('kds_history').delete().gt('id', 0);
    },

    async getUsers() {
      const { data } = await sb.from('settings').select('data').eq('key', 'users').maybeSingle();
      return data ? data.data.users : [];
    },
    async saveUsers(users) {
      await sb.from('settings').upsert({ key: 'users', data: { users } });
    },

    close() {},
  };
}

// ─── SaaS: Tenant store factory (reuses shared MongoClient) ──────────────────

function createTenantStore(dbName) {
  const db = saasClient.db(dbName);
  const col = name => db.collection(name);
  function strip(doc) { if (!doc) return null; const { _id, ...rest } = doc; return rest; }

  const s = {
    dbName,
    async connect() {
      await col('orderHistory').createIndex({ timestamp: -1 });
      await col('kdsHistory').createIndex({ servedAt: -1 });
    },
    async getBill(table)       { return strip(await col('bills').findOne({ _id: table })); },
    async getAllBills()         { const docs = await col('bills').find({}).toArray(); return Object.fromEntries(docs.map(d => [d._id, strip(d)])); },
    async saveBill(table, bill){ await col('bills').replaceOne({ _id: table }, { _id: table, ...bill }, { upsert: true }); },
    async deleteBill(table)    { await col('bills').deleteOne({ _id: table }); },
    async getSettings()        { return strip(await col('settings').findOne({ _id: 'main' })) || {}; },
    async saveSettings(s)      { await col('settings').replaceOne({ _id: 'main' }, { _id: 'main', ...s }, { upsert: true }); },
    async deleteSettings()     { await col('settings').deleteOne({ _id: 'main' }); },
    async getMenuItems()       { const doc = await col('settings').findOne({ _id: 'menu' }); return doc ? doc.items : []; },
    async saveMenuItems(items) { await col('settings').replaceOne({ _id: 'menu' }, { _id: 'menu', items }, { upsert: true }); },
    async addOrderHistory(o)   { await col('orderHistory').insertOne({ ...o }); },
    async getOrderHistory(from, to) {
      const query = {};
      if (from || to) { query.timestamp = {}; if (from) query.timestamp.$gte = from; if (to) query.timestamp.$lte = to; }
      return (await col('orderHistory').find(query).sort({ timestamp: -1 }).limit(3000).toArray()).map(strip);
    },
    async deleteOrderHistory() { await col('orderHistory').deleteMany({}); },
    async deleteOrderById(id)  { await col('orderHistory').deleteOne({ id }); },
    async updateOrderById(id, updates) { await col('orderHistory').updateOne({ id }, { $set: updates }); },
    async addKdsHistory(e)     { await col('kdsHistory').insertOne({ ...e }); },
    async getKdsHistory()      { return (await col('kdsHistory').find({}).sort({ servedAt: -1 }).limit(200).toArray()).map(strip); },
    async deleteKdsHistory()   { await col('kdsHistory').deleteMany({}); },
    async getUsers()           { return (await col('users').find({}).toArray()).map(strip); },
    async saveUsers(users)     { await col('users').deleteMany({}); if (users.length > 0) await col('users').insertMany(users.map(u => ({ ...u }))); },
    close() {},
  };
  return s;
}

function getTenantStore(slug, dbName) {
  if (tenantStores.has(slug)) return tenantStores.get(slug);
  const s = createTenantStore(dbName);
  tenantStores.set(slug, s);
  return s;
}

// ─── SaaS: Tenant registry ──────────────────────────────────────────────────

async function getTenantBySlug(slug) {
  return await saasDb.collection('tenants').findOne({ slug, status: 'active' });
}

async function getAllActiveTenants() {
  return await saasDb.collection('tenants').find({ status: 'active' }).project({ slug: 1, name: 1, _id: 0 }).toArray();
}

async function initTenantDb(tenantStore) {
  await tenantStore.connect();
  const users = await tenantStore.getUsers();
  if (!users || users.length === 0) {
    await tenantStore.saveUsers([{ id: 'user_default', name: 'Admin', pin: '1234', role: 'super' }]);
  }
}

// ─── WebSocket hub ────────────────────────────────────────────────────────────

const clients = {}; // { [tenantSlug]: { pos: Set, kds: Set } }

function getClients(tenantSlug) {
  const key = tenantSlug || '_default';
  if (!clients[key]) clients[key] = { pos: new Set(), kds: new Set() };
  return clients[key];
}

// Backward compat: ensure old single-tenant clients structure works
if (!isSaasMode) clients['_default'] = { pos: new Set(), kds: new Set() };

// ─── Per-table mutation queue ─────────────────────────────────────────────────
// All bill reads/writes for the same table are serialised through this queue.
// Without it, concurrent status changes each read the same stale bill and
// overwrite each other — so archiveIfAllServed never sees all items as served.
const tableQueues = new Map();

function queueTableUpdate(tenantSlug, table, fn) {
  const key = `${tenantSlug || '_default'}:${table}`;
  const prev = tableQueues.get(key) || Promise.resolve();
  const next = prev.then(fn).catch(e => console.error(`[queue:${key}]`, e.message));
  tableQueues.set(key, next);
  next.finally(() => { if (tableQueues.get(key) === next) tableQueues.delete(key); });
  return next;
}

function broadcast(tenantSlug, targets, message) {
  const payload = JSON.stringify(message);
  const tc = getClients(tenantSlug);
  targets.forEach(role => {
    if (tc[role]) tc[role].forEach(ws => {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    });
  });
}

// saveKdsHistory: record kitchen service without deleting the bill.
async function saveKdsHistory(reqStore, tenantSlug, table, bill) {
  const servedAt = Date.now();
  await reqStore.addKdsHistory({
    table,
    servedAt,
    startedAt: bill.startedAt,
    items: bill.items.map(({ id, name, nameZh, nameTh, nameVi, nameMs, nameKm, nameId, quantity, sentAt, readyAt }) => ({
      id, name, nameZh, nameTh, nameVi, nameMs, nameKm, nameId, quantity, sentAt, readyAt: readyAt || servedAt,
    })),
  });
  broadcast(tenantSlug, ['pos', 'kds'], { type: 'bill:allServed', table });
}

// archiveBill: full close — save kds-history + DELETE bill + broadcast cleared.
async function archiveBill(reqStore, tenantSlug, table, bill) {
  await saveKdsHistory(reqStore, tenantSlug, table, bill);
  await reqStore.deleteBill(table);
  broadcast(tenantSlug, ['pos', 'kds'], { type: 'bill:cleared', table });
}

async function archiveIfAllServed(reqStore, tenantSlug, table, bill) {
  if (!bill.items.every(i => i.status === 'served')) return;
  const current = await reqStore.getBill(table);
  if (!current || !current.items.every(i => i.status === 'served')) return;
  await saveKdsHistory(reqStore, tenantSlug, table, current);
}

wss.on('connection', (ws) => {
  ws.role = null;
  ws.tenantSlug = null;

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'register') {
      ws.role = msg.role === 'kds' ? 'kds' : 'pos';
      ws.tenantSlug = msg.tenantSlug || '_default';
      getClients(ws.tenantSlug)[ws.role].add(ws);
      return;
    }

    if (msg.type === 'item:statusChange') {
      const tSlug = ws.tenantSlug || '_default';
      const wsStore = isSaasMode ? tenantStores.get(tSlug) : store;
      if (!wsStore) return;
      queueTableUpdate(tSlug, msg.table, async () => {
        const bill = await wsStore.getBill(msg.table);
        if (!bill) return;
        const item = bill.items.find(i => i.id === msg.itemId);
        if (!item) return;

        item.status = msg.status;
        if (msg.status === 'ready') item.readyAt = Date.now();
        await wsStore.saveBill(msg.table, bill);

        broadcast(tSlug, ['pos', 'kds'], {
          type: 'item:statusChanged', table: msg.table,
          itemId: msg.itemId, status: msg.status, item,
        });

        const allReady = bill.items.every(i => i.status === 'ready' || i.status === 'served');
        if (allReady) broadcast(tSlug, ['pos'], { type: 'table:allReady', table: msg.table });

        await archiveIfAllServed(wsStore, tSlug, msg.table, bill);
      });
    }
  });

  ws.on('close', () => {
    if (ws.role && ws.tenantSlug) {
      const tc = clients[ws.tenantSlug];
      if (tc && tc[ws.role]) tc[ws.role].delete(ws);
    }
  });
});

// ─── SaaS: Tenant middleware ──────────────────────────────────────────────────

app.use('/api', async (req, res, next) => {
  // Skip tenant resolution for tenant-list and admin endpoints
  if (req.path === '/tenants' || req.path.startsWith('/tenants/') || req.path.startsWith('/admin') || req.path === '/super-login' || req.path.startsWith('/app-update')) return next();

  if (!isSaasMode) {
    req.store = store;
    req.tenantSlug = '_default';
    return next();
  }

  const slug = req.headers['x-tenant'] ||
    parseCookie(req.headers.cookie, 'bkt_tenant') ||
    req.query.tenant;

  if (!slug) return res.status(400).json({ error: 'Tenant not specified' });

  const tenant = await getTenantBySlug(slug);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  req.tenant = tenant;
  req.tenantSlug = tenant.slug;
  req.store = getTenantStore(tenant.slug, tenant.dbName);
  next();
});

// ─── REST API: Tenant endpoints (SaaS) ──────────────────────────────────────

app.get('/api/tenants', async (req, res) => {
  if (!isSaasMode) return res.json([]);
  try {
    const tenants = await getAllActiveTenants();
    res.json(tenants);
  } catch (e) {
    res.json([]);
  }
});

app.post('/api/tenants/select', async (req, res) => {
  if (!isSaasMode) return res.json({ slug: '_default', name: 'Default' });
  const { slug } = req.body;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  res.setHeader('Set-Cookie', `bkt_tenant=${slug}; Path=/; SameSite=Strict; Max-Age=86400`);
  res.json({ slug: tenant.slug, name: tenant.name });
});

// ─── REST API: Admin tenant management (protected) ───────────────────────────

function adminAuth(req, res, next) {
  const key = req.headers['x-admin-key'] || req.query.key;
  if (!process.env.SAAS_ADMIN_KEY || key !== process.env.SAAS_ADMIN_KEY) {
    return res.status(403).json({ error: 'Unauthorized' });
  }
  next();
}

// ─── Super user password ──────────────────────────────────────────────────────

app.get('/api/admin/superuser', adminAuth, async (req, res) => {
  if (!isSaasMode || !saasDb) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const doc = await saasDb.collection('config').findOne({ _id: 'superuser' });
  res.json({ hasPassword: !!(doc && doc.password) });
});

app.put('/api/admin/superuser', adminAuth, async (req, res) => {
  if (!isSaasMode || !saasDb) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const { password } = req.body;
  if (!password || password.length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters' });
  await saasDb.collection('config').updateOne(
    { _id: 'superuser' },
    { $set: { password, updatedAt: new Date() } },
    { upsert: true }
  );
  res.json({ ok: true });
});

// Public: POS login calls this to validate super user password → returns tenant list
app.post('/api/super-login', async (req, res) => {
  if (!isSaasMode || !saasDb) return res.status(400).json({ error: 'Not available' });
  const { password } = req.body;
  if (!password) return res.status(400).json({ error: 'Password required' });
  try {
    const doc = await saasDb.collection('config').findOne({ _id: 'superuser' });
    if (doc && doc.password && doc.password === password) {
      const tenants = await saasDb.collection('tenants')
        .find({ status: 'active' }, { projection: { slug: 1, name: 1, address: 1 } })
        .toArray();
      return res.json({ ok: true, tenants });
    }
    return res.status(403).json({ error: 'Invalid password' });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

app.get('/api/admin/tenants', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const tenants = await saasDb.collection('tenants').find({}).toArray();
  res.json(tenants);
});

app.post('/api/admin/tenants', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const { slug, name, address } = req.body;
  if (!slug || !name) return res.status(400).json({ error: 'slug and name required' });
  const dbName = 'pos_' + slug.replace(/[^a-z0-9]/g, '_');
  const tenant = { slug, name, address: address || '', dbName, status: 'active', createdAt: new Date(), updatedAt: new Date() };
  try {
    await saasDb.collection('tenants').insertOne(tenant);
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: 'Tenant slug already exists' });
    throw e;
  }
  const tenantStore = getTenantStore(slug, dbName);
  await initTenantDb(tenantStore);
  // Sync shop name/address to tenant settings
  await tenantStore.saveSettings({ shopName: name, shopAddress: address || '' });
  res.json(tenant);
});

app.put('/api/admin/tenants/:slug', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const updates = {};
  if (req.body.name !== undefined) updates.name = req.body.name;
  if (req.body.address !== undefined) updates.address = req.body.address;
  if (req.body.status) updates.status = req.body.status;
  updates.updatedAt = new Date();
  const result = await saasDb.collection('tenants').findOneAndUpdate(
    { slug: req.params.slug }, { $set: updates }, { returnDocument: 'after' }
  );
  if (!result) return res.status(404).json({ error: 'Tenant not found' });
  if (updates.status === 'disabled') tenantStores.delete(req.params.slug);
  // Sync shop name/address to tenant settings if changed
  if (updates.name !== undefined || updates.address !== undefined) {
    const ts = getTenantStore(result.slug, result.dbName);
    const settings = await ts.getSettings();
    if (updates.name !== undefined) settings.shopName = updates.name;
    if (updates.address !== undefined) settings.shopAddress = updates.address;
    await ts.saveSettings(settings);
    broadcast(req.params.slug, ['pos', 'kds'], { type: 'admin:refresh', reason: 'settings:updated' });
  }
  res.json(result);
});

app.delete('/api/admin/tenants/:slug', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const tenant = await saasDb.collection('tenants').findOne({ slug: req.params.slug });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  try {
    // Drop the tenant's database to free cloud storage
    if (tenant.dbName) {
      const tenantDb = saasClient.db(tenant.dbName);
      await tenantDb.dropDatabase();
    }
    // Remove tenant record
    await saasDb.collection('tenants').deleteOne({ slug: req.params.slug });
    // Remove from in-memory cache
    tenantStores.delete(req.params.slug);
    res.json({ ok: true, deleted: tenant.name, dbDropped: tenant.dbName });
  } catch (e) {
    res.status(500).json({ error: `Failed to delete tenant: ${e.message}` });
  }
});

// ─── Admin: Tenant sales summary ─────────────────────────────────────────────

app.get('/api/admin/tenants/:slug/sales', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const tenant = await saasDb.collection('tenants').findOne({ slug: req.params.slug });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  const ts = getTenantStore(tenant.slug, tenant.dbName);
  const from = req.query.from ? Number(req.query.from) : undefined;
  const to   = req.query.to   ? Number(req.query.to)   : undefined;
  const orders = await ts.getOrderHistory(from, to);

  const totalRevenue = orders.reduce((s, o) => s + (o.total || 0), 0);
  const orderCount = orders.length;
  const avgOrder = orderCount > 0 ? totalRevenue / orderCount : 0;

  // Payment method breakdown
  const byMethod = {};
  orders.forEach(o => {
    const m = (o.paymentMethod || 'cash').toLowerCase();
    if (!byMethod[m]) byMethod[m] = { total: 0, count: 0 };
    byMethod[m].total += o.total || 0;
    byMethod[m].count++;
  });

  // Top items
  const byItem = {};
  orders.forEach(o => {
    (o.items || []).forEach(it => {
      const key = it.nameZh || it.name || 'Unknown';
      if (!byItem[key]) byItem[key] = { name: key, qty: 0, revenue: 0 };
      byItem[key].qty += it.quantity || 1;
      byItem[key].revenue += it.subtotal || 0;
    });
  });
  const topItems = Object.values(byItem).sort((a, b) => b.qty - a.qty).slice(0, 5);

  res.json({ totalRevenue, orderCount, avgOrder, byMethod, topItems, tenantName: tenant.name, tenantAddress: tenant.address || '', demoMenu: !!tenant.demoMenu });
});

// ─── Admin: Reset tenant data ────────────────────────────────────────────────

app.post('/api/admin/tenants/:slug/reset', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const tenant = await saasDb.collection('tenants').findOne({ slug: req.params.slug });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  const ts = getTenantStore(tenant.slug, tenant.dbName);
  const what = req.body.what || 'all'; // 'all', 'orders', 'bills', 'menu', 'settings'

  if (what === 'all' || what === 'orders') await ts.deleteOrderHistory();
  if (what === 'all' || what === 'bills') {
    const bills = await ts.getAllBills();
    await Promise.all(Object.keys(bills).map(t => ts.deleteBill(t)));
  }
  if (what === 'all' || what === 'kds') await ts.deleteKdsHistory();
  if (what === 'all' || what === 'menu') await ts.saveMenuItems([]);
  if (what === 'all' || what === 'settings') await ts.deleteSettings();
  if (what === 'all') {
    await ts.saveUsers([{ id: 'user_default', name: 'Admin', pin: '1234', role: 'super' }]);
  }

  // Force-refresh all connected POS/KDS clients for this tenant
  broadcast(req.params.slug, ['pos', 'kds'], { type: 'admin:refresh', reason: `reset:${what}` });
  res.json({ ok: true, reset: what });
});

// ─── Admin: Demo menu management ─────────────────────────────────────────────

app.get('/api/admin/demo/menu', adminAuth, async (req, res) => {
  if (!isSaasMode || !demoStore) return res.json([]);
  res.json(await demoStore.getMenuItems());
});

app.put('/api/admin/demo/menu', adminAuth, async (req, res) => {
  if (!isSaasMode || !demoStore) return res.status(400).json({ error: 'SaaS mode not enabled' });
  await demoStore.saveMenuItems(req.body);
  res.json({ ok: true });
});

// Copy a tenant's menu to the demo database
app.post('/api/admin/demo/copy-from/:slug', adminAuth, async (req, res) => {
  if (!isSaasMode || !demoStore) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const tenant = await saasDb.collection('tenants').findOne({ slug: req.params.slug });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  const ts = getTenantStore(tenant.slug, tenant.dbName);
  const menu = await ts.getMenuItems();
  await demoStore.saveMenuItems(menu);
  res.json({ ok: true, items: menu.length });
});

// Toggle demo mode for a tenant
app.put('/api/admin/tenants/:slug/demo', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const enabled = !!req.body.enabled;
  const result = await saasDb.collection('tenants').findOneAndUpdate(
    { slug: req.params.slug },
    { $set: { demoMenu: enabled, updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!result) return res.status(404).json({ error: 'Tenant not found' });
  broadcast(req.params.slug, ['pos', 'kds'], { type: 'admin:refresh', reason: 'demo:toggled' });
  res.json(result);
});

// ─── AI Menu Import — shared extraction helper ────────────────────────────────

async function menuImportExtract(body) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) { const e = new Error('ANTHROPIC_API_KEY not configured in .env'); e.status = 400; throw e; }

  const { fileBase64, images, contentType: ct, fileName, langs: requestedLangs } = body;
  if (!fileBase64 && (!images || !images.length)) { const e = new Error('No file data received'); e.status = 400; throw e; }
  const contentType = ct || 'image/png';

  const isImage = contentType.startsWith('image/');
  const isPdf = contentType === 'application/pdf';
  const userContent = [];

  if (images && images.length > 0) {
    images.forEach((imgBase64, i) => {
      if (images.length > 1) userContent.push({ type: 'text', text: `--- Menu page ${i + 1} of ${images.length} ---` });
      userContent.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imgBase64 } });
    });
  } else if (isImage) {
    userContent.push({ type: 'image', source: { type: 'base64', media_type: contentType, data: fileBase64 } });
  } else if (isPdf) {
    userContent.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fileBase64 } });
  } else {
    userContent.push({ type: 'text', text: `File content (${fileName}):\n\n${Buffer.from(fileBase64, 'base64').toString('utf8')}` });
  }

  const multiPage = images && images.length > 1;
  const langDefs = {
    zh: { field: 'nameZh', desc: 'Chinese (Simplified) name' },
    th: { field: 'nameTh', desc: 'Thai name' },
    vi: { field: 'nameVi', desc: 'Vietnamese name' },
    ms: { field: 'nameMs', desc: 'Malay name' },
    km: { field: 'nameKm', desc: 'Khmer (Cambodian) name' },
    id: { field: 'nameId', desc: 'Indonesian name' },
  };
  const langs = (requestedLangs && requestedLangs.length > 0) ? requestedLangs.filter(l => langDefs[l]) : ['zh'];
  const langFields = langs.map(l => `- ${langDefs[l].field}: ${langDefs[l].desc}`).join('\n');
  const exampleObj = { name: 'Bak Kut Teh', price: 22.00, category: 'Main Course' };
  langs.forEach(l => { exampleObj[langDefs[l].field] = l === 'zh' ? '肉骨茶' : 'Bak Kut Teh'; });

  userContent.push({ type: 'text', text:
    `Extract ALL menu items from ${multiPage ? 'all pages of ' : ''}this ${multiPage ? 'multi-page menu' : 'document'}. For each item, extract:\n- name: English name\n${langFields}\n- price: numeric price (number, not string)\n- category: category/section it belongs to (e.g. "Main Course", "Drinks", "Appetizer", etc.)\n- freeAddonCount: number of free add-ons/sides included with this item (integer, default 0). Look for phrases like "served with X free sides", "includes X free add-ons", "choose X free", "comes with X sides", "with choice of X sides".\n\nIf the source document has a name in a specific language, use it directly. For languages not in the document, translate the item name accurately. Use empty string "" only if translation is truly not possible.\n\nReturn ONLY a valid JSON array of objects. Example format:\n[${JSON.stringify(exampleObj)}]\n\nImportant:\n- Extract EVERY item from ${multiPage ? 'ALL pages' : 'the document'}, don't skip any\n${multiPage ? '- Combine items from all pages into ONE array — do NOT duplicate items that appear on multiple pages\n' : ''}- If price has variants (S/M/L), use the base/smallest price\n- Use these category names: "Main Course", "Add-ons", "Vegetables", "Noodles", "Soup", "Dessert", "Beverages", or "General"\n- Return ONLY the JSON array, no other text`
  });

  const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 8192, messages: [{ role: 'user', content: userContent }] }),
  });

  if (!claudeRes.ok) {
    const err = await claudeRes.text();
    const e = new Error(`Claude API error: ${err}`); e.status = 500; throw e;
  }

  const claudeData = await claudeRes.json();
  const responseText = claudeData.content[0]?.text || '';
  const jsonMatch = responseText.match(/\[[\s\S]*\]/);
  if (!jsonMatch) { const e = new Error('Could not extract menu items from document'); e.status = 400; throw e; }

  const rawItems = JSON.parse(jsonMatch[0]);

  const categoryMap = {
    'main course': 'mains', 'main dishes': 'mains', 'main': 'mains', 'mains': 'mains',
    'rice': 'mains', 'meat': 'mains', 'seafood': 'mains', 'chicken': 'mains', 'pork': 'mains',
    'add-on': 'addons', 'add-ons': 'addons', 'addon': 'addons', 'addons': 'addons', 'side': 'addons', 'sides': 'addons', 'extras': 'addons',
    'vegetable': 'vegetables', 'vegetables': 'vegetables', 'veg': 'vegetables', 'greens': 'vegetables', 'salad': 'vegetables', 'salads': 'vegetables',
    'noodle': 'noodles', 'noodles': 'noodles', 'pasta': 'noodles', 'mee': 'noodles',
    'soup': 'soup', 'soups': 'soup', 'broth': 'soup',
    'dessert': 'dessert', 'desserts': 'dessert', 'sweets': 'dessert', 'sweet': 'dessert', 'cake': 'dessert', 'pastry': 'dessert',
    'beverage': 'beverages', 'beverages': 'beverages', 'drink': 'beverages', 'drinks': 'beverages',
  };

  const normalized = rawItems.map((item, idx) => {
    const rawCat = (item.category || 'General').toLowerCase().trim();
    const category = categoryMap[rawCat] || 'mains';
    const entry = {
      id: `mn${String(idx + 1).padStart(3, '0')}`,
      name: item.name || '',
      price: parseFloat(item.price) || 0,
      category,
      isPopular: false,
      isAvailable: true,
      freeAddonCount: parseInt(item.freeAddonCount) || 0,
      modifierGroups: [],
    };
    langs.forEach(l => { entry[langDefs[l].field] = item[langDefs[l].field] || ''; });
    return entry;
  });

  return { items: normalized, rawCount: rawItems.length };
}

// ─── Admin: AI Menu Import (Claude API) ──────────────────────────────────────

app.post('/api/admin/menu-import/extract', adminAuth, async (req, res) => {
  try { res.json(await menuImportExtract(req.body)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Tenant-scoped AI menu import extract (no admin key required)
app.post('/api/menu-import/extract', async (req, res) => {
  try { res.json(await menuImportExtract(req.body)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Import extracted items into a tenant's menu
app.post('/api/admin/tenants/:slug/menu-import', adminAuth, async (req, res) => {
  if (!isSaasMode) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const tenant = await saasDb.collection('tenants').findOne({ slug: req.params.slug });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  const { items, mode } = req.body; // mode: 'replace' or 'append'
  if (!items || !Array.isArray(items)) return res.status(400).json({ error: 'items array required' });

  const ts = getTenantStore(tenant.slug, tenant.dbName);

  if (mode === 'append') {
    const existing = await ts.getMenuItems();
    // Re-number new items to avoid ID conflicts
    const maxNum = existing.reduce((max, it) => {
      const n = parseInt(it.id?.replace('mn', ''), 10);
      return n > max ? n : max;
    }, 0);
    const renumbered = items.map((item, idx) => ({
      ...item,
      id: `mn${String(maxNum + idx + 1).padStart(3, '0')}`,
    }));
    await ts.saveMenuItems([...existing, ...renumbered]);
  } else {
    await ts.saveMenuItems(items);
  }

  broadcast(req.params.slug, ['pos', 'kds'], { type: 'admin:refresh', reason: 'menu:imported' });
  res.json({ ok: true, count: items.length });
});

// ─── Admin: Backup ───────────────────────────────────────────────────────────

const BACKUP_COLLECTIONS = ['bills', 'settings', 'orderHistory', 'kdsHistory', 'users'];

async function exportTenantDb(dbName) {
  const db = saasClient.db(dbName);
  const cols = {};
  for (const name of BACKUP_COLLECTIONS) {
    try { cols[name] = await db.collection(name).find({}).toArray(); }
    catch { cols[name] = []; }
  }
  return cols;
}

// Full backup — all tenants
app.get('/api/admin/backup', adminAuth, async (req, res) => {
  if (!isSaasMode || !saasDb) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const zlib = require('zlib');
  try {
    const tenants = await saasDb.collection('tenants').find({}).toArray();
    const config  = await saasDb.collection('config').find({}).toArray();
    const backup  = { timestamp: new Date().toISOString(), version: '1.0', saasDb: { tenants, config }, tenants: {} };
    for (const t of tenants) {
      backup.tenants[t.slug] = { dbName: t.dbName, collections: await exportTenantDb(t.dbName) };
    }
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="bkt-pos-backup-${date}.json.gz"`);
    const gz = zlib.createGzip();
    gz.pipe(res);
    gz.write(JSON.stringify(backup, null, 2));
    gz.end();
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Single-tenant backup
app.get('/api/admin/tenants/:slug/backup', adminAuth, async (req, res) => {
  if (!isSaasMode || !saasDb) return res.status(400).json({ error: 'SaaS mode not enabled' });
  const zlib = require('zlib');
  const tenant = await saasDb.collection('tenants').findOne({ slug: req.params.slug });
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
  try {
    const backup = {
      timestamp: new Date().toISOString(), version: '1.0',
      slug: tenant.slug, name: tenant.name, dbName: tenant.dbName,
      collections: await exportTenantDb(tenant.dbName),
    };
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="bkt-pos-${tenant.slug}-${date}.json.gz"`);
    const gz = zlib.createGzip();
    gz.pipe(res);
    gz.write(JSON.stringify(backup, null, 2));
    gz.end();
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Restore from backup
app.post('/api/admin/restore',
  express.raw({ limit: '100mb', type: 'application/gzip' }),
  adminAuth,
  async (req, res) => {
    if (!isSaasMode || !saasDb) return res.status(400).json({ error: 'SaaS mode not enabled' });
    const zlib = require('zlib');
    try {
      const json = await new Promise((resolve, reject) =>
        zlib.gunzip(req.body, (err, buf) => err ? reject(err) : resolve(buf.toString('utf8')))
      );
      const backup = JSON.parse(json);
      const results = {};

      async function restoreTenantCols(dbName, collections) {
        const db = saasClient.db(dbName);
        const out = {};
        for (const [colName, docs] of Object.entries(collections || {})) {
          if (!Array.isArray(docs) || !docs.length) { out[colName] = 0; continue; }
          await db.collection(colName).deleteMany({});
          await db.collection(colName).insertMany(docs);
          out[colName] = docs.length;
        }
        return out;
      }

      if (backup.saasDb && backup.tenants) {
        // Full backup — restore each tenant's collections only (do not overwrite tenant list)
        for (const [slug, tb] of Object.entries(backup.tenants)) {
          const tenant = await saasDb.collection('tenants').findOne({ slug });
          if (!tenant) { results[slug] = { skipped: 'tenant not found in current DB' }; continue; }
          results[slug] = await restoreTenantCols(tenant.dbName, tb.collections);
        }
      } else if (backup.slug && backup.collections) {
        // Single-tenant backup
        const tenant = await saasDb.collection('tenants').findOne({ slug: backup.slug });
        if (!tenant) return res.status(404).json({ error: `Tenant '${backup.slug}' not found` });
        results[backup.slug] = await restoreTenantCols(tenant.dbName, backup.collections);
      } else {
        return res.status(400).json({ error: 'Invalid backup format' });
      }

      res.json({ ok: true, results });
    } catch(e) { res.status(500).json({ error: e.message }); }
  }
);

// ─── REST API: Bills ──────────────────────────────────────────────────────────

app.get('/api/bills', async (req, res) => {
  res.json(await req.store.getAllBills());
});

app.get('/api/bills/:table', async (req, res) => {
  const bill = await req.store.getBill(req.params.table);
  if (!bill) return res.status(404).json({ error: 'No bill for this table' });
  res.json(bill);
});

app.post('/api/bills/:table/items', async (req, res) => {
  const table = req.params.table;
  const ts = req.tenantSlug;
  let bill = await req.store.getBill(table);

  if (bill && bill.items.length > 0) {
    if (bill.items.every(i => i.status === 'served')) {
      // All items served — clear and start a fresh bill
      await req.store.deleteBill(table);
      broadcast(ts, ['pos', 'kds'], { type: 'bill:cleared', table });
      bill = null;
    }
    // else: bill has active items — keep it and append new items below
  }

  if (!bill) bill = { startedAt: Date.now(), items: [] };

  const enhanced = (req.body.items || []).map(item => ({
    ...item, status: 'cooking', sentAt: Date.now(), readyAt: null,
  }));
  bill.items.push(...enhanced);
  await req.store.saveBill(table, bill);

  broadcast(ts, ['kds'], { type: 'order:new', table, bill });
  res.json(bill);
});

app.put('/api/bills/:table', async (req, res) => {
  const table    = req.params.table;
  const ts = req.tenantSlug;
  const existing = await req.store.getBill(table);
  const existingMap = {};
  if (existing) existing.items.forEach(i => { existingMap[i.id] = i; });

  const items = (req.body.items || []).map(item => {
    const prev = existingMap[item.id];
    return prev
      ? { ...item, status: prev.status, sentAt: prev.sentAt, readyAt: prev.readyAt }
      : { ...item, status: 'cooking', sentAt: Date.now(), readyAt: null };
  });

  const bill = { startedAt: existing?.startedAt || Date.now(), items };
  await req.store.saveBill(table, bill);

  broadcast(ts, ['kds'], { type: 'order:updated', table, bill });
  res.json(bill);
});

app.delete('/api/bills/:table', async (req, res) => {
  await req.store.deleteBill(req.params.table);
  broadcast(req.tenantSlug, ['kds'], { type: 'bill:cleared', table: req.params.table });
  res.json({ ok: true });
});

app.delete('/api/bills', async (req, res) => {
  const bills = await req.store.getAllBills();
  await Promise.all(Object.keys(bills).map(t => req.store.deleteBill(t)));
  broadcast(req.tenantSlug, ['pos', 'kds'], { type: 'bill:cleared', table: '*' });
  res.json({ ok: true });
});

app.patch('/api/bills/:table/items/:itemId/status', (req, res) => {
  const { table, itemId } = req.params;
  const { status } = req.body;
  const ts = req.tenantSlug;
  const rs = req.store;
  queueTableUpdate(ts, table, async () => {
    const bill = await rs.getBill(table);
    if (!bill) { res.status(404).json({ error: 'No bill for this table' }); return; }
    const item = bill.items.find(i => i.id === itemId);
    if (!item) { res.status(404).json({ error: 'Item not found' }); return; }

    item.status = status;
    if (status === 'ready') item.readyAt = Date.now();
    await rs.saveBill(table, bill);

    broadcast(ts, ['pos', 'kds'], { type: 'item:statusChanged', table, itemId, status, item });

    const allReady = bill.items.every(i => i.status === 'ready' || i.status === 'served');
    if (allReady) broadcast(ts, ['pos'], { type: 'table:allReady', table });

    res.json(item);

    await archiveIfAllServed(rs, ts, table, bill);
  });
});

app.post('/api/bills/:table/serve', (req, res) => {
  const table = req.params.table;
  const ts = req.tenantSlug;
  const rs = req.store;
  queueTableUpdate(ts, table, async () => {
    const bill = await rs.getBill(table);
    if (!bill) { res.status(404).json({ error: 'No bill' }); return; }

    const now = Date.now();
    bill.items.forEach(item => {
      item.status = 'served';
      if (!item.readyAt) item.readyAt = now;
    });

    await rs.saveBill(table, bill);
    await saveKdsHistory(rs, ts, table, bill);
    res.json({ ok: true });
  });
});

// ─── REST API: KDS History ────────────────────────────────────────────────────

app.get('/api/kds-history',    async (req, res) => res.json(await req.store.getKdsHistory()));
app.post('/api/kds-history',   async (req, res) => { await req.store.addKdsHistory(req.body); res.json({ ok: true }); });
app.delete('/api/kds-history', async (req, res) => { await req.store.deleteKdsHistory(); res.json({ ok: true }); });

// ─── REST API: Order History ──────────────────────────────────────────────────

app.get('/api/history', async (req, res) => {
  const from = req.query.from ? Number(req.query.from) : undefined;
  const to   = req.query.to   ? Number(req.query.to)   : undefined;
  res.json(await req.store.getOrderHistory(from, to));
});
app.post('/api/history', async (req, res) => {
  await req.store.addOrderHistory(req.body);
  if (cloudSync) await cloudSync.syncOrder(req.body);
  res.json({ ok: true });
});
app.patch('/api/history/:id',  async (req, res) => { await req.store.updateOrderById(req.params.id, req.body); res.json({ ok: true }); });
app.delete('/api/history/:id', async (req, res) => { await req.store.deleteOrderById(req.params.id); res.json({ ok: true }); });
app.delete('/api/history', async (req, res) => { await req.store.deleteOrderHistory(); res.json({ ok: true }); });

// ─── REST API: Menu (with demo mode support) ─────────────────────────────────

let demoStore = null; // initialized in start() if SaaS mode

app.get('/api/menu', async (req, res) => {
  // In SaaS mode, check if tenant has demo mode enabled
  if (isSaasMode && req.tenant && req.tenant.demoMenu) {
    if (demoStore) return res.json(await demoStore.getMenuItems());
  }
  res.json(await req.store.getMenuItems());
});
app.put('/api/menu', async (req, res) => {
  // Block menu edits in demo mode
  if (isSaasMode && req.tenant && req.tenant.demoMenu) {
    return res.status(403).json({ error: 'Menu is read-only in demo mode' });
  }
  await req.store.saveMenuItems(req.body);
  if (cloudSync) await cloudSync.syncMenu(req.body);
  res.json({ ok: true });
});

// ─── REST API: Settings ───────────────────────────────────────────────────────

app.get('/api/settings',    async (req, res) => res.json(await req.store.getSettings()));
app.put('/api/settings', async (req, res) => {
  await req.store.saveSettings(req.body);
  if (cloudSync) await cloudSync.syncSettings(req.body);
  res.json({ ok: true });
});
app.delete('/api/settings', async (req, res) => { await req.store.deleteSettings(); res.json({ ok: true }); });

// ─── REST API: Users ──────────────────────────────────────────────────────

app.get('/api/users', async (req, res) => res.json(await req.store.getUsers()));

app.post('/api/users', async (req, res) => {
  const users = await req.store.getUsers();
  const user = {
    id: `user_${Date.now()}`,
    name: req.body.name,
    pin: req.body.pin,
    role: req.body.role || 'cashier',
  };
  users.push(user);
  await req.store.saveUsers(users);
  res.json(user);
});

app.put('/api/users/:id', async (req, res) => {
  const users = await req.store.getUsers();
  const idx = users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });
  users[idx] = { ...users[idx], ...req.body, id: req.params.id };
  await req.store.saveUsers(users);
  res.json(users[idx]);
});

app.delete('/api/users/:id', async (req, res) => {
  const users = await req.store.getUsers();
  const superCount = users.filter(u => u.role === 'super').length;
  const target = users.find(u => u.id === req.params.id);
  if (target && target.role === 'super' && superCount <= 1) {
    return res.status(400).json({ error: 'Cannot delete last super user' });
  }
  const filtered = users.filter(u => u.id !== req.params.id);
  await req.store.saveUsers(filtered);
  res.json({ ok: true });
});

// ─── REST API: Airwallex Card Payments ───────────────────────────────────────

function airwallexBaseUrl(env) {
  return env === 'production' ? 'https://api.airwallex.com' : 'https://api-demo.airwallex.com';
}

app.post('/api/airwallex/create-intent', async (req, res) => {
  try {
    const settings = await req.store.getSettings();
    const clientId = settings.airwallexClientId;
    const apiKey   = settings.airwallexApiKey;
    const env      = settings.airwallexEnv || 'demo';
    if (!clientId || !apiKey) return res.status(400).json({ error: 'Airwallex credentials not configured' });

    const baseUrl = airwallexBaseUrl(env);

    // Step 1: Authenticate
    const authRes = await fetch(`${baseUrl}/api/v1/authentication/login`, {
      method: 'POST',
      headers: { 'x-client-id': clientId, 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    });
    if (!authRes.ok) {
      const err = await authRes.text();
      return res.status(401).json({ error: `Airwallex auth failed: ${err}` });
    }
    const { token } = await authRes.json();

    // Step 2: Create PaymentIntent
    const { amount, table } = req.body;
    const intentRes = await fetch(`${baseUrl}/api/v1/pa/payment_intents/create`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request_id: `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        amount: parseFloat(amount),
        currency: 'MYR',
        merchant_order_id: `${table}_${Date.now()}`,
      }),
    });
    if (!intentRes.ok) {
      const err = await intentRes.text();
      return res.status(500).json({ error: `PaymentIntent creation failed: ${err}` });
    }
    const intent = await intentRes.json();
    res.json({ clientSecret: intent.client_secret, intentId: intent.id });
  } catch (e) {
    res.status(500).json({ error: `Airwallex error: ${e.message}` });
  }
});

app.get('/api/airwallex/intent-status/:id', async (req, res) => {
  try {
    const settings = await req.store.getSettings();
    const clientId = settings.airwallexClientId;
    const apiKey   = settings.airwallexApiKey;
    const env      = settings.airwallexEnv || 'demo';
    if (!clientId || !apiKey) return res.status(400).json({ error: 'Airwallex credentials not configured' });

    const baseUrl = airwallexBaseUrl(env);
    const authRes = await fetch(`${baseUrl}/api/v1/authentication/login`, {
      method: 'POST',
      headers: { 'x-client-id': clientId, 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    });
    if (!authRes.ok) return res.status(401).json({ error: 'Airwallex auth failed' });
    const { token } = await authRes.json();

    const intentRes = await fetch(`${baseUrl}/api/v1/pa/payment_intents/${req.params.id}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!intentRes.ok) return res.status(500).json({ error: 'Failed to fetch intent status' });
    const intent = await intentRes.json();
    res.json({ status: intent.status });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── REST API: Wallet payment gateway proxy ──────────────────────────────────
// Forwards requests to the wallet service (multi-tenant DuitNow/AmpersandPay/ECPI).
// The wallet URL is stored per-tenant in the POS settings (walletUrl field).

async function getWalletUrl(req) {
  try {
    if (!req.store) return '';
    const settings = await req.store.getSettings();
    return (settings && settings.walletUrl) ? settings.walletUrl.replace(/\/+$/, '') : '';
  } catch { return ''; }
}

app.get('/api/wallet/tenants', async (req, res) => {
  const walletUrl = await getWalletUrl(req);
  if (!walletUrl) return res.status(400).json({ error: 'Wallet URL not configured' });
  try {
    const r = await fetch(`${walletUrl}/api/payment/tenants`);
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: `Wallet unreachable: ${e.message}` });
  }
});

app.post('/api/wallet/duitnow/create', async (req, res) => {
  const walletUrl = await getWalletUrl(req);
  if (!walletUrl) return res.status(400).json({ error: 'Wallet URL not configured' });
  try {
    const r = await fetch(`${walletUrl}/api/payment/duitnow/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
    });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: `Wallet unreachable: ${e.message}` });
  }
});

app.post('/api/wallet/duitnow/poll', async (req, res) => {
  const walletUrl = await getWalletUrl(req);
  if (!walletUrl) return res.status(400).json({ error: 'Wallet URL not configured' });
  try {
    const r = await fetch(`${walletUrl}/api/payment/duitnow/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
    });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: `Wallet unreachable: ${e.message}` });
  }
});

app.post('/api/wallet/duitnow/cancel', async (req, res) => {
  const walletUrl = await getWalletUrl(req);
  if (!walletUrl) return res.status(400).json({ error: 'Wallet URL not configured' });
  try {
    const r = await fetch(`${walletUrl}/api/payment/duitnow/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
    });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: `Wallet unreachable: ${e.message}` });
  }
});

app.get('/api/wallet/qr', async (req, res) => {
  const walletUrl = await getWalletUrl(req);
  if (!walletUrl) return res.status(400).end();
  try {
    const r = await fetch(`${walletUrl}/api/qr?data=${encodeURIComponent(req.query.data || '')}`);
    const buf = Buffer.from(await r.arrayBuffer());
    res.set('Content-Type', r.headers.get('content-type') || 'image/png');
    res.send(buf);
  } catch (e) {
    res.status(502).end();
  }
});

// Special endpoint to list tenants given a URL (for settings page "Reload" button
// before settings are saved)
app.get('/api/wallet-test/tenants', async (req, res) => {
  const walletUrl = (req.query.url || '').toString().replace(/\/+$/, '');
  if (!walletUrl) return res.status(400).json({ error: 'url query parameter required' });
  try {
    const r = await fetch(`${walletUrl}/api/payment/tenants`);
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: `Wallet unreachable: ${e.message}` });
  }
});

// ─── REST API: J&C Pacific DuitNow QR ─────────────────────────────────────────

const crypto = require('crypto');

function jncHmac(secret, message) {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

async function getJncConfig(req) {
  try {
    if (!req.store) return null;
    const s = await req.store.getSettings();
    if (!s || !s.jncEnabled) return null;
    const prod = s.jncEnv === 'production';
    const defaultUrl = prod
      ? 'https://walletzpayment.jcpacific.com.my/duitnow/api/API_Party_V1.asmx'
      : 'https://walletzpayment-uat.jcpacific.com.my/duitnow/MobileAPI-V1.asmx';
    return {
      baseUrl: (s.jncBaseUrl || '').replace(/\/+$/, '') || defaultUrl,
      appCode:      s.jncAppCode      || '',
      merchantCode: s.jncMerchantCode || '',
      terminalCode: s.jncTerminalCode || '',
      secretKey:    s.jncSecretKey    || '',
      callbackUrl:  s.jncCallbackUrl  || '',
    };
  } catch { return null; }
}

function jncTimestamp() {
  // J&C requires Malaysia time (UTC+8)
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const pad = n => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth()+1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;
}

function jncUrl(base, method) {
  // Strip trailing slash and any existing method suffix, then append fresh
  const clean = base.replace(/\/+$/, '').replace(/\/(Transaction|CheckQRTransaction|Cancellation)$/i, '');
  return clean + '/' + method;
}

// Parse J&C response — always try JSON first (J&C replies text/plain with JSON body),
// unwrap ASMX {"d": ...} wrapper, fall back to surfacing raw text on failure.
async function jncParseResponse(r) {
  const text = await r.text();
  console.log(`[J&C] HTTP ${r.status} raw: ${text.slice(0, 500)}`);
  try {
    let parsed = JSON.parse(text);
    // ASMX ScriptService wraps response in {"d": "..."}
    if (parsed && parsed.d !== undefined) {
      parsed = typeof parsed.d === 'string' ? JSON.parse(parsed.d) : parsed.d;
    }
    return { status: r.status, data: parsed };
  } catch {
    // Not JSON — likely HTML error page
    const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    return { status: r.status, data: { error: `Unexpected response (HTTP ${r.status}): ${plain || text.slice(0, 200)}` } };
  }
}

app.post('/api/jnc/transaction', async (req, res) => {
  const cfg = await getJncConfig(req);
  if (!cfg) return res.status(400).json({ error: 'J&C DuitNow QR not configured or disabled' });
  const { amount, referenceNo } = req.body;
  if (!amount || !referenceNo) return res.status(400).json({ error: 'amount and referenceNo required' });

  const timestamp = jncTimestamp();
  const amtStr = parseFloat(amount).toFixed(2);
  // Signature combo: Amount + ApplicationCode + MerchantCode + ReferenceNo + TerminalCode + Timestamp
  const combo = `${amtStr}${cfg.appCode}${cfg.merchantCode}${referenceNo}${cfg.terminalCode}${timestamp}`;
  const signature = jncHmac(cfg.secretKey, combo);

  const payload = {
    Amount: parseFloat(amtStr),
    ApplicationCode: cfg.appCode,
    MerchantCode: cfg.merchantCode,
    ReferenceNo: referenceNo,
    TerminalCode: cfg.terminalCode,
    Timestamp: timestamp,
    Signature: signature,
  };
  if (cfg.callbackUrl) payload.CallbackUrl = cfg.callbackUrl;

  try {
    const r = await fetch(jncUrl(cfg.baseUrl, 'Transaction'), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
    const { status, data } = await jncParseResponse(r);
    res.status(status).json(data);
  } catch (e) {
    res.status(502).json({ error: `J&C unreachable: ${e.message}` });
  }
});

app.post('/api/jnc/check', async (req, res) => {
  const cfg = await getJncConfig(req);
  if (!cfg) return res.status(400).json({ error: 'J&C DuitNow QR not configured or disabled' });
  const { referenceNo } = req.body;
  if (!referenceNo) return res.status(400).json({ error: 'referenceNo required' });

  const timestamp = jncTimestamp();
  // Signature combo: ApplicationCode + MerchantCode + ReferenceNo + TerminalCode + Timestamp
  const combo = `${cfg.appCode}${cfg.merchantCode}${referenceNo}${cfg.terminalCode}${timestamp}`;
  const signature = jncHmac(cfg.secretKey, combo);

  const payload = {
    ApplicationCode: cfg.appCode,
    MerchantCode: cfg.merchantCode,
    ReferenceNo: referenceNo,
    TerminalCode: cfg.terminalCode,
    Timestamp: timestamp,
    Signature: signature,
  };

  try {
    const r = await fetch(jncUrl(cfg.baseUrl, 'CheckQRTransaction'), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
    const { status, data } = await jncParseResponse(r);
    res.status(status).json(data);
  } catch (e) {
    res.status(502).json({ error: `J&C unreachable: ${e.message}` });
  }
});

app.post('/api/jnc/cancel', async (req, res) => {
  const cfg = await getJncConfig(req);
  if (!cfg) return res.status(400).json({ error: 'J&C DuitNow QR not configured or disabled' });
  const { transactionNo } = req.body;
  if (!transactionNo) return res.status(400).json({ error: 'transactionNo required' });

  const timestamp = jncTimestamp();
  // Signature combo: ApplicationCode + MerchantCode + TerminalCode + Timestamp + TransactionNo
  const combo = `${cfg.appCode}${cfg.merchantCode}${cfg.terminalCode}${timestamp}${transactionNo}`;
  const signature = jncHmac(cfg.secretKey, combo);

  const payload = {
    ApplicationCode: cfg.appCode,
    MerchantCode: cfg.merchantCode,
    TerminalCode: cfg.terminalCode,
    Timestamp: timestamp,
    TransactionNo: transactionNo,
    Signature: signature,
  };

  try {
    const r = await fetch(jncUrl(cfg.baseUrl, 'Cancellation'), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
    const { status, data } = await jncParseResponse(r);
    res.status(status).json(data);
  } catch (e) {
    res.status(502).json({ error: `J&C unreachable: ${e.message}` });
  }
});

// ─── REST API: Network Info ───────────────────────────────────────────────────

app.get('/api/network', (req, res) => {
  const { networkInterfaces } = require('os');
  const ips = [];
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
    }
  }
  const port = PORT;
  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const urls = ips.map(ip => `http://${ip}:${port}`);
  if (railwayDomain) urls.unshift(`https://${railwayDomain}`);
  res.json({ ips, port, urls });
});

// ─── REST API: Manual Cloud Sync ──────────────────────────────────────────────

app.post('/api/sync', async (req, res) => {
  if (!cloudSync) return res.status(400).json({ error: 'Cloud sync not configured' });
  try {
    // Sync all order history
    const history = await req.store.getOrderHistory();
    for (const order of history) cloudSync.syncOrder(order);
    // Sync settings + menu
    cloudSync.syncSettings(await req.store.getSettings());
    cloudSync.syncMenu(await req.store.getMenuItems());
    res.json({ ok: true, orders: history.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── REST API: Print (thermal printer via TCP) ───────────────────────────────

const net = require('net');
const { createCanvas, registerFont } = require('canvas');

// Register Chinese font for canvas rendering (needed for CJK in receipts/slips)
try {
  registerFont(path.join(__dirname, 'fonts', 'NotoSansSC-Regular.ttf'), { family: 'Noto Sans SC' });
} catch (e) {
  console.warn('[print] Could not register Chinese font:', e.message);
}

const ESC_BYTE = 0x1B, GS_BYTE = 0x1D, LF_BYTE = 0x0A;
const LINE_WIDTH = 48; // characters per line at normal size on 80mm printer
const IMG_WIDTH_58  = 384; // pixels for 58mm printer (48mm printable × 8 dots/mm)
const IMG_WIDTH_80  = 576; // pixels for 80mm printer (72mm printable × 8 dots/mm)
const isCloud = !!process.env.RAILWAY_PUBLIC_DOMAIN;

// ─── ESC/POS helpers ─────────────────────────────────────────────────────────

function hasCJK(s) {
  return /[\u2E80-\u9FFF\uF900-\uFAFF]/.test(s);
}

// Calculate display width (CJK chars = 2 columns, ASCII = 1)
function strWidth(s) {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 0x7F ? 2 : 1;
  return w;
}

// Truncate string to fit within maxCols display columns
function truncate(s, maxCols) {
  let w = 0, i = 0;
  for (const ch of s) {
    const cw = ch.charCodeAt(0) > 0x7F ? 2 : 1;
    if (w + cw > maxCols - 2) return s.slice(0, i) + '..';
    w += cw;
    i += ch.length;
  }
  return s;
}

// Pad/align a left-right pair on one line
function lrLine(left, right, cols) {
  cols = cols || LINE_WIDTH;
  const rw = strWidth(right);
  const maxLeft = cols - rw - 1;
  let l = strWidth(left) > maxLeft ? truncate(left, maxLeft) : left;
  const gap = cols - strWidth(l) - rw;
  return l + ' '.repeat(Math.max(gap, 1)) + right;
}

// ─── Full-page raster printing (GS v 0) ──────────────────────────────────────
// Renders entire receipt/slip as a single canvas image, then sends as
// row-based raster bitmap. Works on virtually all thermal printers.

const PRINT_FONT = '"Noto Sans SC","SimSun","Microsoft YaHei","SimHei","Arial","sans-serif"';

function createRenderer(width) {
  // Scale fonts to paper width: 384px→28/36/48px, 576px→24/32/42px
  const FONT_NORMAL = width >= 576 ? 24 : 28;
  const FONT_MEDIUM = width >= 576 ? 32 : 36;
  const FONT_BIG    = width >= 576 ? 42 : 48;
  const LINE_PAD    = width >= 576 ? 6 : 8;
  let y = 8; // top margin
  const ops = [];

  // Draw text with thickness — all text is bold; emphasized text gets double-strike
  function drawText(ctx, text, x, yPos, emphasized) {
    ctx.fillText(text, x, yPos);
    ctx.fillText(text, x + 0.5, yPos);   // slight offset for thicker base stroke
    if (emphasized) {
      ctx.fillText(text, x + 1, yPos);   // extra right
      ctx.fillText(text, x, yPos + 1);   // extra down
      ctx.fillText(text, x + 1, yPos + 1); // diagonal
    }
  }

  return {
    text(text, opts = {}) {
      const fontSize = opts.big ? FONT_BIG : opts.medium ? FONT_MEDIUM : FONT_NORMAL;
      ops.push({ type: 'text', text, y, fontSize, bold: !!opts.bold, align: opts.align || 'left' });
      y += fontSize + LINE_PAD;
    },
    lr(left, right, opts = {}) {
      const fontSize = opts.big ? FONT_BIG : opts.medium ? FONT_MEDIUM : FONT_NORMAL;
      ops.push({ type: 'lr', left, right, y, fontSize, bold: !!opts.bold });
      y += fontSize + LINE_PAD;
    },
    dash() {
      ops.push({ type: 'dash', y: y + 4 });
      y += 14;
    },
    space(px) { y += px || 8; },
    render() {
      const height = y + 8;
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);

      for (const op of ops) {
        ctx.fillStyle = '#000';
        ctx.textBaseline = 'top';
        if (op.type === 'text') {
          // All text renders bold; emphasized (op.bold) gets double-strike
          ctx.font = `bold ${op.fontSize}px ${PRINT_FONT}`;
          let x = 4;
          if (op.align === 'center') x = (width - ctx.measureText(op.text).width) / 2;
          else if (op.align === 'right') x = width - ctx.measureText(op.text).width - 4;
          drawText(ctx, op.text, x, op.y, op.bold);
        } else if (op.type === 'lr') {
          ctx.font = `bold ${op.fontSize}px ${PRINT_FONT}`;
          const rw = ctx.measureText(op.right).width;
          const rx = width - rw - 4;
          const maxLeftW = rx - 8 - 4; // leave 8px gap between left and right
          let left = op.left;
          if (ctx.measureText(left).width > maxLeftW && maxLeftW > 30) {
            while (ctx.measureText(left + '..').width > maxLeftW && left.length > 1) left = left.slice(0, -1);
            left = left + '..';
          }
          drawText(ctx, left, 4, op.y, op.bold);
          drawText(ctx, op.right, rx, op.y, op.bold);
        } else if (op.type === 'dash') {
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 3;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(0, op.y);
          ctx.lineTo(width, op.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      return canvas;
    },
  };
}

// Convert canvas to GS v 0 raster bit image, sent in strips to avoid printer buffer overflow.
// Most thermal printers have limited receive buffers (~4-12KB); a full receipt image can be
// 20-50KB, causing garbage output. Sending in 200-line strips keeps each command small.
function canvasToGSv0(canvas) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const bytesPerRow = Math.ceil(width / 8);
  const STRIP_H = 200; // rows per strip — keeps each GS v 0 command under ~10KB
  const parts = [];

  for (let yOff = 0; yOff < height; yOff += STRIP_H) {
    const stripH = Math.min(STRIP_H, height - yOff);
    const xL = bytesPerRow & 0xFF, xH = (bytesPerRow >> 8) & 0xFF;
    const yL = stripH & 0xFF, yH = (stripH >> 8) & 0xFF;
    parts.push(Buffer.from([GS_BYTE, 0x76, 0x30, 0x00, xL, xH, yL, yH]));

    const bitmap = Buffer.alloc(bytesPerRow * stripH);
    for (let row = 0; row < stripH; row++) {
      const srcRow = yOff + row;
      for (let x = 0; x < width; x++) {
        const idx = (srcRow * width + x) * 4;
        const gray = data[idx] * 0.299 + data[idx+1] * 0.587 + data[idx+2] * 0.114;
        if (gray < 128) {
          bitmap[row * bytesPerRow + Math.floor(x / 8)] |= (0x80 >> (x % 8));
        }
      }
    }
    parts.push(bitmap);
  }

  return Buffer.concat(parts);
}

function buildEscPos(job, imgWidth) {
  const width = imgWidth || IMG_WIDTH_58;
  const parts = [];
  const init = Buffer.from([ESC_BYTE, 0x40]);           // ESC @ — init
  const feed = Buffer.from([ESC_BYTE, 0x64, 3]);        // feed 3 lines
  const cut  = Buffer.from([GS_BYTE, 0x56, 1]);         // partial cut

  const r = createRenderer(width);

  if (job.type === 'test') {
    r.text('TEST PRINT', { bold: true, big: true, align: 'center' });
    r.space();
    r.text('Printer is working!', { align: 'center' });
    r.text(`IP: ${job.printerIp || '?'}`, { align: 'center' });
    r.text(`Port: ${job.printerPort || 9100}`, { align: 'center' });
    r.text(new Date().toLocaleString(), { align: 'center' });
    r.dash();

  } else if (job.type === 'orderSlip') {
    const d = job.data;
    const ol = d.labels || {};
    r.lr(d.dateTime || '', d.table, { bold: true, big: true });
    r.text(d.isUpdate ? (ol.orderUpdate || 'ORDER UPDATE') : (ol.newOrder || 'NEW ORDER'), { bold: true });
    if (d.cashier) r.text(`${ol.cashier || 'Cashier'}: ${d.cashier}`);
    if (d.pax > 0) r.text(`Pax: ${d.pax}`);
    r.dash();
    (d.items || []).forEach((item, idx) => {
      const label = `${item.qty}x  ${item.nameZh || item.nameEn || ''}`;
      r.text(label, { bold: true });
      if (item.nameEn && item.nameZh) r.text(`    ${item.nameEn}`);
      const mods = Array.isArray(item.mods) ? item.mods : (item.mods ? [item.mods] : []);
      mods.forEach(m => { if (m) r.text(`    -${m}`); });
      if (item.notes) r.text(`    *${item.notes}`);
      if (idx < d.items.length - 1) r.dash();
    });
    r.dash();

  } else if (job.type === 'receipt') {
    const d = job.data;
    const rl = d.labels || {};
    const cur = d.currency || 'RM';
    r.text(d.shopName || 'BKT House', { bold: true, medium: true, align: 'center' });
    if (d.shopAddress) r.text(d.shopAddress, { align: 'center' });
    r.text(rl.officialReceipt || 'Official Receipt', { align: 'center' });
    r.text(rl.receipt || 'RECEIPT', { bold: true, align: 'center' });
    r.dash();
    r.lr(rl.receiptNo || 'Receipt No', d.receiptNo || '');
    r.lr(rl.table || 'Table', d.table || '');
    r.lr(rl.date || 'Date', d.dateStr || '');
    r.lr(rl.time || 'Time', d.timeStr || '');
    if (d.cashier) r.lr(rl.servedBy || 'Served by', d.cashier);
    r.dash();
    (d.items || []).forEach(item => {
      r.lr(`${item.qty}x ${item.nameZh || ''}`, `${cur}${item.price}`, { bold: true });
      if (item.nameEn) r.text(`   ${item.nameEn}`);
      if (item.mods)   r.text(`   [${item.mods}]`);
      if (item.notes)  r.text(`   * ${item.notes}`);
    });
    r.dash();
    r.lr(rl.subtotal || 'Subtotal', `${cur}${d.subtotal || d.total}`);
    if (d.sst) r.lr(`${rl.sst || 'SST'} (${d.sstRate || 6}%)`, `${cur}${d.sst}`);
    if (d.svc) r.lr(`${rl.service || 'Service'} (${d.svcRate || 10}%)`, `${cur}${d.svc}`);
    r.lr(rl.total || 'TOTAL', `${cur}${d.total}`, { bold: true, medium: true });
    r.dash();
    r.lr(rl.payment || 'Payment', d.payLabel || '');
    r.space();
    r.text(d.lang === 'zh' ? '感谢您的光临！' : 'Thank you for dining with us!', { align: 'center' });
    r.text(d.lang === 'zh' ? '欢迎再来 :)' : 'Please come again :)', { align: 'center' });
    r.space(60);

  } else if (job.type === 'orderCheck') {
    const d = job.data;
    const cur = d.currency || 'RM';
    r.text(d.shopName || 'BKT House', { bold: true, medium: true, align: 'center' });
    r.text(d.lang === 'zh' ? '消费清单' : 'ORDER CHECK', { bold: true, align: 'center' });
    r.dash();
    r.lr(d.lang === 'zh' ? '桌号' : 'Table', d.table || '');
    r.lr(d.lang === 'zh' ? '日期' : 'Date', d.dateStr || '');
    r.lr(d.lang === 'zh' ? '时间' : 'Time', d.timeStr || '');
    if (d.cashier) r.lr(d.lang === 'zh' ? '服务员' : 'Served by', d.cashier);
    r.dash();
    (d.items || []).forEach(item => {
      r.lr(`${item.qty}x ${item.nameZh || ''}`, `${cur}${item.price}`, { bold: true });
      if (item.nameEn) r.text(`   ${item.nameEn}`);
      if (item.mods)   r.text(`   [${item.mods}]`);
      if (item.notes)  r.text(`   * ${item.notes}`);
    });
    r.dash();
    r.lr(d.lang === 'zh' ? '小计' : 'Subtotal', `${cur}${d.subtotal || d.total}`);
    if (d.sst) r.lr(`SST (${d.sstRate || 6}%)`, `${cur}${d.sst}`);
    if (d.svc) r.lr(`Service (${d.svcRate || 10}%)`, `${cur}${d.svc}`);
    r.lr(d.lang === 'zh' ? '总计' : 'TOTAL', `${cur}${d.total}`, { bold: true, medium: true });
    r.dash();
    r.text(d.lang === 'zh' ? '* 此非正式收据' : '* This is not an official receipt', { align: 'center' });

  } else if (job.type === 'card_slip') {
    const d = job.data;
    const cur = d.currency || 'RM';
    const title = d.isEwallet ? 'E-WALLET SALE' : 'SALE';
    r.text(d.shopName || 'BKT House', { bold: true, medium: true, align: 'center' });
    if (d.shopAddress) r.text(d.shopAddress, { align: 'center' });
    r.text(title, { bold: true, align: 'center' });
    r.dash();
    if (d.tid)     r.lr('TID',        d.tid);
    if (d.mid)     r.lr('MID',        d.mid);
    if (d.date && d.time) r.lr('DATE/TIME', `${d.date} ${d.time}`);
    else {
      if (d.date)  r.lr('DATE',       d.date);
      if (d.time)  r.lr('TIME',       d.time);
    }
    r.dash();
    if (d.batch)   r.lr('BATCH NO',   d.batch);
    if (d.trace)   r.lr('TRACE NO',   d.trace);
    if (d.invoice) r.lr('INVOICE NO', d.invoice);
    r.dash();
    if (d.isEwallet) {
      // E-wallet specific fields
      if (d.walletType) r.lr('E-WALLET TYPE', d.walletType);
      if (d.txnId) {
        // Long transaction IDs: label on one line, value on next
        if (d.txnId.length > 12) {
          r.text('TRANSACTION ID:', {});
          r.text(d.txnId, { align: 'center' });
        } else {
          r.lr('TRANSACTION ID', d.txnId);
        }
      }
      if (d.apprCode) r.lr('APPR CODE',   d.apprCode);
      if (d.respCode) r.lr('RESP CODE',   d.respCode);
    } else {
      // Card specific fields
      if (d.cardNo)   r.lr('CARD NO',    d.cardNo);
      if (d.entry)    r.lr('ENTRY',      d.entry);
      if (d.app)      r.lr('APP',        d.app);
      r.dash();
      if (d.apprCode) r.lr('APPR CODE',  d.apprCode);
      if (d.respCode) r.lr('RESP CODE',  d.respCode);
      if (d.refNo)    r.lr('REF NO',     d.refNo);
      if (d.ac)       r.lr('AC',         d.ac);
      if (d.tvr)      r.lr('TVR',        d.tvr);
    }
    r.dash();
    r.lr('AMOUNT', `${cur} ${d.amount}`, { bold: true });
    r.dash();
    r.text('NO SIGNATURE REQUIRED', { align: 'center' });
    r.dash();
    const copyLabel = d.copyType || 'CUSTOMER COPY';
    r.text(`--- ${copyLabel} ---`, { bold: true, align: 'center' });
  }

  const canvas = r.render();
  const raster = canvasToGSv0(canvas);

  return Buffer.concat([init, raster, feed, cut]);
}

function sendTcpData(ip, port, data) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(port, ip, () => {
      sock.end(data, resolve);
    });
    sock.setTimeout(5000);
    sock.on('timeout', () => { sock.destroy(); reject(new Error('timeout')); });
    sock.on('error', reject);
  });
}

app.post('/api/print', async (req, res) => {
  try {
    const settings    = await req.store.getSettings();
    const printerIp   = settings.printerIp;
    const printerPort = parseInt(settings.printerPort, 10) || 9100;
    const printerWidth = settings.printerWidth === '80' ? IMG_WIDTH_80 : IMG_WIDTH_58;

    const job = req.body;
    job.printerIp   = job.printerIp || printerIp;
    job.printerPort = job.printerPort || printerPort;

    const escpos = buildEscPos(job, printerWidth);
    const escposB64 = escpos.toString('base64');
    console.log(`[print] type=${job.type} size=${escpos.length}B width=${printerWidth}px → ${printerIp || 'builtin'}:${printerPort}`);

    // No IP — return ESC/POS bytes for client-side built-in printer
    if (!printerIp) {
      return res.json({ ok: false, escpos: escposB64 });
    }

    // On cloud, skip TCP (printer is on local network, not reachable from cloud)
    if (isCloud) {
      return res.json({ ok: false, escpos: escposB64 });
    }

    // On local network, try direct TCP
    let sent = false;
    try {
      await sendTcpData(printerIp, printerPort, escpos);
      sent = true;
    } catch (_) {}

    if (sent) {
      res.json({ ok: true, escpos: escposB64 });
    } else {
      res.status(502).json({ error: 'TCP send failed', escpos: escposB64 });
    }
  } catch (e) {
    res.status(500).json({ error: `Print failed: ${e.message}` });
  }
});

// ─── Cloud Sync (background backup to MongoDB) ──────────────────────────────
// When running locally (file store), sync order history + settings to cloud
// MongoDB after each payment. Queues failed syncs and retries.

let cloudSync = null; // assigned in start() if SYNC_MONGODB_URI is set

function createCloudSync(uri) {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri);
  let db = null;
  let connected = false;
  const queue = []; // pending sync items
  let flushing = false;

  async function ensureConnected() {
    if (connected) return true;
    try {
      await client.connect();
      db = client.db('pos');
      await db.collection('orderHistory').createIndex({ timestamp: -1 });
      connected = true;
      console.log('[sync] Cloud MongoDB connected');
      return true;
    } catch (e) {
      console.error('[sync] Cloud MongoDB connect failed:', e.message);
      return false;
    }
  }

  async function flush() {
    if (flushing || queue.length === 0) return;
    flushing = true;
    try {
      if (!await ensureConnected()) { flushing = false; return; }
      while (queue.length > 0) {
        const item = queue[0];
        try {
          if (item.type === 'orderHistory') {
            // Upsert by order id to avoid duplicates
            await db.collection('orderHistory').replaceOne(
              { id: item.data.id }, item.data, { upsert: true }
            );
          } else if (item.type === 'settings') {
            await db.collection('settings').replaceOne(
              { _id: 'main' }, { _id: 'main', ...item.data }, { upsert: true }
            );
          } else if (item.type === 'menu') {
            await db.collection('settings').replaceOne(
              { _id: 'menu' }, { _id: 'menu', items: item.data }, { upsert: true }
            );
          }
          queue.shift(); // success — remove from queue
        } catch (e) {
          console.error('[sync] Failed to sync item:', e.message);
          connected = false;
          break; // retry later
        }
      }
    } finally {
      flushing = false;
    }
  }

  // Retry queued items every 60 seconds
  setInterval(() => { if (queue.length > 0) flush(); }, 60000);

  return {
    syncOrder(order)      { queue.push({ type: 'orderHistory', data: order }); return flush(); },
    syncSettings(s)       { queue.push({ type: 'settings', data: s }); return flush(); },
    syncMenu(items)       { queue.push({ type: 'menu', data: items }); return flush(); },
    queueLength()         { return queue.length; },
    async close()         { if (connected) await client.close(); },
  };
}

// ─── Start ────────────────────────────────────────────────────────────────────

let store; // assigned in start()

async function cleanupStaleBills(s) {
  try {
    const bills = await s.getAllBills();
    for (const [table, bill] of Object.entries(bills)) {
      if (!bill.items || bill.items.length === 0) {
        await s.deleteBill(table);
      }
    }
    console.log('Stale bill cleanup complete');
  } catch (e) {
    console.error('Stale bill cleanup error:', e.message);
  }
}

async function start() {
  if (isSaasMode) {
    // ── SaaS multi-tenant mode ──
    const { MongoClient } = require('mongodb');
    saasClient = new MongoClient(process.env.MONGODB_URI);
    await saasClient.connect();
    saasDb = saasClient.db('saas');
    await saasDb.collection('tenants').createIndex({ slug: 1 }, { unique: true });
    console.log('SaaS mode: connected to MongoDB, multi-tenant active');

    // Pre-warm stores for all active tenants and sync shop names
    const tenants = await saasDb.collection('tenants').find({ status: 'active' }).toArray();
    for (const t of tenants) {
      const ts = getTenantStore(t.slug, t.dbName);
      await ts.connect();
      // Ensure shop name/address is synced to tenant settings
      const settings = await ts.getSettings();
      if (!settings.shopName || settings.shopName !== t.name) {
        settings.shopName = t.name;
        settings.shopAddress = t.address || settings.shopAddress || '';
        await ts.saveSettings(settings);
      }
    }
    console.log(`Pre-warmed ${tenants.length} tenant store(s)`);

    // Initialize demo database
    demoStore = createTenantStore('pos_demo');
    await demoStore.connect();
    console.log('Demo database ready (pos_demo)');
  } else {
    // ── Single-tenant mode (original behavior) ──
    store = process.env.SUPABASE_URL ? createSupabaseStore()
          : process.env.MONGODB_URI  ? createMongoStore()
          : createFileStore();
    await store.connect();
    await cleanupStaleBills(store);

    const existingUsers = await store.getUsers();
    if (!existingUsers || existingUsers.length === 0) {
      await store.saveUsers([{
        id: 'user_default',
        name: 'Admin',
        pin: '1234',
        role: 'super',
      }]);
      console.log('Seeded default super user (Admin / PIN 1234)');
    }

    // Cloud sync: when running locally (file store), sync to cloud MongoDB
    const syncUri = process.env.SYNC_MONGODB_URI;
    if (!process.env.MONGODB_URI && syncUri) {
      cloudSync = createCloudSync(syncUri);
      console.log('Cloud sync enabled (background backup to MongoDB)');
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    const { networkInterfaces } = require('os');
    let localIP = 'localhost';
    for (const ifaces of Object.values(networkInterfaces())) {
      for (const iface of ifaces) {
        if (iface.family === 'IPv4' && !iface.internal) { localIP = iface.address; break; }
      }
    }
    const mode = process.env.SUPABASE_URL ? 'Supabase (cloud)' : process.env.MONGODB_URI ? 'MongoDB (cloud)' : 'File (local)';
    const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
    const baseUrl = railwayDomain ? `https://${railwayDomain}` : `http://${localIP}:${PORT}`;
    console.log(`\nPOS Server running  [${mode}]`);
    console.log(`  POS            →  ${baseUrl}`);
    console.log(`  Kitchen Status →  ${baseUrl}/kds.html`);
    console.log(`  Kitchen Display→  ${baseUrl}/kds/\n`);
  });
}

process.on('SIGTERM', () => { server.close(async () => { if (cloudSync) await cloudSync.close(); store.close(); process.exit(0); }); });
process.on('SIGINT',  () => { server.close(async () => { if (cloudSync) await cloudSync.close(); store.close(); process.exit(0); }); });

start().catch(e => { console.error('Failed to start server:', e); process.exit(1); });
