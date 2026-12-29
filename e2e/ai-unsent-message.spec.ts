import { expect, mockDesktopAiWorkspace, test, type Page } from './fixtures/ai-history';
import type { Editor } from '@tiptap/core';
import type { IMessage } from '../src/components/interfaces/interfaces';

test.use({ dismissDesktopInstall: true, aiUserId: 'local-ui-test-user' });
test.setTimeout(90_000);
const first = 'qa-unsent-first',
  second = 'qa-unsent-second';
const quote = 'Предыдущий ответ для цитаты';
const editor = (page: Page) =>
  page.locator('.ai-assistant__editor [contenteditable="true"]:visible');
const navigate = (page: Page, sessionId: string) =>
  page.evaluate(async id => {
    const path = '/src/composables/useAiAssistant.ts';
    (await import(path)).useAiAssistant().selectSession(id);
  }, sessionId);
const textMessage = (id: string, content: string, role = 'assistant') => ({
  id,
  requestId: id,
  role,
  content,
  timestamp: Date.now(),
  attachments: [],
  outputAttachments: [],
  pendingToolApprovals: []
});
const snapshot = (messages: unknown[]) => ({
  protocol: 1,
  generation: 0,
  messages,
  tasks: [],
  incompleteMessages: [],
  nextCursor: null
});
const hold = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
};

for (const keyed of [false, true]) {
  test(`штатный редактор: изоляция вложений включается только явным ключом ${keyed}`, async ({
    page
  }) => {
    await page.goto(
      `/e2e/fixtures/content-editor-drafts.html?keyed=${Number(keyed)}`
    );
    await expect(page.locator('#one')).toBeVisible({ timeout: 10_000 });
    await page.locator('input[type="file"]:not([accept])').setInputFiles({
      name: 'native-draft.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello')
    });
    await expect(page.locator('dialog.attach-modal-container')).toBeVisible();
    // Это публичные кнопки самого проверочного потребителя, не доступ к внутреннему состоянию Vue.
    await page
      .locator('#two')
      .evaluate((button: HTMLButtonElement) => button.click());
    if (keyed)
      await expect(page.locator('dialog.attach-modal-container')).toHaveCount(
        0
      );
    else
      await expect(page.locator('dialog.attach-modal-container')).toBeVisible();
    await page
      .locator('#one')
      .evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.locator('dialog.attach-modal-container')).toBeVisible();
    await page.locator('.attach-modal button.primary-yui-kit.right').click();
    await expect(page.locator('#sent')).toHaveText('native-draft.txt');
    await expect(page.locator('dialog.attach-modal-container')).toHaveCount(0);
    await page.locator('#two').click();
    await page.locator('#one').click();
    await expect(page.locator('dialog.attach-modal-container')).toHaveCount(0);
  });
}

test.beforeEach(async ({ page }) => {
  await page.route('**/chat-folders', route => route.fulfill({ json: [] }));

  await page.addInitScript(
    ({ first, second }) => {
      const url = 'http://127.0.0.1:65530';
      const owner =
        sessionStorage.getItem('qa-draft-owner') ?? 'local-ui-test-user';
      Object.defineProperty(navigator, 'standalone', {
        configurable: true,
        value: true
      });
      localStorage.setItem(
        'chat_runtime_organizations',
        JSON.stringify([
          {
            url,
            config: {
              CHAT_API_DOMAIN: url,
              CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530',
              CHAT_MASTRA_URL: 'http://127.0.0.1:4111',
              CHAT_ERP_URL: 'http://127.0.0.1:5000'
            }
          }
        ])
      );
      localStorage.setItem('chat_runtime_last_organization', url);
      localStorage.setItem(
        'chat_auth_session',
        JSON.stringify({
          token: 'local-ui-test',
          user: { id: owner, name: 'Тест' }
        })
      );
      localStorage.setItem(
        'sep:chat:ai-assistant:v1',
        JSON.stringify({
          sessions: [first, second].map((id, index) => ({
            id,
            historyScope: JSON.stringify([url, owner]),
            title: index ? 'Другой чат' : 'Исходный чат',
            description: 'Тест',
            time: '10:00',
            messages: []
          })),
          tasks: [],
          permissionMode: 'ask'
        })
      );
    },
    { first, second }
  );
});

async function openDraftSession(page: Page, response = quote): Promise<void> {
  await page.route('**/conversations/**', route =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/messages')
        ? snapshot([textMessage('old-answer', response)])
        : { generation: 0, deleted: false, protocol: 1 }
    })
  );
  await page.goto(`/ai/${first}`);
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
}

function narrowWindow(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1024) <= 768;
}

async function openChatList(page: Page): Promise<void> {
  if (!narrowWindow(page)) return;

  await page.getByRole('button', { name: 'Назад', exact: true }).click();
}

async function leaveAssistant(page: Page): Promise<void> {
  await openChatList(page);
  await page
    .locator('[data-testid$="-MenuBottomNav-Chats"]:visible')
    .first()
    .click();
  await expect(editor(page)).toHaveCount(0);
}

async function chooseSession(page: Page, id: string | null): Promise<void> {
  if (!id) {
    await page.locator('.ai-menu-panel__new:visible').click();
  } else {
    const title = id === first ? 'Исходный чат' : 'Другой чат';
    const rows = page.locator('.ai-menu-panel__row-main:visible');
    const target =
      id === first || id === second
        ? rows.filter({ hasText: title })
        : rows.and(page.locator('[aria-current=true]'));

    await target.click();
  }

  await expect(editor(page)).toBeVisible();
  await expect(page).toHaveURL(id ? new RegExp('/ai/' + id + '$') : /\/ai$/u);
}

async function changeSession(page: Page, id: string | null): Promise<void> {
  await openChatList(page);
  await chooseSession(page, id);
}

async function returnToAssistant(page: Page, id: string | null): Promise<void> {
  const button = page
    .locator('[data-testid$="-MenuBottomNav-AI"]:visible')
    .first();

  if (narrowWindow(page) && !(await button.isVisible()))
    await openChatList(page);
  await button.click();

  if (narrowWindow(page)) await chooseSession(page, id);

  await expect(editor(page)).toBeVisible();
  await expect(page).toHaveURL(id ? new RegExp('/ai/' + id + '$') : /\/ai$/u);
}

