import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Job, RecordingInfo } from '@socket-tester/schema';
import { describe, expect, it } from 'vitest';
import { type Browser, signedIn, start, testServer, until } from './helpers.ts';

const get = async (browser: Browser, path: string) => (await browser.fetch(path)).body;
const lastSeq = async (browser: Browser, id: string) =>
  (await get(browser, `/api/connections/${id}`)).lastSeq;

async function orders(browser: Browser, options = '&rate=100') {
  const { config, examples } = await testServer(browser, 'orders');
  const { id } = await browser.connect({
    ...config,
    name: 'Orders',
    url: config.url + options,
    onOpen: [examples[0]],
  });
  await until(async () => (await lastSeq(browser, id)) > 20);
  return id;
}

async function finished<K extends Job['kind']>(browser: Browser, job: { id: string }, _kind: K) {
  const isOver = (one: Job) => (one.kind === 'comparison' ? one.status : one.result.status) !== 'running';
  await until(async () => isOver(await get(browser, `/api/jobs/${job.id}`)), 12_000);
  return (await get(browser, `/api/jobs/${job.id}`)) as Extract<Job, { kind: K }>;
}

describe('recordings', () => {
  it('keep what already happened and what comes next, without gaps', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const live = browser.live();
    await live.status;
    const id = await orders(browser);
    const { body } = await browser.fetch(`/api/connections/${id}/recording`, 'POST', {
      name: 'Checkout bug',
    });
    expect(body.id).toBe('checkout-bug.session.jsonl');
    expect((await get(browser, `/api/connections/${id}`)).recording).toBe(body.id);
    expect((await get(browser, '/api/recordings'))[0]).toMatchObject({
      isActive: true,
      protocol: 'websocket',
    });
    const seen = await lastSeq(browser, id);
    await until(async () => (await lastSeq(browser, id)) > seen + 30);
    await browser.fetch(`/api/connections/${id}/recording`, 'DELETE');
    await until(() => live.events.some((event) => event.type === 'library'));

    const [info] = (await get(browser, '/api/recordings')) as RecordingInfo[];
    expect(info).toMatchObject({ id: body.id, name: 'Checkout bug', isActive: false });
    const messages = await get(browser, `/api/recordings/${body.id}/messages?limit=1000`);
    expect(messages).toHaveLength(info?.count ?? 0);
    const numbers = messages.map((message: { seq: number }) => message.seq);
    expect(numbers).toEqual(numbers.map((_: number, index: number) => index + 1));
    const page = await get(browser, `/api/recordings/${body.id}/messages?after=5&limit=3`);
    expect(page.map((message: { seq: number }) => message.seq)).toEqual([6, 7, 8]);

    // A file that was cut in the middle of a line still opens.
    const path = join(directory, 'recordings', body.id);
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.slice(0, -20));
    expect((await get(browser, '/api/recordings'))[0].count).toBe((info?.count ?? 0) - 1);

    const file = await browser.fetch(`/api/recordings/${body.id}/file`);
    expect(file.headers.get('content-disposition')).toContain(body.id);
    const added = await browser.fetch('/api/recordings', 'POST', text);
    expect(added.body.id).toBe('checkout-bug-2.session.jsonl');
    expect((await browser.fetch('/api/recordings', 'POST', '{"a":1}')).status).toBe(400);
    expect((await browser.fetch(`/api/recordings/${added.body.id}`, 'DELETE')).status).toBe(204);
    for (const bad of ['..%2Faccess.json', 'x.session.jsonl']) {
      expect((await browser.fetch(`/api/recordings/${bad}/messages`)).status).toBe(404);
    }
  });

  it('are finished when the session is deleted and when the server stops', async () => {
    const { origin, directory, stop } = await start();
    const browser = await signedIn(origin);
    const [first, second] = [await orders(browser), await orders(browser)];
    for (const [id, name] of [
      [first, 'one'],
      [second, 'two'],
    ]) {
      await browser.fetch(`/api/connections/${id}/recording`, 'POST', { name });
    }
    await browser.fetch(`/api/connections/${first}`, 'DELETE');
    await stop();
    for (const name of ['one', 'two']) {
      const lines = readFileSync(join(directory, 'recordings', `${name}.session.jsonl`), 'utf8')
        .trim()
        .split('\n');
      expect(lines.length).toBeGreaterThan(20);
      expect(() => lines.map((line) => JSON.parse(line))).not.toThrow();
    }
  });

  it('keep the chat with the AI in the same file', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const id = await orders(browser);
    const { body } = await browser.fetch(`/api/connections/${id}/recording`, 'POST', { name: 'Chat' });
    const url = `/api/recordings/${body.id}`;
    const said = (title: string) => ({
      at: 1,
      model: 'm',
      question: 'Why?',
      answer: { title, answer: 'A', basedOn: [1], kind: 'none', name: '', content: '' },
    });
    // While it is written, when it is finished, and after a file that was cut in the middle of a line.
    expect((await browser.fetch(`${url}/chat`, 'POST', [said('one'), said('two')])).status).toBe(204);
    await until(async () => (await lastSeq(browser, id)) > 60);
    await browser.fetch(`/api/connections/${id}/recording`, 'DELETE');
    await browser.fetch(`${url}/chat`, 'POST', [said('three')]);
    const path = join(directory, 'recordings', body.id);
    writeFileSync(path, readFileSync(path, 'utf8').trimEnd().concat('\n{"seq":99'));
    await browser.fetch(`${url}/chat`, 'POST', [said('four')]);
    const chat = await get(browser, `${url}/chat`);
    expect(chat).toEqual(['one', 'two', 'three', 'four'].map(said));

    // The messages are the same as without it.
    const [info] = (await get(browser, '/api/recordings')) as RecordingInfo[];
    const messages = await get(browser, `${url}/messages?limit=1000`);
    expect(info).toMatchObject({ chat: 4, count: messages.length });
    const numbers = messages.map((message: { seq: number }) => message.seq);
    expect(numbers).toEqual(numbers.map((_: number, index: number) => index + 1));

    // It travels with the file.
    const file = (await browser.fetch(`${url}/file`)).body.replace('{"seq":99\n', '');
    const added = await browser.fetch('/api/recordings', 'POST', file);
    expect(await get(browser, `/api/recordings/${added.body.id}/chat`)).toEqual(chat);

    expect((await browser.fetch(`${url}/chat`, 'POST', [{ question: 'x' }])).status).toBe(400);
    expect((await browser.fetch('/api/recordings/no.session.jsonl/chat', 'POST', [said('x')])).status).toBe(
      404,
    );
  });

  it('change their name and nothing else', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const id = await orders(browser);
    const { body } = await browser.fetch(`/api/connections/${id}/recording`, 'POST', { name: 'Señal ñ' });
    const url = `/api/recordings/${body.id}`;
    const early = await browser.fetch(url, 'PATCH', { name: 'Too soon' });
    expect(early).toMatchObject({ status: 409, body: { error: { code: 'IS_RECORDING' } } });
    await browser.fetch(`/api/connections/${id}/recording`, 'DELETE');

    const path = join(directory, 'recordings', body.id);
    const lines = () => readFileSync(path, 'utf8').split('\n');
    const before = lines();
    // Several at once, with a chat in the middle: nothing is lost and the last name stays.
    const exchange = {
      at: 1,
      model: 'm',
      question: 'Why?',
      answer: { title: 'T', answer: 'A', basedOn: [], kind: 'none', name: '', content: '' },
    };
    const all = await Promise.all([
      browser.fetch(url, 'PATCH', { name: 'A' }),
      browser.fetch(`${url}/chat`, 'POST', [exchange]),
      browser.fetch(url, 'PATCH', { name: '  Pago "raro" 日本  ' }),
    ]);
    expect(all.map((one) => one.status)).toEqual([204, 204, 204]);
    const after = lines();
    expect(after.slice(1, before.length - 1)).toEqual(before.slice(1, -1));
    expect(await get(browser, `${url}/chat`)).toEqual([exchange]);
    const { startedAt, config } = JSON.parse(before[0] ?? '');
    expect(JSON.parse(after[0] ?? '')).toMatchObject({ startedAt, config });
    expect(readdirSync(join(directory, 'recordings'))).toEqual([body.id]);
    await browser.fetch(url, 'PATCH', { name: 'Pago "raro" 日本' });
    expect((await get(browser, '/api/recordings'))[0]).toMatchObject({
      id: body.id,
      name: 'Pago "raro" 日本',
    });
    const { headers } = await browser.fetch(`${url}/file`);
    expect(headers.get('content-disposition')).toBe('attachment; filename="pago-raro.session.jsonl"');

    expect((await browser.fetch(url, 'PATCH', { name: '  ' })).status).toBe(400);
    expect((await browser.fetch('/api/recordings/no.session.jsonl', 'PATCH', { name: 'x' })).status).toBe(
      404,
    );
  });

  it('are not kept on a public server', async () => {
    const { origin, directory } = await start({ SOCKET_TESTER_MODE: 'public' });
    const browser = await signedIn(origin);
    const id = await orders(browser);
    const answer = await browser.fetch(`/api/connections/${id}/recording`, 'POST', { name: 'x' });
    expect([answer.status, answer.body.error.code]).toEqual([409, 'NOT_HERE']);
    expect(await get(browser, '/api/recordings')).toEqual([]);
    expect(readdirSync(directory)).toEqual(['access.json']);
  });
});

