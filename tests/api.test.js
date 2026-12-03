'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { WishlistStore, parsePriceNumeric } = require('../src/store');
const { AuthManager } = require('../src/auth');
const { createApp } = require('../src/app');
const { isPrivateIp, fetchLinkPreview, parseHtmlMetadata } = require('../src/preview');

async function request(baseUrl, pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (cookie) reqHeaders.Cookie = cookie;
  if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const setCookie = res.headers.get('set-cookie');
  const cookiePair = setCookie ? setCookie.split(';')[0] : null;
  let json = null;
  const text = await res.text();
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text, cookie: cookiePair, headers: res.headers };
}

describe('Wunschzettel API & Security', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let ownerCookie;
  let createdItemId;
  let createdItemId2;
  let visitorReserveToken;

  before(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wunschzettel-test-'));
    const dataFile = path.join(tmpDir, 'wishlist.json');
    const store = new WishlistStore(dataFile);
    await store.init();
    const auth = new AuthManager(store, { envPassword: '' });
    const app = createApp({ store, auth });

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves static HTML homepage and supports subpath reverse proxies', async () => {
    const res = await request(baseUrl, '/');
    assert.equal(res.status, 200);
    assert.match(res.text, /Mein Wunschzettel/);
    assert.match(res.text, /href="styles\.css"/);
    assert.match(res.text, /src="app\.js"/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');

    // Subpath without trailing slash redirects so relative assets work
    const redirectRes = await fetch(`${baseUrl}/wunschzettel`, { redirect: 'manual' });
    assert.equal(redirectRes.status, 301);
    assert.equal(redirectRes.headers.get('location'), '/wunschzettel/');

    // Subpath assets & API work even when proxy forwards the prefix
    const subCss = await request(baseUrl, '/wunschzettel/styles.css');
    assert.equal(subCss.status, 200);
    assert.match(subCss.headers.get('content-type'), /text\/css/);

    const subJs = await request(baseUrl, '/wunschzettel/app.js');
    assert.equal(subJs.status, 200);
    assert.match(subJs.headers.get('content-type'), /javascript/);

    const subApi = await request(baseUrl, '/wunschzettel/api/wishlist');
    assert.equal(subApi.status, 200);
    assert.ok(subApi.json.settings);
  });

  it('starts unconfigured and blocks unauthenticated item creation', async () => {
    const initial = await request(baseUrl, '/api/wishlist');
    assert.equal(initial.status, 200);
    assert.equal(initial.json.auth.configured, false);
    assert.equal(initial.json.auth.authenticated, false);
    assert.deepEqual(initial.json.items, []);

    const blocked = await request(baseUrl, '/api/items', {
      method: 'POST',
      body: { title: 'Hacker Item' },
    });
    assert.equal(blocked.status, 401);
  });

  it('sets up initial password and logs owner in', async () => {
    const tooShort = await request(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { password: '123' },
    });
    assert.equal(tooShort.status, 400);

    const setup = await request(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { password: 'geheim-passwort-123' },
    });
    assert.equal(setup.status, 201);
    assert.ok(setup.cookie);
    ownerCookie = setup.cookie;

    // Second setup attempt must be rejected
    const secondSetup = await request(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { password: 'anderes-passwort' },
    });
    assert.equal(secondSetup.status, 409);
  });

  it('rejects wrong password and accepts valid login', async () => {
    const wrong = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { password: 'falsch' },
    });
    assert.equal(wrong.status, 401);

    const ok = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { password: 'geheim-passwort-123' },
    });
    assert.equal(ok.status, 200);
    assert.ok(ok.cookie);
    ownerCookie = ok.cookie;
  });

  it('allows owner to add, edit, and reorder wishes', async () => {
    const c1 = await request(baseUrl, '/api/items', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        title: 'Keramik-Becher',
        url: 'https://example.com/becher',
        price: '24,90 €',
        category: 'Wohnen',
        priority: 'high',
        note: 'Farbe Sand',
      },
    });
    assert.equal(c1.status, 201);
    createdItemId = c1.json.item.id;
    assert.equal(c1.json.item.priceNumeric, 24.9);

    const c2 = await request(baseUrl, '/api/items', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        title: 'Lieblingsbuch',
        url: 'example.org/buch',
        price: '18,00 €',
        category: 'Bücher',
        priority: 'normal',
      },
    });
    assert.equal(c2.status, 201);
    createdItemId2 = c2.json.item.id;
    assert.equal(c2.json.item.url, 'https://example.org/buch');

    // Reject javascript: URLs
    const badUrl = await request(baseUrl, '/api/items', {
      method: 'POST',
      cookie: ownerCookie,
      body: { title: 'XSS', url: 'javascript:alert(1)' },
    });
    assert.equal(badUrl.status, 400);

    // Edit item
    const edit = await request(baseUrl, `/api/items/${createdItemId}`, {
      method: 'PUT',
      cookie: ownerCookie,
      body: {
        title: 'Keramik-Becher Groß',
        url: 'https://example.com/becher-gross',
        price: '29,90 €',
        category: 'Wohnen',
        priority: 'high',
        note: 'Farbe Salbei',
      },
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.json.item.title, 'Keramik-Becher Groß');

    // Reorder items
    const reorder = await request(baseUrl, '/api/items/reorder', {
      method: 'POST',
      cookie: ownerCookie,
      body: { orderedIds: [createdItemId2, createdItemId] },
    });
    assert.equal(reorder.status, 200);

    const publicList = await request(baseUrl, '/api/wishlist');
    assert.equal(publicList.json.items[0].id, createdItemId2);
    assert.equal(publicList.json.items[1].id, createdItemId);
  });

  it('allows visitors to reserve without login, protects Surprise Mode, and enforces token on unreserve', async () => {
    const reserve = await request(baseUrl, `/api/items/${createdItemId}/reserve`, {
      method: 'POST',
      body: { by: 'Anna', note: 'Bring ich mit!' },
    });
    assert.equal(reserve.status, 200);
    assert.ok(reserve.json.reservationToken);
    visitorReserveToken = reserve.json.reservationToken;

    // Duplicate reservation blocked
    const dup = await request(baseUrl, `/api/items/${createdItemId}/reserve`, {
      method: 'POST',
      body: { by: 'Max' },
    });
    assert.equal(dup.status, 409);

    // Visitor WITHOUT token sees reserved=true, isMine=false, and NO private name/note
    const otherVisitor = await request(baseUrl, '/api/wishlist');
    const itemForOther = otherVisitor.json.items.find((i) => i.id === createdItemId);
    assert.equal(itemForOther.reserved, true);
    assert.equal(itemForOther.isMine, false);
    assert.equal(itemForOther.reservedBy, null);
    assert.equal(itemForOther.reservedNote, null);

    // Visitor WITH token sees isMine=true
    const sameVisitor = await request(baseUrl, '/api/wishlist', {
      headers: { 'X-Reservation-Tokens': visitorReserveToken },
    });
    const itemForSelf = sameVisitor.json.items.find((i) => i.id === createdItemId);
    assert.equal(itemForSelf.reserved, true);
    assert.equal(itemForSelf.isMine, true);

    // Owner WITH Surprise Mode ON must NOT see reservation status!
    const ownerSurprise = await request(baseUrl, '/api/wishlist', { cookie: ownerCookie });
    const itemForOwnerSurprise = ownerSurprise.json.items.find((i) => i.id === createdItemId);
    assert.equal(itemForOwnerSurprise.reservationHidden, true);
    assert.equal(itemForOwnerSurprise.reserved, null);
    assert.equal(itemForOwnerSurprise.reservedBy, null);

    // Stranger cannot unreserve with wrong token
    const badUnreserve = await request(baseUrl, `/api/items/${createdItemId}/unreserve`, {
      method: 'POST',
      body: { reservationToken: 'wrong-token-1234567890' },
    });
    assert.equal(badUnreserve.status, 403);

    // Turn Surprise Mode OFF -> owner now sees who reserved
    const settingsRes = await request(baseUrl, '/api/settings', {
      method: 'PUT',
      cookie: ownerCookie,
      body: {
        title: 'Flos Wunschzettel',
        subtitle: 'Danke euch!',
        occasion: 'Geburtstag',
        surpriseMode: false,
      },
    });
    assert.equal(settingsRes.status, 200);

    const ownerRevealed = await request(baseUrl, '/api/wishlist', { cookie: ownerCookie });
    const itemRevealed = ownerRevealed.json.items.find((i) => i.id === createdItemId);
    assert.equal(itemRevealed.reservationHidden, false);
    assert.equal(itemRevealed.reserved, true);
    assert.equal(itemRevealed.reservedBy, 'Anna');
    assert.equal(itemRevealed.reservedNote, 'Bring ich mit!');

    // Visitor with valid token can unreserve
    const unreserve = await request(baseUrl, `/api/items/${createdItemId}/unreserve`, {
      method: 'POST',
      body: { reservationToken: visitorReserveToken },
    });
    assert.equal(unreserve.status, 200);
    assert.equal(unreserve.json.item.reserved, false);
  });

  it('allows owner to change password, delete item, and logout', async () => {
    const chPwd = await request(baseUrl, '/api/auth/password', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        currentPassword: 'geheim-passwort-123',
        newPassword: 'neues-passwort-456',
      },
    });
    assert.equal(chPwd.status, 200);

    const del = await request(baseUrl, `/api/items/${createdItemId}`, {
      method: 'DELETE',
      cookie: ownerCookie,
    });
    assert.equal(del.status, 200);

    const logout = await request(baseUrl, '/api/auth/logout', {
      method: 'POST',
      cookie: ownerCookie,
    });
    assert.equal(logout.status, 200);

    // Old session cookie is now invalid
    const check = await request(baseUrl, '/api/wishlist', { cookie: ownerCookie });
    assert.equal(check.json.auth.authenticated, false);

    // Login works with new password
    const loginNew = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { password: 'neues-passwort-456' },
    });
    assert.equal(loginNew.status, 200);
  });
});

