import { MessageTypeEnum } from '@pksep/yui';
import { chatAssistantId } from '../services/ai-agent-route';
import { aiDraftKey, clearAiDraft } from '../utils/ai-composer-drafts';
import { requireAiAccess, useChatAccess } from './useChatAccess';
import { getChatAuthSession } from '../utils/stored-chat-session';
import { getAuthUser } from './useAuth';
import {
  fetchAiResponseCatalog,
  type ResponseCatalog,
  type ResponseModelSelection
} from '../services/aiResponseModels';
import {
  computed,
  reactive,
  ref,
  shallowReactive,
  watch,
  type Ref,
  type WatchStopHandle
} from 'vue';
import {
  approvalDecisionFromMessage,
  type PendingToolApproval
} from '../services/mastraApproval';
import type { AiAttachmentReference } from '../services/aiAttachments';
import type { AiOutputAttachment } from '../services/aiOutputAttachments';
import type { AiActionTask, AiActionDecision } from '../services/aiActionTasks';
import { actionTaskSummary } from '../services/aiActionTaskPresentation';
import {
  getLocalAiMessageId,
  type AIMessage,
  type AIMessageReference
} from '../types/messages';
import type { AiSubmissionResult } from '../services/aiSubmission';
import { generateUUID } from '../utils/generateUUID';
import {
  fetchAiAutomations,
  newAutomationMessages,
  undeliveredMessages,
  type AiAutomationSummary
} from '../services/aiAutomations';
import {
  appendChatMessages,
  getChatHistorySnapshot
} from '../services/useChatDb';
import { withSessionHistory } from '../services/aiSessionHistory';
import { visibleAiMessageAttachments } from '../services/aiConversationAttachments';
import { getAiErrorMessage } from '../services/aiErrorMessages';
import { showErrorNotification, showNotification } from './useNotifications';
import { useChatFolders } from './useChatFolders';
import { afterStartupPaint } from '../utils/after-startup-paint';
import {
  fetchAiConversationDirectory,
  fetchAiConversationInfo,
  type AiConversationInfo
} from '../services/aiConversationInfo';
import { getConfig } from '../services/useConfig';
import { playMessageNotificationSound } from '../services/notification-sound';
import {
  clearTauriMessageNotification,
  getTauriMessageNotificationId,
  isTauriRuntime,
  showTauriNotification
} from '../services/useTauriNotifications';
import { desktopBrowserPlatform } from '../utils/desktop-app-downloads';
import {
  agentChoices,
  connectDesktopAgentChat,
  desktopAgentStorageKey,
  discardDesktopAgentChat,
  fetchDesktopAgentModels,
  getDesktopAgentChat,
  loadDesktopAgentChat,
  persistDesktopAgentMessages,
  setDesktopAgentOption,
  type AgentOption,
  type AgentProject,
  type DesktopAgentChat,
  type DesktopAgentModel
} from './useDesktopAgentChats';
import { stageAiAttachments } from '../services/aiAttachments';

export type AiAssistantTab = 'agents' | 'chats';

export type AiAssistantView = 'agents' | 'chat';
export type AiMessageRole = 'user' | 'assistant';
export type AiPermissionMode = 'ask' | 'automatic';
export type AiResponseMode = 'quick' | 'advanced';
export type AiAssistantActivityStatus =
  | 'running'
  | 'success'
  | 'attention'
  | 'error';

const ACTIVITY_CONFIRMATION_REQUIRED = 'Требуется подтверждение';

export const getAiActivityStatusLabel = (
  status?: AiAssistantActivityStatus
): string => {
  if (status === 'running') return 'Выполняется';
  if (status === 'success') return 'Успешно завершено';
  if (status === 'attention') return 'Требуется внимание';
  if (status === 'error') return 'Ошибка';

  return '';
};

export interface AiAssistantMessage {
  id: string;
  nativeId?: string;
  requestId?: string;
  role: AiMessageRole;
  text: string;
  time: string;
  timestamp?: number;
  durationMs?: number;
  receivedTokens?: number;
  reasoningSummaries?: string[];
  workLog?: AIMessage['workLog'];
  productionActivity?: AIMessage['productionActivity'];
  projectFiles?: AIMessage['projectFiles'];
  pending?: boolean;
  showApproval?: boolean;
  approvalState?: 'approved' | 'rejected' | null;
  pinned?: boolean;
  replyTo?: AIMessageReference;
  outputAttachments?: AiOutputAttachment[];
  attachments?: AIMessage['attachments'];
  localFiles?: AIMessage['localFiles'];
  actionTask?: AiActionTask;
}

export interface AiAssistantSession {
  id: string;
  initializeServerHistory?: boolean;
  kind?: 'chat' | 'agent';
  agentOwnerId?: string;
  historyScope?: string;
  project?: AgentProject;
  title: string;
  description: string;
  time: string;
  pinned?: boolean;
  muted?: boolean;
  messages: AiAssistantMessage[];
}

interface AutomationDelivery {
  id: string;
  sessionId: string;
  historyScope?: string;
  deliveredAt?: number;
}

export interface AiAssistantActivity {
  sessionId: string;
  title: string;
  description: string;
  status: AiAssistantActivityStatus;
  updatedAt: number;
  isBackground: boolean;
  requestId?: string;
  notificationId?: string;
}

interface PersistedAiState {
  sessions: AiAssistantSession[];
  tasks: AutomationDelivery[];
  permissionMode: AiPermissionMode;
  responseMode: AiResponseMode;
  chatModel?: string;
  chatEfforts?: Record<string, string>;
  agentModel?: string;
  agentEfforts?: Record<string, string>;
  activities?: AiAssistantActivity[];
  activitiesOwnerId?: string;
}

interface MastraRuntime {
  hasConfirmedAnswer: (requestId: string) => boolean;
  resolveActionTask: (id: string, decision: AiActionDecision) => Promise<void>;
  taskBusy: Ref<boolean>;
  historyBusy: Ref<boolean>;
  preparationStatus: Ref<string>;
  messages: Ref<AIMessage[]>;
  sendMessage: (
    input: string,
    onFinish?: () => void,
    abortSignal?: AbortSignal,
    attachments?: AiAttachmentReference[],
    replyTo?: AIMessageReference,
    modelInput?: string,
    onAccepted?: () => void,
    localMessageId?: string,
    localFiles?: AIMessage['localFiles']
  ) => Promise<AiSubmissionResult>;
  resolveToolApproval: (
    decision: 'approve' | 'decline',
    onFinish?: () => void,
    abortSignal?: AbortSignal,
    onAccepted?: () => void
  ) => Promise<AiSubmissionResult>;
  clearMessages: () => Promise<void>;
  deleteConversation: () => Promise<void>;
  dispose: () => void;
  stopResponse: () => void;
  wasResponseStopped: () => boolean;
  waitForHistory: () => Promise<void>;
  recheckApproval: () => Promise<void>;
  toggleMessagePin: (messageIndex: number) => Promise<void>;
  deleteMessages: (messageIndexes: number[]) => Promise<void>;
  editMessageAndResend: (
    messageIndex: number,
    input: string,
    attachments?: AiAttachmentReference[],
    replyTo?: AIMessageReference,
    onAccepted?: () => void
  ) => Promise<void>;
  appendExternalMessages: (messages: AIMessage[], current: () => boolean) => Promise<number>;
  isInitializing: Ref<boolean>;
  pendingApproval: Ref<PendingToolApproval | null>;
  lastError: Ref<string | null>;
}

const STORAGE_KEY = 'sep:chat:ai-assistant:v1';
const assistantDocument = typeof document === 'undefined' ? undefined : document;

const loadState = (): PersistedAiState => {
  const fallback: PersistedAiState = {
    sessions: [],
    tasks: [],
    permissionMode: 'ask',
    responseMode: 'quick'
  };
  if (typeof window === 'undefined') return fallback;

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    const parsed = stored ? (JSON.parse(stored) as PersistedAiState) : null;

    if (!parsed || !Array.isArray(parsed.sessions)) return fallback;

    const sessions = parsed.sessions.filter(
      session => !('remoteAgent' in session && session.remoteAgent === true)
    );

    return {
      sessions: sessions.map(session => ({
        ...session,
        kind: session.kind === 'agent' ? 'agent' : 'chat',
        messages: []
      })),
      tasks: Array.isArray(parsed.tasks)
        ? parsed.tasks.filter(item => item.sessionId && item.id !== 'daily-automation')
        : [],
      permissionMode:
        parsed.permissionMode === 'automatic' ? 'automatic' : 'ask',
      responseMode: parsed.responseMode === 'advanced' ? 'advanced' : 'quick',
      chatModel:
        typeof parsed.chatModel === 'string' ? parsed.chatModel : undefined,
      chatEfforts: parsed.chatEfforts,
      agentModel:
        typeof parsed.agentModel === 'string' ? parsed.agentModel : undefined,
      agentEfforts: parsed.agentEfforts,
      activitiesOwnerId: parsed.activitiesOwnerId,
      activities:
        parsed.activitiesOwnerId &&
        parsed.activitiesOwnerId === getChatAuthSession()?.user?.id &&
        Array.isArray(parsed.activities)
          ? parsed.activities.filter(
              activity =>
                activity &&
                sessions.some(
                  session => session.id === activity.sessionId
                ) &&
                ['running', 'attention', 'success', 'error'].includes(
                  activity.status
                ) &&
                (activity.isBackground === true ||
                  activity.status === 'running') &&
                typeof activity.description === 'string' &&
                Number.isFinite(activity.updatedAt)
            )
          : []
    };
  } catch {
    return fallback;
  }
};

