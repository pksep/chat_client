import { installTauriCallWindowMock } from './fixtures/tauri-call-window-mock';
import { devices, expect, test } from '@playwright/test';
test.use({
  // Отдельное окно Tauri использует размеры настольного экрана.
  viewport: { width: 1280, height: 800 },
  screen: { width: 1280, height: 800 },
  isMobile: false,
  hasTouch: false,
  userAgent: devices['Desktop Chrome'].userAgent,
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] }
});

for (const theme of ['light', 'dark']) {
  test(`Tauri: настройки и кнопка остановки демонстрации в компактном звонке (${theme})`, async ({
    page
  }) => {
    await page.route('http://127.0.0.1:5213/**', route =>
      route.fulfill({ json: [] })
    );
    await installTauriCallWindowMock(page);
    const opened = page.waitForEvent('popup');
    await page.goto(`/e2e/fixtures/desktop-call-window.html?review=1&theme=${theme}`);
    const popup = await opened;
    await popup.setViewportSize({ width: 620, height: 720 });
    await popup.bringToFront();
    await expect(popup.locator('html')).toHaveClass(new RegExp(`theme-${theme}`));

    await page.evaluate(async () => {
      const path = '/src/services/desktop-screen-capture.ts';
      const { desktopScreenCaptureSource } = await import(
        /* @vite-ignore */ path
      );
      desktopScreenCaptureSource.value = {
        id: 'fixture-screen',
        kind: 'screen',
        name: 'Тестовый экран'
      };
    });
    const titlebar = popup.getByTestId('DesktopTitleBar');
    const stop = titlebar.getByRole('button', {
      name: 'Остановить демонстрацию экрана'
    });
    const minimize = titlebar.getByRole('button', { name: 'Свернуть' });
    await expect(stop).toBeVisible();
    expect((await stop.boundingBox())!.height).toBe(
      (await minimize.boundingBox())!.height
    );
    expect((await stop.boundingBox())!.y).toBe(
      (await minimize.boundingBox())!.y
    );

    await popup.getByRole('button', { name: 'Открыть меню звонка' }).click();
    const settings = popup.getByRole('button', {
      name: 'Настройки',
      exact: true
    });
    await expect(settings).toBeVisible();
    const expected = await settings.evaluate(button => {
      const swatch = button.ownerDocument.createElement('span');
      swatch.style.color = 'var(--text-primary)';
      swatch.style.backgroundColor = 'var(--action-secondary-hover-bg)';
      button.appendChild(swatch);
      const style = button.ownerDocument.defaultView!.getComputedStyle(swatch);
      const colors = { color: style.color, background: style.backgroundColor };
      swatch.remove();
      return colors;
    });
    await settings.hover();
    await expect(settings).toHaveCSS('color', expected.color);
    await expect(settings).toHaveCSS('background-color', expected.background);
    await settings.click();
    await expect(
      popup.getByRole('button', { name: 'Перейти в чат' })
    ).toBeVisible();
  });
}

test('Tauri: начало записи видно поверх отдельного окна и звучит как вход участника', async ({
  page
}) => {
  test.setTimeout(120_000);
  await page.context().route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname))
      return route.abort();
    if (url.port === '5213' || url.pathname.startsWith('/call-fixture-api/'))
      return route.fulfill({
        json: [],
        headers: { 'Access-Control-Allow-Origin': '*' }
      });
    return route.continue();
  });
  await installTauriCallWindowMock(page);
  await page.addInitScript(() => {
    const tones: number[] = [];
    Object.assign(window, { recordingAlertTones: tones });
    const original = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const oscillator = original.call(this);
      const schedule = oscillator.frequency.setValueAtTime.bind(
        oscillator.frequency
      );
      oscillator.frequency.setValueAtTime = (frequency, startAt) => {
        tones.push(frequency);
        return schedule(frequency, startAt);
      };
      return oscillator;
    };
  });

  const opened = page.waitForEvent('popup');
  await page.goto(
    '/e2e/fixtures/desktop-call-window.html?review=1&recording=1'
  );
  const popup = await opened;
  await popup.bringToFront();
  await page.waitForFunction(() => !!(window as any).callWindowFixture?.host);
  await page.evaluate(async () => {
    const fixture = (window as any).callWindowFixture;
    await fixture.host.context.setFullscreen(true);
    fixture.emitRecording('other-summary', 'other-room');
    fixture.emitRecording('current-summary');
    fixture.emitRecording('current-summary');
  });

  const notice = popup.getByTestId('CallNotification');
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText('Участник 1 включил запись звонка');
  await expect(notice).toBeInViewport();
  await expect(page.getByText('Запись звонка', { exact: true })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).recordingAlertTones))
    .toEqual([740, 988]);
  await notice.getByRole('button', { name: 'Закрыть уведомление' }).click();
  await expect(notice).toHaveCount(0);
});

