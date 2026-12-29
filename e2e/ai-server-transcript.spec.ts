import { expect, test, type Page } from './fixtures/ai-history';
import { productionSnapshot, productionTask, productionTrace } from '../test/fixtures/ai-production';

test.use({ dismissDesktopInstall: true, aiUserId: 'local-ui-test-user' });

test.setTimeout(90_000);
const seed = async (page: Page, id: string | null): Promise<void> => {
  await page.addInitScript(sessionId => {
    const url = 'http://127.0.0.1:65530';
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
        user: { id: 'local-ui-test-user', name: 'Тест' }
      })
    );
    if (sessionId) {
      localStorage.setItem(
        'sep:chat:ai-assistant:v1',
        JSON.stringify({
          sessions: [
            {
              id: sessionId,
              historyScope: JSON.stringify([url, 'local-ui-test-user']),
              title: 'Серверная переписка',
              description: 'Тест',
              time: '10:00',
              messages: []
            }
          ],
          tasks: [],
          permissionMode: 'ask'
        })
      );
    }
  }, id);
};
const file = {
  id: 'qa-report',
  name: 'Проверочный отчёт.xlsx',
  size: 20,
  contentType: 'application/octet-stream',
  path: 'qa/report.xlsx'
};
const message = (id: string, role: string, content: string) => ({
  id,
  requestId: 'original-request',
  role,
  content,
  timestamp: Date.now(),
  attachments: [],
  outputAttachments: [],
  pendingToolApprovals: []
});
const snapshot = (messages: unknown[], tasks: unknown[] = []) => ({
  protocol: 1,
  generation: 0,
  messages,
  tasks,
  incompleteMessages: [],
  nextCursor: null
});
const answer = (page: Page, text: string) =>
  page
    .locator(
      '[data-testid^="AI-Assistant-Message-"][data-testid$="-MessageText"]'
    )
    .filter({ hasText: text });

test('показывает выпуск и операции СЭП, добавляет в черновик только вопрос и восстанавливает карточку', async ({ page }, testInfo): Promise<void> => {
  const id = 'qa-production-trace';
  const text = 'Учебный ответ по заказу';
  const card = page.getByTestId('AI-Production');
  const editor = page.locator('.ai-assistant__editor [contenteditable=true]:visible');
  let requests = 0;
  let accept = '';

  await seed(page, id);
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    requests++;
    await route.abort();
  });
  await page.route('**/conversations/**', async route => {
    const history = new URL(route.request().url()).pathname.endsWith('/messages');

    if (history) accept = route.request().headers().accept;

    await route.fulfill({
      json: history ? snapshot([
        { ...message('b', 'assistant', 'Обычный ответ'), activity: productionSnapshot('b', productionTrace, ['WebView']) },
        { ...message('a', 'assistant', text), activity: productionSnapshot('a', productionTrace, ['ProductionTrace', 'Operations']) }
      ]) : { generation: 0, deleted: false, protocol: 1 }
    });
  });
  await page.goto('/ai/' + id);
  await expect(answer(page, text)).toBeVisible({ timeout: 30000 });
  await expect(answer(page, 'Обычный ответ')).toBeVisible();
  expect(accept).toBe('application/json; profile=sep-production-v1');
  await expect(card).toHaveCount(1, { timeout: 15000 });
  await expect(card).toContainText('ПЗ 9502.1');
  await expect(card).toContainText('ПЗ родителя 9503.2');
  await expect(card).toContainText('2 из 5');
  await expect(card).toContainText('Не хватает 3');
  await card.getByTestId('AI-Production-Operations-Summary').click();
  await expect(card.getByText('Токарная обработка')).toBeVisible();
  await expect(card.getByText('Нет данных')).toBeVisible();
  await expect(card.getByTestId('AI-Production-Ask')).toBeInViewport({ ratio: 0.95 });
  expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await card.screenshot({ path: testInfo.outputPath('production.png') });
  await page.reload();
  await expect(card).toBeVisible({ timeout: 30000 });
  await editor.fill('Мой черновик.');
  await card.getByTestId('AI-Production-Ask').click();
  await expect(editor).toContainText('Мой черновик.');
  await expect(editor).toContainText('Покажи состав ПЗ 9503.2');
  expect(requests).toBe(0);
});

test('показывает этап и состав родителя вместе после открытия длинного ответа', async ({ page }, testInfo): Promise<void> => {
  const id = 'qa-production-combined';
  const card = page.getByTestId('AI-Production');
  const related = page.getByTestId('AI-Production-Related-Summary');
  const positions = Array.from({ length: 15 }, (_, index) => ({
    name: 'Позиция ' + (index + 1), quantity: 2, completed: index ? 2 : 0
  }));
  const reading = {
    ...productionTrace,
    relatedTask: { ...productionTask, positions }
  };
  const activity = productionSnapshot('both', reading, [
    'ProductionTrace', 'Operations', 'ProductionTask', 'Positions'
  ]);

  await seed(page, id);
  await page.route('**/conversations/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/messages')
      ? snapshot([{ ...message('both', 'assistant', 'Этап и состав задания. '.repeat(100)), activity }])
      : { generation: 0, deleted: false, protocol: 1 }
  }));
  await page.goto('/ai/' + id);
  await expect(related).toBeInViewport({ ratio: 0.95, timeout: 30000 });
  await expect(related).toContainText('Состав ПЗ 9503.2 (15)');
  await expect(card.getByTestId('AI-Production-Ask')).toHaveCount(0);
  await card.getByTestId('AI-Production-Operations-Summary').click();
  await expect(card.getByText('Токарная обработка')).toBeVisible();
  await related.click();
  await expect(card.locator('.ai-production__row')).toHaveCount(15);
  await card.getByTestId('AI-Production-Filter').click();
  await expect(card.locator('.ai-production__row')).toHaveCount(1);
  await expect(card).toContainText('0 из 2');
  expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await card.screenshot({ path: testInfo.outputPath('combined.png') });
  await page.reload();
  await expect(related).toBeInViewport({ ratio: 0.95, timeout: 30000 });
  await related.click();
  await expect(card.locator('.ai-production__row')).toHaveCount(15);
});

