import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { getAuthUser, getStoredChatAccessToken } from '../composables/useAuth';
import { getAuthToken } from '../composables/useLogin';
import { getChatAuthSession } from '../utils/stored-chat-session';
import { getConfig } from './useConfig';
import { withNetworkTimeout } from '../utils/network-timeout';
import {
  createTelemetryTabs,
  TELEMETRY_TAB_HEARTBEAT_MS,
  TELEMETRY_TAB_KEY_PREFIX
} from './telemetry-tabs';
import {
  isCalling,
  isIncoming,
  open as isCallOpen,
  roomId as callRoomId
} from './useCallState';
import {
  getTelemetryDeviceContext,
  getTelemetryInstallationId,
  hydrateTelemetryDeviceContext
} from './useTelemetryDevice';
import { getIsVpnActive } from './useVpnStatus';
import {
  getTelemetryLocationContext,
  onTelemetryLocationUnavailable,
  refreshTelemetryLocation
} from './useTelemetryLocation';

export type TelemetryLevel = 'debug' | 'info' | 'warn' | 'error';
export type TelemetryCategory =
  | 'app'
  | 'call'
  | 'upload'
  | 'network'
  | 'chat'
  | 'notification'
  | 'lifecycle';

type TelemetryEventInput = {
  name: string;
  category: TelemetryCategory;
  level?: TelemetryLevel;
  traceId?: string | null;
  entityType?: string;
  entityId?: string | null;
  payload?: Record<string, unknown>;
  context?: Record<string, unknown>;
};

type TelemetryEvent = {
  id: string;
  name: string;
  category: TelemetryCategory;
  level: TelemetryLevel;
  traceId?: string | null;
  sessionId: string;
  entityType?: string;
  entityId?: string | null;
  occurredAt: string;
  payload: Record<string, unknown>;
  context: Record<string, unknown>;
};

const TELEMETRY_BATCH_SIZE = 20;
const TELEMETRY_MAX_BATCH_BYTES = 90 * 1024;
const TELEMETRY_KEEPALIVE_BYTES = 32 * 1024;
const TELEMETRY_EMPTY_BATCH_BYTES = '{"events":[]}'.length;
const telemetryEncoder = new TextEncoder();
const TELEMETRY_MAX_QUEUE_SIZE = 300;
const PERSISTED_NETWORK_TELEMETRY_KEY = 'chat.telemetry.network.pending.v1';
const PERSISTED_NETWORK_TELEMETRY_MAX_SIZE = 180;
const AUTH_SESSION_END_KEY = 'chat.telemetry.auth-session-end.v1';
const AUTH_SESSION_END_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const AUTH_SESSION_END_LIMIT = 20;
const TELEMETRY_FLUSH_DELAY_MS = 2000;
const TELEMETRY_RETRY_DELAY_MS = 10000;
const MAX_STRING_LENGTH = 700;
const MAX_ARRAY_LENGTH = 30;
const MAX_DEPTH = 5;

const shouldPersistTelemetry = (
  event: Pick<TelemetryEvent, 'category' | 'name'> &
    Partial<Pick<TelemetryEvent, 'level'>>
): boolean =>
  event.category === 'network' ||
  event.category === 'upload' ||
  (event.category === 'notification' &&
    event.name === 'notification.error.shown' &&
    event.level === 'error') ||
  (event.category === 'call' &&
    (event.name.startsWith('call.livekit.') ||
      event.level === 'warn' ||
      event.level === 'error')) ||
  (event.category === 'lifecycle' && event.name.startsWith('app.page.')) ||
  (event.category === 'app' && event.name.startsWith('app.update.')) ||
  (event.category === 'chat' &&
    (event.name.startsWith('chat.message_delete.') ||
      event.name === 'chat.message_view.closed' ||
      event.name === 'chat.message_view.hidden' ||
      event.level === 'warn' ||
      event.level === 'error'));

const getPersistedNetworkTelemetry = (): TelemetryEvent[] => {
  if (typeof localStorage === 'undefined') {
    return [];
  }

  try {
    const parsed = JSON.parse(
      localStorage.getItem(PERSISTED_NETWORK_TELEMETRY_KEY) || '[]'
    );

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .filter(
        (event): event is TelemetryEvent =>
          !!event &&
          typeof event === 'object' &&
          typeof event.id === 'string' &&
          typeof event.name === 'string' &&
          typeof event.occurredAt === 'string' &&
          shouldPersistTelemetry(event)
      )
      .slice(-PERSISTED_NETWORK_TELEMETRY_MAX_SIZE);
  } catch {
    // Повреждённые данные диагностики не должны мешать запуску чата.
    return [];
  }
};

