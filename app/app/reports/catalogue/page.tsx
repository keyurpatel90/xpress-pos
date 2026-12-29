'use client';
import { Suspense } from 'react';
import { Loading } from '@/components/ui';
import { CatalogueView } from '@/components/reports/CatalogueView';

export default function ReportCataloguePage() {
  return (
    <Suspense fallback={<Loading variant="report" />}>
      <CatalogueView />
    </Suspense>
  );
}
