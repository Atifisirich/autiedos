import Link from 'next/link';

/** Missing record, or one this login may not see (row level security hides it): say so in plain words inside the ERP shell. */
export default function ErpNotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-sm text-muted">This page or record does not exist, was removed, or is not open to your role. Check the link, or ask your administrator for access.</p>
      <div className="mt-5 flex justify-center gap-2"><Link href="/erp" className="btn">Go to home</Link><Link href="/erp/modules" className="btn-ghost">All modules</Link></div>
    </div>
  );
}
