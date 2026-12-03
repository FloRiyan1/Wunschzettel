const RESERVATION_STORAGE_KEY = 'wunschzettel_reservations_v1';

const state = {
  settings: {
    title: 'Mein Wunschzettel',
    subtitle: '',
    occasion: '',
    surpriseMode: true,
  },
  auth: {
    configured: false,
    authenticated: false,
    managedByEnv: false,
  },
  items: [],
  filters: {
    search: '',
    category: 'all',
    availability: 'all',
    sort: 'order',
  },
};

const els = {
  headerBrand: document.getElementById('headerBrand'),
  wishlistTitle: document.getElementById('wishlistTitle'),
  wishlistSubtitle: document.getElementById('wishlistSubtitle'),
  occasionBadge: document.getElementById('occasionBadge'),
  heroStats: document.getElementById('heroStats'),

  shareBtn: document.getElementById('shareBtn'),
  addWishBtn: document.getElementById('addWishBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  authBtn: document.getElementById('authBtn'),
  authBtnLabel: document.getElementById('authBtnLabel'),

  setupBanner: document.getElementById('setupBanner'),
  setupBannerBtn: document.getElementById('setupBannerBtn'),
  ownerBanner: document.getElementById('ownerBanner'),
  ownerBannerTitle: document.getElementById('ownerBannerTitle'),
  ownerBannerText: document.getElementById('ownerBannerText'),
  bannerBookmarkletBtn: document.getElementById('bannerBookmarkletBtn'),
  bannerSettingsBtn: document.getElementById('bannerSettingsBtn'),

  searchInput: document.getElementById('searchInput'),
  availabilityFilter: document.getElementById('availabilityFilter'),
  sortSelect: document.getElementById('sortSelect'),
  categoryBar: document.getElementById('categoryBar'),
  wishGrid: document.getElementById('wishGrid'),

  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyText: document.getElementById('emptyText'),
  emptyActionBtn: document.getElementById('emptyActionBtn'),

  authDialog: document.getElementById('authDialog'),
  authDialogTitle: document.getElementById('authDialogTitle'),
  authDialogLead: document.getElementById('authDialogLead'),
  authForm: document.getElementById('authForm'),
  authPassword: document.getElementById('authPassword'),
  authPasswordHint: document.getElementById('authPasswordHint'),
  authConfirmWrap: document.getElementById('authConfirmWrap'),
  authPasswordConfirm: document.getElementById('authPasswordConfirm'),
  authFormError: document.getElementById('authFormError'),
  authSubmitBtn: document.getElementById('authSubmitBtn'),

  wishDialog: document.getElementById('wishDialog'),
  wishDialogTitle: document.getElementById('wishDialogTitle'),
  wishForm: document.getElementById('wishForm'),
  wishId: document.getElementById('wishId'),
  wishUrl: document.getElementById('wishUrl'),
  fetchPreviewBtn: document.getElementById('fetchPreviewBtn'),
  wishTitle: document.getElementById('wishTitle'),
  wishPrice: document.getElementById('wishPrice'),
  wishCategory: document.getElementById('wishCategory'),
  wishPriority: document.getElementById('wishPriority'),
  wishImageUrl: document.getElementById('wishImageUrl'),
  wishImageFile: document.getElementById('wishImageFile'),
  uploadImageBtn: document.getElementById('uploadImageBtn'),
  removeImageBtn: document.getElementById('removeImageBtn'),
  wishImagePreviewWrap: document.getElementById('wishImagePreviewWrap'),
  wishImagePreview: document.getElementById('wishImagePreview'),
  wishNote: document.getElementById('wishNote'),
  wishFormNotice: document.getElementById('wishFormNotice'),
  wishFormError: document.getElementById('wishFormError'),
  wishSubmitBtn: document.getElementById('wishSubmitBtn'),

  reserveDialog: document.getElementById('reserveDialog'),
  reserveForm: document.getElementById('reserveForm'),
  reserveItemId: document.getElementById('reserveItemId'),
  reserveItemSummary: document.getElementById('reserveItemSummary'),
  reserveBy: document.getElementById('reserveBy'),
  reserveNote: document.getElementById('reserveNote'),
  reserveFormError: document.getElementById('reserveFormError'),
  reserveSubmitBtn: document.getElementById('reserveSubmitBtn'),

  settingsDialog: document.getElementById('settingsDialog'),
  settingsForm: document.getElementById('settingsForm'),
  settingsTitle: document.getElementById('settingsTitle'),
  settingsOccasion: document.getElementById('settingsOccasion'),
  settingsSubtitle: document.getElementById('settingsSubtitle'),
  settingsSurpriseMode: document.getElementById('settingsSurpriseMode'),
  settingsFormError: document.getElementById('settingsFormError'),
  settingsSubmitBtn: document.getElementById('settingsSubmitBtn'),
  bookmarkletSection: document.getElementById('bookmarkletSection'),
  bookmarkletLink: document.getElementById('bookmarkletLink'),
  copyBookmarkletBtn: document.getElementById('copyBookmarkletBtn'),

  passwordChangeForm: document.getElementById('passwordChangeForm'),
  envPasswordNote: document.getElementById('envPasswordNote'),
  passwordChangeFields: document.getElementById('passwordChangeFields'),
  currentPassword: document.getElementById('currentPassword'),
  newPassword: document.getElementById('newPassword'),
  passwordFormError: document.getElementById('passwordFormError'),
  passwordSubmitBtn: document.getElementById('passwordSubmitBtn'),

  confirmDialog: document.getElementById('confirmDialog'),
  confirmDialogTitle: document.getElementById('confirmDialogTitle'),
  confirmDialogText: document.getElementById('confirmDialogText'),
  confirmDialogAction: document.getElementById('confirmDialogAction'),

  toastRegion: document.getElementById('toastRegion'),
  ariaAnnouncer: document.getElementById('ariaAnnouncer'),
};

let pendingConfirmAction = null;
let pendingPrefillWish = null;

function consumeBookmarkletParams() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('add') !== '1') return null;
  const prefill = {
    url: (params.get('url') || '').trim().slice(0, 1200),
    title: (params.get('title') || '').trim().slice(0, 180),
    price: (params.get('price') || '').trim().slice(0, 40),
    imageUrl: (params.get('image') || '').trim().slice(0, 1200),
    note: (params.get('note') || '').trim().slice(0, 500),
  };
  // Clean URL bar so refreshing doesn't re-open the modal
  window.history.replaceState({}, document.title, window.location.pathname);
  return prefill;
}

function maybeOpenPendingPrefill() {
  if (!pendingPrefillWish) return;
  if (state.auth.authenticated) {
    const data = pendingPrefillWish;
    pendingPrefillWish = null;
    openWishDialog(null, data);
  } else {
    openAuthDialog();
  }
}