test('фильтрует позиции задания без запроса к модели и без подмены неизвестного выпуска нулём', async ({ page }, testInfo): Promise<void> => {
  const id = 'qa-production-task';
  const card = page.getByTestId('AI-Production');

  await seed(page, id);
  await page.addInitScript((): void => {
    localStorage.setItem('erp-theme-color-scheme', 'theme-dark');
  });
  await page.route('**/conversations/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/messages')
      ? snapshot([{ ...message('task', 'assistant', 'Состав задания'), activity: productionSnapshot('task', productionTask, ['ProductionTask', 'Positions']) }])
      : { generation: 0, deleted: false, protocol: 1 }
  }));
  await page.goto('/ai/' + id);
  await expect(card).toBeVisible({ timeout: 30000 });
  await expect(card).toContainText('Нет данных');
  await expect(card).toContainText('Корпус');
  await page.getByTestId('AI-Production-Filter').click({ trial: true });
  await card.screenshot({ path: testInfo.outputPath('positions.png') });
  await card.getByTestId('AI-Production-Filter').click();
  await expect(card).toContainText('Втулка');
  await expect(card).not.toContainText('Корпус');
  await expect(card).not.toContainText('Ось');
  await card.getByTestId('AI-Production-Filter').click();
  await expect(card).toContainText('Ось');
  expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test('кодовые блоки в ответе сохраняют язык и копируют только исходный код', async ({ page }, testInfo): Promise<void> => {
  const id = 'qa-code-blocks';
  await seed(page, id);
  await page.addInitScript((): void => {
    localStorage.setItem('erp-theme-color-scheme', 'theme-dark');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string): Promise<void> => { sessionStorage.setItem('copied-snippet', text); }
    } });
  });
  const command = 'Get-ChildItem "$HOME\\.ssh\\*.pub" -Name';
  const script = '# Комментарий\n    Get-Content "<sample> & 🐈" | Set-Clipboard';
  const unhighlighted = 'entry:\n\t<sample> & &amp;';
  const content = [
    'Проверьте ключи в PowerShell.', '',
    '1. Выведите список файлов.', '', '   ~~~powershell', '   ' + command, '   ~~~',
    '2. Скопируйте содержимое.', '', '   ~~~ps1', ...script.split('\n').map(line => '   ' + line), '   ~~~',
    '', '~~~custom', unhighlighted, '~~~', '', 'Имя файла: `id_ed25519.pub`.'
  ].join('\n');
  await page.route('**/conversations/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/messages')
      ? snapshot([message('code-answer', 'assistant', content)])
      : { generation: 0, deleted: false, protocol: 1 }
  }));
  await page.goto('/ai/' + id);
  const response = answer(page, 'Проверьте ключи в PowerShell.');
  const blocks = response.locator('.ai-code-block');
  await expect(blocks).toHaveCount(3, { timeout: 30000 });
  await expect(response.locator('ol > li .ai-code-block')).toHaveCount(2);
  await expect(blocks.locator('.ai-code-block__language')).toHaveText(['PowerShell', 'PowerShell', 'custom']);
  const first = blocks.nth(0), second = blocks.nth(1);
  await expect(first.locator('code .hljs-string')).toHaveCount(1);
  expect(await first.locator('.hljs-string').evaluate(el =>
    getComputedStyle(el).color !== getComputedStyle(el.closest('code')!).color
  )).toBe(true);
  await expect(first.locator('code')).toHaveText(command, { useInnerText: false });
  expect(await second.locator('code').textContent()).toBe(script);
  expect(await blocks.nth(2).locator('code').textContent()).toBe(unhighlighted);
  await expect(blocks.nth(2).locator('code *')).toHaveCount(0);
  await expect(response.locator('p > code')).toHaveText('id_ed25519.pub');
  const copyButton = first.getByRole('button', { name: 'Копировать код' });
  await expect(copyButton).toHaveText('');
  await expect(copyButton.locator('svg')).toHaveCSS('width', '12px');
  await expect(response.locator('ol')).toHaveCSS('list-style-position', 'inside');
  await response.screenshot({ path: testInfo.outputPath('code-blocks.png') });
  await second.getByRole('button', { name: 'Копировать код' }).focus();
  await page.keyboard.press('Enter');
  await expect(second.getByRole('button', { name: 'Скопировано' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('copied-snippet'))).toBe(script);
  await first.getByRole('button', { name: 'Копировать код' }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('copied-snippet'))).toBe(command);
  await blocks.nth(2).getByRole('button', { name: 'Копировать код' }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('copied-snippet'))).toBe(unhighlighted);
});

