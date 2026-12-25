import { ref, shallowRef } from 'vue';
import { MessageTypeEnum } from '@pksep/yui';
import { registerTauriUploadedFile } from './tauri-upload-files';
import { ChatSDK } from './useChatSDK';
import { createReconnectRefreshCoordinator } from './reconnect-refresh';
import { pinComments } from './usePinComments';
import { createNetworkReachabilityCheck } from './network-reachability';
import { createNativeNetworkChangeHandler } from './native-network-change';
import { recordActiveUploadSnapshots } from './upload-request-telemetry';
import { getIsTopicNearBottom } from './useTopicViewportState';
import {
  configureCustomBackgroundSync,
  refreshCustomBackgrounds
} from './useCustomBackgroundSync';
import type { UploadTelemetryContext } from './useChatSDK';
import { WebSocketEventType } from './useChatSDK/websocketEvents';
import type { PtsMeta } from './useChatSDK/websocketEvents';
import { MessageStatus, TopicType } from './useChatSDK/types';
import type { ChatMessage } from '../types/messages';
import { authedUser } from '../composables/useAuth';
import {
  clearTopicUploadStatuses,
  setTopicUploadStatus
} from '../composables/useTopicActivity';
import { showErrorNotification } from '../composables/useNotifications';
import {
  configureChatFolderSync,
  refreshChatFoldersFromSocket
} from '../composables/useChatFolders';
import {
  changeUnreadMessageCount,
  useTopics,
  deleteTopicFromList,
  fetchAllTopics,
  getTopicList,
  getTopicsRefreshFailed,
  incrementDisplayedUnreadCount,
  isTopicMuted,
  updateLocalTopicDetails,
  updateLocalTopicUser,
  setTopicTypingState,
  updateTopicUnreadReaction,
  getTopicUnreadReactionMessageId,
  clearTopicUnreadReaction,
  totalUnreadCount
} from '../composables/useTopics';
import {
  updateLocalLastMessageGroup,
  getGroupById,
  removeLocalUserFromAllGroups
} from '../composables/useGroup';
import {
  fetchAllUsers,
  getUsersRefreshFailed,
  invalidateUserPresence,
  getUserById,
  upsertLocalUser,
  updateLocalUserStatus
} from '../composables/useUsers';
import {
  addMessageToLocal,
  changeLocalReadStatus,
  changeLocalDeliveryStatus,
  changeReactionFromLocal,
  clearMessagesForTopic,
  deleteMessageFromLocal,
  editMessageFromLocal,
  playNotificationSound,
  reconcileDeletedMessage,
  fetchMessagesForTopic,
  fetchPinnedMessagesForTopic,
  getFullMessagesByTopicId,
  getClientMessageById,
  getTopicIdsWithMessages,
  mergeMessagesForTopic
} from './useMessages';
import { IMedia, IMessage } from 'src/components/interfaces/interfaces';
import { isUnreadTrackableMessageForUser } from '../utils/messageTracking';
import { Capacitor } from '@capacitor/core';
import {
  clearTauriCallNotification,
  isTauriRuntime
} from './useTauriNotifications';
import { showWebSocketMessageNotification } from './web-socket-notifications';
import { App as CapacitorApp } from '@capacitor/app';
import {
  clearMessageNotification,
  clearTopicNotifications
} from './useNotificationNavigation';
import {
  showTauriIncomingCallNotification,
  showTauriMessageNotification
} from './useTauriNotifications';
import {
  ensureTauriWindowStateTracking,
  getIsAppActivelyVisible,
  syncTauriWindowState,
  subscribeToAppVisibilityChanges
} from './useAppVisibility';
import type { MediaPreviewDimensions } from '../utils/mediaPreview';
import { isDeletedBotUser } from '../utils/bot';
import { useUrlWatcher } from '../composables/navigation';
import {
  getActiveChatTopicId,
  RouteTypes
} from '../composables/navigation/useUrlRouting';
import { mergeAuthUser } from '../composables/useAuth';
import {
  loadShadowSyncMeta,
  recordShadowChatEvent,
  saveShadowTopicSnapshot,
  saveShadowReadState,
  saveShadowSyncMeta
} from './useShadowChatSync';
import { getConfig } from './useConfig';
import { rememberMessageReaction } from '../utils/message-reaction-frequency';
import {
  bootstrapCallHistory,
  initializeCallHistorySync,
  removeCallHistoryMessage,
  shouldRefreshCallHistoryAfterReconnect,
  upsertCallHistoryMessage
} from './useCallHistory';
import {
  activeCallTopicId,
  groupCallRosters,
  isAnyCallDialing,
  isAnyCallIncoming,
  isAnyCallModalVisible,
  isCallActive,
  updateGroupCallRoster
} from './useCallState';
import { normalizeUserStatus } from '../utils/userStatus';
import { normalizeDateValue } from '../utils/dateValue';
import { getIsTopicMessageVisible } from './useTopicViewportState';
import { isGroupCallInviteUrl } from '../utils/groupCallInviteUrl';
import { isFavoriteTopic } from '../utils/favorite-topic';
import { showNotification } from '../composables/useNotifications';
import {
  importAnyChatBackgroundSnapshot,
  requestAnyChatBackgroundSync,
  saveAnyChatBackgroundSyncSession
} from './useChatBackgroundSync';
import {
  createTelemetryTraceId,
  getTelemetryErrorPayload,
  recordTelemetryEvent
} from './useTelemetry';
import { recordMessageDeletionTelemetry } from './message-deletion-telemetry';
import { recordTopicStateTelemetry } from './topic-state-telemetry';
import { parseMessageEx } from '../utils/messageReplyQuote';
import { outgoingSendGate, outgoingSendKey } from '../utils/outgoing-send-gate';
import { recordNativeStartupTopicEvent } from './native-startup-reads';
import {
  addNativeNetworkStatusListener,
  getNativeNetworkStatus,
  probeNativeEndpoint,
  type NativeNetworkStatus
} from './useTelemetryDevice';
import type { PluginListenerHandle } from '@capacitor/core';
import { createPtsReplayBudget, isPtsReplayStale } from '../utils/pts-replay';
import type { TopicSyncState } from '../utils/topic-sync';

let chatSDK: ChatSDK | null = null;
type ChatSDKReadyWaiter = (sdk: ChatSDK) => void;
const chatSDKReadyWaiters = new Set<ChatSDKReadyWaiter>();

const notifyChatSDKReady = (sdk: ChatSDK): void => {
  chatSDKReadyWaiters.forEach(resolve => resolve(sdk));
  chatSDKReadyWaiters.clear();
};

type CallsApi = typeof import('./useCalls');
type CallKitApi = typeof import('./useCallKit');
let callsApi: CallsApi | null = null;
let callsApiPromise: Promise<CallsApi> | null = null;
let callKitApiPromise: Promise<CallKitApi> | null = null;

const loadCallsApi = async (): Promise<CallsApi> => {
  if (!callsApiPromise) {
    callsApiPromise = import('./useCalls').then(api => {
      callsApi = api;
      return api;
    });
  }

  return callsApiPromise;
};

const loadCallKitApi = (): Promise<CallKitApi> => {
  if (!callKitApiPromise) {
    callKitApiPromise = import('./useCallKit');
  }

  return callKitApiPromise;
};

const isWebsocketConnecting = ref(true);
const hasWebsocketConnection = ref(false);
const browserOnline = ref(
  Capacitor.isNativePlatform() ||
    typeof navigator === 'undefined' ||
    navigator.onLine
);
const browserOfflineSignal = ref(false);
const networkReachable = ref(true);
const isRecentlyReconnected = ref(false);
const currentUserId = ref<string | null>(null);
const suspendIncomingMergeByTopic = ref<Record<string, boolean>>({});
const bufferedIncomingMessagesByTopic = ref<Record<string, IMessage[]>>({});

const messagesStore = shallowRef<Record<string, ChatMessage[]>>({});

const messageChangeCallbacks: Array<(topicId?: string) => void> = [];
let areChatListenersBound = false;
let latestProcessedPts = 0;
const processedPts = new Set<number>();
const ptsReplayBudget = createPtsReplayBudget();
let ptsSnapshotRefresh: Promise<void> | null = null;
let ptsSnapshotRefreshNeeded = false;
let minimumReplayPts = 0;
let replayPtsWrites: Map<string, PtsMeta> | null = null;

const refreshPtsFromSnapshot = (reason: string): Promise<void> => {
  if (ptsSnapshotRefresh) return ptsSnapshotRefresh;
  const sdk = chatSDK;
  const userId = currentUserId.value;
  if (!sdk || !userId) return Promise.resolve();
  ptsSnapshotRefreshNeeded = true;
  const isCurrent = () => chatSDK === sdk && currentUserId.value === userId;
  const task = (async () => {
    let sync: TopicSyncState | undefined;
    await fetchAllTopics({
      forceFull: true,
      onNetworkApplied: state => {
        sync = state;
      }
    });
    if (!isCurrent()) return;
    // Без серверного курсора нельзя считать пропущенные события обработанными.
    if (!sync) throw new Error('Сервер не вернул PTS свежего снимка чатов');
    minimumReplayPts = normalizePts(sync.pts);
    // GET мог перекрыть изменения сокета: replay после его границы применяем заново.
    processedPts.clear();
    latestProcessedPts = minimumReplayPts;
    await saveShadowSyncMeta(
      'pts:last',
      {
        pts: sync.pts,
        timestamp: sync.syncedAt
      },
      userId
    );
    if (!isCurrent()) return;
    ptsSnapshotRefreshNeeded = false;
    ptsReplayBudget.reset();
    // События, пришедшие во время GET, догоняем уже от границы нового снимка.
    sdk.sendWebSocketEvent(WebSocketEventType.SYNC_STATE, { pts: sync.pts });
    void runActiveTopicRefreshAfterReconnect();
    recordTelemetryEvent({
      category: 'chat',
      name: 'chat.sync.snapshot_reset',
      payload: { reason, pts: sync.pts }
    });
  })()
    .catch(error => {
      if (isCurrent())
        console.warn(
          'Не удалось восстановить синхронизацию свежим списком чатов:',
          error
        );
    })
    .finally(() => {
      if (ptsSnapshotRefresh === task) ptsSnapshotRefresh = null;
    });
  ptsSnapshotRefresh = task;
  return task;
};

type MessageHandlingOptions = {
  silent?: boolean;
  source?: string;
};

type ReconnectRefreshReason =
  | 'websocket-reconnect'
  | 'app-visible'
  | 'window-focus'
  | 'browser-online'
  | 'native-app-active'
  | 'native-resume'
  | 'network-change'
  | 'network-poll';

type NetworkInformationLike = {
  type?: string;
  effectiveType?: string;
  addEventListener?: (type: string, cb: () => void) => void;
};

const notifyMessageChange = (topicId?: string): void => {
  messageChangeCallbacks.forEach(callback => {
    try {
      callback(topicId);
    } catch (error) {
      console.error('Error in message change callback:', error);
    }
  });
};

const hasMessageInTopic = (
  topicId: string,
  messageId?: string | null
): boolean => {
  if (!topicId || !messageId) {
    return false;
  }

  return getFullMessagesByTopicId(topicId).some(
    message => message.id === messageId
  );
};

const normalizePts = (pts?: string | number | null): number => {
  const normalizedPts = Number(pts);
  return Number.isFinite(normalizedPts) ? normalizedPts : 0;
};

const shouldProcessPtsMeta = (ptsMeta?: PtsMeta): boolean => {
  const pts = normalizePts(ptsMeta?.pts);

  if (!pts) {
    return true;
  }

  if (processedPts.has(pts)) {
    return false;
  }

  processedPts.add(pts);
  if (processedPts.size > 1000) {
    const oldestPts = processedPts.values().next().value;
    if (oldestPts !== undefined) {
      processedPts.delete(oldestPts);
    }
  }

  latestProcessedPts = Math.max(latestProcessedPts, pts);
  return true;
};

const writePtsMeta = (ptsMeta: PtsMeta, writeCursor = true): void => {
  const value = {
    pts: ptsMeta.pts,
    eventId: ptsMeta.eventId,
    topicId: ptsMeta.topicId,
    timestamp: new Date().toISOString()
  };
  if (writeCursor) void saveShadowSyncMeta('pts:last', value);
  if (ptsMeta.topicId)
    void saveShadowSyncMeta(`pts:topic:${ptsMeta.topicId}`, value);
};

const persistPtsMeta = (ptsMeta?: PtsMeta, topicStateOnly = false): void => {
  if (ptsMeta?.topicId)
    recordNativeStartupTopicEvent(topicStateOnly ? ptsMeta.topicId : undefined);
  if (!ptsMeta?.pts) {
    return;
  }

  if (replayPtsWrites) {
    replayPtsWrites.set(ptsMeta.topicId || '', ptsMeta);
    return;
  }
  writePtsMeta(ptsMeta);
};

