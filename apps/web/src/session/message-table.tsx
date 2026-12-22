import type { MessageRecord } from '@socket-tester/schema';
import { useVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type MessageList, summaryOf } from '../lib/messages.ts';
import { useSettings } from '../lib/settings.ts';
import { formatClock, formatMs, formatNumber, formatSize, type Translate, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';

/** The columns depend on the room the table has, not on the window: the panels at its sides also take room. */
const COLUMNS =
  'grid grid-cols-[64px_112px_80px_minmax(0,1fr)_72px_84px] items-center gap-x-3 px-3 @max-[760px]:grid-cols-[112px_80px_minmax(0,1fr)_72px] @max-[560px]:grid-cols-[96px_64px_minmax(0,1fr)] @max-[560px]:gap-x-2';

/** The first to go when there is less room, so the message can still be read. Its details show them. */
const WIDE_ONLY = '@max-[760px]:hidden';
const NOT_ON_A_PHONE = '@max-[560px]:hidden';

export function MessageTable({
  list,
  shown,
  isFiltered,
  isStill,
  sides,
  selected,
  onSelect,
}: {
  list: MessageList;
  shown: MessageRecord[];
  isFiltered: boolean;
  /** It is read from the beginning, and not followed from the end. */
  isStill: boolean;
  sides: { out: string; in: string };
  selected: number | null;
  onSelect: (seq: number | null) => void;
}) {
  const t = useText();
  const { compact, times, language } = useSettings();
  const height = compact ? 26 : 34;
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(!isStill);
  const count = shown.length;
  const rows = useVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    overscan: 12,
  });
  useEffect(() => rows.measure(), [height]);

  useLayoutEffect(() => {
    if (following && count > 0) rows.scrollToIndex(count - 1, { align: 'end' });
  }, [count, following, list.version]);

  const onScroll = () => {
    const box = scroller.current;
    if (box) setFollowing(box.scrollHeight - box.scrollTop - box.clientHeight < height * 1.5);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const index = shown.findIndex((one) => one.seq === selected);
    const page = Math.floor((scroller.current?.clientHeight ?? 300) / height) - 1;
    const next = {
      ArrowDown: index < 0 ? count - 1 : index + 1,
      ArrowUp: index < 0 ? count - 1 : index - 1,
      PageDown: index + page,
      PageUp: index - page,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined || count === 0) return;
    event.preventDefault();
    const target = Math.min(count - 1, Math.max(0, next));
    setFollowing(target === count - 1);
    rows.scrollToIndex(target);
    onSelect(shown[target]?.seq ?? null);
  };

  return (
    <div className="@container relative flex min-h-[220px] flex-1 flex-col max-lg:h-[420px] max-lg:flex-none">
      <div
        ref={scroller}
        role="grid"
        aria-label={t('Messages')}
        aria-rowcount={count + 1}
        aria-activedescendant={selected === null ? undefined : `message-${selected}`}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto -outline-offset-2"
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        <div role="rowgroup" className="sticky top-0 z-1 border-b border-line bg-page">
          <div role="row" tabIndex={-1} className={`${COLUMNS} h-8 text-xs font-medium text-mute`}>
            {[t('No.'), t('Time'), t('Direction'), t('Message')].map((name) => (
              <span
                key={name}
                role="columnheader"
                tabIndex={-1}
                className={name === t('No.') ? WIDE_ONLY : ''}
              >
                {name}
              </span>
            ))}
            <span role="columnheader" tabIndex={-1} className={`text-right ${NOT_ON_A_PHONE}`}>
              {t('Size')}
            </span>
            <span role="columnheader" tabIndex={-1} className={`text-right ${WIDE_ONLY}`}>
              {t('Round trip')}
            </span>
          </div>
        </div>
        <div role="rowgroup" className="relative" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(({ index, start }) => {
            const message = shown[index];
            if (!message) return null;
            const before = shown[index - 1];
            const time =
              times === 'gap' && before ? `+${formatMs(message.at - before.at)}` : formatClock(message.at);
            return (
              <Row
                key={message.seq}
                message={message}
                index={index}
                time={time}
                top={start}
                height={height}
                isSelected={message.seq === selected}
                sides={sides}
                t={t}
                onSelect={onSelect}
              />
            );
          })}
        </div>
        {count === 0 && (
          <p className="m-0 px-4 py-6 text-mute">
            {isFiltered ? t('No message matches the filter.') : t('No messages yet.')}
          </p>
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
        {!following && !isStill && count > 0 && (
          <Button className="pointer-events-auto shadow-lg" onClick={() => setFollowing(true)}>
            {t('Go to the latest')}
          </Button>
        )}
      </div>
      {(isFiltered || list.missed > 0) && (
        <p className="m-0 border-t border-line px-4 py-1.5 text-sm text-mute" role="status">
          {isFiltered &&
            t('{shown} of {total} messages. ', {
              shown: formatNumber(count, language),
              total: formatNumber(list.items.length, language),
            })}
          {list.missed > 0 &&
            t('{n} older messages are no longer in memory.', { n: formatNumber(list.missed, language) })}
        </p>
      )}
    </div>
  );
}