for (const [motion, long] of [
  ['no-preference', false],
  ['no-preference', true],
  ['reduce', false]
] as const) {
  test(`новый ответ одним сообщением, ${long ? 'длинный' : 'короткий'}, движение ${motion} и повторное открытие истории`, async ({
    page
  }): Promise<void> => {
    await page.emulateMedia({ reducedMotion: motion });
    await seed(page, null);
    const input = 'Мои задачи на сегодня';
    const paragraph = 'Количество на одно изделие. '.repeat(125).trim();
    const parts = [
      'Обозначение **046.0.1-000 СБ** и артикул **СС7500** уже заняты изделием «Страховочная стойка СС7500». Укажите другое обозначение. Артикул можно заменить или оставить пустым.'
    ];

    if (long) {
      parts.push(
        paragraph,
        '| Деталь | Количество |\n| --- | --- |\n| Ручка | 2 шт. |',
        '```text\n046.0.1-02.003\n```'
      );
    }
    parts.push(
      '[Открыть в СЭП](http://127.0.0.1:8080/baseproducts/product/edit/false/4)'
    );

    const output = parts.join('\n\n');
    const stored: ReturnType<typeof message>[] = [];

    await page.route('**/conversations/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/info')) return route.fulfill({ status: 404 });

      return route.fulfill({
        json: path.endsWith('/messages')
          ? snapshot(stored)
          : { generation: 0, deleted: false, protocol: 1 }
      });
    });
    await page.route('**/api/agents/generalAgent/stream*', route => {
      const requestId = route.request().postDataJSON().requestContext.requestId;
      stored.push(
        { ...message('saved-user', 'user', input), requestId },
        { ...message('saved-answer', 'assistant', output), requestId }
      );

      return route.fulfill({
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({ type: 'text-delta', payload: { text: output } })}\n\ndata: {"type":"finish"}\n\n`
      });
    });

    await page.goto('/ai');
    const send = page.getByRole('button', { name: input, exact: true });
    await expect(send).toBeVisible({ timeout: 60_000 });
    await page.evaluate(() => {
      const root = document.documentElement;
      const sizes: number[] = [];
      const observer = new MutationObserver(() => {
        const node = document.querySelector(
          '.ai-assistant__answer .ai-assistant__markdown'
        );
        const size = node?.textContent?.trim().length ?? 0;
        if (!size || size === sizes.at(-1)) return;

        sizes.push(size);
        root.dataset.answerSizes = JSON.stringify(sizes);
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      });
      document.addEventListener('animationstart', event => {
        if (event.animationName === 'ai-answer-arrival')
          root.dataset.arrived = 'true';
      });
    });
    await send.click();
    const reply = answer(page, 'Обозначение');
    const link = reply.getByRole('link', { name: 'Открыть в СЭП' });

    await expect(link).toBeVisible({ timeout: 30_000 });
    await expect(link).toHaveAttribute(
      'href',
      'http://127.0.0.1:8080/baseproducts/product/edit/false/4'
    );
    await expect(reply.locator('strong')).toHaveText([
      '046.0.1-000 СБ',
      'СС7500'
    ]);
    if (long) {
      await expect(reply.locator('p').nth(1)).toHaveText(paragraph);
      await expect(reply.locator('table td')).toHaveText(['Ручка', '2 шт.']);
      await expect(reply.locator('.ai-code-block code')).toHaveText(
        '046.0.1-02.003'
      );
      expect(
        await reply.locator('.ai-assistant__arrival').count()
      ).toBeLessThan(200);
    }

    const sizes: number[] = await page.evaluate(() =>
      JSON.parse(document.documentElement.dataset.answerSizes ?? '[]')
    );
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    if (motion === 'reduce') {
      expect(sizes).toHaveLength(1);
      await expect(reply.locator('.ai-assistant__arrival')).toHaveCount(0);
    } else {
      expect(sizes.length).toBeGreaterThan(3);
      await expect(page.locator('html')).toHaveAttribute(
        'data-arrived',
        'true'
      );
    }

    await page.reload();
    await expect(link).toBeVisible({ timeout: 30_000 });
    await expect(reply.locator('.ai-assistant__arrival')).toHaveCount(0);
    expect(stored).toHaveLength(2);
  });
}

test('новый чат показывает запрос до завершения загрузки истории', async ({
  page
}): Promise<void> => {
  await seed(page, null);

  await page.route('**/users/me/access', route =>
    route.fulfill({
      json: {
        userId: 'local-ui-test-user',
        erpUserId: null,
        erpRoleId: null,
        access: { client: false, ai: true },
        effective: { client: false, ai: true }
      }
    })
  );

  const input = 'Мои задачи на сегодня';
  const output = 'Проверочный ответ';
  const stored: ReturnType<typeof message>[] = [];
  const history = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  let runs = 0;

  await page.route('**/conversations/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/info')) return route.fulfill({ status: 404 });
    await history.promise;

    return route.fulfill({
      json: path.endsWith('/messages')
        ? snapshot(stored)
        : { generation: 0, deleted: false, protocol: 1 }
    });
  });
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    runs++;
    const requestId = route.request().postDataJSON().requestContext.requestId;
    await response.promise;
    stored.push(
      { ...message('saved-user', 'user', input), requestId },
      { ...message('saved-answer', 'assistant', output), requestId }
    );

    return route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ type: 'text-delta', payload: { text: output } })}\n\ndata: {"type":"finish"}\n\n`
    });
  });

  await page.goto('/ai');
  try {
    await page.getByRole('button', { name: input, exact: true }).click();
    const conversation = page.locator('.ai-assistant__conversation');
    const status = conversation.getByRole('status');
    await expect(answer(page, input)).toHaveCount(1);
    await expect(status).toContainText('Загружаю историю');
    await expect(status.locator('.ai-assistant__thinking-dots')).toHaveText('•••');
    await expect(
      conversation.locator('.ai-assistant__message--user + [role="status"]')
    ).toBeVisible();
    expect(runs).toBe(0);

    history.resolve();
    await expect.poll(() => runs).toBe(1);
    await expect(answer(page, input)).toHaveCount(1);
    await expect(status).toContainText('Подготавливаю ответ');

    response.resolve();
    await expect(answer(page, output)).toBeVisible();
    await expect(answer(page, input)).toHaveCount(1);
    await expect(status).toHaveCount(0);
    await page.reload();
    await expect(answer(page, input)).toHaveCount(1, { timeout: 30_000 });
    await expect(answer(page, output)).toBeVisible();
    expect(runs).toBe(1);
  } finally {
    history.resolve();
    response.resolve();
  }
});

