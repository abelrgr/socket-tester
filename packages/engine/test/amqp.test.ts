import { createServer } from 'node:net';
import { type Channel, connect as connectAmqp } from 'amqplib';
import { describe, expect, it } from 'vitest';
import { cleanup, connect, listen, notes, reaches, received, stepsOf, until } from './helpers.ts';

/** Needs a real RabbitMQ: docker run --rm -p 5672:5672 rabbitmq:4-alpine */
const url = process.env.TEST_AMQP_URL ?? '';

const publish = (topic: string, more = {}) =>
  ({
    kind: 'publish',
    topic,
    data: '{"n":1}',
    encoding: 'text',
    qos: 0,
    retain: false,
    exchange: '',
    contentType: 'application/json',
    properties: { team: 'qa' },
    ...more,
  }) as const;

async function setup(): Promise<{ channel: Channel; name: string }> {
  const model = await connectAmqp(url);
  const channel = await model.createChannel();
  const name = `st-test-${Math.random().toString(36).slice(2)}`;
  cleanup(async () => {
    await channel.deleteQueue(name);
    await channel.deleteExchange(name);
    await model.close();
  });
  await channel.assertExchange(name, 'topic', { durable: false });
  await channel.assertQueue(name);
  return { channel, name };
}

describe.skipIf(!url)('with RabbitMQ', () => {
  it('listens to an exchange without taking messages from anyone', async () => {
    const { channel, name } = await setup();
    await channel.bindQueue(name, name, 'invoice.*');
    const connection = connect({
      protocol: 'amqp',
      url,
      consume: [{ exchange: name, routingKey: 'invoice.#' }],
    });
    await reaches(connection, 'open');
    expect(connection.snapshot().steps[3]?.detail).toMatch(/^RabbitMQ 4/);
    expect(stepsOf(connection)).toMatchObject({ resolve: 'passed', tcp: 'passed', handshake: 'passed' });
    await connection.send(publish('invoice.created', { exchange: name }));
    await until(() => received(connection).length === 1);
    expect(received(connection)[0]).toMatchObject({
      topic: 'invoice.created',
      data: '{"n":1}',
      meta: { exchange: name, contentType: 'application/json', 'header.team': 'qa' },
    });
    expect(connection.snapshot().stats.rttP50Ms).toBeGreaterThan(0);
    expect((await channel.checkQueue(name)).messageCount).toBe(1);
  });

  it('takes messages from a queue only when asked', async () => {
    const { channel, name } = await setup();
    channel.sendToQueue(name, Buffer.from([0xff, 0x00]));
    const connection = connect({ protocol: 'amqp', url, consume: [{ queue: name }] });
    await until(() => received(connection).length === 1);
    expect(received(connection)[0]).toMatchObject({ kind: 'binary', data: '/wA=' });
    connection.close();
    await reaches(connection, 'closed');
    expect((await channel.checkQueue(name)).messageCount).toBe(0);
  });

  it('says when nobody wanted a message', async () => {
    const { name } = await setup();
    const connection = connect({ protocol: 'amqp', url });
    await reaches(connection, 'open');
    await connection.send(publish('nothing', { exchange: name }));
    await until(() => notes(connection).includes('returned'));
  });

  it('repeats the reason of the broker', async () => {
    const missing = connect({ protocol: 'amqp', url, consume: [{ exchange: 'not-there' }] });
    await reaches(missing, 'failed');
    expect(missing.snapshot().failure).toMatchObject({ code: 'AMQP_404', step: 'handshake' });
    expect(missing.snapshot().failure?.message).toContain("no exchange 'not-there'");
    const wrong = connect({ protocol: 'amqp', url, username: 'nobody', password: 'no' });
    await reaches(wrong, 'failed');
    expect(wrong.snapshot().failure).toMatchObject({ code: 'AMQP_403', step: 'handshake' });
  });
});

it('stops at the right step without a broker', async () => {
  const port = await listen(createServer(() => {}));
  const silent = connect({ protocol: 'amqp', url: `amqp://127.0.0.1:${port}`, timeoutMs: 200 });
  await reaches(silent, 'failed');
  expect(silent.snapshot().failure).toMatchObject({ code: 'ETIMEDOUT', step: 'handshake' });
  const blocked = connect({ protocol: 'amqp', url: `amqp://127.0.0.1:${port}` }, { allowPrivate: false });
  await reaches(blocked, 'failed');
  expect(blocked.snapshot().failure?.code).toBe('PRIVATE_NETWORK');
});
