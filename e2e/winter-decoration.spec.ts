import { expect, test, type Page } from './fixtures/ai-history';

const startChat = async (page: Page) => {
  await page.route('http://127.0.0.1:65530/**', route =>
    route.fulfill({ json: [] })
  );
  await page.route('http://127.0.0.1:65530/**/topics?*', route =>
    route.fulfill({
      json: {
        data: [],
        unreadTopics: [],
        meta: { totalItems: 0, totalPages: 1, currentPage: 1 }
      }
    })
  );
  await page.routeWebSocket('ws://127.0.0.1:65530/socket.io/**', socket => {
    socket.onMessage(message => {
      if (typeof message === 'string' && message.startsWith('40')) {
        socket.send('40{"sid":"winter-chat"}');
      }
    });
    socket.send(
      '0{"sid":"winter-fixture","upgrades":[],"pingInterval":120000,"pingTimeout":10000,"maxPayload":1000000}'
    );
  });
  await page.route('http://127.0.0.1:65530/users/me/access', route =>
    route.fulfill({
      json: {
        userId: 'local-install-user',
        effective: { client: true, ai: true },
        access: { client: true, ai: true }
      }
    })
  );
  await page.route('http://127.0.0.1:65530/manager/access', route =>
    route.fulfill({ json: { allowed: true } })
  );
  await page.addInitScript(() => {
    const url = 'http://127.0.0.1:65530';
    sessionStorage.setItem('menu-collapse', 'false');
    localStorage.setItem(
      'chat_runtime_organizations',
      JSON.stringify([
        {
          url,
          config: {
            CHAT_API_DOMAIN: url,
            CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530',
            CHAT_MASTRA_URL: url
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

test('мобильное меню создания открывается поверх поиска и фильтров с новогодним декором', async ({
  page,
  isMobile
}) => {
  test.skip(!isMobile, 'Мобильный список чатов');
  await page.setViewportSize({ width: 360, height: 768 });
  await page.clock.setFixedTime(new Date(2026, 11, 15, 19, 7));
  await page.addLocatorHandler(
    page.locator('dialog.ios-push-modal[open]'),
    dialog => dialog.getByRole('button', { name: 'Настроить позже' }).click()
  );
  await startChat(page);

  const toolbar = page.locator('.mobile-list-container__toolbar:visible');
  await expect(toolbar.locator('.winter-decoration--mobile-menu')).toBeVisible({
    timeout: 60_000
  });
  await expect(toolbar.locator('.chats-toolbar__search')).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Группы' })).toBeVisible();
  const create = toolbar.locator('.chats-toolbar__create-button');
  const menu = page.locator('.chats-toolbar__context-menu:visible');

  for (const [label, dialogClass] of [
    ['Создать чат', 'modal__new-contact'],
    ['Создать группу', 'modal__new-group'],
    ['Создать бота', 'new-bot-mobile']
  ]) {
    await create.tap();
    const action = menu.getByRole('button', { name: label, exact: true });
    await expect(action).toBeVisible();
    await expect
      .poll(() =>
        action.evaluate(button => {
          const { left, top, width, height } = button.getBoundingClientRect();
          return [0.25, 0.5, 0.75].every(offset =>
            button.contains(
              document.elementFromPoint(left + width / 2, top + height * offset)
            )
          );
        })
      )
      .toBe(true);
    await action.tap();
    const dialog = page.locator(`dialog.${dialogClass}[open]`);
    await expect(dialog).toBeVisible();
    await expect(menu).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Назад', exact: true }).tap();
    await expect(dialog).toHaveCount(0);
  }
});

test('новогодние украшения включаются в декабре и исчезают после января без перезагрузки', async ({
  page,
  isMobile,
  browserName
}, info) => {
  test.setTimeout(120_000);
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 1040 });
  await page.clock.setFixedTime(new Date(2026, 10, 30, 12));
  await startChat(page);
  if (!isMobile && browserName === 'chromium') {
    await page
      .getByRole('button', { name: 'Закрыть окно установки' })
      .click({ timeout: 60_000 });
  }
  const container = page.locator(
    isMobile ? '.chats-toolbar__headline:visible' : '#chat-container-image'
  );
  const decoration = container.locator(
    isMobile ? '.winter-decoration' : '.chat-container__winter-corner'
  );
  await expect(container).toBeVisible({ timeout: 60_000 });
  await expect(decoration).toHaveCount(0);

  for (const date of [new Date(2026, 11, 1, 12), new Date(2027, 0, 31, 12)]) {
    await page.clock.setFixedTime(date);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(decoration).toBeVisible();
    await expect(decoration).toHaveCSS('pointer-events', 'none');
    if (isMobile) {
      await expect(page.locator('#chat-container-image')).toHaveCSS(
        'background-color',
        'rgb(255, 255, 255)'
      );
    } else {
      await expect(container).toHaveCSS('background-image', 'none');
      const workspace = await container.boundingBox();
      const corner = await decoration.boundingBox();
      const emptyState = await container
        .locator('.chat__unselected-topic')
        .boundingBox();
      expect(emptyState?.y).toBe(workspace?.y);
      expect(corner?.y).toBe(workspace?.y);
      expect((corner?.x ?? 0) + (corner?.width ?? 0)).toBeCloseTo(
        (workspace?.x ?? 0) + (workspace?.width ?? 0)
      );
    }
  }
  if (browserName === 'chromium') {
    await page.screenshot({
      path: info.outputPath('winter-light.png'),
      scale: 'css'
    });
    await page.evaluate(() =>
      localStorage.setItem('erp-theme-color-scheme', 'theme-dark')
    );
    await page.reload();
    if (!isMobile) {
      await page
        .getByRole('button', { name: 'Закрыть окно установки' })
        .click({ timeout: 60_000 });
    }
    await expect(page.locator('html')).toHaveClass(/theme-dark/);
    await expect(decoration).toHaveCount(1);
    await page.screenshot({
      path: info.outputPath('winter-dark.png'),
      scale: 'css'
    });
  }

  await page.clock.setFixedTime(new Date(2027, 1, 1, 12));
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange'))
  );
  await expect(decoration).toHaveCount(0);
});

test('новогодний декор выровнен в настольном и мобильном меню', async ({
  page,
  isMobile,
  browserName
}, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize(
    isMobile ? { width: 412, height: 844 } : { width: 1440, height: 1040 }
  );
  await page.clock.setFixedTime(new Date(2026, 10, 30, 12));
  await startChat(page);

  const sections = [
    { key: 'calls', button: 'Calls', heading: '.calls-page__headline' },
    {
      key: 'clients',
      button: 'Clients',
      heading: '.clients-panel .chats-toolbar__headline'
    },
    { key: 'ai', button: 'AI', heading: '.ai-menu-panel__header' },
    { key: 'profile', button: 'Profile', heading: '.menu-profile__title' }
  ];
  const selectSection = (button: string) =>
    page.locator(`[data-testid$="MenuBottomNav-${button}"]:visible`).click();

  if (!isMobile) {
    await page
      .getByRole('button', { name: 'Закрыть окно установки' })
      .click({ timeout: 60_000 });

    const menu = page.locator('aside.menu');
    const art = page.locator(
      'aside.menu > img.winter-decoration--desktop-menu'
    );
    await expect(menu).toBeVisible();
    await expect(art).toHaveCount(0);
    await page.clock.setFixedTime(new Date(2026, 11, 1, 12));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(art).toBeVisible({ timeout: 30_000 });
    await expect(art).toHaveJSProperty('naturalWidth', 655);
    await expect(art).toHaveJSProperty('naturalHeight', 141);
    await expect(art).toHaveCSS('pointer-events', 'none');

    const bounds = await menu.boundingBox();
    const image = await art.boundingBox();
    expect(image!.y - bounds!.y).toBe(4);
    expect(image!.x - bounds!.x).toBe(222);
    expect(image!.width).toBeCloseTo(218.21, 1);
    expect(image!.height).toBe(47);

    if (browserName === 'chromium') {
      await menu.screenshot({
        path: info.outputPath('winter-menu-desktop.png')
      });
    }
    for (const { key, button, heading } of sections) {
      await selectSection(button);
      await expect(menu).toHaveAttribute('data-menu-section', key);
      const header = menu.locator(heading);
      await expect(header).toBeVisible();
      await expect(art).toBeVisible();
      const box = await menu.boundingBox();
      const decoration = await art.boundingBox();
      expect(decoration!.y - box!.y).toBe(4);
      expect(decoration!.x - box!.x).toBe(222);
      expect(decoration!.width).toBeCloseTo(218.21, 1);
      expect(decoration!.height).toBe(47);
    }
    await menu.locator('.chats-toolbar__collapse').click();
    await expect(art).toHaveCount(0);
    return;
  }

  const checkHeader = async (selector: string) => {
    const header = page.locator(selector);
    const art = header.locator('img.winter-decoration--mobile-menu');
    await expect(art).toBeVisible();
    await expect(header).toBeInViewport({ ratio: 0.98 });
    await expect(art).toHaveJSProperty('naturalWidth', 290);
    await expect(art).toHaveJSProperty('naturalHeight', 126);
    const geometry = await header.evaluate(element => {
      const box = element.getBoundingClientRect();
      const section = element.closest('.mobile-list-container__section')!;
      const artwork = element
        .querySelector('.winter-decoration--mobile-menu')!
        .getBoundingClientRect();
      const border = parseFloat(getComputedStyle(element).borderBottomWidth);
      const title = element.querySelector('h2')?.getBoundingClientRect();
      const folder = element
        .querySelector('.chats-toolbar__folders-button')
        ?.getBoundingClientRect();
      const settings = element
        .querySelector('.clients-panel__settings')
        ?.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        center: box.left + box.width / 2,
        bottom: box.bottom - border,
        artLeft: artwork.left,
        artRight: artwork.right,
        artCenter: artwork.left + artwork.width / 2,
        artWidth: artwork.width,
        artHeight: artwork.height,
        artTop: artwork.top - section.getBoundingClientRect().top,
        artBottom: artwork.bottom,
        titleRight: title?.right,
        folderLeft: folder?.left,
        settingsLeft: settings?.left
      };
    });
    expect(geometry.artTop).toBeCloseTo(20, 1);
    expect(geometry.bottom - geometry.artBottom).toBeCloseTo(1, 1);
    expect(geometry.artHeight).toBe(42);
    expect(geometry.artLeft).toBeGreaterThan(geometry.left);
    expect(geometry.artRight).toBeLessThan(geometry.right);
    return geometry;
  };

  await expect(page.locator('.chats-toolbar__headline:visible')).toBeVisible({
    timeout: 60_000
  });
  if (browserName === 'webkit') {
    await page
      .getByRole('button', { name: 'Настроить позже' })
      .click({ timeout: 30_000 });
  }
  await page.clock.setFixedTime(new Date(2026, 11, 1, 12));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const chats = await checkHeader('.chats-toolbar__headline:visible');
  expect(chats.artCenter).toBeCloseTo(chats.center, 0);
  expect(chats.artLeft - chats.left).toBeCloseTo(157.75, 1);
  expect(chats.artWidth).toBeCloseTo(96.49, 1);
  if (browserName === 'chromium') {
    await page.screenshot({
      path: info.outputPath('winter-menu-mobile-chats.png')
    });
  }

  await selectSection('AI');
  const aiHeader =
    '.mobile-list-container__section--ai[aria-hidden="false"] .ai-menu-panel__header';
  for (const width of [412, 320, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const ai = await checkHeader(aiHeader);
    const visibleArtLeft = ai.artLeft + (ai.artRight - ai.artLeft) * (19 / 290);
    expect(visibleArtLeft).toBeGreaterThanOrEqual(ai.titleRight!);
    expect(ai.artRight).toBeLessThan(ai.folderLeft!);
    if (width === 412) {
      expect(ai.artLeft - ai.left).toBe(158);
      expect(ai.artWidth).toBeCloseTo(96.49, 1);
      expect(ai.right - ai.folderLeft!).toBeCloseTo(76, 1);
      if (browserName === 'chromium') {
        await page.screenshot({
          path: info.outputPath('winter-menu-mobile-ai.png')
        });
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 844 });
  for (const { key, button, heading } of sections.filter(
    ({ key }) => key !== 'ai'
  )) {
    await selectSection(button);
    const selector = `.mobile-list-container__section--${key}[aria-hidden="false"] ${heading}`;
    const content = await checkHeader(selector);
    expect(content.artCenter).toBeCloseTo(content.center, 0);
    if (key === 'clients') {
      expect(content.settingsLeft).toBeGreaterThan(content.artRight);
    }
  }
});

test('новогодний экран входа показывает мобильную карточку и настольную форму', async ({
  page,
  isMobile,
  browserName
}, info) => {
  test.setTimeout(90_000);
  const url = 'http://127.0.0.1:65530';
  await page.route(`${url}/**`, route =>
    route.request().url().endsWith('/config')
      ? route.fulfill({
          contentType: 'text/plain',
          body: `VITE_CHAT_API_DOMAIN=${url}/api\nVITE_AUTH_WITH_LOGIN=false`
        })
      : route.fulfill({ json: [] })
  );
  await page.clock.setFixedTime(new Date(2027, 0, 31, 12));
  if (!isMobile) await page.setViewportSize({ width: 1920, height: 1120 });

  await page.goto('/');
  const panel = page.locator('.authorization-screen__block');
  const card = page.locator('.authorization-screen__card');
  const artwork = page.locator(
    isMobile
      ? '.authorization-screen__winter--mobile'
      : '.authorization-screen__winter--desktop'
  );
  await expect(artwork).toBeVisible({ timeout: 30_000 });
  await expect(artwork).toHaveCSS('top', isMobile ? '4px' : '10px');
  if (isMobile) {
    expect((await card.boundingBox())?.y).toBe((await panel.boundingBox())?.y);
    const pager = await page
      .locator('.authorization-screen__toolbar')
      .boundingBox();
    const bounds = await panel.boundingBox();
    expect(
      (bounds?.y ?? 0) +
        (bounds?.height ?? 0) -
        (pager?.y ?? 0) -
        (pager?.height ?? 0)
    ).toBeCloseTo(40);
  }
  if (browserName === 'chromium') {
    await page.screenshot({
      path: info.outputPath('winter-organization.png'),
      scale: 'css'
    });
  }
  await page.getByPlaceholder('Введите ссылку').fill(url);
  await page.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(page.getByPlaceholder('Введите пароль')).toBeVisible();
  if (isMobile) {
    await expect(
      page.locator('.authorization-screen__winter-credentials')
    ).toBeVisible();
    await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  } else {
    await expect(artwork).toHaveCSS('top', '128px');
  }
  if (browserName === 'chromium') {
    await page.screenshot({
      path: info.outputPath('winter-credentials.png'),
      scale: 'css'
    });
  }
});