function buildBookmarkletHref() {
  const targetBase = window.location.origin + window.location.pathname;
  const fn = function (dest) {
    const d = document;
    const g = (s) => {
      const el = d.querySelector(s);
      return el ? (el.content || el.value || el.textContent || '').trim() : '';
    };
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const abs = (u) => {
      try {
        return u && !u.startsWith('data:') ? new URL(u, location.href).href : '';
      } catch {
        return '';
      }
    };

    let ldTitle = '';
    let ldPrice = '';
    let ldImg = '';
    d.querySelectorAll('script[type="application/ld+json"]').forEach((sc) => {
      try {
        const q = [JSON.parse(sc.textContent)];
        let n = 0;
        while (q.length && n++ < 150) {
          const x = q.shift();
          if (!x || typeof x !== 'object') continue;
          if (Array.isArray(x)) {
            q.push(...x);
            continue;
          }
          if (Array.isArray(x['@graph'])) q.push(...x['@graph']);
          if (Array.isArray(x.hasVariant)) q.push(...x.hasVariant.slice(0, 5));
          if (x.mainEntity) q.push(x.mainEntity);
          const t = [].concat(x['@type'] || []);
          if (t.some((v) => /Product/i.test(v))) {
            if (!ldTitle && typeof x.name === 'string') ldTitle = norm(x.name);
            if (!ldImg && x.image) {
              const arr = [].concat(x.image);
              for (const im of arr) {
                const u = typeof im === 'string' ? im : im && (im.url || im.contentUrl);
                if (u && !/\.svg/i.test(u)) {
                  ldImg = abs(u);
                  break;
                }
              }
            }
          }
          if (!ldPrice && x.offers) {
            const offs = [].concat(x.offers);
            for (const o of offs) {
              if (!o || typeof o !== 'object') continue;
              const p = o.price ?? o.lowPrice ?? o.priceSpecification?.price;
              if (p !== undefined && p !== null && String(p).trim() !== '') {
                const c = o.priceCurrency || 'EUR';
                const num = parseFloat(String(p).replace(',', '.'));
                ldPrice = Number.isFinite(num)
                  ? num.toFixed(2).replace('.', ',') + (c === 'EUR' ? ' €' : ' ' + c)
                  : String(p);
                break;
              }
            }
          }
        }
      } catch {}
    });

    let title =
      norm(g('#productTitle')) ||
      ldTitle ||
      norm(g('meta[property="og:title"]')) ||
      norm(g('h1')) ||
      norm(d.title);
    title = title
      .replace(
        /\s*(?:[|–—»:-]\s*(?:OTTO.*|H&M.*|C&A.*|Zalando.*|Amazon\..*|MediaMarkt.*|SATURN.*|IKEA.*|ABOUT YOU.*))\s*$/i,
        ''
      )
      .replace(/\s+(?:jetzt\s+)?online\s+kaufen$/i, '')
      .slice(0, 180);

    let price =
      norm(g('#corePriceDisplay_desktop_feature_div .a-offscreen')) ||
      norm(g('#corePrice_feature_div .a-offscreen')) ||
      norm(g('.apexPriceToPay .a-offscreen')) ||
      ldPrice ||
      norm(g('[itemprop="price"]')) ||
      norm(g('meta[property="product:price:amount"]'));
    if (!price) {
      const priceEls = d.querySelectorAll(
        '[data-testid*="price" i],[data-qa*="price" i],[class*="price" i]'
      );
      for (const el of priceEls) {
        const txt = norm(el.textContent);
        const m =
          txt.match(/(?:[€$£]|CHF)?\s*\d{1,5}[.,]\d{2}\s*(?:€|EUR|\$|£|CHF)/i) ||
          txt.match(/(?:€|\$|£)\s*\d{1,5}[.,]\d{2}/);
        if (m && txt.length < 40) {
          price = m[0].replace(/(\d)([€$£])$/, '$1 $2');
          break;
        }
      }
    }
    if (price && /^\d+(?:[.,]\d+)?$/.test(price)) {
      const num = parseFloat(price.replace(',', '.'));
      if (Number.isFinite(num)) price = num.toFixed(2).replace('.', ',') + ' €';
    }
    price = price.replace(/(\d)([€$£])$/, '$1 $2').slice(0, 40);

    let image = '';
    const amzImg = d.querySelector('#landingImage,#imgBlkFront,#ebooksImgBlkFront');
    if (amzImg) {
      image = abs(amzImg.getAttribute('data-old-hires'));
      if (!image && amzImg.dataset.aDynamicImage) {
        try {
          const map = JSON.parse(amzImg.dataset.aDynamicImage);
          let best = '';
          let bestA = -1;
          for (const [u, sz] of Object.entries(map)) {
            const a = Array.isArray(sz) ? sz[0] * sz[1] : 0;
            if (a > bestA) {
              bestA = a;
              best = u;
            }
          }
          image = abs(best);
        } catch {}
      }
      if (!image) image = abs(amzImg.currentSrc || amzImg.src);
    }
    if (!image) {
      image =
        ldImg ||
        abs(g('meta[property="og:image:secure_url"]')) ||
        abs(g('meta[property="og:image"]'));
    }
    if (!image) {
      let bestImg = '';
      let bestArea = 25000;
      d.querySelectorAll('img').forEach((im) => {
        const src = abs(im.currentSrc || im.src);
        if (!src || /\.(svg|ico)(\?|$)/i.test(src) || /logo|sprite|icon|avatar/i.test(src)) return;
        const r = im.getBoundingClientRect();
        const area = Math.max(im.naturalWidth * im.naturalHeight, r.width * r.height);
        if (r.width >= 150 && r.height >= 150 && area > bestArea) {
          bestArea = area;
          bestImg = src;
        }
      });
      image = bestImg;
    }

    const canon = d.querySelector('link[rel="canonical"]')?.href;
    const url = canon && canon.startsWith(location.origin) ? canon : location.href;
    const params = new URLSearchParams({ add: '1', url, title, price, image });
    window.open(dest + '?' + params.toString(), '_blank');
  };
  const compact = fn.toString().replace(/\s*\n\s*/g, ' ');
  return `javascript:(${compact})(${JSON.stringify(targetBase)})`;
}

