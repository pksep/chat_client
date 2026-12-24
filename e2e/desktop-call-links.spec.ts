import { expect, test } from '@playwright/test';

test('новая desktop-ссылка без организации не наследует организацию предыдущего звонка', async ({
  page
}) => {
  test.setTimeout(90_000);
  await page.goto('/e2e/fixtures/call-download.html');
  await page.evaluate(async () => {
    const win = window as any;
    win.isTauri = true;
    win.pendingOpenUrls = [
      'sepchat://invite?callRoom=first&callInvite=first-token&organization=https%3A%2F%2Fold.example.invalid'
    ];
    const { mockIPC, mockWindows } = await import(
      '/node_modules/@tauri-apps/api/mocks.js'
    );
    mockWindows('main');
    mockIPC(
      command =>
        command === 'desktop_get_open_urls'
          ? win.pendingOpenUrls.splice(0)
          : null,
      { shouldMockEvents: true }
    );
    const { initDesktopCallLinks } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadDesktopCallLinks();
    await initDesktopCallLinks();
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        new URL(location.href).searchParams.get('organization')
      )
    )
    .toBe('https://old.example.invalid');
  await page.evaluate(async () => {
    const { emit } = await import('/node_modules/@tauri-apps/api/event.js');
    (window as any).pendingOpenUrls.push(
      'sepchat://invite?callRoom=second&callInvite=second-token'
    );
    await emit('sep-chat://open-urls-available');
  });
  await expect
    .poll(() =>
      page.evaluate(() => new URL(location.href).searchParams.get('callRoom'))
    )
    .toBe('second');
  expect(
    await page.evaluate(() =>
      new URL(location.href).searchParams.get('organization')
    )
  ).toBeNull();
});

test('ссылка из адресной строки вызывает системный протокол до входа и сохраняет веб-fallback', async ({
  page
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hasFocus', {
      configurable: true,
      value: () => true
    });
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (/^(sepchat|intent):/.test(this.href))
        (window as any).selectedAppLink = this.href;
      else click.call(this);
    };
  });
  await page.goto(
    '/?callRoom=shared-room&callInvite=signed%2Btoken&organization=https%3A%2F%2Fexample.invalid'
  );
  await expect
    .poll(() => page.evaluate(() => (window as any).selectedAppLink), {
      timeout: 90_000
    })
    .toBeTruthy();
  await expect(page.getByTestId('DesktopCallInvitePrompt')).toHaveCount(0);
  const android = await page.evaluate(() =>
    /Android/i.test(navigator.userAgent)
  );
  expect(await page.evaluate(() => (window as any).selectedAppLink)).toEqual(
    android
      ? expect.stringMatching(
          /^intent:\/\/chat\.pksep\.ru\/\?callRoom=shared-room.*#Intent;scheme=https;package=sep\.pksep\.app;/
        )
      : 'sepchat://invite?callRoom=shared-room&callInvite=signed%2Btoken&organization=https%3A%2F%2Fexample.invalid'
  );
  expect(
    await page.evaluate(() => localStorage.getItem('chat_auth_session'))
  ).toBeNull();
  await expect
    .poll(() => new URL(page.url()).searchParams.get('callClient'))
    .toBe('web');
  expect(new URL(page.url()).searchParams.get('callInvite')).toBe(
    'signed+token'
  );
  expect(new URL(page.url()).searchParams.get('callClient')).toBe('web');
  await page.reload();
  await expect(page.getByTestId('DesktopCallInvitePrompt')).toHaveCount(0);
});

