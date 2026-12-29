import { expect, test } from './fixtures/ai-history';

// Настоящая IndexedDB браузера; ни модель, ни бизнес-сервисы в этих проверках не вызываются.
test.beforeEach(async ({ page }) => {
  await page.route('**/history-storage-fixture', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>История ИИ</title>'
    })
  );
  await page.goto('/history-storage-fixture');
});

test('история сохраняется в порядке вызовов, даже если первое открытие базы задержалось', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, loadMessages } = await import(modulePath);
    const id = `qa-storage-order-${crypto.randomUUID()}`;
    const original = indexedDB.open.bind(indexedDB);
    let release!: () => void;
    let opened = 0;
    indexedDB.open = (...args: Parameters<IDBFactory['open']>) => {
      const request = original(...args);
      opened += 1;
      if (opened === 1) {
        Object.defineProperty(request, 'onsuccess', {
          configurable: true,
          set(handler) {
            request.addEventListener(
              'success',
              event => {
                release = () => handler.call(request, event);
              },
              { once: true }
            );
          }
        });
      }
      return request;
    };
    try {
      const old = [
        { id: 'answer', role: 'assistant', content: 'Первый ответ' }
      ];
      const first = saveMessages(id, old);
      const second = saveMessages(id, []);
      old[0].content = 'Позднее изменение объекта';
      while (!release) await new Promise(resolve => setTimeout(resolve, 0));
      const beforeRelease = opened;
      release();
      await Promise.all([first, second]);
      return { beforeRelease, stored: await loadMessages(id) };
    } finally {
      indexedDB.open = original;
    }
  });
  expect(result.beforeRelease).toBe(1);
  expect(result.stored).toEqual([]);
});

test('снимок сообщения не изменяется во время ожидания базы', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, loadMessages } = await import(modulePath);
    const id = `qa-storage-snapshot-${crypto.randomUUID()}`;
    const messages = [
      { id: 'answer', role: 'assistant', content: 'Сохранённый ответ' }
    ];
    const pending = saveMessages(id, messages);
    messages[0].content = 'Изменён после вызова';
    await pending;
    return (await loadMessages(id))[0].content;
  });
  expect(result).toBe('Сохранённый ответ');
});

test('старая вкладка не возвращает историю предыдущей версии после очистки', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, loadMessages, getChatHistoryGeneration } =
      await import(modulePath);
    const id = `qa-storage-generation-${crypto.randomUUID()}`;
    await saveMessages(
      id,
      [{ id: 'new', role: 'assistant', content: 'Новая история' }],
      1
    );
    const stale = await saveMessages(
      id,
      [{ id: 'old', role: 'assistant', content: 'Старая история' }],
      0
    ).then(
      () => 'unexpected-success',
      () => 'rejected'
    );
    return {
      stale,
      generation: await getChatHistoryGeneration(id),
      content: (await loadMessages(id)).map(
        (message: { content: string }) => message.content
      )
    };
  });
  expect(result).toEqual({
    stale: 'rejected',
    generation: 1,
    content: ['Новая история']
  });
});

test('изменение локальных отметок не теряет серверную версию истории', async ({
  page
}) => {
  const generation = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, getChatHistoryGeneration } = await import(modulePath);
    const id = `qa-storage-metadata-${crypto.randomUUID()}`;
    await saveMessages(id, [], 2);
    await saveMessages(id, []);
    return getChatHistoryGeneration(id);
  });
  expect(generation).toBe(2);
});

