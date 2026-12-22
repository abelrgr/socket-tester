import type { ConnectionSnapshot, Protocol } from '@socket-tester/schema';
import { useMemo, useState, useSyncExternalStore } from 'react';
import type { Direction, MessageList } from '../lib/messages.ts';
import { formatMs, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice } from '../ui/controls.tsx';
import { MessageTable } from './message-table.tsx';
import { Timeline } from './timeline.tsx';
import { TopicTree } from './topic-tree.tsx';
import { useFiltered } from './use-filtered.ts';

/** Who talks. For your own app the two sides have a name, because neither of them is us. */
export function useSides(isApp: boolean): { out: string; in: string } {
  const t = useText();
  return isApp ? { out: t('App'), in: t('Server') } : { out: t('Sent'), in: t('Received') };
}

/** The timeline, the filters and the messages. The same for a session and for a recording. */
export function MessageBrowser({
  list,
  protocol,
  stats,
  isApp = false,
  isStill = false,
  selected,
  onSelect,
}: {
  list: MessageList;
  protocol: Protocol;
  stats?: ConnectionSnapshot['stats'];
  isApp?: boolean;
  /** Nothing new will arrive, so the timeline shows all of it. */
  isStill?: boolean;
  selected: number | null;
  onSelect: (seq: number | null) => void;
}) {
  const t = useText();
  const sides = useSides(isApp);
  useSyncExternalStore(list.subscribe, list.getVersion);
  const [text, setText] = useState('');
  const [direction, setDirection] = useState<Direction>('all');
  const [range, setRange] = useState<[number, number] | null>(null);
  const [view, setView] = useState<'messages' | 'topics'>('messages');
  const filter = useMemo(() => ({ text, direction, range }), [text, direction, range]);
  const shown = useFiltered(list, filter);
  const isFiltered = text.trim() !== '' || direction !== 'all' || range !== null;
  const hasTopics = protocol === 'mqtt' || protocol === 'amqp';
  const { rttP50Ms = null, rttP99Ms = null, pingMs = null } = stats ?? {};
  return (
    <>
      <section aria-label={t('Timeline')} className="shrink-0 border-b border-line bg-panel px-4 py-3">
        <div className="mb-2 flex flex-wrap justify-between gap-x-4 text-sm text-mute">
          <span>
            <strong className="text-sent">{sides.out}</strong> {t('above the line,')}{' '}
            <strong className="text-received">{sides.in}</strong> {t('below.')}
          </span>
          <span>
            {rttP50Ms !== null && rttP99Ms !== null
              ? t('Round trip p50 {p50}, p99 {p99}', { p50: formatMs(rttP50Ms), p99: formatMs(rttP99Ms) })
              : pingMs !== null
                ? t('Ping {ms}', { ms: formatMs(pingMs) })
                : ''}
          </span>
        </div>
        <Timeline list={list} range={range} onRange={setRange} isStill={isStill} />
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
          placeholder={hasTopics ? t('topic:greenhouse or any text') : t('type:order.updated or any text')}
          className="field flex-[1_1_200px]"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Choice
          label={t('Direction')}
          hideLabel
          options={[
            ['all', t('All')],
            ['out', sides.out],
            ['in', sides.in],
          ]}
          value={direction}
          onChange={setDirection}
        />
        {range && <Button onClick={() => setRange(null)}>{t('Show all times')}</Button>}
        {!isStill && (
          <Button
            onClick={() => {
              list.clear();
              onSelect(null);
            }}
          >
            {t('Clear')}
          </Button>
        )}
      </div>
      {view === 'topics' ? (
        <TopicTree list={list} onPick={(record) => onSelect(record.seq)} />
      ) : (
        <MessageTable
          list={list}
          shown={shown}
          isFiltered={isFiltered}
          isStill={isStill}
          sides={sides}
          selected={selected}
          onSelect={onSelect}
        />
      )}
    </>
  );
}