test('смешанная история сохраняет порядок после генерации и перезагрузки', async ({
  page
}): Promise<void> => {
  const id = `qa-mixed-history-${Date.now()}`;
  let generation = 0;
  let stored: ReturnType<typeof message>[] = [];

  await seed(page, id);
  await page.route('**/conversations/**', route =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/messages')
        ? { ...snapshot(stored), generation }
        : { generation, deleted: false, protocol: 1 }
    })
  );
  await page.route('**/api/agents/generalAgent/stream*', route => {
    const body = route.request().postDataJSON();
    const requestId = body.requestContext.requestId;
    stored = [
      { ...message('canonical-user', 'user', 'Новый вопрос'), requestId },
      {
        ...message('canonical-answer', 'assistant', 'Ответ из истории сервера'),
        requestId
      }
    ];

    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Ответ в потоке"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await page.goto(`/ai/${id}`);
  await expect(page.locator('.ai-assistant__editor [contenteditable=true]:visible')).toBeVisible({
    timeout: 30_000
  });
  await expect(page.locator('.ai-assistant__thinking')).toHaveCount(0);
  // Редактор может появиться до первой записи пустой истории с сервера.
  // Дожидаемся её завершения, иначе она перезапишет подготовленные сообщения.
  await expect
    .poll(
      () =>
        page.evaluate(async (sessionId): Promise<number | undefined> => {
          const path = '/src/services/useChatDb.ts';
          const {
            getChatHistorySnapshot
          }: typeof import('../src/services/useChatDb') = await import(path);

          return (await getChatHistorySnapshot(sessionId)).conversationProtocol;
        }, id),
      { timeout: 30_000 }
    )
    .toBe(1);

  await page.evaluate(async sessionId => {
    const path = '/src/services/useChatDb.ts';
    const { saveMessages } = await import(path);
    await saveMessages(
      sessionId,
      [
        { id: 'legacy-user', role: 'user', content: 'Старый вопрос' },
        {
          id: 'legacy-answer',
          role: 'assistant',
          content: 'Старый ответ',
          timestamp: 1
        }
      ],
      0,
      0
    );
  }, id);
  await page.reload();
  await expect(answer(page, 'Старый ответ')).toBeVisible({ timeout: 30_000 });
  const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
  await editor.locator('[contenteditable="true"]').fill('Новый вопрос');
  await editor.locator('.toolbar-button.right:visible').click();
  const texts = page.locator(
    '[data-testid^="AI-Assistant-Message-"][data-testid$="-MessageText"]'
  );
  const ordered = [
    'Старый вопрос',
    'Старый ответ',
    'Новый вопрос',
    'Ответ из истории сервера'
  ];
  await expect(texts).toHaveText(ordered, { timeout: 30_000 });
  await expect(texts.last()).toBeInViewport();

  await page.reload();
  await expect(texts).toHaveText(ordered, { timeout: 30_000 });
  await expect(texts.last()).toBeInViewport();

  generation = 1;
  stored = [message('new-generation', 'assistant', 'История нового поколения')];
  await page.reload();
  await expect(texts).toHaveText(['История нового поколения'], {
    timeout: 30_000
  });
});

test('неполный серверный ответ сохраняет запрос и показывает ошибку в разговоре', async ({
  page
}): Promise<void> => {
  const id = `qa-incomplete-request-${Date.now()}`;
  const input = 'Создай деталь, изделие и сборку. Мой комментарий.';
  let requestId: string | undefined;

  await seed(page, id);
  await page.route('**/conversations/**', route =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/messages')
        ? {
            ...snapshot([]),
            incompleteMessages: requestId
              ? [{ id: 'incomplete-answer', requestId }]
              : []
          }
        : { generation: 0, deleted: false, protocol: 1 }
    })
  );
  await page.route('**/api/agents/generalAgent/stream*', route => {
    requestId = route.request().postDataJSON().requestContext.requestId;

    return route.fulfill({
      status: 500,
      json: { error: 'QA provider failure' }
    });
  });
  await page.goto(`/ai/${id}`);
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
  await editor.locator('[contenteditable="true"]').fill(input);
  await editor.locator('.toolbar-button.right:visible').click();

  const bubbles = page.locator('.ai-assistant__message');
  await expect(bubbles.nth(0)).toContainText(input);
  await expect(bubbles.nth(1)).toContainText(
    'Не удалось получить итоговый ответ'
  );
  await expect(page.locator('.ai-assistant [role="alert"]')).toContainText(
    'При обработке запроса произошла ошибка'
  );

  await page.reload();
  await expect(bubbles).toHaveCount(2, { timeout: 30_000 });
  await expect(bubbles.nth(0)).toContainText(input);
  await expect(bubbles.nth(1)).toContainText(
    'Не удалось получить итоговый ответ'
  );
});

