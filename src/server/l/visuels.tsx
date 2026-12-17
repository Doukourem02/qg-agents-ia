import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { PDFDocument } from 'pdf-lib';
import { Refus } from '../qg';

// Les visuels de L dans la charte >_ : carte, schéma, capture, carrousel, et quatre modèles pour les tips
// (code, comparatif, avant-apres, liste),
// leur validation et leur rendu en PNG 1080 × 1350 (plus un PDF pour le carrousel).
// La mise en page transcrit la maquette validée : scripts/maquette-visuels.mjs.

/** L'ambiance de l'image : `nuit` (la charte >_ sombre, par défaut), `clair` (lavande) ou `jaune` (vif, très visible). */
export const THEMES = ['nuit', 'clair', 'jaune'] as const;
export type Theme = (typeof THEMES)[number];

export type Visuel = { theme?: Theme } & (
  | { modele: 'carte'; rubrique: string; surtitre: string; lignes: string[]; accent: string; texte?: string; pied: [string, string] }
  | { modele: 'schema'; rubrique: string; titre: string; etapes: { titre: string; sous: string }[]; liens: string[]; encadre?: { titre: string; texte: string }; pied: [string, string] }
  | { modele: 'capture'; rubrique: string; lignes: string[]; accent: string; capture: string; barre: string; pied: [string, string] }
  | { modele: 'carrousel'; rubrique: string; titre: string[]; accent: string; etiquettes: string[]; pages: { titre: string; texte: string }[]; pied: [string, string] }
  | { modele: 'code'; rubrique: string; lignes: string[]; accent: string; texte?: string; langage: string; code: string[]; pied: [string, string] }
  | { modele: 'comparatif'; rubrique: string; cotes: { titre: string; sous: string; code: string[] }[]; conseil: string; pied: [string, string] }
  | { modele: 'avant-apres'; rubrique: string; titre: string; accent: string; points: { titre: string; avant: string; apres: string }[]; note?: string; pied: [string, string] }
  | { modele: 'liste'; rubrique: string; lignes: string[]; accent: string; points: { titre: string; texte: string }[]; pied: [string, string] });

export const MODELES = ['carte', 'schema', 'capture', 'carrousel', 'code', 'comparatif', 'avant-apres', 'liste'] as const;
const DOSSIER_CAPTURES = 'public/l/captures';

// ---------- Validation ----------

type Objet = Record<string, unknown>;

function texte(v: unknown, nom: string, max: number): string;
function texte(v: unknown, nom: string, max: number, requis: false): string | undefined;
function texte(v: unknown, nom: string, max: number, requis = true): string | undefined {
  if (v != null && typeof v !== 'string') throw new Refus(`« ${nom} » doit être un texte`);
  const t = (v ?? '').trim();
  if (!t) { if (requis) throw new Refus(`« ${nom} » manquant`); return undefined; }
  if (t.length > max) throw new Refus(`« ${nom} » trop long (${max} caractères au plus)`);
  return t;
}

function liste(v: unknown, nom: string, min: number, max: number): unknown[] {
  if (!Array.isArray(v)) throw new Refus(`« ${nom} » doit être une liste`);
  if (v.length < min || v.length > max) {
    throw new Refus(min === max ? `« ${nom} » : ${min} élément(s) attendu(s), reçu ${v.length}` : `« ${nom} » : de ${min} à ${max} éléments attendus, reçu ${v.length}`);
  }
  return v;
}

const textes = (v: unknown, nom: string, min: number, max: number, longueur: number) =>
  liste(v, nom, min, max).map((t, i) => texte(t, `${nom}[${i}]`, longueur));

/** Des lignes de code : l'indentation est gardée, une ligne vide est permise. */
const lignesCode = (v: unknown, nom: string, max: number, longueur: number) => {
  const l = liste(v, nom, 1, max).map((t, i) => {
    if (typeof t !== 'string' || /[\r\n]/.test(t)) throw new Refus(`« ${nom}[${i}] » doit être une seule ligne de texte`);
    const s = t.replace(/\t/g, '  ').trimEnd();
    if (s.length > longueur) throw new Refus(`« ${nom}[${i}] » trop long (${longueur} caractères au plus)`);
    return s;
  });
  if (l.every(s => !s)) throw new Refus(`« ${nom} » manquant`);
  return l;
};

function objet(v: unknown, nom: string): Objet {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) throw new Refus(`« ${nom} » doit être un objet`);
  return v as Objet;
}

/** Vérifie une description de visuel écrite par L. Refus 400 au moindre écart : rien ne doit déborder de l'image. */
export function validerVisuel(v: unknown, captures: string[]): Visuel {
  const o = objet(v, 'visuel');
  if (o.theme != null && !(THEMES as readonly unknown[]).includes(o.theme)) {
    throw new Refus(`« theme » inconnu : ${String(o.theme).slice(0, 20)} (attendu : ${THEMES.join(', ')})`);
  }
  const corps = validerCorps(o, captures);
  return o.theme != null && o.theme !== 'nuit' ? { ...corps, theme: o.theme as Theme } : corps;
}

