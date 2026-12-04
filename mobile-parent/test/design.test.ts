import { describe, expect, it } from 'vitest';
import { contrastRatio, resolveBranding, type Circular, type Post } from '@autoed/shared/erp-portal';
import { mix, palette, readableOn } from '../src/lib/theme';
import { circularsForHome, currentPeriod, hhmm, homeworkForHome, isoWeekday, istClock, logoFromBranding } from '../src/lib/home';
import { APP_STRINGS, appLookup } from '../src/lib/strings';

describe('theme', () => {
  it('keeps the school colour readable as text in light and dark mode', () => {
    for (const primary of ['#1d4ed8', '#0f766e', '#facc15', '#7c3aed', '#111827']) {
      const brand = resolveBranding({ name: 'S', branding: { primary } });
      for (const scheme of ['light', 'dark'] as const) {
        const p = palette(scheme, brand);
        expect(contrastRatio(p.brandText, p.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.text, p.bg)).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(p.sub, p.surface)).toBeGreaterThanOrEqual(4.5);
        for (const t of ['good', 'bad', 'warn', 'info'] as const) expect(contrastRatio(p[t], p.bannerBg[t])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.primary, p.onPrimary)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it('mixes and adjusts colours', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(readableOn('#1d4ed8', '#ffffff')).toBe('#1d4ed8');
    expect(contrastRatio(readableOn('#1d4ed8', '#151c2c'), '#151c2c')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('home helpers', () => {
  it('weekday, clock and bell times', () => {
    expect(isoWeekday('2026-12-07')).toBe(1);
    expect(isoWeekday('2026-12-06')).toBe(7);
    expect(istClock(new Date('2026-12-04T03:30:00Z'))).toBe('09:00');
    expect(hhmm('09:05:00')).toBe('09:05');
    const rows = [{ seq: 1, label: 'P1', start: '09:00:00', subject: 'Maths' }, { seq: 2, label: 'P2', start: '09:45:00', subject: null }, { seq: 3, label: 'P3', start: null, subject: 'Art' }];
    expect(currentPeriod(rows, '08:59')).toBeNull();
    expect(currentPeriod(rows, '09:00')).toBe(1);
    expect(currentPeriod(rows, '10:30')).toBe(2);
  });
  it('lists open homework by due date before other posts', () => {
    const post = (id: string, type: string, due: string | null): Post => ({ id, type, title: id, body: null, due_date: due, published_at: null, subject_id: null, student_id: null, allow_submission: true, max_marks: null });
    const posts = [post('note', 'note', null), post('later', 'homework', '2026-12-20'), post('done', 'homework', '2026-12-05'), post('soon', 'homework', '2026-12-05'), post('past', 'homework', '2026-12-01')];
    const subs = { done: { post_id: 'done', body: null, submitted_at: '', late: false, marks: null, feedback: null } };
    const r = homeworkForHome(posts, subs, '2026-12-04');
    expect(r.items.map((i) => i.post.id)).toEqual(['soon', 'later', 'note']);
    expect(r.items[0]).toMatchObject({ dueSoon: true, submitted: false });
    expect(r.dueSoon).toBe(1);
  });
  it('puts unread and to-acknowledge circulars first', () => {
    const c = (id: string, created: string, read: boolean, ack = false, acked = false): Circular => ({ id, title: id, body: null, requires_ack: ack, status: 'sent', read_at: read ? created : null, ack_at: acked ? created : null, created_at: created });
    const r = circularsForHome([c('old-read', '2026-11-01', true), c('new-read', '2026-12-01', true), c('unread', '2026-10-01', false), c('ack', '2026-09-01', true, true)]);
    expect(r.items.map((x) => x.id)).toEqual(['unread', 'ack', 'new-read']);
    expect(r.unread).toBe(1);
  });
  it('takes only an https logo from the branding settings', () => {
    expect(logoFromBranding({ logo_url: 'https://cdn.example.org/logo.png' })).toBe('https://cdn.example.org/logo.png');
    expect(logoFromBranding({ logo: 'http://insecure/logo.png' })).toBeNull();
    expect(logoFromBranding({ logo: 'javascript:alert(1)' })).toBeNull();
    expect(logoFromBranding(null)).toBeNull();
  });
});

describe('app strings', () => {
  it('every entry has all languages with the same placeholders, and unknown keys fall back to the shared catalogue', () => {
    const ph = (x: string) => (x.match(/\{\w+\}/g) ?? []).sort().join();
    for (const [k, e] of Object.entries(APP_STRINGS)) {
      for (const l of ['en', 'hi', 'te'] as const) {
        expect(e[l].trim(), `${k} ${l}`).not.toBe('');
        expect(ph(e[l]), `${k} ${l}`).toBe(ph(e.en));
      }
    }
    expect(appLookup('en', 'app.payNow', { amount: '₹10' })).toBe('Pay ₹10 now');
    expect(appLookup('te', 'nav.fees')).toBe('ఫీజులు');
  });
});
