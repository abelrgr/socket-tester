import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect, it } from 'vitest';
import { cleanup, signedIn, start, testServer, until } from './helpers.ts';

async function agent(origin: string, key?: string) {
  const client = new Client({ name: 'test', version: '1' });
  const headers = key ? { authorization: `Bearer ${key}` } : {};
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers } }),
  );
  cleanup(() => client.close());
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content as { type: string; text: string }[];
    if (result.isError) throw new Error(first?.text);
    try {
      return JSON.parse(first?.text ?? '');
    } catch {
      return first?.text;
    }
  };
}

it('an agent connects, sends, waits and leaves tests behind', async () => {
  const { origin } = await start();
  const browser = await signedIn(origin);
  const { token } = (await browser.fetch('/api/access/keys', 'POST', { name: 'Agent' })).body;
  const tool = await agent(origin, token);

  const { config } = await testServer(browser, 'orders');
  const opened = await tool('connect', { url: config.url, settings: { name: 'By the agent' } });
  expect(opened).toMatchObject({ state: 'open', protocol: 'websocket' });
  // The person sees it too.
  const seen = (await browser.fetch('/api/connections')).body;
  expect(seen.map((one: { id: string }) => one.id)).toContain(opened.id);

  const { after } = await tool('send', { session: opened.id, message: { type: 'subscribe', id: 's-1' } });
  const answer = await tool('wait_for_message', {
    session: opened.id,
    after,
    expect: { type: 'subscribed' },
  });
  expect(JSON.parse(answer.data)).toMatchObject({ id: 's-1' });
  const none = await tool('wait_for_message', { session: opened.id, expect: { type: 'nope' }, withinMs: 60 });
  expect(none).toContain('No message like that');
  const { messages } = await tool('read_messages', { session: opened.id, after: 0, limit: 2 });
  expect(messages).toHaveLength(2);

  const mock = await tool('save_mock', {
    name: 'Shop',
    text: 'rules:\n  - when: { type: ping }\n    reply: { type: pong, id: $id }\n',
  });
  expect(mock).toMatchObject({ file: 'shop.mock.yaml', problem: null });
  const wrong = await tool('save_scenario', { name: 'Ping', text: 'steps: 1' });
  expect(wrong.problem).toContain('Line 1');
  const text = `connect: { protocol: websocket, url: "${mock.url}" }\nsteps:\n  - send: { type: ping, id: 4 }\n  - expect: { type: pong, id: 4 }\n`;
  await tool('save_scenario', { name: 'Ping', text, file: wrong.id });
  expect(await tool('read_file', { file: wrong.id })).toBe(text);
  expect(await tool('run_scenario', { file: wrong.id })).toMatchObject({ status: 'passed' });
  expect(await tool('list')).toMatchObject({
    mocks: [{ id: 'shop.mock.yaml' }],
    scenarios: [{ id: 'ping.scenario.yaml' }],
  });

  const failed = await tool('connect', { url: 'ws://127.0.0.1:1/' });
  expect(failed).toMatchObject({ state: 'failed' });
  await expect(tool('send', { session: 'nope', message: 'x' })).rejects.toThrow('does not exist');
  await tool('close', { session: opened.id });
  await until(async () => (await browser.fetch(`/api/connections/${opened.id}`)).body.state === 'closed');
});

it('needs a key, and does not exist on a public server', async () => {
  const { origin } = await start();
  const browser = await signedIn(origin);
  await expect(agent(origin)).rejects.toThrow();
  await expect(agent(origin, 'st_wrong')).rejects.toThrow();
  // The cookie of a browser is not enough, so a page cannot use it.
  expect((await browser.fetch('/mcp', 'POST', {})).status).toBe(401);
  expect((await browser.fetch('/mcp', 'POST', {}, { origin: 'https://other.example' })).status).toBe(403);
  const open = await start({ SOCKET_TESTER_MODE: 'public', SOCKET_TESTER_PASSWORD: 'off' });
  await expect(agent(open.origin)).rejects.toThrow();
  const local = await start({ SOCKET_TESTER_PASSWORD: 'off' });
  expect(await (await agent(local.origin))('list')).toMatchObject({ sessions: [] });
});