function validerCorps(o: Objet, captures: string[]): Visuel {
  const modele = o.modele;
  if (typeof modele !== 'string' || !(MODELES as readonly string[]).includes(modele)) {
    throw new Refus(`« modele » inconnu : ${String(modele).slice(0, 40)} (attendu : ${MODELES.join(', ')})`);
  }
  // La rubrique s'affiche « # rubrique » : un « # » écrit par L est retiré.
  const rubrique = texte(typeof o.rubrique === 'string' ? o.rubrique.trim().replace(/^#+\s*/, '') : o.rubrique, 'rubrique', 20);
  const [g, d] = textes(o.pied, 'pied', 2, 2, 30);
  const pied: [string, string] = [g, d];

  switch (modele) {
    case 'carte': {
      const t = texte(o.texte, 'texte', 140, false);
      return {
        modele, rubrique, surtitre: texte(o.surtitre, 'surtitre', 40),
        lignes: textes(o.lignes, 'lignes', 1, 3, 22), accent: texte(o.accent, 'accent', 22),
        ...(t ? { texte: t } : {}), pied,
      };
    }
    case 'schema': {
      const etapes = liste(o.etapes, 'etapes', 2, 4).map((e, i) => {
        const x = objet(e, `etapes[${i}]`);
        return { titre: texte(x.titre, `etapes[${i}].titre`, 24), sous: texte(x.sous, `etapes[${i}].sous`, 28) };
      });
      const n = etapes.length - 1;
      const liens = textes(o.liens, 'liens', n, n, 22);
      let encadre: { titre: string; texte: string } | undefined;
      if (o.encadre != null) {
        const x = objet(o.encadre, 'encadre');
        encadre = { titre: texte(x.titre, 'encadre.titre', 24), texte: texte(x.texte, 'encadre.texte', 110) };
      }
      return { modele, rubrique, titre: texte(o.titre, 'titre', 60), etapes, liens, ...(encadre ? { encadre } : {}), pied };
    }
    case 'capture': {
      // Une capture vient seulement de la bibliothèque : le nom exact, sans chemin ni extension.
      const nom = texte(o.capture, 'capture', 80);
      if (!captures.includes(nom)) {
        throw new Refus(`« capture » inconnue : ${nom.slice(0, 40)} (bibliothèque : ${captures.join(', ') || 'vide'})`);
      }
      return {
        modele, rubrique, lignes: textes(o.lignes, 'lignes', 1, 2, 26), accent: texte(o.accent, 'accent', 26),
        capture: nom, barre: texte(o.barre, 'barre', 30), pied,
      };
    }
    case 'code': {
      const t = texte(o.texte, 'texte', 70, false);
      return {
        modele, rubrique, lignes: textes(o.lignes, 'lignes', 1, 2, 26), accent: texte(o.accent, 'accent', 26),
        ...(t ? { texte: t } : {}), langage: texte(o.langage, 'langage', 12), code: lignesCode(o.code, 'code', 14, 52), pied,
      };
    }
    case 'comparatif': {
      const cotes = liste(o.cotes, 'cotes', 2, 2).map((c, i) => {
        const x = objet(c, `cotes[${i}]`);
        return { titre: texte(x.titre, `cotes[${i}].titre`, 14), sous: texte(x.sous, `cotes[${i}].sous`, 28), code: lignesCode(x.code, `cotes[${i}].code`, 6, 48) };
      });
      return { modele, rubrique, cotes, conseil: texte(o.conseil, 'conseil', 50), pied };
    }
    case 'avant-apres': {
      const points = liste(o.points, 'points', 2, 4).map((p, i) => {
        const x = objet(p, `points[${i}]`);
        return { titre: texte(x.titre, `points[${i}].titre`, 36), avant: texte(x.avant, `points[${i}].avant`, 48), apres: texte(x.apres, `points[${i}].apres`, 48) };
      });
      const note = texte(o.note, 'note', 70, false);
      return { modele, rubrique, titre: texte(o.titre, 'titre', 26), accent: texte(o.accent, 'accent', 26), points, ...(note ? { note } : {}), pied };
    }
    case 'liste': {
      const points = liste(o.points, 'points', 3, 5).map((p, i) => {
        const x = objet(p, `points[${i}]`);
        return { titre: texte(x.titre, `points[${i}].titre`, 40), texte: texte(x.texte, `points[${i}].texte`, 64) };
      });
      return { modele, rubrique, lignes: textes(o.lignes, 'lignes', 1, 2, 26), accent: texte(o.accent, 'accent', 26), points, pied };
    }
    default: {
      const pages = liste(o.pages, 'pages', 2, 5).map((p, i) => {
        const x = objet(p, `pages[${i}]`);
        return { titre: texte(x.titre, `pages[${i}].titre`, 40), texte: texte(x.texte, `pages[${i}].texte`, 280) };
      });
      return {
        modele: 'carrousel', rubrique, titre: textes(o.titre, 'titre', 1, 2, 16), accent: texte(o.accent, 'accent', 16),
        etiquettes: o.etiquettes == null ? [] : textes(o.etiquettes, 'etiquettes', 0, 3, 20), pages, pied,
      };
    }
  }
}

/** Tous les textes du visuel, pour vérifier qu'aucun ne nomme un projet non autorisé. */
export function textesDuVisuel(v: Visuel): string {
  const t: (string | undefined)[] = [v.rubrique, ...v.pied];
  switch (v.modele) {
    case 'carte': t.push(v.surtitre, ...v.lignes, v.accent, v.texte); break;
    case 'schema': t.push(v.titre, ...v.etapes.flatMap(e => [e.titre, e.sous]), ...v.liens, v.encadre?.titre, v.encadre?.texte); break;
    case 'capture': t.push(...v.lignes, v.accent, v.capture, v.barre); break;
    case 'carrousel': t.push(...v.titre, v.accent, ...v.etiquettes, ...v.pages.flatMap(p => [p.titre, p.texte])); break;
    case 'code': t.push(...v.lignes, v.accent, v.texte, v.langage, ...v.code); break;
    case 'comparatif': t.push(...v.cotes.flatMap(c => [c.titre, c.sous, ...c.code]), v.conseil); break;
    case 'avant-apres': t.push(v.titre, v.accent, ...v.points.flatMap(p => [p.titre, p.avant, p.apres]), v.note); break;
    case 'liste': t.push(...v.lignes, v.accent, ...v.points.flatMap(p => [p.titre, p.texte])); break;
  }
  return t.filter(Boolean).join('\n');
}

/** Les captures de la bibliothèque (public/l/captures), sans l'extension .png ; seuls les noms sûrs (lettres, chiffres, _ et -). */
export function listeCaptures(): string[] {
  try {
    return readdirSync(join(process.cwd(), DOSSIER_CAPTURES)).filter(f => f.endsWith('.png')).map(f => f.slice(0, -4)).filter(n => /^[\w-]+$/.test(n)).sort();
  } catch {
    return [];
  }
}

// ---------- Mise en page (charte >_) ----------

/** Une palette par thème. Le code reste toujours sur fond sombre (`code`), lisible quel que soit le thème. */
type Palette = {
  fond: string; carte: string; bord: string; texte: string; doux: string; violet: string; magenta: string; bleu: string;
  degrade: string; logo: string; code: string; codeBord: string; lueur: number;
  moins: { fond: string; texte: string }; plus: { fond: string; texte: string };
};
const PALETTES: Record<Theme, Palette> = {
  nuit: {
    fond: '#07070c', carte: '#14141c', bord: '#26263a', texte: '#f4f3fa', doux: '#9a98b0',
    violet: '#8b5cf6', magenta: '#d946ef', bleu: '#3b82f6', degrade: 'linear-gradient(90deg, #8b5cf6, #d946ef)',
    logo: '#2a2a31', code: '#0d0d15', codeBord: '#26263a', lueur: 1,
    moins: { fond: '#3b1420', texte: '#fda4af' }, plus: { fond: '#0f2e1d', texte: '#86efac' },
  },
  clair: {
    fond: '#ece9ff', carte: '#ffffff', bord: '#d4cdf7', texte: '#15131f', doux: '#57536e',
    violet: '#6d28d9', magenta: '#c026d3', bleu: '#2563eb', degrade: 'linear-gradient(90deg, #6d28d9, #c026d3)',
    logo: '#15131f', code: '#16151f', codeBord: '#15131f', lueur: 0.6,
    moins: { fond: '#ffe1e5', texte: '#9f1239' }, plus: { fond: '#dcfce7', texte: '#166534' },
  },
  jaune: {
    fond: '#ffd43b', carte: '#ffffff', bord: '#15131f', texte: '#15131f', doux: '#4a4321',
    violet: '#15131f', magenta: '#9d174d', bleu: '#1e3a8a', degrade: 'linear-gradient(90deg, #15131f, #5b21b6)',
    logo: '#15131f', code: '#16151f', codeBord: '#15131f', lueur: 0,
    moins: { fond: '#ffe1e5', texte: '#9f1239' }, plus: { fond: '#dcfce7', texte: '#166534' },
  },
};
const L = 1080, H = 1350, MARGE = 80, UTILE = L - 2 * MARGE;

/** Largeur estimée d'un texte en « em » (Geist gras), volontairement large : mieux vaut un titre un peu petit qu'un titre coupé. */
function largeurEm(t: string): number {
  let l = 0;
  for (const c of t) {
    if ('WMmw@%'.includes(c)) l += 0.98;
    else if (" '.,:;!|iljIftr()[]".includes(c)) l += 0.36;
    else if (/[A-Z0-9]/.test(c)) l += 0.74;
    else if (/[a-zà-ÿ]/.test(c)) l += 0.6;
    else if (c.codePointAt(0)! > 0x2000) l += 1.1; // émojis, flèches
    else l += 0.66;
  }
  return l;
}

/** Taille de police qui fait tenir la plus longue ligne (sans retour) dans `largeur`, `max` au plus. */
const ajuste = (max: number, lignes: string[], largeur: number) =>
  Math.min(max, Math.floor(largeur / Math.max(...lignes.map(largeurEm), 1)));

/** Pour les textes qui passent à la ligne : un mot trop long est coupé au lieu de sortir de l'image. */
const COUPE: CSSProperties = { wordBreak: 'break-word' };

/** Toujours un flex : Satori l'exige dès qu'un élément a plusieurs enfants. */
const Boite = ({ style, children }: { style?: CSSProperties; children?: ReactNode }) =>
  <div style={{ display: 'flex', ...style }}>{children}</div>;

/**
 * Les composants dessinés dans une palette. Construits pour chaque rendu (jamais une palette globale qu'on
 * changerait : deux images peuvent se dessiner en même temps).
 */
function charte(C: Palette) {
const Degrade = ({ children, style }: { children: ReactNode; style?: CSSProperties }) =>
  <span style={{ backgroundImage: C.degrade, backgroundClip: 'text', color: 'transparent', ...style }}>{children}</span>;

const Lueur = ({ x, y, c, r = 520 }: { x: number; y: number; c: string; r?: number }) =>
  <Boite style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: r, backgroundImage: `radial-gradient(circle, ${c}${Math.round(0x33 * C.lueur).toString(16).padStart(2, '0')}, ${c}00 70%)` }} />;

const Pastille = ({ c, taille }: { c: string; taille: number }) =>
  <Boite style={{ width: taille, height: taille, borderRadius: taille / 2, backgroundColor: c }} />;

function Entete({ rubrique }: { rubrique: string }) {
  return (
    <Boite style={{ justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
      <Boite style={{ alignItems: 'center', gap: 18 }}>
        <Boite style={{ width: 76, height: 76, borderRadius: 18, backgroundColor: C.logo, position: 'relative', alignItems: 'flex-end', padding: '0 0 12px 12px', boxShadow: '0 6px 18px rgba(139,92,246,0.35)' }}>
          <Boite style={{ position: 'absolute', top: 10, right: 10, gap: 5 }}>
            <Pastille c={C.magenta} taille={8} />
            <Pastille c={C.bleu} taille={8} />
          </Boite>
          <Degrade style={{ fontFamily: 'Mono', fontWeight: 700, fontSize: 32, lineHeight: 1 }}>{'>_'}</Degrade>
        </Boite>
        <Boite style={{ flexDirection: 'column' }}>
          <span style={{ fontSize: 30, fontWeight: 700, color: C.texte }}>le patron</span>
          <span style={{ fontSize: 22, color: C.doux }}>Développeur Full Stack · Abidjan</span>
        </Boite>
      </Boite>
      <span style={{ fontFamily: 'Mono', fontSize: 22, color: C.bleu, border: `2px solid ${C.bleu}55`, borderRadius: 999, padding: '8px 20px' }}>{`# ${rubrique}`}</span>
    </Boite>
  );
}

function Pied({ gauche, droite }: { gauche: string; droite: string }) {
  return (
    <Boite style={{ justifyContent: 'space-between', alignItems: 'center', width: '100%', borderTop: `2px solid ${C.bord}`, paddingTop: 28, gap: 40 }}>
      <span style={{ fontFamily: 'Mono', fontSize: 24, color: C.doux }}>{gauche}</span>
      <span style={{ fontFamily: 'Mono', fontSize: 24, color: C.magenta }}>{droite}</span>
    </Boite>
  );
}

function Cadre({ rubrique, pied, children }: { rubrique: string; pied: [string, string]; children: ReactNode }) {
  return (
    <Boite style={{ width: L, height: H, backgroundColor: C.fond, flexDirection: 'column', justifyContent: 'space-between', padding: MARGE, fontFamily: 'Geist', position: 'relative', overflow: 'hidden' }}>
      <Lueur x={980} y={120} c={C.magenta} />
      <Lueur x={80} y={1250} c={C.violet} />
      <Entete rubrique={rubrique} />
      {children}
      <Pied gauche={pied[0]} droite={pied[1]} />
    </Boite>
  );
}

/** Le grand titre : lignes blanches, puis la ligne en dégradé. */
function Titre({ lignes, accent, taille, interligne, espacement }: { lignes: string[]; accent: string; taille: number; interligne: number; espacement: number }) {
  return (
    <Boite style={{ flexDirection: 'column', fontSize: taille, fontWeight: 900, lineHeight: interligne, color: C.texte, letterSpacing: espacement }}>
      {lignes.map((l, i) => <span key={i}>{l}</span>)}
      <Degrade style={{ fontSize: taille }}>{accent}</Degrade>
    </Boite>
  );
}

const numero = (n: number, total: number) => `${String(n).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;

function Carte({ v }: { v: Extract<Visuel, { modele: 'carte' }> }) {
  const taille = ajuste(92, [...v.lignes, v.accent], UTILE);
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 36 }}>
        <span style={{ fontFamily: 'Mono', fontSize: 30, color: C.violet }}>{v.surtitre}</span>
        <Titre lignes={v.lignes} accent={v.accent} taille={taille} interligne={1.05} espacement={-2} />
        {v.texte ? <span style={{ fontSize: 36, lineHeight: 1.4, color: C.doux, maxWidth: 860, ...COUPE }}>{v.texte}</span> : null}
      </Boite>
    </Cadre>
  );
}

const COULEURS_ETAPES = [C.violet, C.bleu, C.magenta, C.violet];

function Schema({ v }: { v: Extract<Visuel, { modele: 'schema' }> }) {
  const largeurBoite = 440;
  const tailleEtape = ajuste(36, v.etapes.map(e => e.titre), largeurBoite - 72);
  const hauteurFleche = v.etapes.length > 3 ? 64 : 96;
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 18 }}>
        <span style={{ fontSize: 60, fontWeight: 900, color: C.texte, letterSpacing: -1, lineHeight: 1.1, ...COUPE }}>{v.titre}</span>
        <Boite style={{ gap: 40, marginTop: v.etapes.length > 3 ? 16 : 30 }}>
          <Boite style={{ flexDirection: 'column', width: largeurBoite }}>
            {v.etapes.flatMap((e, i) => [
              <Boite key={`e${i}`} style={{ flexDirection: 'column', gap: 8, backgroundColor: C.carte, border: `2px solid ${COULEURS_ETAPES[i]}`, borderRadius: 24, padding: '28px 34px', width: largeurBoite }}>
                <span style={{ fontSize: tailleEtape, fontWeight: 700, color: C.texte }}>{e.titre}</span>
                <span style={{ fontFamily: 'Mono', fontSize: 22, color: C.doux }}>{e.sous}</span>
              </Boite>,
              ...(i < v.liens.length ? [
                <Boite key={`l${i}`} style={{ alignItems: 'center', gap: 16, paddingLeft: 170, height: hauteurFleche }}>
                  <Boite style={{ width: 4, height: hauteurFleche, backgroundImage: 'linear-gradient(180deg, #8b5cf6, #d946ef)' }} />
                  <span style={{ fontFamily: 'Mono', fontSize: 22, color: C.magenta, whiteSpace: 'nowrap' }}>{v.liens[i]}</span>
                </Boite>,
              ] : []),
            ])}
          </Boite>
          {v.encadre ? (
            <Boite style={{ flexDirection: 'column', justifyContent: 'center', flex: 1 }}>
              <Boite style={{ flexDirection: 'column', gap: 10, border: `2px dashed ${C.bord}`, borderRadius: 24, padding: 30 }}>
                <span style={{ fontSize: ajuste(30, [v.encadre.titre], 376), fontWeight: 700, color: C.texte }}>{v.encadre.titre}</span>
                <span style={{ fontSize: 26, color: C.doux, lineHeight: 1.4, ...COUPE }}>{v.encadre.texte}</span>
              </Boite>
            </Boite>
          ) : null}
        </Boite>
      </Boite>
    </Cadre>
  );
}

function Capture({ v, image }: { v: Extract<Visuel, { modele: 'capture' }>; image: string }) {
  const taille = ajuste(70, [...v.lignes, v.accent], UTILE);
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 40 }}>
        <Titre lignes={v.lignes} accent={v.accent} taille={taille} interligne={1.08} espacement={-1.5} />
        <Boite style={{ flexDirection: 'column', borderRadius: 26, overflow: 'hidden', border: `2px solid ${C.bord}`, boxShadow: '0 30px 80px rgba(139,92,246,0.35)' }}>
          <Boite style={{ alignItems: 'center', gap: 12, backgroundColor: C.carte, padding: '18px 24px' }}>
            <Pastille c="#ff5f57" taille={18} />
            <Pastille c="#febc2e" taille={18} />
            <Pastille c="#28c840" taille={18} />
            <Boite style={{ marginLeft: 24, flex: 1, backgroundColor: C.fond, borderRadius: 10, padding: '6px 18px', fontFamily: 'Mono', fontSize: 20, color: C.doux }}>{v.barre}</Boite>
          </Boite>
          {/* eslint-disable-next-line @next/next/no-img-element -- Satori ne connaît que <img> */}
          <img src={image} alt="" width={916} height={515} style={{ width: 916, height: 515, objectFit: 'cover' }} />
        </Boite>
      </Boite>
    </Cadre>
  );
}

type Carrousel = Extract<Visuel, { modele: 'carrousel' }>;

function Couverture({ v }: { v: Carrousel }) {
  const taille = ajuste(104, [...v.titre, v.accent], UTILE);
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 30 }}>
        <span style={{ fontFamily: 'Mono', fontSize: 34, color: C.bleu }}>{numero(1, v.pages.length + 1)}</span>
        <Titre lignes={v.titre} accent={v.accent} taille={taille} interligne={1.0} espacement={-3} />
        {v.etiquettes.length ? (
          <Boite style={{ gap: 14, marginTop: 10, flexWrap: 'wrap' }}>
            {v.etiquettes.map((t, i) => (
              <span key={i} style={{ fontFamily: 'Mono', fontSize: 24, color: C.texte, backgroundColor: C.carte, border: `2px solid ${C.bord}`, borderRadius: 14, padding: '10px 18px' }}>{t}</span>
            ))}
          </Boite>
        ) : null}
      </Boite>
    </Cadre>
  );
}

/** Une page intérieure du carrousel : même charte, numéro en bleu, titre en gras, texte doux. */
function PageCarrousel({ v, n }: { v: Carrousel; n: number }) {
  const page = v.pages[n - 2];
  const total = v.pages.length + 1;
  return (
    <Cadre rubrique={v.rubrique} pied={[v.pied[0], numero(n, total)]}>
      <Boite style={{ flexDirection: 'column', gap: 36 }}>
        <span style={{ fontFamily: 'Mono', fontSize: 34, color: C.bleu }}>{numero(n, total)}</span>
        <span style={{ fontSize: 68, fontWeight: 700, lineHeight: 1.1, color: C.texte, letterSpacing: -1.5, ...COUPE }}>{page.titre}</span>
        <Boite style={{ width: 120, height: 6, borderRadius: 3, backgroundImage: C.degrade }} />
        <span style={{ fontSize: 38, lineHeight: 1.45, color: C.doux, ...COUPE }}>{page.texte}</span>
      </Boite>
    </Cadre>
  );
}

// ---------- Les tips ----------

/** Taille d'une police à chasse fixe (0,6 em par signe) qui fait tenir la plus longue ligne dans `largeur`. */
const ajusteMono = (max: number, lignes: string[], largeur: number) =>
  Math.min(max, Math.floor(largeur / (Math.max(...lignes.map(l => l.length), 1) * 0.61)));

const TEINTES = { commentaire: '#7d7b95', texte: '#86efac', mot: '#c4a5ff', nombre: '#fbbf77', normal: '#f4f3fa' };
const JETONS = /(\/\/.*$)|("[^"]*"|'[^']*'|`[^`]*`)|\b(const|let|var|function|return|import|from|export|default|async|await|if|else|for|of|in|new|type|interface|extends|class|try|catch|throw|true|false|null|undefined)\b|\b(\d+(?:\.\d+)?)\b/g;

/** Découpe une ligne de code en morceaux colorés (commentaires, chaînes, mots-clés, nombres). */
function colorer(ligne: string): { t: string; c: string }[] {
  const out: { t: string; c: string }[] = [];
  let fin = 0;
  for (const m of ligne.matchAll(JETONS)) {
    if (m.index > fin) out.push({ t: ligne.slice(fin, m.index), c: TEINTES.normal });
    out.push({ t: m[0], c: m[1] ? TEINTES.commentaire : m[2] ? TEINTES.texte : m[3] ? TEINTES.mot : TEINTES.nombre });
    fin = m.index + m[0].length;
  }
  if (fin < ligne.length) out.push({ t: ligne.slice(fin), c: TEINTES.normal });
  return out;
}

const BlocCode = ({ code, taille }: { code: string[]; taille: number }) => (
  <Boite style={{ flexDirection: 'column', fontFamily: 'Mono', fontSize: taille }}>
    {code.map((l, i) => (
      <Boite key={i} style={{ height: Math.round(taille * 1.4), alignItems: 'center' }}>
        {colorer(l).map((m, j) => <span key={j} style={{ color: m.c, whiteSpace: 'pre' }}>{m.t}</span>)}
      </Boite>
    ))}
  </Boite>
);

function Code({ v }: { v: Extract<Visuel, { modele: 'code' }> }) {
  // le code grandit quand il est court, sans dépasser la place qui reste sous le titre
  const tailleCode = Math.min(ajusteMono(36, v.code, UTILE - 60), Math.floor(560 / (v.code.length * 1.4)));
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 26 }}>
        <Titre lignes={v.lignes} accent={v.accent} taille={ajuste(66, [...v.lignes, v.accent], UTILE)} interligne={1.08} espacement={-1.5} />
        {v.texte ? <span style={{ fontSize: 32, lineHeight: 1.3, color: C.doux, ...COUPE }}>{v.texte}</span> : null}
        <Boite style={{ flexDirection: 'column', borderRadius: 24, overflow: 'hidden', border: `2px solid ${C.codeBord}`, backgroundColor: C.code, boxShadow: '0 30px 80px rgba(139,92,246,0.3)' }}>
          <Boite style={{ alignItems: 'center', gap: 12, padding: '16px 24px', borderBottom: '2px solid #26263a' }}>
            <Pastille c="#ff5f57" taille={16} />
            <Pastille c="#febc2e" taille={16} />
            <Pastille c="#28c840" taille={16} />
            <span style={{ marginLeft: 'auto', fontFamily: 'Mono', fontSize: 20, color: '#9a98b0' }}>{v.langage}</span>
          </Boite>
          <Boite style={{ padding: '24px 30px' }}><BlocCode code={v.code} taille={tailleCode} /></Boite>
        </Boite>
      </Boite>
    </Cadre>
  );
}

