/**
 * Design tokens of the shared design system (docs/design-system.md).
 *
 * Every Tailwind colour the product screens use (slate, white, brand and the status hues) is a CSS variable holding "r g b", so one
 * class name (`bg-white`, `text-slate-600`, `border-teal-700`) follows the theme:
 *   - outside a design-system screen (the OS, the landing page) the variables hold Tailwind's own values: nothing changes there;
 *   - on a design-system screen (`.ds` root: CRM, ERP, platform console, designer, records) `brand` is the calm school teal and,
 *     with a dark preference (system setting, or the theme chosen in the product switcher), every ramp switches to its dark twin.
 * The dark ramps are built so that a pair that meets WCAG AA in light (text-slate-600 on white, white on brand-600, red-800 on
 * red-50) still meets it in dark.
 */
import colors from 'tailwindcss/colors';

type Ramp = Record<string, string>;
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const;

/** The design-system brand: a deep, calm teal. brand-600 and darker carry white text at 5:1 or better. */
export const SCHOOL_TEAL: Ramp = {
  50: '#effaf8', 100: '#d5f1ec', 200: '#ade2d9', 300: '#7accbf', 400: '#3fae9f', 500: '#1a8f82',
  600: '#0f766e', 700: '#0c5f59', 800: '#0d4c48', 900: '#0e3f3c', 950: '#042624',
};
/** The OS brand (unchanged). */
const OS_BRAND: Ramp = { ...colors.blue, 50: '#eff6ff', 100: '#dbeafe', 500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8', 900: '#1e3a8a' };

const HUES = ['red', 'rose', 'amber', 'yellow', 'orange', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'pink'] as const;
export const PALETTES: Record<string, Ramp> = {
  slate: colors.slate,
  gray: colors.gray,
  brand: OS_BRAND,
  ...Object.fromEntries(HUES.map((h) => [h, colors[h] as Ramp])),
};

/** Dark surfaces. */
export const DARK = { page: '#0b1120', surface: '#111a2b' };
const DARK_NEUTRAL: Ramp = {
  50: DARK.page, 100: '#172033', 200: '#263248', 300: '#3a4760', 400: '#8391a8', 500: '#9aa7bb',
  600: '#b4bfcf', 700: '#ccd5e1', 800: '#e2e8f0', 900: '#f1f5f9', 950: '#f8fafc',
};

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgb = (h: string) => hex(h).join(' ');
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [hex(a), hex(b)];
  return '#' + x.map((v, i) => Math.round(v * t + y[i]! * (1 - t)).toString(16).padStart(2, '0')).join('');
};
/** Dark twin of a hue: tinted dark fills for 50-200, light tints for text shades 600-950. */
function darkRamp(p: Ramp): Ramp {
  return {
    50: mix(p['900']!, DARK.surface, 0.3), 100: mix(p['900']!, DARK.surface, 0.5), 200: mix(p['800']!, DARK.surface, 0.65), 300: p['700']!, 400: p['500']!,
    500: p['400']!, 600: p['400']!, 700: p['300']!, 800: p['200']!, 900: p['100']!, 950: p['50']!,
  };
}

const varsOf = (name: string, ramp: Ramp) => Object.fromEntries(SHADES.map((s) => [`--c-${name}-${s}`, rgb(ramp[s]!)]));

/** Tailwind colour config: every shade reads its variable. */
export const colorConfig = Object.fromEntries([
  ...Object.keys(PALETTES).map((name) => [name, Object.fromEntries(SHADES.map((s) => [s, `rgb(var(--c-${name}-${s}) / <alpha-value>)`]))]),
  ['white', 'rgb(var(--c-white) / <alpha-value>)'],
]);

/** :root values: Tailwind's own colours (and the OS blue brand). */
export const lightVars: Record<string, string> = Object.assign({ '--c-white': '255 255 255' }, ...Object.entries(PALETTES).map(([n, r]) => varsOf(n, r)));
/** A design-system screen in light: the school teal brand. */
export const dsLightVars: Record<string, string> = varsOf('brand', SCHOOL_TEAL);
/** A design-system screen in dark. */
export const dsDarkVars: Record<string, string> = Object.assign(
  { '--c-white': rgb(DARK.surface) },
  varsOf('slate', DARK_NEUTRAL),
  varsOf('gray', DARK_NEUTRAL),
  varsOf('brand', darkRamp(SCHOOL_TEAL)),
  ...HUES.map((h) => varsOf(h, darkRamp(colors[h] as Ramp))),
);
