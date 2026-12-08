import { expect, test, type Page } from '@playwright/test';

const inquiry = {
  id: 'fixture-inquiry',
  topic_id: 'fixture-topic',
  name: 'Клиент',
  contacts: {},
  source: { channel: 'widget' },
  manager_ids: [],
  metadata_version: 1
};

async function refresh(page: Page, background = false): Promise<void> {
  await page.evaluate(async background => {
    const manager = await import('/src/composables/useManagerInquiries.ts');
    await manager.refreshManagerInquiries({ background });
  }, background);
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const { useManagerInquiries } = await import(
      '/src/composables/useManagerInquiries.ts'
    );
    const s = useManagerInquiries();
    const { useNotifications } = await import(
      '/src/composables/useNotifications.ts'
    );
    return {
      error: s.refreshError.value,
      allowed: s.allowed.value,
      loading: s.loading.value,
      inquiries: s.inquiries.value.map(row => row.id),
      notifications: useNotifications().state.items.length
    };
  });
}

test.beforeEach(async ({ page }) => {
  test.slow();
  await page.route('**/*', route =>
    ['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname)
      ? route.continue()
      : route.abort()
  );
  await page.route('**/__manager-refresh', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div>'
    })
  );
  await page.route('**/fixture-api/**', route => route.fulfill({ json: [] }));
  await page.route('**/fixture-api/users/me/access', route =>
    route.fulfill({
      json: { userId: 'fixture-user', effective: { client: true, ai: false } }
    })
  );
  await page.route('**/fixture-api/manager/access', route =>
    route.fulfill({ json: { allowed: true } })
  );
  await page.route('**/fixture-api/manager/inquiries?*', route =>
    route.fulfill({ json: [inquiry] })
  );
  await page.goto('/__manager-refresh');
  await page.evaluate(async () => {
    document.cookie = 'authToken=local-manager-fixture;path=/';
    const { setConfig } = await import('/src/services/useConfig.ts');
    setConfig({ CHAT_API_DOMAIN: `${location.origin}/fixture-api` });
    const { setAuthUser } = await import('/src/composables/useAuth.ts');
    setAuthUser({ id: 'fixture-user', initials: 'Тест' } as any);
    const manager = await import('/src/composables/useManagerInquiries.ts');
    const { refreshChatAccess } = await import(
      '/src/composables/useChatAccess.ts'
    );
    await refreshChatAccess();
    await new Promise(resolve => setTimeout(resolve, 0));
    await manager.refreshManagerInquiries();
  });
  expect((await state(page)).inquiries).toEqual(['fixture-inquiry']);
});

test('фоновый сбой сохраняет обращения, не создаёт глобальные плашки и увеличивает паузу', async ({
  page
}) => {
  let requests = 0;
  await page.route('**/fixture-api/manager/inquiries?*', route => {
    requests++;
    return route.fulfill({ status: 503, json: {} });
  });
  // Подменяется только Date: таймеры и сетевые запросы продолжают работать штатно.
  await page.clock.setFixedTime(new Date('2026-12-08T10:00:00Z'));
  for (const [failure, delay] of [
    [1, 10_000],
    [2, 20_000],
    [3, 40_000],
    [4, 60_000]
  ]) {
    await refresh(page, true);
    expect(requests).toBe(failure);
    expect(await state(page)).toMatchObject({
      allowed: true,
      inquiries: ['fixture-inquiry'],
      loading: false,
      notifications: 0
    });
    expect((await state(page)).error).toContain('Не удалось обновить');
    await page.clock.setFixedTime(
      new Date(
        Date.parse('2026-12-08T10:00:00Z') +
          [0, 0, 10_000, 30_000, 70_000][failure] +
          delay -
          1
      )
    );
    await refresh(page, true);
    expect(requests).toBe(failure);
    await page.clock.setFixedTime(
      new Date(
        Date.parse('2026-12-08T10:00:00Z') +
          [0, 10_000, 30_000, 70_000, 130_000][failure]
      )
    );
  }
  await page.route('**/fixture-api/manager/inquiries?*', route =>
    route.fulfill({ json: [inquiry] })
  );
  await refresh(page);
  expect((await state(page)).error).toBe('');
  // Успех снимает паузу: очередной фоновой запрос снова разрешён.
  await page.route('**/fixture-api/manager/inquiries?*', route => {
    requests++;
    return route.fulfill({ json: [inquiry] });
  });
  await refresh(page, true);
  expect(requests).toBe(5);
});