describe('scenarios', () => {
  it('are made from a recording, run, fail and accept a new value', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const live = browser.live();
    await live.status;
    const id = await orders(browser);
    await browser.fetch(`/api/connections/${id}/recording`, 'POST', { name: 'Orders' });
    await browser.fetch(`/api/connections/${id}/recording`, 'DELETE');
    const { body } = await browser.fetch('/api/scenarios', 'POST', {
      name: 'From recording',
      recording: 'orders.session.jsonl',
    });
    expect(body.id).toBe('from-recording.scenario.yaml');
    const good = await finished(browser, await runOf(browser, body.id), 'run');
    expect(good.result).toMatchObject({ status: 'passed', name: 'From recording' });
    expect(live.events.filter((event) => event.type === 'job').length).toBeGreaterThan(2);
    // Its messages can be looked at afterwards, and the next run takes its place.
    expect((await get(browser, `/api/connections/${good.connection}`)).state).toBe('closed');
    await finished(browser, await runOf(browser, body.id), 'run');
    expect((await browser.fetch(`/api/connections/${good.connection}`)).status).toBe(404);

    const { config } = await testServer(browser, 'echo');
    await browser.fetch('/api/saved', 'POST', { name: 'Echo', config });
    const text =
      'connect: echo.ws.yaml\nsteps:\n  - send: { a: 1 } # one\n  - expect: { a: 2 }\n    within: 50ms\n';
    const { id: file } = (await browser.fetch('/api/scenarios', 'POST', { name: 'Mine', text })).body;
    const bad = await finished(browser, await runOf(browser, file), 'run');
    const [mismatch] = bad.result.steps[1]?.mismatches ?? [];
    expect(mismatch).toEqual({ path: ['a'], expected: 2, actual: 1 });
    await browser.fetch(`/api/scenarios/${file}/accept`, 'POST', {
      step: 1,
      path: mismatch?.path,
      value: mismatch?.actual,
    });
    expect((await get(browser, `/api/scenarios/${file}`)).text).toBe(
      `name: Mine\n${text.replace('a: 2', 'a: 1')}`,
    );
    expect((await finished(browser, await runOf(browser, file), 'run')).result.status).toBe('passed');
  });

  const runOf = async (browser: Browser, id: string) =>
    (await browser.fetch(`/api/scenarios/${id}/run`, 'POST')).body;

  it('take steps from a session, and keep a file with mistakes', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const id = await orders(browser);
    const { body } = await browser.fetch('/api/scenarios', 'POST', { name: 'Steps', connection: id, seq: 2 });
    const received = (await get(browser, `/api/connections/${id}/messages`)).messages.find(
      (message: { data: string }) => message.data.includes('order.created'),
    );
    await browser.fetch(`/api/scenarios/${body.id}/steps`, 'POST', { connection: id, seq: received.seq });
    const { text } = await get(browser, `/api/scenarios/${body.id}`);
    expect(text).toMatch(/- send:\n\s+type: subscribe/);
    expect(text).toMatch(/- expect:\n\s+type: order.created\n\s+order: A-7731/);

    await browser.fetch(`/api/scenarios/${body.id}`, 'PUT', { text: 'connect: a\nsteps:\n  - nothing: 1\n' });
    expect((await get(browser, '/api/scenarios'))[0].problem).toMatch(/^Line 3: Each step/);
    const run = await browser.fetch(`/api/scenarios/${body.id}/run`, 'POST');
    expect([run.status, run.body.error.code]).toEqual([400, 'BAD_FILE']);
    await browser.fetch(`/api/scenarios/${body.id}`, 'PUT', {
      text: 'connect: a.ws.yaml\nsteps:\n  - wait: 1s\n',
    });
    expect((await browser.fetch(`/api/scenarios/${body.id}/run`, 'POST')).body.error.message).toBe(
      'There is no saved connection called a.ws.yaml',
    );
  });

  it('can be stopped, and belong to one visitor on a public server', async () => {
    const { origin } = await start({ SOCKET_TESTER_MODE: 'public' });
    const [mine, other] = [await signedIn(origin), await signedIn(origin)];
    const { config } = await testServer(mine, 'echo');
    const text = `connect: ${JSON.stringify(config)}\nsteps:\n  - wait: 1m\n`;
    const { id } = (await mine.fetch('/api/scenarios', 'POST', { name: 'Long', text })).body;
    expect(await get(other, '/api/scenarios')).toEqual([]);
    const job = await runOf(mine, id);
    expect((await other.fetch(`/api/jobs/${job.id}`)).status).toBe(404);
    expect((await other.fetch(`/api/jobs/${job.id}`, 'DELETE')).status).toBe(404);
    await until(async () => (await get(mine, `/api/jobs/${job.id}`)).result.steps[0].status === 'running');
    await mine.fetch(`/api/jobs/${job.id}`, 'DELETE');
    expect((await finished(mine, job, 'run')).result.problem).toBe('It was stopped.');
  });

  it('run from the command of the image too', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const { config } = await testServer(browser, 'echo');
    const text = (expected: string) =>
      `connect: ${JSON.stringify(config)}\nsteps:\n  - send: hi\n  - expect: { data: ${expected} }\n    within: 100ms\n`;
    await browser.fetch('/api/scenarios', 'POST', { name: 'Good', text: text('hi') });
    const main = new URL('../src/main.ts', import.meta.url).pathname;
    const folder = join(directory, 'scenarios');
    // Not the version that waits, because the server it connects to lives in this same program.
    const run = () =>
      new Promise<{ code: number; output: string }>((resolve) => {
        const child = execFile(process.execPath, [main, 'run', folder], (_error, output) =>
          resolve({ code: child.exitCode ?? -1, output }),
        );
      });
    expect(await run()).toMatchObject({ code: 0, output: expect.stringContaining('1 scenario passed') });
    await browser.fetch('/api/scenarios', 'POST', { name: 'Bad', text: text('bye') });
    const { code, output } = await run();
    expect(code).toBe(1);
    expect(output).toContain('Expected data to be "bye", and it is "hi".');
  });
});

