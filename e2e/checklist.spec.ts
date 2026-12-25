import { expect, test } from '@playwright/test';
import {
  makeMessages,
  openFixture,
  openTopic
} from './fixtures/topic-performance-page';
import type {
  ChatChecklist,
  ChecklistDraft
} from '../src/services/useChatSDK/checklists';

const topic = 'performance-0';
const endpoint = `/performance-api/messages/topic/${topic}/checklists`;
const initial: ChatChecklist = {
  title: 'Подготовка к запуску',
  allowCheck: true,
  allowAdd: true,
  version: 0,
  items: [
    { id: 'first', text: 'Согласовать макеты', completed: false },
    { id: 'second', text: 'Подготовить тексты', completed: false }
  ]
};

test('чек-лист создаётся из скрепки, обновляет прогресс и добавляет задачу', async ({
  page
}) => {
  await openFixture(page, { count: 2 });
  const id = 'created-checklist';
  let snapshot = structuredClone(initial);
  await page.route(`**${endpoint}`, route => {
    const draft = route.request().postDataJSON() as ChecklistDraft;
    expect(draft.title).toBe(initial.title);
    expect(draft.items).toEqual(initial.items.map(item => item.text));
    expect(draft.allowCheck).toBe(true);
    expect(draft.allowAdd).toBe(true);
    return route.fulfill({
      json: {
        ...makeMessages(topic, 1)[0],
        id,
        senderUserId: 'performance-user',
        text: `Список задач: ${draft.title}`,
        ex: { checklist: snapshot }
      }
    });
  });
  await page.route(`**${endpoint}/${id}/items**`, route => {
    if (route.request().method() === 'PATCH') {
      const target = new URL(route.request().url()).pathname.split('/').at(-1);
      snapshot = {
        ...snapshot,
        version: snapshot.version + 1,
        items: snapshot.items.map(item =>
          item.id === target
            ? { ...item, completed: route.request().postDataJSON().completed }
            : item
        )
      };
    } else {
      const { id, text } = route.request().postDataJSON();
      snapshot = {
        ...snapshot,
        version: snapshot.version + 1,
        items: [...snapshot.items, { id, text, completed: false }]
      };
    }
    return route.fulfill({ json: snapshot });
  });

  await openTopic(page, 0);
  await page.locator('.chat__input .attach-file-button:visible').click();
  const attachOption = page
    .locator('.attach-file-popover .popover-yui-kit__content:visible')
    .getByText('Список задач', { exact: true });
  await expect(attachOption).toBeVisible();
  await expect(attachOption.locator('svg.icon-yui-kit rect')).toHaveCount(1);
  await attachOption.click();
  const dialog = page.getByRole('dialog', { name: 'Создать список задач' });
  const create = dialog.getByRole('button', { name: 'Создать список' });
  await expect(create).toBeDisabled();
  const narrow = await page.evaluate(() => innerWidth <= 768);
  if (narrow) {
    await expect(dialog.getByRole('button', { name: 'Назад' })).toHaveText('Назад');
  }
  const bounds = await dialog.boundingBox();
  expect(bounds?.width).toBe(
    narrow ? await page.evaluate(() => innerWidth) : 500
  );
  await dialog.getByLabel('Название списка').fill(initial.title);
  await dialog
    .getByLabel('Задача 1', { exact: true })
    .fill(initial.items[0].text);
  await expect(create).toBeEnabled();
  await expect(dialog.getByLabel('Задача 2', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Добавить задачу' }).click();
  await dialog
    .getByLabel('Задача 2', { exact: true })
    .fill(initial.items[1].text);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(dialog).toBeHidden();

  const card = page.getByTestId('ChatChecklist');
  await expect(card).toBeVisible();
  await expect(card.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '0'
  );
  expect(
    await card
      .locator('.chat-checklist__item input')
      .first()
      .evaluate(el => el.getBoundingClientRect().width)
  ).toBe(20);
  await card.getByRole('checkbox', { name: initial.items[0].text }).check();
  await expect(card.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '1'
  );
  await card.getByRole('checkbox', { name: initial.items[1].text }).check();
  await expect(card).toContainText('2 из 2 выполнено · Готово');
  await card.getByRole('button', { name: 'Добавить задачу' }).click();
  await card
    .getByRole('textbox', { name: 'Новая задача' })
    .fill('Собрать выпуск');
  await card.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(card).toContainText('2 из 3 выполнено');
  await expect(
    card.getByRole('checkbox', { name: 'Собрать выпуск' })
  ).not.toBeChecked();
});

test('входящий список сохраняет свежие обновления и ограничивает участников', async ({
  page
}) => {
  await openFixture(page, { count: 2 });
  await openTopic(page, 0);
  const message = {
    ...makeMessages(topic, 1)[0],
    ex: { checklist: { ...initial, allowCheck: false, allowAdd: false } }
  };
  await expect(page.getByText('Сообщение 1 в performance-0')).toBeVisible();
  await page.evaluate(
    row => (window as any).topicPerformance.seed(row.topicId, [row]),
    message
  );
  const card = page.getByTestId('ChatChecklist');
  await expect(card.getByRole('checkbox').first()).toBeDisabled();
  await expect(
    card.getByRole('button', { name: 'Добавить задачу' })
  ).toBeDisabled();
  await expect(card).toContainText('Может отмечать автор');
  await page.evaluate(row => {
    const checklist = row.ex.checklist;
    (window as any).topicPerformance.emitChatEvent({
      type: 'changeMessage',
      payload: {
        type: 'CHANGE',
        topicId: row.topicId,
        data: {
          ...row,
          updatedAt: new Date().toISOString(),
          ex: {
            checklist: {
              ...checklist,
              version: 1,
              items: checklist.items.map(item => ({ ...item, completed: true }))
            }
          }
        }
      }
    });
  }, message);
  await expect(card.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '2'
  );
  const version = await page.evaluate(async row => {
    (window as any).topicPerformance.emitChatEvent({
      type: 'changeMessage',
      payload: { type: 'CHANGE', topicId: row.topicId, data: row }
    });
    const messagesPath = '/src/services/useMessages.ts';
    const listsPath = '/src/services/useChatSDK/checklists.ts';
    const { getClientMessageById } = await import(/* @vite-ignore */ messagesPath);
    const { readChatChecklist } = await import(/* @vite-ignore */ listsPath);
    return readChatChecklist(getClientMessageById(row.topicId, row.id)?.ex)
      ?.version;
  }, message);
  expect(version).toBe(1);
  await expect(card.getByRole('checkbox').first()).toBeChecked();
});
