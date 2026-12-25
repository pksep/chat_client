import { expect, test } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';

test('опросы и списки задач доступны в группе, личном чате и Избранном', async ({
  page
}) => {
  await openFixture(page, { topicCount: 3 });
  await page.evaluate(() => {
    const fixture = (window as any).topicPerformance;
    const [group, direct, favorite] = fixture.topics;
    fixture.setTopics([
      { ...group, type: 'GROUP', group: { title: 'Групповой чат' } },
      direct,
      {
        ...favorite,
        type: 'GROUP',
        members: [{ id: 'performance-user' }],
        group: {
          title: 'Избранное',
          description: 'sep-chat:favorite-messages:v1'
        }
      }
    ]);
  });
  const attach = page.locator('.chat__input .attach-file-button:visible');
  const menu = page.locator(
    '.attach-file-popover .popover-yui-kit__content:visible'
  );
  const poll = menu.getByText('Опрос', { exact: true });

  const checklist = menu.getByText('Список задач', { exact: true });
  for (const index of [0, 1, 2]) {
    await openTopic(page, index);
    await attach.click();
    await expect(checklist).toBeVisible();
    await poll.click();
    const dialog = page.getByRole('dialog', { name: 'Создать опрос' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByPlaceholder('Введите ответ')).toHaveCount(1);
    await dialog.getByLabel('Вопрос').fill('Когда встречаемся?');
    await dialog.getByPlaceholder('Введите ответ').fill('Утром');
    await expect(
      dialog.getByRole('button', { name: 'Создать опрос' })
    ).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('опрос принимает больше десяти вариантов', async ({ page }) => {
  await openFixture(page, { topicCount: 1 });
  await openTopic(page, 0);
  await page.locator('.chat__input .attach-file-button:visible').click();
  await page
    .locator('.attach-file-popover .popover-yui-kit__content:visible')
    .getByText('Опрос', { exact: true })
    .click();

  const dialog = page.getByRole('dialog', { name: 'Создать опрос' });
  const add = dialog.getByRole('button', { name: 'Добавить вариант ответа' });
  await dialog.getByLabel('Вопрос').fill('Когда встречаемся?');
  for (let index = 0; index < 12; index++) {
    if (index > 0) await add.click();
    await dialog.getByPlaceholder('Введите ответ').nth(index).fill(`Время ${index + 1}`);
  }
  await expect(add).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Создать опрос' })).toBeEnabled();
});

test('длинная форма прокручивается со скрытой полосой', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 520 });
  await openFixture(page, { topicCount: 1 });
  await openTopic(page, 0);
  await page.locator('.chat__input .attach-file-button:visible').click();
  await page
    .locator('.attach-file-popover .popover-yui-kit__content:visible')
    .getByText('Список задач', { exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Создать список задач' });
  const add = dialog.getByRole('button', { name: 'Добавить задачу' });
  for (let index = 0; index < 32; index++) await add.click();
  await expect(dialog.getByPlaceholder('Введите задачу')).toHaveCount(33);
  await expect(add).toBeEnabled();
  const scroll = dialog.locator('.poll-modal__body');
  const geometry = await scroll.evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return {
      position: element.scrollTop,
      scrollbar: getComputedStyle(element).scrollbarWidth
    };
  });
  expect(geometry.position).toBeGreaterThan(0);
  expect(geometry.scrollbar).toBe('none');
});
