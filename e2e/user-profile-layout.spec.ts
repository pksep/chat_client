import { expect, test } from '@playwright/test';
import { openFixture } from './fixtures/topic-performance-page';

const profileImage = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="380"><rect width="600" height="380" fill="coral"/></svg>'
)}`;

test('фото сотрудника открывается крупно и Escape возвращает в карточку', async ({
  page
}) => {
  await openFixture(page);
  await page.evaluate(async image => {
    const path = '/e2e/fixtures/user-profile-layout.ts';
    const { mountMemberProfileFixture } = await import(/* @vite-ignore */ path);
    await mountMemberProfileFixture(image);
  }, profileImage);

  const avatar = page.getByRole('button', { name: 'Увеличить фото' });
  const thumbnail = await avatar.boundingBox();
  await avatar.click();
  const viewer = page.locator('dialog[open]').filter({
    has: page.locator('img[src^="data:image/svg+xml,"]')
  });
  await expect(viewer).toBeVisible();
  const image = viewer.locator('img[src^="data:image/svg+xml,"]');
  await expect(image).toBeVisible();
  expect((await image.boundingBox())!.width).toBeGreaterThan(thumbnail!.width);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(page.getByTestId('UserInfoPanel-Container')).toBeVisible();

  await page.evaluate(async image => {
    const path = '/e2e/fixtures/user-profile-layout.ts';
    const { mountUserProfileLayout } = await import(/* @vite-ignore */ path);
    mountUserProfileLayout(image);
  }, profileImage);
  const header = page.locator('.chat__header-profile');
  await header.getByRole('button', { name: 'Увеличить фото' }).click();
  await expect(viewer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(page.getByText('Открытий: 0')).toBeVisible();
  await header.getByText('Сотрудник', { exact: true }).click();
  await expect(page.getByText('Открытий: 1')).toBeVisible();
});

test('фото группы открывается поверх карточки, смена фото остаётся отдельной кнопкой', async ({
  page
}) => {
  await openFixture(page);
  await page.evaluate(async image => {
    const path = '/e2e/fixtures/user-profile-layout.ts';
    const { mountGroupAvatarFixture } = await import(/* @vite-ignore */ path);
    await mountGroupAvatarFixture(image);
  }, profileImage);

  const panel = page.getByRole('dialog', { name: 'Информация о группе' });
  const edit = panel.getByRole('button', { name: 'Изменить фото группы' });
  await panel.getByRole('button', { name: 'Увеличить фото' }).click();
  const viewer = page.locator('dialog[open] .slider-modal__content');
  await expect(viewer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(panel.getByText('Изменений: 0')).toBeVisible();
  await edit.click();
  await expect(panel.getByText('Изменений: 1')).toBeVisible();
});

test('карточка сотрудника показывает время ответа и архив, свой профиль сохраняет описание', async ({
  page
}) => {
  await openFixture(page);
  await page.route('**/messages/topic/profile-test-topic/{media,files}*', route =>
    route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } })
  );
  let responseMinutes = 40;
  await page.route('**/users/*/profile-details', route => {
    if (route.request().url().includes('/performance-user/'))
      return route.fulfill({ status: 404, json: { message: 'Не найдено' } });
    return route.fulfill({
      json: route.request().url().includes('profile-test-peer')
        ? {
            about: 'Отвечаю на вопросы по проекту',
            archived: false,
            responseMinutes
          }
        : {
            about: null,
            archived: route.request().url().includes('profile-test-archived'),
            responseMinutes: null
          }
    });
  });
  const saved: (string | null)[] = [];
  await page.route('**/performance-api/users', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const { about } = route.request().postDataJSON();
    saved.push(about);
    return route.fulfill({ json: { id: 'performance-user', about } });
  });
  await page.evaluate(async () => {
    const path = '/e2e/fixtures/user-profile-layout.ts';
    const { mountMemberProfileFixture } = await import(/* @vite-ignore */ path);
    (window as any).memberProfileFixture = await mountMemberProfileFixture();
  });

  const panel = page.getByTestId('UserInfoPanel-Container');
  await expect(panel.getByText('Обычно отвечает за 40 минут')).toBeVisible();
  await expect(panel.getByText('Отвечаю на вопросы по проекту')).toBeVisible();
  const spacing = await panel
    .locator('.user-info-panel__about')
    .evaluate(about => {
      const box = about.getBoundingClientRect();
      return {
        above:
          box.top - about.previousElementSibling!.getBoundingClientRect().bottom,
        below: about.nextElementSibling!.getBoundingClientRect().top - box.bottom
      };
    });
  expect(spacing.above).toBe(12);
  expect(spacing.below).toBeCloseTo(spacing.above);
  responseMinutes = 95;
  await page.evaluate(() => (window as any).memberProfileFixture.reopen());
  await expect(panel.getByText('Обычно отвечает за 2 часа')).toBeVisible();
  responseMinutes = 1;
  await page.evaluate(() => (window as any).memberProfileFixture.reopen());
  const replyTime = panel.getByText('Обычно отвечает за 1 минуту');
  await expect(replyTime).toBeVisible();
  await expect(panel.getByTestId('UserInfoPanel-Subtitle')).toHaveText('Дизайнер');
  await expect(
    panel.locator('[data-testid="UserInfoPanel-Subtitle"] + p')
  ).toHaveText('Обычно отвечает за 1 минуту');
  await page.evaluate(() =>
    (window as any).memberProfileFixture.showArchived()
  );
  await expect(panel.getByText('В архиве')).toBeVisible();
  await expect(
    panel.getByText('Обычно отвечает', { exact: false })
  ).toHaveCount(0);
  await expect(panel.getByText('Отвечаю на вопросы по проекту')).toHaveCount(0);

  const edit = page.getByRole('button', { name: 'О себе', exact: true });
  const dialog = page.getByRole('dialog', { name: 'О себе', exact: true });
  const field = dialog.getByRole('textbox', { name: 'О себе' });
  const save = dialog.getByRole('button', { name: 'Сохранить', exact: true });
  await edit.click();
  await expect(dialog).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute(
    'data-testid',
    'ProfileAboutEditor-Textarea'
  );
  await expect(field).toHaveAttribute('maxlength', '500');
  await expect(
    dialog.getByText('Этот текст будет виден в вашей карточке профиля.')
  ).toHaveCount(0);
  await field.fill('  Моё описание  ');
  await save.click();
  await expect(dialog).not.toBeVisible();
  await edit.click();
  await expect(field).toHaveValue('Моё описание');
  await field.fill('Несохранённый черновик');
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await edit.click();
  await expect(field).toHaveValue('Моё описание');
  await field.clear();
  await save.click();
  await expect(dialog).not.toBeVisible();
  await edit.click();
  await expect(field).toHaveValue('');
  expect(saved).toEqual(['Моё описание', null]);
});

test('имя в заголовке не смещается при появлении и обновлении присутствия', async ({
  page
}) => {
  await openFixture(page);
  await page.evaluate(async () => {
    const { mountUserProfileLayout } = await import(
      '/e2e/fixtures/user-profile-layout.ts'
    );
    (window as any).userProfileLayout = mountUserProfileLayout();
  });
  const title = page.locator('.chat__header-profile .user-profile__title-text');
  const status = page.locator('.chat__header-profile .user-profile__ex');
  await expect(title).toHaveText('Сотрудник');
  await expect(status).toBeEmpty();
  const original = (await title.boundingBox())!;

  for (const lastOnline of [
    null,
    new Date(Date.now() - 300_000).toISOString()
  ]) {
    await page.evaluate(lastOnline => {
      (window as any).userProfileLayout.setLastOnline(lastOnline);
    }, lastOnline);
    await expect(status).toContainText(
      lastOnline === null ? 'Онлайн' : 'назад'
    );
    const updated = (await title.boundingBox())!;
    expect({ x: updated.x, y: updated.y }).toEqual({
      x: original.x,
      y: original.y
    });
  }
});
