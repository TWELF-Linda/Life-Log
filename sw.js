/* 生活手帳 Service Worker：只快取 App 外殼（index.html、manifest、圖示），
   絕對不快取 GAS API 的請求——所有資料讀寫一律走網路，避免吃到舊資料。
   發布新版前端時請同步更新 CACHE_NAME 的版本號（與 index.html APP_VERSION 一致），
   activate 時會清掉舊版快取。 */
const CACHE_NAME = 'life-log-shell-2026-12-12.8.4';
const SHELL_FILES = [
  './',
  'index.html',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon-180.png'
];

self.addEventListener('install', (event) => {
  // 逐檔快取、單檔失敗不整包失敗（例如某張圖示沒部署，其他外殼檔案照樣能離線開）
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(SHELL_FILES.map((file) =>
        cache.add(file).catch(() => { /* 單檔失敗略過，不影響其他檔案 */ })
      ))
    )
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

// 前端偵測到新版 SW 時，可送 { type: 'SKIP_WAITING' } 讓新版立刻接管（配合更新提示重新整理）
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // GAS 後端（script.google.com / script.googleusercontent.com）一律走網路，不快取
  if (url.hostname.indexOf('googleusercontent.com') !== -1 || url.hostname.indexOf('script.google') !== -1) {
    return;
  }
  if (event.request.method !== 'GET') return;

  const isNavigation = event.request.mode === 'navigate';
  const sameOrigin = url.origin === self.location.origin;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // 只快取同源且成功的回應：404/錯誤頁、外部字型與圖片都不進快取，避免離線時端出錯誤頁或快取無限成長
        if (sameOrigin && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          // 離線開啟帶 query/hash 的網址（如 ?view=quick、#quick）比對不到時，退回快取的外殼
          if (isNavigation) return caches.match('index.html');
          return cached;
        })
      )
  );
});
