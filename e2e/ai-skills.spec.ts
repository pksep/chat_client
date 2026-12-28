import { randomUUID } from 'node:crypto';
import { expect, mockDesktopAiWorkspace, test, type Page, type Request } from './fixtures/ai-history';

test.use({ dismissDesktopInstall: true, aiUserId: 'local-ui-test-user' });
test.setTimeout(90_000);

test.beforeEach(async ({ page, isMobile }): Promise<void> => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 640 });

  await page.addInitScript(() => {
    const url = 'http://127.0.0.1:65530';
    const config = {
      CHAT_API_DOMAIN: url,
      CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530',
      CHAT_MASTRA_URL: 'http://127.0.0.1:4111',
      CHAT_ERP_URL: 'http://127.0.0.1:5000'
    };
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    localStorage.setItem('chat_runtime_organizations', JSON.stringify([{ url, config }]));
    localStorage.setItem('chat_runtime_last_organization', url);
    localStorage.setItem('chat_auth_session', JSON.stringify({
      token: 'local-ui-test', user: { id: 'local-ui-test-user', name: 'Тест' }
    }));
  });

  await page.route('**/chat-folders', route => route.fulfill({ json: [] }));
  await page.route('**/automations', route => route.fulfill({ json: { automations: [] } }));
});

const save = {
  title: 'Проверка заказа',
  trigger: 'Проверь заказ',
  instruction: 'Показывай ПЗ родителя и готовность деталей.',
  services: ['sep'],
  access: 'read',
  expectedVersion: 0
};

const removal = { title: save.title, expectedVersion: 1 };

const send = async (page: Page, text: string): Promise<void> => {
  const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
  const input = editor.locator('[contenteditable="true"]');
  await expect(input).toBeVisible({ timeout: 45_000 });
  await input.click();
  await page.keyboard.insertText(text);
  const button = editor.locator('button.toolbar-button.right:visible, .toolbar-button.right:visible button');
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
};

function answer(text: string): string {
  const content = { type: 'text-delta', payload: { text } };

  return `data: ${JSON.stringify(content)}\n\ndata: {"type":"finish"}\n\n`;
}

function requestApproval(toolName: string, args: object, key: string): string {
  const event = {
    type: 'tool-call-approval',
    runId: 'run-' + key,
    payload: { toolCallId: 'call-' + key, toolName, args }
  };

  return `data: ${JSON.stringify(event)}\n\n`;
}

const expectChatMenu = async (page: Page): Promise<void> => {
  await expect(page.getByRole('tab', { name: 'Чаты', exact: true })).toHaveAttribute(
    'aria-selected', 'true', { timeout: 60_000 }
  );
  await expect(page.getByRole('tab', { name: /Задачи|Навыки/ })).toHaveCount(0);
};

type ChatStep = string | { tool: string; args: object; key: string };

type SkillTranscript = {
  receive: (request: Request, step: ChatStep) => string;
  decide: (request: Request, key: string, text: string) => string;
};

async function mockSkillTranscript(page: Page): Promise<SkillTranscript> {
  const records: object[] = [];
  let requestId = '';

  const message = (role: 'user' | 'assistant', content: string, pendingToolApprovals: object[] = []): object => ({
    id: randomUUID(), role, requestId, timestamp: Date.now(), content,
    attachments: [], outputAttachments: [], pendingToolApprovals
  });

  await page.route('**/conversations/**', route => {
    const isMessages = new URL(route.request().url()).pathname.endsWith('/messages');

    return route.fulfill({
      json: isMessages
        ? { protocol: 1, generation: 0, messages: records, tasks: [], incompleteMessages: [], nextCursor: null }
        : { generation: 0, deleted: false, protocol: 1 }
    });
  });

  return {
    receive(request, step): string {
      const input = request.postDataJSON();
      requestId = input.requestContext.requestId;
      records.push(message('user', input.messages.at(-1).content));
      if (typeof step === 'string') {
        records.push(message('assistant', step));

        return answer(step);
      }
      records.push(message('assistant', '', [{
        runId: 'run-' + step.key, toolCallId: 'call-' + step.key, toolName: step.tool, args: step.args
      }]));

      return requestApproval(step.tool, step.args, step.key);
    },
    decide(request, key, text): string {
      expect(request.postDataJSON()).toMatchObject({
        runId: 'run-' + key, toolCallId: 'call-' + key, requestContext: { requestId }
      });
      records.splice(-1, 1, message('assistant', text));

      return answer(text);
    }
  };
}