const initialState = loadState();
const persisted = reactive<PersistedAiState>(initialState);
const hasDesktopAgentTab = computed(
  () => isTauriRuntime() && desktopBrowserPlatform(navigator) !== 'mobile'
);
// Общий ИИ-чат доступен по сессии пользователя; локальный агент выбирается явно
// и может требовать отдельной настройки провайдера на компьютере.
const activeTab = ref<AiAssistantTab>('chats');
const activeView = ref<AiAssistantView>('chat');
const activeSessionId = ref<string | null>(null);
const permissionMode = ref<AiPermissionMode>(initialState.permissionMode);
const responseMode = ref<AiResponseMode>(initialState.responseMode);
const responseCatalog = ref<ResponseCatalog>();
const catalogLoading = ref(false);
const catalogError = ref('');
let catalogRequest: { controller: AbortController; promise: Promise<void> } | undefined;

function resetResponseCatalog(): void {
  catalogRequest?.controller.abort();
  catalogRequest = undefined;
  responseCatalog.value = undefined;
  catalogLoading.value = false;
  catalogError.value = '';
}

function refreshResponseCatalog(): Promise<void> {
  if (catalogRequest) return catalogRequest.promise;

  const controller = new AbortController();
  catalogLoading.value = true;
  catalogError.value = '';

  const promise = fetchAiResponseCatalog(controller.signal)
    .then(catalog => {
      if (!controller.signal.aborted) responseCatalog.value = catalog;
    })
    .catch(() => {
      if (!controller.signal.aborted) catalogError.value = 'Не удалось загрузить список моделей.';
    })
    .finally(() => {
      if (catalogRequest?.controller === controller) {
        catalogRequest = undefined;
        catalogLoading.value = false;
      }
    });
  catalogRequest = { controller, promise };

  return promise;
}

watch(
  [currentHistoryScope, () => getConfig().CHAT_MASTRA_URL],
  resetResponseCatalog,
  { flush: 'sync' }
);

const chatModel = ref(initialState.chatModel ?? '');
const chatEfforts = ref<Record<string, string>>(initialState.chatEfforts ?? {});
const activeResponseModel = computed(() => {
  const catalog = responseCatalog.value;
  if (!catalog) return undefined;
  return (
    catalog.models.find(model => model.id === chatModel.value) ??
    catalog.models.find(
      model => model.id === catalog.defaults[responseMode.value]
    ) ??
    catalog.models[0]
  );
});
const modelSelection = computed<ResponseModelSelection | undefined>(() => {
  const model = activeResponseModel.value;
  if (!model) {
    const id = chatModel.value;
    return id ? { id, effort: chatEfforts.value[id] } : undefined;
  }
  const preferred = chatEfforts.value[model.id];
  const effort = model.efforts.includes(preferred)
    ? preferred
    : model.defaultEffort;
  return { id: model.id, ...(effort ? { effort } : {}) };
});

async function resolveMessageModel(): Promise<ResponseModelSelection | undefined> {
  const scope = currentHistoryScope();
  const baseUrl = getConfig().CHAT_MASTRA_URL;
  if (!responseCatalog.value) await refreshResponseCatalog();
  if (scope !== currentHistoryScope() || baseUrl !== getConfig().CHAT_MASTRA_URL)
    throw new Error('Сеанс чата изменился. Откройте диалог ещё раз.');

  return modelSelection.value;
}

const agentModel = ref(initialState.agentModel ?? '');
const agentModelCatalog = ref<DesktopAgentModel[]>([]);
const agentModelsLoading = ref(false);
const agentModelsError = ref('');
const agentEfforts = ref<Record<string, string>>(
  initialState.agentEfforts ?? {}
);
const agentSelection = ref<DesktopAgentChat | null>(null);
const isChoosingAgentDirectory = ref(false);
const observedAgentChats = new Map<string, WatchStopHandle>();
const runtimes = shallowReactive(new Map<string, MastraRuntime>());
const runtimePromises = new Map<string, Promise<MastraRuntime>>();
const pendingMessages = reactive(new Map<string, AiAssistantMessage>());
let mastraModulePromise: Promise<
  typeof import('../services/useMastra')
> | null = null;
const runtimeWatchers = new Map<string, WatchStopHandle>();
const approvalStates = reactive<
  Record<string, 'approved' | 'rejected' | undefined>
>({});
let automationRefresh: { scope: string; promise: Promise<void> } | undefined;
let automationPollingStarted = false;
const sessionActivities = reactive<Record<string, AiAssistantActivity>>(
  Object.fromEntries(
    (initialState.activities ?? []).map(activity => [
      activity.sessionId,
      { ...activity, isBackground: true }
    ])
  )
);
const restoringActivityIds = new Set(Object.keys(sessionActivities));
const activitiesOwnerId = ref(initialState.activitiesOwnerId);
const viewedSessionId = ref<string | null>(null);

const persist = (): void => {
  if (typeof window === 'undefined') return;

  try {
    // В WebKit закрытая страница ещё может обратиться к окну следующего входа.
    if (window.document !== assistantDocument) return;

    const ownerId = getAuthUser()?.id;
    const storedOwnerId = getChatAuthSession()?.user?.id;

    if (ownerId && storedOwnerId && ownerId !== storedOwnerId) return;

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sessions: persisted.sessions.map(session => ({
          ...session,
          messages: []
        })),
        tasks: persisted.tasks,
        permissionMode: permissionMode.value,
        responseMode: responseMode.value,
        chatModel: chatModel.value,
        chatEfforts: chatEfforts.value,
        agentModel: agentModel.value,
        agentEfforts: agentEfforts.value,
        activities: Object.values(sessionActivities),
        activitiesOwnerId: activitiesOwnerId.value
      })
    );
  } catch {
    // История сообщений хранится в IndexedDB; метаданные меню сохраняются по возможности.
  }
};

watch(
  () => useChatAccess().access.value.ai,
  allowed => {
    if (allowed) {
      void refreshAutomations();
      return;
    }
    automationRefresh = undefined;
    for (const runtime of runtimes.values()) runtime.dispose();
    for (const stop of runtimeWatchers.values()) stop();
    runtimes.clear();
    runtimeWatchers.clear();
    runtimePromises.clear();
    pendingMessages.clear();
    for (const [id, stop] of observedAgentChats) {
      stop();
      const chat = getDesktopAgentChat(id);
      if (chat) void discardDesktopAgentChat(chat).catch(console.error);
    }
    observedAgentChats.clear();
  },
  { flush: 'sync' }
);

watch(
  () => [
    persisted.sessions,
    persisted.tasks,
    sessionActivities,
    permissionMode.value,
    responseMode.value,
    chatModel.value,
    chatEfforts.value,
    agentModel.value,
    agentEfforts.value
  ],
  persist,
  {
    deep: true
  }
);

const formatTime = (timestamp?: number): string =>
  new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit'
  }).format(timestamp ? new Date(timestamp) : new Date());

const shorten = (value: string, limit = 72): string => {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return 'Новый чат';
  return normalized.length > limit
    ? `${normalized.slice(0, limit).trim()}…`
    : normalized;
};

const AI_FORWARD_TECHNICAL_PREFIX =
  'Используй пересланное сообщение как контекст для поручения.';

/** Убирает служебные инструкции старых пересылок только из интерфейса. */
const getVisibleMessageContent = (value: string): string => {
  if (!value.trim().startsWith(AI_FORWARD_TECHNICAL_PREFIX)) return value;

  return value
    .trim()
    .slice(AI_FORWARD_TECHNICAL_PREFIX.length)
    .trim()
    .replace(/\n{2,}Поручение пользователя:\s*\n?/, '\n\n');
};

const getRuntimeMessageIndex = (
  sessionId: string,
  messageId: string,
  runtime: MastraRuntime
): number =>
  runtime.messages.value.findIndex(
    (message, index) =>
      getLocalAiMessageId(sessionId, message, index) === messageId
  );

function canViewSession(session: AiAssistantSession): boolean {
  if (session.historyScope && session.historyScope !== currentHistoryScope()) return false;
  if (!session.historyScope && session.kind !== 'agent') return false;
  return (
    session.kind !== 'agent' ||
    (hasDesktopAgentTab.value &&
      !!session.agentOwnerId &&
      session.agentOwnerId ===
        (getAuthUser()?.id ?? getChatAuthSession()?.user?.id))
  );
}

