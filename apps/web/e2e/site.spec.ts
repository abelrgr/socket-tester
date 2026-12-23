import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect } from '@playwright/test';

/** The website of the project, in the folder `site`. It is only files, as GitHub Pages serves them. */
const ROOT = new URL('../../../', import.meta.url).pathname;
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  svg: 'image/svg+xml',
  png: 'image/png',
};

const test = base.extend<{ site: string }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads what it needs from here
  site: async ({}, use) => {
    const server = createServer(async (request, response) => {
      const path = new URL(request.url ?? '/', 'http://x').pathname.replace(/\/$/, '/index.html');
      const file = await readFile(`${ROOT}site${path}`).catch(() => null);
      response.writeHead(file ? 200 : 404, { 'content-type': TYPES[path.split('.').at(-1) ?? ''] ?? '' });
      response.end(file);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    server.close();
  },
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('response', (response) => {
      if (response.status() === 404) problems.push(response.url());
    });
    // The page has to work without the fonts too, and the tests do not depend on the internet.
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
    await use(page);
    expect(problems).toEqual([]);
  },
});

test('its controls show what the app does', async ({ page, site }) => {
  await page.goto(site);
  await expect(page.getByRole('heading', { name: 'Stopped at step 4 of 5' })).toBeVisible();
  await page.getByRole('button', { name: 'Closed port' }).click();
  await expect(page.getByRole('heading', { name: 'Stopped at step 2 of 5' })).toBeVisible();
  await expect(page.getByText('Nothing is listening on that port.')).toBeVisible();
  await page.getByRole('button', { name: 'All good' }).click();
  await expect(page.locator('.diagnosis li').filter({ hasText: 'Passed' })).toHaveCount(5);

  await page.getByRole('button', { name: 'Drop it' }).click();
  await expect(page.getByText('Gets nothing')).toBeVisible();

  const line = page.locator('#line');
  await line.scrollIntoViewIfNeeded();
  await expect(line.locator('.cut').first()).toBeAttached();
  await page.getByRole('button', { name: 'Cuts' }).click();
  await expect(line.locator('.cut')).toHaveCount(0);
  await page.getByRole('button', { name: 'Silences' }).click();
  await expect(page.getByText('A good day: everything arrives, once and in time.')).toBeVisible();
  // It moves, and it can be stopped.
  const picture = () => line.innerHTML();
  const before = await picture();
  await expect.poll(picture).not.toBe(before);
  await page.getByRole('button', { name: 'Pause' }).click();
  const stopped = await picture();
  await page.waitForTimeout(700);
  expect(await picture()).toBe(stopped);
});

test('it does not move for who asked for less motion', async ({ page, site }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(site);
  const line = page.locator('#line');
  await line.scrollIntoViewIfNeeded();
  const before = await line.innerHTML();
  await page.waitForTimeout(700);
  expect(await line.innerHTML()).toBe(before);
  await expect(page.locator('#pause')).toBeHidden();
});

for (const width of [1280, 360]) {
  test(`no accessibility problems and nothing past the edge at ${width} px`, async ({ page, site }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(site);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((one) => `${one.id} ${one.nodes[0]?.html.slice(0, 120)}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('it can still be read, without controls that do nothing', async ({ page, site }) => {
    await page.goto(site);
    await expect(page.getByRole('heading', { name: 'Stopped at step 4 of 5' })).toBeVisible();
    await expect(page.getByRole('button')).toHaveCount(0);
  });
});

test('its links to the project exist', async ({ page, site }) => {
  await page.goto(site);
  const links = await page
    .locator('a')
    .evaluateAll((all) => all.map((one) => one.getAttribute('href') ?? ''));
  for (const link of links.filter((one) => one.startsWith('#'))) {
    await expect(page.locator(link), link).toHaveCount(1);
  }
  const readme = await readFile(`${ROOT}README.md`, 'utf8');
  const online = await page.getByRole('link', { name: 'Try it online' }).getAttribute('href');
  expect(readme).toContain(`(${online})`);
  const install = (await page.locator('#commands').innerText()).split('\n');
  for (const command of install) expect(readme).toContain(command);
  for (const image of readme.matchAll(/\]\((site\/[^)]+)\)/g)) {
    expect(existsSync(ROOT + image[1]), image[1]).toBe(true);
  }
});
