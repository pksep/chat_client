import { expect, test, type Page } from '@playwright/test';

test.use({
  timezoneId: 'America/Los_Angeles',
  viewport: { width: 1280, height: 900 }
});

const menuPage = '/e2e/fixtures/mobile-folders.html?shell';

async function prepareMenu(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem('menu-collapse', 'false'));
  await page.route('**/folder-menu-api/**', route =>
    route.fulfill({ json: [] })
  );
}

for (const { time, year } of [
  { time: '2026-12-09T20:59:59Z', year: null },
  { time: '2026-12-09T21:00:00Z', year: 2026 },
  { time: '2027-12-31T20:59:59Z', year: 2027 },
  { time: '2027-12-31T21:00:00Z', year: null }
]) {
  test(`сезон итогов года по московскому времени: ${time}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(time));
    await prepareMenu(page);
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(menuPage);
    await expect(page.locator('.menu')).toBeVisible();
    const badge = page.locator('.year-review-launch');
    if (year === null) {
      await expect(badge).toHaveCount(0);
    } else {
      await expect(badge).toHaveAccessibleName(`Мой ${year}`);
    }
    expect(
      requests.some(url =>
        /\/users\/me\/year-review(?:\/2026)?$/.test(new URL(url).pathname)
      )
    ).toBe(false);
  });
}

test('готовый расчёт сохраняется между открытиями и перезапусками', async ({
  page
}) => {
  let requests = 0;
  await prepareMenu(page);
  await page.route(/\/users\/me\/year-review(?:\/2026)?$/, route => {
    requests++;
    return route.fulfill({
      json: {
        year: 2026,
        periodEnd: '2026-12-10',
        timeZone: 'Europe/Moscow',
        messageCount: 17,
        reaction: null,
        frequentContact: null,
        busiestChat: null,
        longestStreakDays: 2,
        busiestHour: 8,
        hourlyActivity: [{ hour: 8, messageCount: 17 }]
      }
    });
  });
  const mount = async (time: string) => {
    await page.clock.setFixedTime(new Date(time));
    await page.goto(menuPage);
  };
  const badge = page.getByRole('button', { name: 'Мой 2026' });
  const count = page.getByRole('dialog').getByText('17', { exact: true });

  await mount('2026-12-10T12:00:00Z');
  await expect(badge).toBeVisible();
  expect(requests).toBe(0);
  await badge.click();
  await expect(count).toBeVisible();
  await page.keyboard.press('Escape');
  await badge.click();
  await expect(count).toBeVisible();
  expect(requests).toBe(1);

  await mount('2026-12-11T12:00:00Z');
  await badge.click();
  await expect(count).toBeVisible();
  expect(requests).toBe(1);
});
