import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { WebSocket } from 'ws';
import { answerWith, editor, expect, rows, startTestServer, test, useClaudeKey } from './app.ts';

const models = (settings: Locator) => settings.getByRole('radiogroup', { name: 'Models' }).getByRole('radio');

test('a mock server answers, changes and breaks', async ({ inside: page, app }) => {
  await page.getByRole('link', { name: 'Mocks' }).click();
  await page.getByLabel('Name of a new mock server').fill('Orders mock');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: 'Orders mock', level: 1 })).toBeVisible();
  const rules = page.getByRole('list', { name: 'Rules' }).getByRole('listitem');
  await expect(rules).toHaveCount(3);
  const address = await page.locator('code').filter({ hasText: '/mock/' }).textContent();
  const socket = new WebSocket(address ?? '');
  const got: string[] = [];
  socket.on('message', (data) => got.push(data.toString()));
  await new Promise((resolve) => socket.once('open', resolve));
  await expect(page.getByText('1 client', { exact: false }).first()).toBeVisible();
  socket.send('{"type":"ping","id":"7"}');
  await expect.poll(() => got).toContain('{"type":"pong","id":"7"}');
  await expect(rules.nth(1)).toContainText('Used: 1');
  socket.send('{"type":"nobody"}');
  await expect(page.getByText('No rule for this:')).toBeVisible();

  await page.getByRole('button', { name: 'Rule 2' }).click();
  await expect(page.getByRole('button', { name: 'Rule 2' })).toHaveAttribute('aria-pressed', 'false');
  const file = join(app.directory, 'mocks/orders-mock.mock.yaml');
  expect(readFileSync(file, 'utf8')).toContain('off: true');
  expect(readFileSync(file, 'utf8')).toContain('# The first rule that fits');
  const closed = new Promise((resolve) => socket.once('close', resolve));
  await page.getByRole('button', { name: 'Drop every client' }).click();
  expect(await closed).toBe(1006);
  await expect(page.getByText('Clients dropped: 1')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Orders mock', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Connect to it' }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('link', { name: 'Open session' }).click();
  await expect(rows(page).filter({ hasText: 'order.created' }).first()).toBeVisible();
});

