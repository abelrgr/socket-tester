import type { ConnectionSnapshot } from '@socket-tester/schema';
import { Navigate, useParams } from '@tanstack/react-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Assistant } from '../ai/assistant.tsx';
import { record, stopRecording } from '../ai/state.ts';
import { api } from '../lib/api.ts';
import { messagesOf, put, startWatching, useLive } from '../lib/live.ts';
import { nameOf, PROTOCOLS, shortAddress } from '../lib/protocols.ts';
import { change, useSettings } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Problem, useAction } from '../ui/controls.tsx';
import { AddToScenario } from './add-to-scenario.tsx';
import { AppControl } from './app-control.tsx';
import { Composer } from './composer.tsx';
import { useDraft } from './draft.ts';
import { MessageBrowser } from './message-browser.tsx';
import { MessageDetail } from './message-detail.tsx';
import { Sidebar } from './sidebar.tsx';
import { StepList } from './step-list.tsx';

export function SessionScreen() {
  const { id } = useParams({ from: '/sessions/$id' });
  const connection = useLive((state) => state.connections.get(id));
  if (!connection) return <Navigate to="/" replace />;
  // A new session starts clean: its own filter, its own selected message.
  return <Session key={id} connection={connection} />;
}

function Session({ connection }: { connection: ConnectionSnapshot }) {
  const { id, config } = connection;
  const t = useText();
  const list = messagesOf(id);
  const isApp = connection.proxy !== null;
  const edit = useDraft((state) => state.edit);
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  useEffect(() => startWatching(id), [id]);
  useSyncExternalStore(list.subscribe, list.getVersion);
  const message = selected === null ? undefined : list.items.find((one) => one.seq === selected);

  return (
    <div className="flex h-full flex-wrap items-stretch max-lg:h-auto">
      <Sidebar current={id} />
      <main className="flex h-full min-w-0 flex-[999_1_560px] flex-col max-lg:h-auto">
        <SessionHeader connection={connection} isAsking={isAsking} onAsk={() => setIsAsking(!isAsking)} />
        {connection.state === 'open' || list.items.length > 0 ? (
          <>
            <MessageBrowser
              list={list}
              protocol={config.protocol}
              stats={connection.stats}
              isApp={isApp}
              selected={selected}
              onSelect={setSelected}
            />
            {isApp ? <AppControl connection={connection} /> : <Composer connection={connection} />}
          </>
        ) : (
          <div className="flex-1 p-6">
            <div className="max-w-[560px]">
              <StepList connection={connection} />
            </div>
          </div>
        )}
      </main>
      {message && (
        <MessageDetail list={list} message={message} isApp={isApp} onClose={() => setSelected(null)}>
          {!isApp && config.protocol !== 'sse' && (
            <Button onClick={() => edit(id, message)}>{t('Edit and resend')}</Button>
          )}
          <Button onClick={() => setAdding(message.seq)}>{t('Add to a scenario')}</Button>
        </MessageDetail>
      )}
      {isAsking && (
        <Assistant
          subject={{ id, about: connection, list, session: connection }}
          selected={selected}
          onSelect={setSelected}
          onClose={() => setIsAsking(false)}
        />
      )}
      {adding !== null && <AddToScenario connection={id} seq={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function SessionHeader({
  connection,
  isAsking,
  onAsk,
}: {
  connection: ConnectionSnapshot;
  isAsking: boolean;
  onAsk: () => void;
}) {
  const { id, config, state } = connection;
  const t = useText();
  const origins = useSettings((settings) => settings.origins);
  const saved = useLive((live) => live.workspace?.saved);
  const origin = saved?.find((one) => one.id === origins[id]);
  const act = useAction(async (what: 'close' | 'reopen' | 'remove' | 'save' | 'record' | 'stopRecording') => {
    if (what === 'remove') return api.remove(id);
    if (what === 'record') return record(connection);
    if (what === 'stopRecording') return stopRecording(id);
    if (what === 'save') {
      const name = nameOf(config);
      const { id: file } = await api.save({ name, config: { ...config, name }, messages: [] });
      return change({ origins: { ...origins, [id]: file } });
    }
    put(await api[what](id));
  });
  const isLive = state !== 'closed' && state !== 'failed';
  const isApp = connection.proxy !== null;
  const canRecord = useLive((live) => live.session?.mode !== 'public');
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="m-0 truncate text-lg font-semibold">{nameOf(config)}</h1>
        <span className="min-w-0 flex-[1_1_160px] truncate font-mono text-sm text-mute" title={config.url}>
          {shortAddress(config.url)}
        </span>
        <Button aria-pressed={isAsking} onClick={onAsk}>
          {t('Ask AI')}
        </Button>
        {canRecord && (
          <Button
            disabled={act.busy}
            aria-pressed={connection.recording !== null}
            onClick={() => act.start(connection.recording ? 'stopRecording' : 'record')}
          >
            {connection.recording && <span aria-hidden="true" className="size-2 rounded-full bg-bad" />}
            {connection.recording ? t('Stop recording') : t('Record')}
          </Button>
        )}
        {!origin && saved && !isApp && (
          <Button disabled={act.busy} onClick={() => act.start('save')}>
            {t('Save')}
          </Button>
        )}
        {isLive ? (
          <Button look="danger" disabled={act.busy} onClick={() => act.start('close')}>
            {state === 'open' ? t('Disconnect') : t('Stop')}
          </Button>
        ) : (
          <>
            <Button disabled={act.busy} onClick={() => act.start('remove')}>
              {t('Close session')}
            </Button>
            {!isApp && (
              <Button look="primary" disabled={act.busy} onClick={() => act.start('reopen')}>
                {t('Connect again')}
              </Button>
            )}
          </>
        )}
      </div>
      <Problem text={act.error} />
      {state !== 'open' && <StateLine connection={connection} />}
    </div>
  );
}

function StateLine({ connection: { state, failure, retryAt, config } }: { connection: ConnectionSnapshot }) {
  const t = useText();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (retryAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [retryAt]);
  const reason = failure ? ` ${t(failure.message)}` : '';
  if (state === 'failed') return <p className="m-0 text-bad">{t('Not connected.') + reason}</p>;
  if (state === 'closed') return <p className="m-0 text-mute">{t('Disconnected.')}</p>;
  if (state === 'connecting')
    return (
      <p className="m-0 text-mute">
        {t('Connecting with {protocol}…', { protocol: PROTOCOLS[config.protocol].name })}
      </p>
    );
  const seconds = retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1_000));
  return (
    <p className="m-0 text-bad">
      {(seconds > 0
        ? t('Connection lost. Trying again in {n} s.', { n: seconds })
        : t('Connection lost. Trying again…')) + reason}
    </p>
  );
}