test('ошибки трёх запросов остаются после своих вопросов при обновлении истории и перезагрузке', async ({
  page
}) => {
  const id = `qa-failed-message-order-${Date.now()}`;
  await seed(page, id);
  const stored: ReturnType<typeof message>[] = [];
  let runs = 0;

  await page.route('**/users/me/access', route =>
    route.fulfill({
      json: {
        userId: 'local-ui-test-user',
        erpUserId: null,
        erpRoleId: null,
        access: { client: false, ai: true },
        effective: { client: false, ai: true }
      }
    })
  );
  await page.route('**/conversations/**', async route => {
    const path = new URL(route.request().url()).pathname;

    return route.fulfill({
      json: path.endsWith('/messages')
        ? snapshot(stored)
        : { generation: 0, deleted: false, protocol: 1 }
    });
  });
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    const body = route.request().postDataJSON();
    const input = body.messages.at(-1);

    expect(input.role).toBe('user');
    expect(typeof body.requestContext.requestId).toBe('string');
    const requestId = body.requestContext.requestId;

    // Повтор транспорта не создаёт второй вопрос с тем же ID запроса.
    if (!stored.some(item => item.requestId === requestId)) {
      stored.push({
        ...message(`saved-user-${runs}`, 'user', input.content),
        requestId
      });
      runs += 1;
    }

    return route.fulfill({
      status: 500,
      json: { error: 'QA provider failure' }
    });
  });
  await page.goto(`/ai/${id}`);
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
  const bubbles = page.locator('.ai-assistant__message');
  const questions = ['Первый вопрос', 'Второй вопрос', 'Третий вопрос'];

  for (const [index, question] of questions.entries()) {
    await editor.locator('[contenteditable="true"]').fill(question);
    await editor.locator('.toolbar-button.right:visible').click();
    await expect.poll(() => runs).toBe(index + 1);
    await expect(bubbles).toHaveCount((index + 1) * 2, { timeout: 15_000 });

    for (let position = 0; position <= index; position += 1) {
      await expect(bubbles.nth(position * 2)).toContainText(
        questions[position]
      );
      await expect(bubbles.nth(position * 2 + 1)).toContainText(
        'При обработке запроса произошла ошибка'
      );
    }
  }

  await page.reload();
  await expect(bubbles).toHaveCount(6, { timeout: 30_000 });

  for (const [index, question] of questions.entries()) {
    await expect(bubbles.nth(index * 2)).toContainText(question);
    await expect(bubbles.nth(index * 2 + 1)).toContainText(
      'При обработке запроса произошла ошибка'
    );
  }

  expect(runs).toBe(3);
});

for (const localProtocol of [0, 1] as const) {
  test(`переход истории сохраняет прежние сообщения и файлы при отказе второй страницы, старый протокол ${localProtocol}`, async ({
    page
  }) => {
    const id = `qa-history-transition-${localProtocol}-${Date.now()}`;
    await seed(page, id);
    let generation = 0,
      recover = false,
      failures = 0,
      runs = 0;
    const quote = { role: 'assistant', content: 'Сохранённая цитата' };
    await page.route('**/conversations/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/messages')) {
        if (
          generation === 1 &&
          url.searchParams.get('after') === '42' &&
          !recover
        ) {
          failures++;
          return route.fulfill({
            status: 503,
            json: {
              code: 'AI_CONVERSATION_UNAVAILABLE',
              userMessage: 'Не удалось загрузить следующую часть переписки.'
            }
          });
        }
        const secondPage = url.searchParams.get('after') === '42';
        return route.fulfill({
          json: {
            ...snapshot(
              secondPage
                ? [
                    message(
                      'new-answer',
                      'assistant',
                      'Полностью восстановленный ответ'
                    )
                  ]
                : [
                    {
                      ...message(
                        generation ? 'new-user' : 'old-user',
                        'user',
                        generation ? 'Новый вопрос' : 'Сохранённый вопрос'
                      ),
                      presentationVersion: 1,
                      replyTo: quote
                    },
                    {
                      ...message(
                        generation ? 'new-file' : 'old-answer',
                        'assistant',
                        generation ? 'Файл новой истории' : 'Сохранённый ответ'
                      ),
                      outputAttachments: [file]
                    }
                  ]
            ),
            generation,
            nextCursor: generation === 1 && !secondPage ? 42 : null
          }
        });
      }
      return route.fulfill({
        json: { generation, deleted: false, protocol: 1 }
      });
    });
    await page.route('**/api/agents/generalAgent/stream*', async route => {
      runs++;
      await route.fulfill({
        status: 500,
        body: 'Запрос не должен запускаться до загрузки истории'
      });
    });
    await page.goto(`/ai/${id}`);
    await expect(answer(page, 'Сохранённый ответ')).toBeVisible({
      timeout: 30_000
    });
    await expect(page.locator('#startup-shell')).toHaveCount(0, {
      timeout: 30_000
    });
    const readCache = () =>
      page.evaluate(
        sessionId =>
          new Promise<any>((resolve, reject) => {
            const request = indexedDB.open('chat-messages-db', 2);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const tx = db.transaction('messages', 'readonly');
              const entry = tx.objectStore('messages').get(sessionId);
              entry.onsuccess = () => resolve(entry.result);
              entry.onerror = () => reject(entry.error);
              tx.oncomplete = () => db.close();
            };
          }),
        id
      );
    await expect
      .poll(async () => (await readCache())?.messages?.length)
      .toBe(2);
    await page.evaluate(
      ({ sessionId, protocol }) =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.open('chat-messages-db', 2);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction('messages', 'readwrite');
            const store = tx.objectStore('messages');
            const entry = store.get(sessionId);
            entry.onsuccess = () =>
              store.put({ ...entry.result, conversationProtocol: protocol });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onabort = () => {
              db.close();
              reject(tx.error);
            };
          };
        }),
      { sessionId: id, protocol: localProtocol }
    );
    const before = await readCache();
    generation = 1;
    await page.reload();
    await expect.poll(() => failures, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(answer(page, 'Сохранённый ответ')).toBeVisible();
    await expect(page.getByText(file.name, { exact: true })).toBeVisible();
    await expect(page.locator('.message-reference-block')).toContainText(
      quote.content
    );
    expect(await readCache()).toEqual(before);
    const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
    await editor
      .locator('[contenteditable="true"]')
      .fill('Запрос при отказе истории');
    await editor.locator('.toolbar-button.right:visible').click();
    await expect.poll(() => failures).toBeGreaterThan(1);
    expect(runs).toBe(0);
    expect(await readCache()).toEqual(before);
    recover = true;
    await page.reload();
    await expect(answer(page, 'Полностью восстановленный ответ')).toBeVisible({
      timeout: 30_000
    });
    await expect(answer(page, 'Сохранённый ответ')).toHaveCount(0);
    await expect(page.getByText(file.name, { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await readCache())?.conversationGeneration)
      .toBe(1);
    expect((await readCache()).conversationProtocol).toBe(1);
    expect(runs).toBe(0);
  });
}

