import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';
import { colorConfig, dsDarkVars, dsLightVars, lightVars } from './lib/ds/tokens';

// Colours are CSS variables (lib/ds/tokens.ts, docs/design-system.md): unchanged outside a design-system screen, the school teal and
// a dark theme inside one (`.ds` root: CRM, ERP, platform console, designer, records).
const DARK = ':root:has(.ds)';
export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: colorConfig,
      fontFamily: { sans: ['"Noto Sans"', '"Noto Sans Devanagari"', '"Noto Sans Telugu"', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({
        ':root': lightVars,
        [DARK]: dsLightVars,
        '@media (prefers-color-scheme: dark)': { [`${DARK}:not([data-theme="light"])`]: { ...dsDarkVars, colorScheme: 'dark' } },
        [`${DARK}[data-theme="dark"]`]: { ...dsDarkVars, colorScheme: 'dark' },
        // Chrome that stays dark in both themes (the CRM sidebar, toasts): keeps the light values so white text stays white.
        '.ds-fixed': { ...lightVars, ...dsLightVars, colorScheme: 'light' },
      });
    }),
  ],
} satisfies Config;
