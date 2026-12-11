import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures/ai-history';

test.use({ dismissDesktopInstall: true });

const CHAT_SESSION_ID = 'collapsed-menu-chat';
const SECOND_CHAT_SESSION_ID = 'collapsed-menu-second-chat';
const TASK_SESSION_ID = 'collapsed-menu-task-chat';
const TASK_DRAFT_SESSION_ID = 'collapsed-menu-task-draft';

test.beforeEach(async ({ page }, testInfo) => {
  await page.route(/\/chat-folders(?:\?.*)?$/, route =>
    route.fulfill({ json: [] })
  );
  await page.route('**/conversations', route =>
    route.fulfill({
      json: {
        ownerId: 'local-ui-test-user',
        organizationId: 'test',
        items: [],
        next: null
      }
    })
  );
  await page.route('**/users/me/access', route =>
    route.fulfill({
      json: {
        userId: 'local-ui-test-user',
        effective: { client: true, ai: true }
      }
    })
  );
  await page.route('**/automations', route =>
    route.fulfill({
      status: 503,
      json: { message: 'Тест использует сохранённые локальные задачи' }
    })
  );
  await page.addInitScript(
    ({
      chatSessionId,
      secondChatSessionId,
      taskSessionId,
      taskDraftSessionId,
      includeTaskDraft,
      pausedTask
    }) => {
      const organizationUrl = 'http://127.0.0.1:65530';
      Object.defineProperty(navigator, 'standalone', {
        configurable: true,
        value: true
      });
      const config = {
        CHAT_MASTRA_URL: 'http://127.0.0.1:4111',
        CHAT_API_DOMAIN: organizationUrl,
        CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530',
        CHAT_ERP_URL: 'http://127.0.0.1:5000'
      };

      localStorage.setItem(
        'chat_runtime_organizations',
        JSON.stringify([{ url: organizationUrl, config }])
      );
      localStorage.setItem('chat_runtime_last_organization', organizationUrl);
      localStorage.setItem(
        'chat_auth_session',
        JSON.stringify({
          token: 'local-ui-test',
          user: { id: 'local-ui-test-user', name: 'Тест' }
        })
      );
      if (!localStorage.getItem('sep:chat:ai-assistant:v1'))
        localStorage.setItem(
          'sep:chat:ai-assistant:v1',
          JSON.stringify({
            sessions: [
              {
                id: chatSessionId,
                historyScope: JSON.stringify([organizationUrl, 'local-ui-test-user']),
                title: 'Рабочий чат',
                description: 'Тест',
                time: '10:00',
                messages: []
              },
              {
                id: secondChatSessionId,
                title: 'Второй рабочий чат',
                description: 'Тест разделителя',
                time: '09:30',
                messages: []
              },
              {
                id: taskSessionId,
                title: 'Чат запланированной задачи',
                description: 'Тест',
                time: '09:00',
                messages: []
              },
              ...(includeTaskDraft
                ? [
                    {
                      id: taskDraftSessionId,
                      kind: 'task',
                      title: 'Сводка ожидает подтверждения',
                      description: 'Требуется подтверждение',
                      time: '08:55',
                      messages: []
                    }
                  ]
                : [])
            ].map(session => ({
              ...session,
              historyScope: JSON.stringify([organizationUrl, 'local-ui-test-user'])
            })),
            tasks: [
              {
                id: 'planned-task',
                sessionId: taskSessionId,
                title: 'Ежедневная сводка',
                description: 'Информация за рабочий день',
                schedule: 'Каждый день в 8:00',
                enabled: !pausedTask
              }
            ],
            permissionMode: 'ask'
          })
        );
      if (!sessionStorage.getItem('menu-collapse'))
        sessionStorage.setItem('menu-collapse', 'true');
    },
    {
      chatSessionId: CHAT_SESSION_ID,
      secondChatSessionId: SECOND_CHAT_SESSION_ID,
      taskSessionId: TASK_SESSION_ID,
      taskDraftSessionId: TASK_DRAFT_SESSION_ID,
      includeTaskDraft: testInfo.title.includes('показывает задачи и AI-чаты'),
      pausedTask: testInfo.title.endsWith(': paused')
    }
  );
});

