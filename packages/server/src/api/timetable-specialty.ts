/**
 * Routes of the timetable specialty (docs/timetable-specialty.md), registered into the shared route table by
 * api/index.ts (one call, so the route table itself stays a list of one-liners).
 */
import type { ZodTypeAny } from 'zod';
import * as S from '@autoed/shared';
import type { Ctx } from '../core';
import { grid } from '../services/timetable';
import * as tts from '../services/timetable-specialty';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Handler = (a: { ctx: Ctx; p: Record<string, string>; b: any; q: Record<string, string> }) => Promise<unknown>;
type PublicHandler = (a: { p: Record<string, string>; b: any; q: Record<string, string> }) => Promise<unknown>;
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface Registrar {
  r: (method: string, path: string, handler: Handler, schema?: ZodTypeAny) => void;
  pub: (method: string, path: string, handler: PublicHandler) => void;
}

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function registerTimetableSpecialty({ r, pub }: Registrar) {
  r('GET', '/timetable/settings', ({ ctx }) => tts.settingsView(ctx));
  r('PUT', '/timetable/settings', ({ ctx, b }) => tts.saveSettings(ctx, b), S.timetableSettingsSchema);
  r('GET', '/timetable/blocks', ({ ctx }) => tts.listBlocks(ctx));
  r('POST', '/timetable/blocks', ({ ctx, b }) => tts.saveBlock(ctx, b), S.blockSaveSchema);
  r('POST', '/timetable/blocks/:id/delete', ({ ctx, p }) => tts.deleteBlock(ctx, p.id!));
  r('POST', '/timetable/options', ({ ctx, b }) => tts.startOptions(ctx, b), S.optionsGenerateSchema);
  r('GET', '/timetable/options', ({ ctx, q }) => tts.listOptions(ctx, q.group));
  r('POST', '/timetable/options/:id/choose', ({ ctx, p }) => tts.chooseOption(ctx, p.id!));
  r('GET', '/timetable/versions/:id/quality', ({ ctx, p }) => tts.versionQuality(ctx, p.id!));
  r('GET', '/timetable/versions/:id/preview-move', ({ ctx, p, q }) => tts.previewMove(ctx, p.id!, q.entry_id ?? '', Number(q.day), Number(q.period_seq)));
  r('GET', '/timetable/diff', ({ ctx, q }) => tts.diffVersions(ctx, q.a ?? '', q.b ?? ''));
  r('POST', '/timetable/what-if', ({ ctx, b }) => tts.whatIf(ctx, b), S.whatIfSchema);
  r('GET', '/timetable/scenarios', ({ ctx }) => tts.listScenarios(ctx));
  r('GET', '/timetable/scenarios/:id', ({ ctx, p }) => tts.getScenario(ctx, p.id!));
  r('POST', '/timetable/scenarios/:id/delete', ({ ctx, p }) => tts.deleteScenario(ctx, p.id!));
  r('GET', '/timetable/analytics', ({ ctx, q }) => tts.analytics(ctx, q.version_id));
  r('GET', '/timetable/ics-link', ({ ctx, q }) => tts.icsLink(ctx, q.by ?? 'section', q.id ?? ''));
  r('GET', '/timetable/export.csv', async ({ ctx, q }) => {
    const by = (['section', 'teacher', 'room'].includes(q.by ?? '') ? q.by : 'section') as 'section';
    const g = (await grid(ctx, { version_id: q.version_id, by, id: q.id ?? '' })) as Parameters<typeof tts.gridCsv>[0] & { version?: unknown };
    const days = [...new Set([1, 2, 3, 4, 5, 6, ...g.entries.map((e) => e.day)])].sort();
    const csv = tts.gridCsv(g, by, DAY_NAMES, days, q.audience === 'parent');
    return { status: 200, binary: { buffer: Buffer.from(`﻿${csv}`, 'utf8'), filename: `timetable-${by}.csv`, contentType: 'text/csv; charset=utf-8' } };
  });
  pub('GET', '/timetable/ics/:token', async ({ p }) => ({ status: 200, text: { body: await tts.timetableIcs(p.token!), contentType: 'text/calendar; charset=utf-8' } }));

  r('POST', '/substitution/offers', ({ ctx, b }) => tts.sendOffer(ctx, b), S.offerSendSchema);
  r('GET', '/substitution/offers', ({ ctx, q }) => tts.offersFor(ctx, q.date ?? new Date().toISOString().slice(0, 10)));
  r('GET', '/substitution/offers/mine', ({ ctx }) => tts.myOffers(ctx));
  r('POST', '/substitution/offers/sweep', ({ ctx }) => tts.sweepOffersNow(ctx));
  r('POST', '/substitution/offers/:id/respond', ({ ctx, p, b }) => tts.respondOffer(ctx, p.id!, b), S.offerRespondSchema);
  r('GET', '/substitution/ledger', ({ ctx, q }) => tts.ledger(ctx, q.from, q.to));
}

