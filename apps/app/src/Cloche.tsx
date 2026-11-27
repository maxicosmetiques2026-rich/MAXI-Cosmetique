import { useCallback, useEffect, useRef, useState } from 'react';
import { Icone } from './Icone';
import { naviguer } from './navigation';
import { activerPush, etatPush, type EtatPush } from './push';
import { supabase } from './supabase';

// La cloche de l'entête : le nombre de notifications non lues s'affiche dessus,
// elle sonne quand une nouvelle arrive, et elle ouvre la liste des notifications.

interface Notification { id: number; titre: string; corps: string; niveau: string; lien: string; cree_le: string; lu_le: string | null }

const TEXTE_PUSH: Record<Exclude<EtatPush, 'actif'>, string> = {
  'a-activer': 'Activez les notifications pour être prévenu même quand l’app est fermée.',
  'refuse': 'Les notifications sont bloquées. Autorisez-les dans les réglages du téléphone pour cette app.',
  'installer-sur-iphone': 'Sur iPhone, les notifications marchent seulement si l’app est installée : dans Safari, touchez Partager puis « Sur l’écran d’accueil ».',
  'indisponible': 'Ce navigateur ne reçoit pas les notifications. Utilisez Chrome sur Android ou Safari sur iPhone.',
};

function quand(iso: string) {
  const d = new Date(iso), maintenant = new Date();
  const minutes = Math.round((maintenant.getTime() - d.getTime()) / 60000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  if (d.toDateString() === maintenant.toDateString()) return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

export function Cloche({ profilId }: { profilId: string }) {
  const [ouvert, setOuvert] = useState(false);
  const [nonLues, setNonLues] = useState(0);
  const [liste, setListe] = useState<Notification[] | null>(null);
  const [sonne, setSonne] = useState(false);
  const [push, setPush] = useState<EtatPush | null>(null);
  const [erreurPush, setErreurPush] = useState('');
  const avant = useRef(0);
  const zone = useRef<HTMLDivElement>(null);

  const compter = useCallback(async () => {
    const { data } = await supabase.rpc('nb_notifications_non_lues');
    const n = Number(data ?? 0);
    // Une notification de plus que tout à l'heure : la cloche sonne.
    if (n > avant.current) { setSonne(true); setTimeout(() => setSonne(false), 1100); }
    avant.current = n; setNonLues(n);
  }, []);

  const charger = useCallback(async () => {
    const { data } = await supabase.from('notifications').select('id, titre, corps, niveau, lien, cree_le, lu_le')
      .is('archive_le', null).order('cree_le', { ascending: false }).limit(30);
    setListe((data as Notification[]) ?? []);
  }, []);

  // Temps réel : chaque notification reçue ou lue met la pastille à jour.
  useEffect(() => {
    void (async () => { const { data } = await supabase.rpc('nb_notifications_non_lues'); avant.current = Number(data ?? 0); setNonLues(avant.current); })();
    const canal = supabase.channel(`cloche:${profilId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `destinataire_id=eq.${profilId}` }, () => {
        void compter(); if (ouvertRef.current) void charger();
      })
      .subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, [profilId, compter, charger]);

  const ouvertRef = useRef(false);
  useEffect(() => { ouvertRef.current = ouvert; }, [ouvert]);

  useEffect(() => {
    if (!ouvert) return;
    void charger();
    etatPush().then(setPush).catch(() => setPush('indisponible'));
    const dehors = (e: PointerEvent) => { if (zone.current && !zone.current.contains(e.target as Node)) setOuvert(false); };
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') setOuvert(false); };
    addEventListener('pointerdown', dehors); addEventListener('keydown', echap);
    return () => { removeEventListener('pointerdown', dehors); removeEventListener('keydown', echap); };
  }, [ouvert, charger]);

  async function toutLire() {
    await supabase.rpc('marquer_notifications_lues');
    setListe((l) => l?.map((n) => ({ ...n, lu_le: n.lu_le ?? new Date().toISOString() })) ?? l);
    void compter();
  }

  async function ouvrir(n: Notification) {
    if (!n.lu_le) { await supabase.rpc('marquer_notifications_lues', { p_ids: [n.id] }); void compter(); }
    setOuvert(false);
    naviguer(n.lien || '/');
  }

  async function activer() {
    setErreurPush('');
    try { setPush(await activerPush()); }
    catch { setErreurPush('Activation impossible pour le moment. Réessayez avec une bonne connexion.'); }
  }

  const libelle = nonLues ? `${nonLues} notification${nonLues > 1 ? 's' : ''} non lue${nonLues > 1 ? 's' : ''}` : 'Notifications';

  return (
    <div className="cloche-zone" ref={zone}>
      <button className={'bouton-icone cloche' + (sonne ? ' cloche-sonne' : '') + (nonLues ? ' cloche-active' : '')}
        aria-label={libelle} aria-expanded={ouvert} aria-haspopup="dialog" onClick={() => setOuvert((o) => !o)}>
        <Icone nom="cloche" taille={22} />
        {nonLues > 0 && <span key={nonLues} className="cloche-pastille" aria-hidden="true">{nonLues > 99 ? '99+' : nonLues}</span>}
      </button>

      {ouvert && (
        <div className="panneau-notifs" role="dialog" aria-label="Notifications">
          <div className="panneau-notifs-tete">
            <strong>Notifications</strong>
            {nonLues > 0 && <button className="lien-discret" onClick={toutLire}>Tout marquer comme lu</button>}
          </div>

          <div className="panneau-notifs-liste">
            {!liste && <p className="discret petit" aria-busy="true">Chargement…</p>}
            {liste && !liste.length && (
              <div className="panneau-notifs-vide">
                <Icone nom="cloche" taille={28} />
                <p>Rien de neuf.</p>
                <p className="discret petit">Les demandes de transfert, les alertes de stock et les messages arriveront ici.</p>
              </div>
            )}
            {liste?.map((n) => (
              <button key={n.id} className={'notif' + (n.lu_le ? '' : ' notif-non-lue')} onClick={() => ouvrir(n)}>
                <span className={`point ${n.niveau}`} aria-hidden="true" />
                <span className="notif-texte">
                  <span className="notif-titre">{n.titre}</span>
                  {n.corps && <span className="notif-corps">{n.corps}</span>}
                </span>
                <span className="notif-quand">{quand(n.cree_le)}</span>
              </button>
            ))}
          </div>

          {push && push !== 'actif' && (
            <div className="panneau-notifs-push">
              <p className="petit">{TEXTE_PUSH[push]}</p>
              {push === 'a-activer' && <button className="bouton bouton-principal bouton-petit" onClick={activer}>Activer</button>}
              {erreurPush && <p className="alerte alerte-erreur petit">{erreurPush}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