test('из разговора получается навык только после подтверждения в чате', async ({ page }): Promise<void> => {
  let writes = 0;
  let editorCalls = 0;
  const inputs: string[] = [];
  const offer = 'Хотите сохранить это как навык?';
  const success = 'Навык сохранён.';
  const transcript = await mockSkillTranscript(page);

  await page.route('**/skills**', route => {
    editorCalls++;

    return route.fulfill({ status: 404 });
  });
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    inputs.push(route.request().postData() ?? '');
    const step = inputs.length === 1 ? offer : { tool: 'skill_save', args: save, key: 'save' };

    await route.fulfill({
      contentType: 'text/event-stream',
      body: transcript.receive(route.request(), step)
    });
  });
  await page.route('**/api/agents/generalAgent/approve-tool-call**', async route => {
    writes++;
    await route.fulfill({
      contentType: 'text/event-stream', body: transcript.decide(route.request(), 'save', success)
    });
  });

  await page.goto('/ai');
  await send(page, 'Когда я прошу проверить заказ, показывай ПЗ родителя и готовность деталей.');
  const replies = page.locator('.ai-assistant__message--assistant .message-content__html');
  const confirm = page.getByRole('button', { name: 'Подтвердить', exact: true });
  await expect(replies.filter({ hasText: offer })).toBeVisible({ timeout: 30_000 });
  await expect(confirm).toHaveCount(0);
  await send(page, 'Да');
  const question = replies.filter({ hasText: 'Сохранить навык «Проверка заказа»?' });
  await expect(question).toBeVisible({ timeout: 30_000 });
  await expect(question).toContainText('Фраза запуска «Проверь заказ»');
  await expect(question).toContainText(save.instruction);
  await expect(question).toContainText('Только чтение');
  expect(inputs).toHaveLength(2);
  expect(inputs[1]).toContain('Да');
  expect(writes).toBe(0);
  await page.reload();
  await expect(question).toBeVisible({ timeout: 30_000 });
  expect(writes).toBe(0);
  await confirm.click();
  await expect(replies.filter({ hasText: success })).toBeVisible({ timeout: 30_000 });
  await expect(confirm).toHaveCount(0);
  expect(writes).toBe(1);
  expect(editorCalls).toBe(0);
});

test('выбор из списка, отказ и повторное удаление навыка в том же разговоре', async ({ page }): Promise<void> => {
  const transcript = await mockSkillTranscript(page);
  const results: ChatStep[] = [
    '1. «Проверка заказа»\n\nКакой навык удалить?',
    { tool: 'skill_delete', args: removal, key: 'cancel' },
    { tool: 'skill_delete', args: removal, key: 'remove' }
  ];
  const decisions: string[] = [];
  await page.route('**/api/agents/generalAgent/stream*', route => route.fulfill({
    contentType: 'text/event-stream', body: transcript.receive(route.request(), results.shift() ?? 'Лишний запрос')
  }));
  for (const [action, key, text] of [
    ['decline', 'cancel', 'Удаление отменено.'],
    ['approve', 'remove', 'Навык удалён.']
  ]) {
    await page.route(`**/api/agents/generalAgent/${action}-tool-call**`, async route => {
      decisions.push(action);
      await route.fulfill({
        contentType: 'text/event-stream', body: transcript.decide(route.request(), key, text)
      });
    });
  }

  await page.goto('/ai');
  const replies = page.locator('.ai-assistant__message--assistant .message-content__html');
  const question = replies.filter({ hasText: 'Удалить навык «Проверка заказа», версия 1?' });
  const confirm = page.getByRole('button', { name: 'Подтвердить', exact: true });
  await send(page, 'Покажи список навыков и удали там какой-то навык');
  await expect(replies.filter({ hasText: 'Какой навык удалить?' })).toBeVisible({ timeout: 30_000 });
  await expect(confirm).toHaveCount(0);
  await send(page, 'Первый');
  await expect(question).toBeVisible({ timeout: 30_000 });
  await expect(question).toContainText('Все версии и история запусков');
  await expect(question).toContainText('Переписка останется');
  expect(decisions).toEqual([]);
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Отклонить', exact: true }).click();
  await expect.poll(() => decisions).toEqual(['decline']);
  await expect(confirm).toHaveCount(0);
  await expect(replies.filter({ hasText: 'Удаление отменено.' })).toBeVisible({ timeout: 30_000 });
  await send(page, 'Удали навык «Проверка заказа»');
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  expect(decisions).toEqual(['decline']);
  await confirm.click();
  await expect(replies.filter({ hasText: 'Навык удалён.' })).toBeVisible({ timeout: 30_000 });
  await expect(confirm).toHaveCount(0);
  expect(decisions).toEqual(['decline', 'approve']);
  expect(results).toHaveLength(0);
});