test('прочитанный ответ ИИ не возвращает зелёный индикатор ни в одно меню', async ({
  page
}, testInfo): Promise<void> => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  test.setTimeout(120_000);

  const replies = [
    'Ответ в открытом чате',
    'Ответ в фоновом чате',
    'Ответ в скрытом окне'
  ];
  const gates = replies.map(() => Promise.withResolvers<void>());
  let requests = 0;
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    const index = requests++;
    await gates[index].promise;

    const event = { type: 'text-delta', payload: { text: replies[index] } };
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify(event)}\n\ndata: {"type":"finish"}\n\n`
    });
  });
  await page.addInitScript((): void =>
    sessionStorage.setItem('menu-collapse', 'false')
  );

  await page.goto('/ai', { waitUntil: 'domcontentloaded' });
  const sidebar = page.getByTestId('AI-MenuPanel');
  const row = (title: string): Locator =>
    sidebar.locator('.ai-menu-panel__row-main').filter({
      has: page.getByText(title, { exact: true })
    });
  const first = row('Рабочий чат');
  const second = row('Второй рабочий чат');
  const footer = page.locator('.menu-bottom-nav__ai-control');
  const rowStatus = first.locator('.ai-menu-panel__activity-status');
  const footerStatus = footer.locator(
    '.menu-bottom-nav__ai-status, .menu-bottom-nav__unread-count'
  );
  const thread = page.getByTestId('AI-Assistant');
  const editor = thread.locator('.ai-assistant__editor');
  const send = async (question: string): Promise<void> => {
    await expect(thread.locator('.ai-assistant__thinking')).toHaveCount(0);
    await editor.locator('[contenteditable=true]:visible').fill(question);
    const request = page.waitForRequest('**/api/agents/generalAgent/stream*');
    await editor.locator('.toolbar-button.right:visible').click();
    await request;
  };

  await expect(first).toBeVisible({ timeout: 60_000 });
  const ready = page.waitForResponse(
    response =>
      new URL(response.url()).pathname === `/action-tasks/${CHAT_SESSION_ID}` &&
      response.ok()
  );
  await first.click();
  await ready;

  try {
    await send('Первый вопрос');
    gates[0].resolve();
    await expect(thread.getByText(replies[0], { exact: true })).toBeVisible();
    await expect(rowStatus).toHaveCount(0);
    await expect(footerStatus).toHaveCount(0);

    await send('Второй вопрос');
    await second.click();
    gates[1].resolve();
    await expect(rowStatus).toHaveClass(/--success/);
    await expect(footer.locator('.menu-bottom-nav__unread-count')).toHaveText(
      '1'
    );

    await first.click();
    await expect(thread.getByText(replies[1], { exact: true })).toBeVisible();
    await expect(rowStatus).toHaveCount(0);
    await expect(footerStatus).toHaveCount(0);
    await second.click();
    await expect(rowStatus).toHaveCount(0);
    await expect(footerStatus).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(second).toBeVisible({ timeout: 30_000 });
    await expect(rowStatus).toHaveCount(0);
    await expect(footerStatus).toHaveCount(0);
    await first.click();
    await expect(thread.getByText(replies[1], { exact: true })).toBeVisible();
    await expect(footerStatus).toHaveCount(0);

    await send('Третий вопрос');
    await page.evaluate((): void => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden'
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    gates[2].resolve();
    await expect(rowStatus).toHaveClass(/--success/);
    await expect(footer.locator('.menu-bottom-nav__ai-status')).toHaveClass(
      /--success/
    );

    await page.evaluate((): void => {
      Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(thread.getByText(replies[2], { exact: true })).toBeVisible();
    await expect(rowStatus).toHaveCount(0);
    await expect(footerStatus).toHaveCount(0);
  } finally {
    gates.forEach(gate => gate.resolve());
  }
});

test('уведомление СЭПи в фоне позволяет прочитать и ответить в исходном диалоге', async ({ page }, testInfo): Promise<void> => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  test.setTimeout(120_000);
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    requests.push(route.request().postData() || '');
    await release.promise;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Результат сводки"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await page.addInitScript(() => sessionStorage.setItem('menu-collapse', 'false'));
  await page.goto(`/ai/${CHAT_SESSION_ID}`);
  const editor = page.locator('.ai-assistant__editor');
  await editor.locator('[contenteditable=true]:visible').fill('Составь сводку');
  const requested = page.waitForRequest('**/api/agents/generalAgent/stream*');
  await editor.locator('.toolbar-button.right:visible').click();
  await requested;
  await page.getByTestId('AI-MenuPanel').getByText('Второй рабочий чат', { exact: true }).click();
  await page.evaluate(async () => {
    Reflect.set(window, 'isTauri', true);
    const { mockIPC, mockWindows } = await import('/node_modules/@tauri-apps/api/mocks.js');
    mockWindows('main');
    mockIPC((cmd: string, args: { payload?: string | object }) => {
      if (cmd === 'show_windows_notification' || cmd === 'show_linux_notification') {
        sessionStorage.setItem('qa-ai-notification', typeof args.payload === 'string' ? args.payload : JSON.stringify(args.payload));
      }
      return true;
    });
  });
  const directoryGate = Promise.withResolvers<void>();
  const directoryRequested = page.waitForRequest('**/conversations');
  await page.route('**/conversations', async route => {
    await directoryGate.promise;
    await route.fulfill({ json: {
      ownerId: 'local-ui-test-user', organizationId: 'test', next: null,
      items: [{ threadId: CHAT_SESSION_ID, kind: 'chat', title: 'Рабочий чат', updatedAt: 1,
        preview: { text: 'Старая подпись', timestamp: 1 }, muted: false, deleted: false }]
    } });
  });
  const directory = page.evaluate(async () => {
    const { useAiAssistant } = await import('/src/composables/useAiAssistant.ts');
    await useAiAssistant().refreshConversationDirectory();
  });
  await directoryRequested;
  release.resolve();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('qa-ai-notification'))).toContain('ai_message');
  directoryGate.resolve();
  await directory;
  await expect(page.getByTestId('AI-MenuPanel').locator('.ai-menu-panel__row-main').filter({ hasText: 'Рабочий чат' }).first().locator('small')).toHaveText('Результат сводки');
  await page.evaluate(async () => {
    const payload = JSON.parse(sessionStorage.getItem('qa-ai-notification')!);
    const { handleAiNotification } = await import('/src/services/ai-notification-actions.ts');
    await handleAiNotification({ ...payload, action: 'reply', accountId: 'other', replyText: 'Чужой ответ' });
    await handleAiNotification({ ...payload, action: 'read' });
  });
  await expect(page.locator('.menu-bottom-nav__unread-count')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(SECOND_CHAT_SESSION_ID));
  await page.evaluate(async () => {
    const payload = JSON.parse(sessionStorage.getItem('qa-ai-notification')!);
    const { handleAiNotification } = await import('/src/services/ai-notification-actions.ts');
    const reply = { ...payload, action: 'reply', replyText: 'Уточни решение' };
    await Promise.all([handleAiNotification(reply), handleAiNotification(reply)]);
  });
  await expect(page).toHaveURL(new RegExp(CHAT_SESSION_ID));
  expect(requests).toHaveLength(2);
  expect(requests[1]).toContain('Уточни решение');
  expect(requests[1]).toContain(CHAT_SESSION_ID);
});

test('ответ из уведомления ждёт историю после запуска приложения', async ({ page }, testInfo): Promise<void> => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  await page.addInitScript(({ first, second }) => {
    const historyScope = JSON.stringify(['http://127.0.0.1:65530', 'local-ui-test-user']);
    const sessions = [first, second].map(id => ({
      id, kind: 'chat', historyScope, title: id, description: '', time: '', messages: []
    }));
    const activities = [{ sessionId: first, title: first, description: 'Ответ готов', status: 'success',
      updatedAt: Date.now(), isBackground: true, notificationId: 'cold-reply' }];
    localStorage.setItem('sep:chat:ai-assistant:v1', JSON.stringify({
      sessions, tasks: [], activities, activitiesOwnerId: 'local-ui-test-user'
    }));
    sessionStorage.setItem('menu-collapse', 'false');
  }, { first: CHAT_SESSION_ID, second: SECOND_CHAT_SESSION_ID });
  const requests: string[] = [];
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    requests.push(route.request().postData() || '');
    await route.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"finish"}\n\n' });
  });
  await page.goto('/ai/' + SECOND_CHAT_SESSION_ID, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('AI-Assistant')).toBeVisible({ timeout: 30_000 });
  const historyRequested = page.waitForRequest('**/conversations/' + CHAT_SESSION_ID);
  const historyGate = Promise.withResolvers<void>();
  await page.route('**/conversations/' + CHAT_SESSION_ID, async route => {
    await historyGate.promise;
    await route.fallback();
  });
  const replying = page.evaluate(async threadId => {
    const { handleAiNotification } = await import('/src/services/ai-notification-actions.ts');
    await handleAiNotification({ accountId: 'local-ui-test-user', threadId,
      topicId: 'ai:local-ui-test-user:' + threadId, messageId: 'cold-reply', action: 'reply', replyText: 'Уточни срок' });
  }, CHAT_SESSION_ID);
  try {
    await historyRequested;
    expect(requests).toHaveLength(0);
  } finally {
    historyGate.resolve();
  }
  await replying;
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain(CHAT_SESSION_ID);
  expect(requests[0]).toContain('Уточни срок');
});

test('резервное уведомление пропускает уже прочитанный ответ', async ({ page }, testInfo): Promise<void> => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  await page.goto('/ai');
  const result = await page.evaluate(async () => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Linux' });
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { platform: 'Linux' } });
    Reflect.set(window, 'isTauri', true);
    const { mockIPC } = await import('/node_modules/@tauri-apps/api/mocks.js');
    let relevant = true;
    let nativeCalls = 0;
    mockIPC((command: string): boolean => {
      if (command === 'show_linux_notification') {
        relevant = false;
        nativeCalls++;
        return false;
      }

      return true;
    });
    const { showTauriNotification } = await import('/src/services/useTauriNotifications.ts');
    const shown = await showTauriNotification({
      title: 'СЭПи', extra: { type: 'ai_message' }, stillRelevant: () => relevant
    });

    return { shown, nativeCalls };
  });
  expect(result).toEqual({ shown: false, nativeCalls: 1 });
});

test('после перезагрузки оба меню восстанавливают статус поручения и обновляют его с сервера', async ({
  page
}, testInfo): Promise<void> => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  test.setTimeout(120_000);
  let completed = false;
  const readTask = (): object => ({
    id: 'qa-restored-plan',
    requestId: 'qa-restored-request',
    title: 'Проверка фонового поручения',
    revision: 1,
    version: completed ? 2 : 1,
    digest: '0'.repeat(64),
    approved: true,
    createdAt: 1,
    updatedAt: completed ? 2 : 1,
    completed: completed ? 1 : 0,
    status: completed ? 'completed' : 'running',
    steps: []
  });
  await page.route(`**/action-tasks/${CHAT_SESSION_ID}`, route =>
    route.fulfill({ json: { tasks: [readTask()] } })
  );
  await page.goto(`/ai/${SECOND_CHAT_SESSION_ID}`);
  await expect(page.locator('.ai-menu-panel--collapse')).toBeVisible({
    timeout: 30_000
  });
  await expect(page.locator('#startup-shell')).toHaveCount(0);
  await page.evaluate(sessionId => {
    const key = 'sep:chat:ai-assistant:v1';
    const state = JSON.parse(localStorage.getItem(key) || '{}');
    state.activitiesOwnerId = 'local-ui-test-user';
    state.activities = [
      {
        sessionId,
        title: 'Рабочий чат',
        description: 'Проверяю состояние поручения',
        status: 'running',
        updatedAt: Date.now(),
        isBackground: false,
        requestId: 'qa-restored-request'
      }
    ];
    localStorage.setItem(key, JSON.stringify(state));
  }, CHAT_SESSION_ID);
  await page.reload();

  const sidebar = page.locator('.ai-menu-panel__activity-status');
  await expect(sidebar).toHaveClass(/activity-status--running/, {
    timeout: 30_000
  });
  await expect(
    page.locator('.menu-bottom-nav__ai-status--running')
  ).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(
        () => localStorage.getItem('sep:chat:ai-assistant:v1') || ''
      )
    )
    .toContain('Выполняю план действий');

  completed = true;
  await expect(sidebar).toHaveClass(/activity-status--success/, {
    timeout: 15_000
  });
  await expect(
    page.locator('.menu-bottom-nav__ai-status--success')
  ).toBeVisible();
  await page.reload();
  await expect(sidebar).toHaveClass(/activity-status--success/, {
    timeout: 30_000
  });
  await expect(
    page.locator('.menu-bottom-nav__ai-status--success')
  ).toBeVisible();
});

test('внимание не выглядит ошибкой, а просмотр сбрасывает метку чата в обоих меню', async ({
  page
}, testInfo): Promise<void> => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  test.setTimeout(120_000);

  await page.route(`**/conversations/${SECOND_CHAT_SESSION_ID}`, route =>
    route.fulfill({ status: 503, json: { message: 'Ошибка загрузки истории' } })
  );
  await page.route(`**/action-tasks/${CHAT_SESSION_ID}`, route =>
    route.fulfill({
      json: {
        tasks: [
          {
            id: 'qa-plan',
            requestId: 'qa-request',
            title: 'Подтверди создание задачи',
            status: 'waiting_approval',
            digest: '0'.repeat(64),
            revision: 1,
            version: 1,
            createdAt: 1,
            updatedAt: 1,
            completed: 0,
            approved: false,
            steps: []
          }
        ]
      }
    })
  );
  await page.goto('/ai');

  const sidebar = page.getByTestId('AI-MenuPanel');
  await expect(sidebar).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#startup-shell')).toHaveCount(0);
  await page.evaluate(
    ids => {
      const key = 'sep:chat:ai-assistant:v1';
      const state = JSON.parse(localStorage.getItem(key) || '{}');
      state.activitiesOwnerId = 'local-ui-test-user';
      state.activities = state.sessions
        .filter((session: { id: string }) => ids.includes(session.id))
        .map((session: { id: string; title: string }) => ({
          sessionId: session.id,
          title: session.title,
          description: 'Проверка меток',
          status: 'running',
          requestId: 'qa-request',
          isBackground: true,
          updatedAt: Date.now()
        }));
      localStorage.setItem(key, JSON.stringify(state));
      sessionStorage.setItem('menu-collapse', 'false');
    },
    [CHAT_SESSION_ID, SECOND_CHAT_SESSION_ID]
  );
  await page.reload();

  const footer = page.locator('.menu-bottom-nav__ai-control');
  const count = footer.locator('.menu-bottom-nav__unread-count');
  const status = footer.locator('.menu-bottom-nav__ai-status');
  const approval = sidebar.locator(
    '.ai-menu-panel__activity-status--attention'
  );
  const error = sidebar.locator('.ai-menu-panel__activity-status--error');

  await expect(count).toHaveText('2', { timeout: 30_000 });
  await expect(approval).toHaveCSS('background-color', 'rgb(255, 184, 51)');
  await expect(error).toBeVisible();
  await expect(status).toHaveAttribute('aria-label', 'Ошибка ИИ');

  await sidebar.getByRole('button', { name: /Второй рабочий чат/ }).click();
  await expect(error).toHaveCount(0);
  await expect(count).toHaveText('1');
  await expect(status).toHaveCSS('background-color', 'rgb(255, 184, 51)');
  await expect(status).toHaveAttribute(
    'aria-label',
    'Задача ИИ требует внимания'
  );

  await footer
    .getByRole('button', { name: 'Показать фоновые задачи ИИ' })
    .click();
  await page
    .getByTestId('AI-ActivityPanel')
    .getByRole('button', { name: 'Рабочий чат. Требуется внимание' })
    .click();
  await expect(approval).toHaveCount(0);
  await expect(count).toHaveCount(0);
  await expect(status).toHaveCount(0);
  const confirm = page.getByRole('button', {
    name: 'Подтвердить',
    exact: true
  });
  await expect(confirm).toBeVisible();

  await page.reload();
  await expect(
    sidebar.getByRole('button', { name: /Второй рабочий чат/ })
  ).toBeVisible({
    timeout: 30_000
  });
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await expect(error).toHaveCount(0);
  await expect(approval).toHaveCount(0);
  await expect(status).toHaveCount(0);
});

test('показывает задачи и AI-чаты единым списком в свёрнутом меню', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop');

  await page.goto(`/ai/${CHAT_SESSION_ID}`);

  const panel = page.locator('.ai-menu-panel--collapse');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator('.ai-menu-panel__tabs')).toHaveCount(0);
  const createButton = panel.getByRole('button', {
    name: 'Создать чат или повторяемую задачу'
  });
  await expect(createButton).toBeVisible();

  const list = panel.getByRole('navigation', {
    name: 'Запланированные задачи и чаты с ИИ'
  });
  const task = list.getByRole('button', {
    name: 'Запланированная задача: Ежедневная сводка'
  });
  const chat = list.getByRole('button', {
    name: 'Чат с ИИ: Рабочий чат'
  });
  const taskDraft = list.getByRole('button', {
    name: 'Задача с ИИ: Сводка ожидает подтверждения'
  });

  await expect(task).toBeVisible();
  await expect(taskDraft).toBeVisible();
  await expect(chat).toBeVisible();
  await expect(taskDraft.locator('.tasks-suggestion-icon')).toHaveCount(1);
  await expect(chat.locator('.tasks-suggestion-icon')).toHaveCount(0);
  await task.hover();
  await expect(
    list.getByRole('button', {
      name: 'Чат с ИИ: Чат запланированной задачи'
    })
  ).toHaveCount(0);
  await expect(chat).toHaveAttribute('aria-current', 'page');
  await expect(chat).toHaveClass(/contact-list__item--active/);
  await expect(task.locator('.ai-menu-panel__collapsed-icon')).toHaveCSS(
    'color',
    'rgb(119, 166, 255)'
  );
  await expect(chat.locator('.ai-menu-panel__collapsed-icon')).toHaveCSS(
    'color',
    'rgb(119, 166, 255)'
  );

  const preview = page.locator('.ai-menu-panel__collapsed-preview');
  const previewItems = preview.locator('.ai-activity-panel__item');
  await task.hover();
  await expect(preview).toBeVisible();
  await expect(previewItems).toHaveCount(1);
  await expect(
    preview.getByText('Ежедневная сводка', { exact: true })
  ).toBeVisible();
  await expect(preview.getByText('Активна', { exact: true })).toBeVisible();
  await expect(
    preview.getByText('Информация за рабочий день', { exact: true })
  ).toBeVisible();
  await expect(preview.getByText('Рабочий чат', { exact: true })).toHaveCount(
    0
  );

  await chat.hover();
  await expect(previewItems).toHaveCount(1);
  await expect(preview.getByText('Рабочий чат', { exact: true })).toBeVisible();
  await expect(
    preview.getByText('Готов к работе', { exact: true })
  ).toBeVisible();
  await expect(preview.locator('.ai-activity-panel__copy small')).toHaveText(
    'Новый чат'
  );

  const [previewBox, hoveredChatBox] = await Promise.all([
    preview.boundingBox(),
    chat.boundingBox()
  ]);
  expect(previewBox!.x).toBeGreaterThan(
    hoveredChatBox!.x + hoveredChatBox!.width
  );

  const separator = task
    .locator('xpath=..')
    .locator('.ai-menu-panel__collapsed-divider');
  await expect(separator).toBeVisible();
  await expect(separator).toHaveCSS('background-color', 'rgb(231, 231, 231)');
  const separatorBox = (await separator.boundingBox())!;
  expect(separatorBox.height).toBeGreaterThan(0);
  expect(separatorBox.height).toBeLessThan(1);

  const [
    panelBox,
    createButtonBox,
    taskBox,
    chatBox,
    taskAvatarBox,
    chatAvatarBox,
    taskIconBox,
    chatIconBox
  ] = await Promise.all([
    panel.boundingBox(),
    createButton.boundingBox(),
    task.boundingBox(),
    chat.boundingBox(),
    task.locator('.ai-menu-panel__collapsed-avatar').boundingBox(),
    chat.locator('.ai-menu-panel__collapsed-avatar').boundingBox(),
    task.locator('svg').boundingBox(),
    chat.locator('svg').boundingBox()
  ]);

  expect(chatBox).toMatchObject({ height: 58 });
  expect(taskAvatarBox).toMatchObject({ width: 38, height: 38 });
  expect(
    Math.abs(
      createButtonBox!.x +
        createButtonBox!.width / 2 -
        (panelBox!.x + panelBox!.width / 2)
    )
  ).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(
      taskAvatarBox!.x +
        taskAvatarBox!.width / 2 -
        (panelBox!.x + panelBox!.width / 2)
    )
  ).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(
      taskAvatarBox!.y +
        taskAvatarBox!.height / 2 -
        (taskBox!.y + taskBox!.height / 2)
    )
  ).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(
      chatAvatarBox!.y +
        chatAvatarBox!.height / 2 -
        (chatBox!.y + chatBox!.height / 2)
    )
  ).toBeLessThanOrEqual(0.5);
  await expect(task.locator('.ai-menu-panel__collapsed-avatar')).toHaveCSS(
    'background-color',
    'rgb(236, 243, 255)'
  );
  await expect(task.locator('.ai-menu-panel__collapsed-avatar')).toHaveCSS(
    'border-radius',
    '50%'
  );
  expect(taskIconBox).toMatchObject({ width: 24, height: 24 });
  expect(chatIconBox).toMatchObject({ width: 24, height: 24 });

  await task.click();
  await expect(task).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(new RegExp(`/ai/${TASK_SESSION_ID}$`));

  await page.locator('.chats-toolbar__collapse').click();

  const expandedPanel = page.locator(
    '.ai-menu-panel:not(.ai-menu-panel--collapse)'
  );
  await expect(expandedPanel).toBeVisible();
  await expect(
    expandedPanel.getByRole('tab', { name: 'Задачи' })
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    expandedPanel.getByText('Ежедневная сводка', { exact: true })
  ).toBeVisible();
  await expect(
    expandedPanel.getByText('Сводка ожидает подтверждения', { exact: true })
  ).toBeVisible();

  const expandedTaskRow = expandedPanel
    .locator('.ai-menu-panel__row--task')
    .filter({ hasText: 'Ежедневная сводка' });
  const [taskStateBox, taskTitleBox] = await Promise.all([
    expandedTaskRow.locator('.ai-menu-panel__task-state').boundingBox(),
    expandedTaskRow.locator('.ai-menu-panel__row-copy strong').boundingBox()
  ]);
  expect(
    Math.abs(
      taskStateBox!.y +
        taskStateBox!.height / 2 -
        (taskTitleBox!.y + taskTitleBox!.height / 2)
    )
  ).toBeLessThanOrEqual(0.5);

  const draftRow = expandedPanel.locator('.ai-menu-panel__row--task-session');
  const draftIcon = draftRow.locator('.ai-menu-panel__task-state svg');
  await expect(draftIcon).toHaveCSS('width', '16px');
  const taskStateColor = await draftRow
    .locator('.ai-menu-panel__task-state')
    .evaluate(element => getComputedStyle(element).color);
  await expect(draftIcon.locator('path[fill="currentColor"]')).toHaveCSS(
    'fill',
    taskStateColor
  );
  await draftRow.click({ button: 'right' });
  const draftMenu = page.getByTestId(
    `AI-MenuPanel-TaskSessionContext-${TASK_DRAFT_SESSION_ID}-ContextMenu-Container`
  );
  await expect(
    draftMenu.getByRole('button', { name: 'Удалить задачу' })
  ).toBeVisible();
  await expect(
    draftMenu.getByRole('button', { name: /Остановить|Возобновить|Очистить/ })
  ).toHaveCount(0);
  await draftRow.click();
  await page
    .getByTestId('ChatContainer-ChatContainer-Header-Header-PopoverIcon')
    .click();
  const draftHeaderMenu = page.locator('.chat__header-context-menu:visible');
  await expect(
    draftHeaderMenu.getByRole('button', { name: 'Удалить задачу' })
  ).toBeVisible();
  await expect(
    draftHeaderMenu.getByRole('button', {
      name: /Остановить|Возобновить|Очистить/
    })
  ).toHaveCount(0);
  await page.locator('.ai-assistant__scroll').click();

  const chatsTab = expandedPanel.getByRole('tab', { name: 'Чаты' });
  const tasksTab = expandedPanel.getByRole('tab', { name: 'Задачи' });

  await chatsTab.click();
  await expect(chatsTab).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/ai$/);
  await expect(
    expandedPanel.locator('.ai-menu-panel__row--active')
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Чем вам помочь сегодня?' })
  ).toBeVisible();
  await expect(
    expandedPanel.getByText('Чат запланированной задачи', { exact: true })
  ).toHaveCount(0);
  await expect(
    expandedPanel.getByText('Сводка ожидает подтверждения', { exact: true })
  ).toHaveCount(0);
  const regularChat = expandedPanel.getByText('Рабочий чат', { exact: true });
  await expect(regularChat).toBeVisible();

  const chatRows = expandedPanel.locator(
    '.ai-menu-panel__row:not(.ai-menu-panel__row--task)'
  );
  const chatDelimiter = expandedPanel.locator(
    '.ai-menu-panel__delimetr:visible'
  );
  await expect(chatRows).toHaveCount(2);
  await expect(chatDelimiter).toHaveCount(1);

  const [firstChatBox, secondChatBox, delimiterBox] = await Promise.all([
    chatRows.nth(0).boundingBox(),
    chatRows.nth(1).boundingBox(),
    chatDelimiter.boundingBox()
  ]);

  expect(Math.abs(delimiterBox!.x - firstChatBox!.x)).toBeLessThanOrEqual(0.5);
  expect(
    Math.abs(
      delimiterBox!.x +
        delimiterBox!.width -
        (firstChatBox!.x + firstChatBox!.width)
    )
  ).toBeLessThanOrEqual(0.5);
  expect(delimiterBox!.y - (firstChatBox!.y + firstChatBox!.height)).toBe(0);
  expect(secondChatBox!.y - (delimiterBox!.y + delimiterBox!.height)).toBe(0);

  await regularChat.click();
  await expect(
    expandedPanel.locator('.ai-menu-panel__row--active')
  ).toHaveCount(1);

  await tasksTab.click();
  await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/ai$/);
  await expect(expandedTaskRow).not.toHaveClass(/ai-menu-panel__row--active/);
  await expect(
    expandedTaskRow.locator('.ai-menu-panel__row-main')
  ).not.toHaveAttribute('aria-current', 'true');
  await expect(
    page.getByRole('heading', { name: 'Автоматизированные задачи' })
  ).toBeVisible();

  await expandedPanel
    .getByText('Сводка ожидает подтверждения', { exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/ai/${TASK_DRAFT_SESSION_ID}$`));
  await expect(tasksTab).toHaveAttribute('aria-selected', 'true');

  await chatsTab.click();
  await expect(chatsTab).toHaveAttribute('aria-selected', 'true');
  await expect(
    expandedPanel.locator('.ai-menu-panel__row--active')
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Чем вам помочь сегодня?' })
  ).toBeVisible();
});

