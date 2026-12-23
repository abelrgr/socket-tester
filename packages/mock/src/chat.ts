import type { Server, Socket } from 'socket.io';
import { readOptions, Trouble } from './options.ts';

const LINES = ['Hi', 'My order is late', 'It is A-7731', 'Thanks', 'Can I change the address?'];
const ROOM = 'support';

type Reply = (answer: object) => void;

export function serveChat(io: Server): void {
  io.on('connection', (socket) => {
    const query = new URLSearchParams(socket.handshake.query as Record<string, string>);
    const trouble = new Trouble(readOptions(query));
    let stop: (() => void) | undefined;

    socket.on('join', (data: { room?: unknown } | undefined, reply?: Reply) => {
      const room = typeof data?.room === 'string' ? data.room : ROOM;
      trouble.answer(() => {
        // Each person gets their own room, so two testers never see each other's messages.
        const joined = { room, people: 3 };
        socket.emit('joined', joined);
        answer(reply, { ok: true, ...joined });
        stop ??= trouble.feed((count, isBad) => talk(socket, room, count, isBad));
      });
    });
    socket.on('message', (data: unknown, reply?: Reply) => {
      trouble.answer(() => {
        socket.emit('message', { user: 'You', message: data });
        answer(reply, { ok: true });
      });
    });
    const stay = trouble.dropLater(() => socket.conn.close());
    socket.on('disconnect', () => {
      stay();
      stop?.();
    });
  });
}

function talk(socket: Socket, room: string, count: number, bad: boolean): void {
  if (bad) socket.emit('message', null);
  else if (count % 2 === 1) socket.emit('typing', { room, user: 'Marta' });
  else socket.emit('message', { room, user: 'Marta', text: LINES[(count / 2) % LINES.length] });
}

function answer(reply: Reply | undefined, body: object): void {
  if (typeof reply === 'function') reply(body);
}