export function currentHistoryScope(): string | undefined {
  const ownerId = getAuthUser()?.id ?? getChatAuthSession()?.user?.id;
  const api = getConfig().CHAT_API_DOMAIN;

  return ownerId && api ? JSON.stringify([api, ownerId]) : undefined;
}

let directoryRequest: {
  scope: string;
  controller: AbortController;
  promise: Promise<void>;
} | undefined;

function refreshConversationDirectory(): Promise<void> {
  const scope = currentHistoryScope();
  const ownerId = getAuthUser()?.id ?? getChatAuthSession()?.user?.id;
  if (!scope || !ownerId || !useChatAccess().access.value.ai) {
    directoryRequest?.controller.abort();
    directoryRequest = undefined;

    return Promise.resolve();
  }
  if (directoryRequest?.scope === scope) return directoryRequest.promise;

  directoryRequest?.controller.abort();
  const controller = new AbortController();
  const promise = loadConversationDirectory(ownerId, scope, controller.signal).finally(() => {
    if (directoryRequest?.controller === controller) directoryRequest = undefined;
  });
  directoryRequest = { scope, controller, promise };

  return promise;
}

function messagePreviewText(message: AIMessage): string {
  return getVisibleMessageContent(message.actionTask?.title || message.content || '').trim() ||
    message.outputAttachments?.[0]?.name || message.attachments?.[0]?.name ||
    message.localFiles?.[0]?.file.name || '';
}

async function refreshAgentPreviews(): Promise<void> {
  if (activeTab.value !== 'agents' || !useChatAccess().access.value.ai) return;

  const scope = currentHistoryScope();
  const sessions = persisted.sessions.filter(session => session.kind === 'agent' && canViewSession(session));
  for (const session of sessions) {
    if (activeTab.value !== 'agents' || scope !== currentHistoryScope()) return;
    if (!session.agentOwnerId || runtimes.has(session.id)) continue;

    try {
      const key = desktopAgentStorageKey(session.id, session.agentOwnerId);
      const messagesAtRequest = session.messages;
      const { messages } = await getChatHistorySnapshot(key);
      if (
        scope !== currentHistoryScope() || getSession(session.id) !== session ||
        runtimes.has(session.id) || session.messages !== messagesAtRequest
      ) continue;

      const last = messages.findLast(message => messagePreviewText(message));
      session.description = shorten(last ? messagePreviewText(last) : '');
      if (last?.timestamp) session.time = formatTime(last.timestamp);
    } catch {
      // При недоступной локальной истории сохраняем последнюю подпись из меню.
    }
  }
}

async function loadConversationDirectory(ownerId: string, scope: string, signal: AbortSignal): Promise<void> {
  const messagesAtRequest = new Map(
    persisted.sessions.map(session => [session.id, session.messages])
  );

  try {
    const rows = await fetchAiConversationDirectory(ownerId, signal);
    if (signal.aborted || currentHistoryScope() !== scope) return;

    for (const row of rows.sort((a, b) => a.updatedAt - b.updatedAt)) {
      if (row.kind !== 'chat') continue;

      const index = persisted.sessions.findIndex(item => item.id === row.threadId && (
        canViewSession(item) || (!item.historyScope && item.kind !== 'agent')
      ));
      const existing = persisted.sessions[index];
      if (existing?.kind === 'agent') continue;
      if (row.deleted) {
        clearAiDraft(aiDraftKey(scope, row.threadId));
        if (existing) persisted.sessions.splice(index, 1);
        if (activeSessionId.value === row.threadId) startNewSession();
        continue;
      }
      const description = row.preview ? shorten(getVisibleMessageContent(row.preview.text)) : 'Новый чат';
      const time = formatTime(row.preview?.timestamp ?? row.updatedAt);
      if (existing) {
        existing.historyScope = scope;
        if (row.title) existing.title = row.title;
        existing.muted = row.muted;
        const runtime = runtimes.get(existing.id);
        if (row.preview !== undefined && existing.messages === messagesAtRequest.get(existing.id) &&
          !pendingMessages.has(existing.id) &&
          !runtime?.pendingApproval.value && !runtime?.isInitializing.value &&
          !runtime?.taskBusy.value && !runtime?.messages.value.some(message => message.loading)) {
          existing.description = description;
          existing.time = time;
        }
      } else {
        persisted.sessions.unshift({
          id: row.threadId,
          kind: row.kind,
          historyScope: scope,
          title: row.title || 'Чат от ' + new Date(row.updatedAt).toLocaleDateString('ru-RU'),
          description: row.preview === undefined ? '' : description,
          time,
          muted: row.muted,
          messages: []
        });
      }
    }
    persist();
  } catch {
    // При недоступном сервере список уже открытых диалогов доступен локально.
  }
}

const getSession = (sessionId: string): AiAssistantSession | null =>
  persisted.sessions.find(
    session => session.id === sessionId && canViewSession(session)
  ) || null;

const getPendingVisibleMessage = (
  session: AiAssistantSession | null
): AiAssistantMessage | undefined => {
  if (!session) return undefined;

  const pending = pendingMessages.get(session.id);
  if (!pending) return undefined;

  return session.messages.some(
    message =>
      message.role === 'user' &&
      (message.requestId === pending.id || message.nativeId === pending.id)
  )
    ? undefined
    : pending;
};

const notifyDesktopActivity = (
  activity: AiAssistantActivity,
  status: AiAssistantActivityStatus,
  description: string,
  includePreview = true
): void => {
  if (!isTauriRuntime()) return;
  const session = getSession(activity.sessionId);
  const accountId = getChatAuthSession()?.user?.id;
  if (!session || !accountId || accountId !== activitiesOwnerId.value) return;

  const messageId = crypto.randomUUID();
  const topicId = `ai:${accountId}:${session.id}`;
  activity.notificationId = messageId;
  const lastMessage = session.messages.at(-1);
  const preview = includePreview && status === 'success' && lastMessage?.role === 'assistant'
    ? lastMessage.text.trim().slice(0, 200)
    : '';

  void showTauriNotification({
    title: session.title === 'СЭПи' ? session.title : `СЭПи · ${session.title}`,
    body: preview || description,
    id: getTauriMessageNotificationId(topicId),
    group: topicId,
    extra: { type: 'ai_message', topicId, threadId: session.id, messageId, accountId },
    stillRelevant: () => getChatAuthSession()?.user?.id === accountId &&
      useChatAccess().access.value.ai && getSession(session.id) === session && !session.muted &&
      sessionActivities[session.id]?.notificationId === messageId &&
      activity.isBackground && viewedSessionId.value !== session.id
  }).catch(error => console.warn('Не удалось показать уведомление СЭПи:', error));
};

const setActivityStatus = (
  activity: AiAssistantActivity,
  status: AiAssistantActivityStatus,
  description: string
): void => {
  if (activity.status === status && activity.description === description)
    return;

  if (
    activity.status !== status &&
    viewedSessionId.value !== activity.sessionId
  ) {
    activity.isBackground = true;
  }

  if (
    activity.status === 'running' &&
    status !== 'running' &&
    activity.isBackground &&
    !getSession(activity.sessionId)?.muted
  ) {
    void playMessageNotificationSound();
    notifyDesktopActivity(activity, status, description);
  }

  activity.status = status;
  activity.description = description;
  activity.updatedAt = Date.now();
};