for (const entry of ['раздел задач', 'новая задача', 'сохранённая задача']) {
  test(`не переключает раздел после сообщений: ${entry}`, async ({
    page
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop');
    await page.route('**/api/agents/generalAgent/stream*', route =>
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'data: {"type":"text-delta","payload":{"text":"Уточните период."}}\n\ndata: {"type":"finish"}\n\n'
      })
    );
    await page.goto(`/ai/${CHAT_SESSION_ID}`);
    await expect(page.locator('.ai-assistant__editor:has([contenteditable=true])')).toBeVisible({
      timeout: 60_000
    });
    await page.locator('.chats-toolbar__collapse').click();
    const panel = page.getByTestId('AI-MenuPanel');
    const tasksTab = panel.getByRole('tab', { name: 'Задачи', exact: true });
    if (entry === 'новая задача') {
      await panel.getByRole('button', { name: 'Создать', exact: true }).click();
      await page
        .getByRole('button', { name: 'Создать задачу', exact: true })
        .click();
    } else {
      await tasksTab.click();
      if (entry === 'сохранённая задача') {
        await panel.getByText('Ежедневная сводка', { exact: true }).click();
      }
    }
    let sessionUrl = '';
    for (const [index, message] of [
      'Сводка по задачам',
      'На этот месяц',
      'Продолжай'
    ].entries()) {
      const editor = page.locator('.ai-assistant__editor:has([contenteditable=true])');
      await editor.locator('[contenteditable="true"]').fill(message);
      await editor.locator('.toolbar-button.right:visible').click();
      await expect(page.locator('[data-message-id]')).toHaveCount(
        (index + 1) * 2
      );
      await expect(page.locator('.ai-assistant__thinking')).toHaveCount(0);
      await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
      if (!sessionUrl) sessionUrl = page.url();
      expect(page.url()).toBe(sessionUrl);
      await expect(panel.locator('.ai-menu-panel__row--active')).toHaveCount(1);
    }
    await page.reload();
    await expect(tasksTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-message-id]')).toHaveCount(6);
  });
}

