import { expect, test, type Page } from '@playwright/test';
import {
  makeMessages,
  openFixture,
  openTopic
} from './fixtures/topic-performance-page';

async function openEditableMessage(page: Page, text: string) {
  const { errors } = await openFixture(page, { shell: true, count: 2 });
  await openTopic(page, 0);
  const topicId = 'performance-0';
  const row = {
    ...makeMessages(topicId, 1)[0],
    id: 'existing-own-message',
    text,
    senderUserId: 'performance-user',
    senderUser: { id: 'performance-user', name: 'Автор' }
  };
  await page.evaluate(row => {
    const fixture = (window as any).topicPerformance;
    const send = fixture.sdk.sendWebSocketEvent.bind(fixture.sdk);
    fixture.emitChatEvent({
      type: 'changeMessage',
      payload: { type: 'NEW', topicId: row.topicId, data: row }
    });
    fixture.sdk.sendWebSocketEvent = (type: string, payload: any) => {
      if (type !== 'editMessage') return send(type, payload);
      fixture.emitChatEvent({
        type: 'changeMessage',
        payload: {
          type: 'CHANGE',
          topicId: row.topicId,
          data: { ...row, isEdit: true, text: payload.text }
        }
      });
      return true;
    };
  }, row);

  const editor = page.locator('.chat__input .ProseMirror');
  const existing = page.locator(`[data-message-id="${row.id}"]`);
  const startEdit = async () => {
    await existing.dispatchEvent('contextmenu', {
      button: 2,
      clientX: 180,
      clientY: 130
    });
    await page
      .getByRole('button', { name: 'Редактировать', exact: true })
      .dispatchEvent('click');
  };
  return { errors, editor, existing, startEdit };
}

test('сохранение и отмена правки возвращают черновик нового сообщения', async ({
  page
}) => {
  const text = 'Уже отправленное сообщение';
  const { errors, editor, existing, startEdit } = await openEditableMessage(
    page,
    text
  );
  const topicId = 'performance-0';
  await editor.fill('Новый черновик');
  await startEdit();
  await expect(editor).toHaveText(text);
  await editor.fill('Исправленное сообщение');
  await expect
    .poll(() =>
      page.evaluate(
        topicId => JSON.parse(localStorage.getItem('inputs') || '{}')[topicId],
        topicId
      )
    )
    .toContain('Новый черновик');
  await page
    .locator('.chat__input button.toolbar-button.right:visible')
    .click();
  await expect(existing).toContainText('Исправленное сообщение');
  await expect(editor).toHaveText('Новый черновик');

  await startEdit();
  await expect(editor).toHaveText('Исправленное сообщение');
  await editor.fill('Отменённая правка');
  await page.getByRole('button', { name: 'Отменить редактирование' }).click();
  await expect(existing).toContainText('Исправленное сообщение');
  await expect(editor).toHaveText('Новый черновик');
  expect(errors).toEqual([]);
});

test('пустая строка после заголовка видна в сообщении после сохранения правки', async ({
  page
}) => {
  const { errors, editor, existing, startEdit } = await openEditableMessage(
    page,
    '<p><strong>Заголовок</strong></p><p>Исходное описание.</p>'
  );
  await startEdit();
  await expect(editor).toContainText('Исходное описание.');
  await editor.press('ControlOrMeta+a');
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      'text/html',
      '<p><strong>Заголовок</strong></p><p></p><p>Новое описание.</p>'
    );
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true })
    );
  });
  const draftParagraphs = editor.locator(':scope > p');
  await expect(draftParagraphs).toHaveCount(3);
  await expect(draftParagraphs.nth(1)).toHaveText('');
  expect((await draftParagraphs.nth(1).boundingBox())!.height).toBeGreaterThan(
    0
  );

  await page
    .locator('.chat__input button.toolbar-button.right:visible')
    .click();
  const sentParagraphs = existing.locator('.message-content__html > p');
  await expect(sentParagraphs).toHaveText(['Заголовок', '', 'Новое описание.']);
  const blankLine = await sentParagraphs.nth(1).evaluate(element => ({
    height: element.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight)
  }));
  expect(blankLine.height).toBeCloseTo(blankLine.lineHeight);
  expect(errors).toEqual([]);
});

test('жёсткий перенос в конце абзаца сохраняет пустую строку из редактора', async ({
  page
}) => {
  const { editor, existing, startEdit } = await openEditableMessage(
    page,
    '<p><strong>Заголовок</strong><br /></p><p>Описание.</p>' +
      '<p><br /><strong>Второй заголовок</strong><br /></p><p>Другое описание.</p>'
  );
  await startEdit();
  await expect(editor).toContainText('Другое описание.');

  const lines = (selector: ReturnType<Page['locator']>) =>
    selector.evaluateAll(paragraphs =>
      paragraphs.map(paragraph => {
        const style = getComputedStyle(paragraph);
        return Math.round(
          paragraph.getBoundingClientRect().height /
            parseFloat(style.lineHeight)
        );
      })
    );
  const messageParagraphs = existing.locator('.message-content__html > p');
  const editorParagraphs = editor.locator(':scope > p');
  expect((await lines(editorParagraphs)).slice(0, 3)).toEqual([2, 1, 3]);
  expect((await lines(messageParagraphs)).slice(0, 3)).toEqual([2, 1, 3]);
});

