import { expect, test, type Page } from '@playwright/test';

test.setTimeout(90_000);

async function mountProfile(page: Page, mode = 'available', theme = 'light') {
  await page.route('**/api/**', route => route.fulfill({ json: [] }));
  await page.addInitScript(mode => {
    const win = window as any;
    const linux = ['legacy-linux', 'linux-background'].includes(mode);
    Object.defineProperty(navigator, 'platform', {
      value: linux ? 'Linux x86_64' : 'Win32'
    });
    if (mode === 'linux-background') {
      Object.defineProperty(navigator, 'onLine', { value: false });
      Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
      // Свёрнутый WebKitGTK может не вызвать requestAnimationFrame.
      win.resumeStartupPaint = window.requestAnimationFrame;
      window.requestAnimationFrame = () => 1;
    }
    win.isTauri = true;
    win.updateCalls = [];
    win.updateMode = mode;
    win.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main' }
      },
      transformCallback: () => 1,
      invoke: async (command: string, args?: any) => {
        win.updateCalls.push(command);
        if (command === 'plugin:app|version')
          return sessionStorage.getItem('mock-installed-version') || '1.6.8';
        if (command === 'desktop_update_journal') {
          const key = 'mock-applevel-update-journal';
          const pending = JSON.parse(sessionStorage.getItem(key) || 'null');
          const request = args.request;
          if (request.operation === 'read') return pending;
          if (request.operation === 'save')
            sessionStorage.setItem(key, JSON.stringify(request.attempt));
          if (
            request.operation === 'clear' &&
            pending?.traceId === request.traceId
          )
            sessionStorage.removeItem(key);
        }
        if (command === 'plugin:updater|check') {
          if (win.pauseUpdateCheck)
            await new Promise(resolve => {
              win.resumeUpdateCheck = resolve;
            });
          if (win.updateMode === 'error') throw new Error('offline');
          if (win.updateMode === 'legacy-linux')
            throw 'None of the fallback platforms `["linux-x86_64-appimage", "linux-x86_64"]` were found in the response `platforms` object';
          if (win.updateMode === 'latest') return null;
          return {
            rid: 1,
            currentVersion: '1.6.8',
            version: '1.6.9',
            body: 'Исправления'
          };
        }
        if (command === 'plugin:updater|download') {
          if (['slow-download', 'linux-background'].includes(win.updateMode))
            await new Promise(resolve => {
              win.resumeUpdateDownload = resolve;
            });
          await new Promise(resolve => setTimeout(resolve, 100));
          if (win.updateMode === 'bad-signature')
            throw new Error('invalid signature');
          return 2;
        }
        if (
          command === 'plugin:updater|install' &&
          win.updateMode === 'install-error'
        )
          throw new Error('test installer failure');
        if (
          command === 'plugin:updater|install' &&
          win.updateMode === 'install-denied'
        )
          throw 'Access is denied. (os error 5) C:\\Users\\Synthetic\\update.exe';
        return null;
      }
    };
  }, mode);
  await page.goto(`/e2e/fixtures/profile-qr-login.html?theme=${theme}`, {
    waitUntil: 'domcontentloaded'
  });
}

async function openProfile(page: Page, mode = 'available', theme = 'light') {
  await mountProfile(page, mode, theme);
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).updateCalls.includes('plugin:updater|check')
      )
    )
    .toBe(true);
  await expect(page.getByTestId('DesktopAppVersion')).toHaveCount(0);
  await page.getByTestId('Fixture-MenuProfilePanel-UpdateTrigger').click();
  await expect(
    page.getByTestId('Fixture-MenuProfilePanel-UpdateMenu')
  ).toBeVisible();
  if (mode === 'latest')
    await expect(page.getByTestId('DesktopAppVersion')).toHaveText(
      'Сейчас у вас актуальная версия приложения 1.6.8'
    );
}

