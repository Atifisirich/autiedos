/**
 * API routes of the lesson planning specialty (docs/lesson-planning-specialty.md). Registered from the shared route
 * table (api/index.ts) with one call, so that file only gets an additive line. Prefixes: /planning/* for new
 * resources and /lesson-plans/:id/<sub> for things that hang off a plan (no clash with GET /lesson-plans/:id).
 */
import { z, type ZodTypeAny } from 'zod';
import * as S from '@autoed/shared';
import type { Ctx } from '../../core';
import { registerJob } from '../../jobs';
import { asSystem } from '../../db';
import * as pacing from './pacing';
import * as teach from './teach';
import * as materials from './materials';
import * as cover from './cover';
import * as review from './review';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (a: { ctx: Ctx; p: Record<string, string>; b: any; q: Record<string, string> }) => Promise<unknown>;
type Register = (method: string, path: string, handler: Handler, schema?: ZodTypeAny, opts?: { aiLimited?: boolean }) => unknown;

export function registerPlanningSpecialty(r: Register): void {
  // pacing engine and coverage forecast
  r('GET', '/planning/pacing', ({ ctx, q }) => pacing.pacingGuide(ctx, S.uuid.parse(q.section_id), S.uuid.parse(q.subject_id)));
  r('POST', '/planning/pacing/build', ({ ctx, b }) => pacing.rebuildGuide(ctx, b), S.pacingBuildSchema);
  r('GET', '/planning/pacing/overview', ({ ctx }) => pacing.pacingOverview(ctx));
  r('POST', '/planning/pacing/refresh', ({ ctx }) => pacing.refreshBranch(ctx));
  r('POST', '/planning/pacing/catch-up', ({ ctx, b }) => pacing.catchUp(ctx, b), S.catchUpRequestSchema, { aiLimited: true });
  // teach -> reflect -> adapt
  r('GET', '/planning/reflect/today', ({ ctx, q }) => teach.reflectToday(ctx, q.date));
  r('POST', '/planning/reflections', ({ ctx, b }) => teach.saveReflection(ctx, b), S.lessonReflectionSchema);
  r('GET', '/planning/reflections', ({ ctx, q }) => teach.reflectionHistory(ctx, S.uuid.parse(q.section_id), S.uuid.parse(q.subject_id)));
  r('GET', '/planning/class-profile', ({ ctx, q }) => teach.getClassProfile(ctx, S.uuid.parse(q.section_id), q.subject_id ? S.uuid.parse(q.subject_id) : null));
  r('POST', '/planning/class-profile', ({ ctx, b }) => teach.saveClassProfile(ctx, b), S.classProfileSaveSchema);
  r('POST', '/planning/generate', ({ ctx, b }) => teach.generatePlanV2(ctx, b), S.planV2RequestSchema, { aiLimited: true });
  // one plan: insights, materials, comments, quality, bank
  r('GET', '/lesson-plans/:id/insights', ({ ctx, p }) => teach.planInsights(ctx, S.uuid.parse(p.id)));
  r('GET', '/lesson-plans/:id/materials', ({ ctx, p }) => materials.listMaterials(ctx, S.uuid.parse(p.id)));
  r('POST', '/lesson-plans/:id/materials', ({ ctx, p, b }) => materials.generateMaterial(ctx, S.uuid.parse(p.id), b), S.materialRequestSchema, { aiLimited: true });
  r('GET', '/lesson-plans/:id/comments', ({ ctx, p }) => review.listComments(ctx, S.uuid.parse(p.id)));
  r('POST', '/lesson-plans/:id/comments', ({ ctx, p, b }) => review.addComment(ctx, S.uuid.parse(p.id), b), S.planCommentSchema);
  r('POST', '/planning/comments/:id/resolve', ({ ctx, p }) => review.resolveComment(ctx, S.uuid.parse(p.id)));
  r('POST', '/lesson-plans/:id/quality', ({ ctx, p, b }) => review.saveQualityScore(ctx, S.uuid.parse(p.id), b), S.qualityScoreSaveSchema);
  r('GET', '/lesson-plans/:id/bank-feedback', ({ ctx, p }) => review.bankFeedbackList(ctx, S.uuid.parse(p.id)));
  r('POST', '/lesson-plans/:id/bank-feedback', ({ ctx, p, b }) => review.bankFeedback(ctx, S.uuid.parse(p.id), b), S.bankFeedbackSchema);
  r('POST', '/lesson-plans/:id/share', ({ ctx, p, b }) => review.shareWithGroup(ctx, S.uuid.parse(p.id), b.share), z.object({ share: z.boolean() }));
  r('GET', '/planning/bank', ({ ctx, q }) => review.bankSearch(ctx, { q: q.q, scope: q.scope === 'group' ? 'group' : 'branch', subject: q.subject }));
  r('POST', '/planning/copy-forward', ({ ctx, b }) => review.copyForward(ctx, b), S.copyForwardSchema);
  r('GET', '/planning/curriculum-diff', ({ ctx, q }) => review.curriculumChanges(ctx, S.uuid.parse(q.from), S.uuid.parse(q.to)));
  r('GET', '/planning/dashboard', ({ ctx, q }) => review.coordinatorDashboard(ctx, { from: q.from, to: q.to }));
  r('GET', '/planning/policy', ({ ctx }) => review.getPolicy(ctx));
  r('POST', '/planning/policy', ({ ctx, b }) => review.savePolicy(ctx, b), S.planningPolicySchema.partial());
  // substitute-ready
  r('GET', '/planning/cover/mine', ({ ctx }) => cover.myCovers(ctx));
  r('GET', '/planning/cover/:id', ({ ctx, p }) => cover.coverView(ctx, S.uuid.parse(p.id)));
  r('POST', '/planning/cover/:id/delivered', ({ ctx, p, b }) => cover.coverDelivered(ctx, S.uuid.parse(p.id), b), S.coverDeliveredSchema);
}

// nightly jobs (scheduler.ts enqueues them per branch for orgs with the OS and the lesson planner on)
registerJob('pacing_refresh', (job) => asSystem(job.org_id, (c) => pacing.pacingRefreshSweep(c, String(job.branch_id), String(job.payload.date))));
registerJob('plan_review_sla', (job) => asSystem(job.org_id, (c) => review.reviewSlaSweep(c, String(job.branch_id), String(job.payload.date))));
