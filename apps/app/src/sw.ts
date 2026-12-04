/// <reference lib="webworker" />
// Service worker : met l'app en cache (elle s'ouvre même sans réseau) et
// affiche les notifications push, même app fermée.
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Mise à jour automatique : la nouvelle version s'active dès qu'elle est téléchargée
// (sans recharger la page ouverte) ; le prochain écran ouvert ou la prochaine ouverture
// de l'app utilise la nouvelle version.
self.addEventListener('install', () => { void self.skipWaiting(); });
clientsClaim();
self.addEventListener('message', (e) => {
  if (e.data === 'ACTIVER_MISE_A_JOUR') void self.skipWaiting();
});

type Niveau = 'information' | 'important' | 'urgent';
type Notif = { titre: string; corps: string; lien: string; groupe: string; niveau?: Niveau };

self.addEventListener('push', (e) => {
  let n: Notif;
  try { n = e.data!.json() as Notif; }
  catch { n = { titre: 'MAXI Cosmétique', corps: 'Nouvelle notification', lien: '/', groupe: 'general' }; }
  // Le lien est toujours interne : on n'ouvre jamais une adresse reçue telle quelle.
  const lien = n.lien?.startsWith('/') && !n.lien.startsWith('//') ? n.lien : '/';
  const urgent = n.niveau === 'urgent';
  e.waitUntil((async () => {
    await self.registration.showNotification(urgent ? `🔴 ${n.titre}` : n.titre, {
      body: n.corps,
      icon: '/icones/icone-192.png',
      badge: '/icones/badge-96.png',
      tag: n.groupe,          // regroupe les messages d'une même conversation, comme WhatsApp
      renotify: true,         // un nouveau message du même groupe sonne quand même
      requireInteraction: urgent,   // une consigne urgente reste affichée jusqu'à ce qu'on la touche
      vibrate: urgent ? [200, 100, 200, 100, 400] : [120],
      timestamp: Date.now(),
      data: { lien },
    } as NotificationOptions);
    // Pastille sur l'icône de l'app (Android, ordinateur, iOS installée).
    const affichees = await self.registration.getNotifications();
    await (self.navigator as Navigator & { setAppBadge?: (n: number) => Promise<void> }).setAppBadge?.(affichees.length).catch(() => {});
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const lien = (e.notification.data?.lien as string) ?? '/';
  e.waitUntil((async () => {
    const restantes = await self.registration.getNotifications();
    const nav = self.navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    await (restantes.length ? nav.setAppBadge?.(restantes.length) : nav.clearAppBadge?.())?.catch(() => {});
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const ouverte = fenetres.find((f) => new URL(f.url).origin === self.location.origin);
    if (ouverte) {
      await ouverte.focus();
      ouverte.postMessage({ type: 'NAVIGUER', lien });
    } else {
      await self.clients.openWindow(lien);
    }
  })());
});
