import { contrastRatio, normaliseHex, type Branding } from '@autoed/shared/erp-portal';

/** Pure colour and type tokens of the app (no React Native import, so the unit tests can run them). */
export type Scheme = 'light' | 'dark';
export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'none';

export interface Palette {
  scheme: Scheme;
  bg: string; surface: string; surfaceAlt: string; border: string;
  text: string; sub: string; muted: string;
  good: string; bad: string; warn: string; info: string;
  bannerBg: Record<Exclude<Tone, 'none'>, string>;
  /** The school's colour as filled buttons and the header use it, and the text colour on it. */
  primary: string; onPrimary: string;
  /** The school's colour as text or an outline on `surface`: adjusted until it reads (4.5:1). */
  brandText: string;
  /** A faint tint of the school's colour for selected rows and pills. */
  brandSoft: string;
}

const hexToRgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const rgbToHex = (c: readonly number[]): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** Mixes `a` toward `b` by `t` (0 = a, 1 = b). */
export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(normaliseHex(a, '#000000'));
  const y = hexToRgb(normaliseHex(b, '#000000'));
  return rgbToHex(x.map((v, i) => v + (y[i]! - v) * t));
}

/** `colour` moved toward black or white (whichever the background is not) until it reaches `min` contrast on `bg`. */
export function readableOn(colour: string, bg: string, min = 4.5): string {
  const c = normaliseHex(colour, '#1d4ed8');
  if (contrastRatio(c, bg) >= min) return c;
  const toward = contrastRatio('#000000', bg) > contrastRatio('#ffffff', bg) ? '#000000' : '#ffffff';
  for (let t = 0.1; t <= 1; t += 0.1) {
    const m = mix(c, toward, t);
    if (contrastRatio(m, bg) >= min) return m;
  }
  return toward;
}

const LIGHT = {
  bg: '#f4f6fa', surface: '#ffffff', surfaceAlt: '#f1f5f9', border: '#e2e8f0', text: '#0f172a', sub: '#475569', muted: '#64748b',
  good: '#15803d', bad: '#b91c1c', warn: '#b45309', info: '#0369a1',
  bannerBg: { good: '#dcfce7', bad: '#fee2e2', warn: '#fef3c7', info: '#e0f2fe' },
};
const DARK = {
  bg: '#0b1120', surface: '#151c2c', surfaceAlt: '#1c2538', border: '#273248', text: '#f1f5f9', sub: '#cbd5e1', muted: '#94a3b8',
  good: '#4ade80', bad: '#fca5a5', warn: '#fcd34d', info: '#7dd3fc',
  bannerBg: { good: '#12301d', bad: '#3b1517', warn: '#382a0c', info: '#0c2a3e' },
};

export function palette(scheme: Scheme, brand: Pick<Branding, 'primary' | 'onPrimary'>): Palette {
  const base = scheme === 'dark' ? DARK : LIGHT;
  return {
    scheme, ...base,
    primary: brand.primary, onPrimary: brand.onPrimary,
    brandText: readableOn(brand.primary, base.surface),
    brandSoft: mix(brand.primary, base.surface, scheme === 'dark' ? 0.78 : 0.88),
  };
}

export const toneColour = (p: Palette, tone: Tone): string => (tone === 'none' ? p.sub : p[tone]);

/** Type scale: body text is 17 so it reads at arm's length; nothing smaller than 14. The OS font size setting scales all of it. */
export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '800' as const },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '800' as const },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700' as const },
  body: { fontSize: 17, lineHeight: 24, fontWeight: '400' as const },
  small: { fontSize: 15, lineHeight: 21, fontWeight: '400' as const },
  caption: { fontSize: 14, lineHeight: 19, fontWeight: '600' as const },
};
/** Smallest touch target (Android 48 dp, Apple 44 pt). */
export const TAP = 48;