test('несохранённый файл остаётся в своём чате при выходе из раздела ИИ', async ({ page }, info): Promise<void> => {
  await openDraftSession(page);
  await editor(page).fill('Проверь чертёж');
  await page.locator('.ai-assistant__editor input[type="file"]:not([accept])').setInputFiles({
    name: 'Чертёж.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('деталь')
  });
  const preview = page.locator('.attach-modal:visible');
  await expect(preview).toContainText('Чертёж');

  // Имитируем переход по ссылке из уведомления при открытом предпросмотре.
  await page.evaluate(async (): Promise<void> => {
    const path = '/src/composables/navigation/index.ts';
    (await import(path)).navigateToDialogsList();
  });
  await expect(editor(page)).toHaveCount(0);
  await expect(preview).toHaveCount(0);

  await page.evaluate(async id => {
    const path = '/src/composables/navigation/index.ts';
    (await import(path)).navigateToAI(id);
  }, second);
  await expect(editor(page)).toHaveText('');
  await expect(preview).toHaveCount(0);

  await changeSession(page, first);
  await expect(preview).toContainText('Чертёж');
  await expect(preview).toHaveCount(1);
  await expect(editor(page)).toHaveText('Проверь чертёж');
  await page.screenshot({ path: info.outputPath('restored-attachment.png') });
});

test('черновик ИИ остаётся при уходе из раздела, смене беседы и перезагрузке', async ({
  page
}): Promise<void> => {
  await openDraftSession(page);
  await editor(page).fill('Мы с Мишей обсуждали');
  await editor(page).press('End');
  await editor(page).press('Shift+Enter');
  await page.keyboard.insertText('Процент выполнения');
  const firstText = await editor(page).innerText();

  expect(firstText).toContain('Процент выполнения');
  await leaveAssistant(page);
  await returnToAssistant(page, first);
  await expect.poll(() => editor(page).innerText()).toBe(firstText);
  await changeSession(page, second);
  await expect(editor(page)).toHaveText('');
  await editor(page).fill('Только для второго диалога');
  await changeSession(page, first);
  await expect.poll(() => editor(page).innerText()).toBe(firstText);
  await expect(page).toHaveURL(new RegExp('/ai/' + first));
  await page.reload();
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => editor(page).innerText()).toBe(firstText);
  await changeSession(page, second);
  await expect(editor(page)).toHaveText('Только для второго диалога');
  await editor(page).press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await expect(editor(page)).toHaveText('');
  await leaveAssistant(page);
  await returnToAssistant(page, second);
  await expect(editor(page)).toHaveText('');
  await page.reload();
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  await expect(editor(page)).toHaveText('');
  await changeSession(page, first);
  await expect.poll(() => editor(page).innerText()).toBe(firstText);
});

test('повторная загрузка списка в ИИ не запрашивает историю обычного чата по номеру сессии', async ({
  page
}): Promise<void> => {
  const ordinary: string[] = [];
  let lists = 0;

  const pageData = {
    data: [],
    meta: { total: 0, page: 1, limit: 50, totalPages: 1 }
  };

  await page.route(/\/users\?[^/]*$/u, route =>
    route.fulfill({ json: pageData })
  );
  await page.route('**/users/me', route =>
    route.fulfill({
      json: { id: 'local-ui-test-user', nickname: '001', initials: 'Тест' }
    })
  );
  await page.route(/\/topics\?[^/]*$/u, async route => {
    const url = new URL(route.request().url());

    if (url.searchParams.get('limit') !== '1') {
      lists++;
      if (lists === 1) {
        await route.fulfill({ status: 503, json: {} });

        return;
      }
    }

    await route.fulfill({ json: pageData });
  });
  await page.route('**/messages/topic/**', route => {
    ordinary.push(new URL(route.request().url()).pathname);

    return route.fulfill({ status: 403, json: {} });
  });

  await openDraftSession(page);
  await editor(page).click();
  await page.keyboard.insertText('Вопрос при восстановлении связи');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => lists, { timeout: 25_000 }).toBeGreaterThan(1);
  // Отложенное чтение закреплений начинается после показа экрана и освобождения браузера.
  await page.waitForFunction(
    () => performance.getEntriesByName('chat-startup:shell-removed').length > 0
  );
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestIdleCallback(() => requestAnimationFrame(() => resolve()), {
          timeout: 2000
        });
      })
  );
  await leaveAssistant(page);
  await returnToAssistant(page, first);
  await expect(editor(page)).toHaveText('Вопрос при восстановлении связи');
  expect(ordinary.filter(path => path.includes('/topic/' + first))).toEqual([]);
});

