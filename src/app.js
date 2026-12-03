'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { parsePriceNumeric } = require('./store');
const { hashToken, safeEqualHex } = require('./auth');
const { fetchLinkPreview } = require('./preview');

const MAX_BODY_BYTES = 256 * 1024;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_PRIORITIES = new Set(['high', 'normal', 'low']);
const UPLOAD_FILENAME_RE = /^[a-f0-9-]{36}\.(png|jpg|webp|gif)$/i;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function detectImageExtension(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  // GIF: GIF87a or GIF89a
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'gif';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Datei ist zu groß (maximal 5 MB).');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sanitizeText(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeOptionalUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProtocol = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withProtocol);
  } catch {
    const err = new Error('Bitte gib eine gültige Internetadresse (https://...) ein.');
    err.statusCode = 400;
    throw err;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error('Es sind nur http:// und https:// Links erlaubt.');
    err.statusCode = 400;
    throw err;
  }
  return parsed.toString().slice(0, 1200);
}

function sanitizeOptionalImageUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const localMatch = trimmed.match(/^\/?uploads\/([a-f0-9-]{36}\.(?:png|jpg|webp|gif))$/i);
  if (localMatch) {
    return `uploads/${localMatch[1].toLowerCase()}`;
  }
  return sanitizeOptionalUrl(trimmed);
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' https: http: data:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "script-src 'self'",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ')
  );
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  setSecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error('Anfrage ist zu groß.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        const err = new Error('Ungültiges JSON im Anfrage-Body.');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function parseReservationTokenHeader(req) {
  const raw = req.headers['x-reservation-tokens'];
  if (!raw || typeof raw !== 'string') return new Set();
  const tokens = raw
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length >= 16 && t.length <= 128)
    .slice(0, 100);
  return new Set(tokens.map(hashToken));
}

function projectItem(item, { isOwner, surpriseMode, visitorTokenHashes }) {
  const base = {
    id: item.id,
    title: item.title,
    url: item.url,
    price: item.price,
    priceNumeric: item.priceNumeric,
    category: item.category,
    priority: item.priority,
    imageUrl: item.imageUrl,
    note: item.note,
    order: item.order,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };

  if (isOwner && surpriseMode) {
    return {
      ...base,
      reserved: null,
      reservationHidden: true,
      reservedBy: null,
      reservedNote: null,
      reservedAt: null,
      isMine: false,
    };
  }

  const reservation = item.reservation || null;
  if (isOwner) {
    return {
      ...base,
      reserved: Boolean(reservation),
      reservationHidden: false,
      reservedBy: reservation?.by || '',
      reservedNote: reservation?.note || '',
      reservedAt: reservation?.reservedAt || null,
      isMine: false,
    };
  }

  let isMine = false;
  if (reservation && reservation.tokenHash && visitorTokenHashes.size > 0) {
    for (const candidateHash of visitorTokenHashes) {
      if (safeEqualHex(candidateHash, reservation.tokenHash)) {
        isMine = true;
        break;
      }
    }
  }

  return {
    ...base,
    reserved: Boolean(reservation),
    reservationHidden: false,
    reservedBy: null,
    reservedNote: null,
    reservedAt: reservation?.reservedAt || null,
    isMine,
  };
}

