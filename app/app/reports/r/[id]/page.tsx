'use client';
import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { Loading } from '@/components/ui';
import { ReportWorkspace } from '@/components/reports/ReportWorkspace';

export default function ReportPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? '');
  return (
    <Suspense fallback={<Loading variant="report" />}>
      <ReportWorkspace reportId={id} />
    </Suspense>
  );
}
