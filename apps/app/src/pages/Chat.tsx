import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icone } from '../Icone';
import { cheminBoutique, naviguer } from '../navigation';
import { useSession } from '../session';
import { LIBELLE_ROLE, messageErreur, supabase, type Role } from '../supabase';

// Chat : « Tout le groupe » (on écrit sans s'adresser à quelqu'un), les groupes de boutique,
// les annonces, et les messages privés à une personne précise. Chaque message peut être
// marqué urgent au moment de l'écrire. La base gère les droits (RLS) et les notifications.

interface Conversation {
  id: string; type: 'general' | 'annonces' | 'enseigne' | 'boutique' | 'prive' | 'groupe'; nom: string | null;
  boutique_id: string | null; dernier_message_le: string | null; apercu: string | null;
  non_lus: number; urgents: number; peut_ecrire: boolean; en_sourdine: boolean;
}
interface Message {
  id: string; auteur_id: string; contenu: string; type: string; urgent: boolean; cree_le: string; supprime_le: string | null;
}
interface Personne { id: string; nom: string; detail: string }

const ICONE: Record<Conversation['type'], string> = {
  general: 'equipe', annonces: 'cloche', enseigne: 'enseigne', boutique: 'boutiques', prive: 'compte', groupe: 'equipe',
};
// Ce que l'on voit sous le nom tant qu'il n'y a pas de message (l'enseigne et sa boutique peuvent porter le même nom).
const GENRE: Record<Conversation['type'], string> = {
  general: 'Écrivez à toute l’équipe, sans viser personne.', annonces: 'Annonces de la direction', enseigne: 'Toute l’enseigne',
  boutique: 'Équipe de la boutique', prive: 'Message privé', groupe: 'Groupe',
};
const heure = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function Chat({ boutique }: { boutique?: string }) {
  const { profil } = useSession();
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  // Conversation à ouvrir : « ?c=<id> » (cloche) ou « /messages/<id> » (notification du téléphone).
  const [versBoutique, setVersBoutique] = useState(false);
  const [vus, setVus] = useState<string[]>([]);
  const [ouverte, setOuverte] = useState<string | null>(() =>
    new URLSearchParams(location.search).get('c') ?? location.pathname.match(/\/messages\/([0-9a-f-]{36})/i)?.[1] ?? null);
  const [nouveau, setNouveau] = useState(false);
  const [erreur, setErreur] = useState('');

  const charger = useCallback(async () => {
    const { data, error } = await supabase.rpc('mes_conversations');
    if (error) setErreur(messageErreur(error));
    setConvs((data as Conversation[]) ?? []);
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  // Dans une boutique, on ouvre d'emblée son groupe (sauf lien précis).
  useEffect(() => {
    if (ouverte || !boutique || !convs) return;
    const c = convs.find((x) => x.type === 'boutique' && x.boutique_id === boutique);
    if (c && matchMedia('(min-width: 960px)').matches) setOuverte(c.id);
  }, [boutique, convs, ouverte]);

  // Tout nouveau message (temps réel) remet la liste à jour.
  useEffect(() => {
    const canal = supabase.channel('chat-liste').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => void charger()).subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, [charger]);

  // Dans une boutique : son groupe d'abord, puis le reste.
  const triees = useMemo(() => {
    if (!convs) return [];
    const rang = (c: Conversation) => (boutique && c.boutique_id === boutique ? 0 : c.urgents ? 1 : 2);
    return [...convs].sort((a, b) => rang(a) - rang(b));
  }, [convs, boutique]);
  const courante = convs?.find((c) => c.id === ouverte) ?? null;
  const volets = triees.filter((c) => ['prive', 'groupe', 'annonces'].includes(c.type) || c.non_lus > 0 || c.urgents > 0 || c.id === ouverte || vus.includes(c.id));

  function ouvrir(id: string) {
    setOuverte(id); setNouveau(false); setVus((v) => (v.includes(id) ? v : [...v, id]));
    history.replaceState(null, '', (boutique ? cheminBoutique(boutique, '/messages') : '/messages') + '?c=' + id);
  }
  function fermer() {
    setOuverte(null);
    history.replaceState(null, '', boutique ? cheminBoutique(boutique, '/messages') : '/messages');
    void charger();
  }

  if (!profil) return null;
  return (
    <div className="chat chat-volets-page">
      {/* Une seule bande en verre : nouveau message, les discussions ouvertes (signal rouge si non lu), puis les destinataires. */}
      <div className="chat-bande">
        <button className={'chat-choix' + (!courante ? ' actif' : '')} onClick={() => setOuverte(null)} title="Nouveau message"><Icone nom="crayon" taille={16} /><span className="chat-choix-texte">Nouveau message</span></button>
        <nav className="chat-volets" aria-label="Discussions">
          {volets.map((c) => {
            const nom = c.type === 'general' ? 'Tout le groupe' : c.nom ?? 'Discussion';
            return (
              <button key={c.id} className={'chat-volet' + (c.id === courante?.id ? ' actif' : '') + (c.urgents ? ' urgent' : '')}
                aria-current={c.id === courante?.id ? 'true' : undefined} onClick={() => ouvrir(c.id)} title={`${nom} · ${c.apercu ?? GENRE[c.type]}`}
                aria-label={`${nom}${c.urgents ? ', message urgent' : c.non_lus ? `, ${c.non_lus} message(s) non lu(s)` : ''}`}>
                <span className="chat-volet-icone">
                  {c.type === 'prive' ? (c.nom ?? '?').split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('') : <Icone nom={ICONE[c.type]} taille={15} />}
                </span>
                <span className="chat-volet-nom">{nom}</span>
                {c.urgents > 0 ? <span className="chat-volet-signal chat-volet-signal-urgent" aria-hidden="true">!</span>
                  : c.non_lus > 0 && <span className="chat-volet-signal" aria-hidden="true">{c.non_lus > 99 ? '99+' : c.non_lus}</span>}
              </button>
            );
          })}
        </nav>
        <span className="chat-choix-groupe" role="group" aria-label="Écrire à">
          <button className="chat-bouton-rond" onClick={() => setNouveau(true)} title="Écrire à une personne" aria-label="Écrire à une personne"><Icone nom="compte" taille={17} /></button>
          <button className="chat-bouton-rond" onClick={() => setVersBoutique(true)} title="Écrire à une boutique" aria-label="Écrire à une boutique"><Icone nom="boutiques" taille={17} /></button>
          <button className="chat-bouton-rond" onClick={() => { const g = convs?.find((c) => c.type === 'general'); if (g) ouvrir(g.id); }} title="Écrire à tout le groupe" aria-label="Écrire à tout le groupe"><Icone nom="equipe" taille={17} /></button>
        </span>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}

      <section className="chat-fil carte" aria-label="Conversation">
        {courante
          ? <Fil key={courante.id} conv={courante} moi={profil.id} retour={fermer} />
          : <NouveauMessage convs={convs ?? []} moi={profil.id} envoye={async (id) => { await charger(); ouvrir(id); }} />}
      </section>

      {versBoutique && <ChoixBoutique fermer={() => setVersBoutique(false)} choisir={async (id) => {
        const { data, error } = await supabase.rpc('ouvrir_conversation_boutique', { p_boutique: id });
        setVersBoutique(false);
        if (error) return setErreur(messageErreur(error));
        await charger(); ouvrir(data as string);
      }} />}
      {nouveau && <Annuaire moi={profil.id} fermer={() => setNouveau(false)} choisir={async (id) => {
        const { data, error } = await supabase.rpc('ouvrir_conversation_privee', { p_autre: id });
        if (error) return setErreur(messageErreur(error));
        await charger(); ouvrir(data as string);
      }} />}
    </div>
  );
}

/** Le fil d'une conversation : messages en temps réel et zone d'écriture. */
function Fil({ conv, moi, retour }: { conv: Conversation; moi: string; retour: () => void }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [noms, setNoms] = useState<Record<string, string>>({});
  const [texte, setTexte] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');
  const bas = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivant = true;
    (async () => {
      const [m, p] = await Promise.all([
        supabase.from('messages').select('id, auteur_id, contenu, type, urgent, cree_le, supprime_le')
          .eq('conversation_id', conv.id).order('cree_le', { ascending: false }).limit(200),
        supabase.from('membres').select('profil_id, profil:profils(nom_complet)').eq('conversation_id', conv.id),
      ]);
      if (!vivant) return;
      setMessages(((m.data as Message[]) ?? []).reverse());
      const n: Record<string, string> = {};
      for (const x of (p.data ?? []) as unknown as { profil_id: string; profil: { nom_complet: string } | null }[]) n[x.profil_id] = x.profil?.nom_complet ?? '';
      setNoms(n);
      void supabase.rpc('marquer_lu', { p_conversation: conv.id });
    })();
    const canal = supabase.channel(`fil:${conv.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conv.id}` }, (e) => {
        const nouveau = e.new as Message;
        setMessages((l) => (l && !l.some((x) => x.id === nouveau.id) ? [...l, nouveau] : l));
        void supabase.rpc('marquer_lu', { p_conversation: conv.id });
      })
      .subscribe();
    return () => { vivant = false; void supabase.removeChannel(canal); };
  }, [conv.id]);

  useEffect(() => { bas.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  async function envoyer(e?: FormEvent) {
    e?.preventDefault();
    const contenu = texte.trim();
    if (!contenu || envoi) return;
    setEnvoi(true); setErreur('');
    const id = crypto.randomUUID();
    const { error } = await supabase.from('messages').insert({ id, conversation_id: conv.id, contenu, urgent });
    setEnvoi(false);
    if (error) return setErreur(error.message.includes('Trop de messages') ? 'Trop de messages d’un coup : patientez une minute.' : messageErreur(error));
    setMessages((l) => (l && !l.some((x) => x.id === id) ? [...l, { id, auteur_id: moi, contenu, type: 'texte', urgent, cree_le: new Date().toISOString(), supprime_le: null }] : l));
    setTexte(''); setUrgent(false);
  }
  const touche = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); void envoyer(); }
  };
  const groupe = conv.type !== 'prive';

  return (
    <>
      <div className="fil-tete">
        <button className="bouton-icone fil-retour" aria-label="Retour aux conversations" onClick={retour}><Icone nom="retour" taille={22} /></button>
        <span className="chat-item-icone">{conv.type === 'prive' ? (conv.nom ?? '?').slice(0, 1).toUpperCase() : <Icone nom={ICONE[conv.type]} taille={20} />}</span>
        <div className="pile-serree" style={{ gap: 0, minWidth: 0 }}>
          <strong className="fil-nom">{conv.type === 'general' ? 'Tout le groupe' : conv.nom}</strong>
          <span className="discret petit">{conv.type === 'prive' ? 'Message privé' : conv.type === 'boutique' ? 'Groupe de la boutique' : conv.type === 'annonces' ? 'Annonces de la direction' : 'Tout le monde peut écrire ici'}</span>
        </div>
        {conv.boutique_id && <button className="lien-discret" onClick={() => naviguer(cheminBoutique(conv.boutique_id!))}>Voir la boutique</button>}
      </div>

      <div className="fil-messages" aria-live="polite">
        {!messages && <p className="discret petit" aria-busy="true">Chargement…</p>}
        {messages && !messages.length && <p className="chat-vide discret">Aucun message. Lancez la conversation.</p>}
        {messages?.map((m, i) => {
          const mien = m.auteur_id === moi;
          const memeAuteur = i > 0 && messages[i - 1].auteur_id === m.auteur_id;
          return (
            <div key={m.id} className={'bulle' + (mien ? ' bulle-moi' : '') + (m.urgent ? ' bulle-urgente' : '')}>
              {groupe && !mien && !memeAuteur && <span className="bulle-auteur">{noms[m.auteur_id] || 'Collègue'}</span>}
              {m.urgent && <span className="bulle-drapeau"><Icone nom="alerte" taille={14} /> Urgent</span>}
              <span className="bulle-texte">{m.supprime_le ? <em className="discret">Message supprimé</em> : m.type === 'texte' ? m.contenu : 'Pièce jointe'}</span>
              <span className="bulle-heure">{heure(m.cree_le)}</span>
            </div>
          );
        })}
        <div ref={bas} />
      </div>

      {conv.peut_ecrire ? (
        <form className={'fil-ecrire' + (urgent ? ' fil-ecrire-urgent' : '')} onSubmit={envoyer}>
          <button type="button" className={'bouton-urgent' + (urgent ? ' actif' : '')} aria-pressed={urgent}
            onClick={() => setUrgent((u) => !u)} title="Marquer ce message comme urgent">
            <Icone nom="alerte" taille={18} /> <span>Urgent</span>
          </button>
          <textarea value={texte} onChange={(e) => setTexte(e.target.value)} onKeyDown={touche} rows={1} maxLength={4000}
            placeholder={urgent ? 'Message urgent…' : 'Écrire un message…'} aria-label="Votre message" />
          <button className="bouton-envoyer" disabled={!texte.trim() || envoi} aria-label="Envoyer">
            <Icone nom="fleche" taille={20} />
          </button>
        </form>
      ) : <p className="fil-lecture discret petit">Seule la direction écrit ici.</p>}
      {erreur && <p className="alerte alerte-erreur petit" role="alert">{erreur}</p>}
    </>
  );
}