test('убирает просмотренную задачу из панели активности, не затрагивая остальные', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  let releaseTaskReply!: () => void;
  const taskReplyReady = new Promise<void>(resolve => {
    releaseTaskReply = resolve;
  });
  let releaseChatReply!: () => void;
  const chatReplyReady = new Promise<void>(resolve => {
    releaseChatReply = resolve;
  });
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    const request = route.request().postDataJSON();
    if (request.requestContext.threadId === TASK_SESSION_ID)
      await taskReplyReady;
    if (request.requestContext.threadId === CHAT_SESSION_ID)
      await chatReplyReady;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Готово."}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  try {
    await page.goto(`/ai/${TASK_SESSION_ID}`);
    const editor = page.locator('.ai-assistant__editor:has([contenteditable=true])');
    await expect(editor).toBeVisible({ timeout: 60_000 });
    await editor.locator('[contenteditable="true"]').fill('Подготовь сводку');
    const taskRequest = page.waitForRequest(
      '**/api/agents/generalAgent/stream*'
    );
    await editor.locator('.toolbar-button.right:visible').click();
    await taskRequest;
    await page
      .getByRole('button', { name: 'Чат с ИИ: Рабочий чат', exact: true })
      .click();
    await editor.locator('[contenteditable="true"]').fill('Подготовь ответ');
    const chatRequest = page.waitForRequest(
      '**/api/agents/generalAgent/stream*'
    );
    await editor.locator('.toolbar-button.right:visible').click();
    await chatRequest;
    await page
      .getByRole('button', {
        name: 'Чат с ИИ: Второй рабочий чат',
        exact: true
      })
      .click();
    releaseChatReply();
    const toggle = page.getByRole('button', {
      name: 'Показать фоновые задачи ИИ'
    });
    await toggle.click();
    const activityPanel = page.getByTestId('AI-ActivityPanel');
    await expect(activityPanel.locator('.ai-activity-panel__item')).toHaveCount(
      2
    );
    await activityPanel
      .getByRole('button', { name: /^Чат запланированной задачи\./ })
      .click();
    await expect(page).toHaveURL(new RegExp(`/ai/${TASK_SESSION_ID}$`));
    await expect(activityPanel).toHaveCount(0);
    await expect(toggle).toHaveCount(1);
    releaseTaskReply();
    await expect(
      page.getByTestId('AI-Assistant').getByText('Готово.', { exact: true })
    ).toBeVisible();
    await page
      .getByRole('button', {
        name: 'Чат с ИИ: Второй рабочий чат',
        exact: true
      })
      .click();
    await toggle.click();
    await expect(activityPanel.locator('.ai-activity-panel__item')).toHaveCount(
      1
    );
    await activityPanel.getByRole('button', { name: /^Рабочий чат\./ }).click();
    await expect(toggle).toHaveCount(0);
    await page
      .getByRole('button', {
        name: 'Запланированная задача: Ежедневная сводка',
        exact: true
      })
      .click();
    await expect(page.locator('.ai-assistant__thinking')).toHaveCount(0);
    await expect(page.locator('[data-message-id]')).toHaveCount(2);
  } finally {
    releaseTaskReply();
    releaseChatReply();
  }
});