const persistNetworkTelemetry = (events: TelemetryEvent[]): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    const networkEvents = events
      .filter(shouldPersistTelemetry)
      .slice(-PERSISTED_NETWORK_TELEMETRY_MAX_SIZE)
      .map(event => {
        const context = { ...event.context };
        // Координаты остаются только в памяти текущего запуска.
        delete context.location;
        return { ...event, context };
      });

    if (networkEvents.length === 0) {
      localStorage.removeItem(PERSISTED_NETWORK_TELEMETRY_KEY);
      return;
    }

    localStorage.setItem(
      PERSISTED_NETWORK_TELEMETRY_KEY,
      JSON.stringify(networkEvents)
    );
  } catch {
    // Хранилище может быть заполнено или недоступно в WebView;
    // очередь в памяти продолжает работать до завершения приложения.
  }
};

let telemetryQueue: TelemetryEvent[] = getPersistedNetworkTelemetry();
let telemetryBatchByteLimit = TELEMETRY_MAX_BATCH_BYTES;
let telemetryFlushTimer: ReturnType<typeof setTimeout> | null = null;
let isTelemetryFlushInFlight = false;

type PendingAuthSessionEnd = {
  userId: string;
  api: string;
  event: TelemetryEvent;
};

let pendingAuthSessionEnds: PendingAuthSessionEnd[] = [];

const readAuthSessionEnds = (): PendingAuthSessionEnd[] => {
  let stored: PendingAuthSessionEnd[] = [];
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(AUTH_SESSION_END_KEY) || 'null'
    );
    if (Array.isArray(parsed)) stored = parsed;
  } catch {
    // В некоторых WebView доступно только хранение в памяти.
  }
  const cutoff = Date.now() - AUTH_SESSION_END_RETENTION_MS;
  const pendingIds = new Set(pendingAuthSessionEnds.map(item => item.event.id));
  return [
    ...stored.filter(item => !pendingIds.has(item?.event?.id)),
    ...pendingAuthSessionEnds
  ]
    .filter(
      item =>
        typeof item?.userId === 'string' &&
        typeof item.api === 'string' &&
        item.event?.name === 'auth.session.ended' &&
        typeof item.event.id === 'string' &&
        Date.parse(item.event.occurredAt) >= cutoff
    )
    .slice(-AUTH_SESSION_END_LIMIT);
};

const writeAuthSessionEnds = (events: PendingAuthSessionEnd[]): void => {
  pendingAuthSessionEnds = events.slice(-AUTH_SESSION_END_LIMIT);
  try {
    localStorage.setItem(
      AUTH_SESSION_END_KEY,
      JSON.stringify(pendingAuthSessionEnds)
    );
    pendingAuthSessionEnds = [];
  } catch {
    // Диагностика не должна препятствовать завершению сессии.
  }
};

export const recordAuthSessionEnd = (
  userId: string,
  apiDomain: string,
  input: Pick<TelemetryEventInput, 'level' | 'traceId' | 'payload'>
): void => {
  const api = apiDomain?.replace(/\/+$/, '');
  if (!api) return;
  const device = getTelemetryDeviceContext();
  const appVersion =
    device.appVersion ||
    (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined);
  const event: TelemetryEvent = {
    id: createUuid(),
    name: 'auth.session.ended',
    category: 'lifecycle',
    level: input.level || 'info',
    traceId: input.traceId,
    sessionId: getTelemetrySessionId(),
    occurredAt: new Date().toISOString(),
    payload: input.payload || {},
    context: {
      platform: Capacitor.getPlatform(),
      runtime: device.runtime,
      os: device.os,
      device: { ...device, appVersion },
      installationId: getTelemetryInstallationId()
    }
  };
  writeAuthSessionEnds([...readAuthSessionEnds(), { userId, api, event }]);
};