function createApp({ store, auth, publicDir = path.join(__dirname, '..', 'public') }) {
  const resolvedPublicDir = path.resolve(publicDir);
  const uploadsDir = path.resolve(store.dirPath, 'uploads');

  function requireOwner(req, res) {
    if (!auth.isAuthenticated(req)) {
      sendJson(res, 401, { error: 'Bitte melde dich zuerst mit deinem Passwort an.' });
      return false;
    }
    return true;
  }

  async function serveStatic(req, res, parsedUrl) {
    const rawPathname = parsedUrl.pathname;
    const targetPath = rawPathname === '/' ? '/index.html' : rawPathname;
    const normalized = path.posix.normalize(targetPath);
    if (normalized.includes('..')) {
      sendJson(res, 400, { error: 'Ungültiger Pfad.' });
      return;
    }

    const fullPath = path.resolve(resolvedPublicDir, `.${normalized}`);
    if (!fullPath.startsWith(resolvedPublicDir)) {
      sendJson(res, 403, { error: 'Zugriff verweigert.' });
      return;
    }

    let filePath = fullPath;
    try {
      const stat = await fsp.stat(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
    } catch {
      const ext = path.extname(normalized);
      if (!ext) {
        // Redirect subpath without trailing slash (e.g. /wunschzettel -> /wunschzettel/)
        // so relative assets (styles.css, app.js, api/...) resolve within the subpath.
        if (rawPathname !== '/' && !rawPathname.endsWith('/')) {
          setSecurityHeaders(res);
          res.writeHead(301, { Location: `${rawPathname}/${parsedUrl.search}` });
          res.end();
          return;
        }
        filePath = path.join(resolvedPublicDir, 'index.html');
      } else {
        // Support subpath reverse proxies that forward prefixes like /wunschzettel/styles.css
        const baseName = path.posix.basename(normalized);
        const fallbackPath = path.resolve(resolvedPublicDir, baseName);
        if (
          fallbackPath.startsWith(resolvedPublicDir) &&
          fs.existsSync(fallbackPath) &&
          fs.statSync(fallbackPath).isFile()
        ) {
          filePath = fallbackPath;
        } else {
          setSecurityHeaders(res);
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Nicht gefunden');
          return;
        }
      }
    }

    try {
      const content = await fsp.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      setSecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
        'Content-Length': content.length,
      });
      res.end(content);
    } catch {
      setSecurityHeaders(res);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Nicht gefunden');
    }
  }

  return async function requestHandler(req, res) {
    try {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const rawPathname = parsedUrl.pathname;
      const method = req.method.toUpperCase();

      const apiIdx = rawPathname.indexOf('/api/');
      if (apiIdx === -1) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'Methode nicht erlaubt.' });
          return;
        }
        // Serve uploaded product images (/uploads/<uuid>.<ext> or /<subpath>/uploads/<uuid>.<ext>)
        const uploadMatch = rawPathname.match(/(?:^|\/)uploads\/([^/]+)$/);
        if (uploadMatch) {
          const filename = uploadMatch[1];
          if (!UPLOAD_FILENAME_RE.test(filename)) {
            setSecurityHeaders(res);
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Nicht gefunden');
            return;
          }
          const imgPath = path.resolve(uploadsDir, filename);
          if (!imgPath.startsWith(uploadsDir)) {
            sendJson(res, 403, { error: 'Zugriff verweigert.' });
            return;
          }
          try {
            const content = await fsp.readFile(imgPath);
            const ext = path.extname(filename).toLowerCase();
            setSecurityHeaders(res);
            res.writeHead(200, {
              'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
              'Cache-Control': 'public, max-age=31536000, immutable',
              'Content-Length': content.length,
            });
            res.end(content);
          } catch {
            setSecurityHeaders(res);
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Nicht gefunden');
          }
          return;
        }
        await serveStatic(req, res, parsedUrl);
        return;
      }

      const pathname = rawPathname.slice(apiIdx);

      // ---- API ROUTES ----

      // GET /api/wishlist
      if (method === 'GET' && pathname === '/api/wishlist') {
        const data = store.getData();
        const isOwner = auth.isAuthenticated(req);
        const surpriseMode = Boolean(data.settings.surpriseMode);
        const visitorTokenHashes = parseReservationTokenHeader(req);
        const sortedItems = [...data.items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

        sendJson(res, 200, {
          settings: { ...data.settings },
          auth: {
            configured: auth.isConfigured(),
            authenticated: isOwner,
            managedByEnv: auth.isManagedByEnv(),
          },
          items: sortedItems.map((item) =>
            projectItem(item, { isOwner, surpriseMode, visitorTokenHashes })
          ),
        });
        return;
      }

      // POST /api/auth/setup
      if (method === 'POST' && pathname === '/api/auth/setup') {
        const body = await readJsonBody(req);
        await auth.setInitialPassword(body.password);
        const rawToken = auth.createSession();
        sendJson(
          res,
          201,
          { ok: true, authenticated: true },
          { 'Set-Cookie': auth.buildSessionCookie(rawToken, req) }
        );
        return;
      }

      // POST /api/auth/login
      if (method === 'POST' && pathname === '/api/auth/login') {
        if (!auth.isConfigured()) {
          sendJson(res, 400, {
            error: 'Es wurde noch kein Passwort eingerichtet. Bitte lege zuerst ein Passwort fest.',
          });
          return;
        }

        const clientIp = getClientIp(req);
        const limit = auth.checkRateLimit(clientIp);
        if (!limit.allowed) {
          sendJson(
            res,
            429,
            {
              error: `Zu viele Fehlversuche. Bitte warte ${limit.retryAfterSeconds} Sekunden.`,
            },
            { 'Retry-After': String(limit.retryAfterSeconds) }
          );
          return;
        }

        const body = await readJsonBody(req);
        if (!auth.verifyPassword(body.password)) {
          auth.recordFailedAttempt(clientIp);
          sendJson(res, 401, { error: 'Falsches Passwort.' });
          return;
        }

        auth.clearAttempts(clientIp);
        const rawToken = auth.createSession();
        sendJson(
          res,
          200,
          { ok: true, authenticated: true },
          { 'Set-Cookie': auth.buildSessionCookie(rawToken, req) }
        );
        return;
      }

      // POST /api/auth/logout
      if (method === 'POST' && pathname === '/api/auth/logout') {
        auth.destroySession(req);
        sendJson(
          res,
          200,
          { ok: true, authenticated: false },
          { 'Set-Cookie': auth.buildClearCookie() }
        );
        return;
      }

      // POST /api/auth/password
      if (method === 'POST' && pathname === '/api/auth/password') {
        if (!requireOwner(req, res)) return;
        const body = await readJsonBody(req);
        await auth.changePassword(body.currentPassword, body.newPassword);
        sendJson(res, 200, { ok: true });
        return;
      }

      // PUT /api/settings
      if (method === 'PUT' && pathname === '/api/settings') {
        if (!requireOwner(req, res)) return;
        const body = await readJsonBody(req);
        const title = sanitizeText(body.title, 100);
        if (!title) {
          sendJson(res, 400, { error: 'Bitte gib einen Titel für deinen Wunschzettel an.' });
          return;
        }
        const subtitle = sanitizeText(body.subtitle, 400);
        const occasion = sanitizeText(body.occasion, 80);
        const surpriseMode = Boolean(body.surpriseMode);

        const updated = await store.update((data) => {
          data.settings = {
            ...data.settings,
            title,
            subtitle,
            occasion,
            surpriseMode,
          };
          return { ...data.settings };
        });

        sendJson(res, 200, { settings: updated });
        return;
      }

      // POST /api/preview
      if (method === 'POST' && pathname === '/api/preview') {
        if (!requireOwner(req, res)) return;
        const body = await readJsonBody(req);
        try {
          const preview = await fetchLinkPreview(body.url);
          sendJson(res, 200, preview);
        } catch (previewErr) {
          sendJson(res, 422, { error: previewErr.message || 'Vorschau konnte nicht geladen werden.' });
        }
        return;
      }

      // POST /api/uploads (owner-only product image upload)
      if (method === 'POST' && pathname === '/api/uploads') {
        if (!requireOwner(req, res)) return;
        const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
        const ext = detectImageExtension(buf);
        if (!ext) {
          sendJson(res, 400, {
            error: 'Ungültiges Bildformat. Erlaubt sind PNG, JPG, WebP und GIF.',
          });
          return;
        }
        await fsp.mkdir(uploadsDir, { recursive: true });
        const filename = `${crypto.randomUUID()}.${ext}`;
        await fsp.writeFile(path.join(uploadsDir, filename), buf);
        sendJson(res, 201, { imageUrl: `uploads/${filename}` });
        return;
      }

      // GET /api/export
      if (method === 'GET' && pathname === '/api/export') {
        if (!requireOwner(req, res)) return;
        const data = store.getData();
        const surpriseMode = Boolean(data.settings.surpriseMode);
        const exportPayload = {
          exportedAt: new Date().toISOString(),
          settings: { ...data.settings },
          items: data.items.map((item) => ({
            title: item.title,
            url: item.url,
            price: item.price,
            category: item.category,
            priority: item.priority,
            imageUrl: item.imageUrl,
            note: item.note,
            ...(surpriseMode
              ? {}
              : {
                  reserved: Boolean(item.reservation),
                  reservedBy: item.reservation?.by || '',
                  reservedNote: item.reservation?.note || '',
                  reservedAt: item.reservation?.reservedAt || null,
                }),
          })),
        };
        sendJson(res, 200, exportPayload, {
          'Content-Disposition': 'attachment; filename="wunschzettel-backup.json"',
        });
        return;
      }

      // POST /api/items
      if (method === 'POST' && pathname === '/api/items') {
        if (!requireOwner(req, res)) return;
        const body = await readJsonBody(req);
        const title = sanitizeText(body.title, 180);
        if (!title) {
          sendJson(res, 400, { error: 'Bitte gib einen Namen für den Wunsch an.' });
          return;
        }
        const url = sanitizeOptionalUrl(body.url);
        const imageUrl = sanitizeOptionalImageUrl(body.imageUrl);
        const price = sanitizeText(body.price, 40);
        const category = sanitizeText(body.category, 40) || 'Sonstiges';
        const priority = ALLOWED_PRIORITIES.has(body.priority) ? body.priority : 'normal';
        const note = sanitizeText(body.note, 500);
        const now = new Date().toISOString();

        const created = await store.update((data) => {
          const maxOrder = data.items.reduce((acc, it) => Math.max(acc, it.order ?? 0), -1);
          const item = {
            id: crypto.randomUUID(),
            title,
            url,
            price,
            priceNumeric: parsePriceNumeric(price),
            category,
            priority,
            imageUrl,
            note,
            order: maxOrder + 1,
            createdAt: now,
            updatedAt: now,
            reservation: null,
          };
          data.items.push(item);
          return item;
        });

        const surpriseMode = Boolean(store.getData().settings.surpriseMode);
        sendJson(res, 201, {
          item: projectItem(created, {
            isOwner: true,
            surpriseMode,
            visitorTokenHashes: new Set(),
          }),
        });
        return;
      }

      // POST /api/items/reorder
      if (method === 'POST' && pathname === '/api/items/reorder') {
        if (!requireOwner(req, res)) return;
        const body = await readJsonBody(req);
        if (!Array.isArray(body.orderedIds)) {
          sendJson(res, 400, { error: 'orderedIds muss ein Array sein.' });
          return;
        }
        await store.update((data) => {
          const orderMap = new Map(body.orderedIds.map((id, idx) => [String(id), idx]));
          let fallback = body.orderedIds.length;
          for (const item of data.items) {
            if (orderMap.has(item.id)) {
              item.order = orderMap.get(item.id);
            } else {
              item.order = fallback++;
            }
          }
          data.items.sort((a, b) => a.order - b.order);
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      // Match /api/items/:id and /api/items/:id/(reserve|unreserve)
      const itemMatch = pathname.match(/^\/api\/items\/([^/]+)(?:\/(reserve|unreserve))?$/);
      if (itemMatch) {
        const itemId = decodeURIComponent(itemMatch[1]);
        const action = itemMatch[2] || null;

        // PUT /api/items/:id
        if (!action && method === 'PUT') {
          if (!requireOwner(req, res)) return;
          const body = await readJsonBody(req);
          const title = sanitizeText(body.title, 180);
          if (!title) {
            sendJson(res, 400, { error: 'Bitte gib einen Namen für den Wunsch an.' });
            return;
          }
          const url = sanitizeOptionalUrl(body.url);
          const imageUrl = sanitizeOptionalImageUrl(body.imageUrl);
          const price = sanitizeText(body.price, 40);
          const category = sanitizeText(body.category, 40) || 'Sonstiges';
          const priority = ALLOWED_PRIORITIES.has(body.priority) ? body.priority : 'normal';
          const note = sanitizeText(body.note, 500);

          const updated = await store.update((data) => {
            const item = data.items.find((i) => i.id === itemId);
            if (!item) {
              const err = new Error('Wunsch wurde nicht gefunden.');
              err.statusCode = 404;
              throw err;
            }
            item.title = title;
            item.url = url;
            item.imageUrl = imageUrl;
            item.price = price;
            item.priceNumeric = parsePriceNumeric(price);
            item.category = category;
            item.priority = priority;
            item.note = note;
            item.updatedAt = new Date().toISOString();
            return item;
          });

          const surpriseMode = Boolean(store.getData().settings.surpriseMode);
          sendJson(res, 200, {
            item: projectItem(updated, {
              isOwner: true,
              surpriseMode,
              visitorTokenHashes: new Set(),
            }),
          });
          return;
        }

        // DELETE /api/items/:id
        if (!action && method === 'DELETE') {
          if (!requireOwner(req, res)) return;
          await store.update((data) => {
            const idx = data.items.findIndex((i) => i.id === itemId);
            if (idx === -1) {
              const err = new Error('Wunsch wurde nicht gefunden.');
              err.statusCode = 404;
              throw err;
            }
            data.items.splice(idx, 1);
          });
          sendJson(res, 200, { ok: true });
          return;
        }

        // POST /api/items/:id/reserve
        if (action === 'reserve' && method === 'POST') {
          const body = await readJsonBody(req);
          const by = sanitizeText(body.by, 80);
          const note = sanitizeText(body.note, 300);
          const rawToken = crypto.randomBytes(24).toString('hex');
          const tokenHash = hashToken(rawToken);

          const updated = await store.update((data) => {
            const item = data.items.find((i) => i.id === itemId);
            if (!item) {
              const err = new Error('Wunsch wurde nicht gefunden.');
              err.statusCode = 404;
              throw err;
            }
            if (item.reservation) {
              const err = new Error('Dieser Wunsch wurde bereits reserviert.');
              err.statusCode = 409;
              throw err;
            }
            item.reservation = {
              tokenHash,
              by,
              note,
              reservedAt: new Date().toISOString(),
            };
            return item;
          });

          sendJson(res, 200, {
            ok: true,
            reservationToken: rawToken,
            item: projectItem(updated, {
              isOwner: false,
              surpriseMode: false,
              visitorTokenHashes: new Set([tokenHash]),
            }),
          });
          return;
        }

        // POST /api/items/:id/unreserve
        if (action === 'unreserve' && method === 'POST') {
          const body = await readJsonBody(req);
          const isOwner = auth.isAuthenticated(req);
          const surpriseMode = Boolean(store.getData().settings.surpriseMode);
          const suppliedToken = typeof body.reservationToken === 'string' ? body.reservationToken.trim() : '';

          const updated = await store.update((data) => {
            const item = data.items.find((i) => i.id === itemId);
            if (!item) {
              const err = new Error('Wunsch wurde nicht gefunden.');
              err.statusCode = 404;
              throw err;
            }
            if (!item.reservation) {
              return item;
            }

            const ownerAllowed = isOwner && !surpriseMode;
            const visitorAllowed =
              suppliedToken.length >= 16 &&
              safeEqualHex(hashToken(suppliedToken), item.reservation.tokenHash);

            if (!ownerAllowed && !visitorAllowed) {
              const err = new Error('Du kannst nur deine eigene Reservierung aufheben.');
              err.statusCode = 403;
              throw err;
            }

            item.reservation = null;
            return item;
          });

          sendJson(res, 200, {
            ok: true,
            item: projectItem(updated, {
              isOwner,
              surpriseMode,
              visitorTokenHashes: new Set(),
            }),
          });
          return;
        }
      }

      sendJson(res, 404, { error: 'API-Endpunkt nicht gefunden.' });
    } catch (err) {
      const status = err.statusCode && Number.isInteger(err.statusCode) ? err.statusCode : 500;
      const message =
        status >= 500 && !err.statusCode
          ? err.message || 'Interner Serverfehler.'
          : err.message || 'Anfrage fehlgeschlagen.';
      sendJson(res, status, { error: message });
    }
  };
}

module.exports = { createApp };
