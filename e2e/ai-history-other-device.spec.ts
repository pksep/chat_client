import { expect, test } from './fixtures/ai-history';

test('На другом устройстве видны обычные чаты с пересылками, история агента остаётся на его ПК', async ({ page }, testInfo): Promise<void> => {
  const api = 'http://127.0.0.1:65530';
  const ai = 'http://127.0.0.1:4111';
  const ownerId = 'history-owner';
  await page.route(api + '/config', route => route.fulfill({
    contentType: 'text/plain', body: 'VITE_CHAT_API_DOMAIN=' + api + '\nVITE_MASTRA_URL=' + ai
  }));
  let releaseDirectory!: () => void;
  const directoryReady = new Promise<void>(resolve => {
    releaseDirectory = resolve;
  });
  await page.route('**/conversations', async route => {
    await directoryReady;
    await route.fulfill({ json: {
      ownerId, organizationId: 'company', next: null, items: [
        { kind: 'chat', threadId: 'c', title: 'Поставка втулок', updatedAt: 1, muted: false, deleted: false },
        { kind: 'chat', threadId: 'd', title: 'Неоткрытый чат', preview: { text: 'Отчёт согласован', timestamp: 3 }, updatedAt: 3, muted: false, deleted: false },
        { kind: 'agent', threadId: 'a', title: 'Чертежи втулок', updatedAt: 2, muted: false, deleted: false }
      ]
    } });
  });
  const archiveRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/agent-history/')) archiveRequests.push(request.url());
  });
  await page.route('**/conversations/c', route => route.fulfill({ json: { generation: 0, deleted: false, protocol: 1 } }));
  await page.route('**/conversations/c/messages?*', route => route.fulfill({ json: {
    protocol: 1, generation: 0, tasks: [], incompleteMessages: [], nextCursor: null,
    messages: [
      { id: 'm', timestamp: 100, role: 'assistant', content: 'Чертёж проверен' },
      { id: 'forward', timestamp: 200, role: 'user', content: 'Посмотри эту деталь', presentationVersion: 1, replyTo: {
        role: 'assistant', content: 'втулка.dwg', forwardTitle: 'Переслано от СЭПи',
        source: { type: 'ai', threadId: 'c', messageId: 'm' }
      } },
      { id: 'peer-forward', timestamp: 300, role: 'user', content: 'Фото от коллеги', presentationVersion: 1, replyTo: {
        role: 'user', content: 'деталь.png', forwardTitle: 'Переслано от Иванова',
        source: { type: 'topic', threadId: 'shop', messageId: 'photo-42' }
      } }
    ].map(message => ({ ...message, requestId: message.id, attachments: [], outputAttachments: [], pendingToolApprovals: [] }))
  } }));
  await page.addInitScript(({ api, ai, ownerId }): void => {
    localStorage.setItem('chat_runtime_organizations', JSON.stringify([{ url: api, config: {
      CHAT_API_DOMAIN: api, CHAT_MASTRA_URL: ai, CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530'
    } }]));
    localStorage.setItem('chat_runtime_last_organization', api);
    localStorage.setItem('chat_auth_session', JSON.stringify({ token: 'test-token', user: { id: ownerId, name: 'Тест' } }));
    if (!localStorage.getItem('sep:chat:ai-assistant:v1')) {
      localStorage.setItem('sep:chat:ai-assistant:v1', JSON.stringify({
        sessions: [{ id: 'a', title: 'Чертежи втулок', kind: 'agent', remoteAgent: true,
          agentOwnerId: ownerId, historyScope: JSON.stringify([api, ownerId]) }]
      }));
    }
    sessionStorage.setItem('menu-collapse', 'false');
  }, { api, ai, ownerId });

  const readingDirectory = page.waitForRequest('**/conversations');
  await page.goto('/ai/c?organization=' + encodeURIComponent(api), { waitUntil: 'domcontentloaded' });
  const assistant = page.getByTestId('AI-Assistant');
  try {
    await readingDirectory;
    await expect(assistant).toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveURL(/\/ai\/c\?/);
  } finally {
    releaseDirectory();
  }
  await page.addLocatorHandler(page.getByRole('button', { name: 'Закрыть окно установки' }), async button => {
    await button.click();
  });
  await expect(assistant.getByText('Чертёж проверен', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/ai\/c\?/);

  if (testInfo.project.use.isMobile) {
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
  }

  const menu = page.getByTestId('AI-MenuPanel').filter({ visible: true });
  await expect(menu.locator('.ai-menu-panel__row-main').filter({ hasText: 'Неоткрытый чат' }).locator('small')).toHaveText('Отчёт согласован');
  await expect(menu.getByText('Поставка втулок', { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(menu.getByRole('tab', { name: 'Агенты', exact: true })).toHaveCount(0);
  await expect(menu.getByText('Чертежи втулок', { exact: true })).toHaveCount(0);
  await menu.getByText('Поставка втулок', { exact: true }).click();
  await expect(assistant.getByText('Чертёж проверен', { exact: true })).toBeVisible();
  await page.reload();
  await assistant.getByRole('button', { name: /Переслано от СЭПи/ }).click();
  await expect(assistant.locator('[data-message-id]').filter({ hasText: 'Чертёж проверен' })).toHaveClass(/highlighted/);
  const topic = { id: 'shop', type: 'GROUP', title: 'Цех', settings: [], members: [] };
  await page.route('**/topics/shop', route => route.fulfill({ json: topic }));
  await page.route('**/messages/photo-42/around', route => route.fulfill({ json: [
    { id: 'photo-42', topicId: 'shop', senderUserId: ownerId, text: '', createdAt: new Date(100).toISOString(), media: [] }
  ] }));
  const original = page.waitForRequest('**/messages/photo-42/around');
  await assistant.getByRole('button', { name: /Переслано от Иванова/ }).click();
  await original;
  await expect(page).toHaveURL(/\/group[s]?\/shop/);
  expect(archiveRequests).toEqual([]);
});
