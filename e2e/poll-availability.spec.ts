import { expect, test } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';

test('опрос можно создать только в групповых чатах', async ({ page }) => {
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

  await openTopic(page, 0);
  await attach.click();
  await poll.click();
  const dialog = page.getByRole('dialog', { name: 'Создать опрос' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  for (const index of [1, 2]) {
    await openTopic(page, index);
    await attach.click();
    await expect(menu).toBeVisible();
    await expect(poll).toHaveCount(0);
    await attach.click();
  }
});