// Перед вставкой выделяем исходный текст через редактор. Прямая замена
// диапазона в DOM может совпасть с восстановлением курсора после фокуса.
const replaceQuestionText = async (
  page: Page,
  original: string,
  replacement: string
): Promise<void> => {
  const input = page.locator(
    '.ai-assistant__editor [contenteditable=true]:visible'
  );

  await expect(input).toHaveText(original);
  await input.click();
  await input.press('ControlOrMeta+a');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe(original);

  await page.keyboard.insertText(replacement);
  await expect(input).toHaveText(replacement);
};

test('цитата сохраняется после отправки, перезагрузки и редактирования обычного сообщения', async ({
  page
}, testInfo) => {
  const id = `qa-server-quote-${Date.now()}`;
  await seed(page, id);
  const quote = { role: 'assistant', content: 'Фрагмент для ответа' };
  let generation = 0,
    currentText = '',
    requestId = '',
    runs = 0;
  await page.route('**/conversations/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/messages/mutate')) {
      const body = route.request().postDataJSON();
      expect(body.text).toBe('Исправленный ответ с цитатой');
      expect(body.messagePresentation).toEqual({
        displayText: body.text,
        replyTo: quote
      });
      currentText = body.text;
      requestId = body.operationId;
      generation = 1;
      return route.fulfill({
        json: { generation, deleted: false, protocol: 1 }
      });
    }
    if (path.endsWith('/messages'))
      return route.fulfill({
        json: {
          ...snapshot([
            {
              ...message('quote-source', 'assistant', quote.content),
              requestId: 'source-request'
            },
            ...(currentText
              ? [
                  {
                    ...message('quoted-user', 'user', currentText),
                    requestId,
                    presentationVersion: 1,
                    replyTo: quote
                  }
                ]
              : [])
          ]),
          generation
        }
      });
    return route.fulfill({ json: { generation, deleted: false, protocol: 1 } });
  });
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    const body = route.request().postDataJSON();
    const expected = runs ? 'Исправленный ответ с цитатой' : 'Ответ с цитатой';
    expect(body.messages).toEqual([{ role: 'user', content: expected }]);
    expect(body.requestContext.messagePresentation).toEqual({
      displayText: expected,
      replyTo: quote
    });
    if (runs) expect(body.requestContext.requestId).toBe(requestId);
    currentText = expected;
    requestId = body.requestContext.requestId;
    runs++;
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Принято"}}\n\ndata: {"type":"finish"}\n\n'
    });
  });
  await page.goto(`/ai/${id}`);
  await expect(answer(page, quote.content)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  await page
    .locator('.ai-assistant__message--assistant')
    .click({ button: 'right' });
  await page.getByRole('button', { name: 'Ответить', exact: true }).click();
  const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
  await editor.locator('[contenteditable="true"]').fill('Ответ с цитатой');
  await editor.locator('.toolbar-button.right:visible').click();
  const reference = page.locator(
    '.ai-assistant__message--user .message-reference-block'
  );
  await expect(reference).toContainText(quote.content);
  await expect.poll(() => runs).toBe(1);
  await page.reload();
  await expect(reference).toContainText(quote.content, { timeout: 30_000 });
  await expect(answer(page, 'Ответ с цитатой')).not.toContainText(
    'Контекст ответа:'
  );
  await page.locator('.ai-assistant__message--user').click({ button: 'right' });
  await page
    .getByRole('button', { name: 'Редактировать', exact: true })
    .click();
  await replaceQuestionText(
    page,
    'Ответ с цитатой',
    'Исправленный ответ с цитатой'
  );
  await editor.locator('.toolbar-button.right:visible').click();
  await expect.poll(() => runs).toBe(2);
  await page.reload();
  await expect(answer(page, 'Исправленный ответ с цитатой')).toBeVisible({
    timeout: 30_000
  });
  await expect(reference).toHaveCount(1);
  await expect(reference).toContainText(quote.content);
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  await page.screenshot({
    path: testInfo.outputPath('server-message-quote.png'),
    fullPage: true
  });
});