/** Choisir la personne à qui écrire : son rôle et sa boutique aident à la reconnaître. */
function Annuaire({ moi, fermer, choisir, titre = 'Écrire à quelqu’un', enTete }: { moi: string; fermer: () => void; choisir: (id: string) => void; titre?: string; enTete?: ReactNode }) {
  const [gens, setGens] = useState<Personne[] | null>(null);
  const [recherche, setRecherche] = useState('');
  useEffect(() => {
    (async () => {
      const [p, a] = await Promise.all([
        supabase.from('profils').select('id, nom_complet, role').eq('actif', true).order('nom_complet'),
        supabase.from('affectations').select('profil_id, role, boutique:boutiques(nom)'),
      ]);
      const aff = (a.data ?? []) as unknown as { profil_id: string; role: Role; boutique: { nom: string } | null }[];
      setGens(((p.data ?? []) as { id: string; nom_complet: string; role: Role | 'employe' }[])
        .filter((x) => x.id !== moi)
        .map((x) => {
          const siennes = aff.filter((y) => y.profil_id === x.id);
          const detail = x.role !== 'employe' ? LIBELLE_ROLE[x.role]
            : siennes.map((y) => `${LIBELLE_ROLE[y.role]} · ${y.boutique?.nom ?? ''}`).join(', ') || 'Sans boutique';
          return { id: x.id, nom: x.nom_complet, detail };
        }));
    })();
  }, [moi]);
  const filtres = (gens ?? []).filter((g) => (g.nom + ' ' + g.detail).toLowerCase().includes(recherche.trim().toLowerCase()));

  return createPortal(
    <div className="voile" onClick={fermer}>
      <div className="feuille annuaire" role="dialog" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <strong>{titre}</strong>
          <button className="bouton-icone" aria-label="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        <label className="champ"><span className="sr">Rechercher</span>
          <input autoFocus value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom de la personne…" />
        </label>
        <div className="annuaire-liste">
          {enTete}
          {!gens && <p className="discret petit" aria-busy="true">Chargement…</p>}
          {gens && !filtres.length && <p className="discret petit">{gens.length ? 'Personne ne correspond.' : 'Aucun autre compte pour l’instant : créez les comptes de l’équipe dans Utilisateurs.'}</p>}
          {filtres.map((g) => (
            <button key={g.id} className="chat-item" onClick={() => choisir(g.id)}>
              <span className="chat-item-icone">{g.nom.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('')}</span>
              <span className="chat-item-texte"><span className="chat-item-nom">{g.nom}</span><span className="chat-item-apercu">{g.detail}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Écrire à une boutique : on choisit la boutique, le message va à toute son équipe. */
function ChoixBoutique({ fermer, choisir }: { fermer: () => void; choisir: (id: string) => void }) {
  const [liste, setListe] = useState<{ id: string; nom: string; enseigne: string | null; ville: string | null }[] | null>(null);
  const [recherche, setRecherche] = useState('');
  useEffect(() => { void supabase.rpc('boutiques_joignables').then(({ data }) => setListe((data ?? []) as NonNullable<typeof liste>)); }, []);
  const filtres = (liste ?? []).filter((b) => [b.nom, b.enseigne, b.ville].join(' ').toLowerCase().includes(recherche.trim().toLowerCase()));
  return createPortal(
    <div className="voile" onClick={fermer}>
      <div className="feuille annuaire" role="dialog" aria-label="Écrire à une boutique" onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <strong>Écrire à une boutique</strong>
          <button className="bouton-icone" aria-label="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        <p className="discret petit">Votre message va à toute l’équipe de la boutique choisie.</p>
        <label className="champ"><span className="sr">Rechercher</span>
          <input autoFocus value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom de la boutique, enseigne, ville…" />
        </label>
        <div className="annuaire-liste">
          {!liste && <p className="discret petit" aria-busy="true">Chargement…</p>}
          {liste && !filtres.length && <p className="discret petit">Aucune boutique ne correspond.</p>}
          {filtres.map((b) => (
            <button key={b.id} className="chat-item" onClick={() => choisir(b.id)}>
              <span className="chat-item-icone"><Icone nom="boutiques" taille={20} /></span>
              <span className="chat-item-texte"><span className="chat-item-nom">{b.nom}</span><span className="chat-item-apercu">{[b.enseigne, b.ville].filter(Boolean).join(' · ') || 'Boutique'}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Nouveau message : on écrit, on dit si c'est urgent, puis « Envoyer » demande à qui :
 *  tout le groupe ou une personne (pas de boutique ni de magasin dans cette liste). */
function NouveauMessage({ convs, moi, envoye }: { convs: Conversation[]; moi: string; envoye: (conversation: string) => Promise<void> }) {
  const [texte, setTexte] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [choix, setChoix] = useState(false);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function envoyerA(conversation: string) {
    setEnvoi(true); setErreur('');
    const { error } = await supabase.from('messages').insert({ id: crypto.randomUUID(), conversation_id: conversation, contenu: texte.trim(), urgent });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    setTexte(''); setUrgent(false); setChoix(false);
    await envoye(conversation);
  }
  async function aUnePersonne(id: string) {
    const { data, error } = await supabase.rpc('ouvrir_conversation_privee', { p_autre: id });
    if (error) return setErreur(messageErreur(error));
    await envoyerA(data as string);
  }
  const general = convs.find((c) => c.type === 'general');
  return (
    <div className="nouveau-message">
      <div className="nouveau-message-tete">
        <span><strong>Nouveau message</strong><small className="discret">Écrivez, puis choisissez à qui l’envoyer.</small></span></div>
      <form className={'fil-ecrire nouveau-message-saisie' + (urgent ? ' fil-ecrire-urgent' : '')} onSubmit={(e) => { e.preventDefault(); if (texte.trim()) setChoix(true); }}>
        <textarea value={texte} onChange={(e) => setTexte(e.target.value)} rows={4} maxLength={4000} autoFocus
          placeholder={urgent ? 'Message urgent…' : 'Votre message…'} aria-label="Votre message" />
        <div className="nouveau-message-actions">
          <button type="button" className={'bouton-urgent' + (urgent ? ' actif' : '')} aria-pressed={urgent} onClick={() => setUrgent((u) => !u)}>
            <Icone nom="alerte" taille={16} /> {urgent ? 'Urgent' : 'Pas urgent'}
          </button>
          <button className="bouton bouton-principal" disabled={!texte.trim() || envoi}><Icone nom="fleche" taille={16} /> Envoyer</button>
        </div>
      </form>
      {erreur && <p className="alerte alerte-erreur">{erreur}</p>}
      {choix && <Annuaire moi={moi} fermer={() => setChoix(false)} choisir={(id) => void aUnePersonne(id)}
        titre="Envoyer à…" enTete={general ? (
          <button className="chat-item chat-item-groupe" onClick={() => void envoyerA(general.id)}>
            <span className="chat-item-icone"><Icone nom="equipe" taille={20} /></span>
            <span className="chat-item-texte"><span className="chat-item-nom">Tout le groupe</span><span className="chat-item-apercu">Toute l’équipe reçoit le message</span></span>
          </button>) : undefined} />}
    </div>
  );
}
