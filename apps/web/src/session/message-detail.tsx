import type { MessageRecord } from '@socket-tester/schema';
import { type ReactNode, useMemo, useState } from 'react';
import { bodyOf, type MessageList, summaryOf } from '../lib/messages.ts';
import { formatClock, formatMs, formatSize, useText } from '../lib/text.ts';

import { Choice, CopyButton } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { compareLines, type Line } from './compare-lines.ts';
import { describeNote, fateName } from './message-table.tsx';

type View = 'pretty' | 'raw' | 'hex' | 'diff';
/** Showing more than this makes the page slow, and nobody reads it. The copy button always takes everything. */
const MAX_SHOWN = 100_000;
const MAX_HEX_BYTES = 16 * 1024;

export function MessageDetail({
  list,
  message,
  isApp = false,
  onClose,
  children,
}: {
  list: MessageList;
  message: MessageRecord;
  isApp?: boolean;
  onClose: () => void;
  /** Buttons for what can be done with it. */
  children?: ReactNode;
}) {
  const t = useText();
  const [view, setView] = useState<View>('pretty');
  const isSystem = message.direction === 'system';
  const previous = useMemo(
    () => (view === 'diff' ? findPrevious(list, message) : undefined),
    [view, list, message],
  );
  const lines = useMemo(() => render(message, view, previous), [message, view, previous]);
  const name = isSystem
    ? t('Session')
    : summaryOf(message).type || (message.kind === 'binary' ? t('Binary') : t('Text'));
  const at = { n: message.seq, time: formatClock(message.at) };
  const sent = isApp ? t('Message {n}, from your app at {time}', at) : t('Message {n}, sent at {time}', at);
  const received = isApp
    ? t('Message {n}, from the server at {time}', at)
    : t('Message {n}, received at {time}', at);
  const heading = {
    in: received,
    out: sent,
    system: t('Line {n}, at {time}', at),
  }[message.direction];

  return (
    <aside
      aria-label={t('Selected message')}
      className="flex flex-[1_1_340px] flex-col gap-3 overflow-y-auto border-l border-line bg-panel p-4 lg:h-full max-lg:border-t max-lg:border-l-0"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-base font-semibold">{name}</h2>
          <p className="m-0 text-sm text-mute">{heading}</p>
          {!isSystem && (
            <p className="m-0 text-sm text-mute">
              {formatSize(message.size)}
              {message.rttMs !== undefined && ` · ${t('Round trip')} ${formatMs(message.rttMs)}`}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label={t('Close')}
          className="rounded-md p-2 hover:bg-raised"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {isSystem ? (
        <p className="m-0 [overflow-wrap:anywhere]">{describeNote(message, t)}</p>
      ) : (
        <>
          <Choice
            label={t('View')}
            hideLabel
            options={[
              ['pretty', t('Pretty')],
              ['raw', t('Raw')],
              ['hex', t('Hex')],
              ['diff', t('Diff')],
            ]}
            value={view}
            onChange={setView}
          />
          {view === 'diff' && (
            <p className="m-0 text-sm text-mute">
              {previous
                ? t('Compared with message {n}, the one before of the same kind.', { n: previous.seq })
                : t('There is no earlier message of this kind to compare with.')}
            </p>
          )}
          <pre
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
            tabIndex={0}
            className="m-0 max-h-[55vh] min-h-[60px] overflow-auto rounded-lg border border-line bg-page py-2.5 font-mono text-sm leading-[1.6]"
          >
            {lines.map((line, index) => (
              <div
                key={index}
                className={`px-3 whitespace-pre-wrap [overflow-wrap:anywhere] ${LOOKS[line.kind]}`}
              >
                {(view === 'diff' ? { same: '  ', added: '+ ', removed: '- ' }[line.kind] : '') + line.text ||
                  ' '}
              </div>
            ))}
          </pre>
          {message.data.length > MAX_SHOWN && view !== 'hex' && (
            <p className="m-0 text-sm text-mute">
              {t('Only the beginning is shown. Copy takes everything.')}
            </p>
          )}
          {message.truncated && (
            <p className="m-0 text-sm text-bad">
              {t('It was {size}, too big to keep whole. This is the beginning.', {
                size: formatSize(message.size),
              })}
            </p>
          )}
          {message.meta && (
            <dl className="m-0 text-sm">
              {[
                ...(message.topic === undefined ? [] : [['topic', message.topic] as const]),
                ...Object.entries(message.meta),
              ].map(([key, value]) => (
                <div key={key} className="flex flex-wrap gap-x-3 border-t border-line py-1.5">
                  <dt className="flex-[0_0_110px] text-mute">{key}</dt>
                  <dd className="m-0 min-w-0 flex-1 font-mono [overflow-wrap:anywhere]">
                    {key === 'fate' ? fateName(String(value), t) : String(value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-wrap gap-2">
            <CopyButton text={message.data} />
            {children}
          </div>
        </>
      )}
    </aside>
  );
}

const LOOKS: Record<Line['kind'], string> = {
  same: '',
  added: 'bg-raised text-received',
  removed: 'bg-raised text-sent',
};

function pretty(message: MessageRecord): string {
  const body = bodyOf(message);
  const value = message.kind === 'event' && Array.isArray(body) && body.length === 1 ? body[0] : body;
  return value === undefined
    ? message.data.slice(0, MAX_SHOWN)
    : JSON.stringify(value, null, 2).slice(0, MAX_SHOWN);
}

function findPrevious(list: MessageList, message: MessageRecord): MessageRecord | undefined {
  const { type } = summaryOf(message);
  return list.items.findLast(
    (one) =>
      one.seq < message.seq &&
      one.direction === message.direction &&
      one.kind === message.kind &&
      one.ack === message.ack &&
      summaryOf(one).type === type,
  );
}

function render(message: MessageRecord, view: View, previous: MessageRecord | undefined): Line[] {
  const plain = (text: string): Line => ({ kind: 'same', text });
  if (view === 'hex' || (message.kind === 'binary' && view !== 'diff')) return hex(message).map(plain);
  if (view === 'raw') return [plain(message.data.slice(0, MAX_SHOWN))];
  if (view === 'diff' && previous) {
    const text = (one: MessageRecord) => (one.kind === 'binary' ? hex(one) : pretty(one).split('\n'));
    return compareLines(text(previous), text(message));
  }
  return pretty(message).split('\n').map(plain);
}

function hex(message: MessageRecord): string[] {
  const bytes =
    message.kind === 'binary'
      ? Uint8Array.from(atob(message.data.slice(0, MAX_HEX_BYTES * 2)), (letter) => letter.charCodeAt(0))
      : new TextEncoder().encode(message.data.slice(0, MAX_HEX_BYTES));
  const lines: string[] = [];
  for (let start = 0; start < Math.min(bytes.length, MAX_HEX_BYTES); start += 8) {
    const row = [...bytes.subarray(start, start + 8)];
    const codes = row.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
    const letters = row.map((byte) => (byte > 31 && byte < 127 ? String.fromCharCode(byte) : '·')).join('');
    lines.push(`${start.toString(16).padStart(4, '0')}  ${codes.padEnd(23)}  ${letters}`);
  }
  if (bytes.length > MAX_HEX_BYTES) lines.push('…');
  return lines;
}