const syncSessionActivity = (
  sessionId: string,
  runtime: MastraRuntime
): void => {
  const session = getSession(sessionId);
  let activity = sessionActivities[sessionId];
  if (!activity && session && !runtime.isInitializing.value) {
    const savedPlan = runtime.messages.value.findLast(
      message => message.actionTask
    )?.actionTask;
    if (
      runtime.pendingApproval.value ||
      (savedPlan &&
        ['running', 'waiting_approval', 'needs_review'].includes(
          savedPlan.status
        ))
    ) {
      beginSessionActivity(session);
      activity = sessionActivities[sessionId];
    }
  }
  if (!activity) return;

  if (session) activity.title = session.title;

  const restoring = restoringActivityIds.has(sessionId);
  if (restoring && runtime.isInitializing.value) return;
  const response = runtime.messages.value.findLast(message => message.loading);
  if (response?.requestId) activity.requestId = response.requestId;

  if (runtime.pendingApproval.value) {
    restoringActivityIds.delete(sessionId);
    setActivityStatus(activity, 'attention', ACTIVITY_CONFIRMATION_REQUIRED);
    return;
  }

  if (runtime.lastError.value) {
    restoringActivityIds.delete(sessionId);
    setActivityStatus(activity, 'error', runtime.lastError.value);
    return;
  }
  if (getPendingVisibleMessage(session)) {
    setActivityStatus(activity, 'running', 'Загружаю историю');
    return;
  }
  if (runtime.historyBusy.value) {
    if (activity.status === 'running')
      setActivityStatus(activity, 'running', runtime.preparationStatus.value);
    return;
  }

  const plan = runtime.messages.value.findLast(
    message =>
      message.actionTask &&
      (!activity.requestId ||
        message.actionTask.requestId === activity.requestId)
  )?.actionTask;
  if (plan) activity.requestId = plan.requestId;
  if (plan) restoringActivityIds.delete(sessionId);
  if (plan?.status === 'waiting_approval') {
    setActivityStatus(activity, 'attention', 'План ожидает подтверждения');
    return;
  }
  if (runtime.taskBusy.value || plan?.status === 'running') {
    setActivityStatus(activity, 'running', 'Выполняю план действий');
    return;
  }
  if (plan?.status === 'failed') {
    setActivityStatus(activity, 'error', 'Не удалось выполнить план');
    return;
  }
  if (plan && ['needs_review', 'partial'].includes(plan.status)) {
    setActivityStatus(
      activity,
      'attention',
      'Выполненные шаги сохранены. Требуется внимание'
    );
    return;
  }

  if (
    (runtime.isInitializing.value && activity.status === 'running') ||
    runtime.messages.value.some(message => message.loading)
  ) {
    setActivityStatus(activity, 'running', 'Выполняется…');
    return;
  }

  if (!plan && runtime.wasResponseStopped()) {
    restoringActivityIds.delete(sessionId);
    setActivityStatus(activity, 'attention', 'Ответ остановлен');

    return;
  }

  if (restoring && !plan) {
    restoringActivityIds.delete(sessionId);
    if (activity.status === 'running') {
      if (activity.requestId && runtime.hasConfirmedAnswer(activity.requestId))
        setActivityStatus(activity, 'success', 'Ответ готов');
      else
        setActivityStatus(
          activity,
          'attention',
          'Не удалось подтвердить завершение запроса. Проверьте переписку.'
        );
    }
    return;
  }

  if (plan?.status === 'completed' || activity.status === 'running') {
    setActivityStatus(
      activity,
      'success',
      plan ? 'Задача успешно выполнена' : 'Ответ готов'
    );
  }
};

const syncSession = (sessionId: string, runtime: MastraRuntime): void => {
  const session = getSession(sessionId);
  if (!session) return;

  const pendingApproval = runtime.pendingApproval.value;
  const seenAttachments = new Set<string>();

  session.messages = runtime.messages.value.flatMap((message, index) => {
    if (
      message.loading &&
      !message.content.trim() &&
      !message.outputAttachments?.length &&
      !message.projectFiles?.length &&
      !message.productionActivity &&
      !message.actionTask
    )
      return [];

    const id = getLocalAiMessageId(sessionId, message, index);
    return [
      {
        id,
        nativeId: message.id,
        requestId: message.requestId,
        role: message.role,
        text: message.actionTask
          ? actionTaskSummary(message.actionTask)
          : getVisibleMessageContent(message.content),
        time: formatTime(message.timestamp),
        timestamp: message.timestamp,
        showApproval:
          (!!pendingApproval &&
            message.pendingToolApproval?.runId === pendingApproval.runId &&
            message.pendingToolApproval.toolCallId === pendingApproval.toolCallId &&
            message.role === 'assistant') ||
          Boolean(approvalStates[id]),
        approvalState: approvalStates[id] ?? null,
        pinned: Boolean(message.pinned),
        replyTo: message.replyTo,
        actionTask: message.actionTask,
        productionActivity: message.productionActivity,
        attachments: visibleAiMessageAttachments(message, seenAttachments),
        outputAttachments: message.outputAttachments,
        projectFiles: message.projectFiles,
        localFiles: message.localFiles
      }
    ];
  });

  const lastMessage = runtime.messages.value.findLast(message => messagePreviewText(message));
  const isLoading =
    runtime.historyBusy.value ||
    runtime.messages.value.some(message => message.loading);

  const pending = getPendingVisibleMessage(session);

  const preview = lastMessage && shorten(messagePreviewText(lastMessage));
  if (session.kind === 'agent') {
    if (preview) session.description = preview;
    else if (!runtime.isInitializing.value && !isLoading) session.description = 'Новый чат';
    if (lastMessage?.timestamp) session.time = formatTime(lastMessage.timestamp);
  } else {
    session.description = runtime.isInitializing.value || pending
      ? 'Загрузка истории…'
      : isLoading
        ? runtime.preparationStatus.value
        : preview || 'Новый чат';
    session.time = formatTime(pending?.timestamp ?? lastMessage?.timestamp);
  }
  syncSessionActivity(sessionId, runtime);
};

const loadMastra = (): Promise<typeof import('../services/useMastra')> => {
  if (!mastraModulePromise) {
    mastraModulePromise = import('../services/useMastra');
  }

  return mastraModulePromise;
};

const ensureRuntime = async (sessionId: string): Promise<MastraRuntime> => {
  await requireAiAccess();
  const existing = runtimes.get(sessionId);
  if (existing) return existing;

  const pendingRuntime = runtimePromises.get(sessionId);
  if (pendingRuntime) return pendingRuntime;

  const runtimePromise = withSessionHistory(
    sessionId,
    async (): Promise<MastraRuntime> => {
      const { useMastra } = await loadMastra();
      const current = (): boolean =>
        runtimePromises.get(sessionId) === runtimePromise &&
        useChatAccess().access.value.ai;
      if (!current()) throw new Error('Нет доступа к ИИ-ассистенту');

      const loadedRuntime = runtimes.get(sessionId);
      if (loadedRuntime) return loadedRuntime;

      const session = getSession(sessionId);
      const project =
        session?.kind === 'agent' ? await loadAgentSession(session) : undefined;
      if (!current()) throw new Error('Нет доступа к ИИ-ассистенту');

      const runtime = useMastra({
        agentId: chatAssistantId,
        onApprovalStopped: (description: string): void => {
          showNotification({
            title: 'Ответ остановлен',
            description,
            type: MessageTypeEnum.info
          });
        },
        chatId: sessionId,
        localHistoryKey: project?.storageKey,
        desktopWorkspace: project ? () => {
          const id = project.project?.workspaceId;
          return id ? { id, ownerId: project.ownerId } : undefined;
        } : undefined,
        initializeServerHistory:
          getSession(sessionId)?.initializeServerHistory === true,
        approvalMode: permissionMode,
        responseMode,
        resolveMessageModel: project ? async (): Promise<ResponseModelSelection | undefined> => {
          const id = project.configOptions.find(option => option.category === 'model')?.currentValue;
          const effort = project.configOptions.find(option => option.category === 'thought_level')?.currentValue;
          return id ? { id, ...(effort && effort !== 'default' ? { effort } : {}) } : undefined;
        } : resolveMessageModel
      }) as MastraRuntime;
      runtimes.set(sessionId, runtime);

      const stop = watch(
        [
          runtime.messages,
          runtime.isInitializing,
          runtime.pendingApproval,
          runtime.lastError,
          runtime.taskBusy,
          runtime.historyBusy,
          runtime.preparationStatus
        ],
        (): void => {
          if (project) {
            project.messages = runtime.messages.value;
            project.running = runtime.messages.value.some(message => message.loading && !message.actionTask);
          }
          syncSession(sessionId, runtime);
        },
        { deep: true, immediate: true }
      );
      runtimeWatchers.set(sessionId, stop);

      if (!project) void fetchAiConversationInfo(sessionId)
        .then(applyConversationInfo)
        .catch((): void => {
          // Новый диалог ещё не создан на сервере. Его сообщения сохраняются штатным протоколом.
        });

      return runtime;
    }
  ).finally(() => {
    if (runtimePromises.get(sessionId) === runtimePromise)
      runtimePromises.delete(sessionId);
  });

  runtimePromises.set(sessionId, runtimePromise);
  return runtimePromise;
};

const activeSession = computed(() =>
  activeSessionId.value ? getSession(activeSessionId.value) : null
);

const activeAgentChat = computed(() =>
  activeView.value === 'agents'
    ? getDesktopAgentChat(activeSessionId.value) ??
      agentSelection.value ??
      undefined
    : undefined
);
const activeAgentModelOption = computed(() =>
  activeAgentChat.value?.configOptions.find(
    option => option.category === 'model'
  )
);
const availableAgentModels = computed(() => {
  const connectedModels = agentChoices(activeAgentModelOption.value);

  return connectedModels.length ? connectedModels : agentModelCatalog.value;
});
const preferredAgentModel = computed<string>(() =>
  availableAgentModels.value.some(choice => choice.value === agentModel.value)
    ? agentModel.value
    : activeAgentModelOption.value?.currentValue ??
      availableAgentModels.value[0]?.value ??
      ''
);
const availableAgentEffort = computed<AgentOption | undefined>(() => {
  const model = preferredAgentModel.value;
  if (activeAgentModelOption.value?.currentValue === model) {
    return activeAgentChat.value?.configOptions.find(
      option => option.category === 'thought_level'
    );
  }

  const entry = agentModelCatalog.value.find(choice => choice.value === model);
  if (!entry) return;

  return {
    id: 'effort',
    currentValue: entry.defaultEffort,
    options: entry.efforts
  };
});
const preferredAgentEffort = computed(
  () =>
    agentEfforts.value[preferredAgentModel.value] ??
    availableAgentEffort.value?.currentValue ??
    'default'
);

