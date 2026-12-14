import { expect, test } from '@playwright/test';
import { createAndroidPerformanceServer } from './fixtures/android-performance-server';

test('поздравление зависит от профиля и показывается один раз за год', async ({
  page,
  isMobile
}, workerInfo) => {
  test.setTimeout(90_000);
  const fixture = await createAndroidPerformanceServer({
    port: 5960 + workerInfo.workerIndex,
    topicCount: 2,
    userCount: 4,
    messagesPerTopic: 2
  });
  try {
    await page.route('**/*', route =>
      ['localhost', '127.0.0.1'].includes(
        new URL(route.request().url()).hostname
      )
        ? route.continue()
        : route.abort()
    );
    await page.addInitScript(
      ({ origin, config, user }) => {
        localStorage.setItem(
          'chat_auth_session',
          JSON.stringify({ token: 'birthday-fixture', user })
        );
        localStorage.setItem(
          'chat_runtime_organizations',
          JSON.stringify([{ url: origin, config }])
        );
        localStorage.setItem('chat_runtime_last_organization', origin);
        localStorage.setItem(
          'chat.indexeddb.reset.done',
          'chat-client-indexeddb-reset-2026-04-29-v1'
        );
      },
      { origin: fixture.origin, config: fixture.config, user: fixture.user }
    );

    const usersUrl = (url: URL) => url.pathname === '/api/users';
    let birthdayUntil = '2026-12-13T19:00:00Z';
    await page.route(usersUrl, route =>
      route.fulfill({
        json: {
          data: fixture.users.map(user => ({
            ...user,
            birthdayUntil: user.id === fixture.user.id ? birthdayUntil : null
          })),
          total: fixture.users.length,
          page: 1,
          limit: fixture.users.length
        }
      })
    );
    const greeting = page.getByRole('dialog', { name: 'С днём рождения!' });

    const openChat = async (now: string) => {
      await page.clock.setFixedTime(new Date(now));
      await Promise.all([
        page.waitForResponse(response => usersUrl(new URL(response.url()))),
        page.goto('/')
      ]);
      await expect(page.locator('#startup-shell')).toHaveCount(0, {
        timeout: 30_000
      });
      if (!isMobile) {
        await page
          .getByRole('button', { name: 'Закрыть окно установки' })
          .click();
      }
    };

    await openChat('2026-12-14T08:00:00Z');
    await expect(greeting).not.toBeVisible();

    birthdayUntil = '2026-12-14T19:00:00Z';
    await openChat('2026-12-14T08:00:00Z');
    await expect(greeting).toBeVisible();
    await greeting.getByRole('button', { name: 'Спасибо' }).click();
    await expect(greeting).not.toBeVisible();

    await openChat('2026-12-14T08:00:00Z');
    await expect(greeting).not.toBeVisible();

    birthdayUntil = '2027-12-14T19:00:00Z';
    await openChat('2027-12-14T08:00:00Z');
    await expect(greeting).toBeVisible();
  } finally {
    await fixture.close();
  }
});
