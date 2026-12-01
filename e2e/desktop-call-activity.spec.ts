import { expect, test, type Page } from '@playwright/test';

const openOverlay = async (page: Page) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      calls: [],
      __TAURI_INTERNALS__: {
        invoke(command: string, args: unknown) {
          (window as any).calls.push({ command, args });
          return Promise.resolve(true);
        }
      }
    });
  });
  await page.setViewportSize({ width: 336, height: 260 });
  await page.goto('/desktop-call-activity.html');
  await expect
    .poll(() => page.evaluate(() => typeof window.renderCallActivity))
    .toBe('function');
};

test('карточки звонка используют оформление приложения и отдельные действия', async ({
  page
}) => {
  await openOverlay(page);
  const cards = page.getByTestId('Notification');

  for (const dark of [false, true]) {
    await page.evaluate(
      dark =>
        (window as any).renderCallActivity({
          revision: 3,
          cards: [
            [
              11,
              {
                type: 'info',
                title: '',
                description: '<em>Имя</em> поднимает руку',
                dark
              }
            ],
            [
              12,
              {
                type: 'success',
                title: 'Участник',
                description: 'присоединился к звонку',
                dark
              }
            ],
            [
              13,
              {
                type: 'success',
                title: 'Участник',
                description: 'покинул звонок',
                dark
              }
            ]
          ]
        }),
      dark
    );
    await expect(cards).toHaveCount(3);
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      dark ? 'dark' : 'light'
    );
    await expect(page.getByText('<em>Имя</em> поднимает руку')).toBeVisible();
    await expect(cards.nth(1)).toHaveClass(/push-notification-yui-kit_success/);
    await expect(cards.first()).toHaveCSS('border-radius', '5px');
    await expect(cards.first()).toHaveCSS('width', '320px');
    await expect(page.locator('#call-activity')).toHaveCSS('gap', '8px');
    const height = await page.locator('main').evaluate(el => el.offsetHeight);
    expect(height).toBeGreaterThanOrEqual(160);
    expect(height).toBeLessThan(280);
  }

  await page
    .getByRole('button', { name: 'Закрыть уведомление' })
    .first()
    .click();
  await page.getByText('Участник. покинул звонок').click();
  const actions = await page.evaluate(() => (window as any).calls.slice(-2));
  expect(actions).toEqual([
    { command: 'desktop_call_toast_action', args: { id: 11, activate: false } },
    { command: 'desktop_call_toast_action', args: { id: 13, activate: true } }
  ]);
});

test('таймер карточки ждёт 3 секунды и заново отсчитывает после наведения', async ({
  page
}) => {
  const base = new Date('2026-12-01T10:00:00Z');
  await page.clock.install({ time: base });
  await page.clock.pauseAt(new Date(base.getTime() + 1000));
  await openOverlay(page);
  await page.evaluate(() =>
    (window as any).renderCallActivity({
      revision: 1,
      cards: [
        [
          1,
          {
            type: 'info',
            title: '',
            description: 'Участник поднимает руку',
            dark: false
          }
        ]
      ]
    })
  );
  const actions = () =>
    page.evaluate(() =>
      (window as any).calls.filter(
        (call: { command: string }) =>
          call.command === 'desktop_call_toast_action'
      )
    );
  await page.clock.fastForward(2500);
  expect(await actions()).toHaveLength(0);
  await page.getByTestId('Notification').dispatchEvent('pointerenter');
  await page.clock.fastForward(5000);
  expect(await actions()).toHaveLength(0);
  await page.getByTestId('Notification').dispatchEvent('pointerleave');
  await page.clock.fastForward(2999);
  expect(await actions()).toHaveLength(0);
  await page.clock.fastForward(1);
  expect(await actions()).toEqual([
    { command: 'desktop_call_toast_action', args: { id: 1, activate: false } }
  ]);
});