for (const initialStatus of ['active', 'paused'] as const) {
  for (const menuMode of ['expanded', 'collapsed'] as const)
    test(`одинаковые действия задачи в меню ${menuMode} и хэдэре: ${initialStatus}`, async ({
      page
    }, testInfo) => {
      const isMobile = testInfo.project.name === 'chromium-mobile';
      test.skip(isMobile && menuMode === 'collapsed');
      if (isMobile) await page.setViewportSize({ width: 320, height: 844 });
      let status: 'active' | 'paused' = initialStatus;
      const automation = {
        id: 'planned-task',
        sessionId: TASK_SESSION_ID,
        title:
          'Ежедневная сводка по всем активным и просроченным задачам производства',
        task: 'Сводка по задачам',
        schedule: 'Ежедневно в 08:00',
        timezone: 'Europe/Moscow',
        nextRunAt: null,
        lastRunAt: null
      };
      await page.route('**/automations', route =>
        route.fulfill({
          json: { automations: [{ ...automation, status }] }
        })
      );
      const requests: Array<Record<string, unknown>> = [];
      await page.route('**/api/agents/generalAgent/stream*', async route => {
        requests.push(route.request().postDataJSON());
        status = status === 'active' ? 'paused' : 'active';
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: 'data: {"type":"text-delta","payload":{"text":"Состояние расписания изменено."}}\n\ndata: {"type":"finish"}\n\n'
        });
      });
      await page.goto(`/ai/${TASK_SESSION_ID}`);
      await expect(page.locator('.ai-assistant__editor:has([contenteditable=true])')).toBeVisible({
        timeout: 60_000
      });
      const headerTrigger = page.getByTestId(
        'ChatContainer-ChatContainer-Header-Header-PopoverIcon'
      );
      await expect(headerTrigger).toBeVisible();
      await expect(headerTrigger.locator('path, circle').first()).toBeVisible();
      const triggerBox = await headerTrigger.boundingBox();
      expect(triggerBox!.x + triggerBox!.width).toBeLessThanOrEqual(
        page.viewportSize()!.width
      );
      await headerTrigger.click();
      const headerMenu = page.locator('.chat__header-context-menu:visible');
      const initialAction =
        initialStatus === 'active' ? 'Остановить' : 'Возобновить';
      await expect(headerMenu.getByRole('button').first()).toHaveText(
        initialAction
      );
      await expect(
        headerMenu.getByRole('button').first().locator('svg')
      ).toHaveCSS('width', '16px');
      await page.locator('.ai-assistant__scroll').click();
      if (isMobile) {
        await page
          .getByTestId('ChatContainer-ChatContainer-Header-Header-BackButton')
          .click();
      } else if (menuMode === 'expanded') {
        await page.locator('.chats-toolbar__collapse').click();
      }
      const panel = page.getByTestId('AI-MenuPanel');
      const row =
        menuMode === 'collapsed'
          ? panel.getByRole('button', {
              name: `Запланированная задача: ${automation.title}`
            })
          : panel
              .locator('.ai-menu-panel__row--task')
              .filter({ hasText: 'Ежедневная сводка' });
      if (menuMode === 'expanded') {
        const state = row.locator('.ai-menu-panel__task-state svg');
        await expect(state).toHaveAttribute('viewBox', '0 0 16 16');
        await expect(state).toHaveCSS('width', '16px');
        await expect(state).toHaveCSS('height', '16px');
        for (const theme of ['theme-light', 'theme-dark']) {
          await page.locator('.chat-container').evaluate((element, theme) => {
            element.classList.remove('theme-light', 'theme-dark');
            element.classList.add(theme);
          }, theme);
          await expect(state.locator('path').first()).toHaveCSS(
            'fill',
            initialStatus === 'active'
              ? 'rgb(119, 166, 255)'
              : 'rgb(255, 184, 51)'
          );
        }
        await expect(state.locator('rect')).toHaveCount(
          initialStatus === 'paused' ? 2 : 0
        );
      }
      await row.click({ button: 'right' });
      const firstAction = page.getByRole('button', {
        name: initialAction,
        exact: true
      });
      await expect(firstAction).toBeVisible();
      await expect(page.getByRole('button', { name: /Очистить/ })).toHaveCount(
        0
      );
      await firstAction.click();
      await expect(page.locator('.ai-assistant__thinking')).toHaveCount(0);
      await expect.poll(() => requests.length).toBe(1);
      expect(JSON.stringify(requests[0])).toContain(
        initialStatus === 'active' ? 'Приостанови' : 'Возобнови'
      );
      await page
        .getByTestId('ChatContainer-ChatContainer-Header-Header-PopoverIcon')
        .click();
      await expect(headerMenu.getByRole('button').first()).toHaveText(
        initialStatus === 'active' ? 'Возобновить' : 'Остановить'
      );
      await expect(
        headerMenu.getByRole('button', { name: /Очистить/ })
      ).toHaveCount(0);
      await expect(
        headerMenu.getByRole('button', { name: 'Удалить задачу', exact: true })
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath('task-header-menu.png')
      });
      await headerMenu.getByRole('button').first().click();
      await expect.poll(() => requests.length).toBe(2);
      expect(JSON.stringify(requests[1])).toContain(
        initialStatus === 'active' ? 'Возобнови' : 'Приостанови'
      );
    });
}