test('черновик в новом чате ИИ переживает выход и не появляется после отправки', async ({
  page
}): Promise<void> => {
  let runs = 0;

  await page.route('**/api/agents/generalAgent/stream*', async route => {
    runs++;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Готово"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await openDraftSession(page);
  await changeSession(page, null);
  await expect(page).toHaveURL(/\/ai$/u);
  await editor(page).fill('Сообщение без идентификатора');
  await leaveAssistant(page);
  await returnToAssistant(page, null);
  await expect(editor(page)).toHaveText('Сообщение без идентификатора');
  await page.reload();
  await expect(editor(page)).toHaveText('Сообщение без идентификатора', {
    timeout: 30_000
  });
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect.poll(() => runs).toBe(1);
  await expect(editor(page)).toHaveText('');
  await expect(page).toHaveURL(/\/ai\/[a-f\d-]+$/u);
  const sessionId = new URL(page.url()).pathname.split('/').at(-1)!;

  await leaveAssistant(page);
  await returnToAssistant(page, sessionId);
  await expect(editor(page)).toHaveText('');
  await changeSession(page, null);
  await expect(editor(page)).toHaveText('');
  expect(runs).toBe(1);
});

test('черновик ИИ доступен после возврата при запрете локального хранилища', async ({
  page
}): Promise<void> => {
  await openDraftSession(page);
  await page.evaluate((): void => {
    const set = Storage.prototype.setItem;

    Storage.prototype.setItem = function (key: string, value: string): void {
      if (key.startsWith('sep:chat:ai-draft:'))
        throw new DOMException('QuotaExceededError');

      set.call(this, key, value);
    };
  });

  await editor(page).fill('Остаться в памяти окна');
  await leaveAssistant(page);
  await returnToAssistant(page, first);
  await expect(editor(page)).toHaveText('Остаться в памяти окна');
});

test('поздний приём сообщения ИИ после выхода не стирает дописанный текст', async ({
  page
}): Promise<void> => {
  const delayed = hold();
  let started = 0;

  await openDraftSession(page);
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    started++;
    await delayed.promise;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Уже ответил"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await editor(page).fill('Запрос до выхода');
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();

  try {
    await expect.poll(() => started).toBe(1);
    await expect(editor(page)).toHaveText('');
    await editor(page).fill('Новая мысль во время ответа');
    await leaveAssistant(page);
    await returnToAssistant(page, first);
    await expect(editor(page)).toHaveText('Новая мысль во время ответа');
  } finally {
    delayed.resolve();
  }

  await expect(
    page
      .locator('.ai-assistant__message--assistant')
      .filter({ hasText: 'Уже ответил' })
  ).toBeVisible();
  await expect(editor(page)).toHaveText('Новая мысль во время ответа');
});

test.describe('Ссылка на сообщение в чате', () => {
  const threadId = 'c03e98c8-a480-4cec-98d9-08dc8f608211';
  const messageId = '85634f68-9d35-41ef-9e4f-876693945968';
  const path = '/dialogs/' + threadId + '?message=' + messageId;
  const peer = { id: 'test-colleague', initials: 'Тестов М. И.' };
  const message = {
    id: messageId,
    topicId: threadId,
    senderUserId: peer.id,
    senderUser: peer,
    text: '<p>По проценту выполнения пока ждём решения.</p>',
    createdAt: '2026-07-02T11:39:51.000Z',
    updatedAt: '2026-07-02T11:39:51.000Z',
    status: 'DELIVERED',
    media: [],
    reactions: [],
    isReadByMe: true
  };

  const source = (page: Page): ReturnType<Page['locator']> =>
    page.locator('[data-message-id="' + messageId + '"]:visible').first();

  test.beforeEach(async ({ page }) => {
    // При первом открытии адреса список ещё не загружен, отдельного GET по id нет.
    await page.route('**/topics/' + threadId, route =>
      route.fulfill({ status: 404, body: '' })
    );
    await page.route('**/messages/topic/' + threadId + '*', route =>
      route.fulfill({ json: [] })
    );
  });

  // Когда соединение прерывается после ответа, вся полученная страница должна остаться доступна.
  const readOnce = async (page: Page): Promise<() => number> => {
    let calls = 0;
    const reply = {
      ...message,
      id: '60c374de-1a3e-45bd-a1fb-a1cb5a21102c',
      text: '<p>Завтра уточним на планёрке.</p>',
      createdAt: '2026-07-02T11:40:00.000Z'
    };

    await page.route('**/messages/' + messageId + '/around*', route =>
      ++calls === 1
        ? route.fulfill({ json: [reply, message] })
        : route.fulfill({ status: 503, body: '' })
    );

    return () => calls;
  };

  const expectContext = async (
    page: Page,
    calls: () => number
  ): Promise<void> => {
    await expect(source(page)).toBeInViewport({ timeout: 20_000 });
    await expect(
      page.getByText('Завтра уточним на планёрке.').first()
    ).toBeVisible();
    expect(calls()).toBe(1);
  };

  test('переход из ответа ИИ к исходному сообщению и обратно сохраняет черновик', async ({
    page
  }): Promise<void> => {
    await openDraftSession(
      page,
      'Решение на паузе. [Открыть обсуждение](' + path + ')'
    );

    const calls = await readOnce(page);

    await editor(page).fill('Проверить ещё один вопрос');
    const link = page.getByRole('link', { name: 'Открыть обсуждение' });

    await expect(link).toHaveAttribute('href', path);
    await link.click();
    await expect(page).toHaveURL(new RegExp('/dialogs/' + threadId + '$'));
    await expectContext(page, calls);
    await returnToAssistant(page, first);
    await expect(editor(page)).toHaveText('Проверить ещё один вопрос');
  });

  const openBeforeConnection = async (page: Page): Promise<void> => {
    await page.route(/\/src\/services\/useChat\.ts(?:\?t=\d+)?$/u, route =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `
            export * from '/src/services/useChat.ts?delayed';
            import { getChatSDK } from '/src/services/useChat.ts?delayed';
            export const waitForChatSDK = async () => null;
            export function onChatSDKReady(ready) {
              const resume = () => ready(getChatSDK());
              window.addEventListener('qa-sdk-ready', resume, { once: true });
              performance.mark('qa:waiting-for-sdk');
              return () => window.removeEventListener('qa-sdk-ready', resume);
            }
          `
      })
    );
    await page.goto(path);
    await page.waitForFunction(
      () => performance.getEntriesByName('qa:waiting-for-sdk').length > 0
    );
  };

  const latestPath = '**/messages/topic/' + threadId + '*';
  const newer = {
    ...message,
    id: '656b6385-5073-4296-a336-4013364745cf',
    text: '<p>Сообщение с последней страницы.</p>',
    createdAt: '2026-07-03T11:40:00.000Z'
  };

  const scrollHistory = async (
    page: Page,
    isMobile: boolean,
    queued = false
  ): Promise<void> => {
    const list = page.locator(
      '[data-testid$="-MessageList-UserMessagesWrapper"]:visible'
    );
    await expect(list).toBeVisible();
    // Окно начального позиционирования уже истекло.
    await page.waitForFunction(
      () =>
        performance.now() -
          performance.getEntriesByName('qa:waiting-for-sdk')[0].startTime >
        2500
    );

    await list.evaluate(
      (element, { mobile, onQueue }) => {
        const scrollNow = (): void => {
          const gesture = mobile
            ? new TouchEvent('touchmove', {
                bubbles: true,
                touches: [
                  new Touch({ identifier: 1, target: element, clientY: 160 })
                ]
              })
            : new WheelEvent('wheel', { deltaY: -300, bubbles: true });

          element.dispatchEvent(gesture);
        };

        if (!onQueue) return scrollNow();

        return new Promise<void>(resolve => {
          window.addEventListener(
            'qa-queued',
            () => {
              scrollNow();
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve())
              );
            },
            { once: true }
          );
          window.dispatchEvent(new Event('qa-sdk-ready'));
        });
      },
      { mobile: isMobile, onQueue: queued }
    );
  };

  test('позднее подключение, отказ по ссылке не блокирует повтор загрузки истории', async ({
    page
  }): Promise<void> => {
    let attempts = 0;
    const resume = hold();
    const failed = page.waitForResponse(latestPath);

    await page.route('**/messages/' + messageId + '/around*', route =>
      route.fulfill({ status: 403, body: '' })
    );
    await page.route(latestPath, async route => {
      if (++attempts === 1) {
        await route.fulfill({ status: 503, body: '' });
        return;
      }

      await resume.promise;
      await route.fulfill({ json: [newer] });
    });
    await openBeforeConnection(page);
    await (await failed).finished();

    try {
      await page.evaluate(() =>
        window.dispatchEvent(new Event('qa-sdk-ready'))
      );
      await expect(
        page.getByText('Исходное сообщение недоступно.').first()
      ).toBeVisible();
    } finally {
      resume.resolve();
    }

    await expect(
      page.getByText('Сообщение с последней страницы.').first()
    ).toBeVisible({ timeout: 20_000 });
    await expect(source(page)).toHaveCount(0);
    expect(attempts).toBeGreaterThan(1);
  });

  for (const state of ['недоступна', 'задерживается']) {
    test(`позднее подключение, последняя страница ${state}`, async ({
      page
    }): Promise<void> => {
      const calls = await readOnce(page);
      const last = hold();
      const requested = page.waitForRequest(latestPath);
      const response = page.waitForResponse(latestPath);

      await page.route(latestPath, async route => {
        if (state === 'недоступна') {
          await route.fulfill({ status: 503, body: '' });
          return;
        }

        await last.promise;
        await route.fulfill({ json: [newer] });
      });
      await openBeforeConnection(page);
      await requested;
      if (state === 'недоступна') await (await response).finished();

      try {
        await page.evaluate(() =>
          window.dispatchEvent(new Event('qa-sdk-ready'))
        );
        await expectContext(page, calls);
      } finally {
        last.resolve();
        await (await response).finished();
      }

      await page.evaluate(
        () =>
          new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          )
      );
      await expectContext(page, calls);
    });
  }

  test('позднее чтение кэша не скрывает найденное сообщение', async ({
    page
  }): Promise<void> => {
    const calls = await readOnce(page);
    const last = hold();
    const cache = Array.from({ length: 100 }, (_, i) => ({
      ...newer,
      id: 'cached-' + i,
      createdAt: new Date(Date.parse(newer.createdAt) + i * 1000).toISOString(),
      text: '<p>Сохранённое сообщение ' + i + '</p>'
    }));

    await page.route(latestPath, async route => {
      await last.promise;
      await route.fulfill({ json: [newer] });
    });
    await page.route(
      /\/src\/services\/useTopicMessagesCache\.ts(?:\?t=\d+)?$/u,
      route =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `
          export * from '/src/services/useTopicMessagesCache.ts?late';
          import { loadCachedTopicMessages as read } from '/src/services/useTopicMessagesCache.ts?late';
          export async function loadCachedTopicMessages(id, user) {
            if (id !== ${JSON.stringify(threadId)}) return read(id, user);
            performance.mark('qa:cache-reading');
            await new Promise(resolve => window.addEventListener('qa:cache-read', resolve, { once: true }));
            return ${JSON.stringify(cache)};
          }
        `
        })
    );
    try {
      await openBeforeConnection(page);
      await page.waitForFunction(
        () => performance.getEntriesByName('qa:cache-reading').length > 0
      );
      await page.evaluate(() =>
        window.dispatchEvent(new Event('qa-sdk-ready'))
      );
      await expectContext(page, calls);

      await page.evaluate(async id => {
        const mod = '/src/services/useMessages.ts';
        const {
          hydrateMessagesFromCache
        }: typeof import('../src/services/useMessages') = await import(mod);
        const pending = hydrateMessagesFromCache(id);

        window.dispatchEvent(new Event('qa:cache-read'));
        await pending;
        await new Promise<void>(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
      }, threadId);
      await expect(source(page)).toBeInViewport({ timeout: 5000 });
      await expectContext(page, calls);
    } finally {
      last.resolve();
    }
  });

  for (const sending of [false, true]) {
    const upload = sending ? 'активная отправка' : 'прерванная отправка';

    test(`открытие ссылки до загрузки кэша, ${upload}`, async ({
      page
    }): Promise<void> => {
      // На занятом устройстве фоновые задачи запускаются уже после записи файла.
      await page.addInitScript((): void => {
        const resume = new Promise<void>(resolve => {
          window.addEventListener('qa:resume-idle', () => resolve(), {
            once: true
          });
        });
        const schedule = window.requestIdleCallback?.bind(window);

        window.requestIdleCallback = (callback, options): number => {
          const run = (deadline: IdleDeadline): void => {
            void resume.then(() => callback(deadline));
          };

          return schedule
            ? schedule(run, options)
            : window.setTimeout(
                () => run({ didTimeout: true, timeRemaining: () => 0 }),
                0
              );
        };
      });
      await openDraftSession(page);

      const states = await page.evaluate(
        async ({ topic, anchor, sending }) => {
          const module = '/src/services/useMessages.ts';
          const shadow = '/src/services/useShadowChatSync.ts';
          const api: typeof import('../src/services/useMessages') =
            await import(module);
          const {
            saveShadowTopicSnapshot
          }: typeof import('../src/services/useShadowChatSync') = await import(
            shadow
          );
          const owner = 'local-ui-test-user';
          const createdAt = new Date('2026-07-02T11:39:51Z');
          const times = { createdAt, updatedAt: createdAt, deletedAt: null };
          const source: IMessage = {
            ...times,
            id: anchor,
            topicId: topic,
            senderUserId: 'peer',
            text: 'Результат поиска',
            status: 'DELIVERED',
            media: [],
            isEdit: false,
            isPin: false,
            isSystem: false,
            replyMessageId: null
          };
          const row = (percent: number): IMessage => ({
            ...source,
            id: 'pending',
            senderUserId: owner,
            status: 'WAIT',
            ex: JSON.stringify({ clientId: 'pending' }),
            text: 'Прикрепляю файл',
            media: [
              {
                ...times,
                id: 'upload',
                type: 'FILE',
                path: '',
                messageId: 'pending',
                originName: 'Отчёт.pdf',
                size: 100,
                isLoading: true,
                uploadPercent: percent
              }
            ]
          });

          if (
            !(await saveShadowTopicSnapshot(topic, [row(57)], 'local', owner, {
              replace: true
            }))
          )
            throw new Error('Не удалось сохранить вложение для проверки');

          window.dispatchEvent(new Event('qa:resume-idle'));
          const started = performance.now();

          while (!localStorage.getItem('chat.indexeddb.reset.done')) {
            if (performance.now() - started > 10_000) {
              throw new Error('Не завершилась начальная очистка кэша');
            }

            await new Promise<void>(resolve =>
              requestAnimationFrame(() => resolve())
            );
          }

          const loading = api.hydrateMessagesFromCache(topic, owner);

          api.saveMessagesToLocal(
            topic,
            sending ? [source, row(83)] : [source],
            {
              windowMode: 'around-anchor',
              anchorMessageId: anchor,
              syncLastMessage: false,
              skipPersist: true
            }
          );
          await loading;

          return [
            api.getMessagesByTopicId(topic),
            api.getFullMessagesByTopicId(topic)
          ].map(messages => {
            const file = messages.find(item => item.id === 'pending')
              ?.media?.[0];

            return {
              ids: messages.map(item => item.id).sort(),
              percent: file?.uploadPercent,
              failed: Boolean(file?.uploadError)
            };
          });
        },
        { topic: threadId, anchor: messageId, sending }
      );

      for (const state of states)
        expect(state).toEqual({
          ids: [messageId, 'pending'].sort(),
          percent: sending ? 83 : 57,
          failed: !sending
        });
    });
  }

  test('ссылка из личной переписки открывает старую реплику в избранном', async ({
    page
  }): Promise<void> => {
    const calls = await readOnce(page);
    const favorite = {
      id: threadId,
      type: 'DM',
      name: 'Избранное',
      isFavorite: true,
      members: [{ id: 'local-ui-test-user' }],
      info: { isPin: true }
    };

    await page.route(latestPath, route => route.fulfill({ json: [newer] }));
    await page.route('**/topics/' + threadId, route =>
      route.fulfill({ json: favorite })
    );
    await page.route(/\/topics\?[^/]*$/u, route =>
      route.fulfill({
        json: { data: [favorite], meta: { totalItems: 1, totalPages: 1 } }
      })
    );
    await openBeforeConnection(page);
    await expect
      .poll(
        () =>
          page.evaluate(async id => {
            const mod = '/src/composables/useMessageSearch.ts';
            const {
              getTopicById
            }: typeof import('../src/composables/useMessageSearch') =
              await import(mod);

            return getTopicById(id)?.isFavorite;
          }, threadId),
        { timeout: 12_000 }
      )
      .toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event('qa-sdk-ready')));

    await expect(page).toHaveURL(new RegExp('/favorites/' + threadId + '$'), {
      timeout: 15_000
    });
    await expectContext(page, calls);
  });

  test('позднее подключение, прокрутка после постановки перехода в очередь', async ({
    page,
    isMobile
  }): Promise<void> => {
    const calls = await readOnce(page);

    // Имитируем жест точно между проверкой ссылки и первой отрисовкой перехода.
    await page.route(
      /\/src\/composables\/useMessageSearch\.ts(?:\?t=\d+)?$/u,
      route =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `
          export * from '/src/composables/useMessageSearch.ts?queue';
          import { navigateToSearchResult as enqueue } from '/src/composables/useMessageSearch.ts?queue';
          export function navigateToSearchResult(result) {
            enqueue(result);
            window.dispatchEvent(new Event('qa-queued'));
          }
        `
        })
    );
    await page.route(latestPath, route => route.fulfill({ json: [newer] }));
    await openBeforeConnection(page);
    const current = page.getByText('Сообщение с последней страницы.').first();
    await expect(current).toBeVisible({ timeout: 20_000 });

    await scrollHistory(page, isMobile, true);

    expect(calls()).toBe(1);
    await expect(source(page)).toHaveCount(0);
    await expect(current).toBeInViewport();
  });

  for (const action of [
    'ждём',
    'уходим',
    'уходим во время загрузки',
    'прокручиваем историю',
    'прокручиваем во время загрузки'
  ]) {
    test(`таймаут подключения к сообщению, ${action}`, async ({
      page,
      isMobile
    }): Promise<void> => {
      const calls = await readOnce(page);
      await openBeforeConnection(page);
      await expect(
        page.getByText('Исходное сообщение недоступно.')
      ).toHaveCount(0);
      expect(calls()).toBe(0);

      const leave = async (): Promise<void> => {
        await page.evaluate(async id => {
          const navigation = '/src/composables/navigation/index.ts';
          (await import(navigation)).navigateToAI(id);
        }, first);
        await expect(editor(page)).toBeVisible();
      };

      if (action === 'прокручиваем историю')
        await scrollHistory(page, isMobile);
      if (action === 'уходим') await leave();

      const duringLoad = action.endsWith('во время загрузки');
      if (duringLoad) {
        await page.route(
          '**/messages/' + messageId + '/around*',
          async route => {
            if (action.startsWith('уходим')) await leave();
            else await scrollHistory(page, isMobile);

            await route.fallback();
          }
        );
      }
      const pendingReply = duringLoad
        ? page.waitForResponse('**/messages/' + messageId + '/around*')
        : undefined;

      await page.evaluate(() =>
        window.dispatchEvent(new Event('qa-sdk-ready'))
      );
      if (action === 'ждём') {
        await expectContext(page, calls);
      } else {
        if (pendingReply) await (await pendingReply).finished();
        await page.evaluate(
          () =>
            new Promise<void>(resolve =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve())
              )
            )
        );

        if (action.startsWith('уходим')) {
          await expect(page).toHaveURL(new RegExp('/ai/' + first + '$'));
          await expect(editor(page)).toBeVisible();
        }

        await expect(source(page)).toHaveCount(0);
        expect(calls()).toBe(duringLoad ? 1 : 0);
      }
    });
  }

  for (const section of ['dialogs', 'group']) {
    test(`выбор веб-версии сохраняет найденное сообщение, ${section}`, async ({
      page
    }): Promise<void> => {
      const calls = await readOnce(page);

      await page.goto(path.replace('dialogs', section) + '&appClient=web');
      await expectContext(page, calls);
    });

    test(`прямое открытие до загрузки списка, ${section}`, async ({
      page
    }): Promise<void> => {
      const calls = await readOnce(page);

      await page.addInitScript((): void => {
        window.addEventListener(
          'click',
          event => {
            const link = event.target;

            if (
              link instanceof HTMLAnchorElement &&
              ['sepchat:', 'intent:'].includes(link.protocol)
            ) {
              event.preventDefault();
              performance.mark('qa:open-app');
            }
          },
          true
        );
      });

      // Последняя страница может быть недоступна, окно вокруг ссылки доступно.
      await page.route('**/messages/topic/' + threadId + '*', route =>
        route.fulfill({ status: 503, body: '' })
      );
      await page.goto(path.replace('dialogs', section));
      await expect(page.locator('#startup-shell')).toHaveCount(0, {
        timeout: 30_000
      });
      await expectContext(page, calls);
      await expect(page).toHaveURL(new RegExp('/' + section + '/' + threadId));
      expect(
        await page.evaluate(
          () => performance.getEntriesByName('qa:open-app').length
        )
      ).toBe(0);
    });
  }

  for (const [reason, data] of [
    [
      'исходная реплика из другой беседы',
      [{ ...message, topicId: 'other-topic' }]
    ],
    [
      'соседняя реплика из другой беседы',
      [message, { ...message, id: 'other', topicId: 'other-topic' }]
    ],
    ['отказ в доступе', null],
    ['сообщение удалено', [{ ...message, deletedAt: message.updatedAt }]]
  ] as const) {
    test(`не открывает источник, ${reason}`, async ({ page }) => {
      await page.route('**/messages/' + messageId + '/around*', route =>
        data
          ? route.fulfill({ json: data })
          : route.fulfill({ status: 403, body: '' })
      );
      await openDraftSession(page, '[Открыть обсуждение](' + path + ')');
      await editor(page).fill('Только в моём диалоге');
      await page.getByRole('link', { name: 'Открыть обсуждение' }).click();
      await expect(
        page.getByText('Исходное сообщение недоступно.').first()
      ).toBeVisible();
      await expect(editor(page)).toHaveText('Только в моём диалоге');
      await expect(page).toHaveURL(new RegExp('/ai/' + first + '$'));
      await expect(source(page)).toHaveCount(0);
    });
  }
});

