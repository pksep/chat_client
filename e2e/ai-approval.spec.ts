import { expect, test, type Page } from './fixtures/ai-history';

test.use({ dismissDesktopInstall: true });

test.setTimeout(90_000);

const prepareAiSession = async (
  page: Page,
  sessionId: string
): Promise<void> => {
  await page.addInitScript(id => {
    const organizationUrl = 'http://127.0.0.1:65530';
    const config = {
      CHAT_MASTRA_URL: 'http://127.0.0.1:4111',
      CHAT_API_DOMAIN: organizationUrl,
      CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530',
      CHAT_ERP_URL: 'http://127.0.0.1:5000'
    };
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      value: true
    });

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
    localStorage.setItem(
      'sep:chat:ai-assistant:v1',
      JSON.stringify({
        sessions: [
          {
            id,
            historyScope: JSON.stringify([organizationUrl, 'local-ui-test-user']),
            title: 'Проверка подтверждения',
            description: 'Тест',
            time: '10:00',
            messages: []
          }
        ],
        tasks: [],
        permissionMode: 'ask'
      })
    );
  }, sessionId);

  // Пользователь известен заранее. Не читаем документ из обработчика запроса:
  // обновление страницы может уничтожить его контекст во время проверки доступа.
  await page.route('**/users/me/access', route =>
    route.fulfill({
      json: {
        userId: 'local-ui-test-user',
        erpUserId: null,
        erpRoleId: null,
        access: { client: true, ai: true },
        effective: { client: true, ai: true }
      }
    })
  );
};

const sendEditorMessage = async (page: Page, text: string): Promise<void> => {
  const stayInBrowser = page.getByRole('button', {
    name: 'Остаться в браузере'
  });
  if (await stayInBrowser.isVisible().catch(() => false)) {
    await stayInBrowser.click();
  }

  const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.locator('[contenteditable="true"]').click();
  await page.keyboard.insertText(text);
  const sendButton = editor.locator(
    'button.toolbar-button.right:visible, .toolbar-button.right:visible button'
  );
  await expect(sendButton).toBeEnabled({ timeout: 30000 });
  await sendButton.click();
};