// ---- Local reservation token storage ----
function getStoredReservations() {
  try {
    const raw = localStorage.getItem(RESERVATION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveReservationToken(itemId, token) {
  const map = getStoredReservations();
  map[itemId] = token;
  try {
    localStorage.setItem(RESERVATION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function removeReservationToken(itemId) {
  const map = getStoredReservations();
  delete map[itemId];
  try {
    localStorage.setItem(RESERVATION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

// ---- Safety & formatting helpers ----
function isSafeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeImageUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  if (/^\/?uploads\/[a-f0-9-]{36}\.(?:png|jpg|webp|gif)$/i.test(raw.trim())) {
    return true;
  }
  return isSafeHttpUrl(raw);
}

function normalizeImageSrc(raw) {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('/uploads/')) return trimmed.slice(1);
  return trimmed;
}

function extractDomain(raw) {
  try {
    const u = new URL(raw);
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function priorityWeight(priority) {
  if (priority === 'high') return 0;
  if (priority === 'normal') return 1;
  return 2;
}

// ---- Accessible Toast Notifications (popover="manual" + ariaNotify fallback) ----
let toastCounter = 0;

function announceForScreenReader(text) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(text);
    return;
  }
  els.ariaAnnouncer.textContent = '';
  setTimeout(() => {
    els.ariaAnnouncer.textContent = text;
  }, 50);
}

function restackToasts() {
  const toasts = [...els.toastRegion.querySelectorAll('.toast')];
  toasts.forEach((toast, idx) => {
    toast.style.bottom = `calc(1rem + ${idx * 4}rem)`;
  });
}

function showToast(message, { variant = 'default', duration = 4500 } = {}) {
  const anyModalOpen = document.querySelector('dialog[open]');
  if (anyModalOpen) {
    // Defer toast until modal closes per modern-web-guidance
    anyModalOpen.addEventListener(
      'close',
      () => showToast(message, { variant, duration }),
      { once: true }
    );
    return;
  }

  toastCounter += 1;
  const id = `toast-${toastCounter}`;
  const toast = document.createElement('div');
  toast.id = id;
  toast.className = `toast${variant === 'error' ? ' toast--error' : ''}`;
  toast.setAttribute('popover', 'manual');

  const textSpan = document.createElement('span');
  textSpan.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Benachrichtigung schließen');
  closeBtn.setAttribute('popovertarget', id);
  closeBtn.setAttribute('popovertargetaction', 'hide');
  closeBtn.textContent = '×';

  toast.append(textSpan, closeBtn);
  els.toastRegion.append(toast);

  const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
  const removeToast = () => {
    toast.remove();
    restackToasts();
  };

  let timer = null;
  const scheduleDismiss = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (toast.contains(document.activeElement)) {
        // Pause auto-dismiss while keyboard focus is inside toast
        toast.addEventListener('focusout', scheduleDismiss, { once: true });
        return;
      }
      if (supportsPopover && toast.matches(':popover-open')) {
        toast.hidePopover();
      } else {
        removeToast();
      }
    }, duration);
  };

  if (supportsPopover) {
    toast.addEventListener('toggle', (e) => {
      if (e.newState === 'closed') {
        clearTimeout(timer);
        removeToast();
      }
    });
    toast.showPopover();
  } else {
    toast.classList.add(':popover-open');
    closeBtn.addEventListener('click', () => {
      clearTimeout(timer);
      removeToast();
    });
  }

  restackToasts();
  announceForScreenReader(message);
  scheduleDismiss();
}

// ---- Dialog light-dismiss fallback (Safari) & close buttons ----
function initDialogs() {
  const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype;
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => dialog.close());
    });

    if (!supportsClosedBy) {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      });
    }
  });
}

// ---- Accessible :user-invalid ARIA sync ----
function initFormValidationA11y() {
  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const dirtyMap = new WeakMap();

  const syncField = (el) => {
    if (!el.matches?.('input, select, textarea')) return;
    let invalid = false;
    if (supportsUserInvalid) {
      invalid = el.matches(':user-invalid');
    } else {
      const s = dirtyMap.get(el);
      invalid = Boolean(s?.interacted && !el.validity.valid);
      el.classList.toggle('user-invalid-fallback', invalid);
    }
    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    linkError(el, invalid);
  };

  document.querySelectorAll('input, select, textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  document.addEventListener(
    'blur',
    (e) => {
      if (e.target.matches?.('input, select, textarea')) {
        const s = dirtyMap.get(e.target) || { interacted: false };
        if (e.target.value !== '') s.interacted = true;
        dirtyMap.set(e.target, s);
        syncField(e.target);
      }
    },
    true
  );

  document.addEventListener('input', (e) => {
    if (e.target.matches?.('input, select, textarea')) {
      syncField(e.target);
    }
  });

  document.addEventListener(
    'invalid',
    (e) => {
      dirtyMap.set(e.target, { interacted: true });
      syncField(e.target);
    },
    true
  );

  document.addEventListener(
    'reset',
    (e) => {
      setTimeout(() => {
        for (const el of e.target.elements || []) {
          dirtyMap.delete(el);
          el.classList.remove('user-invalid-fallback');
          if (el.matches?.('input, select, textarea')) {
            el.setAttribute('aria-invalid', 'false');
            linkError(el, false);
          }
        }
      });
    },
    true
  );
}

// ---- API Helper ----
async function api(url, { method = 'GET', body, headers = {} } = {}) {
  const relativeUrl = typeof url === 'string' && url.startsWith('/') ? url.slice(1) : url;
  const reqHeaders = { ...headers };
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  const res = await fetch(relativeUrl, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    throw new Error(data?.error || `Anfrage fehlgeschlagen (${res.status})`);
  }
  return data;
}

// ---- Load Wishlist ----
async function loadWishlist() {
  const tokens = Object.values(getStoredReservations()).filter(Boolean);
  const headers = {};
  if (tokens.length > 0) {
    headers['X-Reservation-Tokens'] = tokens.join(',');
  }
  const data = await api('/api/wishlist', { headers });
  state.settings = data.settings;
  state.auth = data.auth;
  state.items = data.items;
  renderAll();
}

