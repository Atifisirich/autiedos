/**
 * Fixture for the role-home browser check (e2e/role-homes.mjs): gives the OS demo school the CRM and the ERP, so the
 * principal's admissions funnel and overdue-fee cards have real rows, produced by each product's own code:
 *  - CRM: the starter pack (stages, year, roles) and a dozen enquiries through the CRM's capture code, moved along
 *    the pipeline; the principal gets the CRM "Group Admin" role;
 *  - ERP: the subscription, an ERP role with fee permissions for the principal, and overdue fee demands for a few
 *    students of the demo school. The teacher keeps no ERP access (their home must not show ERP cards).
 * Idempotent: re-running keeps one set of rows.
 *   DATABASE_URL=postgres://postgres@localhost:54322/<db> CRM_DATABASE_URL=postgres://crm_server@localhost:54322/<db> tsx e2e/role-homes-fixture.mts
 */
import pg from 'pg';
import { asSystem, closePools } from '../../../packages/crm-server/src/db';
import { captureEnquiry, changeStage, stageByName } from '../../../packages/crm-server/src/core';
import { roleKey, seedStarterPack } from '../../../packages/crm-server/src/provision';

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const one = async <T,>(sql: string, p: unknown[] = []) => (await owner.query(sql, p)).rows[0] as T;

