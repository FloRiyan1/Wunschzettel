'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_DATA = () => ({
  settings: {
    title: 'Mein Wunschzettel',
    subtitle:
      'Schön, dass du vorbeischaust! Klicke auf einen Wunsch, um zum Shop zu gelangen, oder reserviere ihn direkt, damit nichts doppelt geschenkt wird.',
    occasion: '',
    surpriseMode: true,
  },
  auth: null,
  items: [],
});

function parsePriceNumeric(priceStr) {
  if (typeof priceStr !== 'string') return null;
  const cleaned = priceStr.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;

  // Handle German format like "1.299,50" or "49,99" and English "49.99"
  let normalized = cleaned;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma > lastDot) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    normalized = cleaned.replace(/,/g, '');
  } else if (lastComma !== -1) {
    normalized = cleaned.replace(',', '.');
  }

  const num = Number.parseFloat(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
}

class WishlistStore {
  constructor(filePath) {
    this.filePath = path.resolve(filePath);
    this.dirPath = path.dirname(this.filePath);
    this._data = null;
    this._writeChain = Promise.resolve();
  }

  async init() {
    await fsp.mkdir(this.dirPath, { recursive: true });
    if (fs.existsSync(this.filePath)) {
      const raw = await fsp.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const defaults = DEFAULT_DATA();
      this._data = {
        settings: { ...defaults.settings, ...(parsed.settings || {}) },
        auth: parsed.auth || null,
        items: Array.isArray(parsed.items) ? parsed.items : [],
      };
    } else {
      this._data = DEFAULT_DATA();
      await this._persist();
    }
    return this._data;
  }

  getData() {
    if (!this._data) {
      throw new Error('Store not initialized');
    }
    return this._data;
  }

  async update(mutator) {
    const task = this._writeChain.then(async () => {
      const result = await mutator(this._data);
      await this._persist();
      return result;
    });
    // Keep chain alive even if mutator throws
    this._writeChain = task.catch(() => {});
    return task;
  }

  async _persist() {
    const payload = JSON.stringify(this._data, null, 2);
    const tmpPath = `${this.filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fsp.writeFile(tmpPath, payload, 'utf8');
    try {
      await fsp.rename(tmpPath, this.filePath);
    } catch (err) {
      // Fallback for transient Windows rename locks
      await fsp.copyFile(tmpPath, this.filePath);
      await fsp.unlink(tmpPath).catch(() => {});
    }
  }
}

module.exports = {
  WishlistStore,
  DEFAULT_DATA,
  parsePriceNumeric,
};
