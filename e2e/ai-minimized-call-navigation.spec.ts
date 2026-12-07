import { expect, test } from './fixtures/ai-history';

test.use({ dismissDesktopInstall: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const organizationUrl = 'http://127.0.0.1:65530';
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
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => new Promise<MediaStream>(() => undefined)
      }
    });
  });
});

test('показывает обычный чат при свёрнутом голосовом разговоре с ИИ', async ({
  page
}, testInfo) => {
  await page.route('**/api/agents/generalAgent/stream*', route =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Готово"}}\n\ndata: {"type":"finish"}\n\n'
    })
  );
  await page.route('**/conversations/*/info*', route =>
    route.fulfill({
      json: {
        threadId: new URL(route.request().url()).pathname.split('/').at(-2),
        title: 'Разговор с ИИ',
        ownerId: 'local-ui-test-user',
        organizationId: 'company',
        generation: 0,
        deleted: false,
        muted: false
      }
    })
  );
  await page.goto('/ai?agentPreview=1');

  if (testInfo.project.name === 'chromium-mobile') {
    const stayInBrowserButton = page.getByRole('button', {
      name: 'Остаться в браузере'
    });
    await expect(stayInBrowserButton).toBeVisible({ timeout: 30_000 });
    await stayInBrowserButton.click();
  }

  const assistant = page.getByTestId('AI-Assistant');
  await expect(assistant).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('tab', { name: 'Агенты' })).toHaveCount(0);
  await expect(
    page.getByTestId('ChatContainer-ChatContainer-Header-Header-CallIcon')
  ).toHaveCount(0);
  const composer = assistant.locator('.ai-assistant__editor:visible');
  await composer.locator('.ProseMirror').fill('Начать разговор');
  await composer.locator('.toolbar-button.right:visible').click();
  await expect(assistant.locator('.ai-assistant__answer')).toContainText(
    'Готово'
  );
  await page.getByRole('button', { name: 'Информация об ИИ-чате' }).click();
  await page.getByRole('button', { name: 'Звонок', exact: true }).click();
  const voiceDialog = page.getByRole('dialog', { name: 'Голосовой режим' });
  await expect(voiceDialog).toBeVisible();
  await voiceDialog
    .getByRole('button', { name: 'Свернуть разговор' })
    .click();
  await expect(voiceDialog).toBeHidden();
  await expect(page.locator('.chat__header-active-call')).toBeVisible();

  await page.evaluate(() => {
    window.history.pushState({}, '', '/dialogs/ordinary-topic');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

  await expect(page.locator('.chat--ai-route')).toHaveCount(0);
  await expect(page.locator('.ai-assistant')).toBeHidden();
  await expect(
    page.locator('[data-testid$="-MessageList-UserMessagesWrapper"]')
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.locator('[data-testid$="-MessageList-ContentEditor"]')
  ).toBeVisible();
  await expect(
    page.locator('.ai-assistant__permission-control:visible')
  ).toHaveCount(0);

  await page.locator('.chat__header-active-call').click();
  await expect(voiceDialog).toBeVisible();
  await voiceDialog
    .getByRole('button', { name: 'Закрыть голосовой режим' })
    .click();
});