test('в диалоге агента навык тоже требует отдельного решения пользователя', async ({ page, isMobile }): Promise<void> => {
  test.skip(isMobile, 'Локальные папки доступны в настольном Tauri');
  await mockDesktopAiWorkspace(page);

  let saves = 0;
  let workspaceId = '';
  await page.route('**/desktop-workspace/stream', route => {
    workspaceId = route.request().postDataJSON().requestContext.desktopWorkspaceId;
    expect(workspaceId).toMatch(/^[a-f0-9-]{36}$/);

    return route.fulfill({
      contentType: 'text/event-stream', body: requestApproval('skill_save', save, 'workspace')
    });
  });
  await page.route('**/desktop-workspace/approve-tool-call', route => {
    saves++;
    expect(route.request().postDataJSON()).toMatchObject({
      runId: 'run-workspace', toolCallId: 'call-workspace', requestContext: { desktopWorkspaceId: workspaceId }
    });

    return route.fulfill({ contentType: 'text/event-stream', body: answer('Навык сохранён в чате агента.') });
  });

  await page.goto('/ai');
  await page.getByRole('tab', { name: 'Агенты' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await expect(page.getByRole('button', { name: 'Сменить папку проекта' })).toContainText('Example');
  await send(page, 'Сохрани навык проверки заказа и ПЗ родителя');
  const replies = page.locator('.ai-assistant__message--assistant .message-content__html');
  await expect(replies.filter({ hasText: 'Сохранить навык «Проверка заказа»?' })).toBeVisible({ timeout: 30_000 });
  expect(saves).toBe(0);
  await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(replies.filter({ hasText: 'Навык сохранён в чате агента.' })).toBeVisible({ timeout: 30_000 });
  expect(saves).toBe(1);
});

test('фоновая доставка сохраняет режим истории и ответ из другого окна', async ({
  page,
  context
}): Promise<void> => {
  const second = await context.newPage();
  const id = randomUUID();
  const result = {
    runId: 'confirm-1',
    completedAt: Date.now(),
    text: 'Заказ выполнен',
    outcome: 'success'
  };
  const automation = {
    id: 'repeat',
    title: 'Контроль заказа',
    task: 'Сообщить о готовности',
    sessionId: id,
    timezone: 'Europe/Moscow',
    schedule: 'Ежедневно',
    status: 'active',
    lastRunAt: result.completedAt,
    nextRunAt: Date.now() + 60_000,
    lastResult: result
  };

  await second.route('**/history-storage-fixture', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Второе окно</title>'
    })
  );
  await second.goto('/history-storage-fixture');
  const save = (protocol: 0 | 1): Promise<void> =>
    second.evaluate(
      async ({ id, protocol }) => {
        const path = '/src/services/useChatDb.ts';
        const { saveMessages }: typeof import('../src/services/useChatDb') =
          await import(path);

        await saveMessages(
          id,
          [
            {
              role: 'assistant',
              content: protocol ? 'Сохранено во втором окне' : 'До обновления'
            }
          ],
          2,
          protocol
        );
      },
      { id, protocol }
    );
  const stored = (): Promise<{ protocol?: number; messages: string[] }> =>
    second.evaluate(async id => {
      const path = '/src/services/useChatDb.ts';
      const {
        getChatHistorySnapshot
      }: typeof import('../src/services/useChatDb') = await import(path);
      const value = await getChatHistorySnapshot(id);

      return {
        protocol: value.conversationProtocol,
        messages: value.messages.map(item => item.content)
      };
    }, id);

  try {
    await save(0);
    await page.route('**/automations', route =>
      route.fulfill({ json: { automations: [automation] } })
    );
    // Второе окно записывает ответ между чтением старого снимка и доставкой результата.
    await page.route(/\/src\/services\/useChatDb\.ts(?:\?t=\d+)?$/u, route =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `
          export * from '/src/services/useChatDb.ts?history';
          import { getChatHistorySnapshot as read } from '/src/services/useChatDb.ts?history';
          export async function getChatHistorySnapshot(id) {
            const snapshot = await read(id);
            if (id === ${JSON.stringify(id)} && !performance.getEntriesByName('qa:read').length) {
              performance.mark('qa:read');
              await new Promise(resolve => window.addEventListener('qa:resume', resolve, { once: true }));
            }
            return snapshot;
          }
        `
      })
    );
    await page.goto('/ai', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => performance.getEntriesByName('qa:read').length > 0
    );
    await save(1);
    await page.evaluate(() => window.dispatchEvent(new Event('qa:resume')));
    await expect
      .poll(async () => (await stored()).messages)
      .toContain(result.text);
    expect(await stored()).toEqual({
      protocol: 1,
      messages: ['Сохранено во втором окне', result.text]
    });
  } finally {
    await second.close();
  }
});

