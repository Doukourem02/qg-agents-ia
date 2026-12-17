import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoire } from '../memoire';
import { noterPublie } from './memoire';
import { traiterAction } from './api';
import { calculerRythme, calendrierPosts } from './rythme';
import type { Post, Proposition } from './posts';

const J = 86_400_000, H = 3_600_000;
const LUNDI = Date.UTC(2026, 11, 14); // lundi 14 décembre 2026
const sujet = { titre: 'T', angle: 'A', accroche: 'x', pourquoiMoi: 'y', format: 'texte' as const };
const prop = (quand: number, choix?: number): Proposition => ({ id: 'p', semaine: '', sujets: [sujet, sujet, sujet], quand, ...(choix !== undefined ? { choix } : {}) });
const pub = (quand: number, id = String(quand)) => ({ id, sujet: 'S' + id, quand });
const post = (statut: Post['statut'], quand: number): Post => ({ id: 'x', sujet: 's', texte: 't', hashtags: [], statut, quand });
const vide = { publies: [], proposition: null, rediges: [], posts: [] };
const lundi7 = prop(LUNDI + 7 * H, 0);

describe('calculerRythme', () => {
  it('un post publié le lundi : rien le jour même, de nouveaux sujets le mardi dès 7 h', () => {
    const d = { ...vide, publies: [pub(LUNDI + 10 * H)], proposition: lundi7, rediges: [0], posts: [post('publie', LUNDI + 9 * H)] };
    expect(calculerRythme(d, LUNDI + 11 * H)).toMatchObject({ publies: 1, action: 'attendre' });
    expect(calculerRythme(d, LUNDI + J + 6 * H).action).toBe('attendre');
    expect(calculerRythme(d, LUNDI + J + 7 * H)).toMatchObject({ action: 'proposer', genre: 'tips' });
    expect(calculerRythme(d, LUNDI + J + 20 * H).action).toBe('attendre');
  });
  it('la deuxième proposition : attendre le choix, puis rédiger, puis attendre la publication', () => {
    const base = { ...vide, publies: [pub(LUNDI + 10 * H)] };
    const t = LUNDI + 2 * J + 12 * H;
    expect(calculerRythme({ ...base, proposition: prop(LUNDI + J + 7 * H) }, t).action).toBe('attendre');
    expect(calculerRythme({ ...base, proposition: prop(LUNDI + J + 7 * H, 2) }, t).action).toBe('rediger');
    for (const s of ['en accord', 'pret', 'brouillon'] as const)
      expect(calculerRythme({ ...base, proposition: prop(LUNDI + J + 7 * H, 2), rediges: [2], posts: [post(s, t)] }, t).action).toBe('attendre');
  });
  it('deux posts publiés : rien ; la semaine suivante repart de zéro', () => {
    const d = { ...vide, publies: [pub(LUNDI + 10 * H), pub(LUNDI + 3 * J)] };
    expect(calculerRythme(d, LUNDI + 4 * J + 9 * H)).toMatchObject({ publies: 2, action: 'rien' });
    expect(calculerRythme(d, LUNDI + 7 * J + 6 * H)).toMatchObject({ publies: 0, action: 'attendre' });
  });
  it('un brouillon refusé : de nouveaux sujets, une fois par jour au plus', () => {
    const d = { ...vide, proposition: lundi7, rediges: [0], posts: [post('abandonne', LUNDI + 9 * H)] };
    expect(calculerRythme(d, LUNDI + 10 * H).action).toBe('attendre');
    expect(calculerRythme(d, LUNDI + J + 9 * H).action).toBe('proposer');
  });
  it('sans proposition : le lundi est laissé à la routine, la boîte rattrape dès mardi', () => {
    expect(calculerRythme(vide, LUNDI + 9 * H).action).toBe('attendre');
    expect(calculerRythme(vide, LUNDI + J + 9 * H)).toMatchObject({ action: 'proposer', genre: 'sujets' });
  });
  it('un vieux post prêt de la semaine d’avant ne bloque pas', () => {
    expect(calculerRythme({ ...vide, posts: [post('pret', LUNDI - 3 * J)] }, LUNDI + J + 9 * H).action).toBe('proposer');
  });
});

describe('calendrierPosts', () => {
  it('range les publications par semaine et par jour', () => {
    const c = calendrierPosts([pub(LUNDI + 10 * H, 'a'), pub(LUNDI - 1, 'b')], LUNDI + 3 * J);
    expect(c).toHaveLength(4);
    expect(c[0]).toMatchObject({ semaine: '2026-W51', lundi: LUNDI, publies: 1 });
    expect(c[0].jours[0]).toEqual(['Sa']);
    expect(c[1].jours[6]).toEqual(['Sb']);
  });
});

describe('le rythme par les entrées de L', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('contexte demande de proposer, le message le dit, et un sujet n’est jamais rédigé deux fois', async () => {
    vi.useFakeTimers(); vi.setSystemTime(LUNDI + J + 9 * H);
    const kv = memoire(); const envoyes: string[] = [];
    const deps = { envoyer: async (t: string) => { envoyes.push(t); } };
    const action = async () => ((await traiterAction(kv, 'contexte', {}, deps)) as { rythme: { action: string } }).rythme.action;
    await noterPublie(kv, pub(LUNDI + 10 * H));
    expect(await action()).toBe('proposer');
    const { proposition } = (await traiterAction(kv, 'propositions', { sujets: [sujet, sujet, sujet] }, deps)) as { proposition: Proposition };
    expect(envoyes[0]).toContain('Déjà 1 post cette semaine. Trois tips pour le suivant');
    expect(proposition.genre).toBe('tips');
    expect(await action()).toBe('attendre');
    const b = { sujet: 's', texte: 'Un texte', hashtags: ['#a', '#b', '#c'], propositionId: proposition.id, index: 0 };
    await traiterAction(kv, 'brouillon', b, deps);
    await expect(traiterAction(kv, 'brouillon', b, deps)).rejects.toMatchObject({ code: 409 });
  });
});
