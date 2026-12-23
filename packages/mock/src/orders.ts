import type { WebSocket } from 'ws';
import { type TestOptions, Trouble } from './options.ts';

const STATUSES = ['created', 'paid', 'packed', 'shipped'];
/** The feed has a real mistake in it, so there is something to find: the total as text. */
const WRONG_TOTAL_EVERY = 25;
const MAX_QUEUED_BYTES = 1024 * 1024;

export function serveOrders(socket: WebSocket, options: TestOptions): void {
  const trouble = new Trouble(options);
  let stop: (() => void) | undefined;
  const reply = (body: object) =>
    trouble.answer(() => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(body));
    });

  socket.on('message', (data) => {
    let request: { type?: unknown; id?: unknown; order?: unknown };
    try {
      request = JSON.parse(data.toString());
      if (typeof request !== 'object' || request === null) throw new Error('not an object');
    } catch {
      reply({ type: 'error', message: 'Send a JSON object' });
      return;
    }
    const id = request.id === undefined ? {} : { id: request.id };
    switch (request.type) {
      case 'subscribe':
        reply({ type: 'subscribed', ...id, channel: 'orders' });
        stop ??= trouble.feed((count, isBad) => {
          if (socket.readyState !== socket.OPEN || socket.bufferedAmount > MAX_QUEUED_BYTES) return;
          const text = JSON.stringify(orderEvent(count));
          socket.send(isBad ? text.slice(0, text.length / 2) : text);
        });
        break;
      case 'unsubscribe':
        stop?.();
        stop = undefined;
        reply({ type: 'unsubscribed', ...id, channel: 'orders' });
        break;
      case 'ping':
        reply({ type: 'pong', ...id });
        break;
      case 'order.cancel':
        reply({ type: 'order.cancelled', ...id, order: request.order });
        break;
      default:
        reply({ type: 'error', ...id, message: `Unknown type: ${String(request.type)}` });
    }
  });
  socket.on('close', () => stop?.());
}

function orderEvent(count: number): object {
  const step = (count - 1) % STATUSES.length;
  const number = 7_731 + Math.floor((count - 1) / STATUSES.length);
  const total = 10 + ((number * 7.25) % 90);
  return {
    type: step === 0 ? 'order.created' : 'order.updated',
    order: `A-${number}`,
    status: STATUSES[step],
    total: count % WRONG_TOTAL_EVERY === 0 ? total.toFixed(2) : total,
    items: 1 + (number % 4),
  };
}