/** Управляем чтением после записи, пока второе окно работает с той же базой. */
async function interceptDeliveryRead(
  page: Page,
  id: string,
  abort: boolean
): Promise<void> {
  await page.evaluate(
    ({ key, abort }) => {
      const read = IDBObjectStore.prototype.get;

      IDBObjectStore.prototype.get = function (
        ...args
      ): ReturnType<typeof read> {
        const request = read.apply(this, args);

        if (args[0] !== key || this.transaction.mode !== 'readonly')
          return request;

        IDBObjectStore.prototype.get = read;
        if (abort) {
          request.addEventListener(
            'error',
            () => performance.mark('qa:stored'),
            { once: true }
          );
          this.transaction.abort();

          return request;
        }

        Object.defineProperty(request, 'onsuccess', {
          configurable: true,
          set(handler: (this: IDBRequest, event: Event) => void) {
            request.addEventListener(
              'success',
              event => {
                performance.mark('qa:stored');

                window.addEventListener(
                  'qa:release',
                  () => handler.call(request, event),
                  { once: true }
                );
              },
              { once: true }
            );
          }
        });

        return request;
      };
    },
    { key: id, abort }
  );
}

async function checkOpenDelivery(
  page: Page,
  isMobile: boolean,
  mode: 'deliver' | 'delete' | 'failed-read' | 'approval' | 'closed'
): Promise<void> {
  const removeOld = mode === 'delete' || mode === 'failed-read';
  const id = randomUUID();
  const first = {
    runId: 'first',
    completedAt: Date.now() - 2000,
    text: 'Запрос принят',
    outcome: 'success'
  };
  const next = {
    runId: 'second',
    completedAt: Date.now(),
    text: 'Заготовки готовы',
    outcome: 'success'
  };
  let lastResult = first;
  const plan = {
    runId: 'external-run',
    toolCallId: 'external-task',
    toolName: 'skill_save',
    args: {}
  };
  const approval = mode === 'approval' ? plan : undefined;
  const questionText = 'Сохранить навык?';
  const parallel = approval ? questionText : 'Новое сообщение из второго окна';
  const confirm = page.getByRole('button', {
    name: 'Подтвердить',
    exact: true
  });

  await page.route('**/automations', route =>
    route.fulfill({
      json: {
        automations: [
          {
            id: 'delivery',
            title: 'Проверка заготовок',
            task: 'Проверить остаток',
            sessionId: id,
            timezone: 'Europe/Moscow',
            schedule: 'Ежедневно',
            status: 'active',
            lastRunAt: lastResult.completedAt,
            nextRunAt: Date.now() + 60_000,
            lastResult,
            watchResults: [first, lastResult]
          }
        ]
      }
    })
  );
  const second = await page.context().newPage();

  try {
    await second.route('**/second-history', route =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>История</title>'
      })
    );
    await second.goto('/second-history');
    const initial = [first.text];

    if (removeOld || mode === 'closed') {
      const initialApproval = mode === 'closed' ? plan : undefined;
      const question = initialApproval
        ? questionText
        : 'Когда придут заготовки?';

      await second.evaluate(
        async ({ id, question, initialApproval }) => {
          const path = '/src/services/useChatDb.ts';
          const db: typeof import('../src/services/useChatDb') = await import(
            path
          );

          await db.saveMessages(
            id,
            [
              {
                id: 'question',
                role: initialApproval ? 'assistant' : 'user',
                content: question,
                ...(initialApproval
                  ? {
                      requestId: 'review',
                      pendingToolApproval: initialApproval
                    }
                  : {}),
                timestamp: Date.now() - 5000
              }
            ],
            0,
            0
          );
        },
        { id, question, initialApproval }
      );
      initial.unshift(question);
    }

    await page.goto('/ai');
    if (isMobile) {
      await page
        .getByTestId('ChatContainer-ChatContainer-Header-Header-BackButton')
        .click({ timeout: 60_000 });
    }
    await expectChatMenu(page);
    await page
      .getByRole('button', { name: /Проверка заготовок/ })
      .first()
      .click();

    const messages = page.locator(
      '.ai-assistant__message .message-content__html'
    );
    await expect(messages).toHaveText(initial, { timeout: 30_000 });
    const stored = (): Promise<string[]> =>
      second.evaluate(async id => {
        const path = '/src/services/useChatDb.ts';
        const db: typeof import('../src/services/useChatDb') = await import(
          path
        );

        return (await db.getChatHistorySnapshot(id)).messages.map(
          row => row.content
        );
      }, id);

    if (mode === 'closed') await expect(confirm).toBeEnabled();

    await second.evaluate(
      async ({ id, parallel, approval, closed }) => {
        const path = '/src/services/useChatDb.ts';
        const db: typeof import('../src/services/useChatDb') = await import(
          path
        );
        const value = await db.getChatHistorySnapshot(id);

        await db.saveMessages(
          id,
          [
            ...value.messages.map(row =>
              closed && row.id === 'question'
                ? { ...row, pendingToolApproval: undefined }
                : row
            ),
            {
              id: 'parallel',
              role: 'assistant',
              content: parallel,
              requestId: closed || approval ? 'review' : undefined,
              pendingToolApproval: approval,
              timestamp: Date.now() - 1000
            }
          ],
          value.conversationGeneration,
          value.conversationProtocol
        );
      },
      { id, parallel, approval, closed: mode === 'closed' }
    );
    expect(await stored()).toEqual([...initial, parallel]);

    if (removeOld)
      await interceptDeliveryRead(page, id, mode === 'failed-read');

    lastResult = next;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect
      .poll(stored, { timeout: 30_000 })
      .toEqual([...initial, parallel, next.text]);

    if (removeOld) {
      await page.waitForFunction(
        () => performance.getEntriesByName('qa:stored').length > 0
      );
      await page
        .locator('.ai-assistant__message--user')
        .click({ button: 'right' });
      await page
        .getByRole('button', { name: 'Удалить', exact: true })
        .click({ timeout: 7000 });
      await expect(
        page.getByText('Удалить выбранные сообщения из истории AI-чата?', {
          exact: true
        })
      ).toBeVisible();
      await page.getByRole('button', { name: 'Да', exact: true }).click();
      await expect(page.locator('.ai-assistant__message--user')).toHaveCount(0);
      if (mode === 'delete')
        await page.evaluate(() =>
          window.dispatchEvent(new Event('qa:release'))
        );
    }

    const expected = [
      ...(removeOld ? [first.text] : initial),
      parallel,
      next.text
    ];

    await expect.poll(stored).toEqual(expected);
    await expect(messages).toHaveText(expected);

    if (mode === 'closed') await expect(confirm).toHaveCount(0);

    if (approval) {
      const decisions: string[] = [];

      await page.route(
        '**/api/agents/generalAgent/approve-tool-call**',
        route => {
          const body = route.request().postDataJSON();

          decisions.push(body.toolCallId);
          expect(body).toMatchObject({
            runId: approval.runId,
            requestContext: { requestId: 'review' }
          });

          return route.fulfill({
            contentType: 'text/event-stream',
            body: answer('Навык сохранён')
          });
        }
      );
      await expect(confirm).toBeEnabled();
      expect(decisions).toEqual([]);
      await confirm.click();
      expected.push('Навык сохранён');
      await expect(messages).toHaveText(expected);
      await expect(confirm).toHaveCount(0);
      expect(decisions).toEqual([approval.toolCallId]);
    }
    // То же выполнение с более поздней отметкой доставки.
    lastResult = { ...next, completedAt: next.completedAt + 500 };
    const repeated = page.waitForResponse('**/automations');

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await repeated;
    await page.reload();
    await expect(messages).toHaveText(expected, { timeout: 30_000 });
    await expect(confirm).toHaveCount(0);
    expect(await stored()).toEqual(expected);
  } finally {
    await second.close();
  }
}

