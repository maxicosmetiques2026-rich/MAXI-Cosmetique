// Fonction serveur : envoyer les notifications push.
//
// Appelée par la base elle-même (pg_net, migration 00009), jamais par l'app :
//   { table: 'messages', id }       -> les membres de la conversation, sauf l'auteur
//   { table: 'notifications', id }  -> le destinataire de cette notification
// La base n'envoie que la table et l'identifiant : la fonction relit tout
// elle-même avec la clé de service. L'appel est authentifié par un secret
// tiré au hasard dans la base (prive.reglages), vérifié par secret_push_valide().
//
// Respecte, pour chaque destinataire :
//   * le compte actif, la sourdine de la conversation ;
//   * les catégories rendues muettes (sauf niveau « urgent ») ;
//   * l'aperçu : sans aperçu, la notification dit seulement « Nouveau message »,
//     pour qu'un téléphone posé sur le comptoir ne dévoile rien.
//
// Les clés VAPID qui signent les notifications sont générées au premier appel
// et gardées dans la base : la clé privée ne quitte jamais le serveur.
//
// Déploiement : verify_jwt = false (l'appel vient de la base, sans session).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import webpush from 'npm:web-push@3.6.7';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const SUJET = Deno.env.get('VAPID_SUJET') ?? 'mailto:admin@maxi-cosmetique.app';

type Niveau = 'information' | 'important' | 'urgent';
type Notif = { titre: string; corps: string; lien: string; groupe: string; niveau: Niveau };
type Envoi = { destinataire: string; notif: Notif; categorie: string; ttl: number };
type Pref = { apercu: boolean; categories_muettes: string[] };

let clesPretes = false;
async function preparerCles() {
  if (clesPretes) return;
  let { data } = await admin.rpc('cles_vapid');
  let cles = Array.isArray(data) ? data[0] : data;
  if (!cles?.publique || !cles?.privee) {
    const neuves = webpush.generateVAPIDKeys();
    ({ data } = await admin.rpc('enregistrer_cles_vapid', { p_publique: neuves.publicKey, p_privee: neuves.privateKey }));
    cles = Array.isArray(data) ? data[0] : data;
  }
  webpush.setVapidDetails(SUJET, cles.publique, cles.privee);
  clesPretes = true;
}

async function preferences(ids: string[]): Promise<Map<string, Pref>> {
  const { data } = await admin.from('preferences_notifications').select('profil_id, apercu, categories_muettes').in('profil_id', ids);
  return new Map((data ?? []).map((p) => [p.profil_id as string, p as unknown as Pref]));
}

const masquee = (n: Notif): Notif => ({ ...n, titre: 'MAXI Cosmétique', corps: 'Nouvelle notification' });

async function pourMessage(id: string): Promise<Envoi[]> {
  const { data: m } = await admin.from('messages').select('id, conversation_id, auteur_id, type, contenu, supprime_le').eq('id', id).single();
  if (!m || m.supprime_le) return [];
  const [{ data: c }, { data: auteur }, { data: membres }] = await Promise.all([
    admin.from('conversations').select('type, nom').eq('id', m.conversation_id).single(),
    admin.from('profils').select('nom_complet').eq('id', m.auteur_id).single(),
    admin.from('membres').select('profil_id, sourdine_jusqu, profils!inner(actif)').eq('conversation_id', m.conversation_id),
  ]);
  const maintenant = Date.now();
  const destinataires = (membres ?? [])
    .filter((x: any) => x.profil_id !== m.auteur_id && x.profils.actif
      && (!x.sourdine_jusqu || new Date(x.sourdine_jusqu).getTime() < maintenant))
    .map((x: any) => x.profil_id as string);
  if (destinataires.length === 0) return [];

  const qui = auteur?.nom_complet ?? 'Quelqu’un';
  const apercu: Record<string, string> = {
    image: '📷 Photo', vocal: '🎤 Message vocal', document: '📄 Document',
    produit: '🧴 Produit partagé', transfert: '📦 Demande de transfert',
  };
  const texte = apercu[m.type as string] ?? String(m.contenu ?? '').slice(0, 120);
  const annonce = c?.type === 'annonces';
  const notif: Notif = {
    titre: c?.type === 'prive' ? qui : (annonce ? '📢 ' : '') + (c?.nom ?? 'Message'),
    corps: c?.type === 'prive' ? texte : `${qui} : ${texte}`,
    lien: `/messages/${m.conversation_id}`,
    groupe: m.conversation_id,
    niveau: annonce ? 'important' : 'information',
  };
  const prefs = await preferences(destinataires);
  const categorie = annonce ? 'annonce' : 'message';
  return destinataires.flatMap((d) => {
    const p = prefs.get(d);
    if (p?.categories_muettes?.includes(categorie)) return [];
    const n = p && p.apercu === false ? { ...masquee(notif), corps: 'Nouveau message' } : notif;
    return [{ destinataire: d, notif: n, categorie, ttl: 60 * 60 * 24 }];
  });
}

