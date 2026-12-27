self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = [];
  const prefixes = ["saxhands-"];
  try {
    const keys = await caches.keys();
    const owned = keys.filter(key => names.includes(key) || prefixes.some(prefix => key.startsWith(prefix)));
    await Promise.all(owned.map(key => caches.delete(key)));
  } finally {
    try {
      await self.clients.claim();
      if (self.clients.matchAll) {
        const tabs = await self.clients.matchAll({ type: 'window' });
        for (const tab of tabs) tab.postMessage({ type: 'ld-entry-worker-retired', action: 'save-and-reopen' });
      }
    } finally { await self.registration.unregister(); }
  }
})()));