async function refreshAgentModels(): Promise<void> {
  if (
    !hasDesktopAgentTab.value ||
    agentModelsLoading.value ||
    agentModelCatalog.value.length
  )
    return;

  agentModelsLoading.value = true;
  agentModelsError.value = '';
  try {
    agentModelCatalog.value = await fetchDesktopAgentModels();
  } catch (error) {
    agentModelsError.value =
      typeof error === 'string'
        ? error
        : 'Не удалось загрузить список моделей.';
  } finally {
    agentModelsLoading.value = false;
  }
}

watch(
  activeView,
  (view): void => {
    if (view === 'agents') void refreshAgentModels();
  },
  { immediate: true }
);

function syncAgentChat(chat: DesktopAgentChat): void {
  const session = getSession(chat.id);
  if (!session || session.kind !== 'agent') return;
  if (chat.project?.workspaceId) {
    session.project = chat.project;
    return;
  }

  session.messages = chat.messages.flatMap((message, index) =>
    message.loading && !message.content.trim()
      ? []
      : [
          {
            id: message.id ?? getLocalAiMessageId(session.id, message, index),
            nativeId: message.id,
            role: message.role,
            text: getVisibleMessageContent(message.content),
            time: formatTime(message.timestamp),
            timestamp: message.timestamp,
            durationMs: message.durationMs,
            receivedTokens: message.receivedTokens,
            reasoningSummaries: message.reasoningSummaries,
            workLog: message.workLog,
            projectFiles: message.projectFiles,
            outputAttachments: message.outputAttachments,
            localFiles: message.localFiles,
            pinned: message.pinned,
            replyTo: message.replyTo
          }
        ]
  );

  const last = session.messages.findLast(message => message.text.trim());
  session.project = chat.project ?? undefined;
  session.description = shorten(last?.text || 'Новый чат');
  session.time = last?.time ?? session.time;
}

function observeAgentChat(chat: DesktopAgentChat): void {
  if (observedAgentChats.has(chat.id)) return;
  observedAgentChats.set(
    chat.id,
    watch(
      () => [chat.messages, chat.project],
      (): void => syncAgentChat(chat),
      { deep: true, immediate: true }
    )
  );
}

async function loadAgentSession(
  session: AiAssistantSession
): Promise<DesktopAgentChat> {
  const ownerId = getChatAuthSession()?.user?.id;
  if (!ownerId || session.agentOwnerId !== ownerId) {
    throw new Error('Локальный чат доступен только владельцу.');
  }

  const chat = await loadDesktopAgentChat(
    session.id,
    ownerId,
    session.project ?? null
  );
  observeAgentChat(chat);
  return chat;
}

async function chooseAgentDirectory(
  activateWithDraft?: (activate: () => void) => void
): Promise<DesktopAgentChat | undefined> {
  if (
    activeView.value !== 'agents' ||
    !hasDesktopAgentTab.value ||
    isChoosingAgentDirectory.value
  )
    return;

  const ownerId = getChatAuthSession()?.user?.id;
  if (!ownerId) return;

  const previous = activeSession.value;
  const previousId = activeSessionId.value;
  isChoosingAgentDirectory.value = true;
  let chat: DesktopAgentChat | undefined;
  let reuseChat = false;
  try {
    await requireAiAccess();
    if (activeView.value !== 'agents' || activeSessionId.value !== previousId)
      return;

    const current = previous ? await loadAgentSession(previous) : undefined;
    if (current?.messages.some(message => message.pendingToolApproval))
      throw new Error('Подтвердите или отклоните действие перед сменой папки.');
    // Папка активного запроса остаётся доступной до завершения работы.
    reuseChat = Boolean(current && !current.running && !current.busy);
    chat =
      reuseChat && current
        ? current
        : await loadDesktopAgentChat(generateUUID(), ownerId, null);
    agentSelection.value = chat;

    const project = await connectDesktopAgentChat(
      chat,
      preferredAgentModel.value,
      { previousDirectory: current?.project?.directory }
    );
    if (!project) return;
    if (getChatAuthSession()?.user?.id !== ownerId) {
      await discardDesktopAgentChat(chat);
      return;
    }
    if (reuseChat && previous) {
      previous.project = project;
    } else {
      const activate =
        activeView.value === 'agents' && activeSessionId.value === previousId;

      const session = createSession(
        project.directory.split(/[\\/]/).filter(Boolean).at(-1) || 'Новый чат',
        'agent',
        { id: chat.id, ownerId, project },
        false
      );
      if (activate) {
        const activateSession = (): void => {
          activeTab.value = 'agents';
          activeView.value = 'agents';
          activeSessionId.value = session.id;
        };
        if (activateWithDraft) activateWithDraft(activateSession);
        else activateSession();
      }
      observeAgentChat(chat);
    }
    await applyAgentPreference(chat);
    await (await ensureRuntime(chat.id)).waitForHistory();

    return chat;
  } finally {
    agentSelection.value = null;
    isChoosingAgentDirectory.value = false;
    if (chat && !reuseChat && !getSession(chat.id)) {
      await discardDesktopAgentChat(chat);
    }
  }
}

function setAssistantModel(id: string): void {
  if (!responseCatalog.value?.models.some(model => model.id === id)) return;
  chatModel.value = id;
  const { quick, advanced } = responseCatalog.value.defaults;
  if (quick !== advanced && (id === quick || id === advanced))
    responseMode.value = id === quick ? 'quick' : 'advanced';
}

function setChatEffort(effort: string): void {
  const model = activeResponseModel.value;
  if (model?.efforts.includes(effort)) chatEfforts.value[model.id] = effort;
}

async function setAgentModel(model: string): Promise<void> {
  const chat = activeAgentChat.value;
  if (!availableAgentModels.value.some(choice => choice.value === model))
    return;

  agentModel.value = model;
  if (chat?.connected && !chat.running && !chat.busy) {
    await applyAgentPreference(chat);
  }
}

async function setAssistantEffort(effort: string): Promise<void> {
  const chat = activeAgentChat.value;
  const model = preferredAgentModel.value;
  if (
    !model ||
    !agentChoices(availableAgentEffort.value).some(
      choice => choice.value === effort
    )
  )
    return;

  if (chat?.connected && !chat.running && !chat.busy) {
    await setDesktopAgentOption(chat, 'thought_level', effort);
  }
  agentEfforts.value[model] = effort;
}

async function applyAgentPreference(chat: DesktopAgentChat): Promise<void> {
  const models = chat.configOptions.find(option => option.category === 'model');
  if (
    agentChoices(models).some(
      choice => choice.value === preferredAgentModel.value
    )
  ) {
    await setDesktopAgentOption(chat, 'model', preferredAgentModel.value);
  }

  const model = chat.configOptions.find(
    option => option.category === 'model'
  )?.currentValue;
  const option = chat.configOptions.find(
    item => item.category === 'thought_level'
  );
  if (!model || !option) return;

  const effort = agentEfforts.value[model] ?? 'default';
  if (agentChoices(option).some(choice => choice.value === effort)) {
    await setDesktopAgentOption(chat, 'thought_level', effort);
  }
}

async function sendAgentMessage(
  text: string,
  files: File[] = [],
  replyTo?: AIMessageReference,
  onAccepted?: () => void,
  editId?: string
): Promise<string | null> {
  const session = activeSession.value;
  if (session?.kind !== 'agent')
    throw new Error('Сначала подключите папку проекта.');

  const chat = await loadAgentSession(session);
  if (activeSessionId.value !== chat.id) return null;
  if (chat.busy || chat.running) return null;

  if (!chat.connected || !chat.project?.workspaceId) {
    if (!chat.project) throw new Error('Сначала подключите папку проекта.');

    const connection = await connectDesktopAgentChat(
      chat,
      preferredAgentModel.value,
      { savedProject: chat.project }
    );
    if (!connection || !chat.connected || activeSessionId.value !== chat.id) return null;
  }

  await applyAgentPreference(chat);
  const runtime = await ensureRuntime(chat.id);
  const modelInput = buildVisibleInput(text, []);
  if (!modelInput && files.length === 0) return null;

  const attachments = files.length ? await stageAiAttachments(files) : [];
  if (activeSessionId.value !== chat.id) return null;
  const message = buildVisibleInput(text, attachments);
  beginSessionActivity(session);
  chat.startedAt = Date.now();
  try {
    if (editId) {
      const index = getRuntimeMessageIndex(chat.id, editId, runtime);
      if (index >= 0) await runtime.editMessageAndResend(index, message, attachments, replyTo, onAccepted);
      return null;
    }

    const decision = approvalDecisionFromMessage(message);
    const result = decision && runtime.pendingApproval.value
      ? await runtime.resolveToolApproval(decision, undefined, undefined, onAccepted)
      : await runtime.sendMessage(message, undefined, undefined, attachments, replyTo, undefined, onAccepted, undefined, files.map(file => ({ file })));
    return result.responseText;
  } finally {
    chat.startedAt = null;
    syncSession(chat.id, runtime);
  }
}

