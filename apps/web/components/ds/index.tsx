'use client';
/**
 * Shared design system (docs/design-system.md): the root of a design-system screen, the theme choice, the phone table cards and the
 * empty / loading / error states. Components take already-translated text; no literal strings live here.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import './ds.css';
import { THEME_KEY } from './boot';

export { THEME_BOOT } from './boot';

export type Theme = 'system' | 'light' | 'dark';
const listeners = new Set<() => void>();
function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}
/** The theme chosen on this device (stored in localStorage; the inline script in app/layout.tsx applies it before first paint). */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    readTheme,
    () => 'system' as Theme,
  );
  const set = (t: Theme) => {
    try {
      if (t === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, t);
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    listeners.forEach((l) => l());
  };
  return [theme, set];
}


/**
 * Phone table cards. A data table (header row, no editable cells) becomes a stack of cards below 640 px: every cell gets the text of
 * its column header as `data-label` (shown before the value by ds.css) and the table keeps its semantics through explicit roles.
 * Tables with inputs in their rows (mark entry, roll call) and tables marked `data-ds="scroll"` keep their grid and scroll inside their
 * own box instead.
 */
function labelTables(root: HTMLElement) {
  for (const table of root.querySelectorAll<HTMLTableElement>('table')) {
    if (table.dataset.ds === 'scroll') continue;
    const head = table.tHead?.rows[0];
    if (!head || head.cells.length < 2) continue;
    const editable = table.tBodies[0]?.querySelector('input:not([type=checkbox]):not([type=hidden]):not([type=radio]), select, textarea');
    if (editable) {
      table.classList.remove('ds-cards');
      continue;
    }
    const labels: string[] = [];
    for (const th of head.cells) for (let i = 0; i < Math.max(1, th.colSpan); i++) labels.push((th.getAttribute('aria-label') || th.textContent || '').replace(/[↕▲▼↑↓⇅⇵]/g, '').trim());
    for (const body of [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])]) {
      for (const tr of body.rows) {
        let col = 0;
        for (const cell of tr.cells) {
          const l = cell.colSpan > 1 && cell.colSpan >= labels.length - 1 ? '' : labels[col] ?? '';
          if (cell.getAttribute('data-label') !== l) cell.setAttribute('data-label', l);
          col += Math.max(1, cell.colSpan);
        }
      }
    }
    if (!table.classList.contains('ds-cards')) table.classList.add('ds-cards');
  }
}

/** A box that scrolls sideways and holds nothing focusable cannot be scrolled with the keyboard: make the box itself focusable. */
const FOCUSABLE = 'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"]),summary';
function focusableScrollers(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>('pre, [class*="overflow-x-auto"], [class*="overflow-auto"], div:has(> table), section:has(> table)')) {
    const cs = getComputedStyle(el);
    const scrolls = /(auto|scroll)/.test(cs.overflowX + cs.overflowY) && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    if (scrolls && !el.querySelector(FOCUSABLE)) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    } else if (!scrolls && el.getAttribute('tabindex') === '0' && el.dataset.dsFocus === undefined) {
      el.removeAttribute('tabindex');
    }
  }
}

export function useTableCards(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let queued = false;
    const run = () => {
      queued = false;
      labelTables(root);
      focusableScrollers(root);
    };
    run();
    const onResize = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(run);
      }
    };
    window.addEventListener('resize', onResize);
    const mo = new MutationObserver(() => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(run);
      }
    });
    mo.observe(root, { childList: true, subtree: true, characterData: false });
    return () => {
      mo.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [ref]);
}

/** Root of a design-system screen: themed colours, focus rings, phone table cards. */
export function DsRoot({ product, className, children }: { product: 'crm' | 'erp' | 'admin' | 'designer' | 'records'; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useTableCards(ref);
  return (
    <div ref={ref} className={`ds ds-${product}${className ? ` ${className}` : ''}`} data-product={product}>
      {children}
    </div>
  );
}

/** Nothing to show yet: a short title, what to do next, and an optional action. */
export function EmptyState({ title, children, action, icon = '○' }: { title: ReactNode; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="ds-state">
      <span className="ds-state-icon" aria-hidden>
        {icon}
      </span>
      <p className="ds-state-title">{title}</p>
      {children && <div>{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Loading: announced politely; shows a spinner only after 300 ms so fast answers do not flash. */
export function LoadingState({ label }: { label: ReactNode }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-3 p-6 text-sm text-slate-600">
      {late && <span className="ds-spinner" aria-hidden />}
      <span>{label}</span>
    </div>
  );
}

/** Something failed: what happened, and a way out (retry, go back). */
export function ErrorState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="ds-state ds-state-error">
      <span className="ds-state-icon" aria-hidden>
        !
      </span>
      <p className="ds-state-title">{title}</p>
      {children && <div>{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Light / dark / system choice, as a radio group (used in the product switcher). */
export function ThemeChoice({ label, names }: { label: string; names: Record<Theme, string> }) {
  const [theme, setTheme] = useTheme();
  return (
    <fieldset className="px-2 py-1">
      <legend className="px-0 py-1 text-xs font-semibold text-slate-600">{label}</legend>
      <div className="flex gap-1" role="radiogroup" aria-label={label}>
        {(['system', 'light', 'dark'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={theme === t}
            onClick={() => setTheme(t)}
            className={`min-h-[44px] flex-1 rounded-md border px-2 text-xs font-medium md:min-h-[36px] ${theme === t ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {names[t]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