test('запоздалое открытие пустого диалога сохраняет первый ответ из другого окна', async ({
  page
}): Promise<void> => {
  const id = crypto.randomUUID();
  const other = await page.context().newPage();

  try {
    await other.route('**/history-storage-fixture', route =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    await other.goto('/history-storage-fixture');

    const initial = await other.evaluate(async chatId => {
      const path = '/src/services/useChatDb.ts';
      const db: typeof import('../src/services/useChatDb') = await import(path);

      await db.ensureInitialChatHistory(chatId);

      return db.getChatHistorySnapshot(chatId);
    }, id);

    expect(initial).toEqual({
      conversationGeneration: 0,
      conversationProtocol: 0,
      messages: []
    });
    await page.evaluate(async chatId => {
      const path = '/src/services/useChatDb.ts';
      const db: typeof import('../src/services/useChatDb') = await import(path);

      await db.saveMessages(
        chatId,
        [{ id: 'first', role: 'assistant', content: 'Файлы сохранены' }],
        0,
        1
      );
    }, id);

    const after = await other.evaluate(async chatId => {
      const path = '/src/services/useChatDb.ts';
      const db: typeof import('../src/services/useChatDb') = await import(path);

      await db.ensureInitialChatHistory(chatId);

      return db.getChatHistorySnapshot(chatId);
    }, id);

    expect(after).toMatchObject({
      conversationGeneration: 0,
      conversationProtocol: 1,
      messages: [{ id: 'first', content: 'Файлы сохранены' }]
    });
  } finally {
    await other.close();
  }
});

test('повторная доставка не дублирует результат и не возвращает очищенную историю', async ({
  page
}): Promise<void> => {
  const result = await page.evaluate(async () => {
    const path = '/src/services/useChatDb.ts';
    const {
      saveMessages,
      appendChatMessages,
      getChatHistorySnapshot
    }: typeof import('../src/services/useChatDb') = await import(path);
    const id = crypto.randomUUID();
    const select: Parameters<typeof appendChatMessages>[3] = (
      history,
      incoming
    ) =>
      incoming.filter(
        item => !history.some(saved => saved.sourceId === item.sourceId)
      );
    const deliver = (): Promise<number> =>
      appendChatMessages(
        id,
        [{ role: 'assistant', content: 'Готово', sourceId: 'watch:one' }],
        2,
        select
      );

    await saveMessages(id, [], 2, 1);
    const counts = await Promise.all([deliver(), deliver()]);
    const before = await getChatHistorySnapshot(id);

    await saveMessages(id, [], 3);
    const stale = await deliver().then(
      () => 'saved',
      () => 'rejected'
    );
    const after = await getChatHistorySnapshot(id);

    return {
      counts,
      protocol: before.conversationProtocol,
      texts: before.messages.map(item => item.content),
      stale,
      generation: after.conversationGeneration,
      cleared: after.messages
    };
  });

  expect(result).toEqual({
    counts: [1, 0],
    protocol: 1,
    texts: ['Готово'],
    stale: 'rejected',
    generation: 3,
    cleared: []
  });
});

test('формат истории сохраняется в своей версии, но не наследуется после очистки', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, getChatHistorySnapshot } = await import(modulePath);
    const id = `qa-storage-protocol-${crypto.randomUUID()}`;
    await saveMessages(id, [], 0, 1);
    await saveMessages(id, []);
    const same = await getChatHistorySnapshot(id);
    await saveMessages(id, [], 1);
    const cleared = await getChatHistorySnapshot(id);
    return { same, cleared };
  });
  expect(result.same.conversationProtocol).toBe(1);
  expect(result.cleared.conversationGeneration).toBe(1);
  expect(result.cleared.conversationProtocol).toBeUndefined();
});

test('начальная загрузка читает сообщения и версию одним снимком при одновременной очистке', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, getChatHistorySnapshot } = await import(modulePath);
    const id = `qa-storage-read-snapshot-${crypto.randomUUID()}`;
    await saveMessages(
      id,
      [{ id: 'old', role: 'assistant', content: 'До очистки' }],
      0
    );
    const get = IDBObjectStore.prototype.get;
    let reads = 0;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (this.transaction.mode === 'readonly' && args[0] === id) {
        reads += 1;
        if (reads === 1) {
          Object.defineProperty(request, 'onsuccess', {
            configurable: true,
            set(handler) {
              request.addEventListener(
                'success',
                event => {
                  // Другая вкладка очищает базу до того, как загруженное состояние применено.
                  void saveMessages(id, [], 1).then(() =>
                    handler.call(request, event)
                  );
                },
                { once: true }
              );
            }
          });
        }
      }
      return request;
    };
    try {
      const snapshot = await getChatHistorySnapshot(id);
      const snapshotReads = reads;
      const staleWrite = await saveMessages(
        id,
        snapshot.messages,
        snapshot.conversationGeneration
      ).then(
        () => 'unexpected-success',
        () => 'rejected'
      );
      return {
        snapshotReads,
        generation: snapshot.conversationGeneration,
        content: snapshot.messages.map(
          (message: { content: string }) => message.content
        ),
        staleWrite,
        current: await getChatHistorySnapshot(id)
      };
    } finally {
      IDBObjectStore.prototype.get = get;
    }
  });
  expect(result).toEqual({
    snapshotReads: 1,
    generation: 0,
    content: ['До очистки'],
    staleWrite: 'rejected',
    current: { messages: [], conversationGeneration: 1 }
  });
});

