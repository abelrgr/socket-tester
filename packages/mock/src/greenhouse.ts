import type { Duplex } from 'node:stream';
import { Aedes } from 'aedes';
import { everySecond, isBadTurn, SLOW_MS, type TestOptions } from './options.ts';

const ALARM_EVERY = 100;

const SENSORS: { topic: string; read: (turn: number) => string }[] = [
  { topic: 'greenhouse/north/temperature', read: (turn) => (24 + Math.sin(turn / 6) * 2).toFixed(1) },
  { topic: 'greenhouse/north/humidity', read: (turn) => String(61 + Math.round(Math.cos(turn / 9) * 4)) },
  { topic: 'greenhouse/north/fan/state', read: (turn) => (Math.sin(turn / 6) > 0 ? 'on' : 'off') },
  { topic: 'greenhouse/south/temperature', read: (turn) => (31 + Math.sin(turn / 4) * 1.5).toFixed(1) },
  { topic: 'greenhouse/south/humidity', read: (turn) => String(48 + Math.round(Math.cos(turn / 7) * 5)) },
  { topic: 'greenhouse/south/fan/state', read: (turn) => (turn % 14 < 7 ? 'on' : 'off') },
  { topic: 'greenhouse/pump/pressure', read: (turn) => (2.1 + Math.sin(turn / 3) * 0.2).toFixed(2) },
];

/** A broker of its own for each client, so two testers never see each other's messages. */
export async function serveGreenhouse(stream: Duplex, options: TestOptions): Promise<void> {
  const broker = await Aedes.createBroker({ heartbeatInterval: 60_000 });
  const publish = (topic: string, value: string) =>
    broker.publish(
      { cmd: 'publish', topic, payload: Buffer.from(value), qos: 0, retain: true, dup: false },
      () => {},
    );
  for (const { topic, read } of SENSORS) publish(topic, read(0));
  publish('greenhouse/alarm', 'none');

  let stop: (() => void) | undefined;
  const start = () => {
    stop = everySecond(options.rate, (count) => {
      const sensor = SENSORS[count % SENSORS.length];
      if (!sensor || stream.writableNeedDrain) return;
      const value = sensor.read(Math.floor(count / SENSORS.length));
      publish(sensor.topic, isBadTurn(options, count) ? 'NaN' : value);
      if (count % ALARM_EVERY === 0)
        publish('greenhouse/alarm', count % (ALARM_EVERY * 2) === 0 ? 'none' : 'too hot');
    });
  };
  const wait = options.fault === 'slow' ? setTimeout(start, SLOW_MS) : undefined;
  if (!wait) start();
  stream.on('close', () => {
    clearTimeout(wait);
    stop?.();
    broker.close();
  });
  broker.handle(readingEverything(stream));
}

/**
 * Aedes reads once each time there is something new, and expects to get all of it. Since Node 26 one read gives only
 * one piece, and a packet that comes in several WebSocket frames would never be complete.
 */
export function readingEverything(stream: Duplex): Duplex {
  const readOne = stream.read.bind(stream);
  stream.read = (size?: number | null) => {
    if (typeof size === 'number') return readOne(size);
    const pieces: Buffer[] = [];
    for (let piece = readOne(); piece !== null; piece = readOne()) pieces.push(piece);
    return pieces.length > 0 ? Buffer.concat(pieces) : null;
  };
  return stream;
}