test('Tauri ставит launch URL в очередь до входа и открывает повторное событие только один раз', async ({
  page
}) => {
  test.setTimeout(60_000);
  await page.goto('/e2e/fixtures/call-download.html');
  const result = await page.evaluate(async () => {
    const win = window as any;
    win.isTauri = true;
    win.openedInvites = [];
    const { mockIPC, mockWindows } = await import(
      '/node_modules/@tauri-apps/api/mocks.js'
    );
    const { emit } = await import('/node_modules/@tauri-apps/api/event.js');
    const launch =
      'sepchat://invite?callRoom=cold-room&callInvite=cold-token&organization=https%3A%2F%2Fexample.invalid';
    const pending = [launch];
    const openLink = async (url: string) => {
      pending.push(url);
      await emit('sep-chat://open-urls-available');
    };
    win.openCallLink = openLink;
    mockWindows('main');
    mockIPC(
      command =>
        command === 'desktop_get_open_urls' ? pending.splice(0) : null,
      { shouldMockEvents: true }
    );
    const { initDesktopCallLinks } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadDesktopCallLinks();
    await initDesktopCallLinks();
    const { flushPendingGroupCallInviteUrl, handleAppUrlOpen } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadCallKit();
    await handleAppUrlOpen({ url: launch });
    await flushPendingGroupCallInviteUrl();
    const beforeLogin = [...win.openedInvites];
    const { ChatSDK } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadChatSDK();
    ChatSDK.prototype.connect = () => new Promise<void>(() => {});
    ChatSDK.prototype.getGroupCallInvitePreview = async (roomId, token) => {
      win.openedInvites.push({ roomId, token });
      return { roomId, title: 'Проверка', participantCount: 0, members: [] };
    };
    const { initializeChat, getChatSDK } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadChat();
    await initializeChat({
      userId: 'me',
      token: 'isolated-test',
      apiUrl: location.origin,
      wsUrl: 'ws://127.0.0.1:65530'
    });
    (getChatSDK() as any).isConnected = () => true;
    await flushPendingGroupCallInviteUrl();
    const beforeProfile = [...win.openedInvites];
    const { authedUser } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadAuth();
    authedUser.value = { id: 'me' } as any;
    return { beforeLogin, beforeProfile };
  });
  expect(result).toEqual({ beforeLogin: [], beforeProfile: [] });
  await expect
    .poll(() => page.evaluate(() => (window as any).openedInvites))
    .toEqual([{ roomId: 'cold-room', token: 'cold-token' }]);
  await page.evaluate(async () => {
    const openLink = (window as any).openCallLink;
    await openLink(
      'sepchat://invite?callRoom=cold-room&callInvite=cold-token&organization=https%3A%2F%2Fexample.invalid'
    );
    await openLink('sepchat://invite?callRoom=warm-room&callInvite=warm-token');
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).openedInvites))
    .toEqual([
      { roomId: 'cold-room', token: 'cold-token' },
      { roomId: 'warm-room', token: 'warm-token' }
    ]);
  await expect.poll(() => new URL(page.url()).search).toBe('');
});

