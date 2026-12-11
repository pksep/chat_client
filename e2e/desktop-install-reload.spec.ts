import { expect, test, type Page } from './fixtures/ai-history';

const startChat = async (page: Page) => {
  await page.route('http://127.0.0.1:65530/**', route =>
    route.fulfill({ json: [] })
  );
  await page.addInitScript(() => {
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
    if (!localStorage.getItem('erp-theme-color-scheme'))
      localStorage.setItem('erp-theme-color-scheme', 'theme-light');
  });
  await page.goto('/');
};

test('установщики видны при первом открытии и после обновления настольного браузера', async ({
  page,
  isMobile,
  browserName
}, info) => {
  test.skip(isMobile, 'Вариант для компьютера');
  test.setTimeout(120_000);
  const dialog = page.getByRole('dialog', { name: 'СЭП:ЧАТ для компьютера' });
  await page.setViewportSize({ width: 1440, height: 1040 });
  await startChat(page);
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toContainText(
    'Установите СЭП Чат для наиболее стабильной работы',
    { useInnerText: true }
  );
  await expect(dialog).toHaveCSS('width', '480px');
  await expect(dialog).toHaveCSS('height', '319px');
  const heading = dialog.getByRole('heading');
  await expect(heading).toHaveCSS('outline-style', 'none');
  await expect(heading).toHaveCSS('font-size', '20px');
  await expect(dialog.locator('#desktop-install-description')).toHaveCSS(
    'font-size',
    '16px'
  );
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
  const windowsLink = dialog.getByRole('link', { name: /Windows/ });
  await expect(windowsLink).toHaveCSS('width', '204px');
  await expect(windowsLink).toHaveCSS('height', '56px');
  await expect(windowsLink.getByText('Windows')).toHaveCSS('font-size', '15px');
  await expect(windowsLink.getByText('EXE · x64')).toHaveCSS(
    'font-size',
    '12px'
  );
  const windows = await windowsLink.boundingBox();
  const linux = await dialog.getByRole('link', { name: /Linux/ }).boundingBox();
  expect(windows?.y).toBe(linux?.y);
  expect(windows?.x).toBeLessThan(linux?.x ?? 0);
  if (browserName === 'chromium') {
    await page.screenshot({
      path: info.outputPath('desktop-install-light.png'),
      scale: 'css'
    });
  }
  const close = dialog.getByRole('button', { name: 'Закрыть окно установки' });
  await expect(close).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await close.hover();
  await expect(close).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await close.click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() =>
    localStorage.setItem('erp-theme-color-scheme', 'theme-dark')
  );
  await page.reload();
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('html')).toHaveClass(/theme-dark/);
  await page.mouse.move(0, 0);
  await expect(close).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await close.hover();
  await expect(close).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  if (browserName === 'chromium') {
    await page.screenshot({
      path: info.outputPath('desktop-install-dark.png'),
      scale: 'css'
    });
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('в мобильном браузере установщики компьютера скрыты при первом открытии и обновлении', async ({
  page,
  isMobile
}) => {
  test.skip(!isMobile, 'Мобильный браузер');
  test.setTimeout(120_000);
  const dialog = page.getByRole('dialog', { name: 'СЭП:ЧАТ для компьютера' });
  await startChat(page);
  const nav = page.locator('.menu-bottom-nav:visible');
  await expect(nav).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(nav).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveCount(0);
});
