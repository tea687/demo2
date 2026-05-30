// ============================================================
// Service Worker — 如厕记录 PWA
// Cache strategy: Network-first for HTML, Cache-first for CDN,
// Stale-while-revalidate for static assets
// ============================================================

const CACHE_VERSION = 'bm-tracker-v2';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const DYNAMIC_CACHE = `${CACHE_VERSION}-dynamic`;
const CDN_CACHE = `${CACHE_VERSION}-cdn`;

// Resources to precache on install
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-192-maskable.png',
  '/icons/icon-512-maskable.png'
];

// CDN resources (cache-first — rarely change)
const CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js'
];

// ============================================================
// Install — precache critical resources
// ============================================================
self.addEventListener('install', (event) => {
  console.log('[SW] Installing...');
  event.waitUntil(
    Promise.all([
      caches.open(STATIC_CACHE).then((cache) => {
        console.log('[SW] Precaching static assets');
        return cache.addAll(PRECACHE_URLS).catch((err) => {
          console.warn('[SW] Some precache URLs failed (expected for first load):', err.message);
        });
      }),
      caches.open(CDN_CACHE).then((cache) => {
        console.log('[SW] Caching CDN resources');
        return Promise.allSettled(
          CDN_URLS.map((url) =>
            cache.add(url).catch((err) => {
              console.warn('[SW] CDN cache failed:', url, err.message);
            })
          )
        );
      })
    ]).then(() => {
      console.log('[SW] Install complete — skipping waiting');
      return self.skipWaiting();
    })
  );
});

// ============================================================
// Activate — clean old caches
// ============================================================
self.addEventListener('activate', (event) => {
  console.log('[SW] Activating...');
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => {
            return name.startsWith('bm-tracker-') && name !== STATIC_CACHE && name !== DYNAMIC_CACHE && name !== CDN_CACHE;
          })
          .map((name) => {
            console.log('[SW] Deleting old cache:', name);
            return caches.delete(name);
          })
      );
    }).then(() => {
      console.log('[SW] Claiming clients');
      return self.clients.claim();
    })
  );
});

// ============================================================
// Fetch — intelligent routing by resource type
// ============================================================
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle GET requests
  if (request.method !== 'GET') return;

  // Skip non-http(s) requests and chrome-extension
  if (!url.protocol.startsWith('http')) return;

  // === CDN resources: Cache First ===
  if (CDN_URLS.some((cdn) => url.href.startsWith(cdn.split('@')[0]))) {
    event.respondWith(cacheFirst(request, CDN_CACHE));
    return;
  }

  // === Navigation (HTML pages): Network First ===
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }

  // === Static assets (icons, manifest): Cache First ===
  if (
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.json'
  ) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // === Everything else: Stale While Revalidate ===
  event.respondWith(staleWhileRevalidate(request, DYNAMIC_CACHE));
});

// ============================================================
// Caching Strategies
// ============================================================

// Cache First — check cache first, fallback to network
async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    // Offline fallback for navigation
    if (request.mode === 'navigate') {
      const fallback = await caches.match('/');
      if (fallback) return fallback;
    }
    return new Response('Offline — Resource not available', { status: 503 });
  }
}

// Network First — try network first, fallback to cache
async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) return cached;

    // Ultimate fallback
    const fallback = await caches.match('/');
    if (fallback) return fallback;
    return new Response('You are offline and this page is not cached.', { status: 503 });
  }
}

// Stale While Revalidate — return cached, update cache in background
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const fetchPromise = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => {});

  return cached || fetchPromise;
}

// ============================================================
// Message handling — allow clients to trigger updates
// ============================================================
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
