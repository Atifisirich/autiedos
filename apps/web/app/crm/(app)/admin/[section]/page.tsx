'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { ErrorBox, Loading } from '@/components/crm/ui';
import { useShell } from '@/components/crm/shell';
import { Fields, Org, Pipeline, Roles, Users } from '@/components/crm/admin/people';
import { Forms, Routing, Sources, Templates, Workflows } from '@/components/crm/admin/config';
import { Audit, Data, Help, Integrations, Wallet } from '@/components/crm/admin/ops';

export default function AdminSection() {
  return (
    <Suspense fallback={<Loading />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const { section } = useParams<{ section: string }>();
  const { shell } = useShell();
  const meta = shell.adminCatalogue.find((s) => s.key === section);
  if (!meta) return <ErrorBox message="Your role cannot open this part of the admin console, or it does not exist." />;
  const body: Record<string, ReactNode> = {
    org: <Org />, users: <Users />, roles: <Roles />, fields: <Fields />, pipeline: <Pipeline />, sources: <Sources />, routing: <Routing />, templates: <Templates />, forms: <Forms />, workflows: <Workflows />,
    integrations: <Integrations />, wallet: <Wallet />, data: <Data />, audit: <Audit />, help: <Help />,
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[13rem_1fr]">
      {/* Phones: one scrolling row above the page (the section's own heading stays on the first screen); desktop: a side list. */}
      <nav aria-label="Admin sections" className="-mx-3 flex gap-1 overflow-x-auto border-b border-slate-200 px-3 pb-2 lg:mx-0 lg:block lg:space-y-0.5 lg:overflow-visible lg:border-0 lg:px-0 lg:pb-0">
        <Link href="/crm/admin" className="muted tap flex shrink-0 items-center whitespace-nowrap rounded-md px-2.5 text-xs hover:underline lg:mb-2 lg:!min-h-0 lg:px-0">
          ← Admin console
        </Link>
        {shell.adminCatalogue.map((s) => (
          <Link
            key={s.key}
            href={`/crm/admin/${s.key}`}
            aria-current={s.key === section ? 'page' : undefined}
            ref={s.key === section ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'center' }) : undefined}
            className={`flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-md px-2.5 py-1.5 lg:min-h-0 lg:whitespace-normal ${s.key === section ? 'bg-teal-50 font-semibold text-teal-900' : 'text-slate-700 hover:bg-slate-100'}`}
          >
            {s.label}
          </Link>
        ))}
      </nav>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-slate-900">{meta.label}</h1>
        <p className="muted mb-4">{meta.description}</p>
        {body[section]}
      </div>
    </div>
  );
}