function Comparatif({ v }: { v: Extract<Visuel, { modele: 'comparatif' }> }) {
  const [a, b] = v.cotes;
  const taille = ajuste(84, [`${a.titre} vs ${b.titre}`], UTILE);
  const lignes = Math.max(...v.cotes.map(c => c.code.length));
  const tailleCode = Math.min(ajusteMono(34, v.cotes.flatMap(c => c.code), UTILE - 108), Math.floor(165 / (lignes * 1.4)) + 8);
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 24 }}>
        <Boite style={{ fontSize: taille, fontWeight: 900, letterSpacing: -1, lineHeight: 1.05, color: C.texte, gap: Math.round(taille * 0.25) }}>
          <span>{a.titre}</span><Degrade>vs</Degrade><span>{b.titre}</span>
        </Boite>
        {v.cotes.map((c, i) => (
          <Boite key={i} style={{ flexDirection: 'column', gap: 16, backgroundColor: C.carte, border: `2px solid ${i ? C.magenta : C.violet}`, borderRadius: 24, padding: '22px 26px' }}>
            <Boite style={{ justifyContent: 'space-between', alignItems: 'center', gap: 20 }}>
              <span style={{ fontSize: ajuste(38, [c.titre], 360), fontWeight: 700, color: C.texte }}>{c.titre}</span>
              <span style={{ fontSize: ajuste(26, [c.sous], 470), color: C.doux }}>{c.sous}</span>
            </Boite>
            <Boite style={{ backgroundColor: C.code, borderRadius: 16, padding: '16px 24px' }}><BlocCode code={c.code} taille={tailleCode} /></Boite>
          </Boite>
        ))}
        <Boite style={{ justifyContent: 'center', border: `2px solid ${C.bord}`, borderRadius: 999, padding: '14px 30px' }}>
          <span style={{ fontSize: ajuste(30, [v.conseil], UTILE - 70), fontWeight: 700, color: C.texte }}>{v.conseil}</span>
        </Boite>
      </Boite>
    </Cadre>
  );
}

