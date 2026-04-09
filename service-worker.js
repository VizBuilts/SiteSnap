const CACHE_NAME = "napco-site-snap-v1";
const ASSETS_TO_CACHE = [
  '/',
  'index.html',
  'manifest.json',
  'CSS/styles.css',
  'JS/three.min.js',
  'JS/fabric.min.js',
  'JS/jszip.min.js',
  'JS/OrbitControls.js',
  'JS/SiteSnap.js',
  'Images/SiteSnap_BackgroundImage.png',
  'Images/icon-192.png',
  'Images/icon-512.png',
  'Images/SiteSnap.ico',
  'Images/link-icon.png'
];

// Install
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const url of ASSETS_TO_CACHE) {
        try {
          await cache.add(url);
          console.log(`✅ Cached: ${url}`);
        } catch (err) {
          console.error(`❌ Failed to cache: ${url}`, err);
        }
      }
    })
  );
});

// Activate
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keyList) =>
      Promise.all(
        keyList.map((key) => {
          if (key !== CACHE_NAME) return caches.delete(key);
        })
      )
    )
  );
});

// Fetch
self.addEventListener("fetch", (event) => {
  // Handle SPA navigation
  if (event.request.mode === "navigate") {
    event.respondWith(
      caches.match("index.html").then((cached) => cached || fetch(event.request))
    );
    return;
  }

  // Handle static resources
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      return (
        cachedResponse ||
        fetch(event.request).catch(() =>
          new Response("⚠️ Offline. Resource not cached.", {
            headers: { "Content-Type": "text/plain" }
          })
        )
      );
    })
  );
});
