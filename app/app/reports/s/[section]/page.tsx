'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { Loading } from '@/components/ui';
import { AiCenterView } from '@/components/reports/AiCenterView';
import { SavedReportsView } from '@/components/reports/SavedReportsView';
import { SectionWorkspace } from '@/components/reports/SectionWorkspace';
import { SECTION_LIST } from '@/lib/reports/types';

export default function ReportSectionPage() {
  const params = useParams<{ section: string }>();
  const slug = String(params?.section ?? '');

  if (slug === 'ai') {
    return (
      <Suspense fallback={<Loading variant="report" />}>
        <AiCenterView />
      </Suspense>
    );
  }
  if (slug === 'saved') {
    return (
      <Suspense fallback={<Loading variant="report" />}>
        <SavedReportsView />
      </Suspense>
    );
  }
  const section = SECTION_LIST.find((s) => s.id === slug && !['dashboard', 'ai', 'saved'].includes(s.id));
  if (!section) {
    return (
      <div className="card p-8 text-center">
        <p className="font-display text-lg font-bold">This report section does not exist</p>
        <p className="mt-1 text-sm text-ink-mute">Pick a section from the Reporting Centre navigation above.</p>
        <Link href="/app/reports" className="btn btn-primary btn-sm mt-4">Back to dashboard</Link>
      </div>
    );
  }
  return (
    <Suspense fallback={<Loading variant="report" />}>
      <SectionWorkspace section={section.id} />
    </Suspense>
  );
}
