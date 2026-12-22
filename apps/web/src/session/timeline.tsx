import { type PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { BUCKET_MS, BUCKETS, type Bucket, type MessageList } from '../lib/messages.ts';
import { useSettings } from '../lib/settings.ts';
import { formatClock, useText } from '../lib/text.ts';

const WIDTH = 960;
const UP = 34;
const DOWN = 54;
const HEIGHT = UP + DOWN;
const STEP = WIDTH / BUCKETS;

/** Bytes over time. Dragging over it keeps only that stretch. */
export function Timeline({
  list,
  range,
  onRange,
  isStill,
}: {
  list: MessageList;
  range: [number, number] | null;
  onRange: (range: [number, number] | null) => void;
  isStill: boolean;
}) {
  const t = useText();
  useSettings((state) => state.language);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (isStill) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [isStill]);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const area = useRef<SVGSVGElement>(null);

  // The end stays still while there is a selection, so what the person chose does not move away.
  const lastAt = Math.max(list.items.at(-1)?.at ?? 0, now);
  const frozen = useRef(lastAt);
  if (!range && !drag) frozen.current = lastAt;
  const live = (Math.floor(frozen.current / BUCKET_MS) + 1) * BUCKET_MS;
  const whole = useMemo(() => (isStill ? spread(list) : null), [isStill, list, list.version]);
  const end = whole?.end ?? live;
  const start = whole?.start ?? live - BUCKETS * BUCKET_MS;
  const buckets =
    whole?.buckets ?? Array.from({ length: BUCKETS }, (_, index) => list.bucket(start + index * BUCKET_MS));
  const most = Math.max(1, ...buckets.map((one) => Math.max(one?.sent ?? 0, one?.received ?? 0)));
  // A square root keeps small messages visible next to a big one.
  const size = (bytes: number, full: number) =>
    bytes === 0 ? 0 : Math.max(2, Math.sqrt(bytes / most) * full);

  const timeAt = (event: PointerEvent) => {
    const box = area.current?.getBoundingClientRect();
    if (!box) return start;
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    return start + share * (end - start);
  };
  const x = (at: number) => ((at - start) / (end - start)) * WIDTH;
  const marked = drag ? [Math.min(...drag), Math.max(...drag)] : range;

  return (
    <div>
      <svg
        ref={area}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={
          isStill ? t('Bytes sent and received') : t('Bytes sent and received in the last 4 minutes')
        }
        className="block h-[88px] w-full cursor-crosshair touch-pan-y"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          const at = timeAt(event);
          setDrag([at, at]);
        }}
        onPointerMove={(event) => drag && setDrag([drag[0], timeAt(event)])}
        onPointerUp={() => {
          if (!drag) return;
          const [from, to] = [Math.min(...drag), Math.max(...drag)];
          onRange(to - from > (end - start) / BUCKETS / 2 ? [from, to] : null);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        {buckets.map((one, index) => {
          if (!one) return null;
          const up = size(one.sent, UP - 1);
          const down = size(one.received, DOWN - 1);
          return (
            <g key={start + index * ((end - start) / BUCKETS)}>
              <rect x={index * STEP} y={UP - 0.5 - up} width={STEP - 2} height={up} fill="var(--sent-fill)" />
              <rect
                x={index * STEP}
                y={UP + 0.5}
                width={STEP - 2}
                height={down}
                fill="var(--received-fill)"
              />
            </g>
          );
        })}
        <line x1="0" x2={WIDTH} y1={UP} y2={UP} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
        {marked && (
          <rect
            x={x(marked[0] as number)}
            y="0.5"
            width={Math.max(1, x(marked[1] as number) - x(marked[0] as number))}
            height={HEIGHT - 1}
            fill="var(--ink)"
            fillOpacity="0.08"
            stroke="var(--ink)"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <div className="mt-1 flex justify-between font-mono text-xs text-mute" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((part) => (
          <span key={part} className={part % 2 === 1 ? 'max-sm:hidden' : ''}>
            {formatClock(start + (part / 4) * (end - start)).slice(0, 8)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** All the messages in the width of the screen, however long they took. */
function spread(list: MessageList): { start: number; end: number; buckets: (Bucket | undefined)[] } {
  const start = list.items[0]?.at ?? 0;
  const end = Math.max(start + 1_000, list.items.at(-1)?.at ?? 0) + 1;
  const buckets: (Bucket | undefined)[] = Array(BUCKETS).fill(undefined);
  for (const { at, direction, size } of list.items) {
    if (direction === 'system') continue;
    const index = Math.floor(((at - start) / (end - start)) * BUCKETS);
    const bucket = buckets[index] ?? { sent: 0, received: 0 };
    buckets[index] = bucket;
    bucket[direction === 'out' ? 'sent' : 'received'] += size;
  }
  return { start, end, buckets };
}
