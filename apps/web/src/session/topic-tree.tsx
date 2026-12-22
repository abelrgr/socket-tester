import type { MessageRecord } from '@socket-tester/schema';
import { useMemo } from 'react';
import type { MessageList } from '../lib/messages.ts';
import { useSettings } from '../lib/settings.ts';
import { formatNumber, useText } from '../lib/text.ts';

interface Entry {
  key: string;
  name: string;
  depth: number;
  topic?: { last: MessageRecord; count: number; values: number[] };
}

/** Every topic with its last value. */
export function TopicTree({ list, onPick }: { list: MessageList; onPick: (message: MessageRecord) => void }) {
  const t = useText();
  const language = useSettings((state) => state.language);
  const entries = useMemo(() => build(list), [list, list.version]);
  if (entries.length === 0) {
    return <p className="m-0 flex-1 px-4 py-6 text-mute">{t('No topics yet.')}</p>;
  }
  const cell = 'h-[34px] border-b border-line px-3 text-left whitespace-nowrap';
  return (
    <div className="min-h-[220px] flex-1 overflow-auto">
      <table className="w-full min-w-[560px] border-separate border-spacing-0">
        <thead className="text-xs text-mute">
          <tr className="sticky top-0 bg-page">
            <th className={`${cell} font-medium`}>{t('Topic')}</th>
            <th className={`${cell} font-medium`}>{t('Last value')}</th>
            <th className={`${cell} font-medium`}>{t('Recent')}</th>
            <th className={`${cell} text-right font-medium`}>{t('Messages')}</th>
          </tr>
        </thead>
        <tbody className="font-mono text-sm">
          {entries.map(({ key, name, depth, topic }) => (
            <tr key={key} className={topic ? 'hover:bg-raised' : ''}>
              <th scope="row" className={`${cell} font-normal`} style={{ paddingLeft: 12 + depth * 20 }}>
                {topic ? (
                  <button type="button" className="font-mono" onClick={() => onPick(topic.last)}>
                    {name}
                  </button>
                ) : (
                  <span className="font-semibold">{name}</span>
                )}
              </th>
              <td className={`${cell} max-w-[260px] truncate`}>
                {topic &&
                  (topic.last.kind === 'binary'
                    ? t('{n} bytes', { n: topic.last.size })
                    : topic.last.data.slice(0, 80))}
              </td>
              <td className={cell}>{topic && topic.values.length > 1 && <Spark values={topic.values} />}</td>
              <td className={`${cell} text-right`}>{topic && formatNumber(topic.count, language)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  const low = Math.min(...values);
  const spread = Math.max(...values) - low || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 116 + 2;
    return `${x.toFixed(1)},${(18 - ((value - low) / spread) * 14).toFixed(1)}`;
  });
  return (
    <svg width="120" height="20" aria-hidden="true" className="block">
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="var(--received-fill)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function build(list: MessageList): Entry[] {
  const entries: Entry[] = [];
  const seen = new Set<string>();
  // Compared part by part, so a topic always stays next to its children.
  const names = [...list.topics.keys()].map((name) => name.split('/')).sort(compareParts);
  for (const parts of names) {
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const key = parts.slice(0, depth + 1).join('/');
      if (seen.has(key) || list.topics.has(key)) continue;
      seen.add(key);
      entries.push({ key, name: parts[depth] || '/', depth });
    }
    const key = parts.join('/');
    const topic = list.topics.get(key);
    entries.push({
      key: `${key}\0`,
      name: parts.at(-1) || '/',
      depth: parts.length - 1,
      ...(topic && { topic }),
    });
  }
  return entries;
}

function compareParts(a: string[], b: string[]): number {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const order = (a[index] ?? '').localeCompare(b[index] ?? '');
    if (order !== 0) return order;
  }
  return a.length - b.length;
}
