import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { setConfig } from '../src/services/useConfig';
import { setAuthToken } from '../src/composables/useLogin';
import { flushTelemetryEvents } from '../src/services/useTelemetry';

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

mock.module('../src/services/usePushNotifications', () => ({
  cleanupPushNotificationsOnLogout: async () => undefined
}));

const globalNames = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'fetch',
  'BroadcastChannel'
] as const;
let originalGlobals: Map<string, PropertyDescriptor | undefined>;
beforeEach(() => {
  originalGlobals = new Map(
    globalNames.map(name => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name)
    ])
  );
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    value: undefined
  });
});
afterEach(() => {
  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  mock.restore();
});

for (const intent of ['manual_user', 'auth_inactive'] as const) {
  test(`${intent}: сохраняет причину выхода и отправляет её только от исходного аккаунта`, async () => {
    const storage = new MemoryStorage();
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: new MemoryStorage()
      });
    }
    let cookie = '';
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        hasFocus: () => true,
        visibilityState: 'visible',
        addEventListener: () => undefined,
        get cookie() {
          return cookie;
        },
        set cookie(value: string) {
          cookie = value.split(';')[0];
        }
      }
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: true }
    });
    const location = {
      href: 'http://chat.test/',
      origin: 'http://chat.test',
      replace: mock(() => undefined)
    };
    const fakeWindow = {
      location,
      localStorage: storage,
      addEventListener: () => undefined
    } as any;
    fakeWindow.top = fakeWindow;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: fakeWindow
    });
    setConfig({
      CHAT_API_DOMAIN: 'http://chat.test/api',
      CHAT_ERP_URL: 'http://erp.test'
    });
    // Новая загрузка страницы имеет собственный флаг завершения сессии.
    const modulePath = `../src/composables/useAuth.ts?logout-test=${intent}`;
    const auth = await import(modulePath);
    const manual = intent === 'manual_user';
    const token = manual
      ? 'test-secret-token'
      : `${btoa(JSON.stringify({ alg: 'RS256', kid: 'test-key' }))}.e30.test-secret-token`;
    const requests: { url: string; body: any; authorization: string | null }[] =
      [];
    globalThis.fetch = mock(
      async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url);
        const authorization = new Headers(init?.headers).get('authorization');
        requests.push({
          url: path,
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
          authorization
        });
        if (path.endsWith('/auth/session')) {
          return new Response(null, {
            status: 401,
            headers: { 'x-request-id': '00000000-0000-0000-0000-000000000001' }
          });
        }
        if (path.endsWith('/auth/refresh')) {
          return Response.json(
            { code: 'CHAT_REFRESH_MISSING' },
            {
              status: 401,
              headers: {
                'x-request-id': '00000000-0000-0000-0000-000000000002'
              }
            }
          );
        }
        if (path.endsWith('/telemetry/events')) {
          if (!manual && authorization === `Bearer ${token}`) {
            return new Response(null, { status: 401 });
          }
          return Response.json({ accepted: 1 });
        }
        return Response.json({ ok: true });
      }
    ) as typeof fetch;
    setAuthToken(token, 900);
    auth.saveChatAuthSession({
      token,
      user: { id: 'user-1' },
      source: manual ? 'legacy' : 'chat_credentials'
    });
    if (!manual) expect(await auth.tryRefreshErpSession()).toBeNull();
    const end =
      intent === 'manual_user'
        ? auth.logoutChatSession
        : auth.handleConfirmedInactiveSession;
    await Promise.all([end(), end()]);
    const logout = requests.filter(r => r.url.endsWith('/auth/logout'));
    expect(logout).toHaveLength(manual ? 1 : 0);
    expect(requests.filter(r => r.url.endsWith('/auth/session'))).toHaveLength(
      manual ? 0 : 1
    );
    const events = requests
      .filter(r => r.url.endsWith('/telemetry/events'))
      .flatMap(r => r.body.events);
    const endEvent = events.find(event => event.name === 'auth.session.ended');
    expect(endEvent).toEqual(
      expect.objectContaining({
        name: 'auth.session.ended',
        traceId: expect.stringMatching(/^logout-/),
        payload: expect.objectContaining({
          reason: manual ? 'manual_user' : 'session_rejected',
          clientIntent: intent,
          clientAttemptId: endEvent?.traceId,
          logoutOnServer: manual,
          sessionSource: manual ? 'legacy' : 'chat_credentials',
          ...(manual
            ? { logoutStatusCode: 200 }
            : {
                statusCode: 401,
                trigger: 'session_check',
                requestId: '00000000-0000-0000-0000-000000000001',
                refreshReason: 'chat_refresh_missing',
                refreshStatusCode: 401,
                refreshRequestId: '00000000-0000-0000-0000-000000000002'
              })
        })
      })
    );
    if (manual)
      expect(logout[0].body).toEqual({
        clientIntent: intent,
        clientAttemptId: endEvent.traceId
      });
    expect(location.replace).toHaveBeenCalledTimes(1);
    if (!manual) {
      const saved = () =>
        globalThis.localStorage.getItem('chat.telemetry.auth-session-end.v1');
      expect(saved()).toContain(endEvent.id);
      expect(saved()).not.toContain('test-secret-token');

      // Заново загружаем телеметрию, затем входим под другим аккаунтом.
      const { flushTelemetryEvents: flushRestored } = await import(
        '../src/services/useTelemetry.ts?logout-reload'
      );
      setAuthToken('other-test-token', 900);
      auth.saveChatAuthSession({
        token: 'other-test-token',
        user: { id: 'user-2' }
      });
      await flushRestored();
      expect(
        requests.some(
          r =>
            r.authorization === 'Bearer other-test-token' &&
            r.body?.events?.some(
              (event: { id: string }) => event.id === endEvent.id
            )
        )
      ).toBe(false);
      expect(saved()).toContain(endEvent.id);

      setAuthToken('renewed-test-token', 900);
      auth.saveChatAuthSession({
        token: 'renewed-test-token',
        user: { id: 'user-1' }
      });
      await flushTelemetryEvents();
      await flushRestored();
      const delivered = requests.find(
        r =>
          r.authorization === 'Bearer renewed-test-token' &&
          r.body?.events?.some(
            (event: { id: string }) => event.id === endEvent.id
          )
      );
      expect(delivered?.body.events).toContainEqual(endEvent);
      expect(saved()).not.toContain(endEvent.id);
    }
  });
}
