# Shared design system (CRM, ERP, platform console, designer, records)

One look for the school-facing products: a calm, professional teal on quiet greys, light and dark, usable on a 390 px phone and with a
keyboard or screen reader. The OS screens (`/os`) are not part of it yet and are unchanged: every rule below is scoped to a design-system
screen.

| Piece | Where |
| --- | --- |
| Colour tokens (light and dark ramps) | `apps/web/lib/ds/tokens.ts`, wired into Tailwind by `apps/web/tailwind.config.ts` |
| Type scale, spacing, radius, shadows, component classes | `apps/web/components/ds/ds.css` |
| React parts: `DsRoot`, `EmptyState`, `LoadingState`, `ErrorState`, `ThemeChoice`, `useTheme` | `apps/web/components/ds/index.tsx` |
| Theme applied before first paint | `apps/web/components/ds/boot.ts`, inline script in `apps/web/app/layout.tsx` |
| Product switcher (with the appearance choice) | `apps/web/components/shell/product-switcher.tsx` |
| Audit script (axe-core + phone checks) | `apps/web/e2e/a11y.mjs` |
| Before / after screenshots | `docs/design/before`, `docs/design/after` |

## Opting in

A screen is a design-system screen when it renders inside `DsRoot` (a `div.ds`). The product layouts do this:
`app/crm/layout.tsx`, `app/erp/(staff)/layout.tsx`, `app/erp/login/page.tsx`, `app/admin/layout.tsx`, `app/designer/layout.tsx`,
`components/records/root.tsx`. The ERP family portal (`/erp/(portal)`) keeps its own school-branded look.

## Colour

Every Tailwind colour the product screens use (`slate`, `gray`, `white`, `brand` and the status hues `red rose amber yellow orange green
emerald teal cyan sky blue indigo violet purple pink`) is a CSS variable holding `r g b`, so a class such as `bg-white`, `text-slate-600` or
`border-teal-700` follows the theme without code changes, and opacity modifiers (`bg-black/40`, `bg-white/95`) keep working.

* Outside a design-system screen the variables hold Tailwind's own values (and the OS blue `brand`): nothing changes for the OS.
* Inside one, `brand` is the school teal (`brand-600` `#0f766e`, white text 5.5:1) and the dark ramps apply when the person prefers dark
  (system setting, or the appearance chosen in the product switcher, stored per device in `localStorage.ds_theme`).
* Dark ramps: neutrals are a separate dark ramp (page `#0b1120`, surface `#111a2b` for `bg-white`); hues use tinted dark fills for
  50-200 and light tints for the text shades 600-950. A pair that passes WCAG AA in light (text-slate-600 on white, white on brand-600,
  red-800 on red-50) passes in dark too; `SCHEME=dark node apps/web/e2e/a11y.mjs` checks it.
* Semantic aliases for new code: `--ds-page`, `--ds-surface`, `--ds-ink`, `--ds-ink-muted`, `--ds-line`, `--ds-brand`, `--ds-brand-strong`,
  `--ds-brand-soft`, `--ds-on-brand`, `--ds-focus`.
* Chrome that stays dark in both themes (the CRM sidebar) carries `ds-fixed`, which keeps the light values so its white text stays white.
* A colour from data (a school's brand colour) is not themed: give its text an explicit colour (`style={{ color: '#fff' }}`).

Rules: body text uses slate-700 or darker on white (slate-600 for secondary text, never slate-400 for text); status is never colour only
(the badge text is always there).

## Type, spacing, shape

| Token | Value | Use |
| --- | --- | --- |
| `--ds-text-xs` / `sm` / `base` / `lg` / `xl` / `2xl` | 12 / 14 / 16 / 18 / 20 / 24 px (rem) | labels, body, page titles (`.ds-h1` is xl on phones, 2xl from md) |
| `--ds-space-1 .. 8` | 4 px grid (4, 8, 12, 16, 20, 24, 32) | padding and gaps |
| `--ds-radius-sm` / `--ds-radius` / `--ds-radius-lg` | 6 / 8 / 12 px | chips, controls, cards |
| `--ds-tap` | 44 px | minimum touch target on phones and touch screens |

Fonts: Noto Sans (+ Devanagari, Telugu) from the root layout, so Hindi and Telugu screens keep the same rhythm.

## Components

| Class / component | What |
| --- | --- |
| `.ds-btn`, `.ds-btn-primary`, `.ds-btn-danger`, `.ds-btn-ghost`, `.ds-btn-sm` | buttons (and button-like links); 40 px on desktop, 44 px on phones |
| `.ds-label`, `.ds-input`, `.ds-hint`, `.ds-field-error` | form fields; 16 px text on phones so iOS does not zoom; `aria-invalid` turns the border red |
| `.ds-card`, `.ds-badge`, `.ds-h1/2/3`, `.ds-muted` | surfaces and type |
| `EmptyState` / `.ds-state` (`.ds-state-plain` inside a card) | what the screen is for and the first action |
| `LoadingState` / `.ds-spinner`, `.ds-skeleton` | polite live region; the spinner shows only after 300 ms |
| `ErrorState` / `.ds-state-error` | `role="alert"`, what happened and a way out |
| `.ds-skip` | "skip to the page" link, first in every product frame |
| `ThemeChoice` | automatic / light / dark as a radio group (in the product switcher; a single button where there is no platform session) |

The products keep their own small kits (`components/crm/ui.tsx`, `components/erp/ui.tsx`, `app/admin/_lib/ui.tsx`, `components/ui.tsx`);
their empty, loading and error parts now render the shared states, and their colours come from the tokens.

## Tables on phones

`DsRoot` watches its subtree and, for every data table (a header row, no editable inputs in the body), copies each column header into
the cells' `data-label` and adds `ds-cards`. Below 640 px such a table becomes a stack of cards (label left, value right, the first cell
bold); above it is a normal table. Tables with inputs in their rows (mark entry, roll call, bulk edit) and tables marked
`data-ds="scroll"` keep their grid and scroll inside their own box instead; any box that scrolls sideways and holds nothing focusable
gets `tabindex="0"` so a keyboard can scroll it. The page itself never scrolls sideways.