async function main() {
  const org = (await one<{ id: string }>(`select id from core.organizations where slug = 'demo'`)).id;
  const branch = (await one<{ branch_id: string }>(`select s.branch_id from core.staff s join auth.users u on u.id = s.user_id where u.email = 'principal@demo.school'`)).branch_id;
  const principal = (await one<{ id: string }>(`select id from auth.users where email = 'principal@demo.school'`)).id;

  // ---------------------------------------------------------------- CRM
  const hadCrm = await one<{ n: number }>(`select count(*)::int n from core.subscriptions where org_id = $1 and product_key = 'crm'`, [org]);
  if (!hadCrm.n) await owner.query(`insert into core.subscriptions (org_id, product_key, status) values ($1, 'crm', 'active')`, [org]);
  await owner.query(`update core.subscriptions set status = 'active', ends_on = null where org_id = $1 and product_key = 'crm'`, [org]);
  const hasPack = await one<{ n: number }>(`select count(*)::int n from crm.stages where org_id = $1`, [org]);
  let roles: Record<string, string> = {};
  if (!hasPack.n) roles = (await seedStarterPack(org, { branchId: branch, pack: 'cbse_day', formSlug: 'demo-school-enquiry', wallet: 0 })).roles;
  const role = roles['Group Admin'] ?? roleKey('Group Admin');
  await owner.query(`update core.user_product_access set revoked_at = now() where user_id = $1 and product_key = 'crm' and revoked_at is null and role_key <> $2`, [principal, role]);
  await owner.query(`insert into core.user_product_access (org_id, user_id, product_key, role_key) select $1, $2, 'crm', $3 where not exists (select 1 from core.user_product_access where user_id = $2 and product_key = 'crm' and revoked_at is null)`, [org, principal, role]);
  const enquiries = await one<{ n: number }>(`select count(*)::int n from crm.enquiries where org_id = $1`, [org]);
  if (!enquiries.n) {
    const reach = ['New', 'Contact attempted', 'Connected', 'Interested', 'Visit scheduled', 'Visit done', 'Visit done', 'Form submitted', 'Form submitted', 'Fee paid', 'Admission confirmed', 'Admission confirmed', 'Not interested'];
    const names = ['Aarav Rao', 'Diya Iyer', 'Kabir Shah', 'Anaya Nair', 'Vihaan Das', 'Ishita Rao', 'Reyansh Gupta', 'Myra Khan', 'Arjun Mehta', 'Saanvi Reddy', 'Krish Verma', 'Navya Sharma', 'Rohan Iyer'];
    await asSystem(org, async (db) => {
      const src = await db.q('select id from crm.sources where org_id = $1 order by channel, name', [org]);
      for (let i = 0; i < reach.length; i++) {
        const res = await captureEnquiry(db, {
          studentName: names[i]!, guardianName: `Parent of ${names[i]}`, mobile: String(9300000100 + i * 7), branchId: branch, grade: ['LKG', 'UKG', 'Grade 1', 'Grade 2'][i % 4]!,
          sourceId: src[i % src.length]!.id, channel: 'Direct', source: 'Seed', consent: { source: 'Seed' }, custom: {},
        });
        if (!res.ok || reach[i] === 'New') continue;
        const st = await stageByName(db, reach[i]!);
        if (st) await changeStage(db, res.enquiryId, st.id, null, { closure_reason: 'Fee too high' });
        if (reach[i] === 'Visit done' || reach[i]!.startsWith('Form') || reach[i] === 'Fee paid' || reach[i] === 'Admission confirmed') {
          await db.q(`insert into crm.visits (org_id, enquiry_id, household_id, branch_id, slot_at, status) select e.org_id, e.id, e.household_id, e.branch_id, now() - interval '3 days', 'done' from crm.enquiries e where e.id = $1`, [res.enquiryId]).catch(() => undefined);
        }
      }
    });
  }

  // ---------------------------------------------------------------- ERP
  await owner.query(`insert into core.subscriptions (org_id, product_key, status) select $1, 'erp', 'active' where not exists (select 1 from core.subscriptions where org_id = $1 and product_key = 'erp')`, [org]);
  await owner.query(`update core.subscriptions set status = 'active', ends_on = null where org_id = $1 and product_key = 'erp'`, [org]);
  await owner.query(`insert into core.roles (org_id, product_key, key, name) values ($1, 'erp', 'homes_principal', 'Principal (home check)') on conflict do nothing`, [org]);
  const erpRole = (await one<{ id: string }>(`select id from core.roles where org_id = $1 and product_key = 'erp' and key = 'homes_principal'`, [org])).id;
  for (const action of ['view', 'create', 'edit']) {
    await owner.query(`insert into core.role_permissions (org_id, role_id, module_key, action, scope) select $3, $1, 'fees', $2, 'org' where not exists (select 1 from core.role_permissions where role_id = $1 and module_key = 'fees' and action = $2)`, [erpRole, action, org]);
  }
  await owner.query(`insert into core.user_product_access (org_id, user_id, product_key, role_key) select $1, $2, 'erp', 'homes_principal' where not exists (select 1 from core.user_product_access where user_id = $2 and product_key = 'erp' and revoked_at is null)`, [org, principal]);
  const demands = await one<{ n: number }>(`select count(*)::int n from erp.fee_demands where org_id = $1`, [org]);
  if (!demands.n) {
    const students = (await owner.query(`select id, branch_id from core.students where org_id = $1 and status = 'active' and deleted_at is null order by full_name limit 6`, [org])).rows as { id: string; branch_id: string }[];
    await owner.query(`insert into erp.fee_heads (org_id, name, type) select $1, 'Tuition', 'tuition' where not exists (select 1 from erp.fee_heads where org_id = $1 and name = 'Tuition')`, [org]);
    const head = (await one<{ id: string }>(`select id from erp.fee_heads where org_id = $1 and name = 'Tuition'`, [org])).id;
    const year = await one<{ id: string } | undefined>(`select id from core.academic_years where org_id = $1 order by is_current desc, starts_on desc limit 1`, [org]);
    for (const [i, s] of students.entries()) {
      await owner.query(
        `insert into erp.fee_demands (org_id, branch_id, student_id, academic_year_id, head_id, label, amount, concession, fine, paid, due_date, status)
         values ($1, $2, $3, $4, $9, 'Term 2 tuition', $5, 0, 0, $6, current_date - $7::int, $8)`,
        [org, s.branch_id, s.id, year?.id ?? null, 18000, i % 3 === 0 ? 6000 : 0, 10 + i, i % 3 === 0 ? 'partial' : 'due', head],
      );
    }
  }
  // ---------------------------------------------------------------- a parent of the first student with fees due
  const parentEmail = 'parent@demo.school';
  let parent = await one<{ id: string } | undefined>(`select id from auth.users where email = $1`, [parentEmail]);
  if (!parent) parent = await one<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [parentEmail]);
  const child = await one<{ id: string; branch_id: string; household_id: string | null; section_id: string }>(
    `select st.id, st.branch_id, st.household_id, st.section_id from erp.fee_demands d join core.students st on st.id = d.student_id where d.org_id = $1 order by st.full_name limit 1`,
    [org],
  );
  await owner.query(`insert into core.org_users (org_id, user_id, kind, display_name, home_branch_id) values ($1, $2, 'guardian', 'Lakshmi Parent', $3) on conflict do nothing`, [org, parent.id, child.branch_id]);
  await owner.query(`insert into core.roles (org_id, product_key, key, name) values ($1, 'erp', 'portal', 'Parent and student portal') on conflict do nothing`, [org]);
  await owner.query(`insert into core.user_product_access (org_id, user_id, product_key, role_key) select $1, $2, 'erp', 'portal' where not exists (select 1 from core.user_product_access where user_id = $2 and product_key = 'erp' and revoked_at is null)`, [org, parent.id]);
  await owner.query(`insert into core.learner_links (org_id, user_id, learner_id, relation) select $1, $2, $3, 'mother' where not exists (select 1 from core.learner_links where user_id = $2 and learner_id = $3)`, [org, parent.id, child.id]);
  if (child.household_id) await owner.query(`update core.guardians set user_id = $2 where id = (select id from core.guardians where household_id = $1 and deleted_at is null order by is_primary desc limit 1) and user_id is null`, [child.household_id, parent.id]);
  // the last school days' attendance of the child (the demo seed marks only today) and two circulars
  for (let i = 1; i <= 9; i++) {
    const date = (await one<{ d: string }>(`select (current_date - $1::int)::text as d`, [i])).d;
    const dow = (await one<{ n: number }>(`select extract(isodow from $1::date)::int as n`, [date])).n;
    if (dow === 7) continue;
    const sess = await one<{ id: string }>(
      `insert into core.student_attendance_sessions (org_id, section_id, date, status) values ($1, $2, $3, 'submitted')
       on conflict (org_id, section_id, date, session_key) do update set status = 'submitted' returning id`,
      [org, child.section_id, date],
    );
    await owner.query(`insert into core.student_attendance_marks (org_id, session_id, student_id, date, session_key, status, source) values ($1, $2, $3, $4, 'day', $5, 'teacher') on conflict do nothing`, [org, sess.id, child.id, date, i === 3 ? 'absent' : i === 5 ? 'late' : 'present']);
  }
  const circulars = await one<{ n: number }>(`select count(*)::int n from erp.announcement_recipients where user_id = $1`, [parent.id]);
  if (!circulars.n) {
    for (const [title, ack, read] of [['Annual day on Saturday: costume list', true, false], ['Term 2 fee reminder', false, false], ['Holiday on Monday', false, true]] as const) {
      const msg = await one<{ id: string }>(`insert into erp.announcements (org_id, branch_id, title, body, status, requires_ack, sent_at) values ($1, $2, $3, $3, 'sent', $4, now()) returning id`, [org, child.branch_id, title, ack]);
      await owner.query(`insert into erp.announcement_recipients (org_id, message_id, user_id, student_id, title, body, requires_ack, status, read_at) values ($1, $2, $3, $4, $5, $5, $6, $7, $8)`, [org, msg.id, parent.id, child.id, title, ack, read ? 'read' : 'sent', read ? new Date() : null]);
    }
  }
  console.log('role-homes fixture ready');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await owner.end();
    await closePools();
  });
