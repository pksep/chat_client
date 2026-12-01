import { expect, test, type Page } from './fixtures/ai-history';

const startChat = async (page: Page, dark: boolean) => {
  await page.route('http://127.0.0.1:65530/**', route =>
    route.fulfill({ json: [] })
  );
  await page.addInitScript(dark => {
    const url = 'http://127.0.0.1:65530';
    localStorage.setItem(
      'chat_runtime_organizations',
      JSON.stringify([
        {
          url,
          config: {
            CHAT_API_DOMAIN: url,
            CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530'
          }
        }
      ])
    );
    localStorage.setItem('chat_runtime_last_organization', url);
    localStorage.setItem(
      'chat_auth_session',
      JSON.stringify({
        token: 'synthetic-install-preview',
        user: { id: 'local-install-user' }
      })
    );
    localStorage.setItem(
      'erp-theme-color-scheme',
      dark ? 'theme-dark' : 'theme-light'
    );
  }, dark);
  await page.goto('/');
  await expect(page.locator('.menu-bottom-nav:visible')).toBeVisible({
    timeout: 60_000
  });
};

test('установщики показываются после каждого обновления настольного браузера', async ({
  page,
  isMobile
}, info) => {
  test.skip(isMobile, 'Вариант для компьютера');
  test.setTimeout(120_000);
  const dialog = page.getByRole('dialog', { name: 'СЭП:ЧАТ для компьютера' });
  await page.setViewportSize({ width: 735, height: 509 });
  await startChat(page, false);
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toContainText(
    'Установите СЭП Чат для наиболее стабильной работы'
  );
  await expect(dialog.getByRole('heading')).toHaveCSS('outline-style', 'none');
  const base = 'https://chat-server-prod.pksep.ru/api/downloads/desktop';
  const links = await dialog
    .getByRole('link')
    .evaluateAll(elements =>
      elements.map(el => (el as HTMLAnchorElement).href)
    );
  expect(links).toEqual(
    ['windows-x64', 'linux-x64', 'macos-arm64', 'macos-x64'].map(
      platform => `${base}/${platform}`
    )
  );
  const windows = await dialog
    .getByRole('link', { name: /Windows/ })
    .boundingBox();
  const linux = await dialog.getByRole('link', { name: /Linux/ }).boundingBox();
  expect(windows?.y).toBe(linux?.y);
  expect(windows?.x).toBeLessThan(linux?.x ?? 0);
  await page.screenshot({ path: info.outputPath('desktop-install-light.png') });
  await dialog.getByRole('button', { name: 'Закрыть окно установки' }).click();
  await expect(dialog).toHaveCount(0);
  await page.addInitScript(() =>
    localStorage.setItem('erp-theme-color-scheme', 'theme-dark')
  );
  await page.reload();
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('html')).toHaveClass(/theme-dark/);
  await page.screenshot({ path: info.outputPath('desktop-install-dark.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('в мобильном браузере окно с установщиками компьютера при обновлении скрыто', async ({
  page,
  isMobile
}) => {
  test.skip(!isMobile, 'Мобильный браузер');
  await startChat(page, false);
  await page.reload();
  await expect(page.locator('.menu-bottom-nav:visible')).toBeVisible({
    timeout: 60_000
  });
  await expect(
    page.getByRole('dialog', { name: 'СЭП:ЧАТ для компьютера' })
  ).toHaveCount(0);
});