for (const scenario of [
  {
    title: 'подтверждение времени задачи',
    toolName: 'board_actions_task_time_entries_create',
    args: {
      taskId: 42,
      taskTitle: 'Проверка чертежей',
      durationMinutes: 120,
      comment: 'Проверил размеры',
      idempotencyKey: 'private-time-key'
    },
    expected:
      'Записать по задаче «Проверка чертежей» фактически затраченное время: 120 мин., комментарий: «Проверил размеры»?'
  },
  {
    title: 'подтверждение атрибутов задачи',
    toolName: 'board_actions_task_attributes_update',
    args: {
      taskId: 42,
      taskTitle: 'Проверка чертежей',
      attributes: [
        {
          id: 'private-attribute-flag',
          name: 'Проверено',
          type: 'boolean',
          value: false
        },
        {
          id: 'private-attribute-number',
          name: 'Количество',
          type: 'number',
          value: 0
        }
      ],
      idempotencyKey: 'private-attribute-key'
    },
    expected:
      'Изменить атрибуты задачи «Проверка чертежей»: «Проверено»: нет; «Количество»: 0?'
  }
]) {
  test(scenario.title, async ({ page, isMobile }): Promise<void> => {
    const sessionId = `ai-task-details-${scenario.toolName.replaceAll('_', '-')}-${Date.now()}`;
    let writes = 0;
    await prepareAiSession(page, sessionId);
    await page.route('**/api/agents/generalAgent/stream*', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({
          type: 'tool-call-approval',
          runId: 'task-details-run',
          payload: {
            toolCallId: 'task-details-call',
            toolName: scenario.toolName,
            args: scenario.args
          }
        })}\n\n`
      });
    });
    await page.route(
      '**/api/agents/generalAgent/approve-tool-call**',
      async route => {
        writes += 1;
        expect(route.request().postDataJSON()).toMatchObject({
          runId: 'task-details-run',
          toolCallId: 'task-details-call'
        });
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: `data: ${JSON.stringify({ type: 'text-delta', payload: { text: 'Изменения проверены в задаче.' } })}\n\ndata: ${JSON.stringify({ type: 'finish' })}\n\n`
        });
      }
    );
    await page.goto(`/ai/${sessionId}`);
    if (isMobile) {
      await page.getByTestId('ChatContainer-ChatContainer-Header-Header-BackButton').click({ timeout: 60_000 });
    }

    await page
      .getByRole('button', { name: /^Проверка подтверждения / })
      .click();
    if (isMobile) {
      await expect(page.getByRole('heading', { name: 'Проверка подтверждения' })).toBeVisible();
    } else {
      await expect(
        page.getByRole('button', { name: /^Проверка подтверждения Новый чат/ })
      ).toBeVisible({ timeout: 30000 });
    }
    await sendEditorMessage(page, scenario.title);
    await expect(
      page.getByText(scenario.expected, { exact: true })
    ).toBeVisible({ timeout: 30000 });
    expect(writes).toBe(0);
    await expect(page.getByText('private-', { exact: false })).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByText(scenario.expected, { exact: true })
    ).toBeVisible({ timeout: 30000 });
    await page
      .getByRole('button', { name: 'Подтвердить', exact: true })
      .click();
    await expect(
      page
        .locator('.ai-assistant__message--assistant .message-content__html')
        .filter({ hasText: 'Изменения проверены в задаче.' })
    ).toBeVisible({ timeout: 30000 });
    expect(writes).toBe(1);
  });
}

for (const { status, code, recover, userMessage } of [
  {
    status: 409,
    code: 'AI_APPROVAL_STALE',
    recover: true,
    userMessage: 'Подтверждение больше не действует.'
  },
  {
    status: 403,
    code: 'AI_REQUEST_403',
    recover: false,
    userMessage: 'Недостаточно прав для выполнения запроса.'
  },
  {
    status: 409,
    code: 'AI_REQUEST_ALREADY_ACCEPTED',
    recover: false,
    userMessage: 'Этот запрос уже принят. Повторный запуск остановлен.'
  },
  {
    status: 409,
    code: 'AI_REQUEST_CONFLICT',
    recover: false,
    userMessage: 'Этот запрос уже принят с другим решением.'
  }
]) {
  test(`устаревшее подтверждение восстанавливается только при разрешённом ответе сервера ${code}`, async ({
    page
  }) => {
    const sessionId = `ai-stale-policy-${code}-${Date.now()}`;
    await prepareAiSession(page, sessionId);
    const requests: Array<Record<string, any>> = [];
    let approvals = 0;
    const approval = (runId: string) => ({
      type: 'tool-call-approval',
      runId,
      payload: {
        toolCallId: `${runId}-call`,
        toolName: 'erp_actions_erp_entity_editor_create',
        args: {
          type: 'detal',
          entityName: 'Проверка',
          entityDesignation: 'Т-1'
        }
      }
    });
    await page.route('**/api/agents/generalAgent/stream*', async route => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify(approval(requests.length === 1 ? 'old-run' : 'new-run'))}\n\n`
      });
    });
    await page.route(
      '**/api/agents/generalAgent/approve-tool-call**',
      async route => {
        approvals += 1;
        await route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify({
            code,
            userMessage
          })
        });
      }
    );
    await page.goto(`/ai/${sessionId}`);
    await sendEditorMessage(page, 'Создай деталь Проверка Т-1');
    await expect(
      page.getByRole('button', { name: 'Подтвердить' })
    ).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Подтвердить' }).click();
    if (recover) {
      await expect.poll(() => requests.length).toBe(2);
      expect(JSON.stringify(requests[1])).toContain(
        'Сначала проверь фактический результат'
      );
      expect(requests[1].requestContext.approvalMode).toBe('strict');
      expect(requests[1].requestContext.requestId).toBeTruthy();
      expect(requests[1].requestContext.requestId).not.toBe(
        requests[0].requestContext.requestId
      );
      await expect(
        page.getByRole('button', { name: 'Подтвердить' })
      ).toBeVisible();
    } else {
      await expect(
        page
          .locator('.ai-assistant__message--assistant .message-content__html')
          .filter({ hasText: userMessage })
      ).toBeVisible();
      expect(requests).toHaveLength(1);
    }
    expect(approvals).toBe(1);
  });
}

