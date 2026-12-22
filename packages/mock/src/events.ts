import type { IncomingMessage, ServerResponse } from 'node:http';
import { everySecond, isBadTurn, SLOW_MS, type TestOptions } from './options.ts';

const KINDS = ['payment.received', 'order.shipped', 'stock.low', 'message'];
const MAX_QUEUED_BYTES = 1024 * 1024;

/** Numbered events. A client that comes back with the last id it saw misses nothing. */
export function serveEvents(request: IncomingMessage, response: ServerResponse, options: TestOptions): void {
  const last = Number(request.headers['last-event-id'] ?? 0);
  const first = Number.isSafeInteger(last) && last > 0 ? last : 0;
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  response.write('retry: 1000\n\n');
  let stop: (() => void) | undefined;
  const start = () => {
    stop = everySecond(options.rate, (count) => {
      if (response.writableLength > MAX_QUEUED_BYTES) return;
      const id = first + count;
      const kind = KINDS[id % KINDS.length];
      const data = JSON.stringify({ number: id, amount: (id * 7) % 100 });
      const name = kind === 'message' ? '' : `event: ${kind}\n`;
      response.write(`id: ${id}\n${name}data: ${isBadTurn(options, count) ? data.slice(0, 9) : data}\n\n`);
    });
  };
  const wait = options.fault === 'slow' ? setTimeout(start, SLOW_MS) : undefined;
  if (!wait) start();
  const drop =
    options.fault === 'drop' ? setTimeout(() => response.destroy(), options.dropAfterMs) : undefined;
  response.on('close', () => {
    clearTimeout(wait);
    clearTimeout(drop);
    stop?.();
  });
}
