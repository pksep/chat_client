import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/folder-menu-api/**', route =>
    route.fulfill({ json: [] })
  );
  await page.goto('/e2e/fixtures/header-context-menu.html?group-call-roster=1');
});

test('аватарки не сдвигаются при смене цифр и переходе через час', async ({
  page
}) => {
  const start = new Date('2026-12-23T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
  await page.reload();
  await page.clock.runFor(250);
  const timer = page.locator('.chat__header-active-call__time');
  const avatar = page.locator('.call-roster__avatar-slot').first();
  await expect(timer).toHaveText('02:50');
  await expect(avatar).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const initialTimer = (await timer.boundingBox())!;
  const initialAvatar = (await avatar.boundingBox())!;

  await page.clock.fastForward(3429_000);
  await expect(timer).toHaveText('59:59');
  expect((await timer.boundingBox())?.width).toBe(initialTimer.width);
  expect((await avatar.boundingBox())?.x).toBe(initialAvatar.x);
  await page.clock.fastForward(1000);
  await expect(timer).toHaveText('01:00:00');
  expect((await timer.boundingBox())?.width).toBe(initialTimer.width);
  expect((await avatar.boundingBox())?.x).toBe(initialAvatar.x);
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

test('после входа в звонок состав виден без списка от сервера', async ({
  page
}) => {
  await page.goto('/e2e/fixtures/header-context-menu.html');
  await page.evaluate(async () => {
    const path = '/src/services/useCallState.ts';
    const call = await import(/* @vite-ignore */ path);
    call.roomId.value = 'joined-roster-room';
    call.topicId.value = 'header-topic';
    call.isModalVisible.value = true;
    call.remoteParticipants.value = [
      { identity: 'other-user', name: 'Иванов И.И.' },
      { identity: 'second-user', name: 'Петров П.П.' }
    ];
    call.open.value = true;
  });
  const roster = page.getByRole('button', { name: 'Участники звонка: 3' });
  await expect(roster).toBeVisible();
  await expect(roster.locator('.call-roster__avatar-slot')).toHaveCount(3);

  await page.evaluate(async () => {
    const path = '/src/services/useCallState.ts';
    const call = await import(/* @vite-ignore */ path);
    call.remoteParticipants.value = call.remoteParticipants.value.slice(1);
  });
  await expect(
    page.getByRole('button', { name: 'Участники звонка: 2' })
  ).toBeVisible();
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