test('поздний ответ прошлой вкладки не подменяет беседы другого сотрудника', async ({
  page
}): Promise<void> => {
  const directory = {
    ownerId: 'local-ui-test-user',
    organizationId: 'company',
    next: null,
    items: [
      {
        kind: 'chat',
        threadId: first,
        title: 'Обновлённый чат',
        updatedAt: 1,
        muted: false,
        deleted: false
      }
    ]
  };

  const refresh = (): Promise<void> =>
    page.evaluate(async (): Promise<void> => {
      const path = '/src/composables/useAiAssistant.ts';

      await (await import(path)).useAiAssistant().refreshConversationDirectory();
    });

  await page.route('**/conversations', route =>
    route.fulfill({ json: directory })
  );
  await openDraftSession(page);
  await refresh();

  const nextTab = await page.context().newPage();
  const key = 'sep:chat:ai-assistant:v1';

  await nextTab.route('**/session.html', route =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
  );
  await nextTab.goto('/session.html');
  await expect
    .poll(() => nextTab.evaluate(name => localStorage.getItem(name), key))
    .toContain('Обновлённый чат');

  const owner = 'local-ui-test-second-user';
  const saved = JSON.stringify({
    sessions: [
      {
        id: 'qa-next-owner',
        historyScope: JSON.stringify(['http://127.0.0.1:65530', owner]),
        title: 'Мой чат',
        messages: []
      }
    ],
    tasks: []
  });

  await page.route(
    '**/conversations',
    async route => {
      await nextTab.evaluate(
        ({ key, owner, saved }): void => {
          const session = localStorage.getItem('chat_auth_session');

          if (!session) throw new Error('Для смены сотрудника нужен вход');

          localStorage.setItem(
            'chat_auth_session',
            JSON.stringify({ ...JSON.parse(session), user: { id: owner } })
          );
          localStorage.setItem(key, saved);
        },
        { key, owner, saved }
      );
      await route.fulfill({ json: directory });
    },
    { times: 1 }
  );
  await refresh();

  expect(await nextTab.evaluate(name => localStorage.getItem(name), key)).toBe(
    saved
  );
});

