import { expect, test } from './fixtures/ai-history';

test('На другом устройстве сотрудник видит чаты и историю агента без доступа к рабочей папке', async ({ page }) => {
  const api = 'http://127.0.0.1:65530';
  const ai = 'http://127.0.0.1:4111';
  const ownerId = 'history-owner';
  await page.route(api + '/config', route => route.fulfill({
    contentType: 'text/plain', body: 'VITE_CHAT_API_DOMAIN=' + api + '\nVITE_MASTRA_URL=' + ai
  }));
  await page.route('**/conversations', route => route.fulfill({ json: {
    ownerId, organizationId: 'company', next: null, items: [
      { kind: 'chat', threadId: 'c', title: 'Поставка втулок', updatedAt: 1, muted: false, deleted: false },
      { kind: 'agent', threadId: 'a', title: 'Чертежи втулок', updatedAt: 2, muted: false, deleted: false }
    ]
  } }));
  await page.route('**/agent-history/a', route => route.fulfill({ json: {
    revision: 3, messages: [
      { id: 'm', timestamp: 100, role: 'assistant', content: 'Чертёж проверен', receivedTokens: 71, fileNames: ['втулка.dwg'] },
      { id: 'forward', timestamp: 200, role: 'user', content: 'Посмотри эту деталь', replyTo: {
        role: 'assistant', content: 'втулка.dwg', forwardTitle: 'Переслано от СЭПи',
        source: { type: 'ai', threadId: 'a', messageId: 'm' }
      } },
      { id: 'peer-forward', timestamp: 300, role: 'user', content: 'Фото от коллеги', replyTo: {
        role: 'user', content: 'деталь.png', forwardTitle: 'Переслано от Иванова',
        source: { type: 'topic', threadId: 'shop', messageId: 'photo-42' }
      } }
    ]
  } }));
  await page.addInitScript(({ api, ai, ownerId }): void => {
    localStorage.setItem('chat_runtime_organizations', JSON.stringify([{ url: api, config: {
      CHAT_API_DOMAIN: api, CHAT_MASTRA_URL: ai, CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530'
    } }]));
    localStorage.setItem('chat_runtime_last_organization', api);
    localStorage.setItem('chat_auth_session', JSON.stringify({ token: 'test-token', user: { id: ownerId, name: 'Тест' } }));
    sessionStorage.setItem('menu-collapse', 'false');
  }, { api, ai, ownerId });

  await page.goto('/ai?organization=' + encodeURIComponent(api), { waitUntil: 'domcontentloaded' });
  await page.addLocatorHandler(page.getByRole('button', { name: 'Закрыть окно установки' }), async button => {
    await button.click();
  });
  const menu = page.getByTestId('AI-MenuPanel');
  await page.getByRole('navigation').getByRole('button', { name: 'ИИ', exact: true }).click();
  await expect(menu.getByText('Поставка втулок', { exact: true })).toBeVisible({ timeout: 45_000 });
  await menu.getByRole('tab', { name: 'Агенты', exact: true }).click();
  await menu.getByText('Чертежи втулок', { exact: true }).click();
  const assistant = page.getByTestId('AI-Assistant');
  await expect(assistant.getByText('Чертёж проверен', { exact: true })).toBeVisible();
  await expect(assistant.locator('[data-message-id="m"]').getByText('втулка.dwg', { exact: true })).toBeVisible();
  await expect(assistant.locator('[contenteditable=true]:visible')).toHaveCount(0);
  await page.reload();
  await assistant.getByRole('button', { name: /Переслано от СЭПи/ }).click();
  await expect(assistant.locator('[data-message-id="m"]')).toHaveClass(/highlighted/);
  const topic = { id: 'shop', type: 'GROUP', title: 'Цех', settings: [], members: [] };
  await page.route('**/topics/shop', route => route.fulfill({ json: topic }));
  await page.route('**/messages/photo-42/around', route => route.fulfill({ json: [
    { id: 'photo-42', topicId: 'shop', senderUserId: ownerId, text: '', createdAt: new Date(100).toISOString(), media: [] }
  ] }));
  const original = page.waitForRequest('**/messages/photo-42/around');
  await assistant.getByRole('button', { name: /Переслано от Иванова/ }).click();
  await original;
  await expect(page).toHaveURL(/\/group[s]?\/shop/);
});