test('Tauri удаляет устаревшее приглашение из URL и не повторяет ошибку после обновления', async ({
  page
}) => {
  test.setTimeout(60_000);
  const route = '/e2e/fixtures/call-download.html';
  let previews = 0;
  let previewStatus = 503;
  await page.route('**/calls/invite-preview?*', request => {
    previews += 1;
    return request.fulfill({ status: previewStatus, json: {} });
  });
  await page.goto(
    `${route}?callRoom=expired-room&callInvite=expired-token&callClient=app&callAppFallback=1&organization=https%3A%2F%2Fexample.invalid&view=chats#selected`
  );
  const openApp = () =>
    page.evaluate(async () => {
      (window as any).isTauri = true;
      const { mockIPC, mockWindows } = await import(
        '/node_modules/@tauri-apps/api/mocks.js'
      );
      mockWindows('main');
      mockIPC(() => null, { shouldMockEvents: true });
      history.replaceState({ selected: true }, '', location.href);

      const { ChatSDK } = await (
        await import('/e2e/fixtures/call-link-modules.ts')
      ).loadChatSDK();
      ChatSDK.prototype.connect = () => new Promise<void>(() => {});
      const { initializeChat, getChatSDK } = await (
        await import('/e2e/fixtures/call-link-modules.ts')
      ).loadChat();
      await initializeChat({
        userId: 'me',
        token: 'isolated-test',
        apiUrl: location.origin,
        wsUrl: 'ws://127.0.0.1:65530'
      });
      (getChatSDK() as any).isConnected = () => true;
      const { authedUser } = await (
        await import('/e2e/fixtures/call-link-modules.ts')
      ).loadAuth();
      authedUser.value = { id: 'me' } as any;
      const { initDesktopCallLinks } = await (
        await import('/e2e/fixtures/call-link-modules.ts')
      ).loadDesktopCallLinks();
      const { restoreInvitedGroupCallFromUrl } = await (
        await import('/e2e/fixtures/call-link-modules.ts')
      ).loadCalls();
      await Promise.all([
        initDesktopCallLinks(),
        restoreInvitedGroupCallFromUrl()
      ]);
      const { useNotifications } = await (
        await import('/e2e/fixtures/call-link-modules.ts')
      ).loadNotifications();
      (window as any).notificationApi = useNotifications();
      return {
        notices: useNotifications().state.items.map(item => item.title),
        historyState: history.state
      };
    });

  expect(await openApp()).toEqual({
    notices: ['Не удалось открыть приглашение'],
    historyState: { selected: true }
  });
  expect(new URL(page.url()).searchParams.get('callRoom')).toBe('expired-room');
  previewStatus = 404;
  expect(
    await page.evaluate(async () => {
      const { state, closeNotification } = (window as any).notificationApi;
      const notice = state.items[0];
      await notice.action.run();
      closeNotification(notice.key);
      return state.items.map((item: any) => item.title);
    })
  ).toEqual(['Звонок завершён']);
  const url = new URL(page.url());
  expect([...url.searchParams]).toEqual([
    ['view', 'chats'],
    ['organization', 'https://example.invalid']
  ]);
  expect(url.pathname).toBe(route);
  expect(url.hash).toBe('#selected');

  await page.reload();
  expect(await openApp()).toEqual({
    notices: [],
    historyState: { selected: true }
  });
  expect(previews).toBe(2);
});

test('Tauri открывает конкретную переписку из обычной веб-ссылки', async ({
  page
}) => {
  await page.goto('/e2e/fixtures/call-download.html');
  await page.evaluate(async () => {
    (window as any).isTauri = true;
    const { mockIPC, mockWindows } = await import(
      '/node_modules/@tauri-apps/api/mocks.js'
    );
    mockWindows('main');
    mockIPC(
      command =>
        command === 'desktop_get_open_urls'
          ? ['sepchat://open?path=%2Fdialogs%2Fperson']
          : null,
      { shouldMockEvents: true }
    );
    const { initDesktopCallLinks } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadDesktopCallLinks();
    await initDesktopCallLinks();
  });
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dialogs/person');
  expect(new URL(page.url()).searchParams.has('token')).toBe(false);
});

