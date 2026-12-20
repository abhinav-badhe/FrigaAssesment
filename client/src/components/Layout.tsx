import { ConnectionStatus, LiveProvider } from '../providers/LiveProvider';
import { useState, useEffect, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Dialog, DropdownMenu as Menu } from 'radix-ui';
import {
  LayoutDashboard,
  PanelsTopLeft,
  TriangleAlert,
  Users,
  Sun,
  Moon,
  LogOut,
  ChevronsUpDown,
  Menu as Hamburger,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  ChevronRight,
  Plus,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '../providers/AuthProvider';
import { errorMessage } from '../api/http';
import { Brand } from './Brand';
import { Button, Tip, cn, menuClass, itemClass } from './ui/primitives';
import { human } from '../lib/format';

export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === 'dark';
  const label = dark ? 'Light mode' : 'Dark mode';
  return (
    <Tip label={'Switch to ' + label.toLowerCase()}>
      <Button
        aria-label={'Switch to ' + label.toLowerCase()}
        variant="ghost"
        onClick={() => setTheme(dark ? 'light' : 'dark')}
        className={compact ? 'size-9 px-0' : 'w-full justify-start'}
      >
        {dark ? <Sun /> : <Moon />}
        {!compact && label}
      </Button>
    </Tip>
  );
}
function Sidebar({
  compact = false,
  toggle,
  close,
}: {
  compact?: boolean;
  toggle?: () => void;
  close?: () => void;
}) {
  const { session, signOut } = useAuth();
  const logout = useMutation({
    mutationFn: signOut,
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (!session) return null;
  const { user } = session;
  const links = [
    { to: '/', label: 'Dashboard', Icon: LayoutDashboard },
    { to: '/incidents', label: 'Incidents', Icon: TriangleAlert },
    { to: '/services', label: 'Services', Icon: PanelsTopLeft },
    ...(user.role === 'ADMIN' ? [{ to: '/team', label: 'Team management', Icon: Users }] : []),
  ];
  return (
    <div className="flex h-full flex-col overflow-y-auto border-r border-border bg-surface">
      <div
        className={cn(
          'flex min-h-16 items-center justify-between px-5',
          compact && 'justify-center px-0',
        )}
      >
        <Brand compact={compact} />
        {close && (
          <Button variant="ghost" onClick={close} aria-label="Close navigation">
            <X />
          </Button>
        )}
      </div>
      <nav aria-label="Workspace" className="space-y-1 p-3">
        {links.map(({ to, label, Icon }) => {
          const link = (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={close}
              aria-label={label}
              className={({ isActive }) =>
                cn(
                  'flex min-h-10 items-center gap-3 rounded-md px-3 text-[13px] font-semibold hover:bg-foreground/5',
                  compact && 'justify-center px-0',
                  isActive
                    ? 'bg-primary/10 text-link hover:bg-primary/10'
                    : 'text-muted-foreground',
                )
              }
            >
              <Icon size={18} />
              {!compact && label}
            </NavLink>
          );
          return compact ? (
            <Tip key={to} label={label}>
              {link}
            </Tip>
          ) : (
            link
          );
        })}
      </nav>
      <div className="mt-auto space-y-1 p-3 text-muted-foreground">
        <ConnectionStatus compact={compact} />
        {toggle && (
          <Tip label={compact ? 'Expand sidebar' : 'Collapse sidebar'}>
            <Button
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              className={compact ? 'size-9 px-0' : 'w-full justify-start'}
              onClick={toggle}
              variant="ghost"
            >
              {compact ? (
                <PanelLeftOpen />
              ) : (
                <>
                  <PanelLeftClose />
                  Collapse sidebar
                </>
              )}
            </Button>
          </Tip>
        )}
        <ThemeSwitch compact={compact} />
      </div>
      <div className="border-t border-border p-3">
        <Menu.Root>
          <Menu.Trigger asChild>
            <button
              aria-label={compact ? 'Account menu for ' + user.name : undefined}
              title={compact ? 'Account menu for ' + user.name : undefined}
              className={cn(
                'flex w-full items-center gap-2 rounded-md p-2 text-left hover:bg-background',
                compact && 'justify-center p-0',
              )}
            >
              {!compact && <span className="sr-only">Account menu for </span>}
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-link"
              >
                {user.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((n) => n[0])
                  .join('')
                  .toUpperCase()}
              </span>
              {!compact && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">{user.name}</span>
                    <span className="text-xs text-muted-foreground">{human(user.role)}</span>
                  </span>
                  <ChevronsUpDown size={16} />
                </>
              )}
            </button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className={menuClass} side="top" align="start" sideOffset={8}>
              <div className="max-w-56 truncate px-3 py-2 text-xs text-muted-foreground">
                {user.email} · {human(user.role)}
              </div>
              <Menu.Item
                disabled={logout.isPending}
                onSelect={() => logout.mutate()}
                className={itemClass}
              >
                <LogOut size={16} />
                Sign out
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </div>
  );
}
export function Layout() {
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  return (
    <LiveProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-surface focus:p-3"
      >
        Skip to content
      </a>
      <aside className={cn('fixed inset-y-0 left-0 hidden lg:block', compact ? 'w-16' : 'w-56')}>
        <Sidebar compact={compact} toggle={() => setCompact(!compact)} />
      </aside>
      <div className={compact ? 'lg:pl-16' : 'lg:pl-56'}>
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger asChild>
            <Button
              variant="ghost"
              className="absolute top-3 left-2 z-10 size-9 px-0 lg:hidden"
              aria-label="Open navigation"
            >
              <Hamburger />
            </Button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-foreground/30" />
            <Dialog.Content
              aria-describedby={undefined}
              className="fixed inset-y-0 left-0 z-50 w-64 max-w-[90vw]"
            >
              <Dialog.Title className="sr-only">Navigation</Dialog.Title>
              <Sidebar close={() => setOpen(false)} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <main id="main" tabIndex={-1} className="min-h-dvh min-w-0">
          <Outlet />
        </main>
      </div>
    </LiveProvider>
  );
}
export function Page({
  title,
  parent,
  actions,
  children,
}: {
  title: string;
  parent?: [string, string];
  actions?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = title + ' · IncidentFlow';
  }, [title]);
  return (
    <>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex min-h-16 max-w-[1600px] items-center justify-between gap-2 py-3 pr-3 pl-12 sm:pr-6 lg:pl-6">
          <div className="flex min-w-0 items-center gap-2">
            {parent && (
              <>
                <Link
                  className="hidden text-[13px] text-muted-foreground hover:underline sm:block"
                  to={parent[1]}
                >
                  {parent[0]}
                </Link>
                <ChevronRight className="hidden size-4 text-muted-foreground sm:block" />
              </>
            )}
            <h1
              className={cn(
                'truncate text-base sm:text-xl',
                title.startsWith('INC-') && 'font-mono',
              )}
            >
              {title}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <div className="lg:hidden">
              <ConnectionStatus compact />
            </div>
            {actions}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-[1600px] space-y-4 p-3 sm:p-6">{children}</div>
    </>
  );
}
export function ReportLink({ serviceId }: { serviceId?: string }) {
  const { session } = useAuth();
  return session?.user.role === 'VIEWER' ? null : (
    <Button asChild variant="default">
      <Link to={'/incidents/new' + (serviceId ? '?serviceId=' + serviceId : '')}>
        <Plus />
        Report incident
      </Link>
    </Button>
  );
}
