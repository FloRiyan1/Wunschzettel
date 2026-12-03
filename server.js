'use strict';

const http = require('node:http');
const path = require('node:path');
const { WishlistStore } = require('./src/store');
const { AuthManager } = require('./src/auth');
const { createApp } = require('./src/app');

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'wishlist.json');

async function start() {
  const store = new WishlistStore(DATA_FILE);
  await store.init();

  const auth = new AuthManager(store);
  const handler = createApp({ store, auth });
  const server = http.createServer(handler);

  server.listen(PORT, HOST, () => {
    const displayHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(`\n✨ Wunschzettel läuft auf http://${displayHost}:${PORT}`);
    if (auth.isManagedByEnv()) {
      console.log('🔐 Passwort wird über die Umgebungsvariable ADMIN_PASSWORD verwaltet.');
    } else if (!auth.isConfigured()) {
      console.log('🔐 Noch kein Passwort eingerichtet — öffne die Seite und lege dein Passwort fest.');
    }
    console.log(`💾 Datendatei: ${store.filePath}\n`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Fehler beim Starten des Servers:', err);
    process.exit(1);
  });
}

module.exports = { start };