describe('comparisons', () => {
  it('say what is different on another server', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { config, examples } = await testServer(browser, 'orders');
    const { id } = await browser.connect({ ...config, name: 'Shop', url: `${config.url}&rate=1` });
    await until(async () => (await get(browser, `/api/connections/${id}`)).state === 'open');
    for (const example of examples.slice(1))
      await browser.fetch(`/api/connections/${id}/messages`, 'POST', example);
    await until(async () => (await lastSeq(browser, id)) >= 5);
    const recording = (await browser.fetch(`/api/connections/${id}/recording`, 'POST', { name: 'Shop' })).body
      .id;
    await browser.fetch(`/api/connections/${id}/recording`, 'DELETE');

    const compare = async (more: object) => {
      const { status, body } = await browser.fetch('/api/comparisons', 'POST', { recording, ...more });
      expect(status).toBe(201);
      return finished(browser, body, 'comparison');
    };
    const same = await compare({});
    expect(same.status).toBe('done');
    expect(same.rows.map((row) => `${row.type} ${row.kind}`)).toEqual(['pong same', 'order.cancelled same']);
    const echo = await testServer(browser, 'echo');
    const other = await compare({ url: echo.config.url });
    expect(other.rows.filter((row) => row.kind === 'missing').map((row) => row.type)).toEqual([
      'pong',
      'order.cancelled',
    ]);
    const down = await compare({ url: 'ws://127.0.0.1:1/' });
    expect(down).toMatchObject({ status: 'failed', problem: 'Nothing is listening on that port.' });
  }, 20_000);
});
