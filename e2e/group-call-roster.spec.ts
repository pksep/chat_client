import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/folder-menu-api/**', route =>
    route.fulfill({ json: [] })
  );
  await page.goto('/e2e/fixtures/header-context-menu.html?group-call-roster=1');
});

test('хедер показывает до восьми аватарок и полный прокручиваемый состав', async ({
  page,
  isMobile
}) => {
  const trigger = page.getByRole('button', { name: 'Участники звонка: 20' });
  const avatars = trigger.locator('.call-roster__avatar-slot');
  const title = page.locator('.chat__header-active-call__action');
  await expect(title).toContainText('Группа №1');
  await expect(page.locator('.chat__header-main')).toContainText(
    '26 участников'
  );
  await expect(avatars).toHaveCount(8);
  const firstAvatar = avatars.first().locator('.call-roster__avatar');
  await expect(firstAvatar).toHaveCSS('width', '24px');
  await expect(firstAvatar).toHaveCSS('height', '24px');
  await expect(trigger).toContainText('+12');
  const triggerBox = (await trigger.boundingBox())!;
  const titleBox = (await title.boundingBox())!;
  if (isMobile) {
    expect(triggerBox.y + triggerBox.height).toBeLessThan(titleBox.y);
    await trigger.tap();
  } else {
    expect(triggerBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
    await trigger.hover();
  }

  const list = page.getByRole('list', { name: 'Участники звонка' });
  await expect(list.getByRole('listitem')).toHaveCount(20);
  await expect(list).toHaveCSS('height', '356px');
  const last = list.getByRole('listitem').last();
  await expect(last).not.toBeInViewport();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  if (isMobile) {
    await page.touchscreen.tap(8, 92);
  } else {
    await page.mouse.move(0, 0);
  }
  await expect(list).not.toBeVisible();
});

test('выход и вход участника обновляют аватарки без пересоздания оставшихся', async ({
  page
}) => {
  const trigger = page.locator('.call-roster__trigger');
  const avatars = trigger.locator('.call-roster__avatar-slot');
  await expect(trigger).toHaveAttribute('aria-label', 'Участники звонка: 20');
  const secondAvatar = await avatars.nth(1).elementHandle();
  await page.getByRole('button', { name: 'Первый участник вышел' }).click();
  await expect(trigger).toHaveAttribute('aria-label', 'Участники звонка: 19');
  await expect(trigger).toContainText('+11');
  await expect(avatars).toHaveCount(8);
  expect(
    await avatars
      .first()
      .evaluate((element, previous) => element === previous, secondAvatar)
  ).toBe(true);

  await page.getByRole('button', { name: 'Оставить 7 участников' }).click();
  await expect(avatars).toHaveCount(7);
  await expect(trigger).not.toContainText('+');
  await page.getByRole('button', { name: 'Участник вошёл' }).click();
  await expect(avatars).toHaveCount(8);
  await expect(trigger).toHaveAttribute('aria-label', 'Участники звонка: 8');
});
