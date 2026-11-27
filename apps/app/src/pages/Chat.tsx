import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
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
const jour = (iso: string) => {
  const d = new Date(iso), a = new Date();
  if (d.toDateString() === a.toDateString()) return heure(iso);
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

export function Chat({ boutique }: { boutique?: string }) {
  const { profil } = useSession();
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  // Conversation à ouvrir : « ?c=<id> » (cloche) ou « /messages/<id> » (notification du téléphone).
  const [versBoutique, setVersBoutique] = useState(false);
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

  function ouvrir(id: string) {
    setOuverte(id); setNouveau(false);
    history.replaceState(null, '', (boutique ? cheminBoutique(boutique, '/messages') : '/messages') + '?c=' + id);
  }
  function fermer() {
    setOuverte(null);
    history.replaceState(null, '', boutique ? cheminBoutique(boutique, '/messages') : '/messages');
    void charger();
  }

  if (!profil) return null;
  return (
    <div className={'chat' + (ouverte ? ' chat-conversation-ouverte' : '')}>
      <section className="chat-liste carte" aria-label="Conversations">
        <div className="chat-liste-tete">
          <strong>Conversations</strong>
          <span className="chat-actions-ecrire">
            <button className="bouton bouton-principal bouton-petit" onClick={() => setNouveau(true)}>
              <Icone nom="compte" taille={18} /> Écrire à quelqu’un
            </button>
            <button className="bouton bouton-petit" onClick={() => setVersBoutique(true)}>
              <Icone nom="boutiques" taille={18} /> Écrire à une boutique
            </button>
          </span>
        </div>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        {!convs && <p className="discret petit" aria-busy="true">Chargement…</p>}
        <div className="chat-liste-items">
          {triees.map((c) => (
            <button key={c.id} className={'chat-item' + (c.id === ouverte ? ' chat-item-actif' : '') + (c.urgents ? ' chat-item-urgent' : '')}
              aria-current={c.id === ouverte ? 'true' : undefined} onClick={() => ouvrir(c.id)}>
              <span className="chat-item-icone">
                {c.type === 'prive' ? (c.nom ?? '?').split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('') : <Icone nom={ICONE[c.type]} taille={20} />}
              </span>
              <span className="chat-item-texte">
                <span className="chat-item-nom">{c.type === 'general' ? 'Tout le groupe' : c.nom ?? 'Conversation'}</span>
                <span className="chat-item-apercu">{c.apercu ?? GENRE[c.type]}</span>
              </span>
              <span className="chat-item-meta">
                {c.dernier_message_le && <span className="chat-item-quand">{jour(c.dernier_message_le)}</span>}
                {c.urgents > 0 ? <span className="pastille-urgent">Urgent</span>
                  : c.non_lus > 0 && <span className="pastille-non-lus">{c.non_lus > 99 ? '99+' : c.non_lus}</span>}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="chat-fil carte" aria-label="Conversation">
        {courante
          ? <Fil key={courante.id} conv={courante} moi={profil.id} retour={fermer} />
          : <div className="chat-vide"><Icone nom="messages" taille={32} /><p>Choisissez une conversation, ou écrivez à quelqu’un.</p></div>}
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
function Annuaire({ moi, fermer, choisir }: { moi: string; fermer: () => void; choisir: (id: string) => void }) {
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

  return (
    <div className="voile" onClick={fermer}>
      <div className="feuille annuaire" role="dialog" aria-label="Écrire à quelqu’un" onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <strong>Écrire à quelqu’un</strong>
          <button className="bouton-icone" aria-label="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        <label className="champ"><span className="sr">Rechercher</span>
          <input autoFocus value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom, boutique, rôle…" />
        </label>
        <div className="annuaire-liste">
          {!gens && <p className="discret petit" aria-busy="true">Chargement…</p>}
          {gens && !filtres.length && <p className="discret petit">Personne ne correspond.</p>}
          {filtres.map((g) => (
            <button key={g.id} className="chat-item" onClick={() => choisir(g.id)}>
              <span className="chat-item-icone">{g.nom.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('')}</span>
              <span className="chat-item-texte"><span className="chat-item-nom">{g.nom}</span><span className="chat-item-apercu">{g.detail}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Écrire à une boutique : on choisit la boutique, le message va à toute son équipe. */
function ChoixBoutique({ fermer, choisir }: { fermer: () => void; choisir: (id: string) => void }) {
  const [liste, setListe] = useState<{ id: string; nom: string; enseigne: string | null; ville: string | null }[] | null>(null);
  const [recherche, setRecherche] = useState('');
  useEffect(() => { void supabase.rpc('boutiques_joignables').then(({ data }) => setListe((data ?? []) as NonNullable<typeof liste>)); }, []);
  const filtres = (liste ?? []).filter((b) => [b.nom, b.enseigne, b.ville].join(' ').toLowerCase().includes(recherche.trim().toLowerCase()));
  return (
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
    </div>
  );
}