async function pourNotification(id: string): Promise<Envoi[]> {
  const { data: n } = await admin.from('notifications')
    .select('destinataire_id, categorie, niveau, titre, corps, lien, groupe, archive_le, profils!inner(actif)')
    .eq('id', id).single();
  if (!n || n.archive_le || !(n as any).profils.actif) return [];
  const prefs = await preferences([n.destinataire_id]);
  const p = prefs.get(n.destinataire_id);
  // Une notification urgente de la direction passe outre les catégories muettes.
  if (n.niveau !== 'urgent' && p?.categories_muettes?.includes(n.categorie)) return [];
  const notif: Notif = {
    titre: n.titre, corps: n.corps, lien: n.lien, niveau: n.niveau as Niveau,
    groupe: n.groupe ?? `notification:${id}`,
  };
  const ttl = n.niveau === 'urgent' ? 60 * 60 * 24 * 3 : 60 * 60 * 12;
  return [{ destinataire: n.destinataire_id, notif: p?.apercu === false ? masquee(notif) : notif, categorie: n.categorie, ttl }];
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Refusé', { status: 405 });
  const { data: valide } = await admin.rpc('secret_push_valide', { p_secret: req.headers.get('x-secret-webhook') ?? '' });
  if (valide !== true) return new Response('Refusé', { status: 401 });

  let evt: { table?: string; id?: string };
  try { evt = await req.json(); } catch { return new Response('Requête invalide', { status: 400 }); }
  const id = String(evt.id ?? '');
  if (!/^[0-9a-f-]{1,36}$/i.test(id)) return new Response('Requête invalide', { status: 400 });

  // Tout appel authentifié prépare les clés : la clé publique existe ainsi
  // avant le premier abonnement (appel d'amorçage après le déploiement).
  await preparerCles();
  const envois = evt.table === 'messages' ? await pourMessage(id)
               : evt.table === 'notifications' ? await pourNotification(id)
               : [];
  if (envois.length === 0) return Response.json({ envoyes: 0 });

  const { data: abonnements } = await admin.from('abonnements_push')
    .select('id, profil_id, endpoint, p256dh, auth')
    .in('profil_id', [...new Set(envois.map((e) => e.destinataire))]);

  let envoyes = 0, retires = 0;
  await Promise.all((abonnements ?? []).map(async (a) => {
    const e = envois.find((x) => x.destinataire === a.profil_id);
    if (!e) return;
    try {
      await webpush.sendNotification(
        { endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } },
        JSON.stringify(e.notif),
        {
          TTL: e.ttl,
          urgency: e.notif.niveau === 'information' && e.categorie !== 'message' ? 'normal' : 'high',
          // Chat : un nouveau message remplace, chez le service push, celui de la même
          // conversation encore en attente (téléphone éteint) au lieu de s'empiler.
          topic: e.categorie === 'message' || e.categorie === 'annonce' ? e.notif.groupe.replace(/-/g, '') : undefined,
        },
      );
      envoyes++;
    } catch (err: any) {
      // Abonnement expiré ou app désinstallée : on le retire.
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await admin.from('abonnements_push').delete().eq('id', a.id);
        retires++;
      } else {
        console.error('Envoi push échoué', err?.statusCode, err?.body ?? err?.message);
      }
    }
  }));
  return Response.json({ envoyes, retires });
});
