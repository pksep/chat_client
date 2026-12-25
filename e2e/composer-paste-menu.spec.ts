import { expect, test } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';
import { stickerPreviewBytes } from './fixtures/sticker-catalog';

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

  const editor = page.locator(
    '.chat__input .ProseMirror[contenteditable=true]'
  );
  await editor.fill('Заменяемый текст');
  await editor.evaluate(element => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(element);
  });
  await editor.click({ button: 'right', position: { x: 15, y: 12 } });

  const menu = page.locator('.chat__input .context-menu');
  await expect(menu.getByRole('button')).toHaveCount(1);
  await expect
    .poll(() =>
      menu.evaluate(element => {
        const input = element.closest('.chat__input')!;
        return (
          element.getBoundingClientRect().bottom <=
          input.getBoundingClientRect().top
        );
      })
    )
    .toBe(true);
  const paste = menu.getByRole('button', { name: 'Вставить', exact: true });
  await expect(paste.locator('svg[aria-hidden="true"]')).toBeVisible();
  await paste.click();
  await expect(menu).toBeHidden();
  await expect(editor.locator('p')).toHaveText([
    'Первая строка',
    '',
    '<вторая строка>'
  ]);
  await expect(editor).toBeFocused();
});

test('при пустом буфере или одних пробелах меню не появляется', async ({
  page
}) => {
  await page.addInitScript(() => {
    const values = ['', ' \n\t\u200b ', 'текст'];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: async () => {
          const value = values.shift();
          document.body.dataset.readsLeft = String(values.length);
          return value;
        }
      }
    });
  });
  await openFixture(page, { topicCount: 1 });
  await openTopic(page, 0);
  const editor = page.locator(
    '.chat__input .ProseMirror[contenteditable=true]'
  );
  const menu = page.locator('.chat__input .context-menu');
  await editor.fill('Черновик');
  for (const remaining of [2, 1]) {
    await editor.click({ button: 'right' });
    await expect(page.locator('body')).toHaveAttribute(
      'data-reads-left',
      String(remaining)
    );
    await expect(menu).toHaveCount(0);
  }
  await expect(editor).toHaveText('Черновик');
  await editor.click({ button: 'right' });
  await expect(menu).toBeVisible();
});

test('картинка без текста и файл с подписью открываются как вложения', async ({
  page
}) => {
  await openFixture(page, { topicCount: 1 });
  await openTopic(page, 0);
  await page.evaluate(bytes => {
    const image = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
    const file = new File(['%PDF-test'], 'Документ.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: async () => [
          { types: ['image/png'], getType: async () => image },
          {
            types: ['text/plain', 'application/pdf'],
            getType: async (type: string) =>
              type === 'text/plain' ? new Blob([file.name]) : file
          }
        ],
        readText: async () => file.name
      }
    });
  }, Array.from(stickerPreviewBytes));
  const editor = page.locator('.chat__input-editor .ProseMirror').first();
  await editor.fill('Черновик');
  await editor.click({ button: 'right' });
  const dialog = page.locator('dialog.attach-modal-container[open]');
  const menu = page.locator('.chat__input .context-menu');
  await expect(menu).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await menu.getByRole('button', { name: 'Вставить' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.attach-modal__media-tile img')).toHaveCount(1);
  await expect(dialog.locator('.attach-modal__attachment-name')).toHaveText(
    'Документ.pdf'
  );
  await expect(dialog.locator('.ProseMirror')).toHaveText('Черновик');
  await dialog.locator('.attach-modal__close').click();
  await expect(editor).toHaveText('Черновик');
});

function delayClipboardRead() {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      readText: () =>
        new Promise(resolve => {
          window.addEventListener(
            'finish-clipboard-read',
            () => resolve('вставка'),
            { once: true }
          );
          document.body.dataset.readPending = 'true';
        })
    }
  });
}

test('перенос каретки правым кликом не отменяет чтение буфера', async ({
  page
}) => {
  await page.addInitScript(delayClipboardRead);
  await openFixture(page, { topicCount: 1 });
  await openTopic(page, 0);
  const editor = page.locator(
    '.chat__input .ProseMirror[contenteditable=true]'
  );
  await editor.fill('Текст для проверки');
  await editor.press('End');
  await editor.click({ button: 'right', position: { x: 12, y: 12 } });
  await expect(page.locator('body')).toHaveAttribute(
    'data-read-pending',
    'true'
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('finish-clipboard-read'))
  );
  const menu = page.locator('.chat__input .context-menu');
  await menu.getByRole('button', { name: 'Вставить' }).click({ timeout: 5000 });
  await expect(editor).toContainText('вставка');
  await expect(menu).toBeHidden();
});

test('после смены чата запоздалый ответ буфера не открывает меню', async ({
  page
}) => {
  await page.addInitScript(delayClipboardRead);
  await openFixture(page, { topicCount: 2 });
  await openTopic(page, 0);
  const editor = page.locator(
    '.chat__input .ProseMirror[contenteditable=true]'
  );
  await editor.click({ button: 'right' });
  await expect(page.locator('body')).toHaveAttribute(
    'data-read-pending',
    'true'
  );
  await openTopic(page, 1);
  await page.evaluate(() =>
    window.dispatchEvent(new Event('finish-clipboard-read'))
  );
  await expect(page.locator('.chat__input .context-menu')).toHaveCount(0);
});