const activeRuntime = computed(() =>
  activeSessionId.value ? runtimes.get(activeSessionId.value) || null : null
);

const pendingVisibleMessage = computed((): AiAssistantMessage | undefined =>
  getPendingVisibleMessage(activeSession.value)
);

const visibleMessages = computed((): AiAssistantMessage[] => {
  const messages = activeSession.value?.messages ?? [];
  const pending = pendingVisibleMessage.value;

  return pending ? [...messages, pending] : messages;
});

const activeTitle = computed((): string => activeSession.value?.title || 'СЭПи');

const isResponseBusy = computed<boolean>(() => {
  if (activeAgentChat.value?.loadingHistory) return true;

  const runtime = activeRuntime.value;
  return Boolean(
    (activeSessionId.value && pendingMessages.has(activeSessionId.value)) ||
      runtime?.historyBusy.value ||
      runtime?.messages.value.some(
        message => message.loading && !message.actionTask
      )
  );
});

const isThinking = computed<boolean>(
  () => isResponseBusy.value || !!activeRuntime.value?.isInitializing.value
);

const preparationStatus = computed(() => {
  return activeAgentChat.value?.loadingHistory ||
    activeRuntime.value?.isInitializing.value ||
    pendingVisibleMessage.value
    ? 'Загружаю историю'
    : activeRuntime.value?.preparationStatus.value || 'Подготавливаю ответ';
});

// Пустой ответ уже создаётся до прихода текста. История таких сообщений не содержит.
const streamingAnswerId = computed((): string | undefined => {
  const last = activeRuntime.value?.messages.value.at(-1);

  return last?.role === 'assistant' && last.loading
    ? last.requestId ?? last.id
    : undefined;
});

const canStopResponse = computed<boolean>(() => {
  if (activeView.value === 'agents') return !!activeAgentChat.value?.running;

  const runtime = activeRuntime.value;

  return (
    activeView.value === 'chat' &&
    !!runtime &&
    !runtime.wasResponseStopped() &&
    runtime.messages.value.some(
      message =>
        message.role === 'assistant' && message.loading && !message.actionTask
    )
  );
});

function stopAgentResponse(): void {
  if (!canStopResponse.value) return;

  activeRuntime.value?.stopResponse();
}

const conversationError = computed((): string | null => {
  const runtime = activeRuntime.value;
  const messages = runtime?.messages.value;
  const error = runtime?.lastError.value;
  if (!error) return null;

  const lastMessage = messages?.at(-1);

  return lastMessage?.role === 'assistant' && lastMessage.content === error
    ? null
    : error;
});
const taskBusy = computed(() => activeRuntime.value?.taskBusy.value || false);
/** Подтверждает точный сохранённый план без нового запроса к модели. */
const resolveActionTask = async (id: string, decision: AiActionDecision) => {
  if (!activeSessionId.value) return;
  const runtime = await ensureRuntime(activeSessionId.value);
  await runtime.resolveActionTask(id, decision);
};

const backgroundActivities = computed(() =>
  (useChatAccess().access.value.ai &&
  activitiesOwnerId.value === getChatAuthSession()?.user?.id
    ? Object.values(sessionActivities)
    : []
  )
    .filter(
      activity =>
        activity.isBackground &&
        activity.sessionId !== viewedSessionId.value &&
        getSession(activity.sessionId)
    )
    .sort((left, right) => right.updatedAt - left.updatedAt)
);

const setViewedSession = (sessionId: string | null): void => {
  const previous = viewedSessionId.value;
  if (previous !== sessionId && previous) {
    const activity = sessionActivities[previous];
    const awaitingApproval =
      runtimes.get(previous)?.pendingApproval.value;

    if (
      activity?.status === 'running' ||
      (activity?.status === 'attention' && awaitingApproval)
    ) {
      activity.isBackground = true;
      activity.updatedAt = Date.now();
    }
  }

  viewedSessionId.value = sessionId;
  const viewed = sessionId && sessionActivities[sessionId];
  if (viewed) markActivityRead(viewed.sessionId, viewed.notificationId);
};

const markActivityRead = (sessionId: string, notificationId?: string): void => {
  const activity = sessionActivities[sessionId];
  const ownerId = getChatAuthSession()?.user?.id;
  if (!activity || !ownerId || ownerId !== activitiesOwnerId.value ||
      activity.notificationId !== notificationId) return;

  activity.isBackground = false;
  if (notificationId) {
    void clearTauriMessageNotification(`ai:${ownerId}:${sessionId}`, notificationId, 'ai_message');
  }
};

const beginSessionActivity = (session: AiAssistantSession): void => {
  const ownerId = getChatAuthSession()?.user?.id;
  if (activitiesOwnerId.value !== ownerId) {
    for (const id of Object.keys(sessionActivities))
      delete sessionActivities[id];
    restoringActivityIds.clear();
    activitiesOwnerId.value = ownerId;
  }
  restoringActivityIds.delete(session.id);
  sessionActivities[session.id] = {
    sessionId: session.id,
    title: session.title,
    description: 'Выполняется…',
    status: 'running',
    updatedAt: Date.now(),
    isBackground: viewedSessionId.value !== session.id
  };
};

const applyConversationInfo = (info: AiConversationInfo): void => {
  let session = getSession(info.threadId);
  if (!session) {
    session = {
      id: info.threadId,
      historyScope: currentHistoryScope(),
      title: info.title || 'СЭПи',
      description: '',
      time: '',
      messages: []
    };
    persisted.sessions.unshift(session);
  }
  if (info.title) session.title = info.title;
  session.muted = info.muted;
  persist();
};

const pendingMessageNavigation = ref<{
  sessionId: string;
  messageId: string;
} | null>(null);

const requestMessageNavigation = (
  sessionId: string,
  messageId: string
): void => {
  pendingMessageNavigation.value = { sessionId, messageId };
};

const startNewSession = (kind: 'chat' | 'agent' = 'chat'): void => {
  const agent = kind === 'agent' && hasDesktopAgentTab.value;
  activeTab.value = agent ? 'agents' : 'chats';
  activeView.value = agent ? 'agents' : 'chat';
  activeSessionId.value = null;
};

watch(hasDesktopAgentTab, available => {
  if (
    !available &&
    (activeTab.value === 'agents' || activeView.value === 'agents')
  ) {
    startNewSession();
  }
});

const selectSession = (sessionId: string): void => {
  const session = getSession(sessionId);
  if (!session) return;

  activeTab.value = session.kind === 'agent' ? 'agents' : 'chats';
  activeView.value = session.kind === 'agent' ? 'agents' : 'chat';
  activeSessionId.value = sessionId;
  const history =
    session.kind === 'agent'
      ? loadAgentSession(session).then(async (chat): Promise<void> => {
          if (activeSessionId.value === sessionId && chat.connected) {
            await applyAgentPreference(chat);
          }
          if (chat.project?.workspaceId) await ensureRuntime(chat.id);
        })
      : ensureRuntime(sessionId).then(async (runtime): Promise<void> => {
          if (!runtime.isInitializing.value) await runtime.recheckApproval();
        });

  void history.catch(error => {
    console.error('Failed to load AI runtime:', error);
  });
};

const setTab = (tab: AiAssistantTab): void => {
  if (tab === 'agents' && !hasDesktopAgentTab.value) return;

  activeSessionId.value = null;
  activeTab.value = tab;
  activeView.value = tab === 'chats' ? 'chat' : tab;
};

const createSession = (
  input: string,
  kind: 'chat' | 'agent' = 'chat',
  agent?: { id: string; ownerId: string; project: AgentProject },
  activate = true
): AiAssistantSession => {
  const session: AiAssistantSession = {
    id: agent?.id ?? generateUUID(),
    initializeServerHistory: kind !== 'agent',
    kind,
    agentOwnerId: agent?.ownerId,
    historyScope: currentHistoryScope(),
    project: agent?.project,
    title: shorten(input, 36),
    description: 'Думает…',
    time: formatTime(),
    messages: []
  };
  persisted.sessions.unshift(session);
  const folders = useChatFolders('ai');
  if (folders.activeFolderId.value) {
    void folders
      .setAiItemInFolder(
        folders.activeFolderId.value,
        { type: 'session', id: session.id },
        true
      )
      .catch((error: unknown): void => {
        showNotification({
          title: 'Не удалось добавить чат в папку',
          description: error
        });
      });
  }
  if (activate) activeSessionId.value = session.id;
  return session;
};

/** Готовит отображаемый текст запроса с понятным перечнем вложений. */
const buildVisibleInput = (
  rawInput: string,
  attachments: AiAttachmentReference[]
): string => {
  const input =
    rawInput.trim() ||
    (attachments.length > 0
      ? attachments.length === 1
        ? 'Проанализируй содержимое прикреплённого файла и кратко опиши его.'
        : 'Проанализируй содержимое прикреплённых файлов и кратко опиши каждый из них.'
      : '');
  if (!input) return '';

  const attachmentSummary = attachments.length
    ? `Прикреплено: ${attachments
        .map(attachment => `«${attachment.name}»`)
        .join(', ')}`
    : '';

  return attachmentSummary ? `${input}\n\n${attachmentSummary}` : input;
};