for (const failSave of [false, true]) {
  test(`редактирование сохраняет запрос до запуска ИИ, отказ записи: ${failSave}`, async ({
    page
  }) => {
    const id = `qa-server-edit-${Date.now()}`;
    await seed(page, id);
    let generation = 0,
      requestId = '',
      writes = 0,
      runs = 0,
      answered = false;
    await page.route('**/conversations/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/messages/mutate')) {
        writes++;
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({
          generation: 0,
          action: 'edit',
          messageId: 'native-user',
          text: 'Исправленный вопрос',
          attachments: []
        });
        expect(runs).toBe(0);
        if (failSave)
          return route.fulfill({
            status: 503,
            json: {
              code: 'AI_HISTORY_MUTATION_INCOMPLETE',
              userMessage:
                'Исправление не сохранено. Прежний запрос остался в чате.'
            }
          });
        requestId = body.operationId;
        generation = 1;
        return route.fulfill({
          json: { generation, deleted: false, protocol: 1 }
        });
      }
      if (path.endsWith('/messages'))
        return route.fulfill({
          json: {
            ...snapshot(
              generation === 0
                ? [
                    message('native-user', 'user', 'Старый вопрос'),
                    message('native-answer', 'assistant', 'Прежний ответ')
                  ]
                : [
                    {
                      ...message('edited-user', 'user', 'Исправленный вопрос'),
                      requestId
                    },
                    ...(answered
                      ? [
                          {
                            ...message(
                              'edited-answer',
                              'assistant',
                              'Ответ на исправление'
                            ),
                            requestId
                          }
                        ]
                      : [])
                  ]
            ),
            generation
          }
        });
      return route.fulfill({
        json: { generation, deleted: false, protocol: 1 }
      });
    });
    await page.route('**/api/agents/generalAgent/stream*', async route => {
      const body = route.request().postDataJSON();
      expect(generation).toBe(1);
      expect(body.messages).toEqual([
        { role: 'user', content: 'Исправленный вопрос' }
      ]);
      expect(body.requestContext.requestId).toBe(requestId);
      expect(body.requestContext.conversationGeneration).toBe(1);
      runs++;
      answered = true;
      await route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"type":"text-delta","payload":{"text":"Ответ на исправление"}}\n\ndata: {"type":"finish"}\n\n'
      });
    });
    await page.goto(`/ai/${id}`);
    await expect(answer(page, 'Старый вопрос')).toBeVisible({
      timeout: 30_000
    });
    await expect(page.locator('#startup-shell')).toHaveCount(0, {
      timeout: 30_000
    });
    await page
      .locator('.ai-assistant__message--user')
      .click({ button: 'right' });
    await page
      .getByRole('button', { name: 'Редактировать', exact: true })
      .click();
    const editor = page.locator('.ai-assistant__editor:has([contenteditable])');
    await replaceQuestionText(page, 'Старый вопрос', 'Исправленный вопрос');
    await editor.locator('.toolbar-button.right:visible').click();
    await expect.poll(() => writes).toBe(1);
    if (failSave) {
      await expect(
        page.locator('.ai-assistant__conversation').getByRole('alert')
      ).toHaveText('Исправление не сохранено. Прежний запрос остался в чате.');
      await expect(answer(page, 'Старый вопрос')).toBeVisible();
      await expect(answer(page, 'Прежний ответ')).toBeVisible();
      expect(runs).toBe(0);
    } else {
      await expect(answer(page, 'Ответ на исправление')).toBeVisible();
      await expect(answer(page, 'Старый вопрос')).toHaveCount(0);
      await expect(answer(page, 'Прежний ответ')).toHaveCount(0);
      await page.reload();
      await expect(answer(page, 'Ответ на исправление')).toBeVisible({
        timeout: 30_000
      });
      await expect(answer(page, 'Исправленный вопрос')).toHaveCount(1);
      expect(runs).toBe(1);
    }
  });
}

for (const failFirstRead of [false, true]) {
  test(`удаление через сервер сохраняет оставшийся ответ и файл после reload, отказ чтения: ${failFirstRead}`, async ({
    page
  }) => {
    const id = `qa-server-delete-${Date.now()}`;
    await seed(page, id);
    let generation = 0,
      failedRead = false;
    const operations: unknown[] = [];
    await page.route('**/conversations/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/messages/mutate')) {
        const input = route.request().postDataJSON();
        expect(input).toMatchObject({
          generation: 0,
          action: 'delete',
          messageIds: ['native-user']
        });
        expect(input.operationId).toMatch(/^[a-f0-9-]{36}$/);
        expect(route.request().headers().authorization).toBe(
          'Bearer local-ui-test'
        );
        if (operations.length) expect(input).toEqual(operations[0]);
        operations.push(input);
        generation = 1;
        return route.fulfill({
          json: { generation, deleted: false, protocol: 1 }
        });
      }
      if (path.endsWith('/messages')) {
        if (generation === 1 && failFirstRead && !failedRead) {
          failedRead = true;
          return route.fulfill({
            status: 503,
            json: {
              code: 'AI_CONVERSATION_UNAVAILABLE',
              userMessage: 'Не удалось загрузить обновлённую переписку.'
            }
          });
        }
        return route.fulfill({
          json: {
            ...snapshot([
              ...(generation === 0
                ? [message('native-user', 'user', 'Удаляемый вопрос')]
                : []),
              {
                ...message(
                  generation === 0 ? 'native-answer' : 'copied-answer',
                  'assistant',
                  'Оставшийся ответ'
                ),
                outputAttachments: [file]
              }
            ]),
            generation
          }
        });
      }
      return route.fulfill({
        json: { generation, deleted: false, protocol: 1 }
      });
    });
    await page.goto(`/ai/${id}`);
    await expect(answer(page, 'Удаляемый вопрос')).toBeVisible({
      timeout: 30_000
    });
    await expect(page.locator('#startup-shell')).toHaveCount(0, {
      timeout: 30_000
    });
    const remove = async () => {
      await page
        .locator('.ai-assistant__message--user')
        .click({ button: 'right' });
      await page.getByRole('button', { name: 'Удалить', exact: true }).click();
      await expect(
        page.getByText('Удалить выбранные сообщения из истории AI-чата?', {
          exact: true
        })
      ).toBeVisible();
      await page.getByRole('button', { name: 'Да', exact: true }).click();
    };
    await remove();
    if (failFirstRead) {
      await expect.poll(() => failedRead).toBe(true);
      await expect(
        page.getByText('Не удалось загрузить обновлённую переписку.', {
          exact: true
        })
      ).toBeVisible();
      await expect(answer(page, 'Удаляемый вопрос')).toBeVisible();
      await expect(answer(page, 'Оставшийся ответ')).toBeVisible();
      await remove();
    }
    await expect(answer(page, 'Удаляемый вопрос')).toHaveCount(0);
    await expect(answer(page, 'Оставшийся ответ')).toBeVisible();
    await expect(page.getByText(file.name, { exact: true })).toBeVisible();
    await page.reload();
    await expect(answer(page, 'Оставшийся ответ')).toBeVisible({
      timeout: 30_000
    });
    await expect(answer(page, 'Удаляемый вопрос')).toHaveCount(0);
    await expect(page.getByText(file.name, { exact: true })).toBeVisible();
    expect(operations.length).toBe(failFirstRead ? 2 : 1);
  });
}