test('после смены аккаунта черновик ИИ не виден другому сотруднику', async ({
  page
}): Promise<void> => {
  await openDraftSession(page);
  await editor(page).fill('Черновик первого сотрудника');
  let account = 'local-ui-test-user';

  await page.route('**/users/me/access', route =>
    route.fulfill({
      json: {
        userId: account,
        erpUserId: null,
        erpRoleId: null,
        access: { client: true, ai: true },
        effective: { client: true, ai: true }
      }
    })
  );

  const changeUser = async (id: string): Promise<void> => {
    account = id;
    await page.evaluate(
      userId => sessionStorage.setItem('qa-draft-owner', userId),
      id
    );
    await page.reload();
    await expect(editor(page)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL('/ai/' + first);
  };

  await changeUser('local-ui-test-second-user');
  await expect(editor(page)).toHaveText('');
  await changeUser('local-ui-test-user');
  await expect(editor(page)).toHaveText('Черновик первого сотрудника');
});

async function open(page: Page) {
  await page.goto(`/ai/${first}`);
  await expect(
    page.locator('.ai-assistant__message--assistant').filter({ hasText: quote })
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
}
async function reply(page: Page) {
  await page
    .locator('.ai-assistant__message--assistant')
    .filter({ hasText: quote })
    .click({ button: 'right' });
  await page.getByRole('button', { name: 'Ответить', exact: true }).click();
}

test('отказ до отправки сохраняет новый ввод и цитату, голосовой вызов не получает старый ответ', async ({
  page
}) => {
  let unavailable = false,
    reads = 0,
    runs = 0;
  const delayed = hold();
  await page.route('**/conversations/**', async route => {
    if (new URL(route.request().url()).pathname.endsWith('/messages')) {
      if (unavailable) {
        reads++;
        await delayed.promise;
        return route.fulfill({
          status: 503,
          json: {
            code: 'AI_CONVERSATION_UNAVAILABLE',
            userMessage: 'Не удалось загрузить переписку.'
          }
        });
      }
      return route.fulfill({
        json: snapshot([textMessage('old-answer', quote)])
      });
    }
    return route.fulfill({
      json: { generation: 0, deleted: false, protocol: 1 }
    });
  });
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    runs++;
    await route.abort();
  });
  await open(page);
  await reply(page);
  await editor(page).fill('Неотправленный текст');
  unavailable = true;
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect.poll(() => reads).toBe(1);
  await expect(editor(page)).toHaveText('Неотправленный текст');
  await editor(page).fill('Новый черновик во время ожидания');
  delayed.resolve();
  await expect(
    page.getByText('Не удалось загрузить переписку.', { exact: true }).first()
  ).toBeVisible();
  await expect(editor(page)).toHaveText('Новый черновик во время ожидания');
  await expect(
    page.locator('.ai-assistant__editor .chat__input__action')
  ).toContainText(quote);
  const result = await page.evaluate(async () => {
    const path = '/src/composables/useAiAssistant.ts';
    return (await import(path))
      .useAiAssistant()
      .sendMessage('Голосовой запрос при отказе');
  });
  expect(result).toBeNull();
  expect(runs).toBe(0);
  await expect(page.locator('.ai-assistant__message--user')).toHaveCount(0);
});