test('Linux Tauri показывает обновление без ручной проверки, в том числе после свёрнутого автозапуска', async ({
  page
}) => {
  await mountProfile(page, 'linux-background');
  await page.waitForFunction(
    () => typeof (window as any).resumeUpdateDownload === 'function',
    null,
    { polling: 100 }
  );
  await page.evaluate(() => {
    const win = window as any;
    window.requestAnimationFrame = win.resumeStartupPaint;
    win.profileQrFixture.showUpdateBanner();
  });
  const button = page.getByTestId('Menu-MenuUpdateButton');
  await expect(button).toHaveText('Скачиваем…');
  await expect(button).toBeDisabled();
  await expect(
    page.getByTestId('Fixture-MenuProfilePanel-UpdateMenu')
  ).toHaveCount(0);
  await page.evaluate(() => (window as any).resumeUpdateDownload());
  await expect(button).toHaveText('Обновить чат');
  await expect(button).toBeEnabled();
  const calls = await page.evaluate(() => (window as any).updateCalls);
  expect(
    calls.filter((name: string) => name === 'plugin:updater|check')
  ).toHaveLength(1);
  expect(calls).not.toContain('plugin:updater|install');
  await button.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).updateCalls.includes('desktop_restart')
      )
    )
    .toBe(true);
});

test('Tauri объясняет отказ в доступе и сохраняет безопасную причину в очереди', async ({
  page
}) => {
  await openProfile(page, 'install-denied');
  await page.route('**/api/telemetry/events', route => route.abort());
  await page.getByTestId('Fixture-MenuProfilePanel-UpdateAction').click();
  await expect(page.locator('.menu-profile__update-description')).toContainText(
    'Система не разрешила установить обновление'
  );
  const failure = await page.evaluate(() => {
    const records = JSON.parse(
      localStorage.getItem('chat.telemetry.network.pending.v1') || '[]'
    );
    return records.find(
      (event: { name: string }) =>
        event.name === 'app.update.desktop.install_failed'
    );
  });
  expect(failure).toMatchObject({
    traceId: expect.stringMatching(/^desktop-update-/),
    payload: {
      stage: 'install',
      reasonCode: 'accessDenied',
      osErrorCode: 5,
      currentVersion: '1.6.8',
      targetVersion: '1.6.9'
    }
  });
  expect(failure.payload.errorMessage).not.toContain('Synthetic');
});

test('Tauri сопоставляет версию при следующем запуске с попыткой установки', async ({
  page
}) => {
  await openProfile(page);
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect(action).toHaveText('Обновить');
  await action.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).updateCalls.includes('desktop_restart')
      )
    )
    .toBe(true);
  const traceId = await page.evaluate(() => {
    sessionStorage.setItem('mock-installed-version', '1.6.9');
    return JSON.parse(
      sessionStorage.getItem('mock-applevel-update-journal') || 'null'
    )?.traceId;
  });
  expect(traceId).toBeTruthy();
  const confirmation = page.waitForRequest(
    request =>
      request.url().endsWith('/api/telemetry/events') &&
      request
        .postDataJSON()
        ?.events?.some(
          (event: { name: string }) =>
            event.name === 'app.update.desktop.version_confirmed'
        )
  );
  await page.reload();
  const { events } = (await confirmation).postDataJSON();
  expect(events).toContainEqual(
    expect.objectContaining({
      name: 'app.update.desktop.version_confirmed',
      traceId,
      payload: expect.objectContaining({
        previousVersion: '1.6.8',
        currentVersion: '1.6.9',
        targetVersion: '1.6.9'
      })
    })
  );
});

test('Профиль Tauri: фоновое скачивание и установка одним кликом', async ({
  page
}, testInfo) => {
  await openProfile(page);
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect(action).toHaveText('Обновить');
  await expect(action).toHaveAccessibleName('Обновить до версии 1.6.9');
  await expect(
    page.getByText('Готово к установке', { exact: true })
  ).toBeVisible();
  const screenshot = testInfo.outputPath('desktop-updater.png');
  await page.locator('.menu-profile__update').screenshot({ path: screenshot });
  await testInfo.attach('desktop-updater', {
    path: screenshot,
    contentType: 'image/png'
  });
  const buttonBox = (await action.boundingBox())!;
  const cardBox = (await page
    .locator('.menu-profile__update-content')
    .boundingBox())!;
  expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(
    cardBox.x + cardBox.width
  );
  await expect(
    page.getByText('Готово к установке', { exact: true })
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.includes('plugin:updater|install')
    )
  ).toBe(false);
  await action.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).updateCalls.includes('desktop_restart')
      )
    )
    .toBe(true);
  expect(
    await page.evaluate(
      () =>
        (window as any).updateCalls.filter(
          (value: string) => value === 'plugin:updater|download'
        ).length
    )
  ).toBe(1);
});

