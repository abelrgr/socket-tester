import { createServer } from 'node:net';
import { connect } from 'amqplib';
import { expect, test } from 'vitest';
import { TestServers } from '../src/index.ts';

test('a RabbitMQ that does not answer does not hold the list back', async () => {
  // It accepts the connection and then says nothing.
  const silent = createServer(() => {});
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const { port } = silent.address() as { port: number };
  const servers = new TestServers({
    key: 'k',
    maxClients: 5,
    amqpUrl: `amqp://127.0.0.1:${port}`,
    connectBroker: async (address) => ({ model: await connect(address), finished: () => {} }),
  });
  const started = performance.now();
  const list = await servers.list('http://localhost:3000');
  expect(performance.now() - started).toBeLessThan(1_500);
  expect(list.find((one) => one.id === 'billing')?.available).toBe(false);
  expect(list.filter((one) => one.available)).toHaveLength(5);
  servers.close();
  silent.close();
});