test('отложенный автофокус не снимает выделение пользователя при редактировании', async ({
  page
}) => {
  await page.route('**/conversations/**', route =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/messages')
        ? snapshot([
            textMessage('editable-user', 'Редактируемый текст', 'user'),
            textMessage('old-answer', quote)
          ])
        : { generation: 0, deleted: false, protocol: 1 }
    })
  );
  await open(page);
  await page.locator('.ai-assistant__message--user').click({ button: 'right' });
  await page.evaluate(() => {
    const schedule = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const frames = new Map<number, FrameRequestCallback>();
    let sequence = -1;
    window.requestAnimationFrame = callback => {
      const id = sequence--;
      frames.set(id, callback);
      return id;
    };
    window.cancelAnimationFrame = id => {
      if (!frames.delete(id)) cancel(id);
    };
    Object.assign(window, {
      releaseQaFocusFrames: () => {
        window.requestAnimationFrame = schedule;
        window.cancelAnimationFrame = cancel;
        for (const callback of frames.values()) callback(performance.now());
        frames.clear();
      }
    });
  });
  // Кнопка уже видна в открытом меню; намеренно удерживаем браузерные кадры автофокуса.
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click({ force: true });
  await expect(editor(page)).toHaveText('Редактируемый текст');
  await editor(page).focus();
  await page.keyboard.press('ControlOrMeta+A');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('Редактируемый текст');
  await page.evaluate(() => {
    (
      window as unknown as { releaseQaFocusFrames: () => void }
    ).releaseQaFocusFrames();
  });
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('Редактируемый текст');
  await page.keyboard.insertText('Только новый текст');
  await expect(editor(page)).toHaveText('Только новый текст');
});