test('Боковая кнопка Tauri показывает ошибку установки и позволяет повторить', async ({
  page
}) => {
  await openProfile(page, 'install-error');
  await page.evaluate(() =>
    (window as any).profileQrFixture.showUpdateBanner()
  );
  const button = page.locator('.menu-update-button');
  await expect(button).toHaveText('Обновить');
  await button.click();
  await expect(page.locator('.menu-update__error')).toHaveText(
    'Не удалось установить обновление. Повторите установку.'
  );
  await expect(page.locator('.menu-update__error')).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.includes('desktop_restart')
    )
  ).toBe(false);
  await page.evaluate(() => {
    (window as any).updateMode = 'available';
  });
  await button.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).updateCalls.includes('desktop_restart')
      )
    )
    .toBe(true);
});

for (const theme of ['light', 'dark']) {
  for (const width of [280, 391]) {
    test(
      'Профиль Tauri: макет обновлений ' + theme + ', ' + width + 'px',
      async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 1100 });
        await openProfile(page, 'latest', theme);
        const trigger = page.getByTestId(
          'Fixture-MenuProfilePanel-UpdateTrigger'
        );
        const stickers = page.getByTestId(
          'Fixture-MenuProfilePanel-Stickers-Trigger'
        );
        const card = page.locator('.menu-profile__update-content');
        const action = page.locator('.menu-profile__update-action-slot');
        await expect(
          card.locator('.menu-profile__update-status-icon')
        ).toHaveCount(0);
        await expect(
          card.locator('.menu-profile__update-description')
        ).toHaveText('Сейчас у вас актуальная версия приложения 1.6.8');
        await expect(
          action.locator('.menu-profile__update-check')
        ).toBeVisible();
        await expect(action).not.toContainText('1.6.8');
        expect((await trigger.boundingBox())!.y).toBeLessThan(
          (await stickers.boundingBox())!.y
        );

        for (const zoom of [1, 1.3]) {
          await page.evaluate(
            async ({ width, zoom }) => {
              const shell = document.querySelector('main') as HTMLElement;
              shell.style.width = String(width / zoom) + 'px';
              shell.style.zoom = String(zoom);
              await document.fonts.ready;
              await new Promise(requestAnimationFrame);
              await new Promise(requestAnimationFrame);
            },
            { width, zoom }
          );
          const triggerHeight = (await trigger.boundingBox())!.height;
          const chevron = (await trigger.locator('svg').boundingBox())!;
          expect(chevron.width / zoom).toBeCloseTo(24, 1);
          expect(chevron.height / zoom).toBeCloseTo(16, 1);
          const phases = [
            'idle',
            'checking',
            'available',
            'downloading',
            'downloading',
            'downloading',
            'downloading',
            'downloaded',
            'installing',
            'error',
            'latest'
          ] as const;
          const progress = [
            null,
            null,
            null,
            null,
            0,
            15,
            99,
            null,
            null,
            null,
            null
          ];
          let downloadBox: {
            x: number;
            y: number;
            width: number;
            height: number;
          } | null = null;
          for (let index = 0; index < phases.length; index += 1) {
            const phase = phases[index];
            await page.evaluate(
              async ({ phase, progress }) => {
                const messagePath = '/src/services/desktop-update-messages.ts';
                const { desktopUpdater } = (window as any).profileQrFixture;
                const { DESKTOP_UPDATE_MESSAGES } = await import(
                  /* @vite-ignore */ messagePath
                );
                desktopUpdater.state.value = {
                  ...desktopUpdater.state.value,
                  phase,
                  progress,
                  error:
                    phase === 'error'
                      ? DESKTOP_UPDATE_MESSAGES.downloadFailed
                      : ''
                };
                await new Promise(requestAnimationFrame);
              },
              { phase, progress: progress[index] }
            );
            const boxes = await card.evaluate(element => {
              const box = (element: Element) => {
                const { x, y, width, height, right, bottom } =
                  element.getBoundingClientRect();
                return { x, y, width, height, right, bottom };
              };
              return {
                card: box(element),
                copy: box(element.querySelector('.menu-profile__update-copy')!),
                action: box(
                  element.querySelector('.menu-profile__update-action-slot')!
                ),
                overflow: element.scrollWidth > element.clientWidth
              };
            });
            expect(boxes.overflow, phase).toBe(false);
            expect(boxes.copy.x).toBeGreaterThan(boxes.card.x);
            expect(boxes.copy.right).toBeLessThanOrEqual(boxes.action.x);
            expect(boxes.copy.bottom).toBeLessThan(boxes.card.bottom);
            expect(boxes.action.right).toBeLessThan(boxes.card.right);
            expect(boxes.action.bottom).toBeLessThan(boxes.card.bottom);
            expect((await trigger.boundingBox())!.height).toBe(triggerHeight);
            if (phase === 'downloading') {
              const progressbar = card.getByRole('progressbar');
              await expect(progressbar).toHaveAccessibleName(
                'Загружаем обновление'
              );
              if (progress[index] === null) {
                await expect(progressbar).not.toHaveAttribute('aria-valuenow');
              } else {
                await expect(progressbar).toHaveAttribute(
                  'aria-valuenow',
                  String(progress[index])
                );
                await expect(progressbar).toContainText(
                  String(progress[index]) + '%'
                );
              }
              const currentBox = (await card.boundingBox())!;
              if (downloadBox) expect(currentBox).toEqual(downloadBox);
              downloadBox = currentBox;
            }
            if (
              zoom === 1 &&
              width === 391 &&
              (['available', 'downloaded', 'latest'].includes(phase) ||
                (phase === 'downloading' && progress[index] === 15))
            ) {
              const screenshot = testInfo.outputPath(
                'profile-update-' + theme + '-' + phase + '.png'
              );
              await page
                .locator('.menu-profile__update')
                .screenshot({ path: screenshot });
              await testInfo.attach('profile-update-' + theme + '-' + phase, {
                path: screenshot,
                contentType: 'image/png'
              });
            }
          }
        }
      }
    );
  }
}