// ---- Rendering ----
function renderHeaderAndHero() {
  const { settings, auth, items } = state;
  const isOwner = auth.authenticated;
  const surpriseActive = isOwner && settings.surpriseMode;

  document.title = settings.title || 'Mein Wunschzettel';
  els.headerBrand.textContent = settings.title || 'Wunschzettel';
  els.wishlistTitle.textContent = settings.title || 'Mein Wunschzettel';
  els.wishlistSubtitle.textContent = settings.subtitle || '';
  els.wishlistSubtitle.classList.toggle('hidden', !settings.subtitle);

  if (settings.occasion) {
    els.occasionBadge.textContent = settings.occasion;
    els.occasionBadge.classList.remove('hidden');
  } else {
    els.occasionBadge.classList.add('hidden');
  }

  // Header buttons
  els.addWishBtn.classList.toggle('hidden', !isOwner);
  els.settingsBtn.classList.toggle('hidden', !isOwner);
  if (isOwner) {
    els.authBtnLabel.textContent = 'Abmelden';
  } else if (!auth.configured) {
    els.authBtnLabel.textContent = 'Einrichten';
  } else {
    els.authBtnLabel.textContent = 'Anmelden';
  }

  // Banners
  els.setupBanner.classList.toggle('hidden', auth.configured || isOwner);
  els.ownerBanner.classList.toggle('hidden', !isOwner);
  if (isOwner) {
    if (surpriseActive) {
      els.ownerBannerTitle.textContent = 'Bearbeitungsmodus · Überraschungsmodus aktiv';
      els.ownerBannerText.textContent =
        'Reservierungen von Besuchern sind für dich ausgeblendet, damit die Überraschung erhalten bleibt.';
    } else {
      els.ownerBannerTitle.textContent = 'Bearbeitungsmodus aktiv';
      els.ownerBannerText.textContent =
        'Du kannst Wünsche verwalten und siehst aktuelle Reservierungen (Überraschungsmodus ist aus).';
    }
  }

  // Hide availability filter for owner when surprise mode is on
  els.availabilityFilter.classList.toggle('hidden', surpriseActive);
  if (surpriseActive && state.filters.availability !== 'all') {
    state.filters.availability = 'all';
    updateAvailabilityButtons();
  }

  // Stats pills
  els.heroStats.replaceChildren();
  if (items.length > 0) {
    const totalPill = createStatPill(`${items.length}`, items.length === 1 ? 'Wunsch' : 'Wünsche');
    els.heroStats.append(totalPill);

    if (!surpriseActive) {
      const reservedCount = items.filter((i) => i.reserved).length;
      const freeCount = items.length - reservedCount;
      els.heroStats.append(createStatPill(`${freeCount}`, 'noch frei', 'stat-pill--sage'));
      if (reservedCount > 0) {
        els.heroStats.append(createStatPill(`${reservedCount}`, 'reserviert'));
      }
    }
  }
}

function createStatPill(strongText, labelText, extraClass = '') {
  const pill = document.createElement('span');
  pill.className = `stat-pill ${extraClass}`.trim();
  const strong = document.createElement('strong');
  strong.textContent = strongText;
  pill.append(strong, document.createTextNode(` ${labelText}`));
  return pill;
}

function renderCategories() {
  const categories = [...new Set(state.items.map((i) => i.category).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'de')
  );

  if (categories.length <= 1) {
    els.categoryBar.classList.add('hidden');
    state.filters.category = 'all';
    return;
  }

  if (state.filters.category !== 'all' && !categories.includes(state.filters.category)) {
    state.filters.category = 'all';
  }

  els.categoryBar.classList.remove('hidden');
  els.categoryBar.replaceChildren();

  const allChip = createCategoryChip('all', 'Alle Kategorien');
  els.categoryBar.append(allChip);
  for (const cat of categories) {
    els.categoryBar.append(createCategoryChip(cat, cat));
  }
}

function createCategoryChip(value, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `chip${state.filters.category === value ? ' active' : ''}`;
  btn.textContent = label;
  btn.addEventListener('click', () => {
    state.filters.category = value;
    renderCategories();
    renderItems();
  });
  return btn;
}