function AvantApres({ v }: { v: Extract<Visuel, { modele: 'avant-apres' }> }) {
  const tailleCode = ajusteMono(v.points.length > 3 ? 26 : 32, v.points.flatMap(p => [`- ${p.avant}`, `+ ${p.apres}`]), UTILE - 88);
  const ligne = (signe: string, t: string, c: string, fond: string, barre = false) => (
    <Boite style={{ backgroundColor: fond, borderRadius: 8, padding: '6px 16px', fontFamily: 'Mono', fontSize: tailleCode, color: c }}>
      <span style={{ whiteSpace: 'pre' }}>{`${signe} `}</span>
      <span style={{ whiteSpace: 'pre', ...(barre ? { textDecoration: 'line-through' } : {}) }}>{t}</span>
    </Boite>
  );
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 18 }}>
        <Titre lignes={[v.titre]} accent={v.accent} taille={ajuste(68, [v.titre, v.accent], UTILE)} interligne={1.05} espacement={-1.5} />
        {v.points.map((p, i) => (
          <Boite key={i} style={{ flexDirection: 'column', gap: 8, backgroundColor: C.carte, border: `2px solid ${C.bord}`, borderRadius: 20, padding: '16px 24px' }}>
            <span style={{ fontSize: ajuste(v.points.length > 3 ? 30 : 36, [`${i + 1}. ${p.titre}`], UTILE - 60), fontWeight: 700, color: C.texte }}>{`${i + 1}. ${p.titre}`}</span>
            {ligne('-', p.avant, C.moins.texte, C.moins.fond, true)}
            {ligne('+', p.apres, C.plus.texte, C.plus.fond)}
          </Boite>
        ))}
        {v.note ? <span style={{ fontSize: ajuste(28, [v.note], UTILE), color: C.doux }}>{v.note}</span> : null}
      </Boite>
    </Cadre>
  );
}

