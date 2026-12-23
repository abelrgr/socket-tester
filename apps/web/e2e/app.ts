import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

export const PASSWORD = 'only-for-tests';
const MAIN = new URL('../../server/src/main.ts', import.meta.url).pathname;

export interface App {
  url: string;
  directory: string;
  stop: () => Promise<void>;
  start: (port?: string) => Promise<void>;
}

async function launch(settings: Record<string, string>): Promise<App> {
  const directory = mkdtempSync(join(tmpdir(), 'st-e2e-'));
  let child: ChildProcess;
  const app: App = {
    url: '',
    directory,
    start: async (port = '0') => {
      child = spawn(process.execPath, [MAIN], {
        env: {
          ...process.env,
          PORT: port,
          DATA_DIR: directory,
          SOCKET_TESTER_PASSWORD: PASSWORD,
          ...settings,
        },
      });
      app.url = await new Promise((resolve, reject) => {
        let output = '';
        const read = (chunk: Buffer) => {
          output += chunk;
          const url = /is at (\S+)/.exec(output)?.[1];
          if (url) resolve(url);
        };
        child.stdout?.on('data', read);
        child.stderr?.on('data', read);
        child.once('exit', () => reject(new Error(output)));
      });
    },
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill();
      }),
  };
  await app.start();
  return app;
}

/** A server of its own for each test, and a page that fails the test when something breaks inside it. */
export const test = base.extend<{ app: App; settings: Record<string, string>; inside: Page }>({
  settings: [{}, { option: true }],
  app: async ({ settings }, use) => {
    const app = await launch(settings);
    await use(app);
    await app.stop();
    rmSync(app.directory, { recursive: true });
  },
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      // Chrome writes a line for every answer that is not 2xx and for a server that is away. Those are expected.
      if (
        message.type() === 'error' &&
        !/Failed to load resource|WebSocket connection to/.test(message.text())
      ) {
        problems.push(message.text());
      }
    });
    await use(page);
    expect(problems).toEqual([]);
  },
  inside: async ({ app, page }, use) => {
    await page.goto(app.url);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Open Socket Tester' }).click();
    await expect(page.getByRole('heading', { name: 'Paste an address to connect' })).toBeVisible();
    await use(page);
  },
});
export { expect };

export async function startTestServer(page: Page, app: App, name: string, rate?: '10' | '1,000') {
  await page.goto(`${app.url}/test-servers`);
  await page.getByText(name, { exact: true }).first().click();
  if (rate) await page.getByText(rate, { exact: true }).click();
  await page.getByRole('button', { name: 'Start and connect' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

export const editor = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
export const rows = (page: Page) => page.getByRole('grid', { name: 'Messages' }).getByRole('row');

/** From the panel to Settings: a key of Anthropic, one of its models, save, and back. */
export async function useClaudeKey(page: Page, key = `sk-ant-${'test'.repeat(5)}`) {
  await page.route('https://api.anthropic.com/v1/models**', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        data: [
          { type: 'model', id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: null },
          { type: 'model', id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', capabilities: null },
        ],
        has_more: false,
        first_id: null,
        last_id: null,
      },
    }),
  );
  await page.getByRole('link', { name: 'Set up AI' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByLabel('Your Anthropic API key').fill(key);
  await settings.getByRole('button', { name: 'Use key' }).click();
  await expect(settings.getByLabel('Your Anthropic API key')).toHaveValue(
    `${'*'.repeat(16)}${key.slice(-4)}`,
  );
  await settings.getByText('Claude Opus 5.6', { exact: true }).click();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settings.getByText('Saved. The next question goes to Claude Opus 5.6.')).toBeVisible();
  await settings.getByRole('button', { name: 'Close' }).click();
}

/** What Claude would answer, in the same pieces that its API sends. */
export async function answerWith(page: Page, answer: object) {
  const asked: { key: string | undefined; body: Record<string, unknown> }[] = [];
  await page.route('https://api.anthropic.com/v1/messages**', async (route) => {
    const request = route.request();
    asked.push({ key: request.headers().authorization, body: request.postDataJSON() });
    const text = JSON.stringify(answer);
    const usage = { input_tokens: 1_200, output_tokens: 0 };
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-6',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage,
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      ...(text.match(/[\s\S]{1,40}/g) ?? []).map((part) => ({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: part },
      })),
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 300 },
      },
      { type: 'message_stop' },
    ];
    await route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' },
      body: events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
    });
  });
  return asked;
}