test('Профиль Tauri: ошибка проверки и повтор', async ({ page }) => {
  await openProfile(page, 'error');
  await expect(
    page.getByText('Не удалось обновить приложение', { exact: true })
  ).toBeVisible();
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect(action).toHaveText('Проверить');
  await page.evaluate(() => {
    (window as any).updateMode = 'latest';
  });
  await action.click();
  await expect(
    page.getByText('Установлена новейшая версия', { exact: true })
  ).toBeVisible();
  await expect(page.getByTestId('DesktopAppVersion')).toHaveText(
    'Сейчас у вас актуальная версия приложения 1.6.8'
  );
});

test('Профиль Linux: версия и AppImage доступны при ошибке канала, кнопка повторяет запрос', async ({
  page
}) => {
  await openProfile(page, 'legacy-linux');
  const version = page.getByTestId('DesktopAppVersion');
  await expect(version).toHaveText('Установленная версия 1.6.8');
  await expect(
    page.getByText('В канале обновлений нет пакета для этой установки.')
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Скачать AppImage' })
  ).toHaveAttribute(
    'href',
    'https://chat-server-prod.pksep.ru/api/downloads/desktop/linux-x64'
  );

  await page.evaluate(() => {
    (window as any).pauseUpdateCheck = true;
  });
  await page.getByTestId('Fixture-MenuProfilePanel-UpdateAction').click();
  await expect(
    page.getByRole('progressbar', { name: 'Проверяем обновления' })
  ).toBeVisible();
  await expect(version).toHaveText('Установленная версия 1.6.8');
  await page.waitForFunction(
    () => typeof (window as any).resumeUpdateCheck === 'function'
  );
  await page.evaluate(() => {
    const win = window as any;
    win.updateMode = 'latest';
    win.resumeUpdateCheck();
  });
  await expect(version).toHaveText(
    'Сейчас у вас актуальная версия приложения 1.6.8'
  );
  await expect(
    page.getByRole('link', { name: 'Скачать AppImage' })
  ).toHaveCount(0);
});