test('ручной повтор обходит паузу, а подтверждённый отзыв доступа очищает данные', async ({
  page
}) => {
  await page.route('**/fixture-api/manager/inquiries?*', route =>
    route.abort('failed')
  );
  await refresh(page, true);
  expect((await state(page)).error).not.toBe('');
  await page.route('**/fixture-api/manager/inquiries?*', route =>
    route.fulfill({ json: [inquiry] })
  );
  await refresh(page);
  expect((await state(page)).error).toBe('');
  await page.route('**/fixture-api/manager/access', route =>
    route.fulfill({ status: 403, json: {} })
  );
  await refresh(page);
  expect(await state(page)).toMatchObject({
    allowed: false,
    inquiries: [],
    error: '',
    notifications: 0
  });
});

test('ошибка явного действия не скрывается вместе с фоновыми сбоями', async ({
  page
}) => {
  await page.route(
    '**/fixture-api/manager/inquiries/fixture-inquiry/metadata',
    route => route.fulfill({ status: 409, json: {} })
  );
  const error = await page.evaluate(async () => {
    const { managerRequest } = await import(
      '/src/composables/useManagerInquiries.ts'
    );
    try {
      await managerRequest('inquiries/fixture-inquiry/metadata', {
        version: 1
      });
    } catch (error) {
      return {
        message: (error as Error).message,
        status: (error as any).status
      };
    }
    return null;
  });
  expect(error).toEqual({
    message: 'Данные обращения изменились другим менеджером',
    status: 409
  });
});

test('ответ старой сессии не меняет обращения новой сессии', async ({
  page
}) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  let started!: () => void;
  const held = new Promise<void>(resolve => {
    started = resolve;
  });
  await page.route('**/fixture-api/manager/inquiries?*', async route => {
    started();
    await gate;
    await route.fulfill({ status: 503, json: {} });
  });
  await page.evaluate(async () => {
    const manager = await import('/src/composables/useManagerInquiries.ts');
    (window as any).oldRefresh = manager.refreshManagerInquiries();
  });
  await held;
  try {
    await page.route('**/fixture-api/users/me/access', route =>
      route.fulfill({
        json: {
          userId: 'fixture-new-user',
          effective: { client: true, ai: false }
        }
      })
    );
    await page.route('**/fixture-api/manager/inquiries?*', route =>
      route.fulfill({ json: [{ ...inquiry, id: 'new-inquiry' }] })
    );
    await page.evaluate(async () => {
      const { setAuthUser } = await import('/src/composables/useAuth.ts');
      const { refreshChatAccess } = await import(
        '/src/composables/useChatAccess.ts'
      );
      setAuthUser({ id: 'fixture-new-user', initials: 'Другой' } as any);
      await refreshChatAccess();
      await new Promise(resolve => setTimeout(resolve, 0));
      const manager = await import('/src/composables/useManagerInquiries.ts');
      await manager.refreshManagerInquiries();
    });
  } finally {
    release();
  }
  await page.evaluate(() => (window as any).oldRefresh);
  expect(await state(page)).toMatchObject({
    error: '',
    inquiries: ['new-inquiry'],
    notifications: 0
  });
});

test('ошибка отображается только в разделе клиентов, кнопка повтора восстанавливает список', async ({
  page,
  isMobile
}, testInfo) => {
  await page.evaluate(async mobile => {
    const { mountPanel } = await import(
      '/e2e/fixtures/manager-refresh-panel.ts'
    );
    mountPanel(mobile);
  }, isMobile);
  await page.addStyleTag({
    content:
      '#app {width: 100%; max-width: 380px; height: 100vh; margin: auto; display: flex} .clients-panel {flex: 1}'
  });
  await refresh(page);
  await page.route('**/fixture-api/manager/inquiries?*', route =>
    route.fulfill({ status: 503, json: {} })
  );
  await refresh(page);
  const error = page.getByTestId('Clients-RefreshError');
  await expect(error).toBeVisible();
  await expect(error).toContainText('Показаны последние загруженные данные');
  expect((await state(page)).notifications).toBe(0);
  expect(await error.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(
    true
  );
  await page.screenshot({
    path: testInfo.outputPath('clients-refresh-error.png')
  });
  await page.route('**/fixture-api/manager/inquiries?*', route =>
    route.fulfill({ json: [inquiry] })
  );
  await error.getByRole('button', { name: 'Обновить обращения' }).click();
  await expect(error).toBeHidden();
});