function ListePoints({ v }: { v: Extract<Visuel, { modele: 'liste' }> }) {
  const largeur = UTILE - 100;
  // moins de points, plus grands : la liste remplit l'image comme une affiche
  const grand = v.points.length <= 4;
  const t1 = ajuste(grand ? 48 : 40, v.points.map(p => p.titre), largeur), t2 = ajuste(grand ? 32 : 28, v.points.map(p => p.texte), largeur);
  return (
    <Cadre rubrique={v.rubrique} pied={v.pied}>
      <Boite style={{ flexDirection: 'column', gap: 48 }}>
        <Titre lignes={v.lignes} accent={v.accent} taille={ajuste(76, [...v.lignes, v.accent], UTILE)} interligne={1.06} espacement={-2} />
        <Boite style={{ flexDirection: 'column', gap: grand ? 44 : 30 }}>
          {v.points.map((p, i) => (
            <Boite key={i} style={{ gap: 32, alignItems: 'baseline' }}>
              <span style={{ width: 68, fontFamily: 'Mono', fontWeight: 700, fontSize: grand ? 46 : 38, color: C.magenta }}>{String(i + 1).padStart(2, '0')}</span>
              <Boite style={{ flexDirection: 'column', gap: 6, width: largeur }}>
                <span style={{ fontSize: t1, fontWeight: 700, color: C.texte }}>{p.titre}</span>
                <span style={{ fontSize: t2, color: C.doux }}>{p.texte}</span>
              </Boite>
            </Boite>
          ))}
        </Boite>
      </Boite>
    </Cadre>
  );
}

