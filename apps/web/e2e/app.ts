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

export async function startTestServer(page: Page, app: App, name: string, rate = '10') {
  await page.goto(`${app.url}/test-servers`);
  await page.getByText(name, { exact: true }).first().click();
  if (rate !== '10') await page.getByText(rate, { exact: true }).click();
  await page.getByRole('button', { name: 'Start and connect' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

export const editor = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
export const rows = (page: Page) => page.getByRole('grid', { name: 'Messages' }).getByRole('row');
