'use client';
/** Parent web view (docs/role-homes.md): child, fees, attendance and circulars on one phone-first screen. */
import { PortalProvider } from '@/lib/erp-portal/session';
import { ParentHome } from '@/components/home/parent-home';

export default function ParentPage() {
  return (
    <PortalProvider>
      <ParentHome />
    </PortalProvider>
  );
}
