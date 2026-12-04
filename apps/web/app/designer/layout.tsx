import type { ReactNode } from 'react';
import { TOUCH_TARGETS } from '@/components/shell/touch';
import { DsRoot } from '@/components/ds';

// The designer is per signed-in person (school management, or AutoEd staff in a support session); never prerender.
export const dynamic = 'force-dynamic';

export default function DesignerLayout({ children }: { children: ReactNode }) {
  return (
    <DsRoot product="designer" className={TOUCH_TARGETS}>
      {children}
    </DsRoot>
  );
}