test('троеточие доступно на стартовом экране ИИ и при создании задачи', async ({
  page
}) => {
  await page.goto('/ai');
  const headerTrigger = page.getByTestId(
    'ChatContainer-ChatContainer-Header-Header-PopoverIcon'
  );
  await expect(headerTrigger).toBeVisible({ timeout: 60_000 });
  await headerTrigger.click();
  const menu = page.locator('.chat__header-context-menu:visible');
  await menu
    .getByRole('button', { name: 'Создать задачу', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Автоматизированные задачи' })
  ).toBeVisible();
  await expect(headerTrigger).toBeVisible();
  await headerTrigger.click();
  await menu.getByRole('button', { name: 'Создать чат', exact: true }).click();
  await expect(page.locator('.ai-assistant__suggestions')).toBeVisible();
  await expect(headerTrigger).toBeVisible();
});

test('сохраняет геометрию стартового блока при переходе к задачам', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop');
  await page.addInitScript(() => {
    localStorage.setItem('chat_wallpaper_selection_v2', 'wallpaper1');
  });
  await page.goto('/ai');
  await page.locator('.chats-toolbar__collapse').click();
  await page.locator('.chat-container').evaluate(async element => {
    await Promise.all(
      element.getAnimations().map(animation => animation.finished)
    );
  });

  const menu = page.locator('.ai-menu-panel:not(.ai-menu-panel--collapse)');
  await expect(menu).toBeVisible({ timeout: 30_000 });
  const empty = page.locator('.ai-assistant__empty');
  await expect(empty).toBeVisible();
  const emptyMeasurements = await empty.evaluate(element => ({
    box: element.getBoundingClientRect().toJSON(),
    heading: element.querySelector('h1')?.getBoundingClientRect().toJSON(),
    content: element
      .querySelector('.ai-assistant__suggestions')
      ?.getBoundingClientRect()
      .toJSON(),
    icon: element
      .querySelector('.ai-assistant__hero-icon')
      ?.getBoundingClientRect()
      .toJSON()
  }));

  await menu.getByRole('tab', { name: 'Задачи' }).click();
  const tasks = page.locator('.ai-assistant__tasks');
  await expect(tasks).toBeVisible();
  const taskMeasurements = await tasks.evaluate(element => ({
    box: element.getBoundingClientRect().toJSON(),
    heading: element.querySelector('h1')?.getBoundingClientRect().toJSON(),
    content: element
      .querySelector('.ai-assistant__automation-list')
      ?.getBoundingClientRect()
      .toJSON(),
    icon: element
      .querySelector('.ai-assistant__tasks-icon')
      ?.getBoundingClientRect()
      .toJSON()
  }));

  expect(taskMeasurements.box?.x).toBe(emptyMeasurements.box?.x);
  expect(taskMeasurements.box?.width).toBe(emptyMeasurements.box?.width);
  expect(taskMeasurements.box!.y + taskMeasurements.box!.height / 2).toBe(
    emptyMeasurements.box!.y + emptyMeasurements.box!.height / 2
  );
  expect(taskMeasurements.icon?.width).toBe(emptyMeasurements.icon?.width);
  expect(taskMeasurements.icon?.height).toBe(emptyMeasurements.icon?.height);
  expect(taskMeasurements.icon!.y - taskMeasurements.box!.y).toBe(
    emptyMeasurements.icon!.y - emptyMeasurements.box!.y
  );
  expect(taskMeasurements.heading!.y - taskMeasurements.box!.y).toBe(
    emptyMeasurements.heading!.y - emptyMeasurements.box!.y
  );
  expect(taskMeasurements.heading?.height).toBe(
    emptyMeasurements.heading?.height
  );
  expect(taskMeasurements.content!.y - taskMeasurements.box!.y).toBe(
    emptyMeasurements.content!.y - emptyMeasurements.box!.y
  );
});