const batchReplayPtsWrites = (apply: () => void): void => {
  const pending = new Map<string, PtsMeta>();
  replayPtsWrites = pending;
  try {
    apply();
  } finally {
    replayPtsWrites = null;
    let last: PtsMeta | undefined;
    // Курсор и PTS топика сохраняются один раз за страницу, а не за каждое событие.
    pending.forEach(meta => {
      if (!last || normalizePts(meta.pts) > normalizePts(last.pts)) last = meta;
      writePtsMeta(meta, false);
    });
    if (last)
      void saveShadowSyncMeta('pts:last', {
        ...last,
        timestamp: new Date().toISOString()
      });
  }
};

const syncPtsStateToServer = async (): Promise<void> => {
  if (!chatSDK) {
    return;
  }

  const sdk = chatSDK;
  const lastPtsMeta = await loadShadowSyncMeta<{
    pts?: string;
    timestamp?: string;
  }>('pts:last');
  if (chatSDK !== sdk) return;

  if (!lastPtsMeta?.pts) {
    return;
  }

  if (ptsSnapshotRefreshNeeded || isPtsReplayStale(lastPtsMeta.timestamp)) {
    await refreshPtsFromSnapshot('stale-cursor');
    return;
  }
  ptsReplayBudget.reset();
  minimumReplayPts = normalizePts(lastPtsMeta.pts);

  latestProcessedPts = Math.max(
    latestProcessedPts,
    normalizePts(lastPtsMeta.pts)
  );
  if (latestProcessedPts) {
    processedPts.add(latestProcessedPts);
  }

  const sent = chatSDK.sendWebSocketEvent(WebSocketEventType.SYNC_STATE, {
    pts: lastPtsMeta.pts
  });
  recordTelemetryEvent({
    category: 'chat',
    name: 'chat.sync.replay_requested',
    level: sent ? 'info' : 'warn',
    payload: { fromPts: lastPtsMeta.pts, sent }
  });
};

const takeBufferedIncomingMessagesForTopic = (topicId: string): IMessage[] => {
  if (!topicId) {
    return [];
  }

  const messages = bufferedIncomingMessagesByTopic.value[topicId] || [];
  bufferedIncomingMessagesByTopic.value[topicId] = [];

  return messages;
};

const flushBufferedIncomingMessagesForTopic = (topicId: string): void => {
  const messages = takeBufferedIncomingMessagesForTopic(topicId);

  if (messages.length === 0) {
    return;
  }

  mergeMessagesForTopic(topicId, messages, 'append', {
    syncLastMessage: false,
    windowMode: 'preserve-end'
  });
};

export const setSuspendIncomingMergeForTopic = (
  topicId: string,
  suspended: boolean
): void => {
  if (!topicId) {
    return;
  }

  suspendIncomingMergeByTopic.value[topicId] = suspended;

  if (!suspended) {
    flushBufferedIncomingMessagesForTopic(topicId);
  }
};

export const consumeBufferedIncomingMessagesForTopic = (
  topicId: string
): IMessage[] => {
  return takeBufferedIncomingMessagesForTopic(topicId);
};

export const getBufferedIncomingMessagesCountForTopic = (
  topicId: string
): number => {
  if (!topicId) {
    return 0;
  }

  return bufferedIncomingMessagesByTopic.value[topicId]?.length || 0;
};

