import type { ConnectionSnapshot } from '@socket-tester/schema';
import { Link } from '@tanstack/react-router';
import { useLive } from '../lib/live.ts';
import { nameOf, PROTOCOLS } from '../lib/protocols.ts';
import { useSettings } from '../lib/settings.ts';
import { formatDay, useText } from '../lib/text.ts';
import { buttonClass } from '../ui/button.tsx';
import { RecordingMenu } from './recording-menu.tsx';

const heading = 'mx-2 mt-0 mb-1 text-xs font-medium text-mute';

export function Sidebar({ current }: { current: string }) {
  const t = useText();
  const language = useSettings((state) => state.language);
  const connections = useLive((state) => state.connections);
  const workspace = useLive((state) => state.workspace);
  const recordings = useLive((state) => state.recordings);
  return (
    <aside className="flex flex-[1_1_228px] flex-col gap-5 overflow-y-auto border-r border-line px-3 py-4 lg:h-full max-lg:border-r-0 max-lg:border-b">
      <Link to="/new" className={buttonClass('plain', 'font-semibold')}>
        {t('New connection')}
      </Link>
      <nav aria-label={t('Open now')} className="flex flex-col gap-1">
        <h2 className={heading}>{t('Open now')}</h2>
        {[...connections.values()].map((connection) => (
          <Link
            key={connection.id}
            to="/sessions/$id"
            params={{ id: connection.id }}
            aria-current={connection.id === current ? 'page' : undefined}
            className="rounded-md px-2 py-1.5 no-underline hover:bg-raised aria-[current=page]:bg-raised"
          >
            <span className="block truncate font-semibold">{nameOf(connection.config)}</span>
            <StateText connection={connection} />
          </Link>
        ))}
      </nav>
      {workspace && workspace.saved.length + workspace.problems.length > 0 && (
        <nav aria-label={t('Saved')} className="flex flex-col gap-0.5">
          <h2 className={heading}>{t('Saved')}</h2>
          {workspace.saved.map((one) => (
            <Link
              key={one.id}
              to="/new"
              search={{ saved: one.id }}
              className="flex items-baseline gap-2 rounded-md px-2 py-1.5 no-underline hover:bg-raised"
            >
              <span className="min-w-0 flex-1 truncate">{one.name}</span>
              <span className="text-xs text-mute">{PROTOCOLS[one.config.protocol].name}</span>
            </Link>
          ))}
          {workspace.problems.map(({ file, message }) => (
            <p key={file} className="m-0 px-2 py-1.5 text-sm text-bad" title={message}>
              {t('{file} could not be read', { file })}
            </p>
          ))}
        </nav>
      )}
      {recordings.length > 0 && (
        <nav aria-label={t('Recordings')} className="flex flex-col gap-0.5">
          <h2 className={heading}>{t('Recordings')}</h2>
          {recordings.map((one) => (
            <div key={one.id} className="flex flex-wrap items-center gap-0.5">
              <Link
                to="/recordings/$id"
                params={{ id: one.id }}
                aria-current={one.id === current ? 'page' : undefined}
                className="flex min-w-0 flex-1 items-baseline gap-2 rounded-md px-2 py-1.5 no-underline hover:bg-raised aria-[current=page]:bg-raised"
              >
                <span className="min-w-0 flex-1 truncate" title={one.name}>
                  {one.name}
                </span>
                <span className={`text-xs ${one.isActive ? 'text-bad' : 'text-mute'}`}>
                  {one.isActive ? t('recording') : formatDay(one.startedAt, language)}
                </span>
              </Link>
              <RecordingMenu recording={one} isOpen={one.id === current} />
            </div>
          ))}
        </nav>
      )}
    </aside>
  );
}

function StateText({ connection: { state, config, proxy } }: { connection: ConnectionSnapshot }) {
  const t = useText();
  const words = {
    open: t('connected'),
    connecting: t('connecting'),
    reconnecting: t('reconnecting'),
    closed: t('disconnected'),
    failed: t('not connected'),
  };
  const isBad = state === 'failed' || state === 'reconnecting';
  return (
    <span className={`block truncate text-xs ${isBad ? 'text-bad' : 'text-mute'}`}>
      {proxy ? t('Your app') : PROTOCOLS[config.protocol].name}, {words[state]}
      {proxy && proxy.held.length > 0 && (
        <span className="text-sent"> ({t('{n} waiting', { n: proxy.held.length })})</span>
      )}
    </span>
  );
}