test('a load test shows how it goes and compares with the last one', async ({ inside: page }) => {
  await page.getByRole('link', { name: 'Mocks' }).click();
  await page.getByLabel('Name of a new mock server').fill('Pong');
  await page.getByRole('button', { name: 'Create' }).click();
  const address = await page.locator('code').filter({ hasText: '/mock/' }).textContent();
  await page.getByRole('link', { name: 'Load' }).click();
  await page.getByRole('link', { name: 'Go to the scenarios' }).click();
  await page.getByLabel('Name of a new scenario').fill('Ping');
  await page.getByRole('button', { name: 'Create' }).click();
  const file = page.getByRole('textbox', { name: 'Scenario file' });
  await file.fill(
    `connect: { protocol: websocket, url: "${address}" }\nsteps:\n  - send: { type: ping, id: $turn }\n  - expect: { type: pong, id: $turn }\n`,
  );
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Load test' }).click();
  for (const [label, value] of [
    ['Come in, s', '1'],
    ['Stay, s', '2'],
    ['Leave, s', '1'],
  ] as const)
    await page.getByLabel(label).fill(value);
  await page.getByRole('button', { name: 'Run test' }).click();
  await expect(page.getByRole('heading', { name: 'Passed' })).toBeVisible({ timeout: 15_000 });
  const row = (name: string) => page.getByRole('row', { name });
  await expect(row('Clients connected')).toContainText('100 of 100');
  await page.getByText('Mobile 4G').click();
  await page.getByLabel('p95, in ms').fill('20');
  await page.getByRole('button', { name: 'Run test' }).click();
  await expect(page.getByRole('heading', { name: 'Failed', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/reached \d+ ms, over the limit of 20 ms/)).toBeVisible();
  // A bad network makes messages late. It never loses them.
  await expect(page.getByText('Why some failed')).toHaveCount(0);
  await page.getByRole('img', { name: /Line chart/ }).hover();
  await expect(page.getByText(/in this run, .* in the last one/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Failed', exact: true })).toBeVisible();
});

test('the AI answers with the key of the person, and the server never sees it', async ({
  inside: page,
  app,
}) => {
  const KEY = `sk-ant-${'test'.repeat(5)}`;
  const seen: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(app.url))
      seen.push(`${request.url()} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`);
  });
  await startTestServer(page, app, 'Echo');
  await editor(page).fill('{"type":"login","token":"very-private","user":"ana"}');
  await editor(page).press('Control+Enter');
  await expect(rows(page).filter({ hasText: 'login' })).toHaveCount(2);

  const asked = await answerWith(page, {
    title: 'The server repeats the login',
    answer: 'It sends back the same message.',
    basedOn: [2, 3, 999],
    kind: 'message',
    name: '',
    content: '{"type":"logout"}',
  });
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await useClaudeKey(page, KEY);
  await expect(page.locator('body')).not.toContainText(KEY);
  await panel.getByRole('button', { name: 'Draft message' }).click();
  await expect(panel.getByText('The server repeats the login')).toBeVisible();
  await expect(panel.getByText(/Messages shared: \d+\. Secrets hidden: [1-9]/)).toBeVisible();
  await expect(panel.getByText('Claude Opus 5.6', { exact: false })).toBeVisible();
  // A message that does not exist cannot be opened.
  await expect(panel.getByRole('button', { name: /^Message \d+$/ })).toHaveCount(2);

  expect(asked).toHaveLength(1);
  expect(asked[0]?.key).toBe(`Bearer ${KEY}`);
  expect(asked[0]?.body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default' });
  const sent = JSON.stringify(asked[0]?.body);
  expect(sent).toContain('ana');
  expect(sent).not.toContain('very-private');
  await panel.getByRole('button', { name: 'See what' }).click();
  await expect(panel.getByRole('region', { name: 'What is shared' })).toContainText('[hidden]');

  await panel.getByRole('button', { name: 'Put in the editor' }).click();
  await expect(editor(page)).toContainText('logout');
  await expect(rows(page).filter({ hasText: 'logout' })).toHaveCount(0);
  expect(seen.join('\n')).not.toContain(KEY);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('sk-ant');

  // Reloading keeps the key and the model, so it can be asked right away.
  await page.reload();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(panel.getByText('Claude Opus 5.6')).toBeVisible();
  await expect(panel.getByText('The server repeats the login')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Draft message' }).click();
  await expect(panel.getByText('The server repeats the login')).toHaveCount(2);
  expect(asked).toHaveLength(2);
  expect(asked[1]?.key).toBe(`Bearer ${KEY}`);

  // Another tab does not have it, and signing out forgets it.
  const other = await page.context().newPage();
  await other.goto(`${app.url}/new?settings=ai`);
  await expect(other.getByLabel('Your Anthropic API key')).toHaveValue('');
  await other.close();
  await page.goto(`${app.url}/new?settings=access`);
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByLabel('Password')).toBeVisible();
  const left = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  expect(left).not.toContain('sk-ant');
  expect(left).not.toContain('repeats the login');
});

test('the AI writes a mock, and says it plainly when the key is wrong', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await useClaudeKey(page);
  await page.route('https://api.anthropic.com/v1/messages**', (route) =>
    route.fulfill({
      status: 401,
      headers: { 'access-control-allow-origin': '*' },
      json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } },
    }),
  );
  await panel.getByRole('button', { name: 'Build mock' }).click();
  await expect(panel.getByRole('alert')).toHaveText(
    'The provider does not accept this key. Check it and add it again.',
  );
  // The question stays, to repeat it.
  await expect(panel.getByRole('region', { name: 'Conversation' }).getByText('Build mock')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Ask again' })).toBeVisible();
  await page.unroute('https://api.anthropic.com/v1/messages**');
  await answerWith(page, {
    title: 'One rule',
    answer: 'It answers ping.',
    basedOn: [],
    kind: 'mock',
    name: 'From AI',
    content: 'rules:\n  - when: { type: ping }\n    reply: { type: pong }\n',
  });
  await panel.getByRole('button', { name: 'Ask again' }).click();
  await panel.getByRole('button', { name: 'Create mock' }).click();
  await expect(page.getByRole('heading', { name: 'From AI', level: 1 })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Rules' }).getByRole('listitem')).toHaveCount(1);
});

