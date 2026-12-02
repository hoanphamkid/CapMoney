self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  if (!event.data) return;
  let data;
  try { data = event.data.json(); } catch { return; }
  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title || 'MB Bank', {
      body: data.body || 'Có giao dịch MB Bank mới.', tag: data.tag,
      icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
      data: { transactionId: data.transactionId, url: data.url },
    }),
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      clients.forEach(client => client.postMessage({ type: 'capmoney:bank-data-changed' }));
    }),
  ]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const notificationSettings = '/app/settings?section=notifications';
    const path = event.notification.data?.url === notificationSettings ? notificationSettings : '/app/transactions';
    const target = new URL(path, self.location.origin);
    const transactionId = event.notification.data?.transactionId;
    if (typeof transactionId === 'string' && /^[a-f0-9]{24}$/i.test(transactionId)) {
      target.searchParams.set('transaction', transactionId);
    }
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = clients.find(item => new URL(item.url).origin === self.location.origin);
    const navigated = client && await client.navigate(target.href).catch(() => null);
    if (navigated) await navigated.focus();
    else await self.clients.openWindow(target.href);
  })());
});