function getFilteredItems() {
  const { search, category, availability, sort } = state.filters;
  const query = search.trim().toLowerCase();
  const surpriseActive = state.auth.authenticated && state.settings.surpriseMode;

  let list = state.items.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!surpriseActive) {
      if (availability === 'available' && item.reserved) return false;
      if (availability === 'reserved' && !item.reserved) return false;
    }
    if (query) {
      const hay = `${item.title} ${item.category} ${item.note} ${item.url}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  list = [...list];
  if (sort === 'priority') {
    list.sort((a, b) => priorityWeight(a.priority) - priorityWeight(b.priority) || a.order - b.order);
  } else if (sort === 'price-asc') {
    list.sort((a, b) => {
      const pa = a.priceNumeric ?? Number.POSITIVE_INFINITY;
      const pb = b.priceNumeric ?? Number.POSITIVE_INFINITY;
      return pa - pb || a.order - b.order;
    });
  } else if (sort === 'price-desc') {
    list.sort((a, b) => {
      const pa = a.priceNumeric ?? -1;
      const pb = b.priceNumeric ?? -1;
      return pb - pa || a.order - b.order;
    });
  } else if (sort === 'newest') {
    list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } else {
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  return list;
}

function renderItems() {
  const filtered = getFilteredItems();
  const isOwner = state.auth.authenticated;
  const canReorder =
    isOwner &&
    state.filters.sort === 'order' &&
    state.filters.category === 'all' &&
    state.filters.availability === 'all' &&
    !state.filters.search.trim();

  els.wishGrid.replaceChildren();

  if (filtered.length === 0) {
    els.emptyState.classList.remove('hidden');
    if (state.items.length === 0) {
      els.emptyTitle.textContent = 'Noch keine Wünsche vorhanden';
      els.emptyText.textContent = isOwner
        ? 'Füge deinen ersten Wunsch mit einem Produkt-Link hinzu — Titel, Preis und Bild lassen sich automatisch laden.'
        : 'Hier wurden noch keine Wünsche eingetragen. Schau später noch einmal vorbei!';
      els.emptyActionBtn.classList.toggle('hidden', !isOwner);
    } else {
      els.emptyTitle.textContent = 'Keine passenden Wünsche gefunden';
      els.emptyText.textContent = 'Passe deine Suche oder die Filter an, um wieder alle Wünsche zu sehen.';
      els.emptyActionBtn.classList.add('hidden');
    }
    return;
  }

  els.emptyState.classList.add('hidden');

  filtered.forEach((item, index) => {
    els.wishGrid.append(createWishCard(item, { isOwner, canReorder, index, total: filtered.length }));
  });
}

function createPlaceholderNode(category) {
  const wrap = document.createElement('div');
  wrap.className = 'wish-placeholder';

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '34');
  svg.setAttribute('height', '34');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const p1 = document.createElementNS(svgNS, 'polyline');
  p1.setAttribute('points', '20 12 20 22 4 22 4 12');
  const r1 = document.createElementNS(svgNS, 'rect');
  r1.setAttribute('x', '2');
  r1.setAttribute('y', '7');
  r1.setAttribute('width', '20');
  r1.setAttribute('height', '5');
  const l1 = document.createElementNS(svgNS, 'line');
  l1.setAttribute('x1', '12');
  l1.setAttribute('y1', '22');
  l1.setAttribute('x2', '12');
  l1.setAttribute('y2', '7');
  const p2 = document.createElementNS(svgNS, 'path');
  p2.setAttribute('d', 'M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z');
  const p3 = document.createElementNS(svgNS, 'path');
  p3.setAttribute('d', 'M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z');
  svg.append(p1, r1, l1, p2, p3);

  const label = document.createElement('span');
  label.className = 'wish-placeholder-cat';
  label.textContent = category || 'Wunsch';

  wrap.append(svg, label);
  return wrap;
}

function createWishCard(item, { isOwner, canReorder, index, total }) {
  const card = document.createElement('article');
  const isReservedVisible = !item.reservationHidden && Boolean(item.reserved);
  card.className = `wish-card${isReservedVisible ? ' wish-card--reserved' : ''}`;

  // Media header
  const media = document.createElement('div');
  media.className = 'wish-media';

  if (isSafeImageUrl(item.imageUrl)) {
    const img = document.createElement('img');
    img.src = normalizeImageSrc(item.imageUrl);
    img.alt = item.title;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.replaceWith(createPlaceholderNode(item.category));
    });
    media.append(img);
  } else {
    media.append(createPlaceholderNode(item.category));
  }

  // Badges overlay
  const badges = document.createElement('div');
  badges.className = 'wish-badges';

  const leftBadgeSlot = document.createElement('div');
  if (item.priority === 'high') {
    const b = document.createElement('span');
    b.className = 'badge badge-high';
    b.textContent = '★ Herzenswunsch';
    leftBadgeSlot.append(b);
  } else if (item.priority === 'low') {
    const b = document.createElement('span');
    b.className = 'badge badge-low';
    b.textContent = 'Kleinigkeit';
    leftBadgeSlot.append(b);
  }

  const rightBadgeSlot = document.createElement('div');
  if (isReservedVisible) {
    const b = document.createElement('span');
    b.className = `badge ${item.isMine ? 'badge-mine' : 'badge-reserved'}`;
    b.textContent = item.isMine ? '✓ Von dir reserviert' : '✓ Reserviert';
    rightBadgeSlot.append(b);
  }

  badges.append(leftBadgeSlot, rightBadgeSlot);
  media.append(badges);

  // Body
  const body = document.createElement('div');
  body.className = 'wish-body';

  const meta = document.createElement('div');
  meta.className = 'wish-meta';

  const cat = document.createElement('span');
  cat.className = 'wish-category';
  cat.textContent = item.category || 'Sonstiges';
  meta.append(cat);

  if (item.price) {
    const price = document.createElement('span');
    price.className = 'wish-price';
    price.textContent = item.price;
    meta.append(price);
  }

  const title = document.createElement('h3');
  title.className = 'wish-title';
  title.textContent = item.title;

  body.append(meta, title);

  if (isSafeHttpUrl(item.url)) {
    const domain = document.createElement('span');
    domain.className = 'wish-domain';
    domain.textContent = extractDomain(item.url);
    body.append(domain);
  }

  if (item.note) {
    const note = document.createElement('p');
    note.className = 'wish-note';
    note.textContent = item.note;
    body.append(note);
  }

  // Owner reservation info (only when surpriseMode is OFF)
  if (isOwner && isReservedVisible) {
    const box = document.createElement('div');
    box.className = 'reservation-owner-box';
    const who = document.createElement('strong');
    who.textContent = item.reservedBy ? `Reserviert von ${item.reservedBy}` : 'Anonym reserviert';
    box.append(who);
    if (item.reservedNote) {
      const rNote = document.createElement('span');
      rNote.textContent = `„${item.reservedNote}“`;
      box.append(rNote);
    }
    body.append(box);
  }

  // Footer actions
  const footer = document.createElement('div');
  footer.className = 'wish-footer';

  const primaryActions = document.createElement('div');
  primaryActions.className = 'wish-primary-actions';

  if (isSafeHttpUrl(item.url)) {
    const link = document.createElement('a');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = `btn btn-sm ${isOwner ? 'btn-outline' : 'btn-primary'}`;
    link.textContent = 'Zum Shop ↗';
    primaryActions.append(link);
  }

  if (!isOwner) {
    if (!item.reserved) {
      const reserveBtn = document.createElement('button');
      reserveBtn.type = 'button';
      reserveBtn.className = 'btn btn-sm btn-sage';
      reserveBtn.textContent = 'Reservieren';
      reserveBtn.addEventListener('click', () => openReserveDialog(item));
      primaryActions.append(reserveBtn);
    } else if (item.isMine) {
      const unreserveBtn = document.createElement('button');
      unreserveBtn.type = 'button';
      unreserveBtn.className = 'btn btn-sm btn-outline';
      unreserveBtn.textContent = 'Reservierung aufheben';
      unreserveBtn.addEventListener('click', () => handleVisitorUnreserve(item));
      primaryActions.append(unreserveBtn);
    } else {
      const takenBtn = document.createElement('button');
      takenBtn.type = 'button';
      takenBtn.className = 'btn btn-sm btn-outline';
      takenBtn.disabled = true;
      takenBtn.textContent = 'Bereits vergeben';
      primaryActions.append(takenBtn);
    }
  } else if (isReservedVisible) {
    const clearResBtn = document.createElement('button');
    clearResBtn.type = 'button';
    clearResBtn.className = 'btn btn-sm btn-outline';
    clearResBtn.textContent = 'Reservierung lösen';
    clearResBtn.addEventListener('click', () => confirmOwnerUnreserve(item));
    primaryActions.append(clearResBtn);
  }

  if (primaryActions.childNodes.length > 0) {
    footer.append(primaryActions);
  }

  if (isOwner) {
    const ownerRow = document.createElement('div');
    ownerRow.className = 'wish-owner-actions';

    const orderGroup = document.createElement('div');
    orderGroup.className = 'wish-owner-group';

    if (canReorder) {
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'mini-btn';
      upBtn.textContent = '↑';
      upBtn.title = 'Nach oben verschieben';
      upBtn.setAttribute('aria-label', `${item.title} nach oben verschieben`);
      upBtn.disabled = index === 0;
      upBtn.addEventListener('click', () => moveItem(item.id, -1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'mini-btn';
      downBtn.textContent = '↓';
      downBtn.title = 'Nach unten verschieben';
      downBtn.setAttribute('aria-label', `${item.title} nach unten verschieben`);
      downBtn.disabled = index === total - 1;
      downBtn.addEventListener('click', () => moveItem(item.id, 1));

      orderGroup.append(upBtn, downBtn);
    }

    const editGroup = document.createElement('div');
    editGroup.className = 'wish-owner-group';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mini-btn';
    editBtn.textContent = 'Bearbeiten';
    editBtn.addEventListener('click', () => openWishDialog(item));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-btn mini-btn--danger';
    delBtn.textContent = 'Löschen';
    delBtn.addEventListener('click', () => confirmDeleteWish(item));

    editGroup.append(editBtn, delBtn);
    ownerRow.append(orderGroup, editGroup);
    footer.append(ownerRow);
  }

  body.append(footer);
  card.append(media, body);
  return card;
}

function renderAll() {
  renderHeaderAndHero();
  renderCategories();
  renderItems();
}

function updateAvailabilityButtons() {
  els.availabilityFilter.querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.availability === state.filters.availability);
  });
}

// ---- Auth Dialog ----
function openAuthDialog() {
  els.authForm.reset();
  els.authFormError.classList.add('hidden');

  const isSetup = !state.auth.configured;
  els.authDialogTitle.textContent = isSetup ? 'Passwort festlegen' : 'Anmelden';
  els.authDialogLead.textContent = isSetup
    ? 'Lege ein Passwort fest, mit dem du deinen Wunschzettel bearbeiten kannst. Andere können die Liste weiterhin ohne Passwort ansehen.'
    : 'Gib dein Passwort ein, um Wünsche und Links hinzuzufügen oder zu bearbeiten.';
  els.authSubmitBtn.textContent = isSetup ? 'Passwort speichern & starten' : 'Anmelden';
  els.authPasswordHint.classList.toggle('hidden', !isSetup);
  els.authConfirmWrap.classList.toggle('hidden', !isSetup);
  els.authPasswordConfirm.required = isSetup;
  els.authPassword.autocomplete = isSetup ? 'new-password' : 'current-password';

  els.authDialog.showModal();
  els.authPassword.focus();
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  els.authFormError.classList.add('hidden');

  const isSetup = !state.auth.configured;
  const password = els.authPassword.value;

  if (!els.authForm.checkValidity()) {
    els.authForm.reportValidity();
    return;
  }

  if (isSetup && password !== els.authPasswordConfirm.value) {
    els.authFormError.textContent = 'Die beiden Passwörter stimmen nicht überein.';
    els.authFormError.classList.remove('hidden');
    els.authPasswordConfirm.focus();
    return;
  }

  els.authSubmitBtn.disabled = true;
  try {
    await api(isSetup ? '/api/auth/setup' : '/api/auth/login', {
      method: 'POST',
      body: { password },
    });
    els.authDialog.close();
    await loadWishlist();
    if (pendingPrefillWish) {
      maybeOpenPendingPrefill();
    } else {
      showToast(isSetup ? 'Passwort eingerichtet! Du bist jetzt angemeldet.' : 'Erfolgreich angemeldet.');
    }
  } catch (err) {
    els.authFormError.textContent = err.message;
    els.authFormError.classList.remove('hidden');
  } finally {
    els.authSubmitBtn.disabled = false;
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    await loadWishlist();
    showToast('Abgemeldet. Du siehst jetzt die Besucher-Ansicht.');
  } catch (err) {
    showToast(err.message, { variant: 'error' });
  }
}

// ---- Add / Edit Wish Dialog ----
function updateImagePreview(url) {
  if (isSafeImageUrl(url)) {
    els.wishImagePreview.src = normalizeImageSrc(url);
    els.wishImagePreviewWrap.classList.remove('hidden');
  } else {
    els.wishImagePreviewWrap.classList.add('hidden');
    els.wishImagePreview.removeAttribute('src');
  }
}

async function uploadImageFile(file) {
  if (!file) return;
  els.wishFormError.classList.add('hidden');
  els.wishFormNotice.classList.add('hidden');
  if (file.size > 5 * 1024 * 1024) {
    els.wishFormError.textContent = 'Das Bild ist größer als 5 MB.';
    els.wishFormError.classList.remove('hidden');
    return;
  }

  els.uploadImageBtn.disabled = true;
  els.uploadImageBtn.textContent = 'Lädt hoch...';
  try {
    const res = await fetch('api/uploads', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Bild konnte nicht hochgeladen werden.');
    }
    els.wishImageUrl.value = data.imageUrl;
    updateImagePreview(data.imageUrl);
  } catch (err) {
    els.wishFormError.textContent = err.message;
    els.wishFormError.classList.remove('hidden');
  } finally {
    els.uploadImageBtn.disabled = false;
    els.uploadImageBtn.textContent = 'Bild hochladen';
    els.wishImageFile.value = '';
  }
}

function openWishDialog(item = null, prefill = null) {
  els.wishForm.reset();
  els.wishFormError.classList.add('hidden');
  els.wishFormNotice.classList.add('hidden');

  if (item) {
    els.wishDialogTitle.textContent = 'Wunsch bearbeiten';
    els.wishSubmitBtn.textContent = 'Änderungen speichern';
    els.wishId.value = item.id;
    els.wishUrl.value = item.url || '';
    els.wishTitle.value = item.title || '';
    els.wishPrice.value = item.price || '';
    els.wishCategory.value = item.category || '';
    els.wishPriority.value = item.priority || 'normal';
    els.wishImageUrl.value = item.imageUrl || '';
    els.wishNote.value = item.note || '';
    updateImagePreview(item.imageUrl || '');
  } else {
    els.wishDialogTitle.textContent = 'Neuer Wunsch';
    els.wishSubmitBtn.textContent = 'Wunsch hinzufügen';
    els.wishId.value = '';
    els.wishPriority.value = 'normal';
    if (prefill) {
      els.wishUrl.value = prefill.url || '';
      els.wishTitle.value = prefill.title || '';
      els.wishPrice.value = prefill.price || '';
      els.wishImageUrl.value = prefill.imageUrl || '';
      els.wishNote.value = prefill.note || '';
      updateImagePreview(prefill.imageUrl || '');
    } else {
      updateImagePreview('');
    }
  }

  els.wishDialog.showModal();
  if (prefill && prefill.title) {
    els.wishTitle.focus();
  } else {
    els.wishUrl.focus();
  }
}

async function handleFetchPreview() {
  const rawUrl = els.wishUrl.value.trim();
  els.wishFormError.classList.add('hidden');
  els.wishFormNotice.classList.add('hidden');
  if (!rawUrl) {
    els.wishFormError.textContent = 'Bitte füge zuerst einen Produkt-Link ein.';
    els.wishFormError.classList.remove('hidden');
    els.wishUrl.focus();
    return;
  }

  els.fetchPreviewBtn.disabled = true;
  els.fetchPreviewBtn.textContent = 'Lädt...';
  try {
    const preview = await api('/api/preview', {
      method: 'POST',
      body: { url: rawUrl },
    });
    if (preview.url) els.wishUrl.value = preview.url;
    if (preview.title && !els.wishTitle.value.trim()) els.wishTitle.value = preview.title;
    if (preview.price && !els.wishPrice.value.trim()) els.wishPrice.value = preview.price;
    if (preview.imageUrl) {
      els.wishImageUrl.value = preview.imageUrl;
      updateImagePreview(preview.imageUrl);
    }
    if (preview.description && !els.wishNote.value.trim()) {
      els.wishNote.value = preview.description;
    }
    if (preview.warning) {
      els.wishFormNotice.textContent = preview.warning;
      els.wishFormNotice.classList.remove('hidden');
    } else if (!preview.title && !preview.imageUrl && !preview.price) {
      els.wishFormNotice.textContent =
        'Für diesen Shop konnten keine automatischen Daten geladen werden. Du kannst die Felder manuell ausfüllen und ein Bild hochladen oder per Strg+V einfügen.';
      els.wishFormNotice.classList.remove('hidden');
    }
  } catch (err) {
    els.wishFormError.textContent = `${err.message} Du kannst die Felder manuell ausfüllen oder ein Bild per Strg+V einfügen.`;
    els.wishFormError.classList.remove('hidden');
  } finally {
    els.fetchPreviewBtn.disabled = false;
    els.fetchPreviewBtn.textContent = 'Vorschau laden';
  }
}

async function handleWishSubmit(e) {
  e.preventDefault();
  els.wishFormError.classList.add('hidden');

  // Auto-prepend https:// only when no URI scheme or local upload path was provided
  const rawUrl = els.wishUrl.value.trim();
  if (rawUrl && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawUrl)) {
    els.wishUrl.value = `https://${rawUrl}`;
  }
  const rawImg = els.wishImageUrl.value.trim();
  if (
    rawImg &&
    !/^\/?uploads\//i.test(rawImg) &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawImg)
  ) {
    els.wishImageUrl.value = `https://${rawImg}`;
  }
  if (els.wishImageUrl.value.trim() && !isSafeImageUrl(els.wishImageUrl.value.trim())) {
    els.wishFormError.textContent = 'Bitte gib eine gültige Bild-URL (https://...) ein oder lade ein Bild hoch.';
    els.wishFormError.classList.remove('hidden');
    els.wishImageUrl.focus();
    return;
  }

  if (!els.wishForm.checkValidity()) {
    els.wishForm.reportValidity();
    return;
  }

  const id = els.wishId.value;
  const payload = {
    title: els.wishTitle.value.trim(),
    url: els.wishUrl.value.trim(),
    price: els.wishPrice.value.trim(),
    category: els.wishCategory.value.trim() || 'Sonstiges',
    priority: els.wishPriority.value,
    imageUrl: els.wishImageUrl.value.trim(),
    note: els.wishNote.value.trim(),
  };

  els.wishSubmitBtn.disabled = true;
  try {
    if (id) {
      await api(`/api/items/${encodeURIComponent(id)}`, { method: 'PUT', body: payload });
    } else {
      await api('/api/items', { method: 'POST', body: payload });
    }
    els.wishDialog.close();
    await loadWishlist();
    showToast(id ? 'Wunsch wurde aktualisiert.' : 'Wunsch wurde hinzugefügt.');
  } catch (err) {
    els.wishFormError.textContent = err.message;
    els.wishFormError.classList.remove('hidden');
  } finally {
    els.wishSubmitBtn.disabled = false;
  }
}

