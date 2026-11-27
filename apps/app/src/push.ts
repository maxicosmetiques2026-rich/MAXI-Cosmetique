// Abonnement aux notifications push (Web Push, standard VAPID).
// Android : fonctionne dans Chrome, installée ou non.
// iPhone  : fonctionne seulement si l'app est INSTALLÉE depuis Safari, iOS 16.4 ou plus.
import { supabase } from './supabase';

// La clé publique de signature est générée par le serveur et lue dans la base :
// rien à recopier dans .env. VITE_VAPID_CLE_PUBLIQUE reste possible pour forcer une clé.
let clePublique: string | null | undefined = (import.meta.env.VITE_VAPID_CLE_PUBLIQUE as string | undefined) || undefined;
async function lireClePublique(): Promise<string | null> {
  if (clePublique !== undefined) return clePublique;
  const { data } = await supabase.rpc('cle_publique_push');
  clePublique = (data as string | null) ?? null;
  return clePublique;
}

export type EtatPush = 'indisponible' | 'installer-sur-iphone' | 'refuse' | 'a-activer' | 'actif';

const estIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const estInstallee = () => window.matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function versOctets(base64: string) {
  const b = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
}

export async function etatPush(): Promise<EtatPush> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !(await lireClePublique())) {
    return estIphone() && !estInstallee() ? 'installer-sur-iphone' : 'indisponible';
  }
  if (Notification.permission === 'denied') return 'refuse';
  const reg = await navigator.serviceWorker.getRegistration();
  const abo = await reg?.pushManager.getSubscription();
  return abo && Notification.permission === 'granted' ? 'actif' : 'a-activer';
}

/** À appeler sur un geste de l'utilisateur (bouton) : iOS l'exige. */
export async function activerPush(): Promise<EtatPush> {
  // Demander la permission d'abord, tant que le geste de l'utilisateur est « frais » (iOS).
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'refuse';
  const cle = await lireClePublique();
  if (!cle) return 'indisponible';
  const reg = await navigator.serviceWorker.ready;
  const abo = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: versOctets(cle) });
  const json = abo.toJSON();
  const { error } = await supabase.rpc('enregistrer_abonnement_push', {
    p_endpoint: abo.endpoint,
    p_p256dh: json.keys!.p256dh,
    p_auth: json.keys!.auth,
    p_appareil: navigator.userAgent,
  });
  if (error) throw error;
  return 'actif';
}

export async function desabonnerPush() {
  const reg = await navigator.serviceWorker?.getRegistration();
  const abo = await reg?.pushManager.getSubscription();
  if (!abo) return;
  await supabase.from('abonnements_push').delete().eq('endpoint', abo.endpoint);
  await abo.unsubscribe();
}