test('успешный put с откатившейся транзакцией считается ошибкой, следующая запись работает', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, loadMessages } = await import(modulePath);
    const id = `qa-storage-rollback-${crypto.randomUUID()}`;
    const put = IDBObjectStore.prototype.put;
    let shouldAbort = true;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (shouldAbort) {
        shouldAbort = false;
        const transaction = this.transaction;
        request.addEventListener('success', () => transaction.abort(), {
          once: true
        });
      }
      return request;
    };
    try {
      const first = saveMessages(id, [
        { id: 'old', role: 'assistant', content: 'Не сохранён' }
      ]).then(
        () => 'unexpected-success',
        () => 'rejected'
      );
      const second = saveMessages(id, [
        { id: 'new', role: 'assistant', content: 'Сохранён' }
      ]);
      await second;
      return {
        first: await first,
        stored: (await loadMessages(id)).map(
          (message: { content: string }) => message.content
        )
      };
    } finally {
      IDBObjectStore.prototype.put = put;
    }
  });
  expect(result).toEqual({ first: 'rejected', stored: ['Сохранён'] });
});

type HistoryModule = typeof import('../src/services/useChatDb');

type FileDetails = {
  file: boolean;
  name: string;
  type: string;
  modified: number;
  bytes: number[];
};

test('оригинал и миниатюра остаются в истории после сводки и перезагрузки', async ({
  page
}): Promise<void> => {
  const id = await page.evaluate(async (): Promise<string> => {
    const modulePath = '/src/services/useChatDb.ts';
    const { saveMessages, appendChatMessages }: HistoryModule = await import(
      modulePath
    );
    const chatId = 'qa-local-files-' + crypto.randomUUID();
    const file = new File([new Uint8Array([255, 0, 10])], 'Чертёж.bin', {
      type: 'application/octet-stream',
      lastModified: 1700000000000
    });
    const preview = new File([new Uint8Array([5, 7])], 'Вид.png', {
      type: 'image/png',
      lastModified: 1700000001000
    });

    await saveMessages(
      chatId,
      [
        {
          role: 'user',
          content: 'Посмотри чертёж',
          localFiles: [
            {
              file,
              preview,
              projectPath: 'детали/Чертёж.bin',
              previewId: 'p1'
            },
            { file: new File([], 'пустой.txt') }
          ]
        }
      ],
      3,
      1
    );

    await appendChatMessages(
      chatId,
      [{ role: 'assistant', content: 'Готово', sourceId: 'summary' }],
      3,
      (_history, incoming) => incoming
    );

    return chatId;
  });

  await page.reload();

  const result = await page.evaluate(async (chatId): Promise<unknown> => {
    const modulePath = '/src/services/useChatDb.ts';
    const { getChatHistorySnapshot, saveMessages }: HistoryModule =
      await import(modulePath);
    const first = await getChatHistorySnapshot(chatId);

    await saveMessages(chatId, first.messages, first.conversationGeneration);

    const saved = await getChatHistorySnapshot(chatId);
    const [original, empty] = saved.messages[0].localFiles ?? [];
    if (!original?.preview || !empty)
      throw new Error('Не восстановлены файлы.');

    const inspect = async (file: File): Promise<FileDetails> => ({
      file: file instanceof File,
      name: file.name,
      type: file.type,
      modified: file.lastModified,
      bytes: Array.from(new Uint8Array(await file.arrayBuffer()))
    });

    return {
      generation: saved.conversationGeneration,
      protocol: saved.conversationProtocol,
      messages: saved.messages.map(message => message.content),
      file: await inspect(original.file),
      preview: await inspect(original.preview),
      projectPath: original.projectPath,
      previewId: original.previewId,
      empty: [empty.file.name, empty.file.size, empty.preview]
    };
  }, id);

  expect(result).toEqual({
    generation: 3,
    protocol: 1,
    messages: ['Посмотри чертёж', 'Готово'],
    file: {
      file: true,
      name: 'Чертёж.bin',
      type: 'application/octet-stream',
      modified: 1700000000000,
      bytes: [255, 0, 10]
    },
    preview: {
      file: true,
      name: 'Вид.png',
      type: 'image/png',
      modified: 1700000001000,
      bytes: [5, 7]
    },
    projectPath: 'детали/Чертёж.bin',
    previewId: 'p1',
    empty: ['пустой.txt', 0, undefined]
  });
});