test('откат первой записи сохраняет черновик и не оставляет дубль при повторной отправке', async ({
  page
}) => {
  let runs = 0;
  await page.route('**/api/agents/generalAgent/stream*', route => {
    runs++;
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Ответ после восстановления записи"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await page.goto(`/ai/${first}`);
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  await editor(page).fill('Запрос с отказом записи');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let aborted = false;
    let writes = 0;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      const value = args[0];
      if (
        value.messages?.some(
          (message: { content: string }) =>
            message.content === 'Запрос с отказом записи'
        )
      ) {
        document.documentElement.dataset.qaSubmissionWrites = String(++writes);
        if (!aborted) {
          aborted = true;
          const transaction = this.transaction;
          request.addEventListener('success', () => transaction.abort(), {
            once: true
          });
        }
      }
      return request;
    };
  });
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect(
    page
      .getByText('Не удалось сохранить историю чата.', { exact: true })
      .first()
  ).toBeVisible();
  await expect(editor(page)).toHaveText('Запрос с отказом записи');
  await expect(page.locator('.ai-assistant__message--user')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute(
    'data-qa-submission-writes',
    '1'
  );
  expect(runs).toBe(0);
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect(
    page
      .locator('.ai-assistant__message--assistant')
      .filter({ hasText: 'Ответ после восстановления записи' })
  ).toBeVisible();
  await expect(editor(page)).toHaveText('');
  await expect(page.locator('.ai-assistant__message--user')).toHaveCount(1);
  expect(runs).toBe(1);
});

test('принятое сообщение очищает редактор до ответа, поздний ответ не стирает следующий черновик', async ({
  page
}) => {
  const delayed = hold();
  let runs = 0;
  const saved = [textMessage('old-answer', quote)];
  await page.route('**/conversations/**', route =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/messages')
        ? snapshot(saved)
        : { generation: 0, deleted: false, protocol: 1 }
    })
  );
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    runs++;
    const body = route.request().postDataJSON();
    expect(body.messages).toEqual([
      { role: 'user', content: 'Отправляемый текст' }
    ]);
    await delayed.promise;
    saved.push({
      ...textMessage('new-user', 'Отправляемый текст', 'user'),
      requestId: body.requestContext.requestId
    });
    saved.push({
      ...textMessage('new-answer', 'Ответ текущего запроса'),
      requestId: body.requestContext.requestId
    });
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Ответ текущего запроса"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await open(page);
  await editor(page).fill('Отправляемый текст');
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect.poll(() => runs).toBe(1);
  await expect(editor(page)).toHaveText('');
  await editor(page).fill('Следующий черновик');
  delayed.resolve();
  await expect(
    page
      .locator('.ai-assistant__message--assistant')
      .filter({ hasText: 'Ответ текущего запроса' })
  ).toBeVisible();
  await expect(editor(page)).toHaveText('Следующий черновик');
  expect(runs).toBe(1);
});

test('очищает отправленный текст, когда внешний черновик уже пуст', async ({
  page
}): Promise<void> => {
  const delayed = hold();
  const input = 'Можешь создать новую задачу на доске задач';
  await page.route('**/conversations/**', route =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/messages')
        ? snapshot([textMessage('old-answer', quote)])
        : { generation: 0, deleted: false, protocol: 1 }
    })
  );
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    await delayed.promise;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"finish"}\n\n'
    });
  });

  await open(page);
  await editor(page).evaluate((element, text): void => {
    const surface = element as HTMLElement & { editor: Editor };
    surface.editor.commands.setContent(text, { emitUpdate: false });
  }, input);
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();

  try {
    await expect(page.locator('.ai-assistant__message--user')).toContainText(
      input
    );
    await expect(editor(page)).toHaveText('');
  } finally {
    delayed.resolve();
  }
});

for (const kind of ['chat', 'agent'] as const) {
  test(`первое сообщение в ${kind} сохраняет следующий черновик и выбранный раздел`, async ({
    page, isMobile
  }): Promise<void> => {
    test.skip(kind === 'agent' && isMobile, 'Локальные папки доступны в настольном Tauri');
    if (kind === 'agent') await mockDesktopAiWorkspace(page);

    const delayed = hold();
    let runs = 0;
    let submittedThread = '';
    const initialized = new Set([first, second]);
    let initializations = 0;
    const saved = new Map<string, ReturnType<typeof textMessage>[]>([
      [first, [textMessage('old-answer', quote)]]
    ]);
    await page.route('**/conversations/**', route => {
      const path = new URL(route.request().url()).pathname.split('/');
      const id = decodeURIComponent(path[path.indexOf('conversations') + 1]);
      if (path.at(-1) === 'initialize') {
        expect(route.request().method()).toBe('POST');
        expect(route.request().postDataJSON()).toEqual({ generation: 0 });
        expect([first, second]).not.toContain(id);
        initialized.add(id);
        initializations++;
        return route.fulfill({
          json: { generation: 0, deleted: false, protocol: 1 }
        });
      }
      return route.fulfill({
        json:
          path.at(-1) === 'messages'
            ? snapshot(saved.get(id) ?? [])
            : {
                generation: 0,
                deleted: false,
                protocol: initialized.has(id) ? 1 : 0
              }
      });
    });
    const endpoint = kind === 'agent' ? '**/desktop-workspace/stream' : '**/api/agents/generalAgent/stream*';
    await page.route(endpoint, async route => {
      runs++;
      const body = route.request().postDataJSON();
      submittedThread = body.requestContext.threadId;
      if (kind === 'agent') {
        expect(body.requestContext.desktopWorkspaceId).toMatch(/^[a-f0-9-]{36}$/);
        expect(initializations).toBe(0);
      } else {
        expect(body.memory.thread).toBe(submittedThread);
        expect(initializations).toBe(1);
        expect(body.requestContext.conversationProtocol).toBe(1);
      }
      expect(body.messages).toEqual([
        { role: 'user', content: 'Первое поручение' }
      ]);
      await delayed.promise;
      saved.set(submittedThread, [
        {
          ...textMessage('created-user', 'Первое поручение', 'user'),
          requestId: body.requestContext.requestId
        },
        {
          ...textMessage('created-answer', 'Ответ нового диалога'),
          requestId: body.requestContext.requestId
        }
      ]);
      await route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"type":"text-delta","payload":{"text":"Ответ нового диалога"}}\n\ndata: {"type":"finish"}\n\n'
      });
    });
    await open(page);
    await page.evaluate(async value => {
      const path = '/src/composables/useAiAssistant.ts';
      const api = (await import(path)).useAiAssistant();
      api.startNewSession(value);
    }, kind);
    if (kind === 'agent') {
      await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
      await expect(page.getByRole('button', { name: 'Сменить папку проекта' })).toContainText('Example');
    }
    await editor(page).fill('Первое поручение');
    await page
      .locator('.ai-assistant__editor .toolbar-button.right:visible')
      .click();
    await expect.poll(() => runs).toBe(1);
    expect(submittedThread).not.toBe(first);
    expect(submittedThread).not.toBe(second);
    expect(submittedThread).not.toBe('');
    await expect(editor(page)).toHaveText('');
    await editor(page).fill('Следующий черновик нового диалога');
    delayed.resolve();
    await expect(
      page
        .locator('.ai-assistant__message--assistant')
        .filter({ hasText: 'Ответ нового диалога' })
    ).toBeVisible();
    await navigate(page, second);
    await expect(editor(page)).toHaveText('');
    await navigate(page, submittedThread);
    await expect(editor(page)).toHaveText('Следующий черновик нового диалога');
    const context = await page.evaluate(async () => {
      const path = '/src/composables/useAiAssistant.ts';
      const api = (await import(path)).useAiAssistant();
      return { tab: api.activeTab.value, kind: api.activeSession.value?.kind };
    });
    expect(context).toEqual({ tab: kind === 'agent' ? 'agents' : 'chats', kind });
    expect(runs).toBe(1);
  });
}