return { Carte, Schema, Capture, Couverture, PageCarrousel, Code, Comparatif, AvantApres, ListePoints };
}

// ---------- Rendu ----------

type Police = { name: string; data: Buffer; weight: 400 | 700 | 900; style: 'normal' };
let polices: Promise<Police[]> | undefined;

/** Les polices Geist, lues une seule fois (et relues si la première lecture a échoué). */
function chargerPolices(): Promise<Police[]> {
  polices ??= (async () => {
    const lire = (f: string) => readFile(join(process.cwd(), 'assets/polices', f));
    const [r, b, k, mr, mb] = await Promise.all(['Geist-Regular.ttf', 'Geist-Bold.ttf', 'Geist-Black.ttf', 'GeistMono-Regular.ttf', 'GeistMono-Bold.ttf'].map(lire));
    return [
      { name: 'Geist', data: r, weight: 400, style: 'normal' },
      { name: 'Geist', data: b, weight: 700, style: 'normal' },
      { name: 'Geist', data: k, weight: 900, style: 'normal' },
      { name: 'Mono', data: mr, weight: 400, style: 'normal' },
      { name: 'Mono', data: mb, weight: 700, style: 'normal' },
    ] satisfies Police[];
  })().catch((e: unknown) => { polices = undefined; throw e; });
  return polices;
}

