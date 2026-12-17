import type { KV } from '../memoire';
import { statutLinkedIn } from '../linkedin/connexion';
import { derniersBilans, type Bilan } from './bilan';
import { lireMemoire } from './memoire';
import { CLE_POSTS, CLE_PROPOSITIONS, sujetsRediges, type Genre, type Post, type Proposition } from './posts';
import { calculerRythme, calendrierPosts, type Rythme, type SemainePosts } from './rythme';
import { statsATraiter } from './stats';

// Ce que la page affiche pour L : un seul document, sans jamais de jeton.

export type VueL = {
  linkedin: { connecte: boolean; nom?: string; expire?: number };
  proposition: { id: string; semaine: string; sujets: { titre: string; angle: string; format: string }[]; choix?: number; rediges: number[]; genre?: Genre } | null;
  posts: { id: string; sujet: string; texte: string; hashtags: string[]; statut: Post['statut']; quand: number; url?: string; aVisuel: boolean }[];
  /** Où en est la semaine (2 posts visés) et ce que L fait ensuite ; puis les 4 dernières semaines. */
  rythme: Rythme;
  calendrier: SemainePosts[];
  /** Un bilan par semaine, le plus récent d'abord. */
  bilans: Bilan[];
  statsEnAttente: number;
};

const MAX_POSTS = 12;

export async function vueL(kv: KV, now = Date.now()): Promise<VueL> {
  const propositions = Object.values(await kv.hgetall(CLE_PROPOSITIONS)).map(v => JSON.parse(v) as Proposition);
  const courante = propositions.sort((a, b) => b.quand - a.quand)[0] ?? null;
  const posts = Object.values(await kv.hgetall(CLE_POSTS)).map(v => JSON.parse(v) as Post);
  const st = await statutLinkedIn(kv, now).catch(() => ({ connecte: false } as { connecte: boolean; nom?: string; expire?: number }));
  const rediges = courante ? await sujetsRediges(kv, courante, posts) : [];
  const { publies } = await lireMemoire(kv);
  return {
    linkedin: { connecte: st.connecte, ...(st.nom ? { nom: st.nom } : {}), ...(st.expire ? { expire: st.expire } : {}) },
    proposition: courante && {
      id: courante.id, semaine: courante.semaine,
      sujets: courante.sujets.map(s => ({ titre: s.titre, angle: s.angle, format: s.format })),
      ...(courante.choix !== undefined ? { choix: courante.choix } : {}),
      rediges,
      ...(courante.genre ? { genre: courante.genre } : {}),
    },
    posts: posts.filter(p => p.statut !== 'abandonne').sort((a, b) => b.quand - a.quand).slice(0, MAX_POSTS).map(p => ({
      id: p.id, sujet: p.sujet, texte: p.texte, hashtags: p.hashtags, statut: p.statut, quand: p.quand,
      ...(p.linkedin?.url ? { url: p.linkedin.url } : {}), aVisuel: p.visuel !== undefined,
    })),
    rythme: calculerRythme({ publies, proposition: courante, rediges, posts }, now),
    calendrier: calendrierPosts(publies, now),
    bilans: await derniersBilans(kv),
    statsEnAttente: (await statsATraiter(kv)).length,
  };
}