for (const [interrupt, status] of [
  ['остановка подтверждения', 'pending'],
  ['остановка подтверждения', 'accepted'],
  ['остановка подтверждения', 'unknown'],
  ['сервер не подтвердил остановку', 'accepted'],
  ['сервер не подтвердил остановку', 'pending'],
  ['сервер не подтвердил остановку', 'unknown'],
  ['перезагрузка во время подтверждения', 'pending'],
  ['перезагрузка во время подтверждения', 'accepted']
] as const) {
  test(`${interrupt}, проверка решения ${status}`, async ({
    page
  }): Promise<void> => {
    const id = `approval-stop-${status}-${Date.now()}`;
    const runId = 'time-entry-run';
    const toolCallId = 'time-entry-tool-call';
    const attempts: string[] = [];
    const checks: string[] = [];
    const failedStop = interrupt === 'сервер не подтвердил остановку';
    const slowStop = failedStop && status === 'pending';
    const abortReply = Promise.withResolvers<void>();
    const statusReply = Promise.withResolvers<void>();
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let requestId = '';
    let responses = 0;

    await prepareAiSession(page, id);
    if (interrupt === 'перезагрузка во время подтверждения') {
      const started = Date.now() - 1_000;
      const task = {
        id: 'previous',
        requestId: 'other-request',
        title: 'Проверить остаток',
        version: 1,
        revision: 1,
        digest: 'd'.repeat(64),
        approved: true,
        status: 'running',
        completed: 0,
        createdAt: started,
        updatedAt: started,
        steps: []
      };

      await page.route('**/action-tasks/' + id, route => {
        const completed = {
          ...task,
          version: 2,
          updatedAt: started + 1_000,
          status: 'completed'
        };
        const tasks = attempts.length ? [completed] : [task];

        if (attempts.length && status === 'pending')
          tasks.push({
            ...completed,
            id: 'later',
            requestId: 'other-late-request'
          });

        return route.fulfill({ json: { tasks } });
      });
    }

    await page.route('**/api/agents/generalAgent/stream*', route => {
      responses += 1;
      requestId = route.request().postDataJSON().requestContext.requestId;
      const event = {
        type: 'tool-call-approval',
        runId,
        payload: {
          toolCallId,
          toolName: 'board_actions_task_time_entries_create',
          args: {
            taskId: 42,
            taskTitle: 'Проверка чертежей',
            durationMinutes: 120,
            comment: 'Проверил размеры',
            idempotencyKey: 'private-time-key'
          }
        }
      };

      return route.fulfill({
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify(event)}\n\n`
      });
    });
    await page.route(
      '**/api/agents/generalAgent/approve-tool-call**',
      async route => {
        const body = route.request().postDataJSON();

        expect(body).toMatchObject({ runId, toolCallId });
        attempts.push(body.requestContext.requestId);
        const first = attempts.length === 1;

        if (first) await held;

        const text = first ? 'Поздний ответ' : 'Запись проверена';

        return route.fulfill({
          contentType: 'text/event-stream',
          body: `data: ${JSON.stringify({ type: 'text-delta', payload: { text } })}\n\ndata: {"type":"finish"}\n\n`
        });
      }
    );
    await page.route(
      '**/api/agents/generalAgent/threads/abort',
      async route => {
        if (slowStop) await abortReply.promise;

        return route.fulfill(
          failedStop ? { status: 503, body: '' } : { json: { aborted: true } }
        );
      }
    );
    await page.route('**/conversations/' + id + '*', async route => {
      const url = new URL(route.request().url());

      if (!url.search) return route.fallback();

      expect(route.request().method()).toBe('GET');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        requestId,
        runId,
        toolCallId,
        generation: '0'
      });
      checks.push(requestId);
      if (slowStop) await statusReply.promise;

      const approvalStatus = checks.length === 1 ? status : 'pending';

      return route.fulfill({
        json: { deleted: false, generation: 0, protocol: 0, approvalStatus }
      });
    });

    const confirm = page.getByRole('button', {
      name: 'Подтвердить',
      exact: true
    });
    const stop = page.getByRole('button', { name: 'Остановить ответ' });
    const answers = page.locator(
      '.ai-assistant__message--assistant .message-content__html'
    );

    try {
      await page.goto('/ai/' + id);
      await sendEditorMessage(page, 'Запиши в задачу 42 два часа');
      await confirm.click({ timeout: 30_000 });
      await expect.poll(() => attempts.length).toBe(1);
      if (interrupt === 'перезагрузка во время подтверждения') {
        // Опрос завершает соседнее поручение до получения ответа на решение.
        await expect
          .poll(
            () =>
              page.evaluate(async chatId => {
                const path = '/src/services/useChatDb.ts';
                const db: typeof import('../src/services/useChatDb') =
                  await import(path);
                const { messages } = await db.getChatHistorySnapshot(chatId);

                return messages.filter(row => row.actionTask?.version === 2)
                  .length;
              }, id),
            { timeout: 15_000 }
          )
          .toBe(status === 'pending' ? 2 : 1);
        await page.reload();
      } else {
        await stop.click();
        await expect(stop).toHaveCount(0);

        if (slowStop) {
          const stage = page.locator('.ai-assistant__current-stage:visible');

          await expect(stage).toContainText('Останавливаю ответ');
          expect(checks).toHaveLength(0);
          abortReply.resolve();

          await expect(stage).toContainText('Проверяю, получено ли решение');
          await expect(stop).toHaveCount(0);
          expect(attempts).toHaveLength(1);
          statusReply.resolve();
        }
      }

      expect(requestId).toBeTruthy();
      await expect.poll(() => checks, { timeout: 30_000 }).toEqual([requestId]);

      if (status === 'pending') {
        await expect(confirm).toBeEnabled();
      } else {
        await expect(
          answers.filter({
            hasText:
              status === 'accepted'
                ? 'Сервер получил решение'
                : 'получил ли сервер решение'
          })
        ).toHaveCount(1);
        await expect(confirm).toHaveCount(0);
      }

      const stopNotice = answers.filter({
        hasText: 'Сервер не подтвердил остановку ответа.'
      });
      await expect(stopNotice).toHaveCount(failedStop ? 1 : 0);
      release();

      const savedState = (): Promise<string> =>
        page.evaluate(async chatId => {
          const path = '/src/services/useChatDb.ts';
          const db: typeof import('../src/services/useChatDb') = await import(
            path
          );
          const { messages } = await db.getChatHistorySnapshot(chatId);

          if (messages.some(item => item.pendingToolApproval)) return 'pending';
          if (messages.some(item => item.approvalCheck)) return 'unknown';
          if (messages.at(-1)?.content.includes('Сервер получил решение'))
            return 'accepted';

          return 'incomplete';
        }, id);

      await expect.poll(savedState).toBe(status);
      await page.reload();

      if (status === 'accepted') {
        await expect(
          answers.filter({ hasText: 'Сервер получил решение' })
        ).toBeVisible({ timeout: 30_000 });
        await expect(confirm).toHaveCount(0);
        expect(attempts).toEqual([requestId]);
      } else {
        await expect(confirm).toBeEnabled({ timeout: 30_000 });
        await expect(stopNotice).toHaveCount(failedStop ? 1 : 0);
        expect(attempts).toEqual([requestId]);
        await confirm.click();
        await expect(
          answers.filter({ hasText: 'Запись проверена' })
        ).toBeVisible();
        expect(attempts).toEqual([requestId, requestId]);
      }

      await expect(stopNotice).toHaveCount(failedStop ? 1 : 0);
      expect(checks).toHaveLength(status === 'unknown' ? 2 : 1);
      await expect(
        answers.filter({ hasText: /Поздний ответ|получил ли сервер решение/u })
      ).toHaveCount(0);
      expect(responses).toBe(1);
    } finally {
      abortReply.resolve();
      statusReply.resolve();
      release();
    }
  });
}

test('после перезагрузки ждёт нажатия кнопки на карточке даже после короткого «да»', async ({
  page
}) => {
  const sessionId = `ai-approval-restore-${Date.now()}`;
  const approvalRequests: unknown[] = [];
  let streamRequests = 0;
  await prepareAiSession(page, sessionId);

  await page.route('**/api/agents/generalAgent/stream*', async route => {
    streamRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: [
        {
          type: 'tool-call-approval',
          runId: 'automation-run',
          payload: {
            toolCallId: 'automation-tool-call',
            toolName: 'automation_schedule_create',
            args: {
              title: 'Ежедневная сводка по задачам доски',
              task: 'Сформировать сводку по задачам всех доступных досок',
              recurrence: { kind: 'daily', times: ['08:00'] },
              timezone: 'Europe/Moscow'
            }
          }
        }
      ]
        .map(event => `data: ${JSON.stringify(event)}\n\n`)
        .join('')
    });
  });
  await page.route(
    '**/api/agents/generalAgent/approve-tool-call**',
    async route => {
      approvalRequests.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: [
          { type: 'text-delta', payload: { text: 'Автоматизация настроена.' } },
          { type: 'finish' }
        ]
          .map(event => `data: ${JSON.stringify(event)}\n\n`)
          .join('')
      });
    }
  );

  await page.goto(`/ai/${sessionId}`);
  await sendEditorMessage(
    page,
    'Настрой ежедневную сводку по задачам доски в 8:00'
  );

  await expect(page.getByRole('button', { name: 'Подтвердить' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Подтвердить' })).toBeVisible({
    timeout: 30_000
  });
  await expect(page.locator('.ai-assistant__thinking')).toBeHidden({
    timeout: 30_000
  });

  await sendEditorMessage(page, 'да');
  await expect(page.getByText('Для выполнения нажмите «Подтвердить» на карточке действия.')).toBeVisible();
  expect(approvalRequests).toHaveLength(0);
  expect(streamRequests).toBe(1);

  await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();

  await expect.poll(() => approvalRequests.length, { timeout: 30_000 }).toBe(1);
  await expect(
    page.getByTestId('AI-Assistant').getByText('Автоматизация настроена.', { exact: true })
  ).toBeVisible({ timeout: 30_000 });
  expect(streamRequests).toBe(1);
  expect(approvalRequests).toHaveLength(1);
  expect(approvalRequests[0]).toMatchObject({
    runId: 'automation-run',
    toolCallId: 'automation-tool-call',
    requestContext: { responseMode: 'quick' }
  });
});

test('показывает ошибку инструмента вместо пустого сообщения', async ({
  page
}) => {
  const sessionId = `ai-tool-error-${Date.now()}`;
  await prepareAiSession(page, sessionId);

  await page.route('**/api/agents/generalAgent/stream*', async route => {
    const events = [
      {
        type: 'tool-error',
        payload: {
          toolName: 'automation_schedule_create',
          error: { message: 'Tool execution failed' }
        }
      },
      { type: 'finish' }
    ];
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
    });
  });

  await page.goto(`/ai/${sessionId}`);
  await sendEditorMessage(page, 'Настрой ежедневную сводку');

  const assistantMessage = page.locator(
    '.ai-assistant__message--assistant .message-content__html'
  );
  await expect(assistantMessage).toHaveText(
    'Не удалось получить итоговый ответ. Перед повтором нужно проверить, какие действия уже выполнены.'
  );
  await expect(assistantMessage).not.toHaveText('');
});

test('заменяет пустой завершённый поток понятным сообщением', async ({
  page
}) => {
  const sessionId = `ai-empty-finish-${Date.now()}`;
  await prepareAiSession(page, sessionId);

  await page.route('**/api/agents/generalAgent/stream*', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'data: {"type":"finish"}\n\n'
    });
  });

  await page.goto(`/ai/${sessionId}`);
  await sendEditorMessage(page, 'Покажи результат');

  const assistantMessage = page.locator(
    '.ai-assistant__message--assistant .message-content__html'
  );
  await expect(assistantMessage).toHaveText(
    'ИИ не вернул результат. Попробуйте повторить запрос.'
  );
  await expect(assistantMessage).not.toHaveText('');
});
