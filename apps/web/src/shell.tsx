import { Popover } from '@base-ui/react/popover';
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useLive } from './lib/live.ts';
import { change, useSettings } from './lib/settings.ts';
import { useText } from './lib/text.ts';
import { CommandPalette } from './screens/command-palette.tsx';
import { SettingsDialog } from './screens/settings.tsx';
import { Button, buttonClass } from './ui/button.tsx';
import { Icon } from './ui/icon.tsx';
import { ModeChoice, ThemeCards } from './ui/theme-picker.tsx';

const popup = 'rounded-[10px] border border-line bg-panel p-3 shadow-[0_14px_36px_rgb(0_0_0/0.3)] z-10';

export function Shell() {
  const t = useText();
  const online = useLive((state) => state.online);
  const [searching, setSearching] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const place =
    ['docs', 'scenarios', 'load', 'mocks'].find((one) => pathname.startsWith(`/${one}`)) ?? 'sessions';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key === 'k') setSearching((open) => !open);
      else if (event.key === ',') void navigate({ to: '.', search: { settings: 'general' } });
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const item =
    'rounded-md border border-transparent px-[9px] py-[7px] no-underline hover:bg-raised aria-[current=page]:border-received aria-[current=page]:bg-raised aria-[current=page]:font-semibold';
  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1.5 border-b border-line px-5 py-2 max-sm:px-3">
        <Link to="/" className="text-[15px] font-bold no-underline">
          Socket Tester
        </Link>
        <nav aria-label={t('Main')} className="flex flex-wrap gap-1">
          <Link to="/" className={item} aria-current={place === 'sessions' ? 'page' : undefined}>
            {t('Sessions')}
          </Link>
          <Link to="/scenarios" className={item} aria-current={place === 'scenarios' ? 'page' : undefined}>
            {t('Scenarios')}
          </Link>
          <Link to="/load" className={item} aria-current={place === 'load' ? 'page' : undefined}>
            {t('Load')}
          </Link>
          <Link to="/mocks" className={item} aria-current={place === 'mocks' ? 'page' : undefined}>
            {t('Mocks')}
          </Link>
          <Link
            to="/docs/$page"
            params={{ page: 'first-connection' }}
            className={item}
            aria-current={place === 'docs' ? 'page' : undefined}
          >
            {t('Docs')}
          </Link>
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0 max-sm:gap-1.5 max-sm:*:px-2">
          <Button onClick={() => setSearching(true)}>
            {t('Search or run')} <kbd className="font-mono text-xs text-mute max-sm:hidden">Ctrl K</kbd>
          </Button>
          <EnvironmentMenu />
          <Popover.Root>
            <Popover.Trigger className={buttonClass()}>{t('Theme')}</Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner sideOffset={8} align="end" className="z-10">
                <Popover.Popup aria-label={t('Theme')} className={`${popup} flex w-[270px] flex-col gap-2.5`}>
                  <ThemeCards height={44} />
                  <ModeChoice />
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
          <Link to="." search={{ settings: 'general' }} className={buttonClass()}>
            {t('Settings')}
          </Link>
        </div>
      </header>
      {!online && (
        <p role="status" className="m-0 border-b border-line bg-raised px-5 py-2">
          {t('Socket Tester is not answering. Trying again…')}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <Outlet />
      </div>
      <SettingsDialog />
      <CommandPalette open={searching} onClose={() => setSearching(false)} />
    </div>
  );
}

/** The environment that gives its variables to new connections. */
export function useEnvironment() {
  const chosen = useSettings((state) => state.environment);
  const environments = useLive((state) => state.workspace?.environments);
  return environments?.find((one) => one.id === chosen) ?? environments?.[0] ?? null;
}

function EnvironmentMenu() {
  const t = useText();
  const environments = useLive((state) => state.workspace?.environments) ?? [];
  const current = useEnvironment();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={buttonClass('plain', 'max-w-[190px] max-sm:max-w-[92px]')}>
        <span className="truncate">{t('Env: {name}', { name: current?.name ?? '…' })}</span>
        <Icon name="chevron" size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} align="end" className="z-10">
          <Popover.Popup aria-label={t('Environment')} className={`${popup} flex w-[240px] flex-col gap-1`}>
            {environments.map((one) => (
              <button
                key={one.id}
                type="button"
                aria-pressed={one.id === current?.id}
                className="truncate rounded-md px-2.5 py-2 text-left hover:bg-raised aria-pressed:bg-raised aria-pressed:font-semibold"
                onClick={() => {
                  change({ environment: one.id });
                  setOpen(false);
                }}
              >
                {one.name}
              </button>
            ))}
            <Link
              to="."
              search={{ settings: 'variables' }}
              onClick={() => setOpen(false)}
              className={buttonClass('plain', 'mt-1')}
            >
              {t('Edit variables')}
            </Link>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
