/**
 * ERP numbers for the role-based home (docs/role-homes.md): overdue fees by branch (principal) and marks to enter (teacher).
 * The OS server cannot read ERP rows (one database role per product), so this reads them the way every ERP screen does:
 * through the Data API as the signed-in person (`erp_token`, decision 51), so ERP row-level security and the person's ERP
 * role decide what is counted. Same queries as the ERP home (app/erp/(staff)/page.tsx). Without an ERP session it answers
 * `{ linked: false }` and the card offers the ERP sign-in instead of a number.
 */
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { balance } from '@autoed/shared/erp';
import { dispatch } from '@autoed/server/api';
import { TOKEN_COOKIE, erp, jwtPayload } from '@/lib/erp/db';
import { getCtx } from '@/lib/erp/ctx';
import { look } from '@/lib/erp/lookup';
import { today } from '@/lib/erp/fmt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'private, no-store' };
const notLinked = () => NextResponse.json({ linked: false }, { headers: NO_STORE });

export async function GET(req: Request) {
  const want = new URL(req.url).searchParams.get('cards')?.split(',') ?? ['fees_due', 'marks_to_enter'];
  const jar = await cookies();
  const token = jar.get(TOKEN_COOKIE)?.value;
  const platform = jar.get('os_session')?.value;
  if (!token || !platform) return notLinked();
  // the ERP session must belong to the person signed in to the platform (one browser, two logins: never mix them)
  const s = await dispatch({ method: 'GET', path: '/session', query: {}, headers: { authorization: `Bearer ${platform}` }, body: {} });
  const session = s.status === 200 ? (s.json as { user?: { id?: string }; products?: { key: string }[] }) : null;
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  // product layer: the school bought the ERP and gave it to this person (core.subscriptions + user_product_access)
  if (!session?.products?.some((p) => p.key === 'erp')) return NextResponse.json({ error: 'product_not_available' }, { status: 403, headers: NO_STORE });
  if (jwtPayload(token)?.sub !== userId) return notLinked();
  let ctx: Awaited<ReturnType<typeof getCtx>>;
  try {
    ctx = await getCtx();
  } catch (e) {
    // getCtx redirects (throws) when the ERP session is missing, expired or has no ERP role: the card shows the sign-in link
    if (String((e as { digest?: string })?.digest ?? '').startsWith('NEXT_REDIRECT')) return notLinked();
    throw e;
  }
  const d = today();
  const out: Record<string, unknown> = { linked: true, date: d };

  if (want.includes('fees_due')) {
    if (!ctx.can('fees')) out.fees_due = { allowed: false };
    else {
      const r = await erp(ctx.sb).from('fee_demands').select('amount, concession, fine, paid, due_date, branch_id').in('status', ['due', 'partial']).lte('due_date', d).is('deleted_at', null).limit(20000);
      const rows = (r.data ?? []) as { amount: number; concession: number; fine: number; paid: number; due_date: string; branch_id: string | null }[];
      const by = new Map<string, { branch_id: string | null; branch: string | null; amount: number; instalments: number }>();
      for (const x of rows) {
        const k = x.branch_id ?? '';
        const cur = by.get(k) ?? { branch_id: x.branch_id, branch: ctx.branches.find((b) => b.id === x.branch_id)?.name ?? null, amount: 0, instalments: 0 };
        cur.amount += balance(x as never);
        cur.instalments++;
        by.set(k, cur);
      }
      const branches = [...by.values()].sort((a, b) => b.amount - a.amount);
      out.fees_due = { allowed: true, total: branches.reduce((s, b) => s + b.amount, 0), instalments: rows.length, branches };
    }
  }

  if (want.includes('marks_to_enter')) {
    if (!ctx.staff) out.marks_to_enter = { allowed: false };
    else {
      const r = await erp(ctx.sb).from('assessments').select('id, name, entry_deadline, section_id, subject_id').eq('staff_id', ctx.staff.id).eq('status', 'open').is('deleted_at', null).order('entry_deadline').limit(8);
      const rows = (r.data ?? []) as { id: string; name: string; entry_deadline: string | null; section_id: string; subject_id: string }[];
      const lk = await look(ctx, { sections: rows.map((x) => x.section_id), subjects: rows.map((x) => x.subject_id) });
      out.marks_to_enter = { allowed: true, rows: rows.map((x) => ({ id: x.id, name: x.name, entry_deadline: x.entry_deadline, overdue: !!x.entry_deadline && x.entry_deadline < d, section: lk.sections.name(x.section_id), subject: lk.subjects.name(x.subject_id) })) };
    }
  }
  return NextResponse.json(out, { headers: NO_STORE });
}