export const schedulePendingAuthSessionEnds = (userId?: string): void => {
  const api = getConfig().CHAT_API_DOMAIN?.replace(/\/+$/, '');
  if (
    userId &&
    api &&
    readAuthSessionEnds().some(
      item => item.userId === userId && item.api === api
    )
  ) {
    scheduleTelemetryFlush();
  }
};

const getTelemetryAuthToken = (): string => {
  return getAuthToken() || getStoredChatAccessToken() || '';
};

const createUuid = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const random = (Math.random() * 16) | 0;
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
};

// sessionStorage переживает refresh и копируется при дублировании вкладки.
const telemetryPageInstanceId = `page-${createUuid()}`;
const telemetryTabs = createTelemetryTabs({
  pageInstanceId: telemetryPageInstanceId,
  getStorage: () =>
    typeof window !== 'undefined' && window === window.top
      ? window.localStorage
      : null,
  getState: () => ({
    userId: getAuthUser()?.id ?? null,
    visibility:
      typeof document !== 'undefined' ? document.visibilityState : 'unknown',
    hasFocus: typeof document !== 'undefined' && document.hasFocus(),
    callRoomId: callRoomId.value,
    callState: isIncoming.value
      ? 'incoming'
      : isCalling.value
        ? 'dialing'
        : isCallOpen.value
          ? 'active'
          : 'none'
  })
});

const getTelemetryPageContext = (): Record<string, unknown> => {
  const perf = typeof performance !== 'undefined' ? performance : undefined;
  const navigation = perf?.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;

  return {
    instanceId: telemetryPageInstanceId,
    timeOrigin: perf?.timeOrigin,
    uptimeMs: perf ? Math.round(perf.now()) : undefined,
    navigationType: navigation?.type,
    isTopLevel:
      typeof window !== 'undefined' ? window === window.top : undefined
  };
};

const getTelemetrySessionId = (): string => {
  if (typeof sessionStorage === 'undefined') {
    return `session-${createUuid()}`;
  }

  const key = 'chat.telemetry.sessionId';
  const existing = sessionStorage.getItem(key);

  if (existing) {
    return existing;
  }

  const nextSessionId = `session-${createUuid()}`;
  sessionStorage.setItem(key, nextSessionId);
  return nextSessionId;
};

