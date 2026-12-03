'use strict';

const crypto = require('node:crypto');

const SESSION_COOKIE_NAME = 'wunschzettel_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 15; // 15 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 10;

function hashPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, saltHex, 64);
  return {
    salt: saltHex,
    hash: derived.toString('hex'),
  };
}

function verifyPasswordHash(password, authRecord) {
  if (!authRecord || typeof authRecord.salt !== 'string' || typeof authRecord.hash !== 'string') {
    return false;
  }
  const derived = crypto.scryptSync(password, authRecord.salt, 64);
  const expected = Buffer.from(authRecord.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader) {
  const result = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

class AuthManager {
  constructor(store, { envPassword = process.env.ADMIN_PASSWORD || '' } = {}) {
    this.store = store;
    this.envPassword = typeof envPassword === 'string' && envPassword.trim().length > 0
      ? envPassword.trim()
      : null;
    this.sessions = new Map(); // tokenHash -> { createdAt, expiresAt }
    this.attempts = new Map(); // ip -> { count, resetAt }
  }

  isConfigured() {
    if (this.envPassword) return true;
    const auth = this.store.getData().auth;
    return Boolean(auth && auth.hash && auth.salt);
  }

  isManagedByEnv() {
    return Boolean(this.envPassword);
  }

  checkRateLimit(clientKey) {
    const now = Date.now();
    const record = this.attempts.get(clientKey);
    if (!record || now > record.resetAt) {
      return { allowed: true, remaining: RATE_LIMIT_MAX_ATTEMPTS };
    }
    if (record.count >= RATE_LIMIT_MAX_ATTEMPTS) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((record.resetAt - now) / 1000),
      };
    }
    return { allowed: true, remaining: RATE_LIMIT_MAX_ATTEMPTS - record.count };
  }

  recordFailedAttempt(clientKey) {
    const now = Date.now();
    const record = this.attempts.get(clientKey);
    if (!record || now > record.resetAt) {
      this.attempts.set(clientKey, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    } else {
      record.count += 1;
    }
  }

  clearAttempts(clientKey) {
    this.attempts.delete(clientKey);
  }

  verifyPassword(password) {
    if (typeof password !== 'string' || password.length === 0) return false;
    if (this.envPassword) {
      const a = crypto.createHash('sha256').update(password).digest();
      const b = crypto.createHash('sha256').update(this.envPassword).digest();
      return crypto.timingSafeEqual(a, b);
    }
    return verifyPasswordHash(password, this.store.getData().auth);
  }

  async setInitialPassword(password) {
    if (this.isConfigured()) {
      const err = new Error('Passwort wurde bereits eingerichtet.');
      err.statusCode = 409;
      throw err;
    }
    if (typeof password !== 'string' || password.length < 6) {
      const err = new Error('Das Passwort muss mindestens 6 Zeichen lang sein.');
      err.statusCode = 400;
      throw err;
    }
    const hashed = hashPassword(password);
    await this.store.update((data) => {
      data.auth = {
        ...hashed,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  async changePassword(currentPassword, newPassword) {
    if (this.isManagedByEnv()) {
      const err = new Error(
        'Das Passwort wird über die Umgebungsvariable ADMIN_PASSWORD verwaltet und kann nicht im Browser geändert werden.'
      );
      err.statusCode = 400;
      throw err;
    }
    if (!this.verifyPassword(currentPassword)) {
      const err = new Error('Das aktuelle Passwort ist nicht korrekt.');
      err.statusCode = 401;
      throw err;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 6) {
      const err = new Error('Das neue Passwort muss mindestens 6 Zeichen lang sein.');
      err.statusCode = 400;
      throw err;
    }
    const hashed = hashPassword(newPassword);
    await this.store.update((data) => {
      data.auth = {
        ...hashed,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  createSession() {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    this.sessions.set(tokenHash, {
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    });
    return rawToken;
  }

  isAuthenticated(req) {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken) return false;
    const tokenHash = hashToken(rawToken);
    const session = this.sessions.get(tokenHash);
    if (!session) return false;
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(tokenHash);
      return false;
    }
    return true;
  }

  destroySession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (rawToken) {
      this.sessions.delete(hashToken(rawToken));
    }
  }

  buildSessionCookie(rawToken, req) {
    const isSecure =
      req.socket?.encrypted ||
      String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
    const maxAge = Math.floor(SESSION_TTL_MS / 1000);
    const parts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${maxAge}`,
    ];
    if (isSecure) parts.push('Secure');
    return parts.join('; ');
  }

  buildClearCookie() {
    return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  }
}

module.exports = {
  AuthManager,
  SESSION_COOKIE_NAME,
  hashPassword,
  verifyPasswordHash,
  hashToken,
  safeEqualHex,
  parseCookies,
};
