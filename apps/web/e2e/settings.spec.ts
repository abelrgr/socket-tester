import { expect, PASSWORD, startTestServer, test } from './app.ts';

test('the password: wrong, right, and out from another browser', async ({ app, page, browser }) => {
  await page.goto(`${app.url}/docs/api`);
  await page.getByLabel('Password').fill('wrong-one');
  await page.getByRole('button', { name: 'Open Socket Tester' }).click();
  await expect(page.getByRole('alert')).toHaveText('That is not the password.');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  // It continues where the person was going.
  await expect(page.getByRole('heading', { name: 'API', level: 1 })).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await other.goto(app.url);
  await other.getByLabel('Password').fill(PASSWORD);
  await other.keyboard.press('Enter');
  await expect(other.getByRole('heading', { name: 'Paste an address to connect' })).toBeVisible();

  await page.goto(`${app.url}/new?settings=access`);
  await page.getByRole('button', { name: 'Sign out' }).last().click();
  await expect(other.getByText('This server is protected with a password.')).toBeVisible();
  await page.getByLabel('Name of a new key').fill('ci');
  await page.getByRole('button', { name: 'Create key' }).click();
  const key = (await page.getByText(/^st_/).textContent()) ?? '';
  const answer = await fetch(`${app.url}/api/connections`, { headers: { authorization: `Bearer ${key}` } });
  expect(answer.status).toBe(200);
});

test('theme, mode and language stay after a reload', async ({ inside: page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByText('Dusk').click();
  expect(await background()).toBe('rgb(247, 243, 248)');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe('rgb(23, 18, 28)');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+,');
  await page.getByText('Light', { exact: true }).click();
  expect(await background()).toBe('rgb(247, 243, 248)');
  await page.getByText('Español').click();
  await expect(page.getByRole('dialog', { name: 'Ajustes' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Pega una dirección para conectar' })).toBeVisible();
  expect(await background()).toBe('rgb(247, 243, 248)');
});

test('every setting stays after a reload', async ({ inside: page, app }) => {
  await page.route('http://localhost:9/api/tags', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { models: [{ name: 'gemma' }, { name: 'qwen' }] },
    }),
  );
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const open = (section: string) => page.goto(`${app.url}/new?settings=${section}`);

  await open('general');
  await settings.getByText('Grove', { exact: true }).click();
  await settings.getByText('Dark', { exact: true }).click();
  await settings.getByRole('switch', { name: 'Compact rows' }).click();
  await settings.getByText('Difference', { exact: true }).click();
  await open('connections');
  await settings.getByRole('switch', { name: 'Reconnect automatically' }).click();
  await settings.getByLabel('Give up connecting after').selectOption('30000');
  await settings.getByLabel('Ping every').selectOption('0');
  await open('variables');
  await settings.getByRole('button', { name: 'Add environment' }).click();
  await expect(settings.getByLabel('Name', { exact: true })).toHaveValue('New environment');
  await settings.getByRole('button', { name: 'Add variable' }).click();
  await settings.getByLabel('Variable name').fill('REGION');
  await settings.getByLabel('Value of REGION').fill('eu');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await open('ai');
  await settings.getByText('This computer', { exact: true }).click();
  await settings.getByLabel('Address of Ollama').fill('http://localhost:9');
  await settings.getByLabel('Address of Ollama').blur();
  await settings.getByText('qwen', { exact: true }).click();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();

  await open('general');
  await page.reload();
  await expect(settings.getByRole('radio', { name: 'Grove' }).or(settings.getByLabel('Grove'))).toBeChecked();
  await expect(settings.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expect(settings.getByRole('switch', { name: 'Compact rows' })).toBeChecked();
  await expect(settings.getByRole('radio', { name: 'Difference' })).toBeChecked();
  await open('connections');
  await expect(settings.getByRole('switch', { name: 'Reconnect automatically' })).not.toBeChecked();
  await expect(settings.getByLabel('Give up connecting after')).toHaveValue('30000');
  await expect(settings.getByLabel('Ping every')).toHaveValue('0');
  await open('variables');
  await expect(settings.getByLabel('Name', { exact: true })).toHaveValue('New environment');
  await expect(settings.getByLabel('Value of REGION')).toHaveValue('eu');
  await open('ai');
  await expect(settings.getByText('In use: qwen')).toBeVisible();
  await expect(settings.getByLabel('Address of Ollama')).toHaveValue('http://localhost:9');
  await expect(settings.getByRole('radio', { name: 'qwen' })).toBeChecked();
});

test('about, and Back closes the settings', async ({ inside: page }) => {
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'About' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toContainText('Version 2.0.0');
  await expect(dialog).toContainText('Free software, under the MIT license.');
  await expect(dialog.getByRole('link')).toHaveText([
    'abelgalloruiz.me',
    'GitHub',
    'LinkedIn',
    'abelgalloruiz@gmail.com',
  ]);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
});

test('search goes anywhere from the keyboard', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('docker');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Install with Docker' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('echo');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Echo', level: 1 })).toBeVisible();
});

test('documentation: search and links between pages', async ({ inside: page, app }) => {
  await page.goto(`${app.url}/docs/first-connection`);
  await page.getByRole('link', { name: 'these are the usual reasons' }).click();
  await expect(page.getByRole('heading', { name: 'It does not connect' })).toBeVisible();
  await page.getByLabel('Search the documentation').fill('1008');
  const links = page.getByRole('navigation', { name: 'Documentation' }).getByRole('link');
  await expect(links).toHaveText(['It keeps disconnecting']);
  await links.click();
  await expect(page.getByRole('cell', { name: /cut without a goodbye/ })).toBeVisible();
});

test('export and import', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Saved' })).toBeVisible();
  await page.goto(`${app.url}/new?settings=data`);
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  const file = await (await waiting).path();
  await page.getByLabel('Import a file').setInputFiles(file);
  await expect(page.getByText('Added 1 connections and 1 environments.')).toBeVisible();
});

test.describe('without a password', () => {
  test.use({ settings: { SOCKET_TESTER_PASSWORD: 'off' } });
  test('opens directly and says so', async ({ app, page }) => {
    await page.goto(app.url);
    await expect(page.getByRole('heading', { name: 'Paste an address to connect' })).toBeVisible();
    await page.goto(`${app.url}/new?settings=access`);
    await expect(page.getByText('This server has no password')).toBeVisible();
  });
});
