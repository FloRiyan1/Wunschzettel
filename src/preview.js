'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_BYTES = 1536 * 1024; // 1.5 MB
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 6;

const SHOP_TITLE_SUFFIX_RE =
  /\s*(?:[|–—»:-]\s*(?:OTTO(?:\s+Online-Shop)?|online kaufen\s*[|»-]\s*(?:OTTO|Zalando)|H&M(?:\s+[A-Z]{2})?|C&A(?:\s+Online-Shop)?|Zalando(?:\.[a-z]+)?|Amazon\.[a-z.]+.*|MediaMarkt|SATURN|IKEA(?:\s+Deutschland)?|ABOUT YOU|Thalia|Douglas|eBay))\s*$/i;

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  const family = net.isIP(clean);
  if (family === 4) return isPrivateIpv4(clean);
  if (family === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    if (/^f[cd][0-9a-f]{2}:/.test(clean)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(clean)) return true;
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

function isLikelyProductImage(urlStr) {
  if (!urlStr) return false;
  const lower = urlStr.toLowerCase();
  if (/\.(svg|ico)(\?|$)/i.test(lower)) return false;
  if (/(favicon|sprite|spacer|pixel|1x1|blank\.gif|logo[-_.\/])/i.test(lower)) return false;
  return true;
}

function resolveHttpUrl(candidate, baseUrl) {
  if (!candidate || typeof candidate !== 'string') return '';
  const cleaned = decodeHtmlEntities(candidate).trim();
  if (!cleaned || cleaned.startsWith('data:')) return '';
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function isAmazonHost(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return /(^|\.)amazon\.[a-z.]+$/.test(host) || host === 'amzn.eu' || host === 'amzn.to';
  } catch {
    return false;
  }
}

function getShopDisplayName(urlStr) {
  try {
    const host = new URL(urlStr).hostname.replace(/^www2?\./i, '').toLowerCase();
    if (host.includes('amazon') || host === 'amzn.eu' || host === 'amzn.to') return 'Amazon';
    if (host.includes('otto.de')) return 'OTTO';
    if (host.includes('hm.com')) return 'H&M';
    if (host.includes('c-and-a.com')) return 'C&A';
    if (host.includes('zalando')) return 'Zalando';
    if (host.includes('mediamarkt')) return 'MediaMarkt';
    if (host.includes('saturn')) return 'Saturn';
    if (host.includes('ikea')) return 'IKEA';
    if (host.includes('aboutyou')) return 'ABOUT YOU';
    return host;
  } catch {
    return 'Dieser Shop';
  }
}

function extractTitleFromUrlSlug(urlStr) {
  try {
    const u = new URL(urlStr);
    const segments = u.pathname
      .split('/')
      .filter(Boolean)
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      });

    if (segments.length === 0) return '';

    // Amazon: /<slug>/dp/<ASIN>
    if (isAmazonHost(urlStr)) {
      const dpIdx = segments.findIndex((s) => s.toLowerCase() === 'dp' || s.toLowerCase() === 'gp');
      if (dpIdx > 0) {
        const slug = segments[dpIdx - 1];
        if (slug && !/^[A-Z0-9]{10}$/i.test(slug) && slug.toLowerCase() !== 'product') {
          return slug.replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
        }
      }
      return '';
    }

    // Otto: /p/<product-slug>-<id>/
    // Zalando: /<brand-product-slug>-<sku>.html
    // C&A: /de/de/shop/<product-slug>-<id>/1
    const ignored = new Set([
      'p',
      'dp',
      'gp',
      'shop',
      'product',
      'products',
      'artikel',
      'item',
      'de',
      'en',
      'at',
      'ch',
      'de_de',
      'de-de',
    ]);

    let best = '';
    for (const seg of segments) {
      let cleaned = seg.replace(/\.(html?|php|aspx)$/i, '');
      if (!cleaned || ignored.has(cleaned.toLowerCase())) continue;
      if (/^productpage\.\d+$/i.test(cleaned)) continue; // H&M numeric productpage.123456
      if (/^\d+$/.test(cleaned)) continue;
      if (/^[a-z0-9]{2,4}[-_]?\d{5,}$/i.test(cleaned)) continue;

      // Strip trailing product IDs / SKUs (e.g. "-2214567", "-ni112o00g-a11", "-1234567890")
      cleaned = cleaned
        .replace(/-[a-z]{2}\d[a-z0-9]{4,}-[a-z0-9]{2,4}$/i, '') // Zalando SKU suffix
        .replace(/-(?:\d{5,}|[A-Z0-9]{8,})$/, '') // Otto / C&A / generic ID suffix
        .replace(/[-_+]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (cleaned.length > best.length && /[a-zA-ZäöüÄÖÜß]{3,}/.test(cleaned)) {
        best = cleaned;
      }
    }

    if (!best) return '';
    // Capitalize first letter nicely if all lowercase
    if (best === best.toLowerCase()) {
      return best.replace(/\b([a-zäöüß])/g, (m) => m.toUpperCase());
    }
    return best;
  } catch {
    return '';
  }
}

