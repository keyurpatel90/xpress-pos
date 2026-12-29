import { Suspense, type ReactNode } from 'react';
import { ReportsNav } from '@/components/reports/ReportsNav';

export default function ReportsLayout({ children }: { children: ReactNode }) {
  return (
    <div>
      <Suspense fallback={null}>
        <ReportsNav />
      </Suspense>
      {children}
    </div>
  );
}
