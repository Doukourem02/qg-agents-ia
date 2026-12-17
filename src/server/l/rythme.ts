import type { Publie } from './memoire';
import { semaineIso, type Genre, type Post, type Proposition } from './posts';

// Le rythme de L : au moins deux posts par semaine, un sujet puis un tip. Le lundi, sa routine « sujets » propose ; ensuite, c'est la boîte
// (toutes les heures) qui relance, d'après ce que le serveur calcule ici. Fonctions pures, heures en UTC (Abidjan).

/** Le nombre de posts visé par semaine (du lundi au dimanche). */
export const OBJECTIF_POSTS = 2;
/** L ne propose de nouveaux sujets qu'en journée : de 7 h à 19 h 59. */
const DEBUT_H = 7, FIN_H = 20;
const JOUR_MS = 86_400_000;

/**
 * Ce que L doit faire à son passage :
 * `proposer` trois nouveaux sujets ; `rediger` le sujet choisi ; `attendre` (le patron, ou demain) ; `rien` (objectif atteint).
 */
export type Rythme = { objectif: number; publies: number; genre: Genre; action: 'proposer' | 'rediger' | 'attendre' | 'rien'; raison: string };

const jourDe = (ms: number) => Math.floor(ms / JOUR_MS);
/** Le lundi 00:00 UTC de la semaine de `ms`. */
export const lundiDe = (ms: number) => (jourDe(ms) - ((new Date(ms).getUTCDay() || 7) - 1)) * JOUR_MS;

export const publiesSemaine = (publies: Publie[], now: number) => publies.filter(p => semaineIso(p.quand) === semaineIso(now));
/** Ce qu'on propose maintenant : des sujets pour le premier post de la semaine, des tips ensuite. */
export const genreDuProchain = (publies: Publie[], now: number): Genre => (publiesSemaine(publies, now).length ? 'tips' : 'sujets');
export const objectifAtteint = (publies: Publie[], now: number) => publiesSemaine(publies, now).length >= OBJECTIF_POSTS;

/** `proposition` : la plus récente ; `rediges` : ses sujets déjà rédigés (sujetsRediges). */
export function calculerRythme(
  { publies, proposition, rediges, posts }: { publies: Publie[]; proposition: Proposition | null; rediges: number[]; posts: Post[] },
  now: number,
): Rythme {
  const semaine = semaineIso(now);
  const faits = publiesSemaine(publies, now);
  const genre = genreDuProchain(publies, now);
  const nouveaux = genre === 'tips' ? 'De nouveaux tips' : 'De nouveaux sujets';
  const r = (action: Rythme['action'], raison: string): Rythme => ({ objectif: OBJECTIF_POSTS, publies: faits.length, genre, action, raison });
  if (faits.length >= OBJECTIF_POSTS) return r('rien', 'Objectif de la semaine atteint.');

  const enCours = posts.filter(p => semaineIso(p.quand) === semaine);
  if (enCours.some(p => p.statut === 'pret')) return r('attendre', 'Un post est prêt : à toi de le publier.');
  if (enCours.some(p => p.statut === 'en accord')) return r('attendre', 'Un brouillon attend ton accord.');
  if (enCours.some(p => p.statut === 'brouillon')) return r('attendre', 'L reprend un brouillon.');

  const courante = proposition && semaineIso(proposition.quand) === semaine ? proposition : null;
  const dernierPublie = Math.max(0, ...faits.map(p => p.quand));
  if (courante?.choix !== undefined && !rediges.includes(courante.choix)) return r('rediger', 'L rédige le sujet choisi.');
  if (courante && courante.choix === undefined && courante.quand > dernierPublie) return r('attendre', courante.genre === 'tips' ? 'Choisis un des trois tips proposés.' : 'Choisis un des trois sujets proposés.');
  // rien de proposé ni de publié : le lundi appartient à la routine « sujets » ; si elle a raté, la boîte rattrape dès mardi
  if (!courante && !faits.length && jourDe(now) * JOUR_MS === lundiDe(now)) return r('attendre', 'Les sujets arrivent le lundi matin.');

  // une proposition par jour au plus, et jamais le jour même d'une publication : les posts restent espacés
  const heure = new Date(now).getUTCHours();
  const dernier = Math.max(dernierPublie, courante?.quand ?? 0);
  if (jourDe(now) <= jourDe(dernier) || heure >= FIN_H) return r('attendre', `${nouveaux} arrivent demain matin.`);
  if (heure < DEBUT_H) return r('attendre', `${nouveaux} arrivent ce matin.`);
  return r('proposer', `L te propose ${genre === 'tips' ? 'des tips' : 'de nouveaux sujets'} dans l’heure.`);
}

/** Une semaine du calendrier des posts : les sujets publiés chaque jour, du lundi au dimanche. */
export type SemainePosts = { semaine: string; lundi: number; publies: number; jours: string[][] };

/** Les `n` dernières semaines, la plus récente d'abord. */
export function calendrierPosts(publies: Publie[], now: number, n = 4): SemainePosts[] {
  return Array.from({ length: n }, (_, i) => {
    const lundi = lundiDe(now) - i * 7 * JOUR_MS;
    const jours = Array.from({ length: 7 }, (_, j) => publies.filter(p => jourDe(p.quand) === jourDe(lundi) + j).map(p => p.sujet));
    return { semaine: semaineIso(lundi), lundi, publies: jours.flat().length, jours };
  });
}
