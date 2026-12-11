/* 生活手帳 Service Worker：只快取 App 外殼（index.html、manifest、圖示），
   絕對不快取 GAS API 的請求——所有資料讀寫一律走網路，避免吃到舊資料。 */
const CACHE_NAME = 'life-log-shell-v1';
const SHELL_FILES = [
  './',
  'index.html',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-180.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // GAS 後端（script.google.com / script.googleusercontent.com）一律走網路，不快取
  if (url.hostname.indexOf('googleusercontent.com') !== -1 || url.hostname.indexOf('script.google') !== -1) {
    return;
  }
  // 只有 App 自己的檔案才用快取（離線時至少能開殼；有網路時先試網路，失敗才讀快取）
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
