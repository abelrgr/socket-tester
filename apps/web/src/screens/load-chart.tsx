import type { LoadPoint, LoadResult } from '@socket-tester/schema';
import { type PointerEvent, useState } from 'react';
import { formatMs, useText } from '../lib/text.ts';

const WIDTH = 800;
const HEIGHT = 260;

/** The next round number, so the lines of the grid can be read. */
function roundUp(value: number): number {
  const size = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 4, 5, 8, 10].find((one) => one * size >= value) ?? 10) * size;
}

const known = (points: LoadPoint[]) =>
  points.filter((one): one is LoadPoint & { p95Ms: number } => one.p95Ms !== null);

/** The 95th percentile over time, this run against the one before. The table below has the same in numbers. */
export function LoadChart({ now, before }: { now: LoadResult; before: LoadResult | undefined }) {
  const t = useText();
  const [at, setAt] = useState<number | null>(null);
  const { maxP95Ms, upMs, holdMs, downMs } = now.options;
  const mine = known(now.points);
  const old = known(before?.points ?? []);
  const length = Math.max(upMs + holdMs + downMs, mine.at(-1)?.at ?? 0, old.at(-1)?.at ?? 0, 1_000);
  const highest = Math.max(10, (maxP95Ms ?? 0) * 1.15, ...[...mine, ...old].map((one) => one.p95Ms));
  const top = roundUp(highest);
  const x = (ms: number) => (ms / length) * WIDTH;
  const y = (ms: number) => HEIGHT - (ms / top) * HEIGHT;
  const line = (points: { at: number; p95Ms: number }[]) =>
    points.map((one) => `${x(one.at).toFixed(1)},${y(one.p95Ms).toFixed(1)}`).join(' ');
  const nearest = (points: (LoadPoint & { p95Ms: number })[]) =>
    at === null || points.length === 0
      ? undefined
      : points.reduce((best, one) => (Math.abs(one.at - at) < Math.abs(best.at - at) ? one : best));
  const [mineAt, oldAt] = [nearest(mine), nearest(old)];
  const hover = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setAt(((event.clientX - box.left) / box.width) * length);
  };
  const seconds = (ms: number) => `${Number((ms / 1_000).toFixed(length < 60_000 ? 1 : 0))} s`;
  const tip = mineAt
    ? oldAt
      ? t('At {time}: {now} in this run, {before} in the last one.', {
          time: seconds(mineAt.at),
          now: formatMs(mineAt.p95Ms),
          before: formatMs(oldAt.p95Ms),
        })
      : t('At {time}: {now} with {n} clients.', {
          time: seconds(mineAt.at),
          now: formatMs(mineAt.p95Ms),
          n: mineAt.clients,
        })
    : maxP95Ms === null
      ? t('Move over the chart to read a value.')
      : t('The dashed line is the limit of {limit}. Move over the chart to read a value.', {
          limit: formatMs(maxP95Ms),
        });
  const key = (color: string, name: string) => (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className={`h-[3px] w-5 rounded-full ${color}`} />
      {name}
    </span>
  );
  return (
    <figure className="m-0 flex flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="m-0 text-base font-semibold">{t('Round trip, 95th percentile (ms)')}</h3>
        <span className="flex gap-5 text-sm">
          {key('bg-received-fill', t('This run'))}
          {before && key('bg-sent-fill', t('Last run'))}
        </span>
      </figcaption>
      <div className="flex gap-2">
        <div aria-hidden="true" className="relative w-10 shrink-0 font-mono text-xs text-mute">
          {[1, 0.75, 0.5, 0.25, 0].map((part) => (
            <span
              key={part}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${(1 - part) * 100}%` }}
            >
              {Number((top * part).toPrecision(3))}
            </span>
          ))}
        </div>
        <svg
          role="img"
          aria-label={t('Line chart of the 95th percentile of the round trip, second by second')}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="block h-[260px] min-w-0 flex-1 touch-pan-y overflow-visible"
          onPointerMove={hover}
          onPointerLeave={() => setAt(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((part) => (
            <line
              key={part}
              x1="0"
              x2={WIDTH}
              y1={HEIGHT * part}
              y2={HEIGHT * part}
              stroke={part === 1 ? 'var(--mute)' : 'var(--line)'}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {maxP95Ms !== null && (
            <line
              x1="0"
              x2={WIDTH}
              y1={y(maxP95Ms)}
              y2={y(maxP95Ms)}
              stroke="var(--bad)"
              strokeDasharray="5 5"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {[
            { points: old, color: 'var(--sent-fill)' },
            { points: mine, color: 'var(--received-fill)' },
          ].map(({ points, color }) => (
            <polyline
              key={color}
              points={line(points)}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {mineAt && (
            <line
              x1={x(mineAt.at)}
              x2={x(mineAt.at)}
              y1="0"
              y2={HEIGHT}
              stroke="var(--ink)"
              strokeOpacity="0.6"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      </div>
      <div aria-hidden="true" className="flex justify-between pl-12 font-mono text-xs text-mute">
        {[0, 0.25, 0.5, 0.75, 1].map((part) => (
          <span key={part}>{seconds(length * part)}</span>
        ))}
      </div>
      <span className="text-sm text-mute">{tip}</span>
    </figure>
  );
}
