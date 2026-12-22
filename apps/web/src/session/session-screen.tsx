import type { ConnectionSnapshot } from '@socket-tester/schema';
import { Navigate, useParams } from '@tanstack/react-router';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api } from '../lib/api.ts';
import { messagesOf, put, startWatching, useLive } from '../lib/live.ts';
import type { Direction } from '../lib/messages.ts';
import { nameOf, PROTOCOLS, shortAddress } from '../lib/protocols.ts';
import { change, useSettings } from '../lib/settings.ts';
import { formatMs, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, Problem, useAction } from '../ui/controls.tsx';
import { Composer } from './composer.tsx';
import { MessageDetail } from './message-detail.tsx';
import { MessageTable } from './message-table.tsx';
import { Sidebar } from './sidebar.tsx';
import { StepList } from './step-list.tsx';
import { Timeline } from './timeline.tsx';
import { TopicTree } from './topic-tree.tsx';
import { useFiltered } from './use-filtered.ts';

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
  useEffect(() => startWatching(id), [id]);
  useSyncExternalStore(list.subscribe, list.getVersion);

  const [text, setText] = useState('');
  const [direction, setDirection] = useState<Direction>('all');
  const [range, setRange] = useState<[number, number] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [view, setView] = useState<'messages' | 'topics'>('messages');
  const filter = useMemo(() => ({ text, direction, range }), [text, direction, range]);
  const shown = useFiltered(list, filter);
  const isFiltered = text.trim() !== '' || direction !== 'all' || range !== null;
  const message = selected === null ? undefined : list.items.find((one) => one.seq === selected);
  const hasTopics = config.protocol === 'mqtt' || config.protocol === 'amqp';

  const { rttP50Ms, rttP99Ms, pingMs } = connection.stats;
  return (
    <div className="flex h-full flex-wrap items-stretch max-lg:h-auto">
      <Sidebar current={id} />
      <main className="flex h-full min-w-0 flex-[999_1_560px] flex-col max-lg:h-auto">
        <SessionHeader connection={connection} />
        {connection.state === 'open' || list.items.length > 0 ? (
          <>
            <section aria-label={t('Timeline')} className="shrink-0 border-b border-line bg-panel px-4 py-3">
              <div className="mb-2 flex flex-wrap justify-between gap-x-4 text-sm text-mute">
                <span>
                  <strong className="text-sent">{t('Sent')}</strong> {t('above the line,')}{' '}
                  <strong className="text-received">{t('received')}</strong> {t('below.')}
                </span>
                <span>
                  {rttP50Ms !== null && rttP99Ms !== null
                    ? t('Round trip p50 {p50}, p99 {p99}', {
                        p50: formatMs(rttP50Ms),
                        p99: formatMs(rttP99Ms),
                      })
                    : pingMs !== null
                      ? t('Ping {ms}', { ms: formatMs(pingMs) })
                      : ''}
                </span>
              </div>
              <Timeline list={list} range={range} onRange={setRange} />
            </section>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
              {hasTopics && (
                <Choice
                  label={t('View')}
                  hideLabel
                  options={[
                    ['messages', t('Messages')],
                    ['topics', t('Topics')],
                  ]}
                  value={view}
                  onChange={setView}
                />
              )}
              <input
                type="search"
                aria-label={t('Filter messages')}
                placeholder={
                  hasTopics ? t('topic:greenhouse or any text') : t('type:order.updated or any text')
                }
                className="field flex-[1_1_200px]"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <Choice
                label={t('Direction')}
                hideLabel
                options={[
                  ['all', t('All')],
                  ['out', t('Sent')],
                  ['in', t('Received')],
                ]}
                value={direction}
                onChange={setDirection}
              />
              {range && <Button onClick={() => setRange(null)}>{t('Show all times')}</Button>}
              <Button
                onClick={() => {
                  list.clear();
                  setSelected(null);
                }}
              >
                {t('Clear')}
              </Button>
            </div>
            {view === 'topics' ? (
              <TopicTree list={list} onPick={(record) => setSelected(record.seq)} />
            ) : (
              <MessageTable
                list={list}
                shown={shown}
                isFiltered={isFiltered}
                selected={selected}
                onSelect={setSelected}
              />
            )}
            <Composer connection={connection} />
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
        <MessageDetail
          list={list}
          message={message}
          connection={connection}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function SessionHeader({ connection }: { connection: ConnectionSnapshot }) {
  const { id, config, state } = connection;
  const t = useText();
  const origins = useSettings((settings) => settings.origins);
  const saved = useLive((live) => live.workspace?.saved);
  const origin = saved?.find((one) => one.id === origins[id]);
  const act = useAction(async (what: 'close' | 'reopen' | 'remove' | 'save') => {
    if (what === 'remove') return api.remove(id);
    if (what === 'save') {
      const name = nameOf(config);
      const { id: file } = await api.save({ name, config: { ...config, name }, messages: [] });
      return change({ origins: { ...origins, [id]: file } });
    }
    put(await api[what](id));
  });
  const isLive = state !== 'closed' && state !== 'failed';
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="m-0 truncate text-lg font-semibold">{nameOf(config)}</h1>
        <span className="min-w-0 flex-[1_1_160px] truncate font-mono text-sm text-mute" title={config.url}>
          {shortAddress(config.url)}
        </span>
        {!origin && saved && (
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
            <Button look="primary" disabled={act.busy} onClick={() => act.start('reopen')}>
              {t('Connect again')}
            </Button>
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
