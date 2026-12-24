import { expect, test, type Page } from '@playwright/test';
import { createAndroidPerformanceServer } from './fixtures/android-performance-server';

const continueInBrowser = async (page: Page, project: string) => {
  if (project === 'chromium-desktop') {
    await page
      .getByRole('button', { name: 'Продолжить в браузере' })
      .click({ timeout: 30_000 });
  }
};

const countInvitePreviewRequests = (
  fixture: Awaited<ReturnType<typeof createAndroidPerformanceServer>>
) =>
  fixture.requests.filter(request =>
    request.path.startsWith('/api/calls/invite-preview?')
  ).length;

test('обрабатывает приглашение на звонок сразу после авторизации', async ({
  page
}, testInfo) => {
  test.setTimeout(60_000);
  const fixture = await createAndroidPerformanceServer({
    port: 5330 + testInfo.parallelIndex,
    topicCount: 1,
    messagesPerTopic: 2,
    userCount: 2
  });
  try {
    await page.route(
      `${fixture.origin}/api/auth/credentials-login`,
      async route => {
        await route.fulfill({
          json: {
            token: 'call-invite-auth-token',
            user: fixture.user
          }
        });
      }
    );

    await page.goto(
      '/?callRoom=post-auth-room&callInvite=post-auth-signed-invite'
    );
    await continueInBrowser(page, testInfo.project.name);
    await page.getByPlaceholder('Введите ссылку').fill(fixture.origin);
    await page.getByPlaceholder('Введите ссылку').press('Enter');

    await page.getByPlaceholder('Введите логин').fill('invite-user');
    await page.getByPlaceholder('Введите пароль').fill('invite-password');
    await page.getByPlaceholder('Введите пароль').press('Enter');

    await expect(page.getByTestId('AuthorizationScreen')).toBeHidden();
    await expect
      .poll(() => countInvitePreviewRequests(fixture), { timeout: 30_000 })
      .toBe(1);
  } finally {
    await fixture.close();
  }
});

test('обрабатывает приглашение сразу для авторизованного пользователя', async ({
  page
}, testInfo) => {
  test.setTimeout(60_000);
  const fixture = await createAndroidPerformanceServer({
    port: 5340 + testInfo.parallelIndex,
    topicCount: 1,
    messagesPerTopic: 2,
    userCount: 2
  });

  try {
    await page.addInitScript(
      ({ organization, config, user }) => {
        localStorage.setItem(
          'chat_runtime_organizations',
          JSON.stringify([{ url: organization, config }])
        );
        localStorage.setItem('chat_runtime_last_organization', organization);
        localStorage.setItem(
          'chat_auth_session',
          JSON.stringify({ token: 'authorized-call-invite-token', user })
        );
      },
      {
        organization: fixture.origin,
        config: fixture.config,
        user: fixture.user
      }
    );

    await page.goto(
      '/?callRoom=authorized-room&callInvite=authorized-signed-invite'
    );
    await continueInBrowser(page, testInfo.project.name);

    await expect(page.getByTestId('AuthorizationScreen')).toBeHidden();
    await expect
      .poll(() => countInvitePreviewRequests(fixture), { timeout: 30_000 })
      .toBe(1);
  } finally {
    await fixture.close();
  }
});

test('не сбрасывает авторизацию при просроченной ссылке на звонок', async ({
  page
}, testInfo) => {
  test.setTimeout(60_000);
  const fixture = await createAndroidPerformanceServer({
    port: 5360 + testInfo.parallelIndex,
    topicCount: 1,
    messagesPerTopic: 2,
    userCount: 2
  });
  fixture.state.invitePreviewStatus = 401;

  try {
    await page.addInitScript(
      ({ organization, config, user }) => {
        localStorage.setItem(
          'chat_runtime_organizations',
          JSON.stringify([{ url: organization, config }])
        );
        localStorage.setItem('chat_runtime_last_organization', organization);
        localStorage.setItem(
          'chat_auth_session',
          JSON.stringify({ token: 'authorized-call-invite-token', user })
        );
      },
      {
        organization: fixture.origin,
        config: fixture.config,
        user: fixture.user
      }
    );

    await page.goto('/?callRoom=expired-room&callInvite=expired-signed-invite');
    await continueInBrowser(page, testInfo.project.name);

    await expect
      .poll(() => countInvitePreviewRequests(fixture), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(page).not.toHaveURL(/callInvite=/);
    await expect(page.getByTestId('AuthorizationScreen')).toBeHidden();
  } finally {
    await fixture.close();
  }
});

test('не открывает авторизацию при клике по production-ссылке внутри локального чата', async ({
  page,
  context
}, testInfo) => {
  test.setTimeout(60_000);
  const fixture = await createAndroidPerformanceServer({
    port: 5350 + testInfo.parallelIndex,
    topicCount: 1,
    messagesPerTopic: 2,
    userCount: 2
  });
  const isMobile = testInfo.project.name.includes('mobile');
  const message = fixture.histories.get(fixture.topics[0].id)?.at(-1);

  if (!message) {
    throw new Error('Test chat message is unavailable');
  }

  message.text =
    '<a href="https://chat.pksep.ru/?callRoom=in-chat-room&amp;callInvite=in-chat-signed-invite" target="_blank">Войти в звонок</a>';

  try {
    await page.addLocatorHandler(
      page.getByRole('button', { name: 'Закрыть окно установки' }),
      button => button.click()
    );
    await page.addInitScript(
      ({ organization, config, user }) => {
        localStorage.setItem(
          'chat_runtime_organizations',
          JSON.stringify([{ url: organization, config }])
        );
        localStorage.setItem('chat_runtime_last_organization', organization);
        localStorage.setItem(
          'chat_auth_session',
          JSON.stringify({ token: 'authorized-in-chat-invite-token', user })
        );
      },
      {
        organization: fixture.origin,
        config: fixture.config,
        user: fixture.user
      }
    );

    await page.goto('/');
    if (isMobile) {
      await page.getByRole('button', { name: 'Остаться в браузере' }).click();
    }
    await page
      .locator('[data-testid*="-ContactList-Item"]:visible')
      .first()
      .click();
    const inviteLink = page.getByRole('link', { name: 'Войти в звонок' });
    await expect(inviteLink).toBeVisible({ timeout: 30_000 });
    await inviteLink.click();

    await expect(page.getByTestId('AuthorizationScreen')).toBeHidden();
    await expect
      .poll(() => countInvitePreviewRequests(fixture), { timeout: 30_000 })
      .toBe(1);
    expect(new URL(page.url()).origin).toBe(
      new URL(testInfo.project.use.baseURL!).origin
    );
    expect(context.pages()).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});