function isBotChallengePage(html, finalUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : '';

  if (isAmazonHost(finalUrl)) {
    if (
      /validateCaptcha/i.test(html) ||
      /api-services-support@amazon\.com/i.test(html) ||
      (/^(Amazon\.[^<]*|Robot Check|Bot Check|Tut uns leid!)$/i.test(titleText) &&
        !/id=["']productTitle["']/i.test(html))
    ) {
      return true;
    }
  }

  // Common Akamai / Cloudflare / DataDome / PerimeterX bot blocks
  if (
    /^(Access Denied|Just a moment\.\.\.|Attention Required!.*|Pardon Our Interruption|403 Forbidden|Request blocked|Bot Protection|Security Check)$/i.test(
      titleText
    )
  ) {
    return true;
  }
  if (
    (/cf-browser-verification|challenge-platform|__cf_chl_opt/i.test(html) && html.length < 30000) ||
    (/akamai.*reference|edgesuite\.net/i.test(html) && /Access Denied/i.test(html)) ||
    (/geo\.captcha-delivery\.com|datadome/i.test(html) && html.length < 25000)
  ) {
    return true;
  }

  return false;
}

function extractAmazonMetadata(html, finalUrl) {
  let title = '';
  let imageUrl = '';
  let price = '';
  let description = '';

  const productTitleMatch = html.match(/<span[^>]*id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i);
  if (productTitleMatch) {
    title = decodeHtmlEntities(productTitleMatch[1].replace(/<[^>]+>/g, ''));
  }

  const hiResMatch = html.match(/"hiRes"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/i);
  if (hiResMatch) {
    imageUrl = resolveHttpUrl(hiResMatch[1].replace(/\\\//g, '/'), finalUrl);
  }

  if (!imageUrl) {
    const oldHiResMatch =
      html.match(
        /id=["'](?:landingImage|imgBlkFront|ebooksImgBlkFront)["'][^>]*data-old-hires=["']([^"']+)["']/i
      ) ||
      html.match(
        /data-old-hires=["']([^"']+)["'][^>]*id=["'](?:landingImage|imgBlkFront|ebooksImgBlkFront)["']/i
      );
    if (oldHiResMatch) {
      imageUrl = resolveHttpUrl(oldHiResMatch[1], finalUrl);
    }
  }

  if (!imageUrl) {
    const dynMatch = html.match(/data-a-dynamic-image=["']([^"']+)["']/i);
    if (dynMatch) {
      try {
        const imgMap = JSON.parse(decodeHtmlEntities(dynMatch[1]));
        let bestUrl = '';
        let bestArea = -1;
        for (const [u, dims] of Object.entries(imgMap)) {
          const area = Array.isArray(dims) && dims.length >= 2 ? Number(dims[0]) * Number(dims[1]) : 0;
          if (area > bestArea) {
            bestArea = area;
            bestUrl = u;
          }
        }
        if (bestUrl) imageUrl = resolveHttpUrl(bestUrl, finalUrl);
      } catch {
        // Ignore malformed dynamic image JSON
      }
    }
  }

  if (!imageUrl) {
    const largeMatch = html.match(
      /"large"\s*:\s*"(https?:\\?\/\\?\/m\.media-amazon\.com\\?\/images\\?\/I\\?\/[^"]+)"/i
    );
    if (largeMatch) {
      imageUrl = resolveHttpUrl(largeMatch[1].replace(/\\\//g, '/'), finalUrl);
    }
  }

  if (!imageUrl) {
    const landingSrcMatch = html.match(
      /<img[^>]*id=["'](?:landingImage|imgBlkFront|main-image)["'][^>]*src=["']([^"']+)["']/i
    );
    if (landingSrcMatch) {
      imageUrl = resolveHttpUrl(landingSrcMatch[1], finalUrl);
    }
  }

  const corePriceSection =
    html.match(
      /id=["'](?:corePriceDisplay_desktop_feature_div|corePrice_feature_div|apex_desktop|tp_price_block_total_price_ww)["'][\s\S]{0,6000}/i
    )?.[0] || html;

  const offscreenPrice = corePriceSection.match(
    /<span[^>]*class=["'][^"']*a-offscreen[^"']*["'][^>]*>\s*([€$£]?\s*\d[\d.,]*\s*(?:€|EUR|\$|£|CHF)?)\s*<\/span>/i
  );
  if (offscreenPrice) {
    const candidate = decodeHtmlEntities(offscreenPrice[1]);
    if (/\d/.test(candidate)) price = candidate;
  }

  if (!price) {
    const wholeMatch = corePriceSection.match(
      /<span[^>]*class=["'][^"']*a-price-whole[^"']*["'][^>]*>([\d.,]+)/i
    );
    if (wholeMatch) {
      const fracMatch = corePriceSection.match(
        /<span[^>]*class=["'][^"']*a-price-fraction[^"']*["'][^>]*>(\d{1,2})/i
      );
      const symMatch = corePriceSection.match(
        /<span[^>]*class=["'][^"']*a-price-symbol[^"']*["'][^>]*>([^<]+)/i
      );
      const whole = wholeMatch[1].replace(/[.,]+$/, '');
      const frac = fracMatch ? fracMatch[1] : '00';
      const sym = symMatch ? decodeHtmlEntities(symMatch[1]) : '€';
      price = `${whole},${frac} ${sym}`.trim();
    }
  }

  if (!price) {
    const jsonPrice = html.match(/"priceAmount"\s*:\s*(\d+(?:\.\d+)?)/i);
    if (jsonPrice) {
      const currMatch = html.match(/"currencyCode"\s*:\s*"([A-Z]{3})"/i);
      price = formatPrice(jsonPrice[1], currMatch ? currMatch[1] : 'EUR');
    }
  }

  const bulletSection = html.match(/id=["']feature-bullets["'][\s\S]{0,2500}/i)?.[0];
  if (bulletSection) {
    const firstBullet = bulletSection.match(
      /<span[^>]*class=["'][^"']*a-list-item[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    if (firstBullet) {
      const text = decodeHtmlEntities(firstBullet[1].replace(/<[^>]+>/g, ''));
      if (text && !/Dieser Artikel passt/i.test(text) && !/Geben Sie Ihr Modell/i.test(text)) {
        description = text;
      }
    }
  }

  return { title, imageUrl, price, description };
}

function parseAttributes(tagStr) {
  const attrs = Object.create(null);
  const attrRegex = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let a;
  while ((a = attrRegex.exec(tagStr)) !== null) {
    const key = a[1].toLowerCase();
    attrs[key] = a[2] ?? a[3] ?? a[4] ?? '';
  }
  return attrs;
}

function extractMetaTags(html) {
  const metas = Object.create(null);
  const metaRegex = /<meta\s+[^>]*>/gi;
  let match;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = parseAttributes(match[0]);
    const name = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    const content = attrs.content;
    if (name && content && !metas[name]) {
      metas[name] = decodeHtmlEntities(content);
    }
  }
  return metas;
}

function extractMicrodata(html, finalUrl) {
  const result = { title: '', imageUrl: '', price: '', currency: '' };

  // itemprop="price" on any element (content attr or inner text)
  const priceTag = html.match(
    /<(?:meta|span|div|p|data|strong)[^>]*itemprop=["']price["'][^>]*>(?:([\s\S]{0,40}?)<\/(?:span|div|p|data|strong)>)?/i
  );
  if (priceTag) {
    const attrs = parseAttributes(priceTag[0]);
    const rawVal = attrs.content || (priceTag[1] ? priceTag[1].replace(/<[^>]+>/g, '') : '');
    const decoded = decodeHtmlEntities(rawVal);
    if (/\d/.test(decoded)) result.price = decoded;
  }

  const currTag = html.match(/<[^>]*itemprop=["']priceCurrency["'][^>]*>/i);
  if (currTag) {
    const attrs = parseAttributes(currTag[0]);
    if (attrs.content) result.currency = decodeHtmlEntities(attrs.content);
  }

  if (result.price && /^\d+(?:[.,]\d+)?$/.test(result.price.trim())) {
    result.price = formatPrice(result.price, result.currency || 'EUR');
  }

  // itemprop="image" on img/link/meta
  const imgTag = html.match(/<(?:img|link|meta)[^>]*itemprop=["']image["'][^>]*>/i);
  if (imgTag) {
    const attrs = parseAttributes(imgTag[0]);
    const candidate = resolveHttpUrl(attrs.content || attrs.src || attrs.href || '', finalUrl);
    if (candidate && isLikelyProductImage(candidate)) {
      result.imageUrl = candidate;
    }
  }

  return result;
}

function extractLinkImage(html, finalUrl) {
  const linkRegex = /<link\s+[^>]*rel=["']image_src["'][^>]*>/i;
  const match = html.match(linkRegex);
  if (!match) return '';
  const hrefMatch = match[0].match(/href=["']([^"']+)["']/i);
  const resolved = hrefMatch ? resolveHttpUrl(hrefMatch[1], finalUrl) : '';
  return isLikelyProductImage(resolved) ? resolved : '';
}

function extractFromJsonLd(html, finalUrl) {
  const result = { title: '', imageUrl: '', price: '', description: '' };
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      let visited = 0;
      while (queue.length > 0 && visited < 200) {
        visited += 1;
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) queue.push(...node['@graph']);
        if (node.mainEntity && typeof node.mainEntity === 'object') {
          queue.push(node.mainEntity);
        }
        if (Array.isArray(node.hasVariant)) {
          queue.push(...node.hasVariant.slice(0, 10));
        }

        const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
        const isProduct = types.some((t) => typeof t === 'string' && /Product/i.test(t));

        if (isProduct && !result.title && typeof node.name === 'string') {
          result.title = decodeHtmlEntities(node.name);
        }
        if (isProduct && !result.description && typeof node.description === 'string') {
          result.description = decodeHtmlEntities(node.description);
        }
        if (isProduct && !result.imageUrl && node.image) {
          const imgs = Array.isArray(node.image) ? node.image : [node.image];
          for (const img of imgs) {
            const candidate =
              typeof img === 'string'
                ? img
                : img && typeof img === 'object'
                  ? img.url || img.contentUrl
                  : '';
            const resolved = resolveHttpUrl(candidate, finalUrl);
            if (resolved && isLikelyProductImage(resolved)) {
              result.imageUrl = resolved;
              break;
            }
          }
        }
        if (!result.price && node.offers) {
          const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
          for (const offer of offers) {
            if (!offer || typeof offer !== 'object') continue;
            // Some shops nest offers inside AggregateOffer.offers
            if (Array.isArray(offer.offers)) {
              offers.push(...offer.offers.slice(0, 5));
            }
            const amount = offer.price ?? offer.lowPrice ?? offer.priceSpecification?.price;
            if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
              const currency =
                offer.priceCurrency || offer.priceSpecification?.priceCurrency || 'EUR';
              result.price = formatPrice(amount, currency);
              break;
            }
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return result;
}

function extractFromNextData(html, finalUrl) {
  const result = { title: '', imageUrl: '', price: '' };
  const nextMatch = html.match(
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!nextMatch) return result;

  let data;
  try {
    data = JSON.parse(nextMatch[1].trim());
  } catch {
    return result;
  }

  // Bounded BFS over Next.js pageProps to pick up product name/price/image (H&M, C&A, etc.)
  const root = data?.props?.pageProps || data;
  if (!root || typeof root !== 'object') return result;

  const queue = [root];
  let visited = 0;
  while (queue.length > 0 && visited < 400) {
    visited += 1;
    const node = queue.shift();
    if (!node || typeof node !== 'object') continue;

    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 15); i += 1) {
        if (node[i] && typeof node[i] === 'object') queue.push(node[i]);
      }
      continue;
    }

    if (!result.title) {
      const candidateTitle = node.productName || node.articleName || node.title;
      if (typeof candidateTitle === 'string' && candidateTitle.length >= 3 && candidateTitle.length <= 160) {
        if (node.sku || node.articleCode || node.productId || node.price || node.whitePriceValue || node.offers) {
          result.title = decodeHtmlEntities(candidateTitle);
        }
      }
    }

    if (!result.price) {
      const formatted = node.formattedPrice || node.redPrice || node.whitePrice;
      if (typeof formatted === 'string' && /\d/.test(formatted) && formatted.length <= 30) {
        result.price = decodeHtmlEntities(formatted);
      } else {
        const numeric =
          node.redPriceValue ??
          node.whitePriceValue ??
          node.currentPrice ??
          (typeof node.price === 'number' ? node.price : node.price?.value ?? node.price?.amount);
        if (numeric !== undefined && numeric !== null && String(numeric).trim() !== '') {
          const curr = node.currency || node.currencyCode || node.price?.currency || 'EUR';
          result.price = formatPrice(numeric, curr);
        }
      }
    }

    if (!result.imageUrl) {
      const imgFields = [
        node.mainImageUrl,
        node.imageUrl,
        node.baseImgUrl,
        node.thumbnailUrl,
        Array.isArray(node.images) ? node.images[0]?.url || node.images[0]?.baseUrl || node.images[0] : null,
        Array.isArray(node.galleryImages) ? node.galleryImages[0]?.url || node.galleryImages[0]?.baseUrl : null,
      ];
      for (const cand of imgFields) {
        if (typeof cand === 'string') {
          const resolved = resolveHttpUrl(cand, finalUrl);
          if (resolved && isLikelyProductImage(resolved)) {
            result.imageUrl = resolved;
            break;
          }
        }
      }
    }

    if (result.title && result.imageUrl && result.price) break;

    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') {
        queue.push(val);
      }
    }
  }

  return result;
}

function extractShopImageFallback(html, finalUrl) {
  // Known high-confidence product CDN image patterns for popular German shops
  const patterns = [
    /https?:\/\/i\.otto\.de\/i\/otto\/[^"'\s<>]+/i,
    /https?:\/\/img\d+\.ztat\.net\/article\/[^"'\s<>]+/i,
    /https?:\/\/(?:image|lp2)\.hm\.com\/assets\/hm\/[^"'\s<>]+/i,
    /https?:\/\/media\.c-and-a\.com\/[^"'\s<>]+\.(?:jpg|jpeg|webp)/i,
    /https?:\/\/assets\.mmsrg\.com\/isr\/[^"'\s<>]+/i,
    /https?:\/\/www\.ikea\.com\/de\/de\/images\/products\/[^"'\s<>]+/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) {
      const resolved = resolveHttpUrl(m[0].replace(/\\\//g, '/'), finalUrl);
      if (resolved && isLikelyProductImage(resolved)) return resolved;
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

function cleanPageTitle(rawTitle) {
  if (!rawTitle) return '';
  let t = rawTitle.trim();
  for (let i = 0; i < 2; i += 1) {
    t = t.replace(SHOP_TITLE_SUFFIX_RE, '').trim();
  }
  t = t
    .replace(/\s+(?:jetzt\s+)?online\s+kaufen$/i, '')
    .replace(/^Amazon\.[a-z.]+\s*[:|-]\s*/i, '')
    .trim();
  return t;
}

function parseHtmlMetadata(html, finalUrl) {
  const amazon = isAmazonHost(finalUrl);
  const shopName = getShopDisplayName(finalUrl);

  if (isBotChallengePage(html, finalUrl)) {
    const slugTitle = extractTitleFromUrlSlug(finalUrl);
    return {
      url: finalUrl,
      title: slugTitle.slice(0, 180),
      imageUrl: '',
      price: '',
      description: '',
      warning: `${shopName} hat die automatische Abfrage für diesen Server blockiert (Bot-Schutz). Du kannst das Produktbild im Browser kopieren und hier direkt per Strg+V einfügen oder hochladen.`,
    };
  }

  const metas = extractMetaTags(html);
  const jsonLd = extractFromJsonLd(html, finalUrl);
  const microdata = extractMicrodata(html, finalUrl);
  const nextData = extractFromNextData(html, finalUrl);
  const amazonMeta = amazon ? extractAmazonMetadata(html, finalUrl) : {};

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? cleanPageTitle(decodeHtmlEntities(titleMatch[1])) : '';

  const rawTitle = cleanPageTitle(
    amazonMeta.title ||
      jsonLd.title ||
      nextData.title ||
      metas['og:title'] ||
      metas['twitter:title'] ||
      pageTitle ||
      extractTitleFromUrlSlug(finalUrl)
  );

  const imageCandidates = [
    amazonMeta.imageUrl,
    jsonLd.imageUrl,
    metas['og:image:secure_url'],
    metas['og:image:url'],
    metas['og:image'],
    metas['twitter:image'],
    metas['twitter:image:src'],
    nextData.imageUrl,
    microdata.imageUrl,
    metas['image'],
    extractLinkImage(html, finalUrl),
    extractShopImageFallback(html, finalUrl),
  ];

  let imageUrl = '';
  for (const cand of imageCandidates) {
    const resolved = resolveHttpUrl(cand, finalUrl);
    if (resolved && isLikelyProductImage(resolved)) {
      imageUrl = resolved;
      break;
    }
  }

  let price = amazonMeta.price || jsonLd.price || microdata.price || nextData.price || '';
  if (!price) {
    const metaAmount = metas['product:price:amount'] || metas['og:price:amount'] || metas['price'];
    if (metaAmount) {
      const currency =
        metas['product:price:currency'] ||
        metas['og:price:currency'] ||
        metas['pricecurrency'] ||
        'EUR';
      price = formatPrice(metaAmount, currency);
    } else if (
      metas['twitter:data1'] &&
      /^(?:[€$£]|CHF)?\s*\d[\d.,]*\s*(?:€|EUR|\$|£|CHF)?$/i.test(metas['twitter:data1'].trim()) &&
      /(?:€|EUR|\$|£|CHF)/i.test(metas['twitter:data1'])
    ) {
      price = metas['twitter:data1'].trim();
    } else {
      const dataPriceMatch = html.match(/data-(?:product-)?price=["'](\d+(?:[.,]\d{1,2})?)["']/i);
      if (dataPriceMatch) {
        price = formatPrice(dataPriceMatch[1], 'EUR');
      }
    }
  }

  const description = cleanPageTitle(
    metas['og:description'] ||
      metas['description'] ||
      jsonLd.description ||
      amazonMeta.description ||
      ''
  );

  price = price.replace(/(\d)([€$£])$/, '$1 $2').trim();

  return {
    url: finalUrl,
    title: rawTitle.slice(0, 180),
    imageUrl: imageUrl.slice(0, 1200),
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
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
          'Cache-Control': 'no-cache',
          'Upgrade-Insecure-Requests': '1',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
          'Sec-Fetch-User': '?1',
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
      // On 403/429/503 bot blocks (common for Amazon, H&M, Zalando, Otto on cloud IPs),
      // return a helpful URL-slug title fallback + clear hint instead of a hard crash.
      if (response.status === 403 || response.status === 429 || response.status === 503) {
        const shopName = getShopDisplayName(currentUrl.toString());
        const slugTitle = extractTitleFromUrlSlug(currentUrl.toString());
        return {
          url: currentUrl.toString(),
          title: slugTitle.slice(0, 180),
          imageUrl: '',
          price: '',
          description: '',
          warning: `${shopName} blockiert automatische Server-Abfragen (Status ${response.status}). Du kannst das Produktbild im Browser kopieren und hier per Strg+V einfügen oder hochladen.`,
        };
      }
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
  isAmazonHost,
  extractTitleFromUrlSlug,
};