test('отказ начала нового чата сохраняет черновик и запрещает отправку по старому протоколу', async ({
  page
}) => {
  let available = false,
    runs = 0,
    initializations = 0;
  const initialized = new Set([first, second]);
  await page.route('**/conversations/**', route => {
    const path = new URL(route.request().url()).pathname.split('/');
    const id = path[path.indexOf('conversations') + 1];
    if (path.at(-1) === 'initialize') {
      initializations++;
      if (!available)
        return route.fulfill({
          status: 503,
          json: {
            code: 'AI_CONVERSATION_UNAVAILABLE',
            userMessage:
              'Не удалось начать сохранение переписки. Попробуйте позже.'
          }
        });
      initialized.add(id);
    }
    return route.fulfill({
      json:
        path.at(-1) === 'messages'
          ? snapshot(id === first ? [textMessage('old-answer', quote)] : [])
          : {
              generation: 0,
              deleted: false,
              protocol: initialized.has(id) ? 1 : 0
            }
    });
  });
  await page.route('**/api/agents/generalAgent/stream*', route => {
    runs++;
    expect(
      route.request().postDataJSON().requestContext.conversationProtocol
    ).toBe(1);
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Ответ после восстановления"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await open(page);
  await page.evaluate(async () => {
    const path = '/src/composables/useAiAssistant.ts';
    (await import(path)).useAiAssistant().startNewSession();
  });
  await editor(page).fill('Не потерять первое сообщение');
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect(
    page
      .getByText('Не удалось начать сохранение переписки. Попробуйте позже.', {
        exact: true
      })
      .first()
  ).toBeVisible();
  expect(initializations).toBe(1);
  expect(runs).toBe(0);
  await expect(editor(page)).toHaveText('Не потерять первое сообщение');
  available = true;
  await page
    .locator('.ai-assistant__editor .toolbar-button.right:visible')
    .click();
  await expect.poll(() => runs).toBe(1);
  expect(initializations).toBe(2);
  await expect(editor(page)).toHaveText('');
});

for (const networkFailure of [false, true]) {
  test(`отказ загрузки сохраняет файл в исходном черновике, сетевой отказ: ${networkFailure}`, async ({
    page
  }) => {
    const delayed = hold();
    let targets = 0,
      runs = 0,
      uploadAllowed = false;
    const attachment = {
      attachmentId: crypto.randomUUID(),
      contentHash: 'a'.repeat(64),
      name: 'неотправленный.txt',
      size: 5,
      contentType: 'text/plain',
      transferToken: 't'.repeat(80),
      expiresAt: Date.now() + 600_000
    };
    const saved = [textMessage('old-answer', quote)];
    await page.route('**/conversations/**', route =>
      route.fulfill({
        json: new URL(route.request().url()).pathname.endsWith('/messages')
          ? snapshot(saved)
          : { generation: 0, deleted: false, protocol: 1 }
      })
    );
    await page.route('**/media/ai-attachments/upload-target', async route => {
      targets++;
      if (!uploadAllowed) {
        await delayed.promise;
        if (networkFailure) return route.abort('connectionrefused');
        return route.fulfill({
          status: 503,
          json: { message: 'Не удалось подготовить загрузку файла.' }
        });
      }
      return route.fulfill({
        json: {
          uploadUrl: 'http://127.0.0.1:65530/media/encrypted-upload/qa-draft',
          attachmentToken: 'qa-stage'
        }
      });
    });
    await page.route('**/media/encrypted-upload/qa-draft', route =>
      route.fulfill({ status: 200, body: '' })
    );
    await page.route('**/media/ai-attachments/complete', route =>
      route.fulfill({ json: attachment })
    );
    await page.route('**/media/ai-attachments/refresh', route =>
      route.fulfill({ json: { attachments: [attachment] } })
    );
    await page.route('**/api/agents/generalAgent/stream*', route => {
      runs++;
      const body = route.request().postDataJSON();
      expect(body.memory.thread).toBe(first);
      expect(body.requestContext.attachments).toHaveLength(1);
      expect(body.requestContext.attachments[0].name).toBe(attachment.name);
      expect(body.requestContext.messagePresentation.replyTo.content).toBe(
        quote
      );
      return route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"type":"text-delta","payload":{"text":"Файл принят"}}\n\ndata: {"type":"finish"}\n\n'
      });
    });
    await open(page);
    await reply(page);
    await editor(page).fill('Текст с файлом');
    await page
      .locator('.ai-assistant__editor input[type="file"]:not([accept])')
      .setInputFiles({
        name: attachment.name,
        mimeType: 'text/plain',
        buffer: Buffer.from('hello')
      });
    await page.locator('.attach-modal button.primary-yui-kit.right').click();
    await expect.poll(() => targets).toBe(1);
    await navigate(page, second);
    await expect(editor(page)).toHaveText('');
    await editor(page).fill('Черновик другого чата');
    delayed.resolve();
    await expect(
      page
        .getByText(
          networkFailure
            ? 'Не удалось связаться с сервером файлов. Проверьте соединение и повторите отправку.'
            : 'Не удалось подготовить загрузку файла.',
          { exact: true }
        )
        .first()
    ).toBeVisible();
    await expect(editor(page)).toHaveText('Черновик другого чата');
    await expect(page.locator('dialog.attach-modal-container')).toHaveCount(0);
    await navigate(page, first);
    await expect(page.locator('dialog.attach-modal-container')).toBeVisible();
    await expect(
      page.locator('.attach-modal').getByText(attachment.name, { exact: true })
    ).toBeVisible();
    await expect(editor(page)).toHaveText('Текст с файлом');
    await navigate(page, second);
    await expect(page.locator('dialog.attach-modal-container')).toHaveCount(0);
    await expect(editor(page)).toHaveText('Черновик другого чата');
    await navigate(page, first);
    await expect(page.locator('dialog.attach-modal-container')).toBeVisible();
    uploadAllowed = true;
    await page.locator('.attach-modal button.primary-yui-kit.right').click();
    await expect.poll(() => runs).toBe(1);
    await expect(editor(page)).toHaveText('');
    expect(targets).toBe(2);
  });
}
