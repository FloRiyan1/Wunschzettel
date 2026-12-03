'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 3;

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  const family = net.isIP(clean);
  if (family === 4) {
    return isPrivateIpv4(clean);
  }
  if (family === 6) {
    if (clean === '::' || clean === '::1') return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    // Unique local fc00::/7 (fc.. or fd..)
    if (/^f[cd][0-9a-f]{2}:/.test(clean)) return true;
    // Link-local fe80::/10
    if (/^fe[89ab][0-9a-f]:/.test(clean)) return true;
    // Multicast ff00::/8
    if (clean.startsWith('ff')) return true;
    return false;
  }
  return true;
}

function parseSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Bitte gib eine gültige URL ein.');
  }
  let normalized = rawUrl.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) {
    normalized = `https://${normalized}`;
  }
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Die angegebene URL ist ungültig.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Es sind nur http:// und https:// Links erlaubt.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs mit eingebetteten Zugangsdaten sind nicht erlaubt.');
  }
  return parsed;
}

async function assertPublicHost(parsedUrl) {
  const host = parsedUrl.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Lokale oder interne Adressen können nicht abgerufen werden.');
  }

  const hostIp = host.replace(/^\[|\]$/g, '');
  if (net.isIP(hostIp)) {
    if (isPrivateIp(hostIp)) {
      throw new Error('Private oder lokale IP-Adressen sind nicht erlaubt.');
    }
    return;
  }

  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Die Domain konnte nicht aufgelöst werden.');
  }
  if (!addresses || addresses.length === 0) {
    throw new Error('Die Domain konnte nicht aufgelöst werden.');
  }
  for (const addr of addresses) {
    if (isPrivateIp(addr.address)) {
      throw new Error('Zieladresse verweist auf ein privates Netzwerk.');
    }
  }
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    euro: '€',
    auml: 'ä',
    ouml: 'ö',
    uuml: 'ü',
    Auml: 'Ä',
    Ouml: 'Ö',
    Uuml: 'Ü',
    szlig: 'ß',
    ndash: '–',
    mdash: '—',
  };
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => (name in named ? named[name] : full))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaTags(html) {
  const metas = Object.create(null);
  const metaRegex = /<meta\s+[^>]*>/gi;
  let match;
  while ((match = metaRegex.exec(html)) !== null) {
    const tag = match[0];
    const attrs = Object.create(null);
    const attrRegex = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let a;
    while ((a = attrRegex.exec(tag)) !== null) {
      const key = a[1].toLowerCase();
      const val = a[2] ?? a[3] ?? a[4] ?? '';
      attrs[key] = val;
    }
    const name = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    const content = attrs.content;
    if (name && content && !metas[name]) {
      metas[name] = decodeHtmlEntities(content);
    }
  }
  return metas;
}

function extractPriceFromJsonLd(html) {
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) queue.push(...node['@graph']);
        if (node.offers) {
          const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
          for (const offer of offers) {
            if (offer && (offer.price !== undefined || offer.lowPrice !== undefined)) {
              const amount = offer.price ?? offer.lowPrice;
              const currency = offer.priceCurrency || 'EUR';
              return formatPrice(amount, currency);
            }
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return '';
}

function formatPrice(amount, currency = 'EUR') {
  const str = String(amount).trim();
  if (!str) return '';
  const num = Number.parseFloat(str.replace(',', '.'));
  if (!Number.isFinite(num)) return str;
  const formatted = num.toFixed(2).replace('.', ',');
  const symbolMap = { EUR: '€', USD: '$', GBP: '£', CHF: 'CHF' };
  const sym = symbolMap[String(currency).toUpperCase()] || currency;
  return sym === 'CHF' ? `CHF ${formatted}` : `${formatted} ${sym}`;
}

function parseHtmlMetadata(html, finalUrl) {
  const metas = extractMetaTags(html);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle =
    metas['og:title'] ||
    metas['twitter:title'] ||
    (titleMatch ? decodeHtmlEntities(titleMatch[1]) : '');

  const rawImage = metas['og:image'] || metas['twitter:image'] || metas['image'] || '';
  let imageUrl = '';
  if (rawImage) {
    try {
      const resolved = new URL(rawImage, finalUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        imageUrl = resolved.toString();
      }
    } catch {
      imageUrl = '';
    }
  }

  let price = '';
  const metaAmount = metas['product:price:amount'] || metas['og:price:amount'] || metas['price'];
  if (metaAmount) {
    const currency =
      metas['product:price:currency'] ||
      metas['og:price:currency'] ||
      metas['pricecurrency'] ||
      'EUR';
    price = formatPrice(metaAmount, currency);
  } else {
    price = extractPriceFromJsonLd(html);
  }

  const description = metas['og:description'] || metas['description'] || '';

  return {
    url: finalUrl,
    title: rawTitle.slice(0, 180),
    imageUrl: imageUrl.slice(0, 1000),
    price: price.slice(0, 40),
    description: description.slice(0, 300),
  };
}

async function fetchLinkPreview(rawUrl) {
  let currentUrl = parseSafeHttpUrl(rawUrl);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    await assertPublicHost(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; WunschzettelBot/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
        },
      });
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error('Zeitüberschreitung beim Laden der Vorschau.');
      }
      throw new Error('Die Webseite konnte nicht erreicht werden.');
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      if (redirects === MAX_REDIRECTS) {
        throw new Error('Zu viele Weiterleitungen bei dieser URL.');
      }
      currentUrl = parseSafeHttpUrl(new URL(response.headers.get('location'), currentUrl).toString());
      continue;
    }

    if (!response.ok) {
      throw new Error(`Webseite antwortete mit Status ${response.status}.`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      return {
        url: currentUrl.toString(),
        title: '',
        imageUrl: '',
        price: '',
        description: '',
      };
    }

    // Stream at most MAX_BYTES
    const reader = response.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let received = 0;
      try {
        while (received < MAX_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          html += decoder.decode(value, { stream: true });
          if (html.includes('</head>') && received > 64 * 1024) break;
        }
      } finally {
        reader.cancel().catch(() => {});
      }
      html += decoder.decode();
    } else {
      html = (await response.text()).slice(0, MAX_BYTES);
    }

    return parseHtmlMetadata(html, currentUrl.toString());
  }

  throw new Error('Vorschau konnte nicht geladen werden.');
}

module.exports = {
  fetchLinkPreview,
  parseSafeHttpUrl,
  isPrivateIp,
  parseHtmlMetadata,
};