test('Профиль Tauri: повторное раскрытие находит релиз после проверки при запуске', async ({
  page
}) => {
  await openProfile(page, 'latest');
  await expect(
    page.getByText('Установлена новейшая версия', { exact: true })
  ).toBeVisible();
  const countChecks = () =>
    page.evaluate(
      () =>
        (window as any).updateCalls.filter(
          (value: string) => value === 'plugin:updater|check'
        ).length
    );
  const checks = await countChecks();
  expect(checks).toBeGreaterThan(0);
  const trigger = page.getByTestId('Fixture-MenuProfilePanel-UpdateTrigger');
  await trigger.click();
  await expect(
    page.getByTestId('Fixture-MenuProfilePanel-UpdateMenu')
  ).toHaveCount(0);
  expect(await countChecks()).toBe(checks);
  await page.evaluate(() => {
    (window as any).updateMode = 'available';
  });
  await trigger.click();
  await expect(
    page.getByTestId('Fixture-MenuProfilePanel-UpdateAction')
  ).toHaveAccessibleName('Обновить до версии 1.6.9');
  expect(await countChecks()).toBe(checks + 1);
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.some((command: string) =>
        ['plugin:updater|install', 'desktop_restart'].includes(command)
      )
    )
  ).toBe(false);
});

test('Профиль Tauri: раскрытие сохраняет готовое обновление без повторной загрузки', async ({
  page
}) => {
  await openProfile(page);
  const trigger = page.getByTestId('Fixture-MenuProfilePanel-UpdateTrigger');
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect(action).toHaveAccessibleName('Обновить до версии 1.6.9');
  const countChecks = () =>
    page.evaluate(
      () =>
        (window as any).updateCalls.filter(
          (command: string) => command === 'plugin:updater|check'
        ).length
    );
  const checks = await countChecks();
  await trigger.click();
  await trigger.click();
  await expect(action).toHaveAccessibleName('Обновить до версии 1.6.9');
  expect(await countChecks()).toBe(checks);
  await trigger.click();
  await trigger.click();
  await expect(action).toHaveAccessibleName('Обновить до версии 1.6.9');
  expect(await countChecks()).toBe(checks);
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.includes('plugin:updater|install')
    )
  ).toBe(false);
});

for (const trigger of [
  'timer',
  'focus',
  'online',
  'visibility',
  'retry',
  'download-retry'
]) {
  test(`Tauri: кнопка появляется без перезапуска приложения (${trigger})`, async ({
    page
  }) => {
    await page.clock.install();
    await openProfile(
      page,
      trigger === 'retry'
        ? 'error'
        : trigger === 'download-retry'
          ? 'bad-signature'
          : 'latest'
    );
    if (trigger === 'retry' || trigger === 'download-retry') {
      await page.clock.runFor(200);
      await expect(
        page.getByTestId('Fixture-MenuProfilePanel-UpdateAction')
      ).toHaveText('Проверить');
    }
    await page.evaluate(() => {
      (window as any).profileQrFixture.showUpdateBanner();
      (window as any).updateMode = 'available';
    });
    const button = page.locator('.menu-update-button');
    await expect(button).toHaveCount(0);
    if (trigger === 'online' || trigger === 'visibility') {
      await page.evaluate(trigger => {
        if (trigger === 'online')
          Object.defineProperty(navigator, 'onLine', {
            configurable: true,
            value: false
          });
        else
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'hidden'
          });
      }, trigger);
      await page.clock.fastForward(5 * 60 * 1000);
      await expect(button).toHaveCount(0);
      await page.evaluate(trigger => {
        if (trigger === 'online') {
          Object.defineProperty(navigator, 'onLine', {
            configurable: true,
            value: true
          });
          window.dispatchEvent(new Event('online'));
        } else {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'visible'
          });
          document.dispatchEvent(new Event('visibilitychange'));
        }
      }, trigger);
    } else {
      await page.clock.fastForward(
        trigger === 'timer' ? 5 * 60 * 1000 : 60 * 1000
      );
      if (trigger === 'focus') {
        await expect(button).toHaveCount(0);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      }
    }
    await page.clock.runFor(200);
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Обновить');
    expect(
      await page.evaluate(() =>
        (window as any).updateCalls.some((command: string) =>
          ['plugin:updater|install', 'desktop_restart'].includes(command)
        )
      )
    ).toBe(false);
  });
}