test('Tauri: отдельная поверхность, управление окном, быстрый микрофон и завершение', async ({
  page
}) => {
  test.setTimeout(120_000);
  const reports: any[] = [];
  await page.route('http://127.0.0.1:5213/report', async route => {
    const report = JSON.parse(route.request().postData()!);
    reports.push(report);
    if (
      process.env.DESKTOP_CALL_SCREENSHOT &&
      ['compact-incoming', 'context-menu', 'screen-permission'].includes(
        report.step
      )
    ) {
      const popup = page
        .context()
        .pages()
        .filter(item => item !== page && !item.isClosed())
        .at(-1)!;
      await popup.bringToFront();
      const name =
        report.step === 'compact-incoming' ? 'incoming-call' : report.step;
      await popup.screenshot({
        path: test.info().outputPath(`${name}.png`),
        timeout: 15_000,
        animations: 'disabled'
      });
    }
    await route.fulfill({
      status: 204,
      headers: { 'Access-Control-Allow-Origin': '*' }
    });
  });
  await page.route('http://127.0.0.1:5213/**', route =>
    new URL(route.request().url()).pathname === '/report'
      ? route.fallback()
      : route.fulfill({
          json: [],
          headers: { 'Access-Control-Allow-Origin': '*' }
        })
  );
  await installTauriCallWindowMock(page);
  await page.goto('/e2e/fixtures/desktop-call-window.html?nativeToasts=1');
  await expect
    .poll(
      () =>
        reports.some(item => item.step === 'complete' || item.passed === false),
      { timeout: 90_000 }
    )
    .toBe(true);
  expect(
    reports.find(item => item.step === 'complete' || item.passed === false),
    JSON.stringify(reports)
  ).toMatchObject({ step: 'complete', passed: true });
  expect(
    reports.find(item => item.step === 'immediate-microphone').latencyMs
  ).toBeLessThan(250);
  expect(reports.find(item => item.step === 'compact-incoming')).toMatchObject({
    passed: true,
    size: { width: 960, height: 720 }
  });
  expect(reports.find(item => item.step === 'lifecycle')).toMatchObject({
    endCount: 1,
    sourceTrack: 'live'
  });
  const delivered = await page.evaluate(
    () => (window as any).deliveredCallActivities
  );
  const activities = delivered.filter(
    (toast: any) => JSON.parse(toast.payload).type === 'call_activity'
  );
  const messages = delivered.filter(
    (toast: any) => JSON.parse(toast.payload).type === 'new_message'
  );
  expect(messages).toHaveLength(1);
  expect(JSON.parse(messages[0].payload).topicId).toBe(
    '4e709627-2338-464f-8cda-ec036b41e815'
  );
  expect(
    reports.find(item => item.step === 'message-visibility-minimized')
  ).toMatchObject({
    activelyVisible: false,
    topicVisible: false,
    native: { minimized: true }
  });
  expect(activities).toHaveLength(6);
  expect(reports.find(item => item.step === 'early-window')).toMatchObject({
    passed: true
  });
  expect(reports.find(item => item.step === 'hand-attention')).toMatchObject({
    passed: true
  });
  const attentionRequests = await page.evaluate(
    () => (window as any).callAttentionRequests
  );
  expect(
    attentionRequests.filter(
      (request: any) =>
        request.label === 'call' && request.value?.type === 'Informational'
    ).length
  ).toBeGreaterThanOrEqual(3);
  for (const toast of activities) {
    expect(toast.tag.length).toBeLessThanOrEqual(16);
    const payload = JSON.parse(toast.payload);
    expect(payload.roomId).toHaveLength(36);
    expect(payload.participantId).toHaveLength(36);
  }
  const popup = page
    .context()
    .pages()
    .filter(item => item !== page && !item.isClosed())
    .at(-1)!;
  await popup.bringToFront();
  await page.evaluate(() => (window as any).callWindowFixture.showSixParticipants());
  await expect(popup.locator('.call-modal__remote-grid--six .call-modal__remote-tile')).toHaveCount(6);
  await expect(popup.locator('.call-modal__pagination')).toHaveCount(0);
  for (const tile of await popup.locator('.call-modal__remote-tile').all())
    await expect(tile).toBeInViewport();
  await expect(
    popup
      .getByRole('button', { name: 'Включить микрофон', exact: true })
      .first()
  ).toBeVisible();
  if (process.env.DESKTOP_CALL_SCREENSHOT)
    await popup.screenshot({
      path: test.info().outputPath('call-window.png'),
      timeout: 15_000,
      animations: 'disabled'
    });
  await expect(page.locator('.call-modal')).toHaveCount(0);
  await popup.locator('.call-modal').click({ button: 'right' });
  const menu = popup.getByTestId('DesktopCallContextMenu');
  const mic = menu.getByRole('menuitemcheckbox', {
    name: 'Включить микрофон',
    exact: true
  });
  await expect(mic).toHaveAttribute('aria-checked', 'false');
  await expect(menu.getByText(/^Включ[её]н[а]?$|^Выключен[а]?$/)).toHaveCount(
    0
  );
  await mic.click();
  await expect(
    menu.getByRole('menuitemcheckbox', {
      name: 'Выключить микрофон',
      exact: true
    })
  ).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).callControlsSnapshots.at(-1))
    )
    .toMatchObject({ active: true, microphone: true, enabled: true });
  await menu
    .getByRole('menuitemcheckbox', { name: 'Выключить микрофон', exact: true })
    .click();
  await popup.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();
  await expect(popup.locator('.call-modal')).toBeVisible();
  await popup
    .getByRole('button', { name: 'Закрыть окно', exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).callWindowFixture.host === null)
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).callControlsSnapshots.at(-1))
    )
    .toMatchObject({
      active: false,
      enabled: false,
      microphone: false,
      camera: false,
      screen: false
    });
});