/** Отправляет сообщение каноническим путём и возвращает готовый ответ ассистента. */
const sendMessage = async (
  rawInput: string,
  attachments: AiAttachmentReference[] = [],
  replyTo?: AIMessageReference,
  modelInput?: string,
  onAccepted?: () => void
): Promise<string | null> => {
  const submittedView = activeView.value;
  if (submittedView === 'agents') {
    return rawInput.trim()
      ? sendAgentMessage(modelInput ?? rawInput, [], replyTo, onAccepted)
      : null;
  }

  const visibleInput = buildVisibleInput(rawInput, attachments);
  if (!visibleInput) return null;

  const currentSession = activeSession.value;
  if (currentSession) {
    if (pendingMessages.has(currentSession.id)) return null;
    const runtime = await ensureRuntime(currentSession.id);
    await runtime.waitForHistory();

    if (
      activeSession.value !== currentSession ||
      activeView.value !== submittedView
    )
      return null;
    const approvalDecision = approvalDecisionFromMessage(visibleInput);
    if (approvalDecision && runtime.pendingApproval.value) {
      if (isThinking.value) return null;

      beginSessionActivity(currentSession);
      try {
        const result = await runtime.resolveToolApproval(
          approvalDecision,
          undefined,
          undefined,
          onAccepted
        );
        syncSession(currentSession.id, runtime);
        return result.responseText;
      } finally {
        void refreshAutomations();
      }
    }
  }

  if (isThinking.value) return null;

  const session = activeSession.value || createSession(visibleInput);
  activeTab.value = 'chats';
  activeView.value = 'chat';
  if (pendingMessages.has(session.id)) return null;

  const localMessageId = generateUUID();
  const timestamp = Date.now();
  pendingMessages.set(session.id, {
    id: localMessageId,
    role: 'user',
    text: getVisibleMessageContent(visibleInput),
    attachments,
    time: formatTime(timestamp),
    timestamp,
    pending: true,
    replyTo
  });

  let runtime: MastraRuntime | undefined;
  try {
    runtime = await ensureRuntime(session.id);
    beginSessionActivity(session);
    const result = await runtime.sendMessage(
      visibleInput,
      undefined,
      undefined,
      attachments,
      replyTo,
      modelInput,
      onAccepted,
      localMessageId
    );
    return result.responseText;
  } finally {
    if (pendingMessages.get(session.id)?.id === localMessageId)
      pendingMessages.delete(session.id);
    if (runtime && runtimes.get(session.id) === runtime)
      syncSession(session.id, runtime);
    void refreshAutomations();
  }
};

const sendSuggestedPrompt = async (
  prompt: 'summary' | 'tasks'
): Promise<void> => {
  startNewSession();
  await sendMessage(
    prompt === 'tasks' ? 'Мои задачи на сегодня' : 'Сводка по чатам за сегодня'
  );
};

const updateApproval = async (
  messageId: string,
  state: 'approved' | 'rejected'
): Promise<string | null> => {
  const sessionId = activeSessionId.value;
  if (!sessionId) return null;

  const runtime = await ensureRuntime(sessionId);
  const pending = runtime.pendingApproval.value;
  const index = getRuntimeMessageIndex(sessionId, messageId, runtime);
  const shown = runtime.messages.value[index]?.pendingToolApproval;
  if (!pending || !shown || shown.toolCallId !== pending.toolCallId || shown.runId !== pending.runId) return null;

  approvalStates[messageId] = state;
  syncSession(sessionId, runtime);
  let result: Awaited<ReturnType<typeof runtime.resolveToolApproval>>;

  try {
    result = await runtime.resolveToolApproval(
      state === 'approved' ? 'approve' : 'decline'
    );
  } finally {
    if (runtime.pendingApproval.value || runtime.lastError.value) {
      delete approvalStates[messageId];
      syncSession(sessionId, runtime);
    }
  }

  await refreshAutomations();

  return result.responseText;
};

/** Закрепляет или открепляет отдельное сообщение в активном AI-чате. */
const toggleMessagePin = async (messageId: string): Promise<void> => {
  const sessionId = activeSessionId.value;
  if (!sessionId || isThinking.value) return;
  if (activeSession.value?.kind === 'agent' && !activeSession.value.project?.workspaceId) {
    const chat = await loadAgentSession(activeSession.value);
    const message = chat.messages.find(item => item.id === messageId);
    if (message) {
      message.pinned = !message.pinned;
      await persistDesktopAgentMessages(chat);
    }
    return;
  }

  const runtime = await ensureRuntime(sessionId);
  const messageIndex = getRuntimeMessageIndex(sessionId, messageId, runtime);
  if (messageIndex < 0) return;

  await runtime.toggleMessagePin(messageIndex);
  syncSession(sessionId, runtime);
};

/** Удаляет выбранные сообщения из активной AI-истории. */
const deleteMessages = async (messageIds: string[]): Promise<void> => {
  const sessionId = activeSessionId.value;
  if (!sessionId || isThinking.value || messageIds.length === 0) return;
  if (activeSession.value?.kind === 'agent' && !activeSession.value.project?.workspaceId) {
    const chat = await loadAgentSession(activeSession.value);
    chat.messages = chat.messages.filter(
      message => !message.id || !messageIds.includes(message.id)
    );
    await persistDesktopAgentMessages(chat);
    return;
  }

  const runtime = await ensureRuntime(sessionId);
  if (runtime.pendingApproval.value) {
    throw new Error('Сначала подтвердите или отмените ожидающее действие.');
  }
  const messageIndexes = messageIds
    .map(messageId => getRuntimeMessageIndex(sessionId, messageId, runtime))
    .filter(index => index >= 0);
  if (messageIndexes.length === 0) return;

  await runtime.deleteMessages(messageIndexes);
  syncSession(sessionId, runtime);
};

/** Редактирует запрос пользователя и повторно запускает AI с этого места истории. */
const editMessageAndResend = async (
  messageId: string,
  rawInput: string,
  attachments: AiAttachmentReference[] = [],
  replyTo?: AIMessageReference,
  onAccepted?: () => void
): Promise<void> => {
  const sessionId = activeSessionId.value;
  const visibleInput = buildVisibleInput(rawInput, attachments);
  if (!sessionId || !visibleInput || isThinking.value) return;

  const runtime = await ensureRuntime(sessionId);
  if (runtime.pendingApproval.value) {
    throw new Error('Сначала подтвердите или отмените ожидающее действие.');
  }
  const messageIndex = getRuntimeMessageIndex(sessionId, messageId, runtime);
  const session = getSession(sessionId);
  if (messageIndex < 0 || !session) return;

  beginSessionActivity(session);
  await runtime.editMessageAndResend(
    messageIndex,
    visibleInput,
    attachments,
    replyTo,
    onAccepted
  );
  syncSession(sessionId, runtime);
};

const toggleSessionPin = (sessionId: string): void => {
  const session = getSession(sessionId);
  if (session) session.pinned = !session.pinned;
};

function updateAgentConversation(
  sessionId: string,
  patch: { title?: string; muted?: boolean }
): void {
  const session = getSession(sessionId);
  if (session?.kind !== 'agent') return;
  if (patch.title) session.title = patch.title;
  if (patch.muted !== undefined) session.muted = patch.muted;
}

const deleteSession = async (sessionId: string): Promise<void> => {
  const session = getSession(sessionId);
  if (!session) return;
  try {
    if (session.kind === 'agent') {
      const chat = await loadAgentSession(session);
      if (chat.busy || chat.running)
        throw new Error('Дождитесь завершения операции.');
      if (chat.project?.workspaceId) await (await ensureRuntime(sessionId)).deleteConversation();
      chat.messages = [];
      await persistDesktopAgentMessages(chat);
      await discardDesktopAgentChat(chat);
      observedAgentChats.get(sessionId)?.();
      observedAgentChats.delete(sessionId);
    } else {
      await (await ensureRuntime(sessionId)).deleteConversation();
    }
  } catch (error) {
    showErrorNotification(getAiErrorMessage(error));
    return;
  }
  clearAiDraft(
    aiDraftKey(session.historyScope ?? currentHistoryScope(), sessionId)
  );
  runtimeWatchers.get(sessionId)?.();
  runtimeWatchers.delete(sessionId);
  runtimes.get(sessionId)?.dispose();
  runtimes.delete(sessionId);
  delete sessionActivities[sessionId];
  const index = persisted.sessions.indexOf(session);
  if (index >= 0) persisted.sessions.splice(index, 1);

  if (activeSessionId.value === sessionId)
    startNewSession(session.kind === 'agent' ? 'agent' : 'chat');
};