async function png(el: ReactElement): Promise<Uint8Array> {
  const fonts = await chargerPolices();
  return new Uint8Array(await new ImageResponse(el, { width: L, height: H, fonts }).arrayBuffer());
}

async function imageCapture(nom: string): Promise<string> {
  // Le nom est déjà validé contre la bibliothèque ; on refuse quand même tout ce qui ressemble à un chemin.
  if (!/^[\w-]+$/.test(nom)) throw new Refus(`« capture » invalide : ${nom.slice(0, 40)}`);
  const data = await readFile(join(process.cwd(), DOSSIER_CAPTURES, `${nom}.png`));
  return `data:image/png;base64,${data.toString('base64')}`;
}

/** Fabrique l'image du visuel (validé) ; pour un carrousel, aussi le PDF : couverture puis une page par élément. */
export async function rendreVisuel(v: Visuel): Promise<{ png: Uint8Array; pdf?: Uint8Array }> {
  const K = charte(PALETTES[v.theme ?? 'nuit']);
  switch (v.modele) {
    case 'carte': return { png: await png(<K.Carte v={v} />) };
    case 'schema': return { png: await png(<K.Schema v={v} />) };
    case 'code': return { png: await png(<K.Code v={v} />) };
    case 'comparatif': return { png: await png(<K.Comparatif v={v} />) };
    case 'avant-apres': return { png: await png(<K.AvantApres v={v} />) };
    case 'liste': return { png: await png(<K.ListePoints v={v} />) };
    case 'capture': return { png: await png(<K.Capture v={v} image={await imageCapture(v.capture)} />) };
    case 'carrousel': {
      const images = [await png(<K.Couverture v={v} />)];
      for (let n = 2; n <= v.pages.length + 1; n++) images.push(await png(<K.PageCarrousel v={v} n={n} />));
      const doc = await PDFDocument.create();
      for (const image of images) {
        const p = await doc.embedPng(image);
        doc.addPage([L, H]).drawImage(p, { x: 0, y: 0, width: L, height: H });
      }
      return { png: images[0], pdf: await doc.save() };
    }
  }
}