## Accessibility rules every screen keeps

* Visible focus: a 2 px teal ring on `:focus-visible` everywhere (`.ds :focus-visible`).
* Keyboard: every product frame has a skip link and a focusable `main`; closed phone drawers (CRM, ERP) are `inert`, so Tab never lands
  on hidden links; Escape closes menus, drawers and dialogs.
* Dialogs and menus: native `<dialog>` (CRM) or `role="dialog"` + `aria-modal` (ERP search); the product switcher is a disclosure
  (`aria-expanded`, `aria-controls`) over a labelled `nav`.
* Labels: every input has a label, `aria-label` or `title`; toggle links use `aria-current`, not `aria-pressed`.
* Contrast: WCAG AA in both themes; links in running text are underlined.
* Targets: 24 px everywhere (WCAG 2.5.8), 44 px on phones and touch screens (2.5.5), links inside running text exempt.
* Reduced motion: animations and transitions are cut to nothing under `prefers-reduced-motion: reduce`.

## Checking

```bash
# the stack of docs/staging.md on one database, ERP Data API, web app with AUTH_PROVIDER=dev and ERP_AUTH_PROVIDER=dev
BASE_URL=http://localhost:3000 node apps/web/e2e/a11y.mjs                 # light, 390 and 1280 px, every product
BASE_URL=http://localhost:3000 SCHEME=dark node apps/web/e2e/a11y.mjs     # dark
PRODUCTS=crm,erp WIDTHS=390 LIST_SMALL=1 SHOTS=/tmp/shots node apps/web/e2e/a11y.mjs   # one slice, with the small targets and screenshots
```

The script fails on any serious or critical axe finding (WCAG 2.0/2.1/2.2 A and AA), sideways page scrolling, page errors and 5xx; with
`STRICT=1` also on minor findings and tap targets under 44 px.

## Results (2026-12-04, scratch database `a11y`, demo logins)

axe-core 4.10.2, WCAG 2.0/2.1/2.2 A + AA, every reachable screen at 390 and 1280 px. "Rules" counts a failing rule once per screen and
width; "elements" counts the elements it flagged.

| Product | Screens (x2 widths) | Before: rules / elements | After, light | After, dark | Sideways page scroll before -> after |
| --- | --- | --- | --- | --- | --- |
| CRM | 32 | 10 / 56 (aria-allowed-attr on filter chips, scrollable regions without keyboard access, 24 px targets) | 0 / 0 | 0 / 0 | 0 -> 0 |
| ERP | 51 | 9 / 18 (24 px targets, links told apart by colour only, scrollable regions) | 0 / 0 | 0 / 0 | 0 -> 0 |
| Platform console | 6 | 0 / 0 | 0 / 0 | 0 / 0 | 1 (plans, 781 px) -> 0 |
| Designer | 3 (tabs) | 0 / 0 | 0 / 0 | 0 / 0 | 0 -> 0 |
| Records | 7 | 4 / 12 (contrast of grey text) | 0 / 0 | 0 / 0 | 0 -> 0 |

Tap targets under 44 px at 390 px after the change: none in CRM, console, designer and records; in the ERP the remaining ones are on the
role home dashboard (`/erp`, owned by another stream) and short inline links. Before the change the CRM and ERP phone drawers were
off screen but still in the tab order; they are now `inert` while closed.

Screenshots: `docs/design/before/<product>-<screen>-<width>.jpg` and `docs/design/after/` (plus `-dark` variants), taken by
`SHOTS=... node apps/web/e2e/a11y.mjs`. The ERP and console dev sign-ins are off in a production build, so those two were checked on
`next dev`; CRM, designer and records on `next build && next start`.