function Row({
  message,
  index,
  time,
  top,
  height,
  isSelected,
  sides,
  t,
  onSelect,
}: {
  message: MessageRecord;
  index: number;
  time: string;
  top: number;
  height: number;
  isSelected: boolean;
  sides: { out: string; in: string };
  t: Translate;
  onSelect: (seq: number | null) => void;
}) {
  const isSystem = message.direction === 'system';
  const { type, rest } = isSystem ? { type: '', rest: describeNote(message, t) } : summaryOf(message);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the grid moves between rows with the arrow keys
    <div
      id={`message-${message.seq}`}
      role="row"
      tabIndex={-1}
      aria-rowindex={index + 2}
      aria-selected={isSelected}
      onClick={() => onSelect(isSelected ? null : message.seq)}
      style={{ height, transform: `translateY(${top}px)` }}
      className={`${COLUMNS} absolute inset-x-0 top-0 cursor-default border-b border-line font-mono text-sm hover:bg-raised aria-selected:bg-raised`}
    >
      <span role="gridcell" className={`text-mute ${WIDE_ONLY}`}>
        {message.seq}
      </span>
      <span role="gridcell" className="text-mute">
        {time}
      </span>
      <span
        role="gridcell"
        className={`font-sans font-semibold ${message.direction === 'out' ? 'text-sent' : message.direction === 'in' ? 'text-received' : 'text-mute'}`}
      >
        {message.direction === 'system' ? t('Session') : sides[message.direction]}
      </span>
      <span role="gridcell" className={`truncate ${isSystem ? 'font-sans text-mute' : ''}`}>
        {type && <strong className="font-semibold">{type} </strong>}
        {typeof message.meta?.fate === 'string' && (
          <span className="font-sans text-sent">{fateName(message.meta.fate, t)} </span>
        )}
        {message.ack && <span className="font-sans text-mute">{t('acknowledged')} </span>}
        <span className={type ? 'text-mute' : ''}>{rest}</span>
      </span>
      <span role="gridcell" className={`text-right ${NOT_ON_A_PHONE}`}>
        {isSystem ? '' : formatSize(message.size)}
      </span>
      <span role="gridcell" className={`text-right ${WIDE_ONLY}`}>
        {message.rttMs === undefined ? '' : formatMs(message.rttMs)}
      </span>
    </div>
  );
}

/** What happened to a message of your app on its way through here. */
export function fateName(fate: string, t: Translate): string {
  const names: Record<string, string> = {
    edited: t('edited by you'),
    dropped: t('dropped'),
    released: t('sent by you'),
    delayed: t('delayed'),
  };
  return names[fate] ?? fate;
}

/** The server sends facts, and the words are chosen here. */
export function describeNote(message: MessageRecord, t: Translate): string {
  const facts = JSON.parse(message.data) as Record<string, string | number | undefined>;
  const reason = facts.reason ? t(String(facts.reason)) : '';
  const code = facts.code === undefined ? '' : t('Code {code}. ', { code: facts.code });
  const where = String(facts.topic ?? facts.queue ?? facts.exchange ?? '');
  switch (message.event) {
    case 'opened':
      return t('Connected');
    case 'closed': {
      const who =
        facts.by === 'app'
          ? t('Your app closed it.')
          : facts.by === 'server'
            ? t('The server closed it.')
            : '';
      return `${t('Disconnected.')} ${who} ${code}${reason}`;
    }
    case 'lost':
      return `${t('The connection was lost.')} ${code}${reason}`;
    case 'retrying':
      return t('Try {n} in {time}', { n: facts.attempt ?? 1, time: formatMs(Number(facts.inMs)) });
    case 'failed':
      return `${t('Not connected.')} ${reason}`;
    case 'notSent':
      return `${t('Not sent.')} ${reason}`;
    case 'subscribed':
      return t('Subscribed to {where}', { where });
    case 'notSubscribed':
      return `${t('Not subscribed to {where}.', { where })} ${reason}`;
    case 'unsubscribed':
      return t('Unsubscribed from {where}', { where });
    case 'returned':
      return t('No queue wanted the message sent to {where}', { where });
    case 'queueDeleted':
      return t('The queue {where} was deleted', { where });
    default:
      return message.event ?? '';
  }
}
