// Minimal network-only Service Worker to enable PWA "Add to Home Screen" without caching stale API responses.
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Always let requests go straight to the network so clearance statuses stay 100% live.
  return;
});