async function moveItem(itemId, delta) {
  const ordered = [...state.items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const idx = ordered.findIndex((i) => i.id === itemId);
  const nextIdx = idx + delta;
  if (idx === -1 || nextIdx < 0 || nextIdx >= ordered.length) return;

  const [moved] = ordered.splice(idx, 1);
  ordered.splice(nextIdx, 0, moved);
  const orderedIds = ordered.map((i) => i.id);

  try {
    await api('/api/items/reorder', { method: 'POST', body: { orderedIds } });
    await loadWishlist();
  } catch (err) {
    showToast(err.message, { variant: 'error' });
  }
}

function openConfirmDialog({ title, text, actionLabel, onConfirm }) {
  els.confirmDialogTitle.textContent = title;
  els.confirmDialogText.textContent = text;
  els.confirmDialogAction.textContent = actionLabel;
  pendingConfirmAction = onConfirm;
  els.confirmDialog.showModal();
}

function confirmDeleteWish(item) {
  openConfirmDialog({
    title: 'Wunsch löschen?',
    text: `Möchtest du „${item.title}“ wirklich von deinem Wunschzettel entfernen?`,
    actionLabel: 'Endgültig löschen',
    onConfirm: async () => {
      await api(`/api/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      await loadWishlist();
      showToast('Wunsch wurde gelöscht.');
    },
  });
}

function confirmOwnerUnreserve(item) {
  openConfirmDialog({
    title: 'Reservierung lösen?',
    text: `Möchtest du die Reservierung für „${item.title}“ wirklich zurücksetzen?`,
    actionLabel: 'Reservierung lösen',
    onConfirm: async () => {
      await api(`/api/items/${encodeURIComponent(item.id)}/unreserve`, { method: 'POST', body: {} });
      await loadWishlist();
      showToast('Reservierung wurde zurückgesetzt.');
    },
  });
}

// ---- Visitor Reserve / Unreserve ----
function openReserveDialog(item) {
  els.reserveForm.reset();
  els.reserveFormError.classList.add('hidden');
  els.reserveItemId.value = item.id;
  els.reserveItemSummary.textContent = `Du möchtest „${item.title}“${item.price ? ` (${item.price})` : ''} für dich reservieren.`;
  els.reserveDialog.showModal();
  els.reserveBy.focus();
}

async function handleReserveSubmit(e) {
  e.preventDefault();
  els.reserveFormError.classList.add('hidden');
  const itemId = els.reserveItemId.value;
  if (!itemId) return;

  els.reserveSubmitBtn.disabled = true;
  try {
    const res = await api(`/api/items/${encodeURIComponent(itemId)}/reserve`, {
      method: 'POST',
      body: {
        by: els.reserveBy.value.trim(),
        note: els.reserveNote.value.trim(),
      },
    });
    if (res.reservationToken) {
      saveReservationToken(itemId, res.reservationToken);
    }
    els.reserveDialog.close();
    await loadWishlist();
    showToast('Vielen Dank! Der Wunsch wurde für dich reserviert.');
  } catch (err) {
    els.reserveFormError.textContent = err.message;
    els.reserveFormError.classList.remove('hidden');
    await loadWishlist().catch(() => {});
  } finally {
    els.reserveSubmitBtn.disabled = false;
  }
}

async function handleVisitorUnreserve(item) {
  const token = getStoredReservations()[item.id];
  if (!token) {
    showToast('Reservierungstoken wurde in diesem Browser nicht gefunden.', { variant: 'error' });
    return;
  }
  try {
    await api(`/api/items/${encodeURIComponent(item.id)}/unreserve`, {
      method: 'POST',
      body: { reservationToken: token },
    });
    removeReservationToken(item.id);
    await loadWishlist();
    showToast('Deine Reservierung wurde aufgehoben.');
  } catch (err) {
    showToast(err.message, { variant: 'error' });
  }
}

// ---- Settings Dialog ----
function openSettingsDialog({ scrollToBookmarklet = false } = {}) {
  els.settingsFormError.classList.add('hidden');
  els.passwordFormError.classList.add('hidden');
  els.passwordChangeForm.reset();

  els.settingsTitle.value = state.settings.title || '';
  els.settingsOccasion.value = state.settings.occasion || '';
  els.settingsSubtitle.value = state.settings.subtitle || '';
  els.settingsSurpriseMode.checked = Boolean(state.settings.surpriseMode);
  els.bookmarkletLink.href = buildBookmarkletHref();

  const managedByEnv = Boolean(state.auth.managedByEnv);
  els.envPasswordNote.classList.toggle('hidden', !managedByEnv);
  els.passwordChangeFields.classList.toggle('hidden', managedByEnv);

  els.settingsDialog.showModal();
  if (scrollToBookmarklet) {
    els.bookmarkletSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else {
    els.settingsTitle.focus();
  }
}

async function handleSettingsSubmit(e) {
  e.preventDefault();
  els.settingsFormError.classList.add('hidden');
  if (!els.settingsForm.checkValidity()) {
    els.settingsForm.reportValidity();
    return;
  }

  els.settingsSubmitBtn.disabled = true;
  try {
    await api('/api/settings', {
      method: 'PUT',
      body: {
        title: els.settingsTitle.value.trim(),
        occasion: els.settingsOccasion.value.trim(),
        subtitle: els.settingsSubtitle.value.trim(),
        surpriseMode: els.settingsSurpriseMode.checked,
      },
    });
    els.settingsDialog.close();
    await loadWishlist();
    showToast('Einstellungen gespeichert.');
  } catch (err) {
    els.settingsFormError.textContent = err.message;
    els.settingsFormError.classList.remove('hidden');
  } finally {
    els.settingsSubmitBtn.disabled = false;
  }
}

async function handlePasswordChange(e) {
  e.preventDefault();
  els.passwordFormError.classList.add('hidden');
  if (!els.passwordChangeForm.checkValidity()) {
    els.passwordChangeForm.reportValidity();
    return;
  }

  els.passwordSubmitBtn.disabled = true;
  try {
    await api('/api/auth/password', {
      method: 'POST',
      body: {
        currentPassword: els.currentPassword.value,
        newPassword: els.newPassword.value,
      },
    });
    els.passwordChangeForm.reset();
    els.settingsDialog.close();
    showToast('Passwort wurde erfolgreich geändert.');
  } catch (err) {
    els.passwordFormError.textContent = err.message;
    els.passwordFormError.classList.remove('hidden');
  } finally {
    els.passwordSubmitBtn.disabled = false;
  }
}

// ---- Share Wishlist Link ----
async function handleShare() {
  const shareUrl = window.location.origin + window.location.pathname;
  if (navigator.share) {
    try {
      await navigator.share({
        title: state.settings.title || 'Mein Wunschzettel',
        text: 'Hier ist mein Wunschzettel:',
        url: shareUrl,
      });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast('Link zum Wunschzettel wurde in die Zwischenablage kopiert!');
  } catch {
    showToast(`Teile diesen Link: ${shareUrl}`);
  }
}

// ---- Event Bindings ----
function bindEvents() {
  els.shareBtn.addEventListener('click', handleShare);
  els.addWishBtn.addEventListener('click', () => openWishDialog());
  els.emptyActionBtn.addEventListener('click', () => openWishDialog());
  els.settingsBtn.addEventListener('click', () => openSettingsDialog());
  els.bannerSettingsBtn.addEventListener('click', () => openSettingsDialog());
  els.bannerBookmarkletBtn.addEventListener('click', () =>
    openSettingsDialog({ scrollToBookmarklet: true })
  );
  els.bookmarkletLink.addEventListener('click', (e) => {
    e.preventDefault();
    els.copyBookmarkletBtn.focus();
  });
  els.copyBookmarkletBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(buildBookmarkletHref());
      els.copyBookmarkletBtn.textContent = 'Kopiert ✓';
      setTimeout(() => {
        els.copyBookmarkletBtn.textContent = 'Code kopieren';
      }, 2000);
    } catch {
      els.copyBookmarkletBtn.textContent = 'Bitte Button ziehen';
    }
  });
  els.setupBannerBtn.addEventListener('click', openAuthDialog);

  els.authBtn.addEventListener('click', () => {
    if (state.auth.authenticated) {
      handleLogout();
    } else {
      openAuthDialog();
    }
  });

  els.authForm.addEventListener('submit', handleAuthSubmit);
  els.wishForm.addEventListener('submit', handleWishSubmit);
  els.fetchPreviewBtn.addEventListener('click', handleFetchPreview);

  let lastAutoPreviewUrl = '';
  const maybeAutoFetchPreview = () => {
    const val = els.wishUrl.value.trim();
    if (
      val &&
      val !== lastAutoPreviewUrl &&
      !els.wishTitle.value.trim() &&
      !els.wishImageUrl.value.trim() &&
      !els.fetchPreviewBtn.disabled
    ) {
      lastAutoPreviewUrl = val;
      handleFetchPreview();
    }
  };
  els.wishUrl.addEventListener('paste', () => setTimeout(maybeAutoFetchPreview, 60));
  els.wishUrl.addEventListener('change', maybeAutoFetchPreview);
  els.uploadImageBtn.addEventListener('click', () => els.wishImageFile.click());
  els.wishImageFile.addEventListener('change', () => {
    const file = els.wishImageFile.files?.[0];
    if (file) uploadImageFile(file);
  });
  els.removeImageBtn.addEventListener('click', () => {
    els.wishImageUrl.value = '';
    updateImagePreview('');
  });
  els.wishDialog.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          uploadImageFile(file);
          return;
        }
      }
    }
  });
  els.wishImageUrl.addEventListener('input', () => updateImagePreview(els.wishImageUrl.value.trim()));
  els.wishImagePreview.addEventListener('error', () => {
    els.wishImagePreviewWrap.classList.add('hidden');
  });

  els.reserveForm.addEventListener('submit', handleReserveSubmit);
  els.settingsForm.addEventListener('submit', handleSettingsSubmit);
  els.passwordChangeForm.addEventListener('submit', handlePasswordChange);

  els.confirmDialogAction.addEventListener('click', async () => {
    if (!pendingConfirmAction) return;
    const action = pendingConfirmAction;
    pendingConfirmAction = null;
    els.confirmDialogAction.disabled = true;
    try {
      els.confirmDialog.close();
      await action();
    } catch (err) {
      showToast(err.message, { variant: 'error' });
    } finally {
      els.confirmDialogAction.disabled = false;
    }
  });

  els.searchInput.addEventListener('input', () => {
    state.filters.search = els.searchInput.value;
    renderItems();
  });

  els.availabilityFilter.addEventListener('click', (e) => {
    const btn = e.target.closest('.segmented-btn');
    if (!btn) return;
    state.filters.availability = btn.dataset.availability;
    updateAvailabilityButtons();
    renderItems();
  });

  els.sortSelect.addEventListener('change', () => {
    state.filters.sort = els.sortSelect.value;
    renderItems();
  });
}

// ---- Boot ----
initDialogs();
initFormValidationA11y();
bindEvents();
pendingPrefillWish = consumeBookmarkletParams();

loadWishlist()
  .then(() => {
    maybeOpenPendingPrefill();
  })
  .catch((err) => {
    showToast(`Wunschzettel konnte nicht geladen werden: ${err.message}`, { variant: 'error' });
  });
