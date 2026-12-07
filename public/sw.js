/*
 * Spliit service worker.
 *
 * A lightweight, dependency-free service worker that caches static assets to
 * save bandwidth and improve load performance, while always serving fresh data
 * for dynamic/API requests.
 *
 * Caching strategy:
 *  - Static assets (bundles, icons, fonts):
 *    cache-first — fetched from the network once, then served from cache.
 *  - Public page navigations: network-first with a cached fallback.
 *  - Group pages: network only. The offline form uses explicit local snapshots.
 *  - API / tRPC requests and any non-GET request: never cached (always network),
 *    so expense data is never stale.
 *
 * Bump CACHE_VERSION to invalidate all previously cached content on deploy.
 */

importScripts('/offline-expenses/queue.js')

const CACHE_VERSION = 'v8'
const PRECACHE = `spliit-precache-${CACHE_VERSION}`
const RUNTIME = `spliit-runtime-${CACHE_VERSION}`

const OFFLINE_URL = '/offline.html'
const OFFLINE_CAPTURE_URL = '/offline-expenses.html'
const OFFLINE_CAPTURE_ASSETS = [
  OFFLINE_CAPTURE_URL,
  '/offline-expenses/queue.js',
  '/offline-expenses/form.js',
  '/offline-expenses/styles.css',
]

// Minimal app shell precached on install so the app can boot offline.
const PRECACHE_URLS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icons/spliit-192.png',
  '/icons/spliit-512.png',
  '/icons/spliit-maskable-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE)
      await cache.addAll(
        OFFLINE_CAPTURE_ASSETS.map(
          (url) => new Request(url, { cache: 'reload' }),
        ),
      )
      // Use `addAll` per-URL so a single missing asset does not abort install.
      await Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })),
        ),
      )
      // Note: we intentionally do NOT call skipWaiting() here. A new worker
      // stays in the "waiting" state until the page explicitly tells it to
      // activate (see the message handler below), which lets the UI prompt the
      // user to reload instead of swapping assets out from under a live page.
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([PRECACHE, RUNTIME])
      const keys = await caches.keys()
      await Promise.all(
        keys.map((key) =>
          key.startsWith('spliit-') && !keep.has(key)
            ? caches.delete(key)
            : undefined,
        ),
      )
      await self.clients.claim()
    })(),
  )
})

/** Cache-first: serve from cache, falling back to network and storing the result. */
async function cacheFirst(request, cacheName) {
  // Match across all caches (including PRECACHE) so precached assets such as
  // the offline page's logo are served even before they land in `cacheName`.
  const cached = await caches.match(request)
  if (cached) return cached
  const cache = await caches.open(cacheName)
  const response = await fetch(request)
  if (response && response.ok) cache.put(request, response.clone())
  return response
}

/** Network-first: try the network, fall back to cache, then the offline page. */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  try {
    const response = await fetch(request)
    const cacheControl = response.headers.get('Cache-Control') ?? ''
    if (response.ok && !/\b(?:private|no-store)\b/i.test(cacheControl)) {
      cache.put(request, response.clone())
    }
    return response
  } catch (err) {
    if (new URL(request.url).pathname === '/') {
      const capture = await preparedOfflinePage()
      if (capture) return capture
    }
    const cached = await cache.match(request)
    if (cached) return cached
    const offline = await caches.match(OFFLINE_URL)
    if (offline) return offline
    throw err
  }
}

async function preparedOfflinePage(groupId) {
  try {
    const prepared = groupId
      ? await self.SpliitOffline.readGroup(groupId)
      : (await self.SpliitOffline.readAll('groups')).length > 0
    if (prepared) return caches.match(OFFLINE_CAPTURE_URL)
  } catch {
    // The usual offline page is available even when IndexedDB is blocked.
  }
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    /\.(?:js|css|woff2?|ttf|otf|eot|png|svg|ico|webp|gif|jpg|jpeg)$/.test(
      url.pathname,
    )
  )
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  // Only handle same-origin GET requests; let everything else hit the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  // Never cache dynamic data — always go to the network.
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate' && url.pathname === OFFLINE_CAPTURE_URL) {
    event.respondWith(
      caches.match(OFFLINE_CAPTURE_URL).then((page) => page || fetch(request)),
    )
    return
  }

  if (
    url.pathname === '/groups' ||
    url.pathname.startsWith('/groups/') ||
    url.pathname === '/admin' ||
    url.pathname.startsWith('/admin/')
  ) {
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request, { cache: 'no-store' }).catch(async () => {
          const groupId =
            /^\/groups\/([\w-]{1,64})(?:\/expenses(?:\/create)?)?\/?$/.exec(
              url.pathname,
            )?.[1]
          if (groupId && !url.searchParams.has('receiptScanId')) {
            const capture = await preparedOfflinePage(groupId)
            if (capture) return capture
          }
          return (await caches.match(OFFLINE_URL)) || Response.error()
        }),
      )
    }
    return
  }

  // Page navigations: network-first with offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, RUNTIME))
    return
  }

  // Static assets: cache-first.
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request, RUNTIME))
    return
  }
})

let offlineSync
const historyRefreshes = new Map()

async function notifyOfflineClients(message) {
  for (const client of await self.clients.matchAll({ type: 'window' }))
    client.postMessage(message)
}

function refreshOfflineHistory(groupId) {
  if (
    typeof groupId !== 'string' ||
    !/^[\w-]{1,64}$/.test(groupId) ||
    self.navigator.onLine === false
  )
    return
  const pending = historyRefreshes.get(groupId)
  if (pending) return pending
  const refresh = (async () => {
    const offline = self.SpliitOffline
    // Older offline setups add history only after the user updates group data.
    if (!(await offline.readGroup(groupId))?.history) return
    const snapshot = await offline.downloadGroup(groupId)
    const changed = snapshot
      ? await offline.saveGroup(snapshot, true)
      : await offline.clearHistory(groupId, true)
    if (changed)
      await notifyOfflineClients({ type: 'OFFLINE_HISTORY_REFRESHED', groupId })
  })()
    .catch(() => undefined)
    .finally(() => historyRefreshes.delete(groupId))
  historyRefreshes.set(groupId, refresh)
  return refresh
}

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting())
  if (event.data?.type === 'REFRESH_OFFLINE_HISTORY') {
    event.waitUntil(Promise.resolve(refreshOfflineHistory(event.data.groupId)))
    return
  }
  if (event.data?.type === 'OFFLINE_HISTORY_CLEARED') {
    event.waitUntil(
      notifyOfflineClients({
        type: 'OFFLINE_HISTORY_REFRESHED',
        groupId: event.data.groupId,
      }),
    )
    return
  }
  if (event.data !== 'SYNC_OFFLINE_EXPENSES') return

  if (!offlineSync) {
    const syncedGroups = new Set()
    offlineSync = self.SpliitOffline.sync(async (groupId, status) => {
      if (status !== 'retry') syncedGroups.add(groupId)
      await notifyOfflineClients({
        type: 'OFFLINE_EXPENSES_CHANGED',
        groupId,
        status,
      })
    })
      .then(() =>
        Promise.all(
          [...syncedGroups].map(async (groupId) => {
            await historyRefreshes.get(groupId)
            await refreshOfflineHistory(groupId)
          }),
        ),
      )
      .finally(() => {
        offlineSync = undefined
      })
  }
  event.waitUntil(offlineSync)
})
