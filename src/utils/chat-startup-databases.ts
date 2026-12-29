interface DatabaseSchema {
  version: number;
  stores: Record<string, string | string[]>;
}

const schemas: Record<string, DatabaseSchema> = {
  'chat-offline-state-db': {
    version: 2,
    stores: { entities: 'cacheKey' }
  },
  'chat-sync-shadow-db': {
    version: 3,
    stores: {
      eventLog: 'id',
      topicSnapshots: 'cacheKey',
      topicPreviews: 'cacheKey',
      readStates: 'cacheKey',
      syncMeta: 'key'
    }
  },
  'chat-topic-messages-db': {
    version: 7,
    stores: {
      topicMessages: 'cacheKey',
      pinnedMessages: 'cacheKey',
      pinCommentTopics: 'cacheKey',
      pendingUploads: 'cacheKey',
      pendingUploadMeta: 'cacheKey',
      pendingUploadChunks: ['cacheKey', 'chunkIndex']
    }
  }
};

const connections = new Map<string, Promise<IDBDatabase | null>>();

const INDEXED_DB_RESET_EPOCH = 'chat-client-indexeddb-reset-2026-04-29-v1';
const INDEXED_DB_RESET_DONE_KEY = 'chat.indexeddb.reset.done';
const INDEXED_DB_NAMES = [
  'chat-sync-shadow-db',
  'chat-topic-messages-db',
  'chat-offline-state-db',
  'chat-media-blob-cache-db'
];
// В chat-messages-db хранятся история ИИ и исходники поручений, её сохраняем.

const resetKey = (name: string): string =>
  `${INDEXED_DB_RESET_DONE_KEY}.${name}`;

const resetCache = async (name: string): Promise<boolean> => {
  const key = resetKey(name);

  if (localStorage.getItem(key) === INDEXED_DB_RESET_EPOCH) {
    return true;
  }

  const deleted = await new Promise<boolean>(resolve => {
    const request = indexedDB.deleteDatabase(name);

    request.onsuccess = () => resolve(true);
    request.onerror = () => {
      console.warn(`Не удалось очистить кэш ${name}`);
      resolve(false);
    };
    request.onblocked = () => {
      // После закрытия другой вкладки запрос продолжится.
      console.warn(`Очистка кэша ${name} ожидает закрытия другого подключения`);
    };
  });

  if (deleted) {
    // При перезапуске повторяем только незавершённые удаления.
    localStorage.setItem(key, INDEXED_DB_RESET_EPOCH);
  }

  return deleted;
};

export const runIndexedDbResetIfNeeded = async (): Promise<void> => {
  if (
    typeof indexedDB === 'undefined' ||
    typeof localStorage === 'undefined' ||
    localStorage.getItem(INDEXED_DB_RESET_DONE_KEY) === INDEXED_DB_RESET_EPOCH
  ) {
    return;
  }

  // IndexedDB упорядочивает запросы к каждой базе. Ставим все удаления
  // в очередь до первого открытия баз, чтобы сохранить новые отправки.
  const deleted = await Promise.all(INDEXED_DB_NAMES.map(resetCache));

  if (deleted.every(Boolean)) {
    localStorage.setItem(INDEXED_DB_RESET_DONE_KEY, INDEXED_DB_RESET_EPOCH);

    for (const name of INDEXED_DB_NAMES) {
      localStorage.removeItem(resetKey(name));
    }
  }
};

export const openChatDatabase = (name: string): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  const existing = connections.get(name);
  if (existing) return existing;
  const schema = schemas[name];
  if (!schema) return Promise.reject(new Error('Неизвестная база кеша чата'));

  const connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, schema.version);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [storeName, keyPath] of Object.entries(schema.stores)) {
        if (db.objectStoreNames.contains(storeName)) continue;
        const store = db.createObjectStore(storeName, { keyPath });
        if (storeName === 'pendingUploadChunks') {
          store.createIndex('cacheKey', 'cacheKey', { unique: false });
        }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const clear = () => {
        if (connections.get(name) === connection) connections.delete(name);
      };
      db.onversionchange = () => {
        db.close();
        clear();
      };
      db.onclose = clear;
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  connections.set(name, connection);
  void connection.catch(() => {
    if (connections.get(name) === connection) connections.delete(name);
  });
  return connection;
};

export const prepareChatDatabases = (): void => {
  if (
    localStorage.getItem(INDEXED_DB_RESET_DONE_KEY) !== INDEXED_DB_RESET_EPOCH
  )
    return;
  // Открываем те же соединения до импорта Vue, не читая историю и вложения.
  // Схемы общие с сервисами: первый запуск и обновление проходят обычную миграцию.
  void Promise.allSettled(Object.keys(schemas).map(openChatDatabase)).then(
    () => {
      performance.mark('chat-startup:databases-ready');
    }
  );
};