/** Синхронизирует серверные расписания и доставляет последний фоновый результат в их чат. */
const refreshAutomations = (): Promise<void> => {
  const owner = currentHistoryScope();
  const baseUrl = getConfig().CHAT_MASTRA_URL;
  if (!owner || !baseUrl || !useChatAccess().access.value.ai) return Promise.resolve();
  const scope = JSON.stringify([owner, baseUrl]);
  if (automationRefresh?.scope === scope) return automationRefresh.promise;

  const ownsHistory = (): boolean =>
    useChatAccess().access.value.ai &&
    currentHistoryScope() === owner &&
    getConfig().CHAT_MASTRA_URL === baseUrl;

  const current = (): boolean =>
    automationRefresh?.promise === promise && ownsHistory();

  const promise: Promise<void> = afterStartupPaint()
    .then(() => (current() ? fetchAiAutomations() : null))
    .then(async automations => {
      if (!current() || !automations) return;
      const belongsToOwner = (entry: AutomationDelivery): boolean =>
        entry.historyScope
          ? entry.historyScope === owner
          : getSession(entry.sessionId)?.historyScope === owner;
      const previous = new Map(
        persisted.tasks.filter(belongsToOwner).map(entry => [entry.id, entry])
      );
      const deliveries = automations.map((automation): AutomationDelivery => {
        const known = previous.get(automation.id);

        return {
          id: automation.id,
          sessionId: automation.sessionId,
          historyScope: owner,
          deliveredAt: known?.sessionId === automation.sessionId ? known.deliveredAt : undefined
        };
      });

      persisted.tasks = [
        ...persisted.tasks.filter(entry => !belongsToOwner(entry)),
        ...deliveries
      ];

      for (const automation of automations) {
        if (!current()) return;
        const delivery = persisted.tasks.find(
          item => item.historyScope === owner && item.id === automation.id
        );
        if (!delivery) continue;

        try {
          await syncAutomationResult(
            automation,
            delivery,
            current,
            ownsHistory
          );
        } catch (error) {
          // Другие расписания всё ещё можно доставить. Это повторим при обновлении.
          console.warn('Failed to save AI automation result:', error);
        }
      }
    })
    .catch(error => {
      console.warn('Failed to refresh AI automations:', error);
    })
    .finally(() => {
      if (automationRefresh?.promise === promise) automationRefresh = undefined;
    });
  automationRefresh = { scope, promise };

  return promise;
};

/** Добавляет серверную сессию и один раз сохраняет результат конкретного запуска. */
const syncAutomationResult = async (
  automation: AiAutomationSummary,
  delivery: AutomationDelivery,
  current: () => boolean,
  ownsHistory: () => boolean
): Promise<void> => {
  const result = automation.lastResult;
  if (!current() || !result) return;

  const incoming = newAutomationMessages(automation, delivery.deliveredAt);
  if (!incoming.length) return;

  let session = getSession(automation.sessionId);
  if (session?.kind === 'agent') return;

  if (!session) {
    session = {
      id: automation.sessionId,
      historyScope: currentHistoryScope(),
      kind: 'chat',
      title: automation.title,
      description: automation.schedule,
      time: formatTime(
        automation.lastRunAt ?? automation.nextRunAt ?? undefined
      ),
      messages: []
    };
    persisted.sessions.unshift(session);
  }

  const sessionId = session.id;
  const added = await withSessionHistory(
    sessionId,
    async (): Promise<number> => {
      if (!current() || !getSession(sessionId)) return 0;

      const runtime = runtimes.get(sessionId);
      if (runtime) {
        // Сверка после ошибки чтения может завершиться после текущего опроса.
        const count = await runtime.appendExternalMessages(
          incoming,
          () => runtimes.get(sessionId) === runtime && ownsHistory()
        );
        if (current() && runtimes.get(sessionId) === runtime)
          syncSession(sessionId, runtime);

        return count;
      }

      const { conversationGeneration } =
        await getChatHistorySnapshot(sessionId);
      if (!current()) return 0;

      return appendChatMessages(
        sessionId,
        incoming,
        conversationGeneration ?? 0,
        undeliveredMessages
      );
    }
  );
  if (!current() || !getSession(sessionId)) return;
  delivery.deliveredAt = result.completedAt;
  if (!added) return;
  session.description = shorten(result.text);
  session.time = formatTime(result.completedAt);

  if (!automation.watchResults?.length || viewedSessionId.value === session.id) return;
  const existing = sessionActivities[session.id];
  if (existing?.status === 'running' || runtimes.get(session.id)?.pendingApproval.value) return;

  beginSessionActivity(session);
  const activity = sessionActivities[session.id];
  activity.status = result.outcome === 'success' ? 'success' : 'error';
  activity.updatedAt = result.completedAt;
  activity.description = added > 1
    ? `Получено сообщений СЭП за время отсутствия (${added})`
    : result.text.split('\n')[0];

  if (activity.isBackground && !session.muted) {
    void playMessageNotificationSound();
    notifyDesktopActivity(activity, activity.status, activity.description, false);
  }
};

/** Запускает синхронизацию после первого кадра, при возврате на вкладку и раз в минуту. */
const startAutomationPolling = (): void => {
  if (automationPollingStarted || typeof window === 'undefined') return;
  automationPollingStarted = true;
  void afterStartupPaint().then(() => {
    void refreshAutomations();
    window.addEventListener('focus', () => void refreshAutomations());
    window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshAutomations();
    }, 60_000);
  });
};

const clearSession = async (sessionId: string): Promise<void> => {
  const session = getSession(sessionId);
  if (!session) return;
  if (session.kind === 'agent' && !session.project?.workspaceId) {
    try {
      const chat = await loadAgentSession(session);
      if (chat.busy || chat.running)
        throw new Error('Дождитесь завершения операции.');
      chat.messages = [];
      await persistDesktopAgentMessages(chat);
      delete sessionActivities[sessionId];
    } catch (error) {
      showErrorNotification(getAiErrorMessage(error));
    }
    return;
  }
  const runtime = await ensureRuntime(sessionId);
  try {
    await runtime.clearMessages();
  } catch (error) {
    showErrorNotification(getAiErrorMessage(error));
    return;
  }
  syncSession(sessionId, runtime);
  delete sessionActivities[sessionId];
};

const clearAll = async (): Promise<void> => {
  const sessionId = activeSessionId.value;
  if (!sessionId) return;

  await clearSession(sessionId);
};

watch(
  () => useChatAccess().access.value.ai,
  allowed => {
    if (!allowed || activitiesOwnerId.value !== getChatAuthSession()?.user?.id)
      return;
    for (const sessionId of restoringActivityIds) {
      const session = getSession(sessionId);
      if (!session) continue;

      if (session.kind === 'agent') {
        const activity = sessionActivities[sessionId];
        if (
          activity?.status === 'running' ||
          (activity?.status === 'attention' &&
            activity.description === ACTIVITY_CONFIRMATION_REQUIRED)
        ) {
          setActivityStatus(
            activity,
            'attention',
            'Подключите папку, чтобы продолжить работу.'
          );
        }
        restoringActivityIds.delete(sessionId);
        continue;
      }
      void ensureRuntime(sessionId).catch(error => {
        const activity = sessionActivities[sessionId];
        if (activity && useChatAccess().access.value.ai)
          setActivityStatus(activity, 'error', getAiErrorMessage(error));
      });
    }
  },
  { immediate: true }
);

export const useAiAssistant = () => {
  startAutomationPolling();
  return {
    refreshConversationDirectory,
    refreshAgentPreviews,
    sessions: computed(() => persisted.sessions.filter(canViewSession)),
    activeTab,
    activeView,
    hasDesktopAgentTab,
    activeSessionId,
    activeSession,
    activeAgentChat,
    preferredAgentModel,
    preferredAgentEffort,
    availableAgentModels,
    availableAgentEffort,
    agentModelsLoading,
    agentModelsError,
    refreshAgentModels,
    isChoosingAgentDirectory,
    chooseAgentDirectory,
    setAssistantModel,
    catalogLoading,
    catalogError,
    refreshResponseCatalog,
    responseCatalog,
    activeResponseModel,
    modelSelection,
    setChatEffort,
    setAgentModel,
    setAssistantEffort,
    sendAgentMessage,
    canStopResponse,
    streamingAnswerId,
    stopAgentResponse,
    visibleMessages,
    activeTitle,
    isThinking,
    isResponseBusy,
    preparationStatus,
    conversationError,
    taskBusy,
    resolveActionTask,
    backgroundActivities,
    permissionMode,
    responseMode,
    startNewSession,
    selectSession,
    applyConversationInfo,
    updateAgentConversation,
    pendingMessageNavigation,
    requestMessageNavigation,
    setTab,
    sendMessage,
    sendSuggestedPrompt,
    updateApproval,
    toggleMessagePin,
    deleteMessages,
    editMessageAndResend,
    setViewedSession,
    markActivityRead,
    isCurrentActivityNotification: (sessionId: string, id: string): boolean =>
      sessionActivities[sessionId]?.notificationId === id,
    toggleSessionPin,
    deleteSession,
    clearSession,
    refreshAutomations,
    clearAll
  };
};