test('смена топика сохраняет редактор и кнопки, разделяя черновики и отмену ввода', async ({
  page
}) => {
  const { errors } = await openFixture(page, { shell: true, count: 2 });
  await openTopic(page, 0);
  const editor = page.locator('.chat__input .ProseMirror');
  await expect(editor).toBeVisible();
  await editor.fill('Черновик первого топика');
  await editor.press('End');
  await editor.pressSequentially(' с дополнением');
  const samples = await page.evaluate(async () => {
    const editor = document.querySelector('.chat__input .ProseMirror');
    const buttons = [
      ...document.querySelectorAll('.chat__input .toolbar button')
    ];
    const samples: {
      sameEditor: boolean;
      buttonsVisible: boolean;
      booting: boolean;
    }[] = [];
    (window as any).topicPerformance.navigate('performance-1');
    for (let index = 0; index < 20; index++) {
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => resolve())
      );
      samples.push({
        sameEditor:
          editor === document.querySelector('.chat__input .ProseMirror'),
        buttonsVisible: buttons.every(
          button =>
            button.isConnected &&
            getComputedStyle(button).visibility !== 'hidden'
        ),
        booting: !!document.querySelector('.chat__input--booting')
      });
    }
    return samples;
  });
  expect(
    samples.every(
      sample => sample.sameEditor && sample.buttonsVisible && !sample.booting
    )
  ).toBe(true);
  await expect(editor).toHaveText('');
  await editor.fill('Второй черновик');
  await editor.press('ControlOrMeta+z');
  await editor.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('Черновик первого топика');
  await openTopic(page, 0);
  await expect(editor).toHaveText('Черновик первого топика с дополнением');
  await openTopic(page, 1);
  await editor.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('Черновик первого топика');
  expect(errors).toEqual([]);
});

test('вложения сохраняются только в черновике своего топика', async ({
  page
}) => {
  const { errors } = await openFixture(page, { shell: true, count: 2 });
  await openTopic(page, 0);
  const fileInput = page
    .locator('.chat__input input[type="file"]:not([accept])')
    .first();
  const modal = page.locator('dialog.attach-modal-container');
  await fileInput.setInputFiles({
    name: 'первый-топик.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Первое вложение')
  });
  await expect(modal).toBeVisible();
  await page.evaluate(() =>
    (window as any).topicPerformance.navigate('performance-1')
  );
  await expect(modal).toHaveCount(0);
  await fileInput.setInputFiles({
    name: 'второй-топик.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Второе вложение')
  });
  await expect(modal).toBeVisible();
  for (const index of [0, 1]) {
    await page.evaluate(
      index =>
        (window as any).topicPerformance.navigate(`performance-${index}`),
      index
    );
    await expect(modal).toBeVisible();
    await expect(
      modal.getByText(index === 0 ? 'первый-топик.txt' : 'второй-топик.txt', {
        exact: true
      })
    ).toBeVisible();
    await expect(
      modal.getByText(index === 0 ? 'второй-топик.txt' : 'первый-топик.txt', {
        exact: true
      })
    ).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('категории эмодзи сохраняют позиции и вкладка стикеров остаётся готовой между открытиями', async ({
  page
}) => {
  const { errors } = await openFixture(page, { shell: true, count: 2 });
  await openTopic(page, 0);
  await expect(page.locator('.chat__input .ProseMirror')).toBeVisible();
  const smile = page.locator('.chat__input .smile-button:visible');
  await smile.click();
  const groups = page.locator('.emoji-picker--open .v3-groups');
  await expect(
    page.locator('.emoji-picker--open .chat-sticker-picker__mode')
  ).toBeVisible();
  const positions = await groups.evaluate(element => {
    const origin = element.getBoundingClientRect().x;
    return [...element.querySelectorAll('button')].map(button => ({
      label:
        button.getAttribute('aria-label') ||
        button.querySelector('[title]')?.getAttribute('title'),
      x: Math.round(button.getBoundingClientRect().x - origin)
    }));
  });
  const visualOrder = [...positions].sort(
    (first, second) => first.x - second.x
  );
  expect(visualOrder[0].label).toBe('Недавние');
  expect(visualOrder.map(item => item.label)).not.toContain('Стикеры');
  await smile.click();
  await expect(
    page.locator('.chat__input .chat-sticker-picker__mode')
  ).toHaveCount(1);
  for (let index = 0; index < 3; index++) {
    await smile.click();
    await expect(groups).toBeVisible();
    expect(
      await groups.evaluate(element => {
        const origin = element.getBoundingClientRect().x;
        return [...element.querySelectorAll('button')].map(button => ({
          label:
            button.getAttribute('aria-label') ||
            button.querySelector('[title]')?.getAttribute('title'),
          x: Math.round(button.getBoundingClientRect().x - origin)
        }));
      })
    ).toEqual(positions);
    await smile.click();
  }
  expect(errors).toEqual([]);
});
