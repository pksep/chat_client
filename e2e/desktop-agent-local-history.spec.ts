import { expect, mockAiHistory, test } from './fixtures/ai-history';
import { desktopApi, openDesktopAi } from './fixtures/desktop-ai';

test('История агента восстанавливается на своём ПК и отсутствует на втором ПК сотрудника', async ({
  page, browser, baseURL, isMobile
}) => {
  test.skip(isMobile, 'Настольный агент');
  const question = 'Какой отчёт открыт на первом компьютере?';
  const answer = 'Отчёт первого компьютера';
  let thread = '';
  const historyRequests: string[] = [];
  page.on('request', request => {
    if (/\/(?:agent-history|conversations)\/[^/?]+/.test(new URL(request.url()).pathname))
      historyRequests.push(request.url());
  });
  await page.route('**/desktop-workspace/stream', route => {
    const input = route.request().postDataJSON();
    thread = input.requestContext.threadId;
    expect(input.messages.at(-1)).toMatchObject({ role: 'user', content: question });
    return route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ type: 'text-delta', payload: { text: answer } })}\n\ndata: {"type":"finish"}\n\n`
    });
  });
  await openDesktopAi(page);
  await page.getByRole('tab', { name: 'Агенты', exact: true }).click();
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  const folder = page.getByRole('button', { name: 'Сменить папку проекта' });
  await expect(folder).toHaveText('Example');
  await expect(folder).toBeEnabled();
  const assistant = page.getByTestId('AI-Assistant');
  await assistant.getByRole('textbox').fill(question);
  await assistant.locator('.chat__input .toolbar-button.right:visible').click();
  await expect(assistant.getByText(answer, { exact: true })).toBeVisible();
  expect(thread).toBeTruthy();
  await page.evaluate(id => {
    const key = 'sep:chat:ai-assistant:v1';
    const state = JSON.parse(localStorage.getItem(key)!);
    state.sessions.find((entry: { id: string }) => entry.id === id).description = '';
    localStorage.setItem(key, JSON.stringify(state));
  }, thread);
  await page.goto('/ai?organization=' + encodeURIComponent(desktopApi));
  await page.getByRole('tab', { name: 'Агенты', exact: true }).click();
  const row = page.locator('.ai-menu-panel__row-main').filter({ hasText: 'Example' });
  await expect(row.locator('small')).toHaveText(answer);
  await expect(assistant.getByText(answer, { exact: true })).toHaveCount(0);
  await row.click();
  await page.getByRole('button', { name: 'Сменить папку проекта' }).click();
  await expect(page.getByRole('button', { name: 'Сменить папку проекта' })).toHaveText('Other');
  await page.goto('/ai/' + thread + '?organization=' + encodeURIComponent(desktopApi));
  await expect(assistant.getByText(answer, { exact: true })).toBeVisible();
  await expect(assistant.getByText(question, { exact: true })).toBeVisible();
  expect(historyRequests).toEqual([]);

  const secondPc = await browser.newContext({ baseURL });
  try {
    const other = await secondPc.newPage();
    await mockAiHistory(other);
    // Старый сервер может ещё возвращать запись агента в общем каталоге.
    await other.route('**/conversations', route => route.fulfill({ json: {
      ownerId: 'local-ui-test-user', organizationId: 'qa', next: null,
      items: [{ threadId: thread, kind: 'agent', title: 'Example', updatedAt: 1, deleted: false, muted: false }]
    } }));
    await openDesktopAi(other);
    await other.getByRole('tab', { name: 'Агенты', exact: true }).click();
    await expect(other.getByRole('button', { name: 'Выбрать папку проекта' })).toBeVisible();
    await expect(other.locator('.ai-menu-panel__row-main', { hasText: 'Example' })).toHaveCount(0);
    await expect(other.getByText(answer, { exact: true })).toHaveCount(0);
  } finally {
    await secondPc.close();
  }
});

test('Список агентов сохраняет подпись очищенного чата при получении прежнего снимка', async ({ page, isMobile }): Promise<void> => {
  test.skip(isMobile, 'Настольный агент');
  const thread = 'legacy-local-agent';
  const ownerId = 'local-ui-test-user';

  await page.addInitScript(({ thread, ownerId, api }): void => {
    localStorage.setItem('sep:chat:ai-assistant:v1', JSON.stringify({
      sessions: [{ id: thread, title: 'Архив', kind: 'agent', agentOwnerId: ownerId,
        historyScope: JSON.stringify([api, ownerId]), messages: [], time: '', description: '' }]
    }));
  }, { thread, ownerId, api: desktopApi });
  await openDesktopAi(page);
  await page.evaluate(async ({ thread, ownerId }): Promise<void> => {
    const { saveMessages } = await import('/src/services/useChatDb.ts');
    const { desktopAgentStorageKey } = await import('/src/composables/useDesktopAgentChats.ts');
    await saveMessages(desktopAgentStorageKey(thread, ownerId), [
      { role: 'assistant', content: 'Прежний ответ', timestamp: 1 }
    ]);
  }, { thread, ownerId });
  await page.getByRole('tab', { name: 'Агенты', exact: true }).click();
  const row = page.locator('.ai-menu-panel__row-main').filter({ hasText: 'Архив' });
  await expect(row.locator('small')).toHaveText('Прежний ответ');

  await page.evaluate(async (thread): Promise<void> => {
    const { useAiAssistant } = await import('/src/composables/useAiAssistant.ts');
    const assistant = useAiAssistant();
    const session = assistant.sessions.value.find(item => item.id === thread);
    if (!session) throw new Error('Локальный чат отсутствует в списке');

    // В памяти уже виден результат очистки, а запрос ещё получает прежнюю запись из IndexedDB.
    const preview = assistant.refreshAgentPreviews();
    session.messages = [];
    session.description = 'Новый чат';
    await preview;
  }, thread);
  await expect(row.locator('small')).toHaveText('Новый чат');
});