test('в открытом диалоге фоновый результат сохраняет ответ второй вкладки', async ({
  page,
  isMobile
}): Promise<void> => {
  await checkOpenDelivery(page, isMobile, 'deliver');
});

test('удаление вопроса до показа сводки сохраняет сводку и ответ второй вкладки', async ({
  page,
  isMobile
}): Promise<void> => {
  await checkOpenDelivery(page, isMobile, 'delete');
});

test('сбой чтения после доставки не теряет ответ и сводку при удалении вопроса', async ({
  page,
  isMobile
}): Promise<void> => {
  await checkOpenDelivery(page, isMobile, 'failed-read');
});

test('план из второй вкладки можно подтвердить сразу после получения сводки', async ({
  page,
  isMobile
}): Promise<void> => {
  await checkOpenDelivery(page, isMobile, 'approval');
});

test('сводка убирает кнопку действия, уже согласованного во второй вкладке', async ({
  page,
  isMobile
}): Promise<void> => {
  await checkOpenDelivery(page, isMobile, 'closed');
});

test('наблюдение возвращает изменения за время отсутствия один раз и в правильном порядке', async ({
  page, isMobile
}): Promise<void> => {
  const first = {
    runId: 'watch-1', completedAt: Date.now() - 3000, text: 'Не хватает одной детали', outcome: 'success'
  };
  const last = {
    runId: 'watch-2', completedAt: Date.now() - 1000, text: 'Поступление закрыло дефицит', outcome: 'success'
  };
  const automation = {
    id: 'watch', title: 'Проверка ПЗ 819', task: 'Следить за дефицитом', sessionId: randomUUID(),
    timezone: 'Europe/Moscow', schedule: 'Ежедневно', status: 'active',
    lastRunAt: last.completedAt, nextRunAt: Date.now() + 60_000, lastResult: last, watchResults: [first, last]
  };
  let polls = 0;
  await page.route('**/automations', route => {
    polls++;

    return route.fulfill({ json: { automations: [automation] } });
  });

  await page.goto('/ai');
  if (isMobile) {
    await page.getByTestId('ChatContainer-ChatContainer-Header-Header-BackButton').click({ timeout: 60_000 });
  }
  await expectChatMenu(page);
  await page.getByRole('button', { name: /Проверка ПЗ 819/ }).first().click();
  const messages = page.locator('.ai-assistant__message .message-content__html');
  await expect(messages).toHaveText([first.text, last.text], { timeout: 30_000 });
  const initial = polls;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => polls).toBeGreaterThan(initial);
  await page.reload();
  await expect(messages).toHaveText([first.text, last.text], { timeout: 30_000 });
});