for (const theme of ['theme-light', 'theme-dark']) {
  test(`панель активности и стандартная подсказка успешного статуса: ${theme}`, async ({
    page
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop');
    await page.addInitScript(value => {
      localStorage.setItem('erp-theme-color-scheme', value);
    }, theme);

    let finishReply!: () => void;
    const replyReady = new Promise<void>(resolve => {
      finishReply = resolve;
    });
    await page.route('**/api/agents/generalAgent/stream*', async route => {
      await replyReady;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: [
          { type: 'text-delta', payload: { text: 'Проверка завершена.' } },
          { type: 'finish' }
        ]
          .map(event => `data: ${JSON.stringify(event)}\n\n`)
          .join('')
      });
    });

    try {
      await page.goto(`/ai/${CHAT_SESSION_ID}`);
      const chat = page.getByRole('button', { name: 'Чат с ИИ: Рабочий чат' });
      await expect(chat).toBeVisible({ timeout: 30_000 });
      await chat.hover();

      const preview = page.getByTestId(
        'AI-MenuPanel-CollapsedPreview-Activity'
      );
      await expect(preview).toBeVisible();
      await expect(preview).toHaveCSS('padding', '10px');
      await expect(preview).toHaveCSS('border-radius', '15px');
      await expect(page.locator('.ai-menu-panel__collapsed-preview')).toHaveCSS(
        'border-radius',
        '15px'
      );
      await page.screenshot({
        path: testInfo.outputPath('activity-panel.png')
      });

      const editor = page.locator(
        '.ai-assistant__editor [contenteditable="true"]'
      );
      await editor.fill('Проверь фоновый статус');
      await expect(
        page.locator('.ai-assistant__editor .toolbar-button.right:visible')
      ).toBeEnabled();
      const streamRequest = page.waitForRequest(
        '**/api/agents/generalAgent/stream*'
      );
      await editor.press('Enter');
      await streamRequest;
      await page
        .getByRole('button', { name: 'Чат с ИИ: Второй рабочий чат' })
        .click();
      await page.locator('.chats-toolbar__collapse').click();
      await page.locator('.chat-container').evaluate(async element => {
        await Promise.all(
          element.getAnimations().map(animation => animation.finished)
        );
      });

      const status = page.locator('.ai-menu-panel__activity-status');
      const tooltip = page.locator('.tooltip-yui-kit__hint_show');
      await expect(status).toHaveClass(
        /ai-menu-panel__activity-status--running/
      );
      await expect(status).toHaveCSS('width', '24px');
      await expect(status).toHaveCSS('height', '24px');
      await expect(status.locator('svg')).toHaveCount(0);
      const bottomStatus = page.locator('.menu-bottom-nav__ai-status--running');
      await expect(bottomStatus).toBeVisible();
      for (const property of [
        'border-top-color',
        'border-right-color',
        'animation-name'
      ]) {
        await expect(status).toHaveCSS(
          property,
          await bottomStatus.evaluate(
            (element, name) => getComputedStyle(element).getPropertyValue(name),
            property
          )
        );
      }
      await expect(status).not.toHaveAttribute('title');
      await status.hover();
      await expect(tooltip).toHaveText('Выполняется');

      finishReply();
      await expect(status).toHaveClass(
        /ai-menu-panel__activity-status--success/
      );
      await expect(status).toHaveCSS('box-shadow', 'none');
      await expect(status).toHaveCSS('border-width', '0px');
      await expect(status).toHaveCSS('width', '12px');
      await expect(status).toHaveCSS('height', '12px');
      await expect(tooltip).toHaveText('Успешно завершено');
      await page.screenshot({
        path: testInfo.outputPath('success-tooltip.png')
      });

      await page.mouse.move(900, 300);
      await expect(tooltip).toHaveCount(0);
      await status.click();
      await expect(page).toHaveURL(new RegExp(`/ai/${CHAT_SESSION_ID}$`));
      await expect(status).toHaveCount(0);
    } finally {
      finishReply();
    }
  });
}

test('показывает чистый индикатор работы и тёмный переключатель статусов', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop');

  await page.addInitScript(() => {
    localStorage.setItem('erp-theme-color-scheme', 'theme-dark');
  });

  let releaseStream: (() => void) | undefined;
  const historyRequested = page.waitForRequest('**/conversations/' + CHAT_SESSION_ID);
  const historyGate = Promise.withResolvers<void>();
  await page.route('**/conversations/' + CHAT_SESSION_ID, async route => {
    await historyGate.promise;
    await route.fallback();
  });
  await page.route(
    'http://127.0.0.1:4111/api/agents/generalAgent/stream',
    async route => {
      await new Promise<void>(resolve => {
        releaseStream = resolve;
      });
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Тестовая остановка ответа' })
      });
    }
  );

  try {
    await page.goto(`/ai/${CHAT_SESSION_ID}`);

    const editor = page.locator(
      '.ai-assistant__editor [contenteditable="true"]'
    );
    await expect(editor).toBeVisible({ timeout: 30_000 });
    await historyRequested;
    await editor.fill('Проверь фоновый статус');
    await expect(
      page.locator('.ai-assistant__editor .toolbar-button.right:visible')
    ).toBeEnabled();

    const streamRequest = page.waitForRequest(
      request =>
        request.method() === 'POST' &&
        request.url() === 'http://127.0.0.1:4111/api/agents/generalAgent/stream'
    );
    await editor.press('Enter');
    historyGate.resolve();
    await streamRequest;

    await page
      .getByRole('button', { name: 'Чат с ИИ: Второй рабочий чат' })
      .click();

    const status = page.locator('.menu-bottom-nav__ai-status--running');
    await expect(status).toBeVisible();
    await expect(status).toHaveCSS('width', '12px');
    await expect(status).toHaveCSS('height', '12px');
    await expect(status).toHaveCSS(
      'animation-name',
      'menu-bottom-nav-ai-status-spin'
    );
    await expect(status.locator(':scope > *')).toHaveCount(0);

    const toggle = page.locator('.menu-bottom-nav__ai-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveCSS('background-color', 'rgb(96, 104, 132)');
    await expect(toggle).toHaveCSS('color', 'rgb(255, 255, 255)');
  } finally {
    historyGate.resolve();
    releaseStream?.();
  }
});

