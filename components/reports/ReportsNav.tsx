'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { cn } from '@/lib/utils';
import { SECTION_LIST } from '@/lib/reports/types';

export function ReportsNav() {
  const pathname = usePathname();
  const activeSection = pathname.startsWith('/app/reports/s/')
    ? pathname.split('/')[4]
    : pathname === '/app/reports' ? 'dashboard' : '';
  return (
    <nav aria-label="Reporting Centre sections" className="rp-no-print -mx-4 mb-5 border-b border-line bg-white/95 px-4 backdrop-blur sm:-mx-6 sm:px-6">
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto py-2">
        <span className="mr-1 hidden shrink-0 items-center gap-1.5 pr-2 text-[11px] font-bold uppercase tracking-wider text-ink-mute lg:inline-flex">
          <Icon name="chart" className="h-3.5 w-3.5" /> Reports
        </span>
        {SECTION_LIST.map((s) => {
          const active = activeSection === s.id;
          return (
            <Link
              key={s.id}
              href={s.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition-colors',
                active ? 'bg-brand-600 text-white shadow-sm' : 'text-ink-soft hover:bg-field',
              )}
            >
              <Icon name={s.icon} className="h-3.5 w-3.5" />
              {s.short}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
