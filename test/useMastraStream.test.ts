import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test
} from 'bun:test';
import { AI_STREAM_TIMEOUT_MS } from '../src/services/mastraStreamLifecycle';
import type { AIMessage } from '../src/types/messages';
import type { AiActionTask } from '../src/services/aiActionTasks';
import { ref } from 'vue';

type StreamFactory = (signal: AbortSignal) => Response | Promise<Response>;

let streamFactory: StreamFactory = () => {
  throw new Error('Stream factory is not configured');
};
let streamSignal: AbortSignal | undefined;
let streamContext: Record<string, unknown> | undefined;
const savedHistories: AIMessage[][] = [];
const runtimes: Array<{ dispose: () => void }> = [];

const saveChatMessages = mock(
  async (_chatId: string, history: AIMessage[]): Promise<void> => {
    savedHistories.push(JSON.parse(JSON.stringify(history)));
  }
);

const appendChatMessages = mock(
  async (
    ...args: Parameters<
      typeof import('../src/services/useChatDb').appendChatMessages
    >
  ): Promise<number> => {
    const [id, incoming, , select] = args;
    const history = savedHistories.at(-1) ?? [];
    const fresh = select(history, incoming);

    if (fresh.length) await saveChatMessages(id, [...history, ...fresh]);

    return fresh.length;
  }
);

const readSnapshot = mock(
  async (): ReturnType<
    typeof import('../src/services/useChatDb').getChatHistorySnapshot
  > => ({
    messages: savedHistories.at(-1) ?? [],
    conversationGeneration: 0,
    conversationProtocol: 0
  })
);

mock.module('../src/services/useChatDb', () => ({
  saveMessages: saveChatMessages,
  ensureInitialChatHistory: async (id: string): Promise<void> => {
    if (savedHistories.length === 0) await saveChatMessages(id, []);
  },
  appendChatMessages,
  getChatHistorySnapshot: readSnapshot
}));

mock.module('../src/services/useConfig', () => ({
  getConfig: () => ({ CHAT_MASTRA_URL: 'https://mastra.test' })
}));

mock.module('../src/composables/useLogin', () => ({
  getAuthToken: () => 'test-token'
}));

mock.module('../src/composables/useAuth', () => ({
  getAuthUser: () => ({ id: 'test-user' }),
  getChatAuthSession: () => null,
  getStoredChatAccessToken: () => null,
  withAuthResponseRefresh: (request: () => Promise<Response>) => request(),
  ensureAuthorizedResponse: (response: Response) => response
}));

const access = ref({ ai: true, client: false });
mock.module('../src/composables/useChatAccess', () => ({
  requireAiAccess: async () => undefined,
  fetchWithAiAccess: async (
    ...args: Parameters<typeof fetch>
  ): Promise<Response> => {
    const [url, options] = args;

    if (!String(url).endsWith('/agents/test-agent/stream'))
      return fetch(...args);
    if (!options?.signal)
      throw new Error('В запросе отсутствует сигнал отмены');

    streamSignal = options.signal;
    streamContext = JSON.parse(String(options.body)).requestContext;

    return streamFactory(streamSignal);
  },
  useChatAccess: () => ({ access })
}));

mock.module('../src/composables/useNotifications', () => ({
  showErrorNotification: () => undefined
}));

let serverProtocol: 0 | 1 = 0;
let answerCard = false;
let approvalStatus: 'accepted' | 'pending' | 'unknown' = 'unknown';

const checkApproval = mock(async (): Promise<string> => approvalStatus);

mock.module('../src/services/aiConversationHistory', () => ({
  fetchAiApprovalStatus: checkApproval,
  fetchAiConversationState: async () => ({
    deleted: false,
    generation: 0,
    protocol: serverProtocol
  }),
  initializeAiConversation: async () => ({
    deleted: false,
    generation: 0,
    protocol: 0
  }),
  fetchAiConversationTranscript: async () => ({
    protocol: 1,
    generation: 0,
    messages: answerCard && streamContext ? [{
      id: 'card',
      role: 'assistant',
      requestId: streamContext.requestId,
      timestamp: 1,
      content: '',
      pendingToolApprovals: [],
      outputAttachments: [],
      attachments: [],
      activity: { messageId: 'production-card' }
    }] : [],
    tasks: [],
    incompleteMessages: []
  }),
  setAiConversationMessagePin: async () => undefined,
  mutateAiConversation: async () => undefined,
  resetAiConversation: async () => undefined
}));

mock.module('../src/services/aiActionTasks', () => ({
  actionTaskFromEvent: () => null,
  actionTaskSummary: () => '',
  controlAiActionTask: async (
    _baseUrl: string,
    _chatId: string,
    task: AiActionTask
  ): Promise<AiActionTask> => ({ ...task, version: task.version + 1 }),
  fetchAiActionTasks: async () => []
}));

const { useMastra } = await import('../src/services/useMastra');

const delay = (milliseconds: number) =>
  new Promise(resolve => setTimeout(resolve, milliseconds));

const waitFor = async (
  condition: () => boolean,
  timeoutMilliseconds = 1000
) => {
  const deadline = Date.now() + timeoutMilliseconds;
  while (!condition()) {
    if (Date.now() >= deadline)
      throw new Error('Timed out waiting for test condition');
    await delay(1);
  }
};

const createControlledStream = () => {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  let cancelReason: unknown;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(streamController) {
        controller = streamController;
      },
      cancel(reason) {
        cancelled = true;
        cancelReason = reason;
      }
    }),
    { headers: { 'Content-Type': 'text/event-stream' } }
  );

  return {
    response,
    push: (event: Record<string, unknown>) => {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    },
    close: () => controller.close(),
    wasCancelled: () => cancelled,
    cancelReason: () => cancelReason
  };
};

