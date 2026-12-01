import { expect, test } from '@playwright/test';

test('карточки событий звонка показывают текст, тему и отдельные действия', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      calls: [],
      __TAURI_INTERNALS__: {
        invoke(command: string, args: unknown) {
          (window as any).calls.push({ command, args });
          return Promise.resolve();
        }
      }
    });
  });
  await page.goto('/desktop-call-activity.html');

  for (const dark of [false, true]) {
    await page.evaluate(dark => {
      (window as any).renderCallActivity({
        revision: 3,
        cards: [
          [11, { kind: 'hand', text: '<em>Имя</em> поднимает руку', dark }],
          [
            12,
            { kind: 'joined', text: 'Участник присоединился к звонку', dark }
          ],
          [13, { kind: 'left', text: 'Участник покинул звонок', dark }]
        ]
      });
    }, dark);
    await expect(page.locator('article')).toHaveCount(3);
    expect(
      await page.locator('html').evaluate(el => el.classList.contains('dark'))
    ).toBe(dark);
    await expect(page.getByText('<em>Имя</em> поднимает руку')).toBeVisible();
    const height = await page.locator('main').evaluate(el => el.offsetHeight);
    expect(height).toBeGreaterThanOrEqual(192);
    expect(height).toBeLessThan(280);
  }

  await page
    .getByRole('button', { name: 'Закрыть уведомление' })
    .first()
    .click();
  await page.getByRole('button', { name: /покинул звонок/ }).click();
  const actions = await page.evaluate(() => (window as any).calls.slice(-2));
  expect(actions).toEqual([
    { command: 'desktop_call_toast_action', args: { id: 11, activate: false } },
    { command: 'desktop_call_toast_action', args: { id: 13, activate: true } }
  ]);
});