test('Tauri восстанавливает приглашение из адреса вебвью macOS и подключается один раз', async ({
  page
}) => {
  await page.goto(
    '/e2e/fixtures/call-download.html?callRoom=direct-room&callInvite=direct-token'
  );
  await page.evaluate(async () => {
    const win = window as any;
    win.isTauri = true;
    win.invitePreviews = 0;
    win.nativeCallJoins = [];

    // Playwright открывает HTTP-страницу, а приложение на macOS видит tauri://localhost.
    const BrowserUrl = URL;
    const replaceState = history.replaceState.bind(history);
    window.URL = class extends BrowserUrl {
      constructor(value: string | URL, base?: string | URL) {
        super(
          value === location.href
            ? `tauri://localhost${location.pathname}${location.search}${location.hash}`
            : value,
          base
        );
      }
    };
    history.replaceState = (state, unused, url) => {
      if (url?.toString().startsWith('tauri://localhost/')) {
        const { pathname, search, hash } = new BrowserUrl(url);
        return replaceState(state, unused, pathname + search + hash);
      }
      return replaceState(state, unused, url);
    };

    const { mockIPC, mockWindows } = await import(
      '/node_modules/@tauri-apps/api/mocks.js'
    );
    mockWindows('main');
    mockIPC(() => null, { shouldMockEvents: true });
    const { ChatSDK } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadChatSDK();
    ChatSDK.prototype.connect = () => new Promise<void>(() => {});
    const { initializeChat, getChatSDK } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadChat();
    await initializeChat({
      userId: 'synthetic-user',
      token: 'synthetic',
      apiUrl: location.origin,
      wsUrl: 'ws://127.0.0.1:65530'
    });
    const sdk = getChatSDK() as any;
    sdk.isConnected = () => true;
    sdk.getGroupCallInvitePreview = async (roomId: string) => {
      win.invitePreviews += 1;
      return { roomId, topicId: 'direct-topic', members: [] };
    };
    sdk.getLiveKitCallStatus = async () => ({
      active: true,
      roomId: 'direct-room',
      topicId: 'direct-topic',
      groupMode: true
    });
    sdk.sendWebSocketEventWithAck = (_event: unknown, payload: unknown) => {
      win.nativeCallJoins.push(payload);
      // Запрос удерживается до подтверждения: настоящие звонки и устройства не используются.
      return new Promise(() => {});
    };
    const { authedUser } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadAuth();
    authedUser.value = { id: 'synthetic-user', name: 'Проверка' } as any;
    win.nativeCallState = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadCallState();
    const { initDesktopCallLinks } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadDesktopCallLinks();
    void initDesktopCallLinks();
  });
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).nativeCallState.isModalVisible.value)
    )
    .toBe(true);
  expect(
    await page.evaluate(() => (window as any).nativeCallState.roomId.value)
  ).toBe('direct-room');
  expect(await page.evaluate(() => (window as any).nativeCallJoins)).toEqual([
    expect.objectContaining({
      roomId: 'direct-room',
      inviteToken: 'direct-token'
    })
  ]);
  expect(await page.evaluate(() => (window as any).invitePreviews)).toBe(1);
  expect(new URL(page.url()).searchParams.has('callInvite')).toBe(false);
});

test('iOS принимает sepchat-приглашение без браузерного диалога и ждёт авторизации', async ({
  page
}) => {
  await page.addInitScript(() => {
    (window as any).CapacitorCustomPlatform = { name: 'ios' };
    (window as any).openedInvites = [];
  });
  await page.route('**/src/services/useLiveKit.ts*', route =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'export const openGroupCallInviteUrl = async url => { window.openedInvites.push(url); return true; };'
    })
  );
  await page.goto('/e2e/fixtures/call-download.html');
  const result = await page.evaluate(async () => {
    const { handleAppUrlOpen, flushPendingGroupCallInviteUrl } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadCallKit();
    await handleAppUrlOpen({
      url: 'sepchat://invite?callRoom=ios-room&callInvite=signed%2Btoken'
    });
    const beforeLogin = [...(window as any).openedInvites];
    const { ChatSDK } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadChatSDK();
    ChatSDK.prototype.connect = () => new Promise<void>(() => {});
    ChatSDK.prototype.getGroupCallInvitePreview = async roomId =>
      ({ roomId }) as any;
    const { initializeChat, getChatSDK } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadChat();
    await initializeChat({
      userId: 'me',
      token: 'synthetic',
      apiUrl: location.origin,
      wsUrl: 'ws://127.0.0.1:65530'
    });
    (getChatSDK() as any).isConnected = () => true;
    await flushPendingGroupCallInviteUrl();
    const { pendingDesktopCallInvite } = await (
      await import('/e2e/fixtures/call-link-modules.ts')
    ).loadDesktopCallLinks();
    return {
      beforeLogin,
      opened: (window as any).openedInvites,
      prompt: pendingDesktopCallInvite.value
    };
  });
  expect(result.beforeLogin).toEqual([]);
  expect(result.opened).toEqual([
    'https://chat.pksep.ru/?callRoom=ios-room&callInvite=signed%2Btoken'
  ]);
  expect(result.prompt).toBeNull();
});