test('Tauri: фоновая загрузка скрыта, кнопка появляется только для готового пакета', async ({
  page
}) => {
  await openProfile(page, 'slow-download');
  await page.evaluate(async () => {
    const win = window as any;
    win.profileQrFixture.showUpdateBanner();
  });
  const button = page.locator('.menu-update-button');
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect
    .poll(() =>
      page.evaluate(() => typeof (window as any).resumeUpdateDownload)
    )
    .toBe('function');
  await expect(button).toHaveCount(0);
  await expect(action).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).updateCalls)).not.toContain(
    'plugin:updater|install'
  );
  await page.evaluate(() => {
    (window as any).resumeUpdateDownload();
  });
  await expect(button).toBeVisible();
  await expect(button).toHaveText('Обновить');
  await expect(button).toBeEnabled();
  await expect(action).toHaveText('Обновить');
  expect(await page.evaluate(() => (window as any).updateCalls)).not.toContain(
    'plugin:updater|install'
  );
});

test('Tauri: ошибка фоновой загрузки скрывает кнопку; повтор в профиле готовит пакет', async ({
  page
}) => {
  await openProfile(page, 'bad-signature');
  await page.evaluate(() =>
    (window as any).profileQrFixture.showUpdateBanner()
  );
  const button = page.locator('.menu-update-button');
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect(action).toHaveText('Проверить');
  await expect(button).toHaveCount(0);
  await expect(page.locator('.menu-profile__update-description')).toContainText(
    'Не удалось проверить пакет обновления'
  );
  await page.evaluate(() => {
    (window as any).updateMode = 'available';
  });
  await action.click();
  await expect(button).toHaveText('Обновить');
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.includes('plugin:updater|install')
    )
  ).toBe(false);
});

test('Профиль Tauri: повреждённый пакет не становится готовым к установке', async ({
  page
}) => {
  await openProfile(page, 'bad-signature');
  await expect(
    page.getByText(
      'Не удалось проверить пакет обновления. Попробуйте обновиться позже.',
      { exact: true }
    )
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.includes('plugin:updater|install')
    )
  ).toBe(false);
});

test('Профиль Tauri: звонок и передача откладывают установку скачанного пакета', async ({
  page
}) => {
  await openProfile(page);
  const action = page.getByTestId('Fixture-MenuProfilePanel-UpdateAction');
  await expect(action).toHaveText('Обновить');
  await page.evaluate(async () => {
    const path = '/src/services/useCallState.ts';
    const state = await import(/* @vite-ignore */ path);
    state.open.value = true;
  });
  await action.click();
  await expect(
    page.getByText(
      'Обновление готово. Завершите звонок, затем установите его.',
      { exact: true }
    )
  ).toBeVisible();
  await page.evaluate(async () => {
    const callPath = '/src/services/useCallState.ts';
    const activityPath = '/src/services/web-update-activity.ts';
    (await import(/* @vite-ignore */ callPath)).open.value = false;
    (window as any).finishUpdateOperation = (
      await import(/* @vite-ignore */ activityPath)
    ).deferWebUpdateReload();
  });
  await action.click();
  await expect(
    page.getByText('Дождитесь завершения отправки или скачивания файлов.', {
      exact: true
    })
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).updateCalls.includes('plugin:updater|install')
    )
  ).toBe(false);
  await page.evaluate(() => (window as any).finishUpdateOperation());
  await action.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).updateCalls.includes('plugin:updater|install')
      )
    )
    .toBe(true);
});