test('a local model needs no key', async ({ inside: page, app }) => {
  await page.route('http://localhost:11434/api/tags', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { models: [{ name: 'gemma' }, { name: 'qwen' }] },
    }),
  );
  await page.route('http://localhost:11434/api/chat', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ model: 'gemma', stream: false });
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        message: {
          content: JSON.stringify({
            title: 'All good',
            answer: 'Yes.',
            basedOn: [],
            kind: 'none',
            name: '',
            content: '',
          }),
        },
      },
    });
  });
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await panel.getByRole('link', { name: 'Set up AI' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByText('This computer', { exact: true }).click();
  await expect(models(settings)).toHaveCount(2);
  await settings.getByText('gemma', { exact: true }).click();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.getByRole('button', { name: 'Close' }).click();
  await panel.getByLabel('Your question').fill('Is it fine?');
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(panel.getByText('All good')).toBeVisible();
});

test('another provider: its key, its models and its answer', async ({ inside: page, app }) => {
  const KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz';
  const cors = { 'access-control-allow-origin': '*' };
  const asked: Record<string, unknown>[] = [];
  await page.route('https://api.openai.com/v1/models', (route) =>
    route.request().headers().authorization === `Bearer ${KEY}`
      ? route.fulfill({
          headers: cors,
          json: {
            data: [
              { id: 'gpt-small', created: 1 },
              { id: 'gpt-big', created: 2 },
              { id: 'text-embedding-9', created: 3 },
            ],
          },
        })
      : route.fulfill({ status: 401, headers: cors, json: { error: { message: 'Incorrect API key' } } }),
  );
  await page.route('https://api.openai.com/v1/chat/completions', (route) => {
    asked.push(route.request().postDataJSON());
    const content = JSON.stringify({ title: 'All good', answer: 'Yes.', basedOn: [], kind: 'none' });
    const chunks = [
      { choices: [{ delta: { content }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 900, completion_tokens: 100 } },
    ];
    return route.fulfill({
      headers: { ...cors, 'content-type': 'text/event-stream' },
      body: `${chunks.map((one) => `data: ${JSON.stringify(one)}\n\n`).join('')}data: [DONE]\n\n`,
    });
  });
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await panel.getByRole('link', { name: 'Set up AI' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const save = settings.getByRole('button', { name: 'Save', exact: true });
  await settings.getByText('GPT', { exact: true }).click();
  const field = settings.getByLabel('Your OpenAI API key');
  await field.fill('wrong');
  await settings.getByRole('button', { name: 'Use key' }).click();
  await expect(settings.getByRole('alert')).toHaveText(
    'The provider does not accept this key. Check it and add it again.',
  );
  await field.fill(KEY);
  await settings.getByRole('button', { name: 'Use key' }).click();

  // The key is in place, hidden, and its models are there. None is chosen.
  await expect(field).toHaveValue(`${'*'.repeat(16)}wxyz`);
  expect(await page.content()).not.toContain(KEY);
  await expect(models(settings)).toHaveCount(2);
  await expect(settings.getByRole('radiogroup').getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  // It can be done with the keyboard only.
  await expect(settings.getByRole('searchbox', { name: 'Model' })).toBeFocused();
  await page.keyboard.type('small');
  await expect(models(settings)).toHaveCount(2);
  await expect(settings.getByText('Use "small"')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(settings.getByRole('radio', { name: 'gpt-small' })).toBeChecked();

  // Choosing is not enough: AI starts when it is saved.
  await expect(settings.getByText('Not saved yet. AI is off.')).toBeVisible();
  await expect(page.getByText('AI is not set up yet')).toBeAttached();
  await save.click();
  await expect(settings.getByText('Saved. The next question goes to gpt-small.')).toBeVisible();

  // Looking at another provider changes nothing, and coming back finds it as it was.
  await settings.getByText('Claude', { exact: true }).click();
  await expect(settings.getByLabel('Your Anthropic API key')).toHaveValue('');
  await expect(settings.getByText('In use: gpt-small')).toBeVisible();
  await settings.getByText('GPT', { exact: true }).click();
  await expect(field).toHaveValue(`${'*'.repeat(16)}wxyz`);
  await expect(settings.getByRole('radio', { name: 'gpt-small' })).toBeChecked();

  // One that is not in the list can be typed. Until it is saved, the other one answers.
  await settings.getByRole('searchbox', { name: 'Model' }).fill('gpt-secret');
  await settings.getByText('Use "gpt-secret"').click();
  await expect(settings.getByText('Not saved yet. gpt-small is still in use.')).toBeVisible();
  await settings.getByRole('button', { name: 'Discard' }).click();
  await expect(settings.getByRole('radio', { name: 'gpt-small' })).toBeChecked();
  await settings.getByRole('searchbox', { name: 'Model' }).fill('gpt-secret');
  await page.keyboard.press('Enter');
  await save.click();
  await settings.getByRole('button', { name: 'Close' }).click();

  // The panel only has the conversation, and keeps all of it.
  await expect(panel.getByText('gpt-secret')).toBeVisible();
  await expect(panel.getByRole('searchbox')).toHaveCount(0);
  for (const question of ['Is it fine?', 'Are you sure?']) {
    await panel.getByLabel('Your question').fill(question);
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(panel.getByText(question)).toBeVisible();
    await expect(panel.getByLabel('Your question')).toHaveValue('');
  }
  await expect(panel.getByText('All good')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(panel.getByText('All good')).toHaveCount(2);
  expect(asked).toHaveLength(2);
  expect(asked[0]).toMatchObject({ model: 'gpt-secret', stream: true });
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('sk-proj');

  await panel.getByRole('link', { name: 'Change in Settings' }).click();
  await expect(settings.getByText('2,000 tokens used', { exact: false })).toBeVisible();
  await settings.getByRole('button', { name: 'Remove key' }).click();
  await expect(field).toHaveValue('');
  // With another key the model is chosen again.
  await field.fill(KEY);
  await settings.getByRole('button', { name: 'Use key' }).click();
  await expect(models(settings)).toHaveCount(2);
  await expect(settings.getByRole('radiogroup').getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(settings.getByText('Off. Choose who answers, and save.')).toBeVisible();
});

test('a long conversation scrolls alone, and the question stays in place', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await useClaudeKey(page);
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  const answer = 'A line of the answer.\n'.repeat(60);
  await answerWith(page, { title: 'Long', answer, basedOn: [], kind: 'none', name: '', content: '' });
  await panel.getByRole('button', { name: 'Explain error' }).click();
  await expect(panel.getByText('Long')).toBeVisible();
  await panel.getByRole('button', { name: 'Write test' }).click();
  await expect(panel.getByText('Long')).toHaveCount(2);
  // The last question is at the top, its answer is read from the start, and the place to write did not move.
  await expect(panel.getByRole('region', { name: 'Conversation' }).getByText('Write test')).toBeInViewport();
  await expect(panel.getByText('Long').last()).toBeInViewport();
  await expect(panel.getByLabel('Your question')).toBeInViewport();
  expect(await panel.evaluate((one) => one.scrollHeight - one.clientHeight)).toBe(0);
});

test('an answer that the browser cuts continues through this same computer', async ({
  inside: page,
  app,
}) => {
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await useClaudeKey(page);
  await page.route('https://api.anthropic.com/v1/messages**', (route) => route.abort('connectionfailed'));
  const passed: (string | undefined)[] = [];
  await page.route('**/api/ai/claude', async (route) => {
    passed.push(route.request().headers()['x-ai-key']);
    const text = JSON.stringify({
      title: 'Done',
      answer: 'Yes.',
      basedOn: [],
      kind: 'none',
      name: '',
      content: '',
    });
    const usage = { input_tokens: 1, output_tokens: 1 };
    const message = {
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-6',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage,
    };
    const events = [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage },
      { type: 'message_stop' },
    ];
    await route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'x-ai-relayed': '1' },
      body: events.map((one) => `event: ${one.type}\ndata: ${JSON.stringify(one)}\n\n`).join(''),
    });
  });
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await panel.getByRole('button', { name: 'Explain error' }).click();
  await expect(panel.getByText('Done')).toBeVisible({ timeout: 15_000 });
  expect(passed).toEqual([expect.stringMatching(/^Bearer sk-ant-/)]);
});

test('the chat is kept with its session: after a reload, in a recording and when saved alone', async ({
  inside: page,
  app,
}) => {
  await startTestServer(page, app, 'Orders feed');
  await expect(rows(page).nth(3)).toBeVisible();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await useClaudeKey(page);
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  const say = async (title: string) => {
    await page.unroute('https://api.anthropic.com/v1/messages**');
    await answerWith(page, { title, answer: 'Yes.', basedOn: [2], kind: 'none', name: '', content: '' });
    await panel.getByRole('button', { name: 'Explain error' }).click();
    await expect(panel.getByText(title)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Explain error' })).toBeEnabled();
  };
  await say('First answer');
  await page.reload();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(panel.getByText('First answer')).toBeVisible();

  // Recording takes what was said before, and what is said while it goes on.
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(panel.getByText('This chat is saved with the recording.')).toBeVisible();
  await say('Second answer');
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await panel.getByRole('link', { name: 'Open the recording' }).click();
  await expect(page.getByRole('button', { name: 'Make a scenario' })).toBeVisible();
  await expect(panel.getByText('First answer')).toBeVisible();
  await expect(panel.getByText('Second answer')).toBeVisible();
  await panel.getByRole('button', { name: 'Message 2' }).first().click();
  await expect(page.getByRole('heading', { name: 'subscribe' })).toBeVisible();
  // It goes on in the recording.
  await say('Third answer');
  const kept = await page.evaluate(async () => {
    const [one] = await (await fetch('/api/recordings')).json();
    return { chat: one.chat, all: await (await fetch(`/api/recordings/${one.id}/chat`)).json() };
  });
  expect(kept.chat).toBe(3);
  expect(kept.all.map((one: { answer: { title: string } }) => one.answer.title)).toEqual([
    'First answer',
    'Second answer',
    'Third answer',
  ]);
  expect(JSON.stringify(kept)).not.toContain('sk-ant');

  // In one step, without recording. And it can be read without a key.
  await page.goBack();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await say('Fourth answer');
  await panel.getByRole('button', { name: 'Save the session with this chat' }).click();
  await panel.getByRole('link', { name: 'Open the recording' }).click();
  await expect(panel.getByText('Fourth answer')).toBeVisible();
  const url = page.url();
  const other = await page.context().newPage();
  await other.goto(url);
  await expect(other.getByText('Fourth answer')).toBeVisible();
  await expect(other.getByRole('link', { name: 'Set up AI to go on' })).toBeVisible();
  await expect(other.getByRole('grid', { name: 'Messages' }).getByRole('row').nth(3)).toBeVisible();
});
