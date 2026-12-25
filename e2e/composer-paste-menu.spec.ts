import { expect, test } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';

test('контекстное меню композера вставляет текст вместо выделения', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => 'Первая строка\n\n<вторая строка>' }
    });
  });
  await openFixture(page, { topicCount: 1 });
  await openTopic(page, 0);

  const editor = page.locator('.chat__input .ProseMirror[contenteditable=true]');
  await editor.fill('Заменяемый текст');
  await editor.evaluate(element => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(element);
  });
  await editor.click({ button: 'right', position: { x: 15, y: 12 } });

  const menu = page.locator('.chat__input .context-menu');
  await expect(menu.getByRole('button')).toHaveCount(1);
  await menu.getByRole('button', { name: 'Вставить', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(editor.locator('p')).toHaveText([
    'Первая строка',
    '',
    '<вторая строка>'
  ]);
  await expect(editor).toBeFocused();
});