test('пустой браузер и перезагрузка восстанавливают обычное сообщение с файлом и шагами', async ({
  page
}) => {
  const id = `qa-server-history-${Date.now()}`;
  await seed(page, id);
  const task = {
    id: 'task',
    requestId: 'original-request',
    title: 'Проверка',
    revision: 1,
    version: 1,
    digest: 'a'.repeat(64),
    approved: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completed: 1,
    status: 'completed',
    steps: [
      {
        key: 'verify',
        title: 'Проверить сохранённую деталь',
        status: 'completed',
        dependencies: [],
        details: { toolName: 'qa_read', input: {} }
      }
    ]
  };
  const data = snapshot(
    [
      message('server-user', 'user', 'Исходный вопрос'),
      {
        ...message('server-answer', 'assistant', 'Восстановленный ответ'),
        outputAttachments: [file]
      }
    ],
    [task]
  );
  let reads = 0;
  await page.route('**/conversations/**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/messages')) {
      reads++;
      return route.fulfill({ json: data });
    }
    return route.fulfill({
      json: { generation: 0, deleted: false, protocol: 1 }
    });
  });
  await page.goto(`/ai/${id}`);
  await expect(answer(page, 'Восстановленный ответ')).toBeVisible({
    timeout: 30_000
  });
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  await expect(
    page.getByText('Проверить сохранённую деталь', { exact: true })
  ).toBeVisible();
  const before = reads;
  await page.reload();
  await expect(answer(page, 'Восстановленный ответ')).toBeVisible({
    timeout: 30_000
  });
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  await expect(
    page.getByText('Проверить сохранённую деталь', { exact: true })
  ).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(answer(page, 'Восстановленный ответ')).toHaveCount(1);
});

test('восстановленное подтверждение продолжает исходный запрос, старое решение после reload не возвращается', async ({
  page
}) => {
  const id = `qa-server-approval-${Date.now()}`;
  await seed(page, id);
  const approval = {
    runId: 'saved-run',
    toolCallId: 'saved-call',
    toolName: 'qa_write',
    args: { title: 'Деталь' }
  };
  let accepted = false;
  await page.route('**/conversations/**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/messages'))
      return route.fulfill({
        json: snapshot([
          message('native-input', 'user', 'Создай деталь'),
          {
            ...message(
              'native-approval',
              'assistant',
              accepted ? 'Деталь создана' : ''
            ),
            pendingToolApprovals: accepted ? [] : [approval]
          }
        ])
      });
    return route.fulfill({
      json: { generation: 0, deleted: false, protocol: 1 }
    });
  });
  let calls = 0;
  await page.route(
    '**/api/agents/generalAgent/approve-tool-call',
    async route => {
      calls++;
      const body = route.request().postDataJSON();
      expect(body.runId).toBe(approval.runId);
      expect(body.requestContext.requestId).toBe('original-request');
      accepted = true;
      await route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"type":"text-delta","payload":{"text":"Деталь создана"}}\n\ndata: {"type":"finish"}\n\n'
      });
    }
  );
  await page.goto(`/ai/${id}`);
  await expect(
    page.getByRole('button', { name: 'Подтвердить', exact: true })
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(answer(page, 'Деталь создана')).toBeVisible();
  await page.reload();
  await expect(answer(page, 'Деталь создана')).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole('button', { name: 'Подтвердить', exact: true })
  ).toHaveCount(0);
  expect(calls).toBe(1);
});

test('закрепление и открепление сохраняются через сервер и переживают перезагрузку', async ({
  page
}, testInfo) => {
  const id = `qa-server-pin-${Date.now()}`;
  await seed(page, id);
  let pinned = false,
    pinVersion = 0,
    writes = 0;
  await page.route('**/conversations/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/messages/pin')) {
      const input = route.request().postDataJSON();
      expect(input).toEqual({
        generation: 0,
        id: 'native-answer',
        pinned: !pinned,
        expectedVersion: pinVersion
      });
      expect(route.request().headers().authorization).toBe(
        'Bearer local-ui-test'
      );
      pinned = input.pinned;
      pinVersion++;
      writes++;
      return route.fulfill({
        json: { id: 'native-answer', pinned, pinVersion }
      });
    }
    if (path.endsWith('/messages'))
      return route.fulfill({
        json: snapshot([
          {
            ...message('native-answer', 'assistant', 'Важный ответ'),
            pinned,
            pinVersion
          }
        ])
      });
    return route.fulfill({
      json: { generation: 0, deleted: false, protocol: 1 }
    });
  });
  await page.goto(`/ai/${id}`);
  await expect(answer(page, 'Важный ответ')).toBeVisible({ timeout: 30_000 });
  await page
    .locator('.ai-assistant__message--assistant')
    .click({ button: 'right' });
  await page.getByRole('button', { name: 'Закрепить', exact: true }).click();
  const panel = page.getByTestId('AI-Assistant-PinnedMessage');
  await expect(panel).toContainText('Важный ответ');
  await page.reload();
  await expect(panel).toContainText('Важный ответ', { timeout: 30_000 });
  await expect(page.locator('#startup-shell')).toHaveCount(0, {
    timeout: 30_000
  });
  await page.screenshot({
    path: testInfo.outputPath('server-pinned-message.png'),
    fullPage: true
  });
  await page
    .locator('.ai-assistant__message--assistant')
    .click({ button: 'right' });
  await page.getByRole('button', { name: 'Открепить', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.reload();
  await expect(answer(page, 'Важный ответ')).toBeVisible({ timeout: 30_000 });
  await expect(panel).toHaveCount(0);
  expect(writes).toBe(2);
});