describe('Helpers & SSRF Protection', () => {
  it('parses German and English price strings', () => {
    assert.equal(parsePriceNumeric('49,99 €'), 49.99);
    assert.equal(parsePriceNumeric('1.299,50 €'), 1299.5);
    assert.equal(parsePriceNumeric('$19.95'), 19.95);
    assert.equal(parsePriceNumeric('kostenlos'), null);
  });

  it('detects private/loopback IPv4 and IPv6 addresses', () => {
    assert.equal(isPrivateIp('127.0.0.1'), true);
    assert.equal(isPrivateIp('10.0.0.5'), true);
    assert.equal(isPrivateIp('192.168.1.1'), true);
    assert.equal(isPrivateIp('169.254.169.254'), true);
    assert.equal(isPrivateIp('::1'), true);
    assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateIp('fc00::1'), true);
    assert.equal(isPrivateIp('93.184.216.34'), false);
  });

  it('blocks localhost and metadata endpoints in fetchLinkPreview', async () => {
    await assert.rejects(() => fetchLinkPreview('http://localhost:3000/'), /Lokale oder interne/);
    await assert.rejects(() => fetchLinkPreview('http://127.0.0.1/secret'), /Private oder lokale/);
    await assert.rejects(() => fetchLinkPreview('http://169.254.169.254/latest/meta-data/'), /Private oder lokale/);
    await assert.rejects(() => fetchLinkPreview('file:///etc/passwd'), /http:\/\/ und https:\/\//);
  });

  it('extracts OpenGraph and JSON-LD product metadata from HTML', () => {
    const html = `
      <html><head>
        <meta property="og:title" content="Espressokocher &amp; Tasse">
        <meta property="og:image" content="/img/espresso.jpg">
        <meta property="og:description" content="Klassischer Kocher für 4 Tassen">
        <script type="application/ld+json">
          {"@type": "Product", "offers": {"price": "39.9", "priceCurrency": "EUR"}}
        </script>
      </head></html>
    `;
    const meta = parseHtmlMetadata(html, 'https://shop.example.com/item/1');
    assert.equal(meta.title, 'Espressokocher & Tasse');
    assert.equal(meta.imageUrl, 'https://shop.example.com/img/espresso.jpg');
    assert.equal(meta.price, '39,90 €');
    assert.equal(meta.description, 'Klassischer Kocher für 4 Tassen');
  });
});