const sanitizeTelemetryValue = (value: unknown, depth = 0): unknown => {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}...`
      : value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return Number.isNaN(value) ? null : value;
  }

  if (depth >= MAX_DEPTH) {
    return '[max-depth]';
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_LENGTH)
      .map(item => sanitizeTelemetryValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).reduce(
      (acc, [key, item]) => {
        acc[key] = sanitizeTelemetryValue(item, depth + 1);
        return acc;
      },
      {} as Record<string, unknown>
    );
  }

  return String(value);
};

const buildDefaultTelemetryContext = (): Record<string, unknown> => {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const device = getTelemetryDeviceContext();
  const connection = (
    nav as
      | (Navigator & {
          connection?: {
            effectiveType?: string;
            downlink?: number;
            rtt?: number;
            saveData?: boolean;
            type?: string;
          };
        })
      | undefined
  )?.connection;

  return sanitizeTelemetryValue({
    platform: Capacitor.getPlatform(),
    isNative: Capacitor.isNativePlatform(),
    runtime: device.runtime,
    os: device.os,
    osSource: device.osSource,
    installationId: getTelemetryInstallationId(),
    page: getTelemetryPageContext(),
    tabs: telemetryTabs.snapshot(),
    device,
    location: getTelemetryLocationContext(),
    visibility:
      typeof document !== 'undefined' ? document.visibilityState : undefined,
    network: {
      online: nav?.onLine,
      effectiveType: connection?.effectiveType,
      type: connection?.type,
      downlink: connection?.downlink,
      rtt: connection?.rtt,
      saveData: connection?.saveData,
      vpnActive: getIsVpnActive()
    },
    userAgent: nav?.userAgent
  }) as Record<string, unknown>;
};

const scheduleTelemetryFlush = (delayMs = TELEMETRY_FLUSH_DELAY_MS): void => {
  if (telemetryFlushTimer || typeof window === 'undefined') {
    return;
  }

  telemetryFlushTimer = setTimeout(() => {
    telemetryFlushTimer = null;
    void flushTelemetryEvents();
  }, delayMs);
};

const removeTelemetryEvents = (ids: ReadonlySet<string>): void => {
  telemetryQueue = telemetryQueue.filter(event => !ids.has(event.id));
  persistNetworkTelemetry(telemetryQueue);
};

export const flushTelemetryEvents = async (
  reason?: 'unload'
): Promise<void> => {
  if (isTelemetryFlushInFlight) {
    return;
  }

  const token = getTelemetryAuthToken();

  if (!token) {
    return;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    scheduleTelemetryFlush(TELEMETRY_RETRY_DELAY_MS);
    return;
  }

  isTelemetryFlushInFlight = true;
  let sendingAuthEvents = false;

  try {
    const api = getConfig().CHAT_API_DOMAIN?.replace(/\/+$/, '');
    if (!api) {
      scheduleTelemetryFlush(TELEMETRY_RETRY_DELAY_MS);
      return;
    }
    const authEnds = readAuthSessionEnds();
    const session = authEnds.length ? getChatAuthSession() : null;
    const authEvents =
      session?.user?.id && session.token === token
        ? authEnds
            .filter(
              item => item.userId === session.user?.id && item.api === api
            )
            .map(item => item.event)
        : [];
    sendingAuthEvents = authEvents.length > 0;
    const source = sendingAuthEvents ? authEvents : telemetryQueue;
    const removeEvents = (ids: ReadonlySet<string>) => {
      if (sendingAuthEvents) {
        writeAuthSessionEnds(
          readAuthSessionEnds().filter(item => !ids.has(item.event.id))
        );
      } else {
        removeTelemetryEvents(ids);
      }
    };

    const batch: TelemetryEvent[] = [];
    const oversizedIds = new Set<string>();
    let bytes = TELEMETRY_EMPTY_BATCH_BYTES;
    for (const event of source.slice(0, TELEMETRY_BATCH_SIZE)) {
      const eventBytes = telemetryEncoder.encode(
        JSON.stringify(event)
      ).byteLength;
      if (
        eventBytes + TELEMETRY_EMPTY_BATCH_BYTES >
        TELEMETRY_MAX_BATCH_BYTES
      ) {
        oversizedIds.add(event.id);
        continue;
      }

      const nextBytes = bytes + eventBytes + (batch.length > 0 ? 1 : 0);
      const byteLimit = sendingAuthEvents
        ? TELEMETRY_KEEPALIVE_BYTES
        : telemetryBatchByteLimit;
      if (batch.length > 0 && nextBytes > byteLimit) break;
      batch.push(event);
      bytes = nextBytes;
    }
    if (oversizedIds.size > 0) removeEvents(oversizedIds);

    while (batch.length > 0 && getTelemetryAuthToken() === token) {
      const body = JSON.stringify({ events: batch });
      // После ответа 413 меньший пакет уже может пройти при закрытии страницы.
      const keepalive =
        sendingAuthEvents ||
        (reason === 'unload' &&
          telemetryEncoder.encode(body).byteLength <=
            TELEMETRY_KEEPALIVE_BYTES);

      const response = await withNetworkTimeout(
        signal =>
          fetch(`${api}/telemetry/events`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body,
            signal,
            ...(keepalive ? { keepalive: true } : {})
          }),
        TELEMETRY_RETRY_DELAY_MS
      );

      if (response.status === 413 && batch.length > 1) {
        if (!sendingAuthEvents) {
          telemetryBatchByteLimit = Math.min(
            telemetryBatchByteLimit,
            Math.floor(telemetryEncoder.encode(body).byteLength / 2)
          );
        }
        batch.length = Math.ceil(batch.length / 2);
        continue;
      }
      if (
        sendingAuthEvents &&
        (response.status === 401 || response.status === 403)
      ) {
        if (getTelemetryAuthToken() !== token) scheduleTelemetryFlush();
        return;
      }
      if (sendingAuthEvents && response.ok) {
        const result = await response.json();
        if (result?.accepted !== batch.length) {
          throw new Error('Сервер не подтвердил приём событий выхода');
        }
      }
      if (
        response.ok ||
        response.status === 413 ||
        response.status === 401 ||
        response.status === 403
      ) {
        // Удаляем по ID: пока шёл запрос, очередь могла вытеснить старые записи.
        removeEvents(new Set(batch.map(event => event.id)));
        if (response.status === 401 || response.status === 403) return;
        break;
      }
      throw new Error(`Telemetry request failed: ${response.status}`);
    }
  } catch (error) {
    scheduleTelemetryFlush(TELEMETRY_RETRY_DELAY_MS);
  } finally {
    isTelemetryFlushInFlight = false;
  }

  if (telemetryQueue.length > 0 || sendingAuthEvents) {
    scheduleTelemetryFlush();
  }
};

export const recordTelemetryEvent = (input: TelemetryEventInput): void => {
  const event: TelemetryEvent = {
    id: createUuid(),
    name: input.name,
    category: input.category,
    level: input.level || 'info',
    traceId: input.traceId || undefined,
    sessionId: getTelemetrySessionId(),
    entityType: input.entityType,
    entityId: input.entityId || undefined,
    occurredAt: new Date().toISOString(),
    payload: sanitizeTelemetryValue(input.payload || {}) as Record<
      string,
      unknown
    >,
    context: {
      ...buildDefaultTelemetryContext(),
      ...((sanitizeTelemetryValue(input.context || {}) as Record<
        string,
        unknown
      >) || {})
    }
  };

  const evictedEvent =
    telemetryQueue.length >= TELEMETRY_MAX_QUEUE_SIZE
      ? telemetryQueue[0]
      : undefined;
  telemetryQueue = [...telemetryQueue, event].slice(-TELEMETRY_MAX_QUEUE_SIZE);

  // Сохраняем диагностику сбоев до обновления страницы или перезапуска APK.
  if (
    shouldPersistTelemetry(event) ||
    (evictedEvent && shouldPersistTelemetry(evictedEvent))
  ) {
    persistNetworkTelemetry(telemetryQueue);
  }
  scheduleTelemetryFlush(
    input.level === 'error' ? 0 : TELEMETRY_FLUSH_DELAY_MS
  );

  if (
    input.name === 'chat.message_send.start' ||
    input.name === 'upload.message_send.start'
  ) {
    // Получение координат не задерживает отправку сообщения.
    void refreshTelemetryLocation().then(() => {
      recordTelemetryEvent({
        category: input.category,
        name: 'chat.message_send.location',
        traceId: input.traceId,
        entityType: input.entityType,
        entityId: input.entityId,
        payload: {
          topicId: input.payload?.topicId,
          sendOccurredAt: event.occurredAt
        }
      });
    });
  }
};

onTelemetryLocationUnavailable(() => {
  telemetryQueue.forEach(event => {
    if (event.context) delete event.context.location;
  });
  persistNetworkTelemetry(telemetryQueue);
});

export const createTelemetryTraceId = (prefix: string): string =>
  `${prefix}-${Date.now()}-${createUuid().slice(0, 8)}`;

export const getTelemetryErrorPayload = (
  error: unknown
): Record<string, unknown> => {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      errorStack: error.stack,
      errorCode: (error as Error & { code?: string | number }).code
    };
  }

  if (error && typeof error === 'object') {
    const nativeError = error as Record<string, unknown>;
    return {
      errorName: nativeError.name,
      errorMessage:
        typeof nativeError.message === 'string'
          ? nativeError.message
          : String(error),
      errorCode: nativeError.code
    };
  }

  return {
    errorMessage: String(error)
  };
};

export const getFileTelemetryPayload = (
  file: File
): Record<string, unknown> => {
  const extension = file.name.includes('.')
    ? file.name.split('.').pop()?.toLowerCase()
    : undefined;

  return {
    fileSize: file.size,
    fileType: file.type || 'unknown',
    fileExtension: extension,
    isVideo: file.type.startsWith('video/'),
    isImage: file.type.startsWith('image/')
  };
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void hydrateTelemetryDeviceContext();
    recordTelemetryEvent({
      category: 'network',
      name: 'network.online',
      entityType: 'network'
    });
    void flushTelemetryEvents();
  });

  window.addEventListener('offline', () => {
    recordTelemetryEvent({
      category: 'network',
      name: 'network.offline',
      level: 'warn',
      entityType: 'network'
    });
  });

  window.addEventListener('beforeunload', () => {
    recordTelemetryEvent({
      category: 'lifecycle',
      name: 'app.page.before_unload',
      entityType: 'app'
    });
    void flushTelemetryEvents('unload');
  });

  window.addEventListener('pagehide', event => {
    telemetryTabs.suspend();
    recordTelemetryEvent({
      category: 'lifecycle',
      name: 'app.page.hide',
      entityType: 'app',
      payload: { persisted: event.persisted }
    });
    void flushTelemetryEvents('unload');
  });

  window.addEventListener('pageshow', event => {
    telemetryTabs.resume();
    recordTelemetryEvent({
      category: 'lifecycle',
      name: 'app.page.show',
      entityType: 'app',
      payload: { persisted: event.persisted }
    });
  });

  window.addEventListener('error', event => {
    recordTelemetryEvent({
      category: 'app',
      name: 'app.error',
      level: 'error',
      entityType: 'runtime',
      payload: {
        message: event.message,
        source: event.filename,
        line: event.lineno,
        column: event.colno,
        ...getTelemetryErrorPayload(event.error)
      }
    });
  });

  window.addEventListener('unhandledrejection', event => {
    recordTelemetryEvent({
      category: 'app',
      name: 'app.unhandled_rejection',
      level: 'error',
      entityType: 'runtime',
      payload: getTelemetryErrorPayload(event.reason)
    });
  });
}

if (typeof window !== 'undefined' && window === window.top) {
  let previousTabsSignature = '';
  let lastTabsSnapshotAt = 0;
  let tabsChangeTimer: ReturnType<typeof setTimeout> | null = null;
  const recordTabsSnapshot = () => {
    const snapshot = telemetryTabs.snapshot();
    if (snapshot.status !== 'available') return;
    const signature = JSON.stringify({
      userId: getAuthUser()?.id,
      tabs: snapshot.tabs
        ?.map(
          ({
            pageInstanceId,
            visibility,
            hasFocus,
            callRoomId,
            callState,
            presence
          }) => ({
            pageInstanceId,
            visibility,
            hasFocus,
            callRoomId,
            callState,
            presence
          })
        )
        .sort((a, b) => a.pageInstanceId.localeCompare(b.pageInstanceId))
    });
    if (
      signature === previousTabsSignature &&
      Date.now() - lastTabsSnapshotAt < 60_000
    )
      return;
    previousTabsSignature = signature;
    lastTabsSnapshotAt = Date.now();
    recordTelemetryEvent({
      category: 'lifecycle',
      name: 'app.page.tabs_snapshot',
      entityType: 'app',
      payload: snapshot
    });
  };
  const scheduleTabsSnapshot = () => {
    if (tabsChangeTimer) return;
    tabsChangeTimer = setTimeout(() => {
      tabsChangeTimer = null;
      recordTabsSnapshot();
    }, 100);
  };
  window.addEventListener('storage', event => {
    if (event.key?.startsWith(TELEMETRY_TAB_KEY_PREFIX) || event.key === null) {
      scheduleTabsSnapshot();
    }
  });
  window.addEventListener('focus', scheduleTabsSnapshot);
  window.addEventListener('blur', scheduleTabsSnapshot);
  window.addEventListener('pageshow', scheduleTabsSnapshot);
  document.addEventListener('visibilitychange', scheduleTabsSnapshot);
  setInterval(recordTabsSnapshot, TELEMETRY_TAB_HEARTBEAT_MS);
  scheduleTabsSnapshot();
}

void hydrateTelemetryDeviceContext().then(() => {
  recordTelemetryEvent({
    category: 'lifecycle',
    name: 'telemetry.device.ready',
    entityType: 'device',
    payload: {
      platform: Capacitor.getPlatform(),
      isNative: Capacitor.isNativePlatform()
    }
  });
});

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    recordTelemetryEvent({
      category: 'lifecycle',
      name: 'app.visibility.changed',
      entityType: 'app',
      payload: {
        visibility: document.visibilityState
      }
    });

    if (document.visibilityState === 'hidden') {
      void flushTelemetryEvents();
    }
  });
}

if (Capacitor.isNativePlatform()) {
  void CapacitorApp.addListener('appStateChange', state => {
    if (state.isActive) {
      void hydrateTelemetryDeviceContext();
    }

    recordTelemetryEvent({
      category: 'lifecycle',
      name: 'app.state.changed',
      level: state.isActive ? 'info' : 'warn',
      entityType: 'app',
      payload: {
        isActive: state.isActive
      }
    });

    if (!state.isActive) {
      void flushTelemetryEvents();
    }
  });
}
