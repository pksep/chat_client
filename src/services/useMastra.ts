import type { ResponseModelSelection } from './aiResponseModels';
import { undeliveredMessages } from './aiAutomations';
import type { AiSubmissionResult } from './aiSubmission';
import {
  fetchWithAiAccess,
  requireAiAccess,
  useChatAccess
} from '../composables/useChatAccess';
import { ref, watch, type Ref } from 'vue';
import { observeAiSubmission, type AiSubmissionObserver } from './aiSubmission';
import {
  appendChatMessages,
  ensureInitialChatHistory,
  saveMessages as saveChatMessages,
  getChatHistorySnapshot
} from './useChatDb';
import {
  fetchAiConversationState,
  fetchAiApprovalStatus,
  initializeAiConversation,
  fetchAiConversationTranscript,
  setAiConversationMessagePin,
  mutateAiConversation,
  resetAiConversation,
  type AiConversationState,
  type AiConversationReset,
  type AiHistoryMutation
} from './aiConversationHistory';
import { AIMessage, type AIMessageReference } from '../types/messages';
import {
  aiMessagePresentationSchema,
  type AiMessagePresentation
} from './aiConversationTranscript';
import { getConfig } from './useConfig';
import { generateUUID } from '../utils/generateUUID';
import { getAuthToken } from '../composables/useLogin';
import {
  getAuthUser,
  getChatAuthSession,
  getStoredChatAccessToken
} from '../composables/useAuth';
import { showErrorNotification } from '../composables/useNotifications';
import {
  approvalDecisionFromMessage,
  isApprovalReply,
  findPendingToolApproval,
  type ApprovalDecision,
  formatApprovalMessage,
  isStaleApprovalResponse,
  type PendingToolApproval
} from './mastraApproval';
import {
  getMastraToolError,
  AI_TOOL_RESULT_UNCONFIRMED,
  processMastraEventStream
} from './mastraEventStream';
import {
  refreshAiAttachments,
  type AiAttachmentReference
} from './aiAttachments';
import { extractAiOutputAttachments } from './aiOutputAttachments';
import { getAiErrorMessage } from './aiErrorMessages';
import { validateAiAttachments } from './aiAttachmentLimits';
import {
  parseAiAttachmentReferences,
  type AiMessageAttachment
} from './aiAttachmentReferences';
import {
  createAiConversationView,
  aiMessageRequestId
} from './aiConversationView';
import {
  actionTaskFromEvent,
  actionTaskSummary,
  controlAiActionTask,
  fetchAiActionTasks,
  type AiActionTask,
  type AiActionDecision
} from './aiActionTasks';
import { createMastraStreamLifecycle } from './mastraStreamLifecycle';
import { handleDesktopWorkspaceEvent, type DesktopWorkspace } from './desktop-workspace';
import { readAgentOutput, renderAgentSvgPreview } from './desktop-agent-output';

type Message = AIMessage;

interface MessageModelChoice {
  mode: 'quick' | 'advanced';
  selection?: ResponseModelSelection;
}

interface UseMastraOptions {
  agentId?: string;
  chatId?: string;
  baseUrl?: string;
  approvalMode?: Ref<'ask' | 'automatic'>;
  responseMode?: Ref<'quick' | 'advanced'>;
  resolveMessageModel?: () => Promise<ResponseModelSelection | undefined>;
  initializeServerHistory?: boolean;
  onApprovalStopped?: (description: string) => void;
  localHistoryKey?: string;
  desktopWorkspace?: () => DesktopWorkspace | undefined;
}

interface ToolApprovalRequestError extends Error {
  status: number;
  stale: boolean;
  code?: string;
}

interface ActiveResponse {
  messageId: string;
  historyVersion: number;
  requestId?: string;
  controller: AbortController;
  checkpoint?: Message;
  stop: () => void;
}

const AI_STREAM_UI_FLUSH_MS = 50;
const AI_STREAM_SAVE_DEBOUNCE_MS = 250;
const STOP_UNCONFIRMED =
  'Вывод остановлен. Сервер не подтвердил остановку ответа.';