test('в чаты попадают только прежние диалоги текущего пользователя', async ({
  page, isMobile
}): Promise<void> => {
  await page.addInitScript(() => {
    const url = 'http://127.0.0.1:65530';
    const sessions = ['local-ui-test-user', 'another-user'].map((owner, index) => ({
      id: owner,
      historyScope: JSON.stringify([url, owner]),
      kind: 'task',
      title: index ? 'Чужой контроль' : 'Мой контроль',
      description: 'Проверка',
      time: '10:00',
      messages: []
    }));

    localStorage.setItem('sep:chat:ai-assistant:v1', JSON.stringify({
      sessions,
      tasks: sessions.map(item => ({
        id: item.id, sessionId: item.id, title: item.title, description: 'Проверка', schedule: 'Ежедневно', enabled: true
      }))
    }));
  });
  await page.route('**/automations', route => route.fulfill({ status: 503 }));

  await page.goto('/ai');
  if (isMobile) {
    await page.getByTestId('ChatContainer-ChatContainer-Header-Header-BackButton').click({ timeout: 60_000 });
  }
  await expectChatMenu(page);
  await expect(page.getByRole('button', { name: /Мой контроль/ }).first()).toBeVisible();
  await expect(page.getByText('Чужой контроль')).toHaveCount(0);
});
