import { useNavigate } from '@tanstack/react-router';
import { type KeyboardEvent, useId, useMemo, useState } from 'react';
import { useLive } from '../lib/live.ts';
import { nameOf, PROTOCOLS } from '../lib/protocols.ts';
import { change } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { Modal } from '../ui/controls.tsx';
import { PAGES } from './docs-pages.ts';

interface Command {
  name: string;
  group: string;
  run: () => unknown;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useText();
  return (
    <Modal title={t('Search or run')} open={open} onClose={onClose}>
      {open && <Search onClose={onClose} />}
    </Modal>
  );
}

function Search({ onClose }: { onClose: () => void }) {
  const t = useText();
  const id = useId();
  const navigate = useNavigate();
  const connections = useLive((state) => state.connections);
  const saved = useLive((state) => state.workspace?.saved);
  const recordings = useLive((state) => state.recordings);
  const scenarios = useLive((state) => state.scenarios);
  const mocks = useLive((state) => state.mocks);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);

  const commands = useMemo((): Command[] => {
    const settings = (section: 'general' | 'variables' | 'ai' | 'about', name: string): Command => ({
      name,
      group: t('Settings'),
      run: () => navigate({ to: '.', search: { settings: section } }),
    });
    return [
      ...[...connections.values()].map((one) => ({
        name: nameOf(one.config),
        group: t('Open now'),
        run: () => navigate({ to: '/sessions/$id', params: { id: one.id } }),
      })),
      ...(saved ?? []).map((one) => ({
        name: one.name,
        group: `${t('Saved')}, ${PROTOCOLS[one.config.protocol].name}`,
        run: () => navigate({ to: '/new', search: { saved: one.id } }),
      })),
      ...recordings.map((one) => ({
        name: one.name,
        group: t('Recordings'),
        run: () => navigate({ to: '/recordings/$id', params: { id: one.id } }),
      })),
      ...scenarios.map((one) => ({
        name: one.name,
        group: t('Scenarios'),
        run: () => navigate({ to: '/scenarios/$id', params: { id: one.id } }),
      })),
      ...mocks.map((one) => ({
        name: one.name,
        group: t('Mock servers'),
        run: () => navigate({ to: '/mocks/$id', params: { id: one.id } }),
      })),
      { name: t('New connection'), group: t('Go to'), run: () => navigate({ to: '/new' }) },
      { name: t('My app'), group: t('Go to'), run: () => navigate({ to: '/my-app' }) },
      { name: t('Scenarios'), group: t('Go to'), run: () => navigate({ to: '/scenarios' }) },
      { name: t('Load test'), group: t('Go to'), run: () => navigate({ to: '/load' }) },
      { name: t('Mock servers'), group: t('Go to'), run: () => navigate({ to: '/mocks' }) },
      { name: t('Test servers'), group: t('Go to'), run: () => navigate({ to: '/test-servers' }) },
      {
        name: t('Get the token before connecting'),
        group: t('Go to'),
        run: () => navigate({ to: '/token' }),
      },
      ...(['light', 'dark', 'system'] as const).map((mode) => ({
        name: { light: t('Light'), dark: t('Dark'), system: t('System') }[mode],
        group: t('Mode'),
        run: () => change({ mode }),
      })),
      settings('general', t('General')),
      settings('variables', t('Variables')),
      settings('ai', t('AI')),
      settings('about', t('About')),
      ...PAGES.map((one) => ({
        name: one.title,
        group: t('Docs'),
        run: () => navigate({ to: '/docs/$page', params: { page: one.id } }),
      })),
    ];
  }, [connections, saved, recordings, scenarios, mocks, navigate, t]);

  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = commands.filter((one) =>
    words.every((word) => `${one.name} ${one.group}`.toLowerCase().includes(word)),
  );
  const current = Math.min(active, found.length - 1);
  const run = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    void command.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') run(found[current]);
    else if (event.key === 'ArrowDown') setActive((current + 1) % found.length);
    else if (event.key === 'ArrowUp') setActive((current - 1 + found.length) % found.length);
    else return;
    event.preventDefault();
  };

  return (
    <div className="flex min-h-0 flex-col p-3">
      <input
        // biome-ignore lint/a11y/noAutofocus: it opens to be written in
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={found.length > 0 ? `${id}-${current}` : undefined}
        aria-label={t('Search or run')}
        placeholder={t('A session, a page or an action')}
        className="field"
        value={text}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
        }}
      />
      <div id={id} role="listbox" aria-label={t('Results')} className="mt-2 max-h-[50vh] overflow-y-auto">
        {found.map((one, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled by the box above
          <div
            key={`${one.group}/${one.name}/${index}`}
            id={`${id}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === current}
            ref={(element) => {
              if (index === current) element?.scrollIntoView({ block: 'nearest' });
            }}
            className="flex cursor-pointer items-baseline gap-3 rounded-md px-3 py-2 aria-selected:bg-raised"
            onClick={() => run(one)}
            onPointerMove={() => setActive(index)}
          >
            <span className="min-w-0 flex-1 truncate">{one.name}</span>
            <span className="text-sm text-mute">{one.group}</span>
          </div>
        ))}
        {found.length === 0 && <p className="m-0 px-3 py-2 text-mute">{t('Nothing found.')}</p>}
      </div>
    </div>
  );
}