const setupChatListeners = (): void => {
  if (!chatSDK || areChatListenersBound) return;

  areChatListenersBound = true;

  const clearDeletedReactionTarget = (
    topicId: string,
    messageId?: string
  ): void => {
    if (messageId && getTopicUnreadReactionMessageId(topicId) === messageId) {
      clearTopicUnreadReaction(topicId);
    }
  };

  const handleIncomingSocketMessage = (
    message: IMessage,
    opts?: MessageHandlingOptions
  ): void => {
    if (reconcileDeletedMessage(message.topicId, message)) return;
    const { getSelectedTopic, updateLocalLastMessageTopic } = useTopics();

    if (
      message.isSystem &&
      isFavoriteTopic(getSelectedTopic(message.topicId), currentUserId.value)
    ) {
      deleteMessageFromLocal(message.topicId, message.id);
      chatSDK?.sendWebSocketEvent(WebSocketEventType.DELETE_MESSAGE, {
        messageId: message.id,
        topicId: message.topicId
      });
      return;
    }

    void upsertCallHistoryMessage(message);
    const isDuplicateMessage = hasMessageInTopic(message.topicId, message.id);
    const unreadCountBefore = totalUnreadCount.value;
    const isIncomingFromAnotherUser =
      message.senderUserId !== currentUserId.value;
    const isUnreadIncomingMessage =
      isIncomingFromAnotherUser && !message.isReadByMe;
    const isTrackableUnreadIncomingMessage =
      isUnreadIncomingMessage &&
      isUnreadTrackableMessageForUser(message, currentUserId.value);
    const shouldSuspendMerge =
      isIncomingFromAnotherUser &&
      route.value.id === message.topicId &&
      suspendIncomingMergeByTopic.value[message.topicId] === true;

    if (!shouldSuspendMerge) {
      addMessageToLocal(message.topicId, message, {
        animate: !opts?.silent
      });
    } else if (!isDuplicateMessage) {
      const existingBuffered =
        bufferedIncomingMessagesByTopic.value[message.topicId] || [];
      if (!existingBuffered.some(item => item.id === message.id)) {
        bufferedIncomingMessagesByTopic.value[message.topicId] = [
          ...existingBuffered,
          message
        ];
      }

      if (isTrackableUnreadIncomingMessage) {
        changeUnreadMessageCount(1, message.topicId);
      }
    }

    if (!isDuplicateMessage && isIncomingFromAnotherUser) {
      const updateIncomingNotifications = (nativeWindowActive = true) => {
        const isCurrentTopicActivelyVisible =
          nativeWindowActive &&
          route.value.id === message.topicId &&
          getIsAppActivelyVisible();

        if (isCurrentTopicActivelyVisible) {
          void clearTopicNotifications(message.topicId);
        }

        if (
          !isCurrentTopicActivelyVisible &&
          message.topicId === route.value.id &&
          isTrackableUnreadIncomingMessage &&
          totalUnreadCount.value === unreadCountBefore
        ) {
          incrementDisplayedUnreadCount(1);
        }

        if (!opts?.silent) {
          playNotificationSound(message.topicId, {
            isMention: message.taggedUserIds?.includes(
              currentUserId.value || ''
            )
          });
        }

        if (
          !opts?.silent &&
          (!isTopicMuted(message.topicId) ||
            message.taggedUserIds?.includes(currentUserId.value || '')) &&
          !isCurrentTopicActivelyVisible
        ) {
          const topic = useTopics().getSelectedTopic(message.topicId) as any;

          void showTauriMessageNotification({
            message,
            sender: message.senderUser || getUserById(message.senderUserId),
            topic
          });
          if (topic && isTrackableUnreadIncomingMessage) {
            void showWebSocketMessageNotification({
              message,
              sender: message.senderUser || getUserById(message.senderUserId),
              topic
            });
          }
        }
      };
      if (isTauriRuntime()) {
        const receivingSDK = chatSDK;
        const receivingUserId = currentUserId.value;
        // WebView может сохранять focus до события minimize: не подавляем toast
        // последнего чата по устаревшему снимку видимости.
        void syncTauriWindowState().then(nativeWindowActive => {
          if (
            chatSDK === receivingSDK &&
            currentUserId.value === receivingUserId
          )
            updateIncomingNotifications(nativeWindowActive);
        });
      } else updateIncomingNotifications();
    }

    updateLocalLastMessageTopic(message.topicId, message);
    updateLocalLastMessageGroup(message.topicId);
    if (message.senderUserId === currentUserId.value) {
      const clientMessageId = parseMessageEx(message.ex)?.clientId;
      recordTopicStateTelemetry(
        'outgoing_server_echo',
        getSelectedTopic(message.topicId),
        getFullMessagesByTopicId(message.topicId).find(
          item => item.id === message.id
        ),
        currentUserId.value,
        {
          receivedMessageId: message.id,
          receivedStatus: message.status,
          clientMessageId:
            typeof clientMessageId === 'string' ? clientMessageId : undefined
        }
      );
    }
  };

  const handleTopicChangePayload = (payload: {
    type: 'UPDATE' | 'CREATE' | 'DELETE';
    topicId: string;
    data: any;
    ptsMeta?: PtsMeta;
  }): void => {
    if (!shouldProcessPtsMeta(payload.ptsMeta)) {
      return;
    }

    persistPtsMeta(payload.ptsMeta);

    void recordShadowChatEvent({
      topicId: payload.topicId,
      type: 'topic_changed',
      source: 'ws',
      payload
    });

    if (payload.type === 'UPDATE') {
      updateLocalTopicDetails(payload.topicId, payload.data);
    } else if (payload.type === 'CREATE') {
      const { addTopicList } = useTopics();
      addTopicList(payload.data);
    } else if (payload.type === 'DELETE') {
      deleteTopicFromList(payload.data.id);
    }
  };

  const reconcileLastMessageAfterDelete = async (
    topicId: string,
    deletedMessageId: string
  ): Promise<void> => {
    const topic = useTopics().getSelectedTopic(topicId);

    if (!topic || topic.lastMessage?.id !== deletedMessageId) {
      return;
    }

    await fetchMessagesForTopic(topicId, {
      limit: 1,
      syncLastMessage: true,
      updateVisible: false
    });

    const { updateLocalLastMessageTopic } = useTopics();
    updateLocalLastMessageTopic(topicId);
    updateLocalLastMessageGroup(topicId);
  };

  const handleChangeMessagePayload = (
    payload: {
      type: 'NEW' | 'CHANGE' | 'DELETE' | 'CLEAR' | 'PIN';
      data: any;
      messageId?: string;
      ptsMeta?: PtsMeta;
      scope?: 'ALL' | 'SELF';
      targetUserId?: string | null;
    },
    opts?: MessageHandlingOptions
  ): void => {
    if (
      payload.scope === 'SELF' &&
      payload.targetUserId &&
      payload.targetUserId !== currentUserId.value
    ) {
      return;
    }

    if (!shouldProcessPtsMeta(payload.ptsMeta)) {
      return;
    }

    persistPtsMeta(payload.ptsMeta);

    if (payload.type === 'NEW') {
      void recordShadowChatEvent({
        topicId: payload.data.topicId,
        type: 'new_message',
        source: 'ws',
        payload: payload.data
      });
      handleIncomingSocketMessage(payload.data, opts);
    } else if (payload.type === 'CLEAR') {
      const topicId = payload.data.topicId;

      void recordShadowChatEvent({
        topicId,
        type: 'clear_history',
        source: 'ws',
        payload: payload.data
      });
      clearMessagesForTopic(topicId, { syncLastMessage: true });
      clearTopicUnreadReaction(topicId);
      void clearTopicNotifications(topicId);
    } else if (payload.type === 'DELETE') {
      const deletedMessageId = payload.data.id || payload.messageId;
      const deletedLastMessage =
        !!deletedMessageId &&
        useTopics().getSelectedTopic(payload.data.topicId)?.lastMessage?.id ===
          deletedMessageId;

      void recordShadowChatEvent({
        topicId: payload.data.topicId,
        type: 'delete_message',
        source: 'ws',
        payload: payload.data
      });
      void removeCallHistoryMessage(deletedMessageId);
      clearDeletedReactionTarget(payload.data.topicId, deletedMessageId);
      void deleteMessageFromLocal(
        payload.data.topicId,
        deletedMessageId,
        undefined,
        {
          source: opts?.source || 'ws',
          eventId: payload.ptsMeta?.eventId,
          pts: payload.ptsMeta?.pts,
          clientId:
            payload.data.senderUserId === currentUserId.value
              ? (parseMessageEx(payload.data.ex).clientId as string | undefined)
              : undefined
        }
      );
      if (deletedLastMessage) {
        void reconcileLastMessageAfterDelete(
          payload.data.topicId,
          deletedMessageId
        );
      }
      void clearMessageNotification(payload.data.topicId, deletedMessageId);
    } else if (payload.type === 'CHANGE' || payload.type === 'PIN') {
      void recordShadowChatEvent({
        topicId: payload.data.topicId,
        type: payload.type === 'PIN' ? 'pin_message' : 'edit_message',
        source: 'ws',
        payload: payload.data
      });
      void saveShadowTopicSnapshot(payload.data.topicId, [payload.data], 'ws');
      if (payload.type === 'CHANGE' || payload.scope !== 'SELF') {
        editMessageFromLocal(payload.data.topicId, payload.data);
      }
      void upsertCallHistoryMessage(payload.data);
      if (payload.type === 'PIN') {
        pinComments.invalidate(payload.data.topicId);
        void fetchPinnedMessagesForTopic(payload.data.topicId).then(() => {
          void pinComments.refresh(payload.data.topicId);
        });
      }
      const { updateLocalLastMessageTopic } = useTopics();
      updateLocalLastMessageTopic(payload.data.topicId);
      updateLocalLastMessageGroup(payload.data.topicId);
    }
  };

  const handleReadMessagePayload = (payload: {
    topicId: string;
    messageIds: string[];
    userId?: string;
    ptsMeta?: PtsMeta;
  }): void => {
    const accepted = shouldProcessPtsMeta(payload.ptsMeta);
    recordTelemetryEvent({
      category: 'chat',
      name: 'chat.read_receipt.received',
      entityType: 'topic',
      entityId: payload.topicId,
      payload: {
        topicId: payload.topicId,
        messageIds: payload.messageIds,
        messageCount: payload.messageIds.length,
        lastReadMessageId: payload.messageIds.at(-1),
        readerIsSelf: payload.userId === currentUserId.value,
        readerIdPresent: !!payload.userId,
        accepted,
        pts: payload.ptsMeta?.pts,
        eventId: payload.ptsMeta?.eventId
      }
    });
    if (!accepted) {
      return;
    }

    persistPtsMeta(payload.ptsMeta, true);

    void recordShadowChatEvent({
      topicId: payload.topicId,
      type: 'read_state',
      source: 'ws',
      payload
    });

    if (payload.userId === currentUserId.value) {
      const lastReadMessageId =
        payload.messageIds[payload.messageIds.length - 1] || null;
      const lastReadMessage = lastReadMessageId
        ? getFullMessagesByTopicId(payload.topicId).find(
            message => message.id === lastReadMessageId
          )
        : null;

      void saveShadowReadState(
        payload.topicId,
        lastReadMessageId,
        lastReadMessage?.createdAt
          ? new Date(lastReadMessage.createdAt).toISOString()
          : new Date().toISOString(),
        'ws'
      );
    }

    changeLocalReadStatus(payload.topicId, payload.messageIds, payload.userId);
    const readTopic = useTopics().getSelectedTopic(payload.topicId);
    recordTopicStateTelemetry(
      'read_receipt_applied',
      readTopic,
      getFullMessagesByTopicId(payload.topicId).find(
        message => message.id === readTopic?.lastMessage?.id
      ),
      currentUserId.value,
      {
        readMessageCount: payload.messageIds.length,
        lastMessageIncluded:
          !!readTopic?.lastMessage?.id &&
          payload.messageIds.includes(readTopic.lastMessage.id),
        readerIsSelf: payload.userId === currentUserId.value
      }
    );

    if (payload.userId === currentUserId.value) {
      void clearTopicNotifications(payload.topicId);
    }
  };

  const handleReactionPayload = (payload: {
    action: 'added' | 'updated' | 'removed';
    messageId: string;
    reactionId?: string;
    topicId: string;
    reaction?: any;
    messageSenderUserId?: string;
    reactionSenderUserId?: string;
    ptsMeta?: PtsMeta;
  }): void => {
    if (!shouldProcessPtsMeta(payload.ptsMeta)) {
      return;
    }

    persistPtsMeta(payload.ptsMeta, true);

    void recordShadowChatEvent({
      topicId: payload.topicId,
      type: 'reaction_updated',
      source: 'ws',
      payload
    });

    changeReactionFromLocal(
      payload.topicId,
      payload.messageId,
      payload.action,
      payload.reaction,
      payload.reactionId
    );

    const localMessage = getFullMessagesByTopicId(payload.topicId).find(
      message => message.id === payload.messageId
    );
    const topicLastMessage = useTopics().getSelectedTopic(
      payload.topicId
    )?.lastMessage;
    const messageSenderUserId =
      payload.messageSenderUserId ||
      localMessage?.senderUserId ||
      (topicLastMessage?.id === payload.messageId
        ? topicLastMessage.senderUserId
        : undefined);
    const reactionSenderUserId =
      payload.reactionSenderUserId || payload.reaction?.senderUserId;

    if (
      messageSenderUserId !== currentUserId.value ||
      reactionSenderUserId === currentUserId.value
    ) {
      return;
    }

    if (
      route.value.id === payload.topicId &&
      getIsAppActivelyVisible() &&
      getIsTopicMessageVisible(payload.topicId, payload.messageId)
    ) {
      void markTopicReactionSeenChat({
        topicId: payload.topicId
      });
      return;
    }

    updateTopicUnreadReaction(
      payload.topicId,
      payload.action,
      payload.reaction?.id || payload.reactionId,
      payload.messageId
    );
  };

  const handleReactionSeenPayload = (payload: {
    topicId: string;
    userId: string;
    lastSeenReactionAt: string;
    ptsMeta?: PtsMeta;
  }): void => {
    if (!shouldProcessPtsMeta(payload.ptsMeta)) {
      return;
    }

    persistPtsMeta(payload.ptsMeta, true);

    void recordShadowChatEvent({
      topicId: payload.topicId,
      type: 'reaction_seen',
      source: 'ws',
      payload
    });

    if (payload.userId !== currentUserId.value) {
      return;
    }

    clearTopicUnreadReaction(payload.topicId);
  };

  const handleUserUpdatedPayload = (payload: {
    id: string;
    initials?: string;
    nickname?: string;
    avatarUrl?: string | null;
    ex?: unknown;
    isBot?: boolean;
    lastOnline?: Date | string | null;
    birthdayUntil?: string | null;
    status?: {
      icon: string;
      text: string;
    } | null;
    ptsMeta?: PtsMeta;
  }): void => {
    if (!shouldProcessPtsMeta(payload.ptsMeta)) {
      return;
    }

    persistPtsMeta(payload.ptsMeta);
    const normalizedLastOnline =
      payload.lastOnline === undefined
        ? undefined
        : normalizeDateValue(payload.lastOnline);

    const normalizedStatus =
      payload.status === undefined
        ? undefined
        : normalizeUserStatus(payload.status);

    const profileChanges = {
      ...(payload.initials !== undefined ? { initials: payload.initials } : {}),
      ...(payload.nickname !== undefined ? { nickname: payload.nickname } : {}),
      ...(payload.avatarUrl !== undefined
        ? { avatarUrl: payload.avatarUrl }
        : {}),
      ...(payload.ex !== undefined ? { ex: payload.ex } : {}),
      ...(payload.isBot !== undefined ? { isBot: payload.isBot } : {}),
      ...(payload.birthdayUntil !== undefined
        ? { birthdayUntil: payload.birthdayUntil }
        : {})
    };

    updateLocalUserStatus(payload.id, normalizedLastOnline, normalizedStatus);
    updateLocalTopicUser(payload.id, {
      ...profileChanges,
      ...(normalizedLastOnline !== undefined
        ? { lastOnline: normalizedLastOnline }
        : {}),
      ...(normalizedStatus !== undefined ? { status: normalizedStatus } : {})
    });

    const updatedTopicUser = getTopicList()
      .map(topic =>
        topic.user?.id === payload.id
          ? topic.user
          : topic.members?.find(member => member.id === payload.id)
      )
      .find(Boolean);
    if (isDeletedBotUser(updatedTopicUser)) {
      removeLocalUserFromAllGroups(payload.id);
    }

    const existingUser = getUserById(payload.id) || updatedTopicUser;
    if (existingUser && Object.keys(profileChanges).length > 0) {
      upsertLocalUser({
        ...existingUser,
        ...profileChanges,
        ...(normalizedLastOnline !== undefined
          ? { lastOnline: normalizedLastOnline }
          : {}),
        ...(normalizedStatus !== undefined ? { status: normalizedStatus } : {})
      });
    }

    if (payload.id === currentUserId.value) {
      mergeAuthUser({
        ...profileChanges,
        ...(normalizedLastOnline !== undefined
          ? { lastOnline: normalizedLastOnline }
          : {}),
        ...(normalizedStatus !== undefined ? { status: normalizedStatus } : {})
      });
    }
  };

  chatSDK.subscribeToEvent(WebSocketEventType.NEW_MESSAGE, event => {
    void recordShadowChatEvent({
      topicId: event.payload.topicId,
      type: 'new_message',
      source: 'ws',
      payload: event.payload
    });
    handleIncomingSocketMessage(event.payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.MESSAGE_UPDATED, event => {
    void upsertCallHistoryMessage(event.payload);
    appendMessageToLocal(event.payload.topicId, event.payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.MESSAGE_DELETED, event => {
    void removeCallHistoryMessage(event.payload.messageId);
    const payloadTopicId = (event.payload as any).topicId;

    if (payloadTopicId) {
      clearDeletedReactionTarget(payloadTopicId, event.payload.messageId);
      deleteMessageFromLocal(payloadTopicId, event.payload.messageId);
      void clearMessageNotification(payloadTopicId, event.payload.messageId);
      return;
    }

    getTopicIdsWithMessages().forEach(topicId => {
      const fullMessages = getFullMessagesByTopicId(topicId);
      const visibleMessages = messagesStore.value[topicId] || [];

      if (
        fullMessages.some(item => item.id === event.payload.messageId) ||
        visibleMessages.some(item => item.id === event.payload.messageId)
      ) {
        clearDeletedReactionTarget(topicId, event.payload.messageId);
        deleteMessageFromLocal(topicId, event.payload.messageId);
        void clearMessageNotification(topicId, event.payload.messageId);
      }
    });

    void clearMessageNotification(null, event.payload.messageId);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.USER_UPDATED, event => {
    handleUserUpdatedPayload(event.payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.TYPING_STATUS, ({ payload }) => {
    setTopicTypingState(payload.topicId, payload.userId, payload.isTyping);
  });
  chatSDK.subscribeToEvent(WebSocketEventType.UPLOAD_STATUS, ({ payload }) => {
    setTopicUploadStatus(payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.CHANGE_TOPIC, ({ payload }) => {
    handleTopicChangePayload(payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.CHANGE_MESSAGE, ({ payload }) => {
    handleChangeMessagePayload(payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.READ_MESSAGE, ({ payload }) => {
    handleReadMessagePayload(payload);
  });

  const handleDeliveryPayload = (payload: {
    topicId: string;
    userId: string;
    deliveries: { messageId: string; createdAt: string }[];
    ptsMeta?: PtsMeta;
  }) => {
    if (!shouldProcessPtsMeta(payload.ptsMeta)) return;
    persistPtsMeta(payload.ptsMeta);
    changeLocalDeliveryStatus(
      payload.topicId,
      payload.userId,
      payload.deliveries
    );
  };
  chatSDK.subscribeToEvent(
    WebSocketEventType.MESSAGE_DELIVERED,
    ({ payload }) => {
      handleDeliveryPayload(payload);
    }
  );

  chatSDK.subscribeToEvent(
    WebSocketEventType.REACTION_UPDATED,
    ({ payload }) => {
      handleReactionPayload(payload);
    }
  );

  chatSDK.subscribeToEvent(WebSocketEventType.REACTION_SEEN, ({ payload }) => {
    handleReactionSeenPayload(payload);
  });

  chatSDK.subscribeToEvent(WebSocketEventType.SYNC_REPLAY, ({ payload }) => {
    if (
      ptsSnapshotRefreshNeeded ||
      normalizePts(payload.fromPts) < minimumReplayPts
    )
      return;
    const hasMore = payload.hasMore ?? payload.events.length >= 200;
    if (ptsReplayBudget.needsSnapshot(payload.events.length, hasMore)) {
      void refreshPtsFromSnapshot('replay-budget');
      return;
    }
    batchReplayPtsWrites(() =>
      payload.events.forEach(event => {
        const ptsMeta: PtsMeta = {
          eventId: event.eventId,
          pts: event.pts,
          topicId: event.topicId
        };

        switch (event.eventType) {
          case 'message.new':
          case 'message.change':
          case 'message.delete':
          case 'message.clear':
          case 'message.pin':
            handleChangeMessagePayload(
              {
                ...(event.payload as any),
                ptsMeta
              },
              { silent: true, source: 'replay' }
            );
            break;
          case 'message.read':
            handleReadMessagePayload({
              ...(event.payload as any),
              ptsMeta
            });
            break;
          case 'message.delivered':
            handleDeliveryPayload({ ...(event.payload as any), ptsMeta });
            break;
          case 'message.reaction':
            handleReactionPayload({
              ...(event.payload as any),
              ptsMeta
            });
            break;
          case 'message.reaction_seen':
            handleReactionSeenPayload({
              ...(event.payload as any),
              ptsMeta
            });
            break;
          case 'topic.update':
          case 'topic.create':
          case 'topic.delete':
            handleTopicChangePayload({
              ...(event.payload as any),
              ptsMeta
            });
            break;
          case 'user.updated':
            handleUserUpdatedPayload({
              ...(event.payload as any),
              ptsMeta
            });
            break;
          default:
            if (shouldProcessPtsMeta(ptsMeta)) {
              persistPtsMeta(ptsMeta);
            }
            break;
        }
      })
    );
    let continuationSent: boolean | undefined;
    if (
      hasMore &&
      normalizePts(payload.toPts) > normalizePts(payload.fromPts)
    ) {
      continuationSent = chatSDK?.sendWebSocketEvent(
        WebSocketEventType.SYNC_STATE,
        {
          pts: payload.toPts
        }
      );
    }
    recordTelemetryEvent({
      category: 'chat',
      name: 'chat.sync.replay_page',
      level: hasMore && !continuationSent ? 'warn' : 'info',
      payload: {
        fromPts: payload.fromPts,
        toPts: payload.toPts,
        eventCount: payload.events.length,
        deletionCount: payload.events.filter(
          event => event.eventType === 'message.delete'
        ).length,
        hasMore,
        continuationSent
      }
    });
  });

  chatSDK.subscribeToEvent(WebSocketEventType.INCOMING_CALL, ({ payload }) => {
    void (async () => {
      const { handleIncomingCall } = await loadCallsApi();
      const topic = useTopics().getSelectedTopic(payload.topicId) as any;
      const topicType = payload.topicType || topic?.type;
      const user =
        getUserById(payload.callerId) ||
        topic?.members?.find((member: any) => member.id === payload.callerId) ||
        (topic?.user?.id === payload.callerId ? topic.user : null);
      const isReceived = await handleIncomingCall(
        user || null,
        payload.roomId,
        payload.topicId,
        topicType,
        payload.startTime
      );
      const isGroupCall = topicType === TopicType.Group;

      if (isReceived) {
        if (isGroupCall && getIsAppActivelyVisible()) {
          showNotification({
            title: topic?.name || 'Групповой звонок',
            description: user?.initials
              ? `${user.initials} начал звонок`
              : 'Начался звонок',
            type: MessageTypeEnum.info
          });
        } else {
          void showTauriIncomingCallNotification({
            caller: user || null,
            roomId: payload.roomId,
            topic,
            topicId: payload.topicId,
            topicType
          });
        }
      }

      if (Capacitor.isNativePlatform() && !isGroupCall && isReceived && user) {
        const { showIncomingCallKit } = await loadCallKitApi();
        await showIncomingCallKit(
          user.initials,
          payload.roomId,
          user.avatarUrl,
          payload.topicId
        );
      }
    })();
  });

  chatSDK.subscribeToEvent(WebSocketEventType.CALL_ANSWERED, ({ payload }) => {
    void clearTauriCallNotification(payload.topicId, payload.roomId);
    void (async () => {
      if (Capacitor.isNativePlatform()) {
        const { dismissIncomingCallKit } = await loadCallKitApi();
        await dismissIncomingCallKit(payload.roomId);
      }
      const { dismissIncomingCall, handleCallAnswered } = await loadCallsApi();
      dismissIncomingCall(payload.roomId, payload.topicId);
      handleCallAnswered(
        payload.userId,
        payload.roomId,
        payload.topicId,
        payload.startTime,
        payload.elapsedDurationMs
      );
    })();
  });

  chatSDK.subscribeToEvent(
    WebSocketEventType.DISMISS_INCOMING_CALL,
    ({ payload }) => {
      void clearTauriCallNotification(payload.topicId, payload.roomId);
      void (async () => {
        if (Capacitor.isNativePlatform()) {
          const { dismissIncomingCallKit } = await loadCallKitApi();
          await dismissIncomingCallKit(payload.roomId);
        }
        const { dismissIncomingCall } = await loadCallsApi();
        dismissIncomingCall(payload.roomId, payload.topicId);
      })();
    }
  );

  chatSDK.subscribeToEvent(
    WebSocketEventType.CALL_GROUP_ROSTER,
    ({ payload }) => {
      updateGroupCallRoster(payload.roomId, payload.groupRoster);
    }
  );

  chatSDK.subscribeToEvent(WebSocketEventType.ACTIVE_CALLS, ({ payload }) => {
    for (const call of payload.calls ?? []) {
      updateGroupCallRoster(call.roomId, call.groupRoster);
    }
    void (async () => {
      if (!payload.calls?.length && !callsApi && !callsApiPromise) {
        return;
      }

      const { syncServerActiveCalls } = await loadCallsApi();
      syncServerActiveCalls(payload.calls, payload.replace ?? true);
    })();
  });

  chatSDK.subscribeToEvent(WebSocketEventType.CALL_ENDED, ({ payload }) => {
    if (groupCallRosters.value[payload.roomId]) {
      const rosters = { ...groupCallRosters.value };
      delete rosters[payload.roomId];
      groupCallRosters.value = rosters;
    }
    void clearTauriCallNotification(payload.topicId, payload.roomId);
    void (async () => {
      const loadedCallsApi = callsApiPromise ? await loadCallsApi() : callsApi;
      const didEndCall =
        loadedCallsApi?.handleCallEnded(
          payload.roomId,
          payload.topicId,
          payload.reason,
          payload.userId
        ) ?? false;

      loadedCallsApi?.removeActiveGroupCall(payload.topicId, payload.roomId);
      loadedCallsApi?.removeInvitedGroupCall(payload.roomId);

      if (!didEndCall) {
        if (payload.topicId) {
          void fetchAllTopics();
        }
        return;
      }

      if (Capacitor.isNativePlatform()) {
        const { endAllCallKits } = await loadCallKitApi();
        await endAllCallKits();
      }

      if (payload.topicId) {
        const endedTopicId = payload.topicId;
        const endedTopic = useTopics().getSelectedTopic(endedTopicId) as any;

        if (endedTopic?.type === TopicType.DM) {
          await new Promise(resolve => setTimeout(resolve, 500));

          const endedMessagesRefresh = fetchMessagesForTopic(endedTopicId, {
            limit: 50,
            newMessages: true,
            forceRefresh: true,
            forceNetwork: true,
            allowStaleFallback: false,
            skipSave: true
          }).then(messages => {
            if (messages.length === 0) {
              return;
            }

            mergeMessagesForTopic(endedTopicId, messages, 'replace', {
              syncLastMessage: true,
              updateVisible: endedTopicId !== route.value.id
            });
          });

          await Promise.allSettled([endedMessagesRefresh, fetchAllTopics()]);
        }
      }
    })();
  });

  chatSDK.subscribeToEvent(
    WebSocketEventType.CALL_PARTICIPANT_LEFT,
    ({ payload }) => {
      void (async () => {
        const loadedCallsApi = callsApiPromise
          ? await loadCallsApi()
          : callsApi;

        loadedCallsApi?.handleCallParticipantLeft(
          payload.participantId,
          payload.roomId,
          payload.topicId
        );
      })();
    }
  );
};

let isVisibilityListenerAdded = false;
let isResumeListenersAdded = false;
let lastVisibilityState = document.visibilityState;
let hiddenSince: number | null =
  document.visibilityState === 'hidden' ? Date.now() : null;
const BROWSER_RESUME_REFRESH_AFTER_MS = 30_000;
let reconnectRefreshTimeout: ReturnType<typeof setTimeout> | null = null;
let hasCompletedInitialConnection = false;
const MAX_BACKGROUND_TOPIC_RECONCILES = 12;
const FRESH_SYNC_THROTTLE_MS = 5000;
const BACKGROUND_SYNC_FOREGROUND_THROTTLE_MS = 30000;
const BACKGROUND_SYNC_INITIAL_FOREGROUND_DELAY_MS = 30000;
const BACKGROUND_SYNC_RESUME_FOREGROUND_DELAY_MS = 15000;
const BACKGROUND_SYNC_ONLINE_FOREGROUND_DELAY_MS = 5000;
const BACKGROUND_SNAPSHOT_FOREGROUND_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const BACKGROUND_SNAPSHOT_FOREGROUND_MESSAGE_LIMIT = 180;
const BACKGROUND_SNAPSHOT_INITIAL_IMPORT_DELAY_MS = 2500;
const HARD_RECONNECT_THROTTLE_MS = 10000;
const NATIVE_NETWORK_RECOVERY_GRACE_MS = 15000;
const BROWSER_NETWORK_RECOVERY_GRACE_MS = 10000;
const HTTP_HEALTH_PROBE_TIMEOUT_MS = 8000;
const NETWORK_REACHABILITY_TIMEOUT_MS = 5000;
const NETWORK_REACHABILITY_POLL_INTERVAL_MS = 5000;
const HTTP_HEALTH_PROBE_RETRY_DELAY_MS = 1500;
const NATIVE_HTTP_HEALTH_PROBE_ATTEMPTS = 3;
const NETWORK_DIAGNOSTIC_FAILURE_REPEAT_MS = 60_000;
let networkStatePollInterval: ReturnType<typeof setInterval> | null = null;
let browserOfflineFallbackTimeout: ReturnType<typeof setTimeout> | null = null;
let backgroundForegroundSyncTimeout: ReturnType<typeof setTimeout> | null =
  null;
let removeAppVisibilityListener: (() => void) | null = null;
let lastFreshSyncRequestedAt = 0;
let lastBackgroundForegroundSyncAt = 0;
let lastHardReconnectAt = 0;
let nativeNetworkRecoveryUntil = 0;
let browserNetworkRecoveryUntil = 0;
let connectionAttemptId = 0;
let lastNetworkHealthReachability: boolean | null = null;
let lastNetworkHealthFailureTelemetryAt = 0;
let nativeNetworkDiagnosticListener: PluginListenerHandle | null = null;
let lastNativeNetworkDiagnosticSignature = '';

const route = useUrlWatcher();

const hasLiveSocketConnection = (): boolean =>
  networkReachable.value &&
  !browserOfflineSignal.value &&
  Boolean(hasWebsocketConnection.value || chatSDK?.isConnected());

const hasActiveCallRuntime = (): boolean =>
  Boolean(
    isCallActive.value ||
      isAnyCallModalVisible.value ||
      isAnyCallDialing.value ||
      isAnyCallIncoming.value ||
      activeCallTopicId.value
  );

const shouldAssumeOnlineForBrowserRecovery = (): boolean =>
  !Capacitor.isNativePlatform() &&
  (Date.now() < browserNetworkRecoveryUntil || hasLiveSocketConnection());

const getEffectiveBrowserNetworkState = (): boolean =>
  browserOnline.value || shouldAssumeOnlineForBrowserRecovery();

const importBackgroundSnapshotForForeground = async (
  userId: string | undefined,
  source: string
): Promise<boolean> => {
  const activeTopicId = getActiveChatTopicId();
  const isEffectivelyOnline = getEffectiveBrowserNetworkState();
  const shouldImportActiveMessages = !isEffectivelyOnline && !!activeTopicId;

  return importAnyChatBackgroundSnapshot(userId, {
    source,
    maxAgeMs: isEffectivelyOnline
      ? BACKGROUND_SNAPSHOT_FOREGROUND_MAX_AGE_MS
      : undefined,
    requireNewerThanLocalPts: isEffectivelyOnline,
    prioritizeMessageTopicIds: activeTopicId ? [activeTopicId] : undefined,
    maxMessageTopicImports: shouldImportActiveMessages ? 1 : 0,
    maxMessagesPerTopic: BACKGROUND_SNAPSHOT_FOREGROUND_MESSAGE_LIMIT
  });
};

const scheduleForegroundSnapshotImport = (
  userId: string | undefined,
  source: string
): void => {
  const delayMs =
    source === 'initialize-chat'
      ? BACKGROUND_SNAPSHOT_INITIAL_IMPORT_DELAY_MS
      : 0;

  const runImport = () => {
    void importBackgroundSnapshotForForeground(userId, source).catch(error => {
      console.warn(
        'Failed to import foreground chat background snapshot:',
        error
      );
    });
  };

  if (delayMs <= 0) {
    runImport();
    return;
  }

  setTimeout(runImport, delayMs);
};

const clearBrowserOfflineFallback = (): void => {
  if (!browserOfflineFallbackTimeout) {
    return;
  }

  clearTimeout(browserOfflineFallbackTimeout);
  browserOfflineFallbackTimeout = null;
};

const getChatConnectionDiagnosticState = (): Record<string, unknown> => ({
  sendAvailable: getHasWebsocketConnection(),
  reconnectAttemptId: chatSDK?.getReconnectAttemptId(),
  socketConnected: chatSDK?.isConnected() ?? false,
  browserOnline: browserOnline.value,
  effectiveBrowserOnline: getEffectiveBrowserNetworkState(),
  browserOfflineSignal: browserOfflineSignal.value,
  networkReachable: networkReachable.value,
  hasWebsocketConnection: hasWebsocketConnection.value,
  isWebsocketConnecting: isWebsocketConnecting.value,
  activeCall: hasActiveCallRuntime()
});

const setChatWebsocketReadiness = (ready: boolean, reason: string): void => {
  const previousReady = hasWebsocketConnection.value;
  hasWebsocketConnection.value = ready;
  if (previousReady === ready) return;
  try {
    recordTelemetryEvent({
      category: 'network',
      name: 'network.websocket.readiness_changed',
      entityType: 'websocket',
      payload: {
        reason,
        previousReady,
        ready,
        ...getChatConnectionDiagnosticState()
      }
    });
    recordActiveUploadSnapshots('chat-readiness-change');
  } catch {
    // Сбой диагностики не должен прерывать восстановление соединения.
  }
};

const confirmBrowserNetworkAvailable = (): void => {
  networkReachabilityCheck.invalidate();
  networkReachable.value = true;
  browserOfflineSignal.value = false;
  browserNetworkRecoveryUntil = 0;
  browserOnline.value = true;
  clearBrowserOfflineFallback();
};

const markBrowserNetworkUnavailable = (): void => {
  networkReachabilityCheck.invalidate();
  browserOfflineSignal.value = true;
  setChatWebsocketReadiness(false, 'browser-network-unavailable');
  isWebsocketConnecting.value = true;
};

const scheduleBrowserOfflineFallback = (): void => {
  clearBrowserOfflineFallback();

  browserOfflineFallbackTimeout = setTimeout(() => {
    browserOfflineFallbackTimeout = null;

    if (
      typeof navigator === 'undefined' ||
      navigator.onLine ||
      hasLiveSocketConnection()
    ) {
      confirmBrowserNetworkAvailable();
      lastKnownNetworkFingerprint = getNetworkFingerprint(true);
      return;
    }

    browserNetworkRecoveryUntil = 0;
    syncBrowserNetworkState(false);
    lastKnownNetworkFingerprint = getNetworkFingerprint(false);
  }, BROWSER_NETWORK_RECOVERY_GRACE_MS);
};

const beginBrowserNetworkRecoveryGrace = (): void => {
  browserNetworkRecoveryUntil = Date.now() + BROWSER_NETWORK_RECOVERY_GRACE_MS;
  // Статус меняется сразу; пауза нужна только для восстановления после смены сети.
  browserOnline.value = true;
  markBrowserNetworkUnavailable();
  scheduleBrowserOfflineFallback();
};

const getForegroundBackgroundSyncDelay = (source: string): number => {
  if (!Capacitor.isNativePlatform()) {
    return source === 'browser-online'
      ? BACKGROUND_SYNC_ONLINE_FOREGROUND_DELAY_MS
      : BACKGROUND_SYNC_RESUME_FOREGROUND_DELAY_MS;
  }

  if (source === 'initialize-chat') {
    return BACKGROUND_SYNC_INITIAL_FOREGROUND_DELAY_MS;
  }

  if (source === 'browser-online') {
    return BACKGROUND_SYNC_ONLINE_FOREGROUND_DELAY_MS;
  }

  return BACKGROUND_SYNC_RESUME_FOREGROUND_DELAY_MS;
};

const requestBackgroundSyncOnForeground = (source: string): void => {
  if (!Capacitor.isNativePlatform() && !getEffectiveBrowserNetworkState()) {
    return;
  }

  const now = Date.now();
  if (
    now - lastBackgroundForegroundSyncAt <
    BACKGROUND_SYNC_FOREGROUND_THROTTLE_MS
  ) {
    return;
  }

  lastBackgroundForegroundSyncAt = now;

  if (backgroundForegroundSyncTimeout) {
    clearTimeout(backgroundForegroundSyncTimeout);
  }

  backgroundForegroundSyncTimeout = setTimeout(() => {
    backgroundForegroundSyncTimeout = null;

    if (!chatSDK || document.visibilityState !== 'visible') {
      return;
    }

    if (!Capacitor.isNativePlatform() && !getEffectiveBrowserNetworkState()) {
      return;
    }

    // Активное соединение уже синхронизирует клиент; фоновый HTTP нужен для восстановления.
    if (chatSDK.isConnected()) return;

    void requestAnyChatBackgroundSync({
      reason: source,
      topicId: getActiveChatTopicId() || undefined
    }).catch(error => {
      console.warn('Не удалось запросить фоновую синхронизацию чата:', error);
    });
  }, getForegroundBackgroundSyncDelay(source));
};

const getNetworkInformation = (): NetworkInformationLike | null =>
  (typeof navigator !== 'undefined'
    ? (navigator as Navigator & {
        connection?: NetworkInformationLike;
      })
    : null
  )?.connection || null;

const getNetworkFingerprint = (onlineOverride?: boolean): string => {
  const connection = getNetworkInformation();
  const online =
    typeof onlineOverride === 'boolean'
      ? onlineOverride
      : typeof navigator === 'undefined'
        ? true
        : navigator.onLine;

  return [`online:${online}`, `type:${connection?.type || ''}`].join('|');
};

let lastKnownNetworkFingerprint = getNetworkFingerprint();

const shouldAssumeOnlineForNativeRecovery = (
  reason: ReconnectRefreshReason,
  assumeOnlineOnNative?: boolean
): boolean =>
  Capacitor.isNativePlatform() &&
  (assumeOnlineOnNative ||
    reason === 'native-app-active' ||
    reason === 'native-resume' ||
    Date.now() < nativeNetworkRecoveryUntil ||
    chatSDK?.isConnected());

const resolveEffectiveOnlineState = (
  reason: ReconnectRefreshReason,
  assumeOnlineOnNative?: boolean
): boolean => {
  if (typeof navigator === 'undefined') {
    return true;
  }

  if (shouldAssumeOnlineForNativeRecovery(reason, assumeOnlineOnNative)) {
    return true;
  }

  if (shouldAssumeOnlineForBrowserRecovery()) {
    return true;
  }

  return navigator.onLine;
};

const waitForReconnectIdle = (): Promise<void> =>
  new Promise(resolve => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      window.requestIdleCallback(() => resolve(), { timeout: 1500 });
      return;
    }

    setTimeout(resolve, 0);
  });

const waitForReconnectDelay = (delayMs: number): Promise<void> =>
  new Promise(resolve => {
    setTimeout(resolve, delayMs);
  });

const getMessageTimestamp = (
  message?: Pick<IMessage, 'createdAt' | 'updatedAt'> | null
): number => {
  if (!message) {
    return 0;
  }

  const value = message.updatedAt || message.createdAt;

  if (!value) {
    return 0;
  }

  return new Date(value).getTime();
};

const markRecentlyReconnected = (): void => {
  isRecentlyReconnected.value = true;

  if (reconnectRefreshTimeout) {
    clearTimeout(reconnectRefreshTimeout);
  }

  reconnectRefreshTimeout = setTimeout(() => {
    isRecentlyReconnected.value = false;
    reconnectRefreshTimeout = null;
  }, 3000);
};

const resetNetworkRuntimeStateForFreshSync = (): void => {
  processedPts.clear();
  latestProcessedPts = 0;
  suspendIncomingMergeByTopic.value = {};
  bufferedIncomingMessagesByTopic.value = {};
};

const syncCurrentUserFromFreshUsers = (): void => {
  if (!currentUserId.value) {
    return;
  }

  const refreshedUser = getUserById(currentUserId.value);

  if (!refreshedUser) {
    return;
  }

  mergeAuthUser(refreshedUser);
};

const refreshTopicMessagesAfterReconnect = async (
  topicId: string
): Promise<void> => {
  const sdk = chatSDK;
  const userId = currentUserId.value;
  const latestMessages = await fetchMessagesForTopic(topicId, {
    limit: 100,
    newMessages: true,
    forceRefresh: true,
    forceNetwork: true,
    allowStaleFallback: false,
    skipSave: true
  });

  if (chatSDK !== sdk || currentUserId.value !== userId) return;

  if (
    latestMessages.length > 0 ||
    getFullMessagesByTopicId(topicId).length === 0
  ) {
    mergeMessagesForTopic(topicId, latestMessages, 'replace', {
      syncLastMessage: true,
      updateVisible: route.value.id === topicId && getIsTopicNearBottom(topicId)
    });
  }
};

const reconcileTopicCachesAfterReconnect = async (): Promise<void> => {
  const sdk = chatSDK;
  const residentTopicIds = new Set(getTopicIdsWithMessages());
  const topicsToRefresh = getTopicList()
    .filter(topic => {
      if (
        !topic?.id ||
        topic.id === route.value.id ||
        !residentTopicIds.has(topic.id)
      ) {
        return false;
      }

      const serverLastMessage = topic.lastMessage;

      if (!serverLastMessage?.id) {
        return false;
      }

      const localLastMessage = getFullMessagesByTopicId(topic.id).at(-1);

      if (!localLastMessage?.id) {
        return true;
      }

      if (localLastMessage.id !== serverLastMessage.id) {
        return true;
      }

      return (
        getMessageTimestamp(localLastMessage) <
        getMessageTimestamp(serverLastMessage)
      );
    })
    .slice(0, MAX_BACKGROUND_TOPIC_RECONCILES);

  if (topicsToRefresh.length === 0) {
    return;
  }

  for (const topic of topicsToRefresh) {
    await waitForReconnectIdle();
    if (chatSDK !== sdk || !shouldContinueReconnectRefresh()) return;
    if (
      topic.id === route.value.id ||
      !getTopicIdsWithMessages().includes(topic.id)
    )
      continue;
    await refreshTopicMessagesAfterReconnect(topic.id);
  }
};

const shouldContinueReconnectRefresh = (): boolean =>
  Boolean(chatSDK && getEffectiveBrowserNetworkState());

const waitForChatHttpHealth = async (
  reason: ReconnectRefreshReason
): Promise<boolean> => {
  if (!chatSDK) {
    return false;
  }

  const attempts = Capacitor.isNativePlatform()
    ? NATIVE_HTTP_HEALTH_PROBE_ATTEMPTS
    : 1;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const healthy = await chatSDK.probeConnection(HTTP_HEALTH_PROBE_TIMEOUT_MS);

    void saveShadowSyncMeta('fresh_sync:http_health', {
      reason,
      attempt,
      healthy,
      timestamp: new Date().toISOString()
    });

    if (healthy) {
      confirmBrowserNetworkAvailable();
      return true;
    }

    if (attempt < attempts) {
      await waitForReconnectDelay(HTTP_HEALTH_PROBE_RETRY_DELAY_MS);
    }
  }

  if (!hasLiveSocketConnection()) {
    setChatWebsocketReadiness(false, `http-health-failed:${reason}`);
    isWebsocketConnecting.value = false;
  }

  if (
    !shouldAssumeOnlineForNativeRecovery(reason) &&
    !shouldAssumeOnlineForBrowserRecovery()
  ) {
    browserOnline.value = false;
  }

  return false;
};

const runActiveTopicRefreshAfterReconnect = async (): Promise<void> => {
  const sdk = chatSDK;
  const userId = currentUserId.value;
  const activeTopicId = getActiveChatTopicId();

  if (!activeTopicId) {
    return;
  }

  await Promise.allSettled([
    fetchPinnedMessagesForTopic(activeTopicId),
    refreshTopicMessagesAfterReconnect(activeTopicId)
  ]);

  if (
    chatSDK === sdk &&
    currentUserId.value === userId &&
    route.value.id === activeTopicId &&
    route.value.type === RouteTypes.GROUP
  ) {
    getGroupById(activeTopicId);
  }
};

const recoverActiveCallAfterReconnect = async (
  reason: ReconnectRefreshReason
): Promise<void> => {
  const { recoverActiveCallAfterNetworkChange } = await loadCallsApi();
  await recoverActiveCallAfterNetworkChange(reason);
};

const waitForNextReconnectRefreshStage = async (): Promise<void> => {
  if (!shouldContinueReconnectRefresh()) {
    return;
  }

  await waitForReconnectIdle();
};

const runStagedReconnectRefresh = async (
  reason: ReconnectRefreshReason
): Promise<void> => {
  const sdk = chatSDK;
  const userId = currentUserId.value;
  const isCurrent = () =>
    chatSDK === sdk &&
    currentUserId.value === userId &&
    shouldContinueReconnectRefresh();
  console.info('Chat fresh sync started after reconnect/resume', { reason });
  void saveShadowSyncMeta('fresh_sync:last_started', {
    reason,
    timestamp: new Date().toISOString()
  });
  resetNetworkRuntimeStateForFreshSync();
  await syncPtsStateToServer();
  if (!isCurrent()) return;

  const hasHttpConnection = await waitForChatHttpHealth(reason);
  if (chatSDK !== sdk || currentUserId.value !== userId) return;

  if (!hasHttpConnection) {
    throw new Error('Chat HTTP health check failed');
  }
  if (!isCurrent()) return;

  // Открытый чат и звонок не ждут справочник; все задачи остаются в одном цикле.
  const activeRefresh = Promise.allSettled([
    runActiveTopicRefreshAfterReconnect(),
    recoverActiveCallAfterReconnect(reason)
  ]);
  try {
    await Promise.allSettled([fetchAllUsers()]);
    if (!isCurrent()) return;
    syncCurrentUserFromFreshUsers();
    await waitForNextReconnectRefreshStage();
    if (!isCurrent()) return;
    await fetchAllTopics();
  } finally {
    await activeRefresh;
  }
  await waitForNextReconnectRefreshStage();

  if (!isCurrent()) {
    return;
  }

  await reconcileTopicCachesAfterReconnect();

  if (shouldRefreshCallHistoryAfterReconnect()) {
    await Promise.allSettled([bootstrapCallHistory(chatSDK, { force: true })]);
  }

  void saveShadowSyncMeta('fresh_sync:last_completed', {
    reason,
    timestamp: new Date().toISOString()
  });
};

const reconnectRefresh =
  createReconnectRefreshCoordinator<ReconnectRefreshReason>({
    run: runStagedReconnectRefresh,
    shouldContinue: shouldContinueReconnectRefresh,
    onError(error, reason) {
      console.warn('Chat fresh sync failed after reconnect/resume:', error);
      void saveShadowSyncMeta('fresh_sync:last_failed', {
        reason,
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

const requestFreshDataRefresh = (
  reason: ReconnectRefreshReason,
  opts?: { force?: boolean }
): void => {
  if (!shouldContinueReconnectRefresh()) {
    return;
  }

  const now = Date.now();

  if (!opts?.force && now - lastFreshSyncRequestedAt < FRESH_SYNC_THROTTLE_MS) {
    return;
  }

  lastFreshSyncRequestedAt = now;
  markRecentlyReconnected();
  void reconnectRefresh.request(reason);
};

const reconnectChatOnResume = (): void => {
  if (!chatSDK) {
    return;
  }

  chatSDK.reconnectIfNeeded();
};

const hardReconnectChatAfterNetworkChange = (
  reason: ReconnectRefreshReason
): void => {
  if (!chatSDK || !getEffectiveBrowserNetworkState()) {
    return;
  }

  if (hasActiveCallRuntime()) {
    console.info('Skipping chat websocket hard reconnect during active call', {
      reason
    });
    reconnectChatOnResume();
    void chatSDK.checkConnectionHealth({
      canReconnect: () => !hasActiveCallRuntime()
    });
    return;
  }

  const now = Date.now();

  if (now - lastHardReconnectAt < HARD_RECONNECT_THROTTLE_MS) {
    reconnectChatOnResume();
    return;
  }

  lastHardReconnectAt = now;
  console.info('Chat websocket hard reconnect after network change', {
    reason
  });
  void saveShadowSyncMeta('websocket:hard_reconnect', {
    reason,
    timestamp: new Date().toISOString()
  });
  isWebsocketConnecting.value = true;
  setChatWebsocketReadiness(false, `hard-reconnect:${reason}`);

  chatSDK.reconnectImmediatelyAfterNetworkRestore(reason);
};

const syncFreshDataForResume = (
  reason: ReconnectRefreshReason,
  opts?: { hardReconnect?: boolean; forceRefresh?: boolean }
): void => {
  if (!chatSDK || !getEffectiveBrowserNetworkState()) {
    return;
  }

  if (opts?.hardReconnect) {
    hardReconnectChatAfterNetworkChange(reason);
  } else {
    reconnectChatOnResume();
  }

  if (getIsAppActivelyVisible()) {
    syncPresenceForVisibility();
  }

  requestFreshDataRefresh(reason, {
    force: opts?.forceRefresh || opts?.hardReconnect
  });
};

const handleNetworkOrResumeChange = (
  reason: ReconnectRefreshReason,
  opts?: {
    forceHardReconnect?: boolean;
    forceRefresh?: boolean;
    assumeOnlineOnNative?: boolean;
  }
): void => {
  if (typeof navigator === 'undefined') {
    return;
  }

  const effectiveOnline = resolveEffectiveOnlineState(
    reason,
    opts?.assumeOnlineOnNative
  );

  if (
    Capacitor.isNativePlatform() &&
    (opts?.assumeOnlineOnNative ||
      reason === 'native-app-active' ||
      reason === 'native-resume')
  ) {
    nativeNetworkRecoveryUntil = Date.now() + NATIVE_NETWORK_RECOVERY_GRACE_MS;
  }

  const nextFingerprint = getNetworkFingerprint(effectiveOnline);
  const hasNetworkChanged = nextFingerprint !== lastKnownNetworkFingerprint;
  if (hasNetworkChanged) reconnectRefresh.invalidate();
  const wasConnected = chatSDK?.isConnected();
  const isForegroundResume =
    reason === 'window-focus' ||
    reason === 'app-visible' ||
    reason === 'native-app-active' ||
    reason === 'native-resume';
  const shouldProbeSocket =
    isForegroundResume && wasConnected && !hasNetworkChanged && effectiveOnline;
  lastKnownNetworkFingerprint = nextFingerprint;
  syncBrowserNetworkState(effectiveOnline, !shouldProbeSocket);

  if (!effectiveOnline) {
    if (
      reason === 'app-visible' ||
      reason === 'native-app-active' ||
      reason === 'native-resume'
    ) {
      scheduleForegroundSnapshotImport(
        currentUserId.value || undefined,
        reason
      );
    }
    return;
  }

  if (shouldProbeSocket) {
    void chatSDK?.checkConnectionHealth({
      canReconnect: () => !hasActiveCallRuntime()
    });
    if (!opts?.forceRefresh && !opts?.forceHardReconnect) {
      syncPresenceForVisibility();
      return;
    }
  }

  scheduleForegroundSnapshotImport(currentUserId.value || undefined, reason);
  syncFreshDataForResume(reason, {
    hardReconnect: opts?.forceHardReconnect || hasNetworkChanged,
    forceRefresh: opts?.forceRefresh || hasNetworkChanged
  });
};

const syncBrowserNetworkState = (
  isOnline: boolean,
  updateSocketReadiness = true
): void => {
  if (isOnline) {
    // Старый сокет может считаться подключённым до таймаута даже после offline.
    if (
      !networkReachable.value ||
      (browserOfflineSignal.value && !navigator.onLine)
    ) {
      return;
    }

    browserOfflineSignal.value = false;
    clearBrowserOfflineFallback();
  }

  browserOnline.value = isOnline;

  if (!isOnline) {
    setChatWebsocketReadiness(false, 'browser-network-offline');
    isWebsocketConnecting.value = false;
    return;
  }

  if (chatSDK && updateSocketReadiness) {
    const isConnected = chatSDK.isConnected();
    setChatWebsocketReadiness(isConnected, 'browser-network-sync');
    isWebsocketConnecting.value = !isConnected;

    if (!isConnected) {
      reconnectChatOnResume();
    }
  }
};

const pollBrowserNetworkState = (): void => {
  if (typeof navigator === 'undefined') {
    return;
  }

  const nextOnlineState = resolveEffectiveOnlineState('network-poll');
  const nextFingerprint = getNetworkFingerprint(nextOnlineState);

  if (
    nextOnlineState !== browserOnline.value ||
    nextFingerprint !== lastKnownNetworkFingerprint
  ) {
    handleNetworkOrResumeChange('network-poll', {
      forceRefresh: nextOnlineState !== browserOnline.value
    });
  }
};

const ensureNetworkStatePolling = (): void => {
  if (networkStatePollInterval) {
    return;
  }

  let lastReachabilityCheckAt = 0;
  networkStatePollInterval = setInterval(() => {
    pollBrowserNetworkState();
    const now = Date.now();
    if (
      document.visibilityState !== 'visible' ||
      (networkReachable.value &&
        now - lastReachabilityCheckAt < NETWORK_REACHABILITY_POLL_INTERVAL_MS)
    ) {
      return;
    }

    lastReachabilityCheckAt = now;
    void networkReachabilityCheck.check();
  }, 1000);
};

const getChatHealthDiagnosticUrl = (): string | null => {
  const apiUrl = getConfig().CHAT_API_DOMAIN;

  if (!apiUrl) {
    return null;
  }

  try {
    return new URL('/live-health', apiUrl).toString();
  } catch {
    return null;
  }
};

const recordNativeNetworkStatus = (
  source: string,
  status: NativeNetworkStatus
): void => {
  const signature = JSON.stringify({
    networkRevision: status.networkRevision,
    networkBlocked: status.networkBlocked,
    networkMetered: status.networkMetered,
    networkRestrictBackgroundStatus: status.networkRestrictBackgroundStatus,
    networkConnected: status.networkConnected,
    networkValidated: status.networkValidated,
    networkVpn: status.networkVpn,
    networkWifi: status.networkWifi,
    networkCellular: status.networkCellular,
    networkEthernet: status.networkEthernet
  });

  if (signature === lastNativeNetworkDiagnosticSignature) {
    return;
  }

  lastNativeNetworkDiagnosticSignature = signature;
  recordActiveUploadSnapshots(`native-network-${source}`);
  recordTelemetryEvent({
    category: 'network',
    name: 'network.native.status_changed',
    level:
      status.networkConnected &&
      status.networkValidated !== false &&
      status.networkBlocked !== true
        ? 'info'
        : 'warn',
    entityType: 'network',
    payload: {
      source,
      nativeNetwork: status
    }
  });
};

const handleNativeNetworkChange = createNativeNetworkChangeHandler({
  onOffline: () => {
    if (!chatSDK) return;
    markBrowserNetworkUnavailable();
  },
  onRestore: () => {
    if (!chatSDK) return;
    confirmBrowserNetworkAvailable();
    handleNetworkOrResumeChange('network-change', {
      assumeOnlineOnNative: true,
      forceHardReconnect: true,
      forceRefresh: true
    });
    void networkReachabilityCheck.check();
  }
});

const setupNativeNetworkDiagnostics = async (): Promise<void> => {
  if (
    nativeNetworkDiagnosticListener ||
    !Capacitor.isNativePlatform() ||
    Capacitor.getPlatform() !== 'android'
  ) {
    return;
  }

  try {
    nativeNetworkDiagnosticListener = await addNativeNetworkStatusListener(
      status => {
        recordNativeNetworkStatus('callback', status);
        handleNativeNetworkChange(status);
      }
    );
    const status = await getNativeNetworkStatus();
    if (status) {
      recordNativeNetworkStatus('initial', status);
      handleNativeNetworkChange(status);
    }
  } catch (error) {
    recordTelemetryEvent({
      category: 'network',
      name: 'network.native.status_unavailable',
      level: 'warn',
      entityType: 'network',
      payload: getTelemetryErrorPayload(error)
    });
  }
};

const recordNetworkHealthDiagnostic = (
  reachable: boolean,
  durationMs: number,
  details: {
    httpStatus?: number;
    error?: unknown;
  } = {}
): void => {
  const now = Date.now();
  const wasUnreachable = lastNetworkHealthReachability === false;
  const shouldRecordFailure =
    !reachable &&
    (!wasUnreachable ||
      now - lastNetworkHealthFailureTelemetryAt >=
        NETWORK_DIAGNOSTIC_FAILURE_REPEAT_MS);
  const shouldRecordRecovery = reachable && wasUnreachable;

  lastNetworkHealthReachability = reachable;

  if (!shouldRecordFailure && !shouldRecordRecovery) {
    return;
  }

  if (!reachable) {
    lastNetworkHealthFailureTelemetryAt = now;
  }

  const healthUrl = getChatHealthDiagnosticUrl();

  // fetch не различает ошибки DNS, TLS, оператора и таймауты. Проверка Android
  // уточняет причину; результаты сохраняются до успешной отправки диагностики.
  void Promise.all([
    getNativeNetworkStatus().catch(() => null),
    !reachable && healthUrl
      ? probeNativeEndpoint(healthUrl).catch(error => ({
          reachable: false,
          durationMs: 0,
          ...getTelemetryErrorPayload(error)
        }))
      : Promise.resolve(null)
  ]).then(([nativeNetwork, nativeEndpointProbe]) => {
    recordTelemetryEvent({
      category: 'network',
      name: reachable
        ? 'network.chat_health.recovered'
        : 'network.chat_health.unreachable',
      level: reachable ? 'info' : 'warn',
      entityType: 'network',
      payload: {
        endpoint: '/live-health',
        reachable,
        durationMs: Math.round(durationMs),
        httpStatus: details.httpStatus,
        ...(details.error
          ? { webError: getTelemetryErrorPayload(details.error) }
          : {}),
        nativeNetwork,
        nativeEndpointProbe
      }
    });
  });
};

const networkReachabilityCheck = createNetworkReachabilityCheck({
  timeoutMs: NETWORK_REACHABILITY_TIMEOUT_MS,
  isEnabled: () => !!chatSDK && document.visibilityState === 'visible',
  probe: async signal => {
    const startedAt = performance.now();

    try {
      const result = await chatSDK!.probeNetworkReachability(signal);
      if (signal.aborted) return false;
      recordNetworkHealthDiagnostic(
        result.reachable,
        performance.now() - startedAt,
        { httpStatus: result.httpStatus }
      );
      return result.reachable;
    } catch (error) {
      if (signal.aborted && signal.reason?.name !== 'TimeoutError')
        return false;
      recordNetworkHealthDiagnostic(false, performance.now() - startedAt, {
        error
      });
      return false;
    }
  },
  onResult: reachable => {
    if (!reachable) {
      networkReachable.value = false;
      return;
    }

    if (networkReachable.value) {
      void chatSDK?.checkConnectionHealth({
        canReconnect: () => !hasActiveCallRuntime()
      });
      return;
    }

    confirmBrowserNetworkAvailable();
    syncFreshDataForResume('network-poll', {
      hardReconnect: true,
      forceRefresh: true
    });
  }
});

const syncPresenceForVisibility = (): void => {
  if (!chatSDK?.isConnected()) {
    return;
  }

  const isActive =
    getIsAppActivelyVisible() ||
    (Capacitor.isNativePlatform() && callsApi?.isCallActive.value);

  chatSDK.sendWebSocketEvent(WebSocketEventType.TOGGLE_PRESENCE, {
    isActive
  });
};

const restoreInvitedGroupCallIfNeeded = (): void => {
  if (
    isTauriRuntime() ||
    typeof window === 'undefined' ||
    !isGroupCallInviteUrl(window.location.href)
  ) {
    return;
  }

  void loadCallsApi()
    .then(({ restoreInvitedGroupCallFromUrl }) =>
      restoreInvitedGroupCallFromUrl()
    )
    .catch(error => {
      console.warn('Failed to restore invited group call:', error);
    });
};

const startChatConnectionInBackground = (sdk: ChatSDK): void => {
  const attemptId = ++connectionAttemptId;

  ensureTauriWindowStateTracking();
  if (!removeAppVisibilityListener) {
    let inactiveSince: number | null = null;
    removeAppVisibilityListener = subscribeToAppVisibilityChanges(() => {
      if (!chatSDK) return;
      if (!isTauriRuntime()) {
        syncPresenceForVisibility();
        return;
      }

      if (!getIsAppActivelyVisible()) {
        inactiveSince ??= Date.now();
        syncPresenceForVisibility();
        return;
      }

      const wasHiddenLong =
        inactiveSince !== null &&
        Date.now() - inactiveSince >= BROWSER_RESUME_REFRESH_AFTER_MS;
      inactiveSince = null;
      handleNetworkOrResumeChange('app-visible', {
        forceRefresh: wasHiddenLong
      });
    });
  }

  void (async () => {
    try {
      await sdk.connect();

      if (chatSDK !== sdk || attemptId !== connectionAttemptId) {
        return;
      }

      initializeCallHistorySync(sdk);
      await syncPtsStateToServer();
    } catch (error) {
      if (chatSDK !== sdk || attemptId !== connectionAttemptId) {
        return;
      }

      console.warn('Chat websocket startup continues in background:', error);
    } finally {
      if (chatSDK === sdk && attemptId === connectionAttemptId) {
        isWebsocketConnecting.value = false;
        restoreInvitedGroupCallIfNeeded();

        if (Capacitor.isNativePlatform() || isTauriRuntime()) {
          void loadCallKitApi()
            .then(({ flushPendingGroupCallInviteUrl }) =>
              flushPendingGroupCallInviteUrl()
            )
            .catch(error => {
              console.warn('[CallKit] Failed to open pending invite:', error);
            });
        }
      }
    }
  })();
};

export const initializeChat = async (options: {
  token: string;
  apiUrl: string;
  wsUrl: string;
  userId?: string;
  cacheReady?: Promise<void>;
}): Promise<void> => {
  const previousSDK = chatSDK;
  groupCallRosters.value = {};
  clearTopicUploadStatuses();
  ptsSnapshotRefresh = null;
  ptsSnapshotRefreshNeeded = false;
  minimumReplayPts = 0;
  ptsReplayBudget.reset();
  const backgroundSession = saveAnyChatBackgroundSyncSession({
    token: options.token,
    userId: options.userId,
    apiUrl: options.apiUrl
  });
  // Фоновый HTTP не должен блокировать запуск SDK ни в Android, ни в браузере.
  void backgroundSession.catch(error => {
    console.warn('Не удалось сохранить сессию фоновой синхронизации:', error);
  });

  // Предыдущие сокеты и отложенные повторы не должны обновлять новую сессию.
  previousSDK?.setConnectionStateListener();
  previousSDK?.disconnect();
  invalidateUserPresence();
  networkReachabilityCheck.invalidate();
  chatSDK = new ChatSDK({
    apiUrl: options.apiUrl,
    wsUrl: options.wsUrl,
    token: options.token
  });
  pinComments.reset();
  // Нативный callback также обнаруживает смену сети при прежнем типе подключения.
  void setupNativeNetworkDiagnostics();
  networkReachabilityCheck.invalidate();
  networkReachable.value = true;
  notifyChatSDKReady(chatSDK);
  configureChatFolderSync(
    chatSDK,
    options.userId || authedUser.value?.id || ''
  );
  const initializedSDK = chatSDK;
  performance.mark('chat-startup:sdk-ready');
  // HTTP выбранного чата уже может работать; фоновые обновления ждут кеш.
  await options.cacheReady;
  if (chatSDK !== initializedSDK) return;
  configureCustomBackgroundSync(
    options.userId
      ? JSON.stringify([options.apiUrl.replace(/\/+$/, ''), options.userId])
      : null,
    chatSDK
  );
  hasCompletedInitialConnection = false;
  reconnectRefresh.invalidate();
  chatSDK.setConnectionStateListener(connected => {
    const wasConnected = hasWebsocketConnection.value;
    if (connected) confirmBrowserNetworkAvailable();
    isWebsocketConnecting.value = browserOnline.value && !connected;
    setChatWebsocketReadiness(connected, 'sdk-connection-state');

    if (connected && wasConnected && hasCompletedInitialConnection) return;

    void saveShadowSyncMeta('ws_connection', {
      connected,
      timestamp: new Date().toISOString()
    });

    if (!connected) {
      invalidateUserPresence();
      if (wasConnected) reconnectRefresh.invalidate();
      return;
    }

    void refreshChatFoldersFromSocket();

    if (Capacitor.isNativePlatform() || isTauriRuntime()) {
      void loadCallKitApi()
        .then(({ flushPendingGroupCallInviteUrl }) =>
          flushPendingGroupCallInviteUrl()
        )
        .catch(error => {
          console.warn('[CallKit] Failed to open pending invite:', error);
        });
    }

    refreshCustomBackgrounds();

    syncPresenceForVisibility();

    if (!hasCompletedInitialConnection) {
      hasCompletedInitialConnection = true;
      if (getTopicsRefreshFailed() || getUsersRefreshFailed()) {
        requestFreshDataRefresh('websocket-reconnect', { force: true });
      }
      return;
    }

    if (wasConnected === false && !isWebsocketConnecting.value) {
      void syncPtsStateToServer();
      requestFreshDataRefresh('websocket-reconnect', { force: true });
    }
  });
  areChatListenersBound = false;

  if (Capacitor.isNativePlatform()) {
    // Register App Links before the initial WebSocket attempt. The invite is
    // queued until the connection-state listener above reports readiness.
    void loadCallKitApi()
      .then(({ initCallKit }) => initCallKit())
      .catch(error => {
        console.warn('[CallKit] Failed to initialize:', error);
      });
  }

  currentUserId.value = options.userId || null;
  scheduleForegroundSnapshotImport(options.userId, 'initialize-chat');
  requestBackgroundSyncOnForeground('initialize-chat');

  if (!isVisibilityListenerAdded) {
    document.addEventListener('visibilitychange', () => {
      if (!chatSDK) return;
      if (document.visibilityState === lastVisibilityState) return;

      lastVisibilityState = document.visibilityState;
      if (document.visibilityState === 'visible') {
        const wasHiddenLong =
          hiddenSince !== null &&
          Date.now() - hiddenSince >= BROWSER_RESUME_REFRESH_AFTER_MS;
        hiddenSince = null;
        syncPresenceForVisibility();
        requestBackgroundSyncOnForeground('app-visible');
        handleNetworkOrResumeChange('app-visible', {
          assumeOnlineOnNative: true,
          forceRefresh: wasHiddenLong
        });
        return;
      }

      hiddenSince = Date.now();
      networkReachabilityCheck.invalidate();
      syncPresenceForVisibility();
    });
    isVisibilityListenerAdded = true;
  }

  if (!isResumeListenersAdded) {
    window.addEventListener('focus', () => {
      requestBackgroundSyncOnForeground('window-focus');
      handleNetworkOrResumeChange('window-focus', {
        assumeOnlineOnNative: true
      });
    });

    window.addEventListener('online', () => {
      confirmBrowserNetworkAvailable();
      requestBackgroundSyncOnForeground('browser-online');
      handleNetworkOrResumeChange('browser-online', {
        assumeOnlineOnNative: true,
        forceHardReconnect: true,
        forceRefresh: true
      });
    });

    window.addEventListener('offline', () => {
      if (Capacitor.isNativePlatform()) {
        markBrowserNetworkUnavailable();
        handleNetworkOrResumeChange('network-change', {
          assumeOnlineOnNative: true,
          forceHardReconnect: true,
          forceRefresh: true
        });
        return;
      }

      beginBrowserNetworkRecoveryGrace();
      lastKnownNetworkFingerprint = getNetworkFingerprint(true);
    });

    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          hiddenSince ??= Date.now();
          syncPresenceForVisibility();
          return;
        }

        syncPresenceForVisibility();
        const wasHiddenLong =
          hiddenSince !== null &&
          Date.now() - hiddenSince >= BROWSER_RESUME_REFRESH_AFTER_MS;
        hiddenSince = null;
        handleNetworkOrResumeChange('native-app-active', {
          assumeOnlineOnNative: true,
          forceRefresh: wasHiddenLong
        });
      });

      void CapacitorApp.addListener('resume', () => {
        const wasHiddenLong =
          hiddenSince !== null &&
          Date.now() - hiddenSince >= BROWSER_RESUME_REFRESH_AFTER_MS;
        hiddenSince = null;
        handleNetworkOrResumeChange('native-resume', {
          assumeOnlineOnNative: true,
          forceRefresh: wasHiddenLong
        });
      });
    }

    const networkInformation = getNetworkInformation();

    networkInformation?.addEventListener?.('change', () => {
      const nextFingerprint = getNetworkFingerprint();

      if (nextFingerprint === lastKnownNetworkFingerprint) {
        return;
      }

      handleNetworkOrResumeChange('network-change', {
        assumeOnlineOnNative: true,
        forceHardReconnect: true,
        forceRefresh: true
      });
    });

    ensureNetworkStatePolling();

    isResumeListenersAdded = true;
  }

  browserOnline.value = Capacitor.isNativePlatform() || navigator.onLine;
  browserOfflineSignal.value = !navigator.onLine;
  lastKnownNetworkFingerprint = getNetworkFingerprint(browserOnline.value);
  isWebsocketConnecting.value = browserOnline.value;
  setChatWebsocketReadiness(false, 'initialize-chat');
  setupChatListeners();
  addMessageHistoryHandler();
  startChatConnectionInBackground(chatSDK);
};

export const getChatSDK = (): ChatSDK | null => {
  return chatSDK;
};

/** Одноразовое ожидание без таймера для перехода по ссылке после восстановления связи. */
export function onChatSDKReady(ready: ChatSDKReadyWaiter): () => void {
  if (chatSDK) ready(chatSDK);
  else chatSDKReadyWaiters.add(ready);

  return (): void => {
    chatSDKReadyWaiters.delete(ready);
  };
}

export const waitForChatSDK = (timeoutMs = 10000): Promise<ChatSDK | null> => {
  if (chatSDK) {
    return Promise.resolve(chatSDK);
  }

  return new Promise(resolve => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let isSettled = false;

    const finish = (sdk: ChatSDK | null): void => {
      if (isSettled) {
        return;
      }

      isSettled = true;
      chatSDKReadyWaiters.delete(handleReady);

      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }

      resolve(sdk);
    };
    const handleReady: ChatSDKReadyWaiter = sdk => finish(sdk);

    chatSDKReadyWaiters.add(handleReady);
    timeoutId = setTimeout(() => finish(null), Math.max(0, timeoutMs));
  });
};

export const setCurrentUserId = (userId?: string | null): void => {
  currentUserId.value = userId || null;
};

export const getCurrentUserId = (): string | null => {
  return currentUserId.value;
};

export const saveMessagesToLocal = (
  topicId: string,
  messages: ChatMessage[]
): void => {
  messagesStore.value[topicId] = messages;
};

export const appendMessageToLocal = (
  topicId: string,
  message: ChatMessage
): void => {
  const existingMessages = messagesStore.value[topicId] || [];
  const index = existingMessages.findIndex(item => item.id === message.id);

  if (index !== -1) {
    const updated = [...existingMessages];
    updated[index] = message;
    messagesStore.value[topicId] = updated;
  } else {
    messagesStore.value[topicId] = [...existingMessages, message];
  }

  notifyMessageChange(topicId);
};

export const subscribeToMessageChanges = (
  callback: (topicId?: string) => void
): (() => void) => {
  messageChangeCallbacks.push(callback);

  return () => {
    const index = messageChangeCallbacks.indexOf(callback);
    if (index > -1) {
      messageChangeCallbacks.splice(index, 1);
    }
  };
};

export const generateNewMessage = (params: {
  topicId: string;
  text?: string;
  taggedUserIds?: string[];
  medias?: IMedia[];
}): IMessage => {
  return {
    createdAt: new Date(),
    topicId: params.topicId,
    deletedAt: null,
    isEdit: false,
    isPin: false,
    id: null,
    isSystem: false,
    replyMessageId: null,
    senderUserId: authedUser.value.id,
    status: MessageStatus.Wait,
    text: params.text,
    taggedUserIds: params.taggedUserIds,
    updatedAt: null,
    senderUser: authedUser.value,
    media: params.medias
  };
};

const sendMessageChatOnce = async (params: {
  topicId: string;
  text?: string;
  messageId?: string;
  replyMessageId?: string;
  forwardMessageId?: string;
  taggedUserIds?: string[];
  medias?: IMedia[];
  ex?: string;
  editLinkPreview?: import('../utils/message-links').MessageLinkPreview | null;
  retryOnReconnect?: boolean;
}): Promise<boolean> => {
  const sdk = getChatSDK();

  try {
    const { useManagerInquiries, managerRequest } = await import(
      '../composables/useManagerInquiries'
    );
    const inquiry = useManagerInquiries().byTopic.value.get(params.topicId);
    if (inquiry && !params.messageId) {
      const ex = params.ex ? JSON.parse(params.ex) : {};
      if (!ex.clientId || !ex.managerReplyRouteId || params.forwardMessageId)
        return false;
      const attachmentIds = (params.medias || []).map(media => {
        const match = /^manager-private\/([0-9a-f-]{36})$/i.exec(
          media.path || ''
        );
        if (!match) throw new Error('Вложение ещё не загружено в обращение');
        return match[1];
      });
      await managerRequest(`inquiries/${inquiry.id}/messages`, {
        operationId: ex.clientId,
        routeId: ex.managerReplyRouteId,
        html: params.text || '',
        attachmentIds,
        replyMessageId: params.replyMessageId,
        ex
      });
      return true;
    }
    if (!sdk) {
      return false;
    }

    if (params.messageId) {
      return sdk.sendWebSocketEvent(WebSocketEventType.EDIT_MESSAGE, {
        messageId: params.messageId,
        text: params.text,
        linkPreview: params.editLinkPreview
      });
    }

    return sdk.sendWebSocketEvent(WebSocketEventType.SEND_MESSAGE, {
      topicId: params.topicId,
      text: params.text,
      medias: params.medias,
      ex: params.ex,
      replyMessageId: params.replyMessageId,
      forwardMessageId: params.forwardMessageId,
      taggedUserIds: params.taggedUserIds
    });
  } catch (error) {
    console.error('[ChatSDK] Failed to send message via WebSocket:', error);
    return false;
  }
};

export const getOutgoingChatSendKey = (
  topicId: string,
  clientId: string,
  retryOnReconnect = false
): string =>
  outgoingSendKey(
    authedUser.value?.id || '',
    topicId,
    clientId,
    retryOnReconnect ? getChatSDK()?.getConnectedSocketId() : undefined
  );

export const sendMessageChat = (
  params: Parameters<typeof sendMessageChatOnce>[0]
): Promise<boolean> => {
  const clientId = parseMessageEx(params.ex).clientId;
  if (params.messageId || typeof clientId !== 'string' || !clientId) {
    return sendMessageChatOnce(params);
  }
  return outgoingSendGate.send(
    getOutgoingChatSendKey(params.topicId, clientId, params.retryOnReconnect),
    () => sendMessageChatOnce(params)
  );
};

export const sendTypingStatus = async (params: {
  topicId: string;
  isTyping: boolean;
}): Promise<boolean> => {
  const sdk = getChatSDK();

  try {
    if (!sdk) {
      return false;
    }

    return sdk.sendWebSocketEvent(WebSocketEventType.TYPING_STATUS, params);
  } catch (error) {
    console.error(
      '[ChatSDK] Failed to send typing status via WebSocket:',
      error
    );
    return false;
  }
};

export const togglePinMessageChat = (params: {
  topicId: string;
  messageId: string;
  scope: 'ALL' | 'SELF';
}): boolean => {
  if (pinComments.pending(params.topicId, params.messageId)) {
    showErrorNotification('Сначала дождитесь сохранения комментария');
    return false;
  }

  try {
    const sent = getChatSDK().sendWebSocketEvent(
      WebSocketEventType.TOGGLE_PIN_MESSAGE,
      { ...params, userId: authedUser.value.id }
    );
    if (sent) return true;
  } catch (error) {
    console.error('[ChatSDK] Не удалось изменить закрепление:', error);
  }
  showErrorNotification(
    'Не удалось изменить закрепление. Проверьте подключение и повторите попытку.'
  );
  return false;
};

export const deleteMessageChat = async (params: {
  messageId: string;
  topicId: string;
}): Promise<void> => {
  const sdk = getChatSDK();
  const traceId = createTelemetryTraceId('message-delete');
  const startedAt = Date.now();
  let confirmed = false;
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  const record = (
    stage: 'requested' | 'confirmed' | 'failed' | 'slow',
    details: Record<string, unknown> = {}
  ) =>
    recordMessageDeletionTelemetry(
      stage,
      params.topicId,
      params.messageId,
      {
        source: 'http',
        activeTopicId: route.value.id,
        elapsedMs: Date.now() - startedAt,
        serverConfirmed: confirmed,
        ...details
      },
      traceId
    );

  try {
    const localMessage = getClientMessageById(params.topicId, params.messageId);
    if (
      localMessage?.senderUserId === authedUser.value?.id &&
      parseMessageEx(localMessage?.ex)?.clientId === params.messageId
    ) {
      await deleteMessageFromLocal(params.topicId, params.messageId);
      return;
    }
    record('requested', { socketConnected: hasLiveSocketConnection() });
    slowTimer = setTimeout(() => record('slow'), 15_000);
    await sdk.deleteMessage(params.topicId, params.messageId);
    confirmed = true;
    clearTimeout(slowTimer);
    record('confirmed');
    // Подтверждение HTTP не зависит от комнаты, открытой к моменту ответа.
    await deleteMessageFromLocal(params.topicId, params.messageId, undefined, {
      source: 'http',
      traceId
    });
  } catch (error) {
    const cause = error instanceof Error && error.cause ? error.cause : error;
    const httpStatus = (cause as { status?: unknown } | null)?.status;
    record('failed', {
      errorName: cause instanceof Error ? cause.name : 'UnknownError',
      httpStatus: typeof httpStatus === 'number' ? httpStatus : undefined
    });
    console.error('[ChatSDK] Не удалось удалить сообщение:', error);
    showErrorNotification('Не удалось удалить сообщение');
  } finally {
    clearTimeout(slowTimer);
  }
};

const ownReactionListeners = new Set<(topicId: string) => void>();
export const subscribeToOwnReactions = (
  listener: (topicId: string) => void
): (() => void) => {
  ownReactionListeners.add(listener);
  return () => {
    ownReactionListeners.delete(listener);
  };
};

export const setReactionMessage = async (params: {
  messageId: string;
  emoji: string;
  topicId: string;
}): Promise<void> => {
  ownReactionListeners.forEach(listener => listener(params.topicId));
  const sdk = getChatSDK();
  const userId = authedUser.value?.id;
  const apiUrl = getConfig().CHAT_API_DOMAIN;
  const sendReactionOverSocket = (): boolean => {
    try {
      const sent = sdk.sendWebSocketEvent(
        WebSocketEventType.TOGGLE_REACTION,
        params
      );
      if (sent && authedUser.value?.id === userId)
        rememberMessageReaction(apiUrl, userId, params.emoji);
      return sent;
    } catch (error) {
      console.error('[ChatSDK] Failed to send reaction via WebSocket:', error);
      return false;
    }
  };

  if (sendReactionOverSocket()) {
    return;
  }

  // После запуска/возврата PWA соединение может ещё восстанавливаться.
  // HTTP toggle endpoint на сервере отсутствует; ждём тот же Socket.IO,
  // через который приходят подтверждённые обновления реакции.
  try {
    await sdk.connect();
    if (getChatSDK() !== sdk) return;
    if (!sendReactionOverSocket()) {
      throw new Error('Нет соединения. Попробуйте поставить реакцию ещё раз.');
    }
  } catch (error) {
    showErrorNotification(error);
  }
};

export const markTopicReactionSeenChat = async (params: {
  topicId: string;
}): Promise<boolean> => {
  const sdk = getChatSDK();

  try {
    if (!sdk) {
      return false;
    }

    return sdk.sendWebSocketEvent(
      WebSocketEventType.MARK_REACTION_SEEN,
      params
    );
  } catch (error) {
    console.error(
      '[ChatSDK] Failed to send reaction seen via WebSocket:',
      error
    );
    return false;
  }
};

export const uploadFile = async (
  file: File,
  previewMeta?: MediaPreviewDimensions,
  onProgress?: (percent: number) => void,
  isMedia = false,
  telemetry?: UploadTelemetryContext
): Promise<{
  path: string;
  thumbnailPath: string | null;
  file: File;
  ex?: {
    width?: number;
    height?: number;
    previewWidth?: number;
    previewHeight?: number;
  };
}> => {
  const sdk = getChatSDK();

  const { objectName, thumbnailObjectName, ex } = await sdk.uploadFile(
    file,
    previewMeta,
    onProgress,
    isMedia,
    {
      ...telemetry,
      getConnectionState: getChatConnectionDiagnosticState
    }
  );
  await registerTauriUploadedFile(file, objectName);
  return { file, path: objectName, thumbnailPath: thumbnailObjectName, ex };
};

const messageHistoryRequests: Map<
  string,
  {
    resolve: (value: ChatMessage[]) => void;
    reject: (reason: any) => void;
    timeoutId: number;
  }
> = new Map();

const addMessageHistoryHandler = (): void => {
  if (!chatSDK) return;
  chatSDK.subscribeToEvent(
    WebSocketEventType.MESSAGE_HISTORY_RESPONSE,
    event => {
      const { requestId, messages, error } = event.payload;
      const request = messageHistoryRequests.get(requestId);

      if (request) {
        clearTimeout(request.timeoutId);
        messageHistoryRequests.delete(requestId);

        if (error) {
          request.reject(new Error(error));
        } else {
          const topicId = messages[0]?.topicId;

          if (topicId) {
            saveMessagesToLocal(topicId, messages);
            notifyMessageChange(topicId);
          }

          request.resolve(messages);
        }
      }
    }
  );
};

export const getMessagesWithLoadingStatus = (): ChatMessage[] => {
  const cachedMessages = [];
  const hasConnection = !getIsWebsocketConnecting();

  if (hasConnection) {
    return cachedMessages;
  }

  const messagesWithStatus = cachedMessages.map(message => ({
    ...message,
    status: message.status || MessageStatus.Wait,
    loading: true
  }));

  return messagesWithStatus;
};

export const getIsWebsocketConnecting = () =>
  getEffectiveBrowserNetworkState() &&
  (!networkReachable.value ||
    browserOfflineSignal.value ||
    isWebsocketConnecting.value);
export const getHasWebsocketConnection = () =>
  getEffectiveBrowserNetworkState() &&
  networkReachable.value &&
  !browserOfflineSignal.value &&
  hasWebsocketConnection.value;
export const getHasBrowserNetwork = () => getEffectiveBrowserNetworkState();
export const getCanSendReadReceipts = (): boolean => {
  return getHasWebsocketConnection() && getIsAppActivelyVisible();
};

export const getIsRecentlyReconnected = () => isRecentlyReconnected.value;

export const markAsRead = async (dto: {
  messageIds: string[];
  topicId: string;
  reachedEnd?: boolean;
}): Promise<void> => {
  const sdk = getChatSDK();
  const { messageIds, topicId, reachedEnd = false } = dto;

  if (messageIds.length === 0) return;

  await sdk.markMessagesAsRead(topicId, messageIds, reachedEnd);
  await clearTopicNotifications(topicId);
};
