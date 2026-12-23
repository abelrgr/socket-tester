import { editor, expect, rows, startTestServer, test } from './app.ts';

test('orders: watch, filter, compare and send', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Orders feed', '10');
  await expect(rows(page).filter({ hasText: 'order.updated' }).first()).toBeVisible();
  await expect(page.getByText(/Round trip p50/)).toBeVisible();

  await page.getByRole('button', { name: 'ping', exact: true }).click();
  await expect(editor(page)).toContainText('"p-1"');
  await editor(page).press('Control+Enter');
  await page.getByLabel('Filter messages').fill('type:p');
  await expect(rows(page).filter({ hasText: 'pong' })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: 'pong' })).toContainText('ms');
  await expect(rows(page).filter({ hasText: 'order' })).toHaveCount(0);

  await page.getByLabel('Filter messages').fill('type:order.updated');
  await page.getByRole('grid').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  const detail = page.getByRole('complementary', { name: 'Selected message' });
  await expect(detail.getByRole('heading', { name: 'order.updated' })).toBeVisible();
  await detail.getByText('Diff', { exact: true }).click();
  await expect(detail.locator('pre')).toContainText('-   "status": "paid"');
  await expect(detail.locator('pre')).toContainText('+   "status": "packed"');
  await detail.getByText('Hex', { exact: true }).click();
  await expect(detail.locator('pre')).toContainText('0000  7b 22 74 79 70 65 22 3a  {"type":');
  await detail.getByRole('button', { name: 'Edit and resend' }).click();
  await expect(editor(page)).toContainText('packed');

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('Disconnected.', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Connect again' }).click();
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('button', { name: 'Close session' }).click();
  await expect(page).toHaveURL(/\/new/);
});

test('a drag over the timeline keeps one stretch of time', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Orders feed', '10');
  await expect(rows(page).nth(10)).toBeVisible();
  const box = await page.getByRole('img', { name: /Bytes sent/ }).boundingBox();
  if (!box) throw new Error('no timeline');
  await page.mouse.move(box.x + 10, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText('No message matches the filter.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all times' }).click();
  await expect(rows(page).nth(10)).toBeVisible();
});

test('test servers start at a pace that can be read', async ({ inside: page, app }) => {
  await page.goto(`${app.url}/test-servers`);
  const pace = page.getByRole('group', { name: 'Messages per second' });
  await expect(pace.getByRole('radio', { name: '1', exact: true })).toBeChecked();
  await pace.getByText('10', { exact: true }).click();
  await expect(pace.getByRole('radio', { name: '10', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Start and connect' }).click();
  await expect(page.getByTitle(/rate=10$/)).toBeVisible();
});

test('the messages fit in a narrow window', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Orders feed', '10');
  await expect(rows(page).nth(5)).toBeVisible();
  const columns = page.getByRole('grid', { name: 'Messages' }).getByRole('columnheader');
  const all = ['No.', 'Time', 'Direction', 'Message', 'Size', 'Round trip'];
  const look = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    const hidden = await page
      .getByRole('grid', { name: 'Messages' })
      .evaluate((grid) => grid.scrollWidth - grid.clientWidth);
    expect(hidden, `${width} px`).toBe(0);
    const message = await columns.filter({ hasText: 'Message' }).boundingBox();
    expect(message?.width, `${width} px`).toBeGreaterThan(180);
    return columns.filter({ visible: true }).allTextContents();
  };
  expect(await look(1440)).toEqual(all);
  expect(await look(640)).toEqual(['Time', 'Direction', 'Message', 'Size']);
  expect(await look(390)).toEqual(['Time', 'Direction', 'Message']);
  for (const width of [560, 700, 800, 1024, 1100, 1280]) await look(width);

  // What the narrow table leaves out is in the details, which also take room from it.
  await page.getByLabel('Filter messages').fill('type:subscribed');
  await rows(page).filter({ hasText: 'subscribed' }).click();
  await expect(page.getByRole('complementary', { name: 'Selected message' })).toContainText(
    / B · Round trip .* ms/,
  );
  for (const width of [640, 1024, 1280, 1440]) await look(width);
});

test('chat: events with acknowledgement', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Support chat');
  await page.getByLabel('Event', { exact: true }).fill('message');
  await page.getByLabel('Ask for an acknowledgement').check();
  await editor(page).fill('{"hello":"world"}');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByLabel('Filter messages').fill('ok');
  await expect(rows(page).filter({ hasText: 'message acknowledged' })).toHaveCount(1);
  await editor(page).fill('{oops');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('The arguments are not valid JSON.');
});

test('greenhouse: topics with their last value, and publish', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Greenhouse sensors');
  await expect(rows(page).filter({ hasText: 'Subscribed to greenhouse/#' })).toHaveCount(1);
  await page.getByRole('button', { name: 'greenhouse/south/fan/set' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('Topics', { exact: true }).click();
  await expect(page.getByRole('row', { name: /^set on/ })).toBeVisible();
  await page.getByRole('button', { name: 'temperature' }).first().click();
  await expect(page.getByRole('complementary', { name: 'Selected message' })).toContainText(
    'greenhouse/north/temperature',
  );
});

test('notifications: only receives', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Notifications', '10');
  await expect(rows(page).filter({ hasText: 'payment.received' }).first()).toBeVisible();
  await expect(page.getByText('SSE only receives. There is nothing to send.')).toBeVisible();
});

test('stays fast with 1,000 messages per second', { tag: '@alone' }, async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Orders feed', '1,000');
  await page.waitForTimeout(3_000);
  const frames = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const gaps: number[] = [];
        let last = performance.now();
        const tick = (now: number) => {
          gaps.push(now - last);
          last = now;
          if (gaps.length < 180) requestAnimationFrame(tick);
          else resolve(gaps);
        };
        requestAnimationFrame(tick);
      }),
  );
  const sorted = frames.toSorted((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  console.log(`p95 frame ${p95.toFixed(1)} ms`);
  expect(p95).toBeLessThan(50);
  // Only what fits on the screen is on the page.
  expect(await rows(page).count()).toBeLessThan(80);
  await page.getByLabel('Filter messages').fill('A-7731');
  await expect(rows(page).filter({ hasText: 'A-7731' })).toHaveCount(4);
});

test('comes back by itself when the server restarts', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  const { port } = new URL(app.url);
  await app.stop();
  await expect(page.getByRole('status').filter({ hasText: 'Socket Tester is not answering' })).toBeVisible();
  await app.start(port);
  await expect(page.getByRole('heading', { name: 'Paste an address to connect' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('Socket Tester is not answering')).toHaveCount(0);
});

test('reloads by itself when a part of the page is gone after an update', async ({ inside: page, app }) => {
  await page.goto(app.url);
  let missing = true;
  let refused = 0;
  await page.route('**/assets/code-editor-*.js', (route) => {
    if (!missing) return route.continue();
    refused++;
    return route.fulfill({ status: 404 });
  });
  // Only a real load of the page, not a change of screen.
  page.on('load', () => {
    missing = false;
  });
  await page.getByRole('link', { name: 'Test servers' }).click();
  await page.getByRole('button', { name: 'Start and connect' }).click();
  await expect(editor(page)).toBeVisible();
  expect(refused).toBeGreaterThan(0);
  expect(missing).toBe(false);
  // After the reload it is the same session.
  await expect(page.getByRole('heading', { name: 'Orders feed', level: 1 })).toBeVisible();
});
