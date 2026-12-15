import { reactive, readonly } from 'vue';
import { MessageTypeEnum } from '@pksep/yui';
import { createNotificationTimeouts } from '../utils/notification-timeouts';
import {
  recordErrorNotification,
  type NotificationDiagnostics
} from '../services/error-notification-telemetry';

interface NotificationAction {
  label: string;
  run: () => Promise<void>;
}

interface INotificationPayload {
  title: string;
  description: unknown;
  type?: MessageTypeEnum;
  diagnostics?: NotificationDiagnostics;
  busy?: boolean;
  callRoomId?: string;
  action?: NotificationAction;
}

export interface INotificationItem extends INotificationPayload {
  key: number;
  description: string;
  type: MessageTypeEnum;
}

interface INotificationState {
  items: INotificationItem[];
}

const state = reactive<INotificationState>({
  items: []
});

const timeouts = createNotificationTimeouts(key => closeNotification(key));
let nextNotificationKey = 1;

const formatNotificationDescription = (value: unknown, depth = 0): string => {
  if (!value || depth > 4) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map(item => formatNotificationDescription(item, depth + 1))
      .filter(Boolean)
      .join(', ');
  }
  if (value instanceof Error) return value.message;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      formatNotificationDescription(record.message, depth + 1) ||
      formatNotificationDescription(record.description, depth + 1)
    );
  }
  return String(value);
};

const errorDescriptions = [
  {
    pattern: /QuotaExceededError|no space left on device|disk full/i,
    reasonCode: 'storage_quota',
    description:
      'Не хватает места для сохранения данных. Освободите место и повторите действие.'
  },
  {
    pattern: /indexedDB|backing store/i,
    reasonCode: 'local_database',
    description:
      'Не удалось открыть локальное хранилище чата. Перезапустите СЭП Чат и повторите действие.'
  },
  {
    pattern: /TimeoutError|timed?\s*out|deadline exceeded/i,
    reasonCode: 'timeout',
    description: 'Сервис не ответил вовремя. Повторите попытку.'
  },
  {
    pattern:
      /Failed to fetch|NetworkError|network is unreachable|internet disconnected/i,
    reasonCode: 'network',
    description:
      'Не удалось связаться с сервером. Проверьте подключение и повторите попытку.'
  },
  {
    pattern: /PermissionDeniedError|access (?:is )?denied|permission denied/i,
    reasonCode: 'access_denied',
    description:
      'Система не разрешила выполнить действие. Проверьте разрешения и повторите попытку.'
  }
];

const describeErrorNotification = (value: unknown) => {
  const text = formatNotificationDescription(value).trim();
  const unprefixed = text.replace(/^(?:Ошибка[\s.:]*|Error:\s*)/i, '');
  const errorName =
    value && typeof value === 'object' && 'name' in value
      ? String(value.name)
      : '';
  const match = errorDescriptions.find(({ pattern }) =>
    pattern.test(`${errorName} ${text}`)
  );
  if (match) {
    return { description: match.description, reasonCode: match.reasonCode };
  }
  if (
    /[а-яё]/i.test(unprefixed) &&
    !/^(?:\{|\[|\w+Error\b|[a-z]{3,}\s+[a-z]{2,}\b)/i.test(unprefixed)
  ) {
    return { description: text, reasonCode: 'provided' };
  }
  return {
    description: 'Не удалось выполнить действие. Повторите попытку.',
    reasonCode: 'unknown'
  };
};

const prepareNotification = (
  { title, description, diagnostics }: INotificationPayload,
  type: MessageTypeEnum
) => {
  if (type !== MessageTypeEnum.error) {
    return { title, description: formatNotificationDescription(description) };
  }
  const localized = describeErrorNotification(description);
  const displayTitle = !title || /[а-яё]/i.test(title) ? title : 'Ошибка';
  recordErrorNotification({
    title: displayTitle,
    description: localized.description,
    reasonCode: localized.reasonCode,
    error: diagnostics?.error ?? description,
    source: diagnostics?.source,
    stack: new Error().stack
  });
  return { title: displayTitle, description: localized.description };
};

const pauseNotificationTimeout = timeouts.pause;

const resumeNotificationTimeout = (key: number): void => {
  const item = state.items.find(item => item.key === key);
  if (!item || item.busy) return;

  timeouts.resume(key);
};

export const closeNotification = (key?: number) => {
  if (typeof key !== 'number') {
    state.items.forEach(item => pauseNotificationTimeout(item.key));
    state.items = [];
    return;
  }

  pauseNotificationTimeout(key);
  state.items = state.items.filter(item => item.key !== key);
};

export const showNotification = (payload: INotificationPayload) => {
  const { type = MessageTypeEnum.error, busy = false } = payload;
  const notification: INotificationItem = {
    key: nextNotificationKey,
    ...prepareNotification(payload, type),
    type,
    busy,
    action: payload.action,
    ...(payload.callRoomId ? { callRoomId: payload.callRoomId } : {})
  };

  nextNotificationKey += 1;
  state.items = [...state.items, notification];

  resumeNotificationTimeout(notification.key);

  return notification.key;
};

export const updateNotification = (
  key: number,
  payload: INotificationPayload
): void => {
  const item = state.items.find(item => item.key === key);
  if (!item) return;
  pauseNotificationTimeout(key);
  const type = payload.type ?? item.type;
  Object.assign(item, prepareNotification(payload, type), {
    type,
    busy: payload.busy ?? false,
    action: payload.action
  });
  resumeNotificationTimeout(key);
};

export const startOperationNotification = (message: string) => {
  const key = showNotification({
    title: '',
    description: message,
    type: MessageTypeEnum.info,
    busy: true
  });
  return {
    progress: (description: string) =>
      updateNotification(key, {
        title: '',
        description,
        type: MessageTypeEnum.info,
        busy: true
      }),
    success: (description: string, action?: NotificationAction) =>
      updateNotification(key, {
        title: '',
        description,
        type: MessageTypeEnum.success,
        action
      }),
    error: (description: unknown) =>
      updateNotification(key, {
        title: 'Ошибка',
        description,
        type: MessageTypeEnum.error
      }),
    close: () => closeNotification(key)
  };
};

export const showErrorNotification = (
  description: unknown,
  diagnostics?: NotificationDiagnostics
) => {
  showNotification({
    title: 'Ошибка',
    description,
    type: MessageTypeEnum.error,
    diagnostics
  });
};

export const useNotifications = () => ({
  state: readonly(state),
  showNotification,
  showErrorNotification,
  closeNotification,
  pauseNotificationTimeout,
  resumeNotificationTimeout
});
