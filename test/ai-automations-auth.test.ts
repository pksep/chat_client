import { afterAll, beforeEach, expect, mock, test } from 'bun:test';

let cookie: string | null = null;
let stored: string | null = null;
const requests: Array<{ url: string; authorization: string | null }> = [];

mock.module('../src/composables/useLogin', () => ({
  getAuthToken: () => cookie
}));
mock.module('../src/composables/useAuth', () => ({
  getStoredChatAccessToken: () => stored
}));
mock.module('../src/services/useConfig', () => ({
  getConfig: () => ({ CHAT_MASTRA_URL: 'http://localhost:4111/api/' })
}));
mock.module('../src/composables/useChatAccess', () => ({
  fetchWithAiAccess: async (url: string, init: RequestInit) => {
    requests.push({
      url,
      authorization: new Headers(init.headers).get('Authorization')
    });
    return Response.json({ automations: [] });
  }
}));

const {
  fetchAiAutomations, newAutomationMessages, undeliveredMessages
} = await import('../src/services/aiAutomations');
beforeEach(() => {
  cookie = null;
  stored = null;
  requests.length = 0;
});
afterAll(() => mock.restore());

test('при возврате сохраняет события по порядку, без повторов и восстановления уже прочитанных сообщений', (): void => {
  const first = { runId: 'watch-1', completedAt: 100, text: 'Обнаружен дефицит', outcome: 'success' as const };
  const last = { runId: 'watch-2', completedAt: 200, text: 'Риск снят', outcome: 'success' as const };
  const task = {
    id: 'task', title: 'Проверка', task: 'Проверка ПЗ', sessionId: 'session',
    timezone: 'Europe/Moscow', schedule: 'Ежедневно', status: 'active' as const,
    lastRunAt: 210, nextRunAt: 300, lastResult: last, watchResults: [last, first]
  };
  const messages = newAutomationMessages(task);

  expect(messages.map(message => message.content)).toEqual([first.text, last.text]);
  expect(newAutomationMessages(task, 100)).toEqual(messages.slice(1));
  expect(newAutomationMessages(task, 200)).toEqual([]);
  expect(undeliveredMessages(messages.slice(0, 1), messages)).toEqual(messages.slice(1));
  expect(undeliveredMessages(messages, messages)).toEqual([]);
  expect(newAutomationMessages({ ...task, watchResults: undefined })).toEqual(messages.slice(1));
});

test('загружает расписания из сохранённой сессии до восстановления cookie', async () => {
  stored = 'restored-session';
  expect(await fetchAiAutomations()).toEqual([]);
  expect(requests).toEqual([
    {
      url: 'http://localhost:4111/automations',
      authorization: 'Bearer restored-session'
    }
  ]);
});

test('текущий cookie имеет приоритет над сохранённым токеном', async () => {
  cookie = 'current-session';
  stored = 'old-session';
  await fetchAiAutomations();
  expect(requests[0].authorization).toBe('Bearer current-session');
});

test('без сессии не выполняет запрос и сохраняет прежний список', async () => {
  expect(await fetchAiAutomations()).toBeNull();
  expect(requests).toHaveLength(0);
});