const createRuntime = () => {
  const runtime = useMastra({
    agentId: 'test-agent',
    baseUrl: 'https://mastra.test'
  });
  runtimes.push(runtime);
  return runtime;
};

const shortenStreamTimeout = (milliseconds: number) => {
  const realSetTimeout = globalThis.setTimeout.bind(globalThis);
  return spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: TimerHandler,
    delayMilliseconds?: number,
    ...args: unknown[]
  ) =>
    realSetTimeout(
      callback,
      delayMilliseconds === AI_STREAM_TIMEOUT_MS
        ? milliseconds
        : delayMilliseconds,
      ...args
    )) as typeof setTimeout);
};

beforeEach(() => {
  serverProtocol = 0;
  answerCard = false;
  approvalStatus = 'unknown';
  checkApproval.mockClear();
  savedHistories.length = 0;
  streamSignal = undefined;
  streamContext = undefined;
  streamFactory = () => {
    throw new Error('Stream factory is not configured');
  };
});

afterEach(() => {
  while (runtimes.length) runtimes.pop()?.dispose();
});

describe('useMastra stream lifecycle', () => {
  const prompt: AIMessage = {
    id: 'approval',
    role: 'assistant',
    requestId: 'original',
    content: 'Сохранить изменения?',
    pendingToolApproval: {
      runId: 'run',
      toolCallId: 'tool',
      toolName: 'create',
      args: {}
    }
  };
  const report: AIMessage = {
    sourceId: 'automation:1:summary',
    role: 'assistant',
    content: 'Сводка'
  };
  const question: AIMessage = { id: 'q', role: 'user', content: 'Вопрос' };
  const answer: AIMessage = { id: 'r', role: 'assistant', content: 'Ответ' };

  const openHistory = async (): Promise<ReturnType<typeof useMastra>> => {
    const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });

    runtimes.push(runtime);
    await runtime.waitForHistory();

    return runtime;
  };

  for (const decision of ['approve', 'decline'] as const) {
    test(`обновление другой задачи во время ${decision} сохраняет проверку решения после перезагрузки`, async (): Promise<void> => {
      const task: AiActionTask = {
        id: 'other',
        requestId: 'other-request',
        title: 'Обновить карточку',
        version: 1,
        revision: 1,
        approved: true,
        digest: 'd'.repeat(64),
        status: 'running',
        steps: [],
        completed: 0,
        createdAt: 1,
        updatedAt: 1
      };

      await saveChatMessages('chat', [
        {
          id: 'previous',
          role: 'assistant',
          content: task.title,
          actionTask: task
        },
        prompt
      ]);
      const runtime = await openHistory();
      let release: ((value: Response) => void) | undefined;
      const request = spyOn(globalThis, 'fetch').mockImplementationOnce(
        () =>
          new Promise<Response>(resolve => {
            release = resolve;
          })
      );
      const response = runtime.resolveToolApproval(decision);

      try {
        await waitFor(() => Boolean(release));
        await runtime.resolveActionTask(task.id, 'cancel');
        const stored = savedHistories.at(-1) ?? [];

        expect(stored[0].actionTask?.version).toBe(2);
        expect(stored.some(row => row.pendingToolApproval)).toBe(false);
        expect(stored.at(-1)?.approvalCheck).toEqual({
          promptId: prompt.id,
          approval: prompt.pendingToolApproval,
          decision
        });
        expect(runtime.messages.value.at(-1)?.loading).toBe(true);
        expect(runtime.messages.value.at(-1)?.content).toBe('');

        approvalStatus = 'accepted';
        const restored = await openHistory();

        expect(restored.pendingApproval.value).toBeNull();
        expect(checkApproval).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledTimes(1);
        expect((await restored.resolveToolApproval(decision)).accepted).toBe(
          false
        );
      } finally {
        const stream = createControlledStream();

        stream.push({ type: 'text-delta', payload: { text: 'Готово' } });
        stream.push({ type: 'finish' });
        stream.close();
        release?.(stream.response);
        await response;
        request.mockRestore();
      }

      expect(savedHistories.at(-1)?.at(-1)?.content).toBe('Готово');
      expect(savedHistories.at(-1)?.some(item => item.approvalCheck)).toBe(
        false
      );
    });
  }

  test('сводка закрывает решённый в другой вкладке запрос даже при одновременном закреплении', async (): Promise<void> => {
    await saveChatMessages('chat', [question, prompt]);
    const runtime = await openHistory();
    const closed = { ...prompt, pendingToolApproval: undefined };
    const completed = { ...answer, requestId: prompt.requestId };
    let release: (() => void) | undefined;

    readSnapshot.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => {
        release = resolve;
      });

      return {
        messages: savedHistories.at(-1) ?? [],
        conversationGeneration: 0,
        conversationProtocol: 0
      };
    });
    await saveChatMessages('chat', [question, closed, completed]);

    const append = runtime.appendExternalMessages([report], () => true);

    await waitFor(() => Boolean(release));
    const pin = runtime.toggleMessagePin(0);

    release?.();
    await Promise.all([append, pin]);

    expect(runtime.pendingApproval.value).toBeNull();
    expect(runtime.messages.value.some(row => row.pendingToolApproval)).toBe(
      false
    );
    expect(savedHistories.at(-1)?.some(row => row.pendingToolApproval)).toBe(
      false
    );
    expect(savedHistories.at(-1)?.[0].pinned).toBe(true);
    expect(savedHistories.at(-1)?.map(row => row.content)).toEqual([
      question.content,
      prompt.content,
      completed.content,
      report.content
    ]);
    expect((await openHistory()).pendingApproval.value).toBeNull();
  });

  test('локальная доставка не включает кнопки из кэша серверной переписки', async (): Promise<void> => {
    serverProtocol = 1;
    const runtime = await openHistory();

    await saveChatMessages('chat', [prompt]);
    await runtime.appendExternalMessages([report], () => true);

    expect(runtime.pendingApproval.value).toBeNull();
    expect((await runtime.resolveToolApproval('approve')).accepted).toBe(false);
  });

  test('при отправке подтверждения фоновая сводка не возвращает прежние кнопки', async (): Promise<void> => {
    await saveChatMessages('chat', [question, prompt]);
    const runtime = await openHistory();
    let release: ((value: Response) => void) | undefined;
    const request = spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          release = resolve;
        })
    );
    const response = runtime.resolveToolApproval('approve');

    try {
      await waitFor(() => Boolean(release));
      await runtime.appendExternalMessages([report], () => true);
      await runtime.toggleMessagePin(0);

      expect(runtime.pendingApproval.value).toBeNull();
      expect(savedHistories.at(-1)?.at(-1)?.approvalCheck?.promptId).toBe(
        prompt.id
      );
      expect(savedHistories.at(-1)?.some(row => row.pendingToolApproval)).toBe(
        false
      );
      expect(savedHistories.at(-1)?.filter(row => row.sourceId)).toHaveLength(
        1
      );
      expect((await runtime.resolveToolApproval('approve')).accepted).toBe(
        false
      );
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      release?.(new Response(null, { status: 403 }));
      await response;
      request.mockRestore();
    }

    expect(runtime.pendingApproval.value).toEqual(prompt.pendingToolApproval);
    expect(savedHistories.at(-1)?.some(row => row.approvalCheck)).toBe(false);
  });

  test('после сбоя чтения сводки подтверждение из другой вкладки доступно без перезапуска', async (): Promise<void> => {
    await saveChatMessages('chat', [question]);
    const runtime = await openHistory();

    await saveChatMessages('chat', [question, prompt]);
    readSnapshot.mockRejectedValueOnce(new Error('Сбой чтения'));

    await expect(
      runtime.appendExternalMessages([report], () => true)
    ).rejects.toThrow('Сбой чтения');
    expect(await runtime.appendExternalMessages([report], () => true)).toBe(0);
    expect(runtime.messages.value.map(m => m.content)).toEqual([
      question.content,
      prompt.content,
      report.content
    ]);
    expect(runtime.pendingApproval.value).toEqual(prompt.pendingToolApproval);
  });

  test('повторный сбой чтения после доставки не разрешает потерять ответ при закреплении', async (): Promise<void> => {
    await saveChatMessages('chat', [question]);
    const runtime = await openHistory();

    await saveChatMessages('chat', [question, answer]);
    readSnapshot.mockRejectedValueOnce(new Error('Сбой чтения'));

    await expect(
      runtime.appendExternalMessages([report], () => true)
    ).rejects.toThrow('Сбой чтения');
    readSnapshot.mockRejectedValueOnce(new Error('Повторный сбой'));
    await expect(runtime.toggleMessagePin(0)).rejects.toThrow('Повторный сбой');
    expect(savedHistories.at(-1)).toEqual([question, answer, report]);
    expect(runtime.messages.value[0].pinned).toBeFalsy();

    await runtime.toggleMessagePin(0);
    expect(savedHistories.at(-1)?.[0].pinned).toBe(true);
    expect(runtime.messages.value.map(m => m.content)).toEqual([
      'Вопрос',
      'Ответ',
      'Сводка'
    ]);
    expect(savedHistories.at(-1)?.map(m => m.content)).toEqual([
      'Вопрос',
      'Ответ',
      'Сводка'
    ]);
    expect(await runtime.appendExternalMessages([report], () => true)).toBe(0);
  });

  test('закрепление, ожидающее неудачного чтения сводки, не перезаписывает ответ другой вкладки', async (): Promise<void> => {
    await saveChatMessages('chat', [question]);
    const runtime = await openHistory();

    await saveChatMessages('chat', [question, answer]);
    let fail: ((reason: Error) => void) | undefined;

    readSnapshot.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        })
    );
    const append = runtime.appendExternalMessages([report], () => true);

    await waitFor(() => Boolean(fail));
    const pin = runtime.toggleMessagePin(0);
    const result = Promise.allSettled([append, pin]);

    fail?.(new Error('Сбой чтения'));
    expect((await result).map(row => row.status)).toEqual([
      'rejected',
      'rejected'
    ]);
    expect(savedHistories.at(-1)).toEqual([question, answer, report]);
    expect(runtime.messages.value[0].pinned).toBeFalsy();
    await runtime.deleteMessages([0]);
    expect(savedHistories.at(-1)?.map(m => m.content)).toEqual([
      'Ответ',
      'Сводка'
    ]);
  });

  test('при отказе записи повторяет только фоновый результат и сохраняет параллельное сообщение', async (): Promise<void> => {
    const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });
    runtimes.push(runtime);
    await runtime.waitForHistory();
    const incoming = [{ role: 'assistant' as const, sourceId: 'automation:1:run1', content: 'Готово' }];

    appendChatMessages.mockImplementationOnce(async (): Promise<number> => {
      runtime.messages.value.push({ role: 'user', content: 'Следующий вопрос' });
      await saveChatMessages('chat', runtime.messages.value);

      throw new Error('Диск заполнен');
    });

    await expect(runtime.appendExternalMessages(incoming, () => true)).rejects.toThrow('Диск заполнен');
    expect(runtime.messages.value.map(message => message.content)).toEqual(['Следующий вопрос']);
    expect(await runtime.appendExternalMessages(incoming, () => true)).toBe(1);
    expect(await runtime.appendExternalMessages(incoming, () => true)).toBe(0);
    expect(savedHistories.at(-1)?.map(message => message.content)).toEqual(['Следующий вопрос', 'Готово']);
  });

  test('закрепление во время доставки сохраняет результат и ответ другой вкладки', async (): Promise<void> => {
    const first: AIMessage = { id: 'a', role: 'user', content: 'Отчёт' };
    const second: AIMessage = { id: 'b', role: 'assistant', content: 'Готово' };
    const incoming: AIMessage = {
      sourceId: 'automation:1:report',
      role: 'assistant',
      content: 'Новые данные'
    };

    await saveChatMessages('chat', [first]);
    const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });

    runtimes.push(runtime);
    await runtime.waitForHistory();
    let release: (() => void) | undefined;

    appendChatMessages.mockImplementationOnce(async (): Promise<number> => {
      await new Promise<void>(resolve => {
        release = resolve;
      });

      await saveChatMessages('chat', [first, second, incoming]);

      return 1;
    });

    const append = runtime.appendExternalMessages([incoming], () => true);

    await waitFor(() => Boolean(release));
    const pin = runtime.toggleMessagePin(0);

    release?.();
    expect(await append).toBe(1);
    await pin;

    expect(savedHistories.at(-1)?.map(item => item.content)).toEqual([
      'Отчёт',
      'Готово',
      'Новые данные'
    ]);
    expect(savedHistories.at(-1)?.[0].pinned).toBe(true);
    expect(runtime.messages.value[0].pinned).toBe(true);
    expect(runtime.messages.value.map(item => item.content)).toEqual([
      'Отчёт',
      'Готово',
      'Новые данные'
    ]);
  });

  test('закрытый чат не меняет экран при завершении фоновой записи', async (): Promise<void> => {
    const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });
    runtimes.push(runtime);
    await runtime.waitForHistory();

    const incoming: AIMessage = {
      sourceId: 'automation:1:late',
      role: 'assistant',
      content: 'Готово'
    };
    appendChatMessages.mockImplementationOnce(async (): Promise<number> => {
      runtime.dispose();
      await saveChatMessages('chat', [incoming]);

      return 1;
    });

    expect(await runtime.appendExternalMessages([incoming], () => true)).toBe(
      0
    );
    expect(runtime.messages.value).toEqual([]);
  });

  test('получает из истории карточку без текста вместо ошибки пустого ответа', async (): Promise<void> => {
    serverProtocol = 1;
    answerCard = true;
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    const sending = runtime.sendMessage('Покажи задание 819.2');
    await waitFor(() => Boolean(streamContext));
    stream.push({ type: 'finish' });
    stream.close();

    await sending;
    await waitFor(() => runtime.messages.value.some(message => message.id === 'card'));
    expect(runtime.lastError.value).toBeNull();
    expect(runtime.messages.value.at(-1)?.productionActivity).toEqual({ messageId: 'production-card' });
  });

  for (const decision of ['approve', 'decline'] as const) {
    test(`останавливает ответ сервера после ${decision} по исходному запросу`, async (): Promise<void> => {
      const stream = createControlledStream();
      const request = spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(stream.response)
        .mockResolvedValueOnce(Response.json({ aborted: true }));
      const onApprovalStopped = mock<(text: string) => void>(() => {});
      const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat', onApprovalStopped });
      runtimes.push(runtime);
      await runtime.waitForHistory();
      const pendingToolApproval = { runId: 'run', toolCallId: 'tool', toolName: 'create', args: {} };
      runtime.messages.value.push({
        id: 'approval',
        requestId: 'original',
        role: 'assistant',
        content: 'Сохранить?',
        pendingToolApproval
      });
      runtime.pendingApproval.value = pendingToolApproval;

      try {
        const response = runtime.resolveToolApproval(decision);
        await waitFor(() => request.mock.calls.length === 1);
        stream.push({ type: 'text-delta', payload: { text: 'Ответ' } });
        await waitFor(() => runtime.messages.value.at(-1)?.content === 'Ответ');
        runtime.stopResponse();
        runtime.stopResponse();
        await response;

        expect(request).toHaveBeenCalledTimes(2);
        expect(String(request.mock.calls[1][0])).toEndWith('/agents/test-agent/threads/abort');
        for (const [, options] of request.mock.calls) {
          expect(JSON.parse(String(options?.body)).requestContext).toMatchObject({
            threadId: 'chat', requestId: 'original', conversationGeneration: 0
          });
        }
        expect(runtime.pendingApproval.value).toBeNull();
        expect(runtime.lastError.value).toBeNull();
        if (decision === 'approve') expect(onApprovalStopped).toHaveBeenCalledWith(expect.stringContaining('не отменяет'));
        else expect(onApprovalStopped).not.toHaveBeenCalled();
      } finally {
        request.mockRestore();
      }
    });
  }

  for (const decision of ['approve', 'decline'] as const) {
    for (const [status, stopped, onReload = 'pending'] of [
      ['pending', true],
      ['pending', false],
      ['accepted', true],
      ['accepted', false],
      ['unknown', true],
      ['unknown', false],
      ['unknown', false, 'accepted']
    ] as const) {
      const stopResult = stopped ? 'подтверждена' : 'без подтверждения';
      const recheck = status === 'unknown' ? `, при сверке ${onReload}` : '';

      test(`остановка ${decision} ${stopResult}, решение ${status}${recheck}`, async (): Promise<void> => {
        const request = spyOn(globalThis, 'fetch')
          .mockImplementationOnce(
            async (_url, init) =>
              new Promise<Response>((_, reject) => {
                init?.signal?.addEventListener(
                  'abort',
                  () => reject(init.signal?.reason),
                  { once: true }
                );
              })
          )
          .mockResolvedValueOnce(
            stopped
              ? Response.json({ aborted: true })
              : new Response(null, { status: 503 })
          );
        const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });
        runtimes.push(runtime);
        await runtime.waitForHistory();

        const approval = {
          runId: 'run',
          toolCallId: 'tool',
          toolName: 'create',
          args: {}
        };

        runtime.messages.value.push({
          id: 'approval',
          requestId: 'original',
          role: 'assistant',
          content: 'Сохранить?',
          pendingToolApproval: approval
        });
        runtime.pendingApproval.value = approval;
        approvalStatus = status;

        try {
          const response = runtime.resolveToolApproval(decision);
          await waitFor(() => request.mock.calls.length === 1);
          expect(
            savedHistories.at(-1)?.some(item => item.pendingToolApproval)
          ).toBe(false);
          expect(savedHistories.at(-1)?.at(-1)?.approvalCheck?.promptId).toBe(
            'approval'
          );
          runtime.stopResponse();

          expect(runtime.preparationStatus.value).toBe('Останавливаю ответ');

          const result = await response;

          expect(request).toHaveBeenCalledTimes(2);
          expect(checkApproval).toHaveBeenCalledTimes(1);
          expect(checkApproval).toHaveBeenCalledWith(
            expect.any(String),
            'chat',
            {
              runId: 'run',
              toolCallId: 'tool',
              generation: 0,
              requestId: 'original'
            }
          );
          expect(result.responseText).toBeNull();
          expect(runtime.messages.value.some(message => message.loading)).toBe(
            false
          );
          const stopNotice = 'Сервер не подтвердил остановку ответа.';
          const notices = (messages: AIMessage[]): number =>
            messages.filter(item => item.content.includes(stopNotice)).length;

          expect(runtime.lastError.value?.includes(stopNotice) ?? false).toBe(
            !stopped
          );
          expect(notices(runtime.messages.value)).toBe(stopped ? 0 : 1);
          expect(notices(savedHistories.at(-1) ?? [])).toBe(stopped ? 0 : 1);

          if (status === 'pending') {
            expect(runtime.pendingApproval.value).toEqual(approval);
            expect(savedHistories.at(-1)?.[0]?.pendingToolApproval).toEqual(
              approval
            );
          } else {
            expect(runtime.lastError.value).toContain(
              status === 'accepted'
                ? 'Сервер получил решение'
                : 'получил ли сервер решение'
            );
            expect(runtime.pendingApproval.value).toBeNull();
            expect(
              savedHistories
                .at(-1)
                ?.some(message => message.pendingToolApproval)
            ).toBe(false);
            expect(savedHistories.at(-1)?.at(-1)?.content).toBe(
              runtime.lastError.value
            );
          }

          runtime.dispose();
          approvalStatus = onReload;
          const reopened = useMastra({ agentId: 'test-agent', chatId: 'chat' });
          runtimes.push(reopened);
          await reopened.waitForHistory();

          const accepted = status === 'accepted' || onReload === 'accepted';

          expect(reopened.pendingApproval.value).toEqual(
            accepted ? null : approval
          );
          expect(notices(reopened.messages.value)).toBe(stopped ? 0 : 1);
          expect(notices(savedHistories.at(-1) ?? [])).toBe(stopped ? 0 : 1);
          expect(
            reopened.messages.value.some(message =>
              message.content.includes('Сервер получил решение')
            )
          ).toBe(accepted);
          expect(checkApproval).toHaveBeenCalledTimes(
            status === 'unknown' ? 2 : 1
          );
          expect(request).toHaveBeenCalledTimes(2);
        } finally {
          request.mockRestore();
        }
      });
    }
  }

  for (const action of ['approve', 'decline', 'stream'] as const) {
    test(`стоп при зависшем запросе ${action} не ждёт заголовков и отклоняет поздний ответ`, async (): Promise<void> => {
      if (action !== 'stream')
        await saveChatMessages('chat', [question, prompt]);

      const expectedChecks = action === 'stream' ? 0 : 1;
      const runtime = await openHistory();
      const late = createControlledStream();
      let release: ((value: Response) => void) | undefined;
      const blocked = (): Promise<Response> =>
        new Promise<Response>(resolve => {
          // Запрос остаётся открытым даже после сигнала отмены.
          release = resolve;
        });

      const request = spyOn(globalThis, 'fetch');

      if (action === 'stream') streamFactory = blocked;
      else request.mockImplementationOnce(blocked);

      request.mockResolvedValueOnce(Response.json({ aborted: true }));
      approvalStatus = 'accepted';

      const sending =
        action === 'stream'
          ? runtime.sendMessage('Проверь остаток')
          : runtime.resolveToolApproval(action);

      try {
        await waitFor(() => Boolean(release));
        runtime.stopResponse();
        await waitFor(() => !runtime.messages.value.some(item => item.loading));
        await sending;

        expect(checkApproval).toHaveBeenCalledTimes(expectedChecks);
        expect(runtime.pendingApproval.value).toBeNull();
        expect(request).toHaveBeenCalledTimes(action === 'stream' ? 1 : 2);
        expect(String(request.mock.calls.at(-1)?.[0])).toEndWith(
          '/threads/abort'
        );

        const history = JSON.stringify(savedHistories.at(-1));

        late.push({ type: 'text-delta', payload: { text: 'Поздний ответ' } });
        release?.(late.response);
        await waitFor(late.wasCancelled);

        expect(JSON.stringify(savedHistories.at(-1))).toBe(history);
        expect(checkApproval).toHaveBeenCalledTimes(expectedChecks);
      } finally {
        release?.(new Response(null, { status: 503 }));
        await sending;
        request.mockRestore();
      }
    });
  }

  for (const failure of ['offline', 'empty', 'busy'] as const) {
    test(`после отправки решения при сбое ${failure} повторно проверяет только статус`, async (): Promise<void> => {
      const request = spyOn(globalThis, 'fetch');

      if (failure === 'offline')
        request.mockRejectedValueOnce(new TypeError('offline'));
      else if (failure === 'busy')
        request.mockResolvedValueOnce(new Response(null, { status: 503 }));
      else {
        const stream = createControlledStream();

        stream.push({ type: 'finish' });
        stream.close();
        request.mockResolvedValueOnce(stream.response);
      }

      const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });
      runtimes.push(runtime);
      await runtime.waitForHistory();
      const approval = {
        runId: 'run',
        toolCallId: 'tool',
        toolName: 'create',
        args: {}
      };

      runtime.messages.value.push({
        id: 'approval',
        requestId: 'original',
        role: 'assistant',
        content: 'Сохранить?',
        pendingToolApproval: approval
      });
      runtime.pendingApproval.value = approval;

      try {
        const result = await runtime.resolveToolApproval('approve');

        expect(request).toHaveBeenCalledTimes(1);
        expect(result.responseText).toBeNull();
        expect(runtime.pendingApproval.value).toBeNull();
        expect(runtime.lastError.value).toContain('получил ли сервер решение');
        expect(checkApproval).toHaveBeenCalledTimes(1);

        approvalStatus = 'pending';
        await runtime.recheckApproval();

        expect(runtime.pendingApproval.value).toEqual(approval);
        expect(runtime.lastError.value).toBeNull();
        expect(runtime.messages.value).toHaveLength(1);
        expect(checkApproval).toHaveBeenCalledTimes(2);
        expect(request).toHaveBeenCalledTimes(1);
      } finally {
        request.mockRestore();
      }
    });
  }

  test('после получения заголовков остановка не превращает пустой ответ в успех', async (): Promise<void> => {
    const stream = createControlledStream();
    const request = spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(stream.response)
      .mockResolvedValueOnce(Response.json({ aborted: true }));
    const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });
    runtimes.push(runtime);
    await runtime.waitForHistory();

    const approval = {
      runId: 'run',
      toolCallId: 'tool',
      toolName: 'create',
      args: {}
    };

    runtime.messages.value.push({
      id: 'approval',
      requestId: 'original',
      role: 'assistant',
      content: 'Сохранить?',
      pendingToolApproval: approval
    });
    runtime.pendingApproval.value = approval;
    approvalStatus = 'accepted';

    try {
      const response = runtime.resolveToolApproval('approve');
      await waitFor(() => stream.response.body?.locked === true);
      runtime.stopResponse();
      await response;

      expect(runtime.pendingApproval.value).toBeNull();
      expect(runtime.lastError.value).toContain('Сервер получил решение');
      expect(savedHistories.at(-1)?.at(-1)?.content).toBe(
        runtime.lastError.value
      );
      expect(
        savedHistories.at(-1)?.some(item => item.pendingToolApproval)
      ).toBe(false);
    } finally {
      request.mockRestore();
    }
  });

  test('перезагрузка во время сверки сохраняет отказ остановки и не повторяет решение', async (): Promise<void> => {
    await saveChatMessages('chat', [question, prompt]);
    const runtime = await openHistory();
    const status = Promise.withResolvers<string>();
    checkApproval.mockImplementationOnce(() => status.promise);
    const request = spyOn(globalThis, 'fetch')
      .mockImplementationOnce(
        async (_url, init) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(init.signal?.reason),
              { once: true }
            );
          })
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const result = runtime.resolveToolApproval('approve');

    try {
      await waitFor(() => request.mock.calls.length === 1);
      runtime.stopResponse();
      await waitFor(() => checkApproval.mock.calls.length === 1);
      const saved = savedHistories.at(-1)?.at(-1);

      expect(saved?.content).toContain('Сервер не подтвердил остановку');
      expect(saved?.approvalCheck?.promptId).toBe(prompt.id);
      runtime.dispose();
      approvalStatus = 'accepted';
      const reopened = await openHistory();
      const content = reopened.messages.value.at(-1)?.content;

      expect(content).toContain('Сервер не подтвердил остановку');
      expect(content).toContain('Сервер получил решение');
      expect(reopened.pendingApproval.value).toBeNull();
      expect(checkApproval).toHaveBeenCalledTimes(2);
      expect(request).toHaveBeenCalledTimes(2);
      status.resolve('pending');
      await result;
      expect(savedHistories.at(-1)?.at(-1)?.content).toBe(content);
      expect(reopened.pendingApproval.value).toBeNull();
    } finally {
      status.resolve('pending');
      await result;
      request.mockRestore();
    }
  });

  test('при остановке до ответа на подтверждение не предлагает повторить запись', async (): Promise<void> => {
    const request = spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async (_url, init) => new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const runtime = useMastra({ agentId: 'test-agent', chatId: 'chat' });
    runtimes.push(runtime);
    await runtime.waitForHistory();
    const pendingToolApproval = { runId: 'run', toolCallId: 'tool', toolName: 'create', args: {} };
    runtime.messages.value.push({
      id: 'approval', requestId: 'original', role: 'assistant', content: 'Сохранить?', pendingToolApproval
    });
    runtime.pendingApproval.value = pendingToolApproval;

    try {
      const response = runtime.resolveToolApproval('approve');
      await waitFor(() => request.mock.calls.length === 1);
      runtime.stopResponse();
      await response;

      expect(request).toHaveBeenCalledTimes(2);
      expect(runtime.pendingApproval.value).toBeNull();
      expect(runtime.messages.value.some(item => item.pendingToolApproval)).toBe(false);
      expect(runtime.lastError.value).toContain('Сервер не подтвердил');
      expect(runtime.lastError.value).toContain('не отменяет');
    } finally {
      request.mockRestore();
    }
  });

  test('кнопка подтверждения отправляет решение и возвращает текст результата', async (): Promise<void> => {
    const stream = createControlledStream();
    const request = spyOn(globalThis, 'fetch').mockResolvedValue(
      stream.response
    );
    const runtime = createRuntime();
    runtime.pendingApproval.value = {
      runId: 'run',
      toolCallId: 'tool',
      toolName: 'create',
      args: {}
    };
    try {
      const approving = runtime.resolveToolApproval('approve');
      await waitFor(() => request.mock.calls.length === 1);
      const body = JSON.parse(String(request.mock.calls[0][1]?.body));
      expect(body.requestContext.approvalMode).toBe('strict');
      expect(body.toolCallId).toBe('tool');
      stream.push({ type: 'text-delta', payload: { text: 'Сборка создана.' } });
      stream.push({ type: 'finish' });
      stream.close();
      await expect(approving).resolves.toMatchObject({
        accepted: true,
        responseText: 'Сборка создана.'
      });
    } finally {
      request.mockRestore();
    }
  });

  test('после finish завершает ответ даже при открытом соединении и отбрасывает поздний текст', async (): Promise<void> => {
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    let completed = 0;
    const sending = runtime.sendMessage('Проверь результат', () => {
      completed++;
    });

    await waitFor(() => Boolean(streamSignal));
    stream.push({ type: 'step-finish' });
    stream.push({ type: 'text-delta', payload: { text: 'Готово' } });
    stream.push({ type: 'finish' });
    stream.push({ type: 'text-delta', payload: { text: 'Лишний текст' } });

    await waitFor(() => completed === 1);
    expect(await sending).toEqual({ accepted: true, responseText: 'Готово' });
    expect(savedHistories.at(-1)?.at(-1)).toMatchObject({
      content: 'Готово',
      loading: false
    });
    expect(stream.wasCancelled()).toBe(true);
    expect(stream.response.body?.locked).toBe(false);
    expect(streamSignal?.aborted).toBe(false);
  });

  test('буферизует текст, сохраняет его с debounce и не пишет loading-placeholder', async () => {
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    let finishCalls = 0;
    const sending = runtime.sendMessage('Привет', () => {
      finishCalls += 1;
    });

    await waitFor(() => Boolean(streamSignal));
    expect(finishCalls).toBe(0);
    const savesBeforeText = savedHistories.length;
    expect(
      savedHistories.every(history =>
        history.every(
          message =>
            message.loading !== true &&
            !(
              message.role === 'assistant' &&
              String(message.content || '').length === 0
            )
        )
      )
    ).toBe(true);

    stream.push({ type: 'text-delta', payload: { text: 'О' } });
    stream.push({ type: 'text-delta', payload: { text: 'т' } });
    stream.push({ type: 'text-delta', payload: { text: 'вет' } });

    await waitFor(
      () =>
        runtime.messages.value.find(message => message.role === 'assistant')
          ?.content === 'Ответ'
    );
    expect(savedHistories).toHaveLength(savesBeforeText);
    await waitFor(() => savedHistories.length === savesBeforeText + 1);

    stream.push({ type: 'finish' });
    stream.close();
    const result = await sending;

    expect(result).toEqual({ accepted: true, responseText: 'Ответ' });
    expect(finishCalls).toBe(1);
    expect(stream.wasCancelled()).toBe(false);
    expect(savedHistories.at(-1)?.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'Ответ',
      loading: false
    });
  });

  test('не вызывает onFinish при отмене до получения stream', async () => {
    const externalController = new AbortController();
    let requestStarted = false;
    streamFactory = signal => {
      requestStarted = true;
      return new Promise((_resolve, reject) => {
        const rejectWithReason = () => reject(signal.reason);
        if (signal.aborted) rejectWithReason();
        else signal.addEventListener('abort', rejectWithReason, { once: true });
      });
    };
    const runtime = createRuntime();
    let finishCalls = 0;
    const sending = runtime.sendMessage(
      'Отмени запрос',
      () => {
        finishCalls += 1;
      },
      externalController.signal
    );

    await waitFor(() => requestStarted && Boolean(streamSignal));
    const reason = new DOMException('Отменено пользователем', 'AbortError');
    externalController.abort(reason);
    const result = await sending;

    expect(result).toEqual({ accepted: true, responseText: null });
    expect(streamSignal).not.toBe(externalController.signal);
    expect(streamSignal?.aborted).toBe(true);
    expect(streamSignal?.reason).toBe(reason);
    expect(finishCalls).toBe(0);
    expect(runtime.messages.value.at(-1)?.loading).toBe(false);
  });

  test('отменяет чтение stream тем же controller и вызывает onFinish после cancel', async () => {
    const stream = createControlledStream();
    const externalController = new AbortController();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    let finishCalls = 0;
    let wasCancelledAtFinish = false;
    const sending = runtime.sendMessage(
      'Отмени ответ',
      () => {
        finishCalls += 1;
        wasCancelledAtFinish = stream.wasCancelled();
      },
      externalController.signal
    );

    await waitFor(() => Boolean(streamSignal));
    const reason = new DOMException('Отменено пользователем', 'AbortError');
    externalController.abort(reason);
    const result = await sending;

    expect(result).toEqual({ accepted: true, responseText: null });
    expect(streamSignal?.reason).toBe(reason);
    expect(stream.wasCancelled()).toBe(true);
    expect(wasCancelledAtFinish).toBe(true);
    expect(finishCalls).toBe(1);
    expect(runtime.messages.value.at(-1)?.loading).toBe(false);
  });

  test('стоп останавливает один запрос, сохраняет частичный ответ и не мешает следующему сообщению', async (): Promise<void> => {
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    const abort = spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ aborted: true })
    );

    try {
      const sending = runtime.sendMessage('Покажи спецификацию');

      await waitFor(() => Boolean(streamSignal));
      stream.push({ type: 'text-delta', payload: { text: 'Найдено 5 строк' } });
      await waitFor(
        () => runtime.messages.value.at(-1)?.content === 'Найдено 5 строк'
      );

      runtime.stopResponse();
      runtime.stopResponse();
      await sending;

      expect(abort).toHaveBeenCalledTimes(1);
      expect(String(abort.mock.calls[0][0])).toEndWith(
        '/agents/test-agent/threads/abort'
      );
      expect(streamContext?.requestId).toBeString();
      expect(streamContext?.threadId).toBeString();
      expect(JSON.parse(String(abort.mock.calls[0][1]?.body))).toMatchObject({
        threadId: streamContext?.threadId,
        requestContext: {
          threadId: streamContext?.threadId,
          requestId: streamContext?.requestId,
          conversationGeneration: 0
        }
      });
      expect(streamSignal?.aborted).toBe(true);
      expect(stream.wasCancelled()).toBe(true);
      expect(runtime.lastError.value).toBeNull();
      expect(savedHistories.at(-1)?.at(-1)).toMatchObject({
        content: 'Найдено 5 строк',
        loading: false
      });

      const previousId = streamContext?.requestId;
      streamFactory = () =>
        new Response(
          'data: {"type":"text-delta","payload":{"text":"Готово"}}\n\n' +
            'data: {"type":"finish"}\n\n',
          { headers: { 'Content-Type': 'text/event-stream' } }
        );

      const next = await runtime.sendMessage('Покажи только первую строку');
      expect(next.responseText).toBe('Готово');
      expect(streamContext?.requestId).not.toBe(previousId);
      expect(streamSignal?.aborted).toBe(false);
    } finally {
      abort.mockRestore();
    }
  });

  test('стоп до первого слова повторяет запрос при задержке регистрации и убирает пустой ответ', async (): Promise<void> => {
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    const abort = spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ aborted: true }));

    try {
      const sending = runtime.sendMessage('Покажи карточку сборки');

      await waitFor(() => Boolean(streamSignal));
      runtime.stopResponse();

      expect(runtime.preparationStatus.value).toBe('Останавливаю ответ');
      await sending;

      expect(abort).toHaveBeenCalledTimes(2);
      expect(abort.mock.calls[0][1]?.body).toBe(abort.mock.calls[1][1]?.body);
      expect(streamSignal?.aborted).toBe(true);
      expect(runtime.wasResponseStopped()).toBe(true);
      expect(runtime.lastError.value).toBeNull();
      expect(runtime.messages.value.map(message => message.role)).toEqual([
        'user'
      ]);
      expect(savedHistories.at(-1)?.map(message => message.role)).toEqual([
        'user'
      ]);

      const next = createControlledStream();
      streamFactory = () => next.response;
      next.push({ type: 'text-delta', payload: { text: 'Карточка открыта' } });
      next.push({ type: 'finish' });
      next.close();

      await runtime.sendMessage('Покажи деталь');

      expect(runtime.wasResponseStopped()).toBe(false);
      expect(runtime.preparationStatus.value).not.toBe('Останавливаю ответ');
      expect(runtime.messages.value.at(-1)?.content).toBe('Карточка открыта');
    } finally {
      abort.mockRestore();
    }
  });

  test('сообщает об отсутствии подтверждения остановки от сервера', async (): Promise<void> => {
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    const abort = spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 503 })
    );

    try {
      const sending = runtime.sendMessage('Покажи деталь');

      await waitFor(() => Boolean(streamSignal));
      runtime.stopResponse();
      await sending;

      expect(abort).toHaveBeenCalledTimes(1);
      expect(streamSignal?.aborted).toBe(true);
      expect(runtime.lastError.value).toContain(
        'Сервер не подтвердил остановку'
      );
      expect(runtime.messages.value.map(message => message.role)).toEqual([
        'user'
      ]);
    } finally {
      abort.mockRestore();
    }
  });

  test('прерывает зависший stream по timeout и завершает callback после cancel', async () => {
    const timeoutSpy = shortenStreamTimeout(10);
    const stream = createControlledStream();
    streamFactory = () => stream.response;
    const runtime = createRuntime();
    let finishCalls = 0;
    let wasCancelledAtFinish = false;

    try {
      const result = await runtime.sendMessage('Жди ответ', () => {
        finishCalls += 1;
        wasCancelledAtFinish = stream.wasCancelled();
      });

      expect(result).toEqual({ accepted: true, responseText: null });
      expect(streamSignal?.aborted).toBe(true);
      expect(streamSignal?.reason).toMatchObject({ name: 'TimeoutError' });
      expect(stream.wasCancelled()).toBe(true);
      expect(wasCancelledAtFinish).toBe(true);
      expect(finishCalls).toBe(1);
      expect(runtime.messages.value.at(-1)?.loading).toBe(false);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  test('очищает production timeout после штатного завершения stream', async () => {
    const timeoutSpy = shortenStreamTimeout(15);
    streamFactory = () =>
      new Response(
        'data: {"type":"text-delta","payload":{"text":"Готово"}}\n\n' +
          'data: {"type":"finish"}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } }
      );
    const runtime = createRuntime();

    try {
      const result = await runtime.sendMessage('Ответь');
      expect(result.responseText).toBe('Готово');
      expect(streamSignal?.aborted).toBe(false);
      await delay(30);
      expect(streamSignal?.aborted).toBe(false);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
