import type { IncomingMessage, ServerResponse } from 'node:http';
import { type TestOptions, Trouble } from './options.ts';

const KINDS = ['payment.received', 'order.shipped', 'stock.low', 'message'];
const MAX_QUEUED_BYTES = 1024 * 1024;

/** Numbered events. A client that comes back with the last id it saw misses nothing. */
export function serveEvents(request: IncomingMessage, response: ServerResponse, options: TestOptions): void {
  const last = Number(request.headers['last-event-id'] ?? 0);
  const first = Number.isSafeInteger(last) && last > 0 ? last : 0;
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    // Nginx keeps what is small until it has more, and then the events would not arrive.
    'x-accel-buffering': 'no',
    // For a page of another website. Whoever has the address can use it, and it has nothing of anybody.
    'access-control-allow-origin': '*',
  });
  response.write('retry: 1000\n\n');
  const trouble = new Trouble(options);
  const stop = trouble.lateFeed((count, isBad) => {
    if (response.writableLength > MAX_QUEUED_BYTES) return;
    const id = first + count;
    const kind = KINDS[id % KINDS.length];
    const data = JSON.stringify({ number: id, amount: (id * 7) % 100 });
    const name = kind === 'message' ? '' : `event: ${kind}\n`;
    response.write(`id: ${id}\n${name}data: ${isBad ? data.slice(0, 9) : data}\n\n`);
  });
  const stay = trouble.dropLater(() => response.destroy());
  response.on('close', () => {
    stay();
    stop();
  });
}
