/* Time Tracker Service Worker — Background Push Notifications */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'Morning Plan',
    body: 'Check your morning notes.',
    tag: 'morning-plan',
    url: '/?tab=morning',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : data.title,
          body: typeof parsed.body === 'string' ? parsed.body : data.body,
          tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag : data.tag,
          url: typeof parsed.url === 'string' && parsed.url.trim() ? parsed.url : data.url,
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) data.body = text;
      } catch {
        /* ignore */
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      tag: data.tag,
      renotify: true,
      data: {
        url: data.url,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetUrl =
    typeof notifData.url === 'string' && notifData.url.trim()
      ? notifData.url
      : '/?tab=morning';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            if ('navigate' in client && typeof client.navigate === 'function') {
              void client.navigate(targetUrl).catch(() => {});
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});
