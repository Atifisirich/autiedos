/**
 * Role-based home (docs/role-homes.md): which personas a staff member has and which cards their home shows.
 * Pure rules shared by the OS API (GET /home) and the web screen, so a card appears only when
 *  1. the person's role gives the persona (same rank rules as the OS dashboards, PRD 8.1),
 *  2. the org has the product the card's data comes from (OS, CRM or ERP subscription AND the person was given it),
 *  3. the OS module is switched on for the branch, and
 *  4. the person holds the permission the card's drill-down needs.
 * The server still checks every permission when the data is read; this only decides what to ask for.
 */
import type { Action, ModuleKey, PermissionModule } from './modules';

export const HOME_PERSONAS = ['principal', 'coordinator', 'hod', 'teacher', 'staff'] as const;
export type HomePersona = (typeof HOME_PERSONAS)[number];

export const HOME_CARDS = [
  // principal / management
  'attendance_by_branch',
  'substitutions_today',
  'approvals',
  'plan_alerts',
  'fees_due',
  'admissions',
  // teacher
  'my_periods',
  'my_substitutions',
  'plan_of_day',
  'reflections',
  'marks_to_enter',
  // coordinator / HOD
  'plan_reviews',
  'pacing_by_subject',
] as const;
export type HomeCard = (typeof HOME_CARDS)[number];
export type HomeProduct = 'os' | 'crm' | 'erp';

export interface HomeCardDef {
  personas: readonly HomePersona[];
  product: HomeProduct;
  /** OS module flags (any one switched on is enough); none for CRM / ERP cards */
  modules?: readonly ModuleKey[];
  /** OS permission (any one at the rank is enough); CRM / ERP cards are checked by their own server */
  perms?: readonly [PermissionModule, Action, number][];
}

export const HOME_CARD_DEFS: Record<HomeCard, HomeCardDef> = {
  attendance_by_branch: { personas: ['principal'], product: 'os', modules: ['staff_attendance', 'student_attendance'], perms: [['staff_attendance', 'view', 3], ['student_attendance', 'view', 3]] },
  substitutions_today: { personas: ['principal', 'coordinator'], product: 'os', modules: ['substitution'], perms: [['substitution', 'view', 3]] },
  approvals: { personas: ['principal', 'coordinator', 'hod', 'staff'], product: 'os', modules: ['approvals'], perms: [['approvals', 'view', 1]] },
  plan_alerts: { personas: ['principal'], product: 'os', modules: ['lesson_planner'], perms: [['lesson_planner', 'view', 3], ['syllabus_coverage', 'view', 3]] },
  fees_due: { personas: ['principal'], product: 'erp' },
  admissions: { personas: ['principal'], product: 'crm' },
  my_periods: { personas: ['teacher'], product: 'os', modules: ['timetable'] },
  my_substitutions: { personas: ['teacher'], product: 'os', modules: ['substitution'] },
  plan_of_day: { personas: ['teacher'], product: 'os', modules: ['lesson_planner'], perms: [['lesson_planner', 'view', 1]] },
  reflections: { personas: ['teacher'], product: 'os', modules: ['lesson_planner'], perms: [['lesson_planner', 'view', 1]] },
  marks_to_enter: { personas: ['teacher'], product: 'erp' },
  plan_reviews: { personas: ['coordinator', 'hod'], product: 'os', modules: ['lesson_planner'], perms: [['lesson_planner', 'approve', 2]] },
  pacing_by_subject: { personas: ['coordinator', 'hod'], product: 'os', modules: ['lesson_planner'], perms: [['lesson_planner', 'view', 2], ['syllabus_coverage', 'view', 2]] },
};

export interface HomeInput {
  /** highest scope rank the person holds for module.action (1 own .. 6 group, 0 none) */
  rank: (module: PermissionModule, action: Action) => number;
  isTeaching: boolean;
  /** products the org has AND the person was given */
  products: readonly string[];
  /** module flag of the active branch (missing flag = on) */
  moduleOn: (module: ModuleKey) => boolean;
}

/** Personas, widest first. Same thresholds as the OS dashboards (packages/server/src/services/reports.ts). */
export function homePersonas(i: Pick<HomeInput, 'rank' | 'isTeaching'>): HomePersona[] {
  const out: HomePersona[] = [];
  const group = i.rank('reports', 'view') >= 6;
  if (group || (i.rank('staff_attendance', 'view') >= 5 && i.rank('approvals', 'approve') >= 5)) out.push('principal');
  const plan = i.rank('lesson_planner', 'approve');
  if (plan >= 4) out.push('coordinator');
  else if (plan === 3) out.push('hod');
  if (i.isTeaching) out.push('teacher');
  if (!out.length) out.push('staff');
  return out;
}

export function cardAllowed(card: HomeCard, i: HomeInput, personas: readonly HomePersona[]): boolean {
  const d = HOME_CARD_DEFS[card];
  if (!d.personas.some((p) => personas.includes(p))) return false;
  if (!i.products.includes(d.product)) return false;
  // OS cards need the OS itself; CRM / ERP cards do not (their own server decides the rest)
  if (d.modules && !d.modules.some((m) => i.moduleOn(m))) return false;
  if (d.perms && !d.perms.some(([m, a, min]) => i.rank(m, a) >= min)) return false;
  return true;
}

/** The personas and the cards of one person's home, in display order (management first, then teaching). */
export function homeLayout(i: HomeInput): { personas: HomePersona[]; cards: HomeCard[] } {
  const personas = homePersonas(i);
  return { personas, cards: HOME_CARDS.filter((c) => cardAllowed(c, i, personas)) };
}

/** Pacing rows grouped by subject for the coordinator / HOD card: worst subject first. */
export function pacingBySubject(rows: readonly { subject: string; status: string; days_behind?: number | null }[]) {
  const by = new Map<string, { subject: string; on_track: number; at_risk: number; critical: number; worst_days_behind: number }>();
  for (const r of rows) {
    const s = by.get(r.subject) ?? { subject: r.subject, on_track: 0, at_risk: 0, critical: 0, worst_days_behind: 0 };
    if (r.status === 'critical') s.critical++;
    else if (r.status === 'at_risk') s.at_risk++;
    else s.on_track++;
    s.worst_days_behind = Math.max(s.worst_days_behind, Number(r.days_behind ?? 0) || 0);
    by.set(r.subject, s);
  }
  return [...by.values()].sort((a, b) => b.critical - a.critical || b.at_risk - a.at_risk || b.worst_days_behind - a.worst_days_behind || a.subject.localeCompare(b.subject));
}

/** Admissions funnel steps from the CRM report KPIs (GET /api/crm/reports), with the share of enquiries reaching each step. */
export const FUNNEL_STEPS = ['enquiries', 'contacted', 'visited', 'applied', 'admitted'] as const;
export function funnel(kpis: Partial<Record<(typeof FUNNEL_STEPS)[number], number>> | null | undefined) {
  const top = Number(kpis?.enquiries ?? 0);
  return FUNNEL_STEPS.map((k) => {
    const n = Number(kpis?.[k] ?? 0);
    return { key: k, n, pct: top ? Math.round((n / top) * 100) : 0 };
  });
}
