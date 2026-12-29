'use client';
import { useEffect } from 'react';
import type { ReportResult } from '@/lib/reports/types';
import { ReportContent } from './report-ui';

/** Standalone printable sheet. Opened in a new tab, switches the shell off for print and opens the browser print / Save as PDF dialog. */
export function PrintReport({ result }: { result: ReportResult }) {
  useEffect(() => {
    document.body.classList.add('rp-print');
    const cleanup = () => document.body.classList.remove('rp-print');
    window.addEventListener('afterprint', cleanup);
    let timer = 0;
    // Wait for fonts and charts to settle before opening the print dialog.
    const raf = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (typeof window.print === 'function') window.print();
      }, 500);
    });
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', cleanup);
      cleanup();
    };
  }, []);

  return (
    <div className="rp-print-wrap mx-auto max-w-4xl p-2 sm:p-4">
      <div className="rp-no-print card mb-4 flex flex-wrap items-center justify-between gap-2 p-3">
        <p className="text-sm text-ink-soft">The print dialog should open automatically. Choose <span className="font-semibold text-ink">Save as PDF</span> to keep a copy.</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>Print again</button>
      </div>
      <ReportContent result={result} staticMode showInsights={false} />
    </div>
  );
}