test('Tauri открывает обычный чат, а явный выбор агентов даёт папку и локальные действия', async ({
  page
}, testInfo): Promise<void> => {
  test.skip(testInfo.project.use.isMobile, 'Проверка настольной панели ИИ');
  const operationId = '446786d2-21f8-457c-8e59-03395e2f26c0';
  const reply = (events: unknown[]): string =>
    events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
  let delivered = 0;

  await page.route('**/response-models', route => route.fulfill({
    json: {
      models: [
        { id: 'flash', name: 'DeepSeek V4.1 Flash', efforts: ['default', 'high'], defaultEffort: 'default' },
        { id: 'pro', name: 'DeepSeek V4 Pro', efforts: [] }
      ],
      defaults: { quick: 'flash', advanced: 'pro' }
    }
  }));
  await page.route('**/desktop-workspace/stream', route => {
    const { requestContext } = route.request().postDataJSON();
    expect(requestContext.desktopWorkspaceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestContext.modelSelection).toEqual({ id: 'flash', effort: 'high' });

    const events = requestContext.approvalMode === 'automatic'
      ? [
          { type: 'text-delta', payload: { text: 'Текст получен из вложения' } },
          { type: 'finish' }
        ]
      : [{
          type: 'tool-call-approval',
          runId: 'workspace-write-run',
          payload: {
            toolCallId: 'workspace-write-call',
            toolName: 'desktop_workspace_write',
            args: { operation: 'create', path: 'test.txt', text: 'Тест' }
          }
        }];

    if (requestContext.approvalMode === 'automatic')
      expect(requestContext.attachments).toMatchObject([{ name: 'example.txt' }]);

    return route.fulfill({ contentType: 'text/event-stream', body: reply(events) });
  });
  await page.route('**/desktop-workspace/approve-tool-call', route => {
    const request = route.request().postDataJSON();
    expect(request.toolCallId).toBe('workspace-write-call');

    return route.fulfill({
      contentType: 'text/event-stream',
      body: reply([
        {
          type: 'data-desktop-workspace',
          data: {
            id: operationId,
            workspaceId: request.requestContext.desktopWorkspaceId,
            input: { operation: 'create', path: 'test.txt', text: 'Тест' }
          }
        },
        { type: 'text-delta', payload: { text: 'Файл записан' } },
        { type: 'finish' }
      ])
    });
  });
  await page.route('**/desktop-workspace/' + operationId + '/result', route => {
    expect(route.request().postDataJSON().result).toEqual({ success: true, file: 'test.txt' });
    delivered += 1;
    return route.fulfill({ json: { received: true } });
  });
  await page.route('**/media/ai-attachments/upload-target', route => {
    const uploadUrl = new URL('/qa-ai-upload', route.request().url()).href;
    return route.fulfill({ json: { uploadUrl, attachmentToken: 'test-stage' } });
  });
  await page.route('**/qa-ai-upload', route => {
    expect(route.request().postDataBuffer()?.toString()).toBe('Текст получен из вложения');
    return route.fulfill({ status: 200, body: '' });
  });
  await page.route('**/media/ai-attachments/complete', route => route.fulfill({
    json: {
      name: 'example.txt',
      contentType: 'text/plain',
      size: Buffer.byteLength('Текст получен из вложения'),
      transferToken: 'x'.repeat(64),
      expiresAt: Date.now() + 60_000
    }
  }));

  await page.addInitScript((): void => {
    sessionStorage.setItem('menu-collapse', 'false');
    Object.defineProperties(window, {
      isTauri: { value: true, configurable: true },
      __TAURI_INTERNALS__: {
        configurable: true,
        value: {
          metadata: {
            currentWindow: { label: 'main' },
            currentWebview: { label: 'main' }
          },
          invoke: async (command: string): Promise<unknown> => {
            if (command === 'desktop_workspace_pick') return 'C:/Projects/Example';
            if (command === 'desktop_workspace_execute') return { file: 'test.txt' };
            if (command.startsWith('desktop_agent_'))
              throw new Error('Устаревшая настольная команда: ' + command);

            return 0;
          },
          transformCallback: (): number => 0,
          unregisterCallback: (): void => {}
        }
      }
    });
  });

  await page.goto('/ai');

  const tabs = page.getByRole('tablist', { name: 'Разделы ИИ' });
  const agentTab = tabs.getByRole('tab', { name: 'Агенты' });
  const chatsTab = tabs.getByRole('tab', { name: 'Чаты' });
  const agents = page.getByTestId('AI-Assistant');
  const editor = page.locator('.ai-assistant__composer');
  const folder = agents.getByRole('button', { name: 'Выбрать папку проекта' });

  await expect(tabs.getByRole('tab')).toHaveText(['Агенты', 'Чаты', 'Задачи'], {
    timeout: 20_000
  });
  await expect(chatsTab).toHaveAttribute('aria-selected', 'true');
  await expect(editor).toBeVisible();
  await expect(folder).toHaveCount(0);
  await agentTab.click();
  await expect(agentTab).toHaveAttribute('aria-selected', 'true');
  await expect(agents).toBeVisible();
  await expect(folder).toBeVisible();
  await expect(agents.getByText('Быстрый ответ')).toHaveCount(0);
  const permission = agents.getByRole('button', {
    name: 'Запрашивать разрешение'
  });
  await expect(permission).toBeVisible();

  const agentEditor = agents.locator('.editor-component');
  const project = agents.getByLabel('Настройки ИИ-ассистента');
  await expect(project).toBeVisible();
  await expect(agentEditor.getByLabel('Панель проекта')).toHaveCount(0);
  await expect(
    agentEditor.locator('.attach-file-button:visible')
  ).toBeVisible();

  await expect(project.getByRole('button')).toHaveCount(2);
  const modelButton = project.getByRole('button', {
    name: /^Модель и уровень рассуждения/
  });
  const settings = project.getByRole('dialog', {
    name: 'Модель и уровень рассуждения'
  });
  const modelPicker = project.getByRole('dialog', { name: 'Выбор модели' });
  const pickModel = settings.getByRole('button', { name: /^Выбрать модель/ });
  const slider = settings.getByRole('slider', { name: 'Уровень рассуждения' });
  await modelButton.click();
  await expect(slider).toBeEnabled();
  await expect(
    settings.getByRole('button', { name: 'DeepSeek V4 Pro', exact: true })
  ).toHaveCount(0);
  await pickModel.click();
  await expect(modelPicker).toBeVisible();
  await expect(project.getByRole('slider')).toHaveCount(0);
  await modelPicker
    .getByRole('button', { name: 'Назад к уровню рассуждения' })
    .press('Escape');
  await expect(pickModel).toBeFocused();
  await pickModel.click();
  await modelPicker.getByRole('button', { name: 'DeepSeek V4 Pro' }).click();
  await expect(settings).toBeVisible();
  await expect(modelButton).toHaveAccessibleName(/DeepSeek V4 Pro, Обычный/);
  await folder.click();
  await expect(
    project.getByRole('button', { name: 'Сменить папку проекта' })
  ).toContainText('Example');

  await modelButton.click();
  await pickModel.click();
  await expect(
    modelPicker.getByRole('button', { name: 'DeepSeek V4 Pro' })
  ).toHaveAttribute('aria-pressed', 'true');
  await modelPicker
    .getByRole('button', { name: 'DeepSeek V4.1 Flash' })
    .click();
  await expect(modelPicker).toBeHidden();
  await expect(modelButton).toHaveAccessibleName(
    /DeepSeek V4\.1 Flash, Обычный/
  );
  await expect(slider).toBeEnabled();
  await slider.evaluate((input: HTMLInputElement): void => {
    input.value = '1';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(slider).toHaveAttribute('aria-valuetext', 'Высокий');
  await expect(modelButton).toHaveAccessibleName(
    /DeepSeek V4\.1 Flash, Обычный/
  );
  await slider.dispatchEvent('change');
  await expect(modelButton).toHaveAccessibleName(
    /DeepSeek V4\.1 Flash, Высокий/
  );
  await expect(settings).toBeVisible();
  await slider.press('Escape');
  await expect(settings).toBeHidden();

  const prompt = agents.locator('[contenteditable=true]');
  await prompt.fill('Создай тестовый файл');
  await prompt.press('Enter');
  await expect(agents.locator('.ai-assistant__conversation').getByText('Создай тестовый файл', { exact: true })).toBeVisible();
  await expect(prompt).not.toContainText('Создай тестовый файл');
  const confirm = agents.getByRole('button', { name: 'Подтвердить', exact: true });
  await expect(confirm).toBeVisible();
  expect(delivered).toBe(0);
  await confirm.click();
  await expect(agents.getByText('Файл записан')).toBeVisible();
  expect(delivered).toBe(1);
  await expect(confirm).toHaveCount(0);

  await permission.click();
  await agents
    .getByRole('menuitemradio', { name: 'Автоматически подтверждать' })
    .click();
  await expect(
    agents.getByRole('button', { name: 'Автоматически подтверждать' })
  ).toBeVisible();

  await agentEditor.locator('.attach-file-button:visible').click();
  const picker = page.waitForEvent('filechooser');
  await agentEditor
    .locator('.attach-file-popover .popover-yui-kit__content:visible')
    .getByText('Файл', { exact: true })
    .click();
  await (
    await picker
  ).setFiles({
    name: 'example.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Текст получен из вложения')
  });
  const attachment = page.locator('.attach-modal-container');
  await expect(
    attachment.getByText('example.txt', { exact: true })
  ).toBeVisible();
  await attachment.locator('button.toolbar-button.right').click();
  await expect(agents.getByText('Текст получен из вложения')).toBeVisible();
  await expect(confirm).toHaveCount(0);

  await chatsTab.click();
  await expect(chatsTab).toHaveAttribute('aria-selected', 'true');
  await expect(editor).toBeVisible();
  await expect(project.locator('.ai-composer-settings__folder')).toHaveCount(0);

  await agentTab.click();
  await expect(agents).toBeVisible();
  await expect(project.locator('.ai-composer-settings__folder')).toBeVisible();

  await page.goto(`/ai/${CHAT_SESSION_ID}`);
  await expect(chatsTab).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.locator('[data-testid$="-Header-AIAssistantTitle"]')
  ).toHaveText('Рабочий чат');
  await expect(editor).toBeVisible();
});

test('в браузере раздел ИИ открывает чаты без вкладки агентов', async ({
  page
}, testInfo): Promise<void> => {
  test.skip(testInfo.project.use.isMobile, 'Проверка настольной панели ИИ');
  await page.addInitScript((): void => {
    sessionStorage.setItem('menu-collapse', 'false');
  });
  await page.goto('/ai');

  const tabs = page.getByRole('tablist', { name: 'Разделы ИИ' });

  await expect(tabs.getByRole('tab')).toHaveText(['Чаты', 'Задачи']);
  await expect(tabs.getByRole('tab', { name: 'Чаты' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
});
