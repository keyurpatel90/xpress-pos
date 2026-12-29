'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import LinearProgress from '@mui/material/LinearProgress';
import { createClient } from '@/lib/supabase/client';
import { NAV, ROLE_LABEL, landingFor, navFor } from '@/lib/roles';
import { useApp, useToast } from '@/components/app/AppProvider';
import { UpgradeCard } from '@/components/app/Upgrade';
import { Icon } from '@/components/Icon';
import { Logo } from '@/components/Logo';
import { Badge, LinkBtn, Select } from '@/components/ui';
import { HelpFab } from '@/components/HelpFab';
import { cn } from '@/lib/utils';
import { subscribeApiLoading } from '@/lib/hooks';
import { isLanguageCode, LANGUAGES, translate, translateNavigation } from '@/lib/i18n';

async function signOut() {
  await createClient().auth.signOut();
  window.location.href = '/login';
}

export function NoAccess() {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-md rounded-2xl border border-line bg-white p-8 text-center">
        <h1 className="font-display text-2xl font-bold">No restaurant access</h1>
        <p className="mt-2 text-sm text-ink-mute">This login is not linked to an active restaurant. It may have been disabled by the owner. Contact the owner, or sign in with a different account.</p>
        <button onClick={signOut} className="btn btn-primary btn-md mt-5">Sign out</button>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { access, role, restaurant, email, has, verified, language, setLanguage } = useApp();
  const toast = useToast();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [apiPending, setApiPending] = useState(false);
  const [progress, setProgress] = useState(0);
  const progressRef = useRef(0);

  const updateLanguage = async (value: string) => {
    if (!isLanguageCode(value)) return;
    const saved = await setLanguage(value);
    toast(
      saved ? translate(value, 'settings.languageSaved') : translate(language, 'settings.languageError'),
      saved ? 'success' : 'error',
    );
  };

  const updateProgress = (value: number) => {
    progressRef.current = value;
    setProgress(value);
  };

  const current = navFor(pathname);
  const notAllowed = !!current && !current.roles.includes(role);
  useEffect(() => {
    setOpen(false);
    if (!apiPending && progressRef.current > 0) {
      updateProgress(100);
      const timer = window.setTimeout(() => updateProgress(0), 220);
      return () => window.clearTimeout(timer);
    }
  }, [routeKey, apiPending]);
  useEffect(() => {
    const unsubscribe = subscribeApiLoading(setApiPending);
    return () => { unsubscribe(); };
  }, []);
  useEffect(() => {
    const busy = apiPending;
    if (busy) {
      updateProgress(Math.max(progressRef.current, 18));
      const timer = window.setInterval(() => {
        updateProgress(Math.min(progressRef.current + 8, 88));
      }, 180);
      return () => window.clearInterval(timer);
    }
    if (progressRef.current > 0) {
      updateProgress(100);
      const timer = window.setTimeout(() => updateProgress(0), 220);
      return () => window.clearTimeout(timer);
    }
  }, [apiPending]);
  useEffect(() => { if (notAllowed) router.replace(landingFor(role, false)); }, [notAllowed, role, router]);

  const onBilling = pathname.startsWith('/app/billing') || pathname.startsWith('/app/settings');

  const handleLinkClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest('a[href]');
    if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return;
    const destination = new URL(link.href, window.location.href);
    if (destination.origin === window.location.origin && destination.href !== window.location.href) updateProgress(18);
  };
  const lockedOut = access.locked && !(role === 'owner' && onBilling);
  const featureOff = !!current?.feature && !has(current.feature) && !access.locked;
  const items = NAV.filter((n) => n.roles.includes(role) && (!access.locked || n.href === '/app/billing' || n.href === '/app/settings'));
  const full = pathname.startsWith('/app/pos') || pathname.startsWith('/app/kds');

  let body: ReactNode = children;
  if (notAllowed) body = null;
  else if (lockedOut) {
    body = (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-line bg-white p-8 text-center shadow-lift">
        <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600"><Icon name="lock" className="h-6 w-6" /></span>
        <h2 className="font-display text-xl font-bold">Your free trial or plan has ended</h2>
        <p className="mt-2 text-sm text-ink-mute">Your data is safe. {role === 'owner' ? 'Choose a plan to continue taking orders.' : 'Please ask the restaurant owner to renew the plan.'}</p>
        {role === 'owner' && <div className="mt-5"><LinkBtn href="/app/billing">{translate(language, 'action.choosePlan')}</LinkBtn></div>}
      </div>
    );
  } else if (featureOff && current?.feature) body = <UpgradeCard feature={current.feature} />;

  const banner = role === 'owner' && (
    access.status === 'trialing' ? { tone: 'bg-amber-50 text-ink', text: `Free trial: ${access.days_left} day${access.days_left === 1 ? '' : 's'} left.` } :
    access.status === 'expired' && !access.locked ? { tone: 'bg-rose-50 text-rose-600', text: 'Your plan has ended. Free features still work; paid features are switched off.' } :
    access.status === 'active' && access.days_left <= 7 ? { tone: 'bg-amber-50 text-ink', text: `Your plan ends in ${access.days_left} day${access.days_left === 1 ? '' : 's'}.` } : null
  );

  return (
    <div className="relative flex h-dvh overflow-hidden" onClickCapture={handleLinkClick}>
      {open && <div className="fixed inset-0 z-30 bg-ink/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={cn(
        'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-white transition-transform lg:static lg:translate-x-0',
        open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-14 shrink-0 items-center border-b border-line px-4"><Logo href={landingFor(role, false)} /></div>
        <div className="border-b border-line px-4 py-3">
          <p className="truncate font-display font-bold">{restaurant.name}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs font-semibold text-ink-mute">
            {verified && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />}
            {verified ? `Verified ${ROLE_LABEL[role]}` : ROLE_LABEL[role]}
          </p>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {items.map((n) => {
            const active = n.href === '/app' ? pathname === '/app' : pathname.startsWith(n.href);
            const locked = !!n.feature && !has(n.feature);
            return (
              <Link key={n.href} href={n.href} onClick={() => { if (n.href !== pathname) { setOpen(false); updateProgress(18); } }}
                className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors',
                  active ? 'bg-brand-600 text-white shadow-sm' : 'text-ink-soft hover:bg-slate-100')}>
                <Icon name={n.icon} className="h-[18px] w-[18px]" />
                <span className="flex-1">{translateNavigation(language, n.href, n.label)}</span>
                {locked && !access.locked && <Icon name="lock" className={cn('h-3.5 w-3.5', active ? 'text-white/80' : 'text-amber-600')} />}
              </Link>
            );
          })}
          {access.is_super_admin && (
            <Link href="/admin" onClick={() => { setOpen(false); updateProgress(18); }} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-ink-soft hover:bg-field">
              <Icon name="shield" className="h-[18px] w-[18px]" /> {translate(language, 'nav.superAdmin')}
            </Link>
          )}
        </nav>
        <div className="border-t border-line p-3">
          <p className="truncate px-1 text-xs text-ink-mute">{email}</p>
          <label className="mt-2 block px-1 text-xs font-medium text-ink-mute" htmlFor="app-language">{translate(language, 'settings.language')}</label>
          <Select id="app-language" className="mt-1" value={language} onChange={(event) => void updateLanguage(event.target.value)}>
            {LANGUAGES.map((option) => <option key={option.code} value={option.code}>{option.name}</option>)}
          </Select>
          <button onClick={signOut} className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-ink-soft hover:bg-field">
            <Icon name="logout" className="h-4 w-4" /> {translate(language, 'action.signOut')}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="rp-hide-print flex h-14 shrink-0 items-center gap-3 border-b border-line bg-white px-3 lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-lg p-2 hover:bg-field" aria-label="Open menu"><Icon name="bars" /></button>
          <span className="truncate font-display font-semibold">{current ? translateNavigation(language, current.href, current.label) : restaurant.name}</span>
          <span className="ml-auto"><Badge tone="brand">{ROLE_LABEL[role]}</Badge></span>
        </header>
        {banner && (
          <div className={cn('flex shrink-0 flex-wrap items-center justify-center gap-x-3 px-4 py-1.5 text-center text-sm font-medium', banner.tone)}>
            {banner.text}
            <Link href="/app/billing" className="font-semibold underline underline-offset-2">{access.status === 'trialing' ? translate(language, 'action.choosePlan') : translate(language, 'action.renewNow')}</Link>
          </div>
        )}
        {progress > 0 && <LinearProgress variant="indeterminate" color="secondary" className="h-1 w-full shrink-0" aria-label="Loading page" />}
        <main className={cn('min-h-0 flex-1', full && !lockedOut && !featureOff ? 'flex flex-col overflow-hidden' : 'overflow-y-auto')}>
          {full && !lockedOut && !featureOff && !notAllowed ? body : <div className="mx-auto max-w-6xl p-4 sm:p-6">{body}</div>}
        </main>
      </div>
      {!full && <HelpFab newTab />}
    </div>
  );
}
