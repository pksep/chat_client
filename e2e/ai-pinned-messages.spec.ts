import { expect, test, type Locator, type Page } from './fixtures/ai-history';

const SESSION_ID = 'ai-pinned-messages';
const HEADER_TEST_ID = 'ChatContainer-ChatContainer-Header-Header';
const LONG_PINNED_MESSAGE = `Первое важное сообщение ${'с длинным текстом '.repeat(30)}`;

test.use({ dismissDesktopInstall: true });

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.route('**/chat-folders', route => route.fulfill({ json: [] }));

  await page.addInitScript(sessionId => {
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
            id: sessionId,
            historyScope: JSON.stringify([organizationUrl, 'local-ui-test-user']),
            title: 'Проверка закреплённых сообщений',
            description: 'Тест',
            time: '10:00',
            messages: []
          }
        ],
        tasks: [],
        permissionMode: 'ask'
      })
    );
  }, SESSION_ID);
});

const sendMessage = async (page: Page, text: string, expectedCount: number): Promise<void> => {
  const editor = page.locator('.ai-assistant__composer');
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.locator('[contenteditable="true"]').fill(text);
  await editor.locator('.toolbar-button.right:visible').click();
  await expect(page.locator('[data-message-id]')).toHaveCount(expectedCount);
};

const pinMessage = async (page: Page, message: Locator): Promise<void> => {
  await message.click({ button: 'right' });
  const pinButton = page.getByRole('button', {
    name: 'Закрепить',
    exact: true
  });
  await expect(pinButton).toBeVisible();
  await pinButton.click();
};

const confirmUnpin = async (page: Page): Promise<void> => {
  await expect(
    page.getByText('Открепить сообщение', { exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Да', exact: true }).click();
};

test('показывает закреп и позволяет переходить между закреплёнными AI-сообщениями', async ({
  page
}, testInfo) => {
  let responseNumber = 0;
  await page.route('**/api/agents/generalAgent/stream*', async route => {
    responseNumber += 1;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: [
        {
          type: 'text-delta',
          payload: { text: `Ответ ${responseNumber}` }
        },
        { type: 'finish' }
      ]
        .map(event => `data: ${JSON.stringify(event)}\n\n`)
        .join('')
    });
  });

  await page.goto(`/ai/${SESSION_ID}`);
  await sendMessage(page, LONG_PINNED_MESSAGE, 2);
  await sendMessage(page, 'Второе обычное сообщение', 4);
  await sendMessage(page, 'Третье важное сообщение', 6);

  const userMessages = page.locator('.ai-assistant__message--user');
  const firstMessage = userMessages.nth(0);
  const thirdMessage = userMessages.nth(2);
  const pinnedPanel = page.getByTestId('AI-Assistant-PinnedMessage');

  await expect(firstMessage.locator('.message-content__html')).toHaveCSS(
    'font-size',
    '14px'
  );
  const lineHeight = await firstMessage.locator('.message-content__html').evaluate(element => {
    const text = document.createRange();
    text.selectNodeContents(element);
    const rows = [...new Set(Array.from(text.getClientRects(), rect => rect.top))];

    return Math.round(rows[1] - rows[0]);
  });

  expect(lineHeight).toBe(17);

  await pinMessage(page, firstMessage);
  await expect(pinnedPanel).toContainText('Первое важное сообщение');
  const pinnedPreview = pinnedPanel.locator('.chat__input__action__blog p');
  await expect
    .poll(async () =>
      pinnedPreview.evaluate(element => ({
        isTruncated: element.scrollWidth > element.clientWidth,
        staysWithinAssistant:
          element.closest('.pinned-messages')!.getBoundingClientRect().right <=
          element.closest('.ai-assistant')!.getBoundingClientRect().right
      }))
    )
    .toEqual({ isTruncated: true, staysWithinAssistant: true });
  await expect(pinnedPanel.locator('.chat__input__action__blog')).toHaveCSS(
    'overflow',
    'visible'
  );
  await expect(firstMessage.locator('[data-testid$="-PinIcon"]')).toBeVisible();

  await pinMessage(page, thirdMessage);
  await expect(pinnedPanel).toContainText('Третье важное сообщение');
  await expect(thirdMessage.locator('[data-testid$="-PinIcon"]')).toBeVisible();

  await pinnedPanel.click();
  await expect(thirdMessage).toHaveClass(/highlighted/);
  await expect(pinnedPanel).toContainText('Первое важное сообщение');

  await pinnedPanel.click();
  await expect(firstMessage).toHaveClass(/highlighted/);
  await expect(pinnedPanel).toContainText('Третье важное сообщение');

  const isMobile = testInfo.project.name === 'chromium-mobile';
  if (isMobile) {
    await page.getByTestId(`${HEADER_TEST_ID}-PopoverIcon`).click();
    await page.getByRole('button', { name: 'Поиск в чате' }).click();
  } else {
    await page.getByTestId(`${HEADER_TEST_ID}-SearchIcon`).click();
  }

  const searchInputTestId = isMobile ? 'MobileSearchInput' : 'SearchInput';
  await expect
    .poll(async () => {
      const header = await page.locator('.chat__header-wrapper').boundingBox();
      const pinned = await pinnedPanel.boundingBox();
      return Math.round(pinned!.y - header!.y - header!.height);
    })
    .toBe(0);
  const searchCountTestId = isMobile ? 'MobileSearchCount' : 'SearchCount';
  const searchPreviousTestId = isMobile ? 'MobileSearchPrev' : 'SearchPrev';
  await page
    .getByTestId(`${HEADER_TEST_ID}-${searchInputTestId}`)
    .locator('input')
    .fill('важное');
  await expect(
    page.getByTestId(`${HEADER_TEST_ID}-${searchCountTestId}`)
  ).toHaveText('1 из 2');
  await page.getByTestId(`${HEADER_TEST_ID}-${searchPreviousTestId}`).click();
  await expect(firstMessage).toHaveClass(/highlighted/);

  await page.getByTestId('AI-Assistant-PinnedMessage-CloseButton').click();
  await confirmUnpin(page);
  await expect(pinnedPanel).toContainText('Первое важное сообщение');
  await expect(thirdMessage.locator('[data-testid$="-PinIcon"]')).toHaveCount(
    0
  );

  await page.reload();
  await expect(pinnedPanel).toContainText('Первое важное сообщение', {
    timeout: 30_000
  });
  await expect(
    page
      .locator('.ai-assistant__message--user')
      .nth(0)
      .locator('[data-testid$="-PinIcon"]')
  ).toBeVisible();

  await page.getByTestId('AI-Assistant-PinnedMessage-CloseButton').click();
  await confirmUnpin(page);
  await expect(pinnedPanel).toHaveCount(0);
});
