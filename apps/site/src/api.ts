import { createClient } from '@supabase/supabase-js';

// Le site se connecte au même projet que l'application de gestion, avec la clé
// publique : un visiteur n'atteint que les fonctions « site_* » prévues pour lui.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const cle = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const configurationManquante = !url || !cle;
export const supabase = createClient(url ?? 'http://localhost:54321', cle ?? 'cle-absente', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'maxi-site-session' },
});

export type Disponibilite = 'disponible' | 'limite' | 'rupture' | 'indisponible';
export interface CarteProduit {
  id: string; nom: string; marque: string | null; variante: string | null; photo: string | null;
  prix: number; prix_normal: number; promo: boolean; nouveau: boolean; disponibilite: Disponibilite;
  quantite: number | null; categorie: string; pack: boolean;
}
export interface FicheProduit extends CarteProduit {
  reference: string | null; code_barres: string | null; description: string | null; details: string | null; conseils: string | null;
  galerie: string[]; categorie_nom: string; categorie_racine: string; categorie_racine_nom: string;
  variantes: CarteProduit[]; similaires: CarteProduit[]; complementaires: CarteProduit[];
  boutiques: { id: string; nom: string; ville: string | null; disponible: boolean; quantite: number | null }[];
}
export interface Categorie { id: string; parent: string | null; nom: string; description: string | null; image: string | null; produits: number }
export interface BoutiquePublique {
  id: string; nom: string; enseigne: string | null; adresse: string | null; ville: string | null; telephone: string | null;
  whatsapp: string | null; horaires: string | null; description: string | null; logo: string | null; couleur: string | null; carte: string | null;
}
export interface InfosSite {
  nom: string; slogan: string; a_propos: string; vision: string; valeurs: string; services: string;
  telephone: string | null; whatsapp: string | null; email: string | null; adresse: string | null;
  facebook: string | null; instagram: string | null; tiktok: string | null; sections: string[]; promo_pct: number;
}
export interface Accueil {
  promotions: CarteProduit[]; nouveautes: CarteProduit[]; meilleures_ventes: CarteProduit[]; plus_consultes: CarteProduit[];
  recommandes: CarteProduit[]; disponibles: CarteProduit[]; nb_produits: number;
}
export interface PageCatalogue { total: number; page: number; par_page: number; produits: CarteProduit[] }
export interface Filtres {
  recherche?: string; categorie?: string; marque?: string; prixMin?: number; prixMax?: number;
  disponible?: boolean; promo?: boolean; nouveau?: boolean; variante?: string; tri?: string; page?: number;
}

async function appeler<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message.toLowerCase().includes('fetch') ? 'Connexion impossible. Vérifiez votre réseau.' : 'Le service est momentanément indisponible.');
  return data as T;
}

// Petit cache mémoire : les mêmes données ne sont pas redemandées en naviguant.
const cache = new Map<string, { t: number; v: Promise<unknown> }>();
function enCache<T>(cle: string, ttl: number, f: () => Promise<T>): Promise<T> {
  const c = cache.get(cle);
  if (c && Date.now() - c.t < ttl) return c.v as Promise<T>;
  const v = f().catch((e) => { cache.delete(cle); throw e; });
  cache.set(cle, { t: Date.now(), v });
  return v;
}

export const viderCache = () => cache.clear();

export interface OptionsCommande {
  livraison: boolean; retrait: boolean; paiements: string[]; minimum: number; message: string;
  zones: { id: string; nom: string; frais: number; delai: string | null }[];
  boutiques: { id: string; nom: string; adresse: string | null; ville: string | null; horaires: string | null }[];
}
export interface LigneVerifiee { id: string; quantite: number; trouve: boolean; nom: string; variante: string | null; photo: string | null; prix: number; prix_normal: number; disponibilite: Disponibilite; max: number }
export interface SuiviCommande {
  numero: string; statut: string; cree_le: string; mode: 'livraison' | 'retrait'; mode_paiement: string; sous_total: number; remise: number;
  frais_livraison: number; total: number; boutique: string | null; zone: string | null; annulable: boolean;
  lignes: { nom: string; variante: string | null; prix: number; quantite: number }[]; historique: { statut: string; le: string }[];
}
/** Message clair pour le client (les messages du serveur sont déjà rédigés pour lui). */
export async function rpcClient<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.message.toLowerCase().includes('fetch')) throw new Error('Connexion impossible. Vérifiez votre réseau puis réessayez.');
    if (['22023', '54000', 'P0002', '42501'].includes(error.code ?? '')) throw new Error(error.message);
    throw new Error('Le service est momentanément indisponible. Réessayez dans un instant.');
  }
  return data as T;
}
export const STATUTS: Record<string, string> = {
  nouvelle: 'Nouvelle commande', en_attente_confirmation: 'En attente de confirmation', confirmee: 'Confirmée', en_attente_paiement: 'En attente de paiement',
  payee: 'Payée', en_preparation: 'En préparation', prete: 'Prête à être retirée', en_livraison: 'En cours de livraison', livree: 'Livrée',
  annulee: 'Annulée', refusee: 'Refusée', retournee: 'Retournée', remboursee: 'Remboursée', partiellement_remboursee: 'Partiellement remboursée',
};
export const PAIEMENTS: Record<string, string> = {
  livraison: 'Paiement à la livraison', retrait: 'Paiement au retrait en boutique', tmoney: 'TMoney', flooz: 'Flooz', carte: 'Carte bancaire',
};