// Браузер может оставить запрос открытым после отмены до получения заголовков.
function fetchAiResponse(
  url: string,
  init: RequestInit & { signal: AbortSignal }
): Promise<Response> {
  const { signal } = init;

  return new Promise<Response>((resolve, reject) => {
    signal.throwIfAborted();

    const onAbort = (): void => reject(signal.reason);

    signal.addEventListener('abort', onAbort, { once: true });
    void fetchWithAiAccess(url, init)
      .then(response => {
        if (signal.aborted) {
          void response.body?.cancel().catch(() => undefined);

          return;
        }

        resolve(response);
      }, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Новые записи с диска без повторов и без восстановления удалённых данных. */
const unseenMessages = (local: Message[], stored: Message[]): Message[] => {
  if (!stored.length) return [];

  const ids = new Set(local.map(message => message.id));
  const sources = new Set(local.map(message => message.sourceId));

  return stored.filter(message => {
    if (message.sourceId) return !sources.has(message.sourceId);
    if (message.id) return !ids.has(message.id);

    // У сообщений из старой локальной истории может ещё не быть идентификатора.
    return !local.some(
      item =>
        item.role === message.role &&
        item.timestamp === message.timestamp &&
        item.content === message.content
    );
  });
};

interface DeliveryChanges {
  messages: Message[];
  closedPromptId?: string;
}

/** Одни изменения для экрана и для ожидающих сохранения снимков. */
const mergeDeliveredHistory = (
  previous: Message[],
  changes: DeliveryChanges
): Message[] => {
  const local = changes.closedPromptId
    ? previous.map(message =>
        message.id === changes.closedPromptId
          ? { ...message, pendingToolApproval: undefined }
          : message
      )
    : previous;
  const added = unseenMessages(local, changes.messages);

  if (!added.length) return local;

  const streaming = local.findIndex(message => message.loading);

  if (streaming < 0) return [...local, ...added];

  return [...local.slice(0, streaming), ...added, ...local.slice(streaming)];
};

const useMastra = (options?: UseMastraOptions | false) => {
  if (!options) {
    return {
      messages: ref<Message[]>([]),
      sendMessage: async () => ({ accepted: false, responseText: null }),
      resolveToolApproval: async () => ({
        accepted: false,
        responseText: null
      }),
      resolveActionTask: async () => {},
      taskBusy: ref(false),
      historyBusy: ref(false),
      preparationStatus: ref('Подготавливаю ответ'),
      clearMessages: async () => {},
      deleteConversation: async () => {},
      dispose: () => {},
      stopResponse: () => {},
      wasResponseStopped: (): boolean => false,
      waitForHistory: async () => {},
      recheckApproval: async (): Promise<void> => {},
      toggleMessagePin: async () => {},
      deleteMessages: async () => {},
      editMessageAndResend: async () => {},
      appendExternalMessages: async (): Promise<number> => 0,
      isInitializing: ref(false),
      pendingApproval: ref<PendingToolApproval | null>(null),
      lastError: ref<string | null>(null)
    };
  }

  const config = getConfig();
  const defaultBaseUrl = config.CHAT_MASTRA_URL;
  const agentId = options.agentId ?? 'chat';
  let chatId = options.chatId;
  const baseUrl = options.baseUrl ?? defaultBaseUrl;

  const localWorkspace = Boolean(options.localHistoryKey);
  const normalizedBaseUrl = baseUrl?.replace(/\/+$/, '') ?? '';
  const apiBaseUrl = normalizedBaseUrl.endsWith('/api')
    ? normalizedBaseUrl
    : `${normalizedBaseUrl}/api`;
  const workspaceUrl = baseUrl?.replace(/\/+$/, '').replace(/\/api$/, '') + '/desktop-workspace';

  const messages: Ref<Message[]> = ref([]);
  const isInitializing = ref(!!chatId);
  const pendingApproval = ref<PendingToolApproval | null>(null);
  const lastError = ref<string | null>(null);
  const taskBusy = ref(false);
  const preparationStatus = ref('Подготавливаю ответ');
  const historyBusy = ref(false);
  let conversationGeneration: number | undefined;
  let conversationProtocol: 0 | 1 = 0;
  // После обнаружения серверной истории сбой её чтения не разрешает отправить старый клиентский снимок.
  let serverHistoryGeneration: number | undefined;
  let transcriptController: AbortController | undefined;
  let conversationDeleted = false;
  let historySnapshotLoaded = !chatId;
  let historySnapshotPromise: Promise<void> | undefined;
  const historyLoadError =
    'Не удалось загрузить историю чата. Сообщения не изменены. Попробуйте ещё раз.';
  let pendingReset:
    | (AiConversationReset & { action: 'clear' | 'delete' })
    | undefined;
  let pendingMutation:
    | Extract<AiHistoryMutation, { action: 'delete' }>
    | undefined;
  let pendingEdit:
    | {
        operation: Extract<AiHistoryMutation, { action: 'edit' }>;
        identity: string;
      }
    | undefined;
  let pendingDelivery:
    | {
        historyVersion: number;
        read: () => Promise<DeliveryChanges | undefined>;
      }
    | undefined;

  const saveMessages = async (
    id: string,
    history: Message[]
  ): Promise<void> => {
    if (!historySnapshotLoaded) throw new Error(historyLoadError);

    const version = historyVersion;
    const delivery = pendingDelivery;
    const checkpoint = activeResponse?.checkpoint;

    // Снимок, подготовленный при доставке, не должен затереть её следующей записью.
    const changes =
      delivery?.historyVersion === version ? await delivery.read() : undefined;

    if (disposed || version !== historyVersion) return;

    const combined = changes
      ? mergeDeliveredHistory(history, changes)
      : history;

    const persistedHistory = combined.flatMap(message => {
      // Опрос задачи и закрепление могут сохранить историю, пока сервер
      // принимает решение. После перезагрузки сначала проверяем его статус.
      if (
        checkpoint?.approvalCheck &&
        checkpoint.approvalCheck.promptId === message.id
      )
        return [{ ...message, pendingToolApproval: undefined }];

      if (!message.loading) return [message];
      if (
        !message.content.trim() &&
        !message.outputAttachments?.length &&
        !message.productionActivity &&
        !message.projectFiles?.length &&
        !message.actionTask &&
        !message.pendingToolApproval
      )
        return checkpoint && message.id === checkpoint.id ? [checkpoint] : [];

      return [{ ...message, loading: false }];
    });
    return saveChatMessages(
      options.localHistoryKey ?? id,
      persistedHistory,
      conversationGeneration ?? 0,
      conversationProtocol
    );
  };
  let taskPollTimer: ReturnType<typeof setTimeout> | undefined;
  let taskRefreshPending = false;
  const taskDecisions = new Set<string>();
  let disposed = false;
  let historyVersion = 0;
  const manualStop = new DOMException('Ответ остановлен', 'AbortError');
  const responseStopped = ref(false);
  let activeResponse: ActiveResponse | undefined;

  const invalidateResponse = () => {
    const previous = activeResponse;
    activeResponse = undefined;
    previous?.controller.abort();
    if (previous)
      messages.value = messages.value.map(message =>
        message.id === previous.messageId
          ? { ...message, loading: false }
          : message
      );
  };

  /** Закрывает только клиентское чтение; уже принятые сервером действия не отменяет. */
  const dispose = () => {
    stopAccessWatch();
    disposed = true;
    historyVersion += 1;
    clearTimeout(taskPollTimer);
    transcriptController?.abort();
    invalidateResponse();
  };

  const stopAccessWatch = watch(
    () => useChatAccess().access.value.ai,
    allowed => {
      if (!allowed) dispose();
    },
    { flush: 'sync' }
  );

  const applyActionTask = async (
    task: AiActionTask,
    preferredMessageId?: string,
    persist = true
  ) => {
    if (disposed) return;
    let index = messages.value.findIndex(
      message => message.actionTask?.id === task.id
    );
    if (index < 0 && preferredMessageId)
      index = messages.value.findIndex(
        message =>
          message.id === preferredMessageId &&
          message.role === 'assistant' &&
          message.requestId === task.requestId
      );
    if (index < 0)
      index = messages.value.findLastIndex(
        message =>
          message.role === 'assistant' && message.requestId === task.requestId
      );
    if (
      index >= 0 &&
      (messages.value[index].actionTask?.version ?? 0) >= task.version
    )
      return;
    const next = [...messages.value];
    if (index < 0) {
      index = next.length;
      next.push({
        id: generateUUID(),
        role: 'assistant',
        content: '',
        timestamp: task.createdAt,
        requestId: task.requestId
      });
    }
    next[index] = {
      ...next[index],
      actionTask: task,
      content: actionTaskSummary(task)
    };
    messages.value = next;
    if (chatId && persist) await saveMessages(chatId, next);
  };
  let taskRefreshError: string | null = null;

  const refreshActionTasks = async () => {
    if (disposed || !chatId || taskRefreshPending) return;
    const version = historyVersion;
    taskRefreshPending = true;
    try {
      const tasks = await fetchAiActionTasks(baseUrl, chatId);
      if (disposed || version !== historyVersion) return;
      if (tasks && taskRefreshError) {
        if (lastError.value === taskRefreshError) lastError.value = null;
        taskRefreshError = null;
      }
      if (tasks)
        for (const task of [...tasks].reverse()) {
          if (disposed || version !== historyVersion) return;
          await applyActionTask(task);
        }
    } catch (error) {
      if (disposed || version !== historyVersion) return;
      if (messages.value.some(message => message.actionTask)) {
        taskRefreshError = getAiErrorMessage(error);
        lastError.value = taskRefreshError;
      }
    } finally {
      taskRefreshPending = false;
    }
  };
  const pollActionTasks = () => {
    clearTimeout(taskPollTimer);
    if (disposed) return;
    taskPollTimer = setTimeout(
      async () => {
        const version = historyVersion;
        await refreshActionTasks();
        if (disposed || version !== historyVersion) return;
        if (
          taskBusy.value ||
          messages.value.some(
            message =>
              message.actionTask &&
              ['running', 'needs_review'].includes(message.actionTask.status)
          )
        )
          pollActionTasks();
      },
      messages.value.some(
        message => message.actionTask?.status === 'needs_review'
      ) && !taskBusy.value
        ? 3000
        : 1000
    );
  };
  const resolveActionTask = async (id: string, decision: AiActionDecision) => {
    const decisionKey = `${id}:${decision}`;
    if (
      !chatId ||
      disposed ||
      taskDecisions.has(decisionKey) ||
      (taskBusy.value && decision !== 'cancel')
    )
      return;
    const task = messages.value.find(
      message => message.actionTask?.id === id
    )?.actionTask;
    if (!task) return;
    const version = historyVersion;
    taskDecisions.add(decisionKey);
    taskBusy.value = true;
    lastError.value = null;
    pollActionTasks();
    try {
      const updated = await controlAiActionTask(
        baseUrl,
        chatId,
        task,
        decision
      );
      if (!disposed && version === historyVersion)
        await applyActionTask(updated);
    } catch (error) {
      if (disposed || version !== historyVersion) return;
      lastError.value = getAiErrorMessage(error);
      showErrorNotification(lastError.value);
    } finally {
      taskDecisions.delete(decisionKey);
      taskBusy.value = taskDecisions.size > 0;
      if (!disposed && version === historyVersion) {
        await refreshActionTasks();
        pollActionTasks();
      }
    }
  };
  let initializationPromise: Promise<void> = Promise.resolve();

  let activeAttachments: AiMessageAttachment[] = [];

  const clearStoredPendingApproval = (approval: PendingToolApproval): void => {
    const messageIndex = messages.value.findLastIndex(
      message =>
        message.pendingToolApproval?.toolCallId === approval.toolCallId &&
        message.pendingToolApproval?.runId === approval.runId
    );
    if (messageIndex < 0) return;

    const nextMessages = [...messages.value];
    nextMessages[messageIndex] = {
      ...nextMessages[messageIndex],
      pendingToolApproval: undefined
    };
    messages.value = nextMessages;
  };

  /** Сохраняет весь набор: истечение ссылки не удаляет файл и не меняет номера остальных. */
  const restoreMessageAttachments = (
    history: Message[]
  ): AiMessageAttachment[] => {
    const stored = history
      .slice()
      .reverse()
      .find(
        message => message.role === 'user' && Array.isArray(message.attachments)
      )?.attachments;

    return stored ? [...stored] : [];
  };

  /** Доступ проверяется и обновляется перед отправкой, а не фильтруется при чтении списка. */
  const getActiveAttachments = (): AiMessageAttachment[] => {
    return activeAttachments;
  };

  const createRequestContext = (
    modelChoice: MessageModelChoice,
    attachments: AiMessageAttachment[] = getActiveAttachments(),
    forceStrictApproval = false,
    explicitRequestId?: string,
    presentation?: AiMessagePresentation
  ): Map<string, unknown> => {
    const requestContext = new Map<string, unknown>();
    const workspace = options.desktopWorkspace?.();
    if (workspace) requestContext.set('desktopWorkspaceId', workspace.id);
    if (modelChoice.selection)
      requestContext.set('modelSelection', modelChoice.selection);
    requestContext.set(
      'approvalMode',
      !forceStrictApproval && options.approvalMode?.value === 'automatic'
        ? 'automatic'
        : 'strict'
    );
    requestContext.set('responseMode', modelChoice.mode);
    requestContext.set(
      'attachments',
      parseAiAttachmentReferences(attachments).map(
        ({
          name,
          size,
          contentType,
          transferToken,
          attachmentId,
          contentHash
        }) => ({
          ...(attachmentId ? { attachmentId, contentHash } : {}),
          name,
          size,
          contentType,
          transferToken
        })
      )
    );
    if (localWorkspace && !workspace) throw new Error('Сначала подключите папку проекта.');
    if (chatId) requestContext.set('threadId', chatId);
    if (conversationGeneration !== undefined)
      requestContext.set('conversationGeneration', conversationGeneration);
    if (conversationProtocol === 1)
      requestContext.set('conversationProtocol', 1);
    if (conversationProtocol === 1 && presentation)
      requestContext.set(
        'messagePresentation',
        aiMessagePresentationSchema.parse(presentation)
      );
    const requestId =
      explicitRequestId ??
      aiMessageRequestId(
        messages.value.findLast(message => message.role === 'user')
      );
    if (requestId) requestContext.set('requestId', requestId);

    return requestContext;
  };

  async function stopServerResponse(
    threadId: string,
    requestId: string,
    generation: number,
    token: string,
    resourceId?: string
  ): Promise<boolean> {
    const signal = AbortSignal.timeout(4500);

    // Запрос остановки может опередить регистрацию ответа на сервере.
    for (const delay of [0, 150, 300, 600]) {
      if (delay) await new Promise<void>(resolve => setTimeout(resolve, delay));
      const response = await fetchAiResponse(
        `${apiBaseUrl}/agents/${encodeURIComponent(agentId)}/threads/abort`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            threadId,
            resourceId,
            requestContext: { threadId, requestId, conversationGeneration: generation }
          }),
          signal
        }
      );

      if (response.status === 409) continue;
      if (!response.ok) return false;

      const body: unknown = await response.json();
      if (body && typeof body === 'object' && 'aborted' in body && body.aborted === true) {
        return true;
      }
    }

    return false;
  }

  const requestToolApproval = async (
    modelChoice: MessageModelChoice,
    approval: PendingToolApproval,
    decision: Exclude<ApprovalDecision, null>,
    token: string,
    requestId: string | undefined,
    abortSignal: AbortSignal,
    attachments: AiMessageAttachment[] = getActiveAttachments()
  ): Promise<Response> => {
    validateAiAttachments(attachments);
    const action =
      decision === 'approve' ? 'approve-tool-call' : 'decline-tool-call';
    const response = await fetchAiResponse(
      localWorkspace ? `${workspaceUrl}/${action}` : `${apiBaseUrl}/agents/${encodeURIComponent(agentId)}/${action}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          runId: approval.runId,
          toolCallId: approval.toolCallId,
          ...(decision === 'decline'
            ? { reason: 'Пользователь отменил действие в чате.' }
            : {}),
          requestContext: {
            desktopWorkspaceId: options.desktopWorkspace?.()?.id,
            approvalMode:
              options.approvalMode?.value === 'automatic'
                ? 'automatic'
                : 'strict',
            responseMode: modelChoice.mode,
            ...(modelChoice.selection
              ? { modelSelection: modelChoice.selection }
              : {}),
            ...(chatId ? { threadId: chatId } : {}),
            ...(conversationGeneration !== undefined
              ? { conversationGeneration }
              : {}),
            requestId,
            attachments: parseAiAttachmentReferences(attachments).map(
              ({
                name,
                size,
                contentType,
                transferToken,
                attachmentId,
                contentHash
              }) => ({
                ...(attachmentId ? { attachmentId, contentHash } : {}),
                name,
                size,
                contentType,
                transferToken
              })
            )
          }
        }),
        signal: abortSignal
      }
    );

    if (!response.ok) {
      const responseBody = await response.text().catch(() => '');
      const stale =
        [400, 404, 409].includes(response.status) &&
        isStaleApprovalResponse(responseBody);
      let parsedBody;
      try {
        parsedBody = JSON.parse(responseBody);
      } catch {
        /* Ответ прокси может не быть JSON. */
      }
      const error = new Error(
        stale
          ? 'Подтверждение устарело после обновления сервиса'
          : getAiErrorMessage({ status: response.status, body: parsedBody })
      ) as ToolApprovalRequestError;
      Object.assign(error, {
        status: response.status,
        stale,
        code:
          typeof parsedBody?.code === 'string' ? parsedBody.code : undefined,
        body: parsedBody
      });
      throw error;
    }

    return response;
  };

  const loadHistorySnapshot = (): Promise<void> => {
    if (historySnapshotLoaded || disposed || !chatId) return Promise.resolve();
    historySnapshotPromise ??= getChatHistorySnapshot(options.localHistoryKey ?? chatId)
      .then(
        ({
          messages: initialMessages,
          conversationGeneration: generation,
          conversationProtocol: protocol
        }) => {
          if (disposed) return;
          messages.value = initialMessages.map(message => ({
            ...message,
            id: message.id || generateUUID()
          }));
          activeAttachments = restoreMessageAttachments(initialMessages);
          pendingApproval.value =
            !localWorkspace && protocol === 1 ? null : findPendingToolApproval(initialMessages);
          conversationGeneration = localWorkspace ? undefined : generation;
          conversationProtocol = localWorkspace ? 0 : (protocol ?? 0);
          if (conversationProtocol === 1) serverHistoryGeneration = generation ?? 0;
          historySnapshotLoaded = true;
        }
      )
      .finally(() => {
        historySnapshotPromise = undefined;
      });
    return historySnapshotPromise;
  };

  let confirmedAnswerRequests = new Set<string>();

  /** Предупреждение, добавленное клиентом, не подтверждает ответ сервера. */
  const confirmedRequests = (
    snapshot: Awaited<ReturnType<typeof fetchAiConversationTranscript>>
  ): Set<string> => {
    const incomplete = new Set(
      snapshot.incompleteMessages.map(message => message.requestId)
    );

    return new Set(
      snapshot.messages
        .filter(
          message =>
            message.role === 'assistant' &&
            !incomplete.has(message.requestId) &&
            message.pendingToolApprovals.length === 0 &&
            (message.content.trim() ||
              message.outputAttachments.length > 0 ||
              message.activity)
        )
        .map(message => message.requestId)
    );
  };

  const applyConversationState = async (
    state: AiConversationState,
    snapshot?: Awaited<ReturnType<typeof fetchAiConversationTranscript>>
  ): Promise<boolean> => {
    if (
      disposed ||
      (conversationGeneration !== undefined &&
        state.generation < conversationGeneration)
    )
      return false;
    const initialEmpty =
      conversationGeneration === undefined && messages.value.length === 0;
    const generationChanged =
      state.deleted || state.generation !== (conversationGeneration ?? 0);
    const changed =
      generationChanged || (state.protocol === 1 && conversationProtocol !== 1);
    if (
      !state.deleted &&
      state.protocol !== 1 &&
      ((!changed && conversationProtocol === 1) ||
        (serverHistoryGeneration !== undefined &&
          state.generation <= serverHistoryGeneration))
    )
      throw new Error(
        'Не удалось подтвердить серверную версию переписки. Сохранённые сообщения не изменены.'
      );
    // Проекцию проверяем до смены версии и очистки экрана. Ошибка не должна
    // превратить прежний кэш в пустую переписку с уже новой версией.
    const next = snapshot
      ? createAiConversationView(
          snapshot,
          generationChanged ? [] : messages.value
        )
      : changed
        ? []
        : messages.value;
    const nextAttachments = snapshot
      ? restoreMessageAttachments(next)
      : undefined;
    if (state.protocol === 1 && conversationProtocol !== 1)
      pendingApproval.value = null;
    conversationGeneration = state.generation;
    conversationProtocol = state.protocol ?? 0;
    if (state.protocol === 1)
      serverHistoryGeneration = Math.max(
        serverHistoryGeneration ?? 0,
        state.generation
      );
    conversationDeleted = state.deleted;
    if (changed) {
      historyVersion += 1;
      invalidateResponse();
      transcriptController?.abort();
      clearTimeout(taskPollTimer);
      pendingApproval.value = null;
      activeAttachments = [];
      messages.value = [];
    }
    if (snapshot) {
      confirmedAnswerRequests = confirmedRequests(snapshot);
      messages.value = next;
      activeAttachments = nextAttachments!;
      pendingApproval.value = findPendingToolApproval(messages.value);
    }
    if (chatId && (changed || snapshot))
      await saveMessages(chatId, messages.value);
    else if (chatId && initialEmpty) await ensureInitialChatHistory(chatId);

    return changed;
  };

  const refreshServerHistory = async (waitingFor?: {
    requestId?: string;
  }): Promise<void> => {
    if (
      !chatId ||
      disposed ||
      conversationDeleted ||
      conversationProtocol !== 1
    )
      return;
    const generation = conversationGeneration!;
    const version = historyVersion;
    transcriptController?.abort();
    const controller = new AbortController();
    transcriptController = controller;
    try {
      const snapshot = await fetchAiConversationTranscript(
        baseUrl,
        chatId,
        generation,
        controller.signal
      );
      if (
        disposed ||
        controller.signal.aborted ||
        version !== historyVersion ||
        generation !== conversationGeneration
      )
        return;
      const next = createAiConversationView(snapshot, messages.value);
      confirmedAnswerRequests = confirmedRequests(snapshot);

      if (waitingFor) {
        const { requestId } = waitingFor;
        const confirmed =
          requestId &&
          (confirmedAnswerRequests.has(requestId) ||
            snapshot.tasks.some(task => task.requestId === requestId) ||
            snapshot.messages.some(
              item =>
                item.role === 'assistant' &&
                item.requestId === requestId &&
                item.pendingToolApprovals.length > 0
            ));

        if (!confirmed) {
          lastError.value = snapshot.incompleteMessages.some(
            item => item.requestId === requestId
          )
            ? AI_TOOL_RESULT_UNCONFIRMED
            : 'ИИ не вернул результат. Попробуйте повторить запрос.';
        }
      }

      messages.value = next;
      activeAttachments = restoreMessageAttachments(next);
      pendingApproval.value = findPendingToolApproval(next);

      // После пустого потока задача может впервые появиться в истории сервера.
      if (
        snapshot.tasks.some(task =>
          ['running', 'needs_review'].includes(task.status)
        )
      )
        pollActionTasks();

      await saveMessages(chatId, next);
    } catch (error) {
      // Завершение старой загрузки не сообщает ошибку новому запросу или очищенному чату.
      if (
        disposed ||
        controller.signal.aborted ||
        version !== historyVersion ||
        generation !== conversationGeneration
      )
        return;
      throw error;
    } finally {
      if (transcriptController === controller) transcriptController = undefined;
    }
  };

  const approvalWarning = (
    decision: 'approve' | 'decline',
    received: boolean
  ): string => {
    if (decision === 'decline') {
      return received
        ? 'Сервер получил решение. Отмена действия не подтверждена. Проверьте результат в СЭП.'
        : 'Не удалось проверить, получил ли сервер решение об отмене. Проверьте результат в СЭП.';
    }

    const receipt = received
      ? 'Сервер получил решение. Результат не подтверждён.'
      : 'Не удалось проверить, получил ли сервер решение.';

    return `${receipt} Остановка ответа не отменяет действие. Проверьте результат в СЭП.`;
  };

  // Сводки и оповещения по другим поручениям могут прийти после решения.
  const lastConversationMessage = (): Message | undefined =>
    messages.value.findLast(item => !item.sourceId && !item.actionTask);

  // При обрыве связи можно проверить исходный запрос, но нельзя отправить решение ещё раз.
  const verifyStoppedApproval = async (reply: Message): Promise<void> => {
    const check = reply.approvalCheck;
    const { requestId } = reply;

    if (
      !chatId ||
      disposed ||
      localWorkspace ||
      !check ||
      !requestId ||
      conversationProtocol !== 0 ||
      conversationDeleted ||
      pendingApproval.value
    )
      return;

    const version = historyVersion;
    const { runId, toolCallId } = check.approval;
    const status = await fetchAiApprovalStatus(baseUrl, chatId, {
      generation: conversationGeneration ?? 0,
      requestId,
      runId,
      toolCallId
    }).catch(() => 'unknown');

    if (
      disposed ||
      version !== historyVersion ||
      pendingApproval.value ||
      lastConversationMessage()?.id !== reply.id
    )
      return;

    const prompt = messages.value.find(
      message =>
        message.id === check.promptId &&
        message.role === 'assistant' &&
        message.requestId === requestId
    );

    const stopError = check.stopUnconfirmed ? STOP_UNCONFIRMED : null;

    if (status === 'pending' && prompt) {
      messages.value = messages.value.flatMap((item): Message[] => {
        if (item.id === prompt.id)
          return [{ ...item, pendingToolApproval: check.approval }];
        if (item.id !== reply.id) return [item];

        return stopError
          ? [{ ...item, content: stopError, approvalCheck: undefined }]
          : [];
      });
      pendingApproval.value = check.approval;
      lastError.value = stopError;
    } else {
      const received = status === 'accepted';
      const content = received
        ? [stopError, approvalWarning(check.decision, true)]
            .filter(Boolean)
            .join(' ')
        : reply.content;

      lastError.value = content;
      messages.value = messages.value.map(item =>
        item.id === reply.id
          ? { ...item, content, approvalCheck: received ? undefined : check }
          : item
      );
    }

    if (!activeResponse && status !== 'unknown')
      await saveMessages(chatId, messages.value);
  };

  const recheckApproval = async (): Promise<void> => {
    if (activeResponse || historyBusy.value || disposed) return;

    const reply = lastConversationMessage();

    if (!reply?.approvalCheck) return;

    historyBusy.value = true;

    try {
      await verifyStoppedApproval(reply);
    } finally {
      historyBusy.value = false;
    }
  };

  const synchronizeConversation = async (
    purpose: 'read' | 'submit' = 'read'
  ): Promise<boolean> => {
    if (!chatId || disposed) return false;
    await loadHistorySnapshot();
    if (disposed || localWorkspace) return false;
    const version = historyVersion;
    let state = await fetchAiConversationState(baseUrl, chatId);
    if (disposed || version !== historyVersion) return false;
    if (
      purpose === 'submit' &&
      options.initializeServerHistory &&
      !state.deleted &&
      state.protocol !== 1
    )
      state = await initializeAiConversation(baseUrl, chatId, state.generation);
    if (disposed || version !== historyVersion) return false;
    let snapshot:
      | Awaited<ReturnType<typeof fetchAiConversationTranscript>>
      | undefined;
    if (!state.deleted && state.protocol === 1) {
      serverHistoryGeneration = Math.max(
        serverHistoryGeneration ?? 0,
        state.generation
      );
      transcriptController?.abort();
      const controller = new AbortController();
      transcriptController = controller;
      try {
        snapshot = await fetchAiConversationTranscript(
          baseUrl,
          chatId,
          state.generation,
          controller.signal
        );
        if (disposed || version !== historyVersion) return false;
        if (controller.signal.aborted) throw new Error(historyLoadError);
      } finally {
        if (transcriptController === controller)
          transcriptController = undefined;
      }
    }
    const changed = await applyConversationState(state, snapshot);
    if (pendingReset && pendingReset.generation < state.generation)
      pendingReset = undefined;
    return changed;
  };

  if (chatId) {
    initializationPromise = synchronizeConversation()
      .then(recheckApproval)
      .then(() => {
        isInitializing.value = false;
        if (!disposed && !conversationDeleted)
          void refreshActionTasks().then(pollActionTasks);
      })
      .catch(error => {
        console.error('Failed to get messages for conversation:', error);
        lastError.value = historySnapshotLoaded
          ? getAiErrorMessage(error)
          : historyLoadError;
        isInitializing.value = false;
      });
  } else {
    isInitializing.value = false;
  }

  const submitMessage = async (
    input: string,
    onFinish?: () => void,
    abortSignal?: AbortSignal,
    approvalDecisionOverride: Exclude<ApprovalDecision, null> | null = null,
    appendUserMessage = true,
    attachments: AiAttachmentReference[] = [],
    replyTo?: AIMessageReference,
    modelInput?: string,
    preparedInput?: { requestId: string; generation: number },
    submission?: AiSubmissionObserver,
    localMessageId?: string,
    localFiles?: Message['localFiles']
  ): Promise<void> => {
    await requireAiAccess();
    if (disposed || !input.trim()) return;

    const selection = await options.resolveMessageModel?.();
    if (disposed || abortSignal?.aborted) return;

    const modelChoice: MessageModelChoice = {
      mode: options.responseMode?.value ?? 'quick',
      selection
    };

    lastError.value = null;

    if (!chatId) {
      chatId = generateUUID();
      messages.value = [];
      isInitializing.value = false;
    }
    const memoryResourceId =
      getAuthUser()?.id || getChatAuthSession()?.user?.id || undefined;
    const memory = {
      thread: chatId,
      ...(memoryResourceId ? { resource: memoryResourceId } : {})
    };

    if (isInitializing.value) await initializationPromise;
    if (
      activeResponse &&
      !messages.value.some(
        message => message.id === activeResponse?.messageId && message.loading
      )
    )
      invalidateResponse();
    if (disposed || activeResponse) return;
    const beforeSyncVersion = historyVersion;
    let historyError: unknown;
    try {
      const changed = await synchronizeConversation('submit');
      if (
        disposed ||
        historyVersion !== beforeSyncVersion + (changed ? 1 : 0)
      ) {
        return;
      }
      if (conversationDeleted || (changed && approvalDecisionOverride)) {
        lastError.value = conversationDeleted
          ? 'Этот чат уже удалён. Создайте новый чат для следующего поручения.'
          : 'История чата изменена. Прежнее подтверждение больше не действует.';
        showErrorNotification(lastError.value);
        return;
      }
    } catch (error) {
      if (disposed || historyVersion !== beforeSyncVersion) {
        return;
      }
      if (
        options.initializeServerHistory ||
        conversationProtocol === 1 ||
        serverHistoryGeneration !== undefined
      ) {
        lastError.value = getAiErrorMessage(error);
        showErrorNotification(lastError.value);
        return;
      }
      if (!historySnapshotLoaded) {
        lastError.value = historyLoadError;
        showErrorNotification(lastError.value);
        return;
      }
      historyError = error;
    }
    if (disposed || activeResponse) return;
    if (
      preparedInput &&
      (conversationGeneration !== preparedInput.generation ||
        aiMessageRequestId(
          messages.value.findLast(message => message.role === 'user')
        ) !== preparedInput.requestId)
    ) {
      throw new Error(
        'История изменилась после редактирования. Исправленный запрос не отправлен повторно; обновите чат.'
      );
    }

    const pendingPlan =
      !preparedInput &&
      messages.value.findLast(
        message => message.actionTask?.status === 'waiting_approval'
      )?.actionTask;
    if (!approvalDecisionOverride && (pendingPlan || pendingApproval.value) && isApprovalReply(input)) {
      showErrorNotification('Для выполнения нажмите «Подтвердить» на карточке действия.');

      return;
    }

    const planDecision =
      pendingPlan && !approvalDecisionOverride ? approvalDecisionFromMessage(input) : null;
    if (pendingPlan && planDecision) {
      submission?.accept();
      await resolveActionTask(
        pendingPlan.id,
        planDecision === 'approve' ? 'approve' : 'cancel'
      );
      return;
    }

    const previousAttachments = activeAttachments;
    const unsavedMessageIds = new Set<string>();
    const discardUnacceptedMessages = () => {
      messages.value = messages.value.filter(
        message => !message.id || !unsavedMessageIds.has(message.id)
      );
      activeAttachments = previousAttachments;
    };
    if (attachments.length > 0) activeAttachments = [...attachments];
    let requestAttachments = [...getActiveAttachments()];

    const lastMessage = messages.value[messages.value.length - 1];
    if (lastMessage?.role === 'assistant' && lastMessage?.loading) return;

    const inferredApprovalDecision =
      !preparedInput && pendingApproval.value
        ? approvalDecisionFromMessage(input)
        : null;
    const effectiveApprovalDecision =
      approvalDecisionOverride || inferredApprovalDecision;
    const shouldAppendUserMessage =
      appendUserMessage && !inferredApprovalDecision;

    if (shouldAppendUserMessage) {
      const requestId = localMessageId ?? generateUUID();
      unsavedMessageIds.add(requestId);
      const userMessage: Message = {
        id: requestId,
        requestId,
        ...(localFiles?.length ? { localFiles } : {}),
        role: 'user',
        content: input,
        ...(modelInput?.trim() && modelInput.trim() !== input.trim()
          ? { modelContent: modelInput }
          : {}),
        timestamp: Date.now(),
        ...(requestAttachments.length > 0
          ? {
              attachments: requestAttachments.map(file => ({ ...file }))
            }
          : {}),
        ...(replyTo ? { replyTo } : {})
      };
      messages.value = [...messages.value, userMessage];
    }

    const approvalDecision = pendingApproval.value
      ? effectiveApprovalDecision
      : null;

    if (pendingApproval.value && !approvalDecision) {
      const reminderMessage: Message = {
        id: generateUUID(),
        role: 'assistant',
        content:
          'Сейчас ожидается решение по действию. Выберите «Подтвердить» или «Отменить» на карточке.',
        loading: false,
        timestamp: Date.now()
      };
      messages.value = [...messages.value, reminderMessage];
      unsavedMessageIds.add(reminderMessage.id!);
      const version = historyVersion;
      try {
        await saveMessages(chatId, messages.value);
      } catch (error) {
        if (!disposed && version === historyVersion) {
          discardUnacceptedMessages();
          lastError.value = getAiErrorMessage(error);
          throw error;
        }
        return;
      }
      if (disposed || version !== historyVersion) return;
      submission?.accept();
      submission?.respond(reminderMessage.content);
      return;
    }

    const requestMessages = messages.value
      .filter(message => !message.loading && message.content.trim())
      .map(message => {
        const messageContent =
          message.role === 'user' && message.modelContent?.trim()
            ? message.modelContent
            : message.content;
        const content =
          conversationProtocol === 0 && message.replyTo
            ? `${messageContent}\n\nКонтекст ответа:\n${
                message.replyTo.role === 'user' ? 'Пользователь' : 'Ассистент'
              }: ${message.replyTo.content}`
            : messageContent;

        return message.role === 'user'
          ? { role: 'user' as const, content }
          : { role: 'assistant' as const, content };
      });

    if (requestAttachments.length > 0 && conversationProtocol === 0) {
      const lastUserMessageIndex = requestMessages.findLastIndex(
        message => message.role === 'user'
      );
      if (lastUserMessageIndex >= 0) {
        const manifest = requestAttachments
          .map(
            (attachment, index) =>
              `${index + 1}. ${attachment.name} (${attachment.contentType}, ${attachment.size} байт)`
          )
          .join('\n');
        requestMessages[lastUserMessageIndex] = {
          ...requestMessages[lastUserMessageIndex],
          content: `${requestMessages[lastUserMessageIndex].content}\n\nДоступные вложения текущего запроса:\n${manifest}`
        };
      }
    }

    const decisionApproval = approvalDecision ? pendingApproval.value : null;
    const approvalPrompt = decisionApproval
      ? messages.value.findLast(
          message =>
            message.pendingToolApproval?.toolCallId ===
              decisionApproval.toolCallId &&
            message.pendingToolApproval?.runId === decisionApproval.runId
        )
      : undefined;

    const assistantMessage: Message = {
      id: generateUUID(),
      requestId:
        approvalPrompt?.requestId ??
        aiMessageRequestId(
          messages.value.findLast(message => message.role === 'user')
        ),
      role: 'assistant',
      content: '',
      loading: true,
      timestamp: Date.now()
    };
    const checkpoint: Message | undefined =
      decisionApproval &&
      approvalDecision &&
      approvalPrompt?.id &&
      approvalPrompt.requestId &&
      conversationProtocol === 0 &&
      !localWorkspace
        ? {
            ...assistantMessage,
            loading: false,
            content: approvalWarning(approvalDecision, false),
            approvalCheck: {
              promptId: approvalPrompt.id,
              approval: decisionApproval,
              decision: approvalDecision
            }
          }
        : undefined;
    const streamLifecycle = createMastraStreamLifecycle(abortSignal);
    let cancelGeneration: (() => Promise<boolean>) | undefined;
    let stopRequest: Promise<boolean> | undefined;
    const run: ActiveResponse = {
      messageId: assistantMessage.id!,
      requestId: assistantMessage.requestId,
      historyVersion,
      controller: streamLifecycle.controller,
      stop(): void {
        if (streamLifecycle.controller.signal.aborted) return;

        responseStopped.value = true;
        preparationStatus.value = 'Останавливаю ответ';
        stopRequest = cancelGeneration?.().catch(() => false);
        streamLifecycle.controller.abort(manualStop);
      }
    };
    responseStopped.value = false;
    activeResponse = run;
    const responseIndex = () =>
      !disposed && activeResponse === run
        ? messages.value.findIndex(
            message =>
              message.id === run.messageId && message.role === 'assistant'
          )
        : -1;
    const isCurrentResponse = () => responseIndex() >= 0;
    messages.value = [...messages.value, assistantMessage];
    unsavedMessageIds.add(assistantMessage.id!);
    let submissionSaved = false;
    let streamReceived = false;
    let waitingForServerAnswer = false;
    let approvalSent = false;
    let pendingText = '';
    let uiFlushTimer: ReturnType<typeof setTimeout> | undefined;
    let saveDebounceTimer: ReturnType<typeof setTimeout> | undefined;
    let streamSaveError: unknown;
    let streamSavePromise = Promise.resolve();

    const persistStreamSnapshot = () => {
      const snapshot = messages.value;
      const version = historyVersion;

      streamSavePromise = streamSavePromise
        .then(async (): Promise<void> => {
          if (version === historyVersion && isCurrentResponse())
            await saveMessages(chatId!, snapshot);
        })
        .catch(error => {
          streamSaveError ??= error;
          run.controller.abort(error);
        });
    };
    const scheduleStreamSave = () => {
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = setTimeout(() => {
        saveDebounceTimer = undefined;
        persistStreamSnapshot();
      }, AI_STREAM_SAVE_DEBOUNCE_MS);
    };
    const flushUiUpdates = () => {
      clearTimeout(uiFlushTimer);
      uiFlushTimer = undefined;
      if (!pendingText) return;
      const text = pendingText;
      pendingText = '';
      const assistantMessageIndex = responseIndex();
      if (
        assistantMessageIndex < 0 ||
        messages.value[assistantMessageIndex].actionTask
      )
        return;
      const newMessages = [...messages.value];
      newMessages[assistantMessageIndex] = {
        ...newMessages[assistantMessageIndex],
        content: newMessages[assistantMessageIndex].content + text
      };
      messages.value = newMessages;
      scheduleStreamSave();
    };
    const bufferTextUpdate = (text: string) => {
      pendingText += text;
      uiFlushTimer ??= setTimeout(flushUiUpdates, AI_STREAM_UI_FLUSH_MS);
    };

    try {
      await saveMessages(chatId, messages.value);
      submissionSaved = true;
      if (!isCurrentResponse()) return;
      submission?.accept();
      if (historyError) throw historyError;
      run.controller.signal.throwIfAborted();
      preparationStatus.value = 'Подготавливаю ответ';
      validateAiAttachments(requestAttachments);
      if (approvalDecision === 'decline') requestAttachments = [];
      else if (requestAttachments.length) {
        preparationStatus.value = 'Проверяю доступ к вложениям';
        requestAttachments = await refreshAiAttachments(
          requestAttachments,
          run.controller.signal
        );
        if (!isCurrentResponse()) return;
        activeAttachments = [...requestAttachments];
        const userIndex = messages.value.findIndex(
          message =>
            message.role === 'user' &&
            aiMessageRequestId(message) === run.requestId
        );
        if (userIndex >= 0) {
          messages.value[userIndex] = {
            ...messages.value[userIndex],
            attachments: [...requestAttachments]
          };
          await saveMessages(chatId, messages.value);
        }
      }
      if (!isCurrentResponse()) return;
      run.controller.signal.throwIfAborted();
      const token = getAuthToken() || getStoredChatAccessToken();
      if (!token) throw new Error('Требуется авторизация');

      const enableServerStop = (requestId: unknown): void => {
        const threadId = memory.thread;
        const generation = conversationGeneration ?? 0;

        if (!localWorkspace && threadId && typeof requestId === 'string') {
          cancelGeneration = (): Promise<boolean> =>
            stopServerResponse(
              threadId,
              requestId,
              generation,
              token,
              memoryResourceId
            );
        }
      };

      const streamMessages = async (
        input: typeof requestMessages,
        parameters: { memory: typeof memory; requestContext: ReturnType<typeof createRequestContext> }
      ): Promise<Response> => {
        enableServerStop(parameters.requestContext.get('requestId'));

        // Читаем один поток до конца или до отмены, без второго читателя SDK.
        const url = localWorkspace
          ? `${workspaceUrl}/stream`
          : `${apiBaseUrl}/agents/${encodeURIComponent(agentId)}/stream`;
        const response = await fetchAiResponse(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          signal: run.controller.signal,
          body: JSON.stringify({
            messages: input,
            ...(!localWorkspace ? { memory: parameters.memory } : {}),
            requestContext: Object.fromEntries(parameters.requestContext)
          })
        });

        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(getAiErrorMessage({ status: response.status, body }));
        }

        return response;
      };

      streamLifecycle.startTimeout();
      let stream;

      if (pendingApproval.value && approvalDecision) {
        const approval = pendingApproval.value;

        if (checkpoint) {
          run.checkpoint = checkpoint;
          await saveMessages(chatId, messages.value);
          if (!isCurrentResponse()) return;
          run.controller.signal.throwIfAborted();
        }

        pendingApproval.value = null;

        try {
          enableServerStop(run.requestId);
          approvalSent = true;
          stream = await requestToolApproval(
            modelChoice,
            approval,
            approvalDecision,
            token,
            run.requestId,
            run.controller.signal,
            requestAttachments
          );
          streamReceived = Boolean(stream);
          if (!isCurrentResponse()) {
            await stream.body?.cancel().catch(() => undefined);
            return;
          }
          clearStoredPendingApproval(approval);
        } catch (approvalError) {
          if (!isCurrentResponse()) return;
          if (run.controller.signal.reason === manualStop) {
            // Решение уже отправлено. Без ответа его повторное подтверждение небезопасно.
            clearStoredPendingApproval(approval);
            throw approvalError;
          }

          const requestError =
            approvalError as Partial<ToolApprovalRequestError>;

          if (!requestError.stale) {
            if (
              requestError.code === 'AI_REQUEST_ALREADY_ACCEPTED' ||
              requestError.code === 'AI_REQUEST_CONFLICT'
            ) {
              clearStoredPendingApproval(approval);
            } else if (
              checkpoint &&
              (!requestError.status ||
                requestError.status === 408 ||
                requestError.status >= 500)
            ) {
              clearStoredPendingApproval(approval);
              await verifyStoppedApproval(checkpoint);

              return;
            } else {
              pendingApproval.value = approval;
            }

            throw approvalError;
          }

          if (approvalDecision === 'decline') {
            clearStoredPendingApproval(approval);
            throw new Error(
              'Прежнее подтверждение закрыто. Это не подтверждает отмену уже выполненных действий.'
            );
          }

          clearStoredPendingApproval(approval);

          run.checkpoint = undefined;
          approvalSent = false;
          cancelGeneration = undefined;
          // Проверка после устаревшего подтверждения создаёт новый ход без повтора
          // прежней команды. Его ID сохраняется до отправки и связывает новый ответ/план.
          const recoveryRequestId = generateUUID();
          run.requestId = recoveryRequestId;
          const recoveryIndex = responseIndex();
          if (recoveryIndex < 0) return;
          messages.value[recoveryIndex] = {
            ...messages.value[recoveryIndex],
            requestId: recoveryRequestId
          };
          await saveMessages(chatId, messages.value);
          if (!isCurrentResponse()) return;
          run.controller.signal.throwIfAborted();

          stream = await streamMessages(
            [
              ...(conversationProtocol === 1 ? [] : requestMessages),
              {
                role: 'user' as const,
                content:
                  'Предыдущее подтверждение больше не действует. Сначала проверь фактический результат предыдущих действий через чтение. Не создавай заново уже существующие объекты и не повторяй выполненные изменения. Сформируй новое подтверждение только для оставшихся действий; если результат нельзя установить, объясни это пользователю и не повторяй запись.'
              }
            ],
            {
              memory,
              requestContext: createRequestContext(
                modelChoice,
                requestAttachments,
                true,
                recoveryRequestId
              )
            }
          );
          streamReceived = Boolean(stream);
        }
      } else {
        const currentUser = messages.value.findLast(
          message => message.role === 'user'
        );
        stream = await streamMessages(
          conversationProtocol === 1
            ? requestMessages
                .filter(message => message.role === 'user')
                .slice(-1)
            : requestMessages,
          {
            memory,
            requestContext: createRequestContext(
              modelChoice,
              requestAttachments,
              false,
              preparedInput?.requestId,
              currentUser
                ? {
                    displayText: currentUser.content,
                    ...(currentUser.replyTo
                      ? { replyTo: currentUser.replyTo }
                      : {})
                  }
                : undefined
            )
          }
        );
        streamReceived = Boolean(stream);
      }

      if (!isCurrentResponse()) {
        await stream?.body?.cancel().catch(() => undefined);
        return;
      }
      if (!stream)
        throw new Error(
          'ИИ не начал передачу ответа. Попробуйте позже; если ошибка повторяется, обратитесь в поддержку.'
        );
      let lastToolError: string | null = null;
      let hasAnswerAfterToolError = false;
      let stoppedForApproval = false;
      const workspace = options.desktopWorkspace?.();
      const handledWorkspaceOperations = new Set<string>();

      try {
        await processMastraEventStream(
          stream,
          async (event): Promise<void | false> => {
            const assistantMessageIndex = responseIndex();
            if (assistantMessageIndex < 0) return false;
            if (workspace && event.type === 'data-desktop-workspace') {
              preparationStatus.value = 'Работаю с выбранной папкой';
              await handleDesktopWorkspaceEvent(event, workspace, handledWorkspaceOperations, run.controller.signal, async file => {
                const localCopy = await readAgentOutput(workspace, file).catch(() => null);
                const preview = localCopy?.type === 'image/svg+xml' ? await renderAgentSvgPreview(localCopy).catch(() => undefined) : undefined;
                const index = responseIndex();
                if (index < 0) return;

                const next = [...messages.value];
                const message = next[index];
                next[index] = {
                  ...message,
                  projectFiles: [...(message.projectFiles ?? []).filter(item => item.path !== file.path), file],
                  localFiles: localCopy ? [
                    ...(message.localFiles ?? []).filter(item => item.projectPath !== file.path),
                    { file: localCopy, projectPath: file.path, preview }
                  ] : message.localFiles
                };
                messages.value = next;
                await saveMessages(chatId!, next);
              });
              return;
            }
            const task = actionTaskFromEvent(event);
            if (task) {
              flushUiUpdates();
              // План принадлежит исходному запросу, а не текущей позиции в списке.
              if (task.requestId !== run.requestId) return;
              await applyActionTask(task, run.messageId, false);
              scheduleStreamSave();
              if (isCurrentResponse()) pollActionTasks();
              return;
            }
            if (event.type === 'tool-call') {
              const name = String(event.payload?.toolName || '');
              preparationStatus.value =
                name === 'ai_action_plan'
                  ? 'Сохраняю план действий'
                  : name === 'ai_action_catalog'
                    ? 'Проверяю доступные действия'
                    : /attachment.*read/.test(name)
                      ? 'Изучаю вложения'
                      : /search|find|list|get/.test(name)
                        ? 'Ищу информацию'
                        : 'Выполняю действие';
            }
            if (event.type === 'step-finish') return;

            const toolError = getMastraToolError(event);
            if (toolError) {
              // Ошибка отдельного шага не завершает запуск: агент может
              // исправить параметры или объяснить причину следующим ответом.
              lastToolError = toolError;
              hasAnswerAfterToolError = false;
              return;
            }

            // Успех одного переноса не сбрасывает весь набор: следующие
            // файлы и их подтверждения используют те же номера вложений.
            if (['tool-result', 'tool-output'].includes(event.type || '')) {
              const outputAttachments = extractAiOutputAttachments(
                event.payload
              );
              if (
                outputAttachments.length > 0 &&
                assistantMessageIndex < messages.value.length
              ) {
                const newMessages = [...messages.value];
                const current = newMessages[assistantMessageIndex];
                const uniqueAttachments = new Map(
                  (current.outputAttachments || []).map(attachment => [
                    attachment.path,
                    attachment
                  ])
                );
                outputAttachments.forEach(attachment =>
                  uniqueAttachments.set(attachment.path, attachment)
                );
                newMessages[assistantMessageIndex] = {
                  ...current,
                  outputAttachments: [...uniqueAttachments.values()]
                };
                messages.value = newMessages;
                scheduleStreamSave();
              }
            }

            if (event.type === 'tool-call-approval') {
              flushUiUpdates();
              const { payload } = event;

              if (
                typeof event.runId === 'string' &&
                typeof payload?.toolCallId === 'string' &&
                typeof payload?.toolName === 'string'
              ) {
                const nextPendingApproval: PendingToolApproval = {
                  runId: event.runId,
                  toolCallId: payload.toolCallId,
                  toolName: payload.toolName,
                  args:
                    payload.args && typeof payload.args === 'object'
                      ? payload.args
                      : {}
                };

                if (assistantMessageIndex < messages.value.length) {
                  const newMessages = [...messages.value];
                  newMessages[assistantMessageIndex] = {
                    ...newMessages[assistantMessageIndex],
                    content: formatApprovalMessage(nextPendingApproval),
                    loading: false,
                    pendingToolApproval: nextPendingApproval
                  };
                  messages.value = newMessages;
                }

                pendingApproval.value = nextPendingApproval;
                scheduleStreamSave();
              }

              stoppedForApproval = true;
              return false;
            }

            if (event.type === 'text-delta' && event.payload?.text) {
              if (event.payload.text.trim()) hasAnswerAfterToolError = true;
              if (
                assistantMessageIndex < messages.value.length &&
                !messages.value[assistantMessageIndex].actionTask
              ) {
                bufferTextUpdate(event.payload.text);
              }
            } else if (event.type === 'error') {
              throw new Error(getAiErrorMessage(event.payload));
            }
          },
          run.controller.signal
        );
      } catch (streamError) {
        throw new Error(
          getAiErrorMessage(
            streamSaveError ?? streamError,
            'Соединение с сервисом прервалось. Попробуйте ещё раз.'
          )
        );
      } finally {
        flushUiUpdates();
      }

      run.controller.signal.throwIfAborted();

      if (!stoppedForApproval && lastToolError && !hasAnswerAfterToolError)
        throw new Error(
          getAiErrorMessage(lastToolError, AI_TOOL_RESULT_UNCONFIRMED)
        );

      const completedMessage = messages.value[responseIndex()];
      if (
        completedMessage &&
        !completedMessage.content.trim() &&
        !completedMessage.projectFiles?.length &&
        !completedMessage.productionActivity &&
        !completedMessage.outputAttachments?.length &&
        !completedMessage.actionTask &&
        !pendingApproval.value
      ) {
        if (approvalSent && checkpoint) {
          await verifyStoppedApproval(checkpoint);

          return;
        }

        if (conversationProtocol !== 1)
          throw new Error(
            'ИИ не вернул результат. Попробуйте повторить запрос.'
          );

        // Карточку без текста сервер передаёт только в проверенной истории.
        waitingForServerAnswer = true;
      }
    } catch (error: unknown) {
      if (!isCurrentResponse()) return;

      if (submissionSaved && run.controller.signal.reason === manualStop) {
        flushUiUpdates();
        const stopped = await stopRequest;
        if (!isCurrentResponse()) return;

        const stopError =
          stopped === false || (approvalSent && !stopped)
            ? STOP_UNCONFIRMED
            : null;

        const index = responseIndex();
        const message = messages.value[index];
        const empty =
          message &&
          !message.content.trim() &&
          !message.pendingToolApproval &&
          !message.actionTask &&
          !message.productionActivity &&
          !message.projectFiles?.length &&
          !message.outputAttachments?.length;

        if (empty && approvalSent && approvalDecision) {
          // Подтверждение остановки относится к ответу, а не к выполнению операции.
          const content = [stopError, approvalWarning(approvalDecision, false)]
            .filter(Boolean)
            .join(' ');

          if (checkpoint?.approvalCheck) {
            preparationStatus.value = 'Проверяю, получено ли решение';
            if (stopError) {
              // Сверка решения может завершиться уже после перезагрузки.
              run.checkpoint = {
                ...checkpoint,
                content,
                approvalCheck: {
                  ...checkpoint.approvalCheck,
                  stopUnconfirmed: true
                }
              };
              persistStreamSnapshot();
            }

            await verifyStoppedApproval(run.checkpoint ?? checkpoint);

            return;
          }

          lastError.value = content;
          if (conversationProtocol === 0) {
            messages.value[index] = { ...message, content };

            return;
          }
        } else {
          lastError.value = stopError;
          if (approvalSent && approvalDecision === 'approve') {
            const notice =
              'Остановка ответа не отменяет подтверждённое действие. Проверьте результат.';
            if (stopped) options.onApprovalStopped?.(notice);
            else
              lastError.value = [stopError, notice].filter(Boolean).join(' ');
          }
        }

        if (empty) {
          messages.value = messages.value.filter(
            item => item.id !== run.messageId
          );
          unsavedMessageIds.delete(run.messageId);
        }

        return;
      }

      const errorMessage = getAiErrorMessage(error);

      lastError.value = errorMessage;

      if (!submissionSaved) {
        // Первая запись откатилась: не сохраняем этот ввод повторно из finally.
        discardUnacceptedMessages();
        throw error;
      }

      const assistantMessageIndex = responseIndex();
      if (assistantMessageIndex >= 0) {
        const newMessages = [...messages.value];
        newMessages[assistantMessageIndex] = {
          ...newMessages[assistantMessageIndex],
          content: errorMessage,
          role: 'assistant',
          loading: false
        };
        messages.value = newMessages;
      }
    } finally {
      run.checkpoint = undefined;
      streamLifecycle.dispose();
      clearTimeout(uiFlushTimer);
      flushUiUpdates();
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = undefined;
      const assistantMessageIndex = responseIndex();
      const checkResult = assistantMessageIndex >= 0 && waitingForServerAnswer;
      const ownsHistoryCheck = checkResult && !historyBusy.value;
      let finalMessage: Message | undefined;
      if (checkResult) {
        // Снятие индикатора потока ещё не означает успешный ответ.
        if (ownsHistoryCheck) {
          historyBusy.value = true;
          preparationStatus.value = 'Проверяю результат';
        }

        messages.value = messages.value.filter(
          item => item.id !== run.messageId
        );
      } else if (assistantMessageIndex >= 0) {
        const newMessages = [...messages.value];
        newMessages[assistantMessageIndex] = {
          ...newMessages[assistantMessageIndex],
          loading: false
        };
        messages.value = newMessages;
        finalMessage = newMessages[assistantMessageIndex];
      }
      const responseText = lastError.value || run.controller.signal.reason === manualStop
        ? null
        : finalMessage?.content ?? null;
      if (streamReceived) {
        try {
          onFinish?.();
        } catch (error) {
          console.error('Не удалось завершить обработку AI stream:', error);
        }
      }
      await streamSavePromise;
      try {
        if (
          chatId &&
          submissionSaved &&
          !disposed &&
          activeResponse === run &&
          run.historyVersion === historyVersion &&
          (isCurrentResponse() || approvalDecision)
        ) {
          await saveMessages(chatId, messages.value);
        }
        if (isCurrentResponse()) {
          await refreshActionTasks();
          if (isCurrentResponse()) pollActionTasks();
        }
      } finally {
        if (activeResponse === run) {
          activeResponse = undefined;
          if (submissionSaved && conversationProtocol === 1 && !disposed) {
            try {
              await refreshServerHistory(checkResult ? run : undefined);
            } catch (error) {
              if (!disposed) lastError.value = getAiErrorMessage(error);
            }
          }
        }
        if (ownsHistoryCheck) historyBusy.value = false;
      }
      submission?.respond(
        !disposed && run.historyVersion === historyVersion ? responseText : null
      );
    }
  };

  const sendMessage = async (
    input: string,
    onFinish?: () => void,
    abortSignal?: AbortSignal,
    attachments: AiAttachmentReference[] = [],
    replyTo?: AIMessageReference,
    modelInput?: string,
    onAccepted?: () => void,
    localMessageId?: string,
    localFiles?: Message['localFiles']
  ): Promise<AiSubmissionResult> =>
    observeAiSubmission(
      submission =>
        submitMessage(
          input,
          onFinish,
          abortSignal,
          null,
          true,
          attachments,
          replyTo,
          modelInput,
          undefined,
          submission,
          localMessageId,
          localFiles
        ),
      onAccepted
    );

  const resolveToolApproval = async (
    decision: Exclude<ApprovalDecision, null>,
    onFinish?: () => void,
    abortSignal?: AbortSignal,
    onAccepted?: () => void
  ): Promise<AiSubmissionResult> => {
    if (!pendingApproval.value) return { accepted: false, responseText: null };

    const command = decision === 'approve' ? 'подтверждаю' : 'отмена';
    if (decision === 'decline') activeAttachments = [];
    return observeAiSubmission(
      submission =>
        submitMessage(
          command,
          onFinish,
          abortSignal,
          decision,
          false,
          [],
          undefined,
          undefined,
          undefined,
          submission
        ),
      onAccepted
    );
  };

  const resetHistory = async (action: 'clear' | 'delete'): Promise<void> => {
    if (!chatId) return;
    if (isInitializing.value) await initializationPromise;
    if (localWorkspace) {
      invalidateResponse();
      historyVersion += 1;
      pendingApproval.value = null;
      activeAttachments = [];
      clearTimeout(taskPollTimer);
      await saveMessages(chatId, []);
      messages.value = [];
      conversationDeleted = action === 'delete';
      lastError.value = null;
      return;
    }
    if (pendingReset?.action !== action) pendingReset = undefined;
    if (conversationGeneration === undefined) await synchronizeConversation();
    if (conversationDeleted) {
      if (action === 'delete') return;
      throw new Error('Этот чат уже удалён. Создайте новый чат.');
    }
    pendingReset ??= {
      action,
      generation: conversationGeneration!,
      operationId: crypto.randomUUID()
    };
    const attempt = pendingReset;
    const state = await resetAiConversation(baseUrl, chatId, action, {
      generation: attempt.generation,
      operationId: attempt.operationId
    });
    await applyConversationState(state);
    lastError.value = null;
    if (pendingReset === attempt) pendingReset = undefined;
  };
  /** Очищает серверную версию до изменения локальной истории. */
  const clearMessages = () => resetHistory('clear');
  /** Удалённый диалог нельзя восстановить старым потоком или старой вкладкой. */
  const deleteConversation = async () => {
    await resetHistory('delete');
    dispose();
  };

  /** Сохраняет новое состояние локальной истории после действий над AI-сообщениями. */
  const replaceMessages = async (nextMessages: Message[]): Promise<void> => {
    if (!chatId) return;
    if (isInitializing.value) await initializationPromise;

    const previous = messages.value;
    const version = historyVersion;

    messages.value = nextMessages;
    const applied = messages.value;

    try {
      await saveMessages(chatId, applied);
    } catch (error) {
      // Отменяем только свою правку. За время записи мог прийти новый ответ.
      if (!disposed && version === historyVersion && messages.value === applied)
        messages.value = previous;

      throw error;
    }
  };

  /** Меняет признак закрепления выбранного AI-сообщения. */
  const toggleMessagePin = async (messageIndex: number): Promise<void> => {
    if (isInitializing.value) await initializationPromise;
    if (
      conversationProtocol !== 1 &&
      serverHistoryGeneration !== undefined &&
      (conversationGeneration ?? 0) <= serverHistoryGeneration
    )
      throw new Error(historyLoadError);
    const message = messages.value[messageIndex];
    if (!message) return;

    if (conversationProtocol === 1) {
      if (!chatId || !message.id || message.pinVersion === undefined)
        throw new Error(
          'Не удалось найти сохранённое сообщение для закрепления. Обновите чат.'
        );
      const version = historyVersion;
      const saved = await setAiConversationMessagePin(baseUrl, chatId, {
        generation: conversationGeneration!,
        id: message.id,
        pinned: !message.pinned,
        expectedVersion: message.pinVersion
      });
      if (disposed || version !== historyVersion) return;
      transcriptController?.abort();
      messages.value = messages.value.map(item =>
        item.id === saved.id && (item.pinVersion ?? 0) <= saved.pinVersion
          ? { ...item, pinned: saved.pinned, pinVersion: saved.pinVersion }
          : item
      );
      await saveMessages(chatId, messages.value);
      return;
    }

    const nextMessages = [...messages.value];
    nextMessages[messageIndex] = {
      ...message,
      pinned: !message.pinned
    };
    await replaceMessages(nextMessages);
  };

  /** Удаляет серверные сообщения только после сохранения и чтения новой версии; старый формат сохраняет прежнее поведение. */
  const deleteMessages = async (messageIndexes: number[]): Promise<void> => {
    if (isInitializing.value) await initializationPromise;
    if (
      conversationProtocol !== 1 &&
      serverHistoryGeneration !== undefined &&
      (conversationGeneration ?? 0) <= serverHistoryGeneration
    )
      throw new Error(historyLoadError);
    const indexes = new Set(messageIndexes);
    if (indexes.size === 0) return;
    if (conversationProtocol === 1) {
      if (disposed || !chatId) return;
      const ids = [
        ...new Set(
          messages.value
            .filter((_, index) => indexes.has(index))
            .map(message => message.id)
        )
      ];
      if (!ids.length || ids.some(id => !id))
        throw new Error('Не удалось найти выбранные сообщения. Обновите чат.');
      ids.sort();
      if (
        pendingMutation?.generation !== conversationGeneration ||
        JSON.stringify(pendingMutation.messageIds) !== JSON.stringify(ids)
      )
        pendingMutation = {
          generation: conversationGeneration!,
          operationId: crypto.randomUUID(),
          action: 'delete',
          messageIds: ids
        };
      const operation = pendingMutation;
      const version = historyVersion;
      try {
        const state = await mutateAiConversation(baseUrl, chatId, operation);
        if (disposed || version !== historyVersion) return;
        // Не заменяем экран пустым массивом, если сохранение прошло, а чтение новой версии оборвалось.
        const snapshot = await fetchAiConversationTranscript(
          baseUrl,
          chatId,
          state.generation
        );
        if (disposed || version !== historyVersion) return;
        await applyConversationState(state, snapshot);
        if (pendingMutation === operation) pendingMutation = undefined;
        lastError.value = null;
      } catch (error) {
        if (disposed || version !== historyVersion) return;
        throw error;
      }
      return;
    }
    // Удаление выбранных строк оставляет в силе доставку в этот диалог.
    // Сводка из предыдущей версии после очистки по-прежнему недействительна.
    const previousVersion = historyVersion;

    historyVersion += 1;
    if (pendingDelivery?.historyVersion === previousVersion)
      pendingDelivery.historyVersion = historyVersion;

    if (
      messages.value.some(
        (message, index) =>
          indexes.has(index) &&
          (message.id === activeResponse?.messageId ||
            message.id === activeResponse?.requestId)
      )
    )
      invalidateResponse();

    // При удалении соседнего сообщения текущий ответ остаётся в новой версии истории.
    if (activeResponse) activeResponse.historyVersion = historyVersion;

    await replaceMessages(
      messages.value.filter((_, index) => !indexes.has(index))
    );
  };

  /** Заменяет пользовательский запрос и заново строит продолжение диалога. */
  const editMessageAndResend = async (
    messageIndex: number,
    input: string,
    attachments: AiAttachmentReference[] = [],
    replyTo?: AIMessageReference,
    onAccepted?: () => void
  ): Promise<void> => {
    if (isInitializing.value) await initializationPromise;
    if (
      conversationProtocol !== 1 &&
      serverHistoryGeneration !== undefined &&
      (conversationGeneration ?? 0) <= serverHistoryGeneration
    )
      throw new Error(historyLoadError);
    const message = messages.value[messageIndex];
    if (!message || message.role !== 'user' || !input.trim()) return;
    if (conversationProtocol === 1) {
      if (!chatId || disposed || historyBusy.value || activeResponse) return;
      validateAiAttachments(attachments);
      const text = input;
      const messagePresentation = {
        displayText: input,
        ...(replyTo ? { replyTo } : {})
      };
      const identity = JSON.stringify({
        messageId: message.id,
        text,
        messagePresentation,
        attachments: attachments.map(file => ({
          attachmentId: file.attachmentId,
          contentHash: file.contentHash,
          name: file.name,
          size: file.size,
          contentType: file.contentType
        }))
      });
      if (
        pendingEdit?.identity !== identity ||
        pendingEdit.operation.generation !== conversationGeneration
      ) {
        pendingEdit = {
          identity,
          operation: {
            action: 'edit',
            generation: conversationGeneration!,
            operationId: crypto.randomUUID(),
            messageId: message.id!,
            text,
            messagePresentation,
            attachments: []
          }
        };
      }
      const attempt = pendingEdit;
      const version = historyVersion;
      let responseVersion = version;
      historyBusy.value = true;
      preparationStatus.value = attachments.length
        ? 'Проверяю доступ к вложениям'
        : 'Сохраняю исправленный запрос';
      try {
        const files = attachments.length
          ? await refreshAiAttachments(attachments)
          : [];
        if (disposed || version !== historyVersion) return;
        attempt.operation.attachments = parseAiAttachmentReferences(files);
        preparationStatus.value = 'Сохраняю исправленный запрос';
        const state = await mutateAiConversation(
          baseUrl,
          chatId,
          attempt.operation
        );
        if (disposed || version !== historyVersion) return;
        const snapshot = await fetchAiConversationTranscript(
          baseUrl,
          chatId,
          state.generation
        );
        if (disposed || version !== historyVersion) return;
        responseVersion = version + 1;
        await applyConversationState(state, snapshot);
        if (disposed || responseVersion !== historyVersion) return;
        onAccepted?.();
        // Первый запуск использует ID уже сохранённого входа, а не добавляет второе пользовательское сообщение.
        if (pendingEdit === attempt) pendingEdit = undefined;
        await submitMessage(
          text,
          undefined,
          undefined,
          null,
          false,
          files,
          undefined,
          undefined,
          {
            requestId: attempt.operation.operationId,
            generation: state.generation
          }
        );
      } catch (error) {
        if (disposed || responseVersion !== historyVersion) return;
        lastError.value = getAiErrorMessage(error);
        throw error;
      } finally {
        historyBusy.value = false;
      }
      return;
    }

    historyVersion += 1;
    invalidateResponse();
    pendingApproval.value = null;
    lastError.value = null;
    await replaceMessages(messages.value.slice(0, messageIndex));
    await observeAiSubmission(
      submission =>
        submitMessage(
          input,
          undefined,
          undefined,
          null,
          true,
          attachments,
          replyTo,
          undefined,
          undefined,
          submission
        ),
      onAccepted
    );
  };

  /** Добавляет результат фоновой автоматизации один раз и сохраняет его в истории. */
  const appendExternalMessages = async (
    incoming: Message[],
    current: () => boolean
  ): Promise<number> => {
    if (disposed || !chatId || !incoming.length) return 0;
    await initializationPromise;
    await loadHistorySnapshot();
    if (disposed || !current()) return 0;

    if (pendingDelivery?.historyVersion === historyVersion) {
      await pendingDelivery.read();
      if (disposed || !current()) return 0;
    }

    const key = options.localHistoryKey ?? chatId;
    const generation = conversationGeneration ?? 0;
    const initial = [...messages.value];
    const write = appendChatMessages(
      key,
      incoming,
      generation,
      undeliveredMessages
    );
    let added = 0;
    let reading: Promise<DeliveryChanges | undefined> | undefined;

    const readStored = async (
      count: number
    ): Promise<DeliveryChanges | undefined> => {
      const snapshot = await getChatHistorySnapshot(key);

      if (
        disposed ||
        delivery.historyVersion !== historyVersion ||
        !current() ||
        (snapshot.conversationGeneration ?? 0) !== generation
      )
        return;

      // Ввод, закрепление или удаление во время записи сохраняют приоритет.
      const extra = unseenMessages(initial, snapshot.messages).map(message => ({
        ...message,
        id: message.id || generateUUID()
      }));

      const syncApproval =
        !activeResponse &&
        conversationProtocol === 0 &&
        snapshot.conversationProtocol !== 1;
      const prompt = syncApproval
        ? initial.findLast(message => message.pendingToolApproval)
        : undefined;
      const closedPromptId =
        prompt?.id &&
        snapshot.messages.some(
          item =>
            item.id === prompt.id &&
            item.requestId === prompt.requestId &&
            !item.pendingToolApproval
        )
          ? prompt.id
          : undefined;
      const changes = { messages: extra, closedPromptId };

      messages.value = mergeDeliveredHistory(messages.value, changes);
      if (syncApproval && (closedPromptId || findPendingToolApproval(extra))) {
        pendingApproval.value = findPendingToolApproval(messages.value);
        activeAttachments = restoreMessageAttachments(messages.value);
      }
      added = count;

      return changes;
    };

    const delivery = {
      historyVersion,
      read(): Promise<DeliveryChanges | undefined> {
        // Неудачная запись ничего не добавила. После успешной записи
        // полный снимок можно сохранять только после сверки с хранилищем.
        reading ??= write
          .then(readStored, () => undefined)
          .then(
            changes => {
              if (pendingDelivery === delivery) pendingDelivery = undefined;

              return changes;
            },
            (error: unknown) => {
              reading = undefined;
              throw error;
            }
          );

        return reading;
      }
    };

    pendingDelivery = delivery;
    await Promise.all([write, delivery.read()]);

    return added;
  };

  return {
    hasConfirmedAnswer: (requestId: string): boolean =>
      confirmedAnswerRequests.has(requestId),
    messages,
    sendMessage,
    resolveToolApproval,
    resolveActionTask,
    taskBusy,
    historyBusy,
    preparationStatus,
    clearMessages,
    deleteConversation,
    dispose,
    stopResponse: (): void => activeResponse?.stop(),
    wasResponseStopped: (): boolean => responseStopped.value,
    waitForHistory: (): Promise<void> => initializationPromise,
    recheckApproval,
    toggleMessagePin,
    deleteMessages,
    editMessageAndResend,
    appendExternalMessages,
    isInitializing,
    pendingApproval,
    lastError
  };
};

export { useMastra };
export { saveUserIdToSession, hasUserIdInSession } from './useSessionUser';