export const api = {
  infos: () => enCache('infos', 300_000, () => appeler<InfosSite>('site_infos')),
  categories: () => enCache('categories', 300_000, () => appeler<Categorie[]>('site_categories')),
  marques: () => enCache('marques', 300_000, () => appeler<string[]>('site_marques')),
  boutiques: () => enCache('boutiques', 300_000, () => appeler<BoutiquePublique[]>('site_boutiques')),
  accueil: () => enCache('accueil', 60_000, () => appeler<Accueil>('site_accueil')),
  produit: (id: string) => enCache('p:' + id, 30_000, () => appeler<FicheProduit | null>('site_produit', { p_id: id })),
  vue: (id: string) => { void supabase.rpc('site_vue_produit', { p_id: id }); },
  optionsCommande: () => enCache('options', 60_000, () => appeler<OptionsCommande>('site_options_commande')),
  verifierPanier: (lignes: { id: string; quantite: number }[], boutique?: string) => rpcClient<LigneVerifiee[]>('site_verifier_panier', { p_lignes: lignes, p_boutique: boutique ?? null }),
  commander: (p: Record<string, unknown>) => rpcClient<{ numero: string; total: number; message: string }>('site_commander', { p }),
  suivre: (numero: string, telephone: string) => rpcClient<SuiviCommande | null>('site_suivre_commande', { p_numero: numero, p_telephone: telephone }),
  annuler: (numero: string, telephone: string) => rpcClient<null>('site_annuler_commande', { p_numero: numero, p_telephone: telephone }),
  suggestions: (t: string) => appeler<{ produits: { id: string; nom: string; variante: string | null; prix: number; photo: string | null }[]; marques: string[]; categories: { id: string; nom: string }[] }>('site_suggestions', { p_texte: t }),
  catalogue: (f: Filtres) => enCache('c:' + JSON.stringify(f), 30_000, () => appeler<PageCatalogue>('site_catalogue', {
    p_recherche: f.recherche || null, p_categorie: f.categorie || null, p_marque: f.marque || null,
    p_prix_min: f.prixMin ?? null, p_prix_max: f.prixMax ?? null, p_disponible: !!f.disponible, p_promo: !!f.promo,
    p_nouveau: !!f.nouveau, p_variante: f.variante || null, p_tri: f.tri || 'pertinence', p_page: f.page ?? 1, p_par_page: 24,
  })),
};

// Photos des produits : liens signés, demandés par lots et gardés une demi-heure.
const urls = new Map<string, { url: string; t: number }>();
let enAttente = new Set<string>();
let minuterie: ReturnType<typeof setTimeout> | null = null;
const abonnes = new Set<() => void>();
export function urlPhoto(chemin: string | null): string | null {
  if (!chemin) return null;
  if (/^(https?:)?\//.test(chemin)) return chemin;
  const c = urls.get(chemin);
  if (c && Date.now() - c.t < 1_700_000) return c.url;
  enAttente.add(chemin);
  if (!minuterie) minuterie = setTimeout(async () => {
    const lot = [...enAttente]; enAttente = new Set(); minuterie = null;
    const { data } = await supabase.storage.from('produits').createSignedUrls(lot, 3600);
    for (const d of data ?? []) if (d.signedUrl && d.path) urls.set(d.path, { url: d.signedUrl, t: Date.now() });
    abonnes.forEach((f) => f());
  }, 30);
  return null;
}
export function surPhotos(f: () => void) { abonnes.add(f); return () => { abonnes.delete(f); }; }

export const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/ | /g, ' ') + ' FCFA';
export const lienWhatsapp = (numero: string, texte = '') => `https://wa.me/${numero.replace(/[^0-9]/g, '')}${texte ? '?text=' + encodeURIComponent(texte) : ''}`;
export const lienTel = (numero: string) => 'tel:' + numero.replace(/\s/g, '');
