<template>
  <section
    :class="[
      'chat',
      { 'chat--pinned-open': isPinnedListOpen },
      {
        'chat--mobile-route': isMobile,
        'chat--call-topic-route': route.type === RouteTypes.CALL,
        'chat--ai-route': route.type === RouteTypes.AI
      }
    ]"
    :data-testid="`${props.dataTestid}-Chat-Container`"
    @animationend="handleMobileRouteAnimationEnd"
  >
    <PinnedMessagesPanel
      v-if="isPinnedListOpen"
      :key="route.id"
      :topic-id="route.id"
      @navigate="navigateFromPinnedList"
      @composer-action="handlePinnedComposerAction"
      @forward-message="handlePinnedForwardMessage"
      @open-sticker-pack="messageListRef?.openStickerPack?.($event)"
    />
    <AIAssistant v-if="chatAccess.ai && isAiRoute" ref="aiAssistantRef" />

    <template v-if="!isAiRoute && isMobile">
      <div
        v-if="hasMountedMobileList"
        :class="[
          'chat__mobile-list-layer',
          { 'chat__mobile-list-layer--hidden': hasActiveChatRoute }
        ]"
        :aria-hidden="hasActiveChatRoute ? 'true' : 'false'"
      >
        <ContactListMobile
          :transition-class="!hasActiveChatRoute ? mobileTransitionName : ''"
          :data-testid="`${props.dataTestid}-Chat-ContactListMobile`"
        />
      </div>
      <div
        v-if="hasActiveChatRoute"
        :class="[
          'chat__mobile-route-view chat__mobile-route-view--messages',
          mobileTransitionName,
          {
            'chat__mobile-route-view--call': route.type === RouteTypes.CALL,
            'chat__mobile-route-view--content-deferred':
              !isMobileMessageContentReady && !isLocalPbxPreviewRoute
          }
        ]"
      >
        <PinnedMessages
          v-if="!isLocalPbxPreviewRoute && shouldShowPinnedMessages"
          :topic-id="pinnedMessagesTopicId"
          :viewport-snapshot="messageViewportSnapshot"
          :inert="isPinnedListOpen || undefined"
          @unmount-set-selected-message="scrollToMessage"
        />
        <MessageList
          v-if="
            isLocalPbxPreviewRoute
              ? chatAccess.client
              : isMobileMessageListMounted
          "
          :key="isLocalPbxPreviewRoute ? localPbxPreviewTopic : 'messages'"
          ref="messageListRef"
          :local-call-preview="isLocalPbxPreviewRoute"
          :defer-content-render="false"
          :suspended="isPinnedListOpen"
          :baseUrl="props.baseUrl"
          :contact="props.contact"
          :user="authUser"
          :data-testid="`${props.dataTestid}-Chat-MessageList`"
          @viewport-snapshot-change="handleViewportSnapshotChange"
          @rendered-topic-change="handleRenderedTopicChange"
        />
      </div>
      <ShareSelectionOverlay />
    </template>

    <template v-if="!isAiRoute && !isMobile">
      <PinnedMessages
        v-if="!isLocalPbxPreviewRoute && shouldShowPinnedMessages"
        :topic-id="pinnedMessagesTopicId"
        :viewport-snapshot="messageViewportSnapshot"
        :inert="isPinnedListOpen || undefined"
        @unmount-set-selected-message="scrollToMessage"
      />
      <MessageList
        v-if="isLocalPbxPreviewRoute ? chatAccess.client : hasActiveChatRoute"
        :key="isLocalPbxPreviewRoute ? localPbxPreviewTopic : 'messages'"
        ref="messageListRef"
        :local-call-preview="isLocalPbxPreviewRoute"
        :suspended="isPinnedListOpen"
        :baseUrl="props.baseUrl"
        :contact="props.contact"
        :user="authUser"
        :data-testid="`${props.dataTestid}-Chat-MessageList`"
        @viewport-snapshot-change="handleViewportSnapshotChange"
        @rendered-topic-change="handleRenderedTopicChange"
      />
      <div v-else class="chat__unselected-topic">
        <UnselectedTopicIcon />
        <p>Выберите чат</p>
      </div>
    </template>
    <Teleport v-if="mediaViewer" to="body">
      <SliderModal
        :open="mediaViewerOpen"
        :items="mediaViewer.items"
        :default-index="mediaViewer.index"
        @close="closeMediaViewer"
        @keydown.escape.stop="closeMediaViewer"
        @touchstart.stop
        @touchend.stop
      />
    </Teleport>
  </section>
</template>

<script lang="ts" setup>
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  nextTick,
  ref,
  useTemplateRef,
  watch
} from 'vue';
import { SliderModal } from '@pksep/yui';
import { provideConversationMediaViewer } from '../composables/useConversationMediaViewer';
import { useResizeState } from '../composables/useResizeState';
import ContactListMobile from './ContactList/MobileList.vue';
import type { IMessageListProps } from './interfaces/message-list';
import { MAX_W_MD } from '../utils/constants';
import { useUrlWatcher } from '../composables/navigation';
import {
  navigateToCallsList,
  RouteTypes
} from '../composables/navigation/useUrlRouting';
import {
  localPbxPreview,
  localPbxPreviewTopic
} from './Calls/pbx-local-preview';
import { getAuthUser } from '../composables/useAuth';
import PinnedMessages from './Messages/PinnedMessages.vue';
import type {
  IMessage,
  IMessageRenderedTopicState,
  IMessageViewportSnapshot
} from './interfaces/interfaces';
import ShareSelectionOverlay from './ShareSelectionOverlay.vue';
import { hasKnownTopicMessagesState } from '../services/useMessages';
import { useChatAccess } from '../composables/useChatAccess';
import UnselectedTopicIcon from './UI/Icons/UnselectedTopicIcon.vue';
import { loadMessageList } from '../utils/load-message-list';
import { navigateToDefault } from '../composables/navigation';
import { useChatMenu } from '../composables/useChatMenu';
import PinnedMessagesPanel from './Messages/PinnedMessagesPanel.vue';
import type { PinnedMessageComposerAction } from '../types/pinned-message-action';
import type { ITopic } from './interfaces/interfaces';
import {
  pinnedMessagesViewTopicId,
  closePinnedMessagesView
} from '../services/pinned-messages-view';
import '../assets/pinned-list.css';
import {
  useBackButtonHandler,
  BackButtonPriority
} from '../composables/useBackButton';

const MessageList = defineAsyncComponent(loadMessageList);
const AIAssistant = defineAsyncComponent(() => import('./AI/AIAssistant.vue'));

export interface IChatProps extends IMessageListProps {
  dataTestid?: string;
}

const props = withDefaults(defineProps<IChatProps>(), {
  dataTestid: 'Chat'
});
const emit = defineEmits<{
  (e: 'rendered-topic-change', payload: IMessageRenderedTopicState): void;
}>();

const authUser = computed(() => getAuthUser());

const { state: isMobile } = useResizeState(MAX_W_MD);

const messageListRef = useTemplateRef<any>('messageListRef');
const aiAssistantRef = useTemplateRef<any>('aiAssistantRef');

const route = useUrlWatcher();
const isLocalPbxPreviewRoute = computed(
  () =>
    localPbxPreview &&
    route.value.type === RouteTypes.CALL &&
    route.value.id === localPbxPreviewTopic
);
const { mediaViewer, mediaViewerOpen, closeMediaViewer } =
  provideConversationMediaViewer();
useBackButtonHandler(
  () => !!mediaViewer.value,
  closeMediaViewer,
  BackButtonPriority.overlay
);
watch(
  [() => route.value.type, () => route.value.id, () => authUser.value?.id],
  closeMediaViewer
);
const isPinnedListOpen = computed(
  () => !!route.value.id && pinnedMessagesViewTopicId.value === route.value.id
);
useBackButtonHandler(
  () => isPinnedListOpen.value,
  closePinnedMessagesView,
  BackButtonPriority.overlay
);
watch(() => route.value.id, closePinnedMessagesView);
watch(() => authUser.value?.id, closePinnedMessagesView);
onBeforeUnmount(closePinnedMessagesView);
const { setActiveSection } = useChatMenu();
const { access: chatAccess, ready: isChatAccessReady } = useChatAccess();
watch(
  [isLocalPbxPreviewRoute, isChatAccessReady, () => chatAccess.value.client],
  ([preview, ready, allowed]) => {
    if (preview && ready && !allowed) navigateToCallsList();
  },
  { immediate: true }
);
const activeChatRouteKey = computed(() =>
  route.value.type === RouteTypes.AI ? RouteTypes.AI : route.value.id
);
const hasActiveChatRoute = computed(() => !!activeChatRouteKey.value);
const hasMountedMobileList = ref(!hasActiveChatRoute.value);
watch(hasActiveChatRoute, active => {
  if (!active) hasMountedMobileList.value = true;
});
const isAiRoute = computed(() => route.value.type === RouteTypes.AI);

/** Молча закрывает недоступный прямой AI-маршрут. */
const guardAiRoute = (): void => {
  const isRestrictedRoute =
    route.value.type === RouteTypes.AI ||
    route.value.type === RouteTypes.ASSISTANT;

  if (!isRestrictedRoute || !isChatAccessReady.value || chatAccess.value.ai) {
    return;
  }

  setActiveSection('chats');
  navigateToDefault();
};

watch(
  [
    () => route.value.type,
    () => route.value.id,
    isChatAccessReady,
    () => chatAccess.value.ai
  ],
  guardAiRoute,
  { immediate: true }
);
const mobileTransitionName = ref('');
const isMobileMessageListMounted = ref(!isMobile.value);
const isMobileMessageContentReady = ref(!isMobile.value);
const currentMobileTopicUsesSkeleton = ref(false);
const messageViewportSnapshot = ref<IMessageViewportSnapshot | null>(null);
const renderedMessageTopic = ref<IMessageRenderedTopicState>({
  topicId: null,
  routeTopicId: null,
  messageCount: 0,
  isCurrent: false,
  isReady: false
});
const pinnedMessagesTopicId = computed(
  () => renderedMessageTopic.value.topicId
);
const shouldShowPinnedMessages = computed(
  () =>
    !!route.value.id &&
    !!pinnedMessagesTopicId.value &&
    renderedMessageTopic.value.messageCount > 0
);
const MOBILE_ROUTE_CONTENT_DELAY_MS = 220;
const OPENED_MOBILE_TOPIC_IDS_KEY = 'openedMobileTopicIds';
type MessageScrollBehavior = 'auto' | 'instant' | 'smooth';

const loadOpenedMobileTopicIds = (): Set<string> => {
  try {
    const rawValue = localStorage.getItem(OPENED_MOBILE_TOPIC_IDS_KEY);
    const ids = rawValue ? JSON.parse(rawValue) : [];

    return new Set(Array.isArray(ids) ? ids.filter(Boolean) : []);
  } catch {
    return new Set();
  }
};

const openedMobileTopicIds = loadOpenedMobileTopicIds();
let mobileRouteContentTimerId: number | null = null;
let mobileRouteContentFrameId: number | null = null;
let mobileRouteContentToken = 0;

type ScrollToMessagePayload =
  | IMessage
  | {
      message?: IMessage | null;
      quoteText?: string;
      quoteOccurrenceIndex?: number;
      allowOptimisticTarget?: boolean;
      shortTransition?: boolean;
      scrollBehavior?: MessageScrollBehavior;
    };

const scrollToMessage = (payload: ScrollToMessagePayload) => {
  return messageListRef.value?.scrollToMessage(payload);
};

const navigateFromPinnedList = async (payload: unknown) => {
  closePinnedMessagesView();
  await nextTick();
  return scrollToMessage(payload as ScrollToMessagePayload);
};

const handlePinnedComposerAction = async (
  action: PinnedMessageComposerAction
) => {
  const ownerId = authUser.value?.id;
  closePinnedMessagesView();
  await nextTick();
  if (
    route.value.id !== action.message.topicId ||
    authUser.value?.id !== ownerId
  ) {
    return;
  }
  if (action.kind === 'edit')
    messageListRef.value?.handleSetEditMessage(
      action.message.id,
      action.message
    );
  else
    messageListRef.value?.handleSetReplyMessage({
      messageId: action.message.id,
      message: action.message,
      quoteText: action.quoteText,
      quoteOccurrenceIndex: action.quoteOccurrenceIndex
    });
  void scrollToMessage({
    message: action.message,
    allowOptimisticTarget: true,
    shortTransition: true,
    scrollBehavior: 'smooth'
  })?.catch(error =>
    console.warn('Не удалось показать исходное сообщение:', error)
  );
};

const handlePinnedForwardMessage = async (payload: {
  message: IMessage;
  topic: ITopic;
}) => {
  closePinnedMessagesView();
  await nextTick();
  messageListRef.value?.handleSetForwardMessage(payload);
};

const handleViewportSnapshotChange = (
  snapshot: IMessageViewportSnapshot | null
): void => {
  messageViewportSnapshot.value = snapshot;
};

const handleRenderedTopicChange = (
  payload: IMessageRenderedTopicState
): void => {
  const previousTopicId = renderedMessageTopic.value.topicId;

  renderedMessageTopic.value = payload;
  emit('rendered-topic-change', payload);

  if (!payload.topicId || payload.topicId !== previousTopicId) {
    messageViewportSnapshot.value = null;
  }
};

const clearMobileRouteContentSchedule = (): void => {
  if (mobileRouteContentTimerId !== null) {
    window.clearTimeout(mobileRouteContentTimerId);
    mobileRouteContentTimerId = null;
  }

  if (mobileRouteContentFrameId !== null) {
    window.cancelAnimationFrame(mobileRouteContentFrameId);
    mobileRouteContentFrameId = null;
  }
};

const shouldShowFirstOpenSkeleton = (topicId: string): boolean => {
  if (
    !topicId ||
    route.value.type === RouteTypes.AI ||
    route.value.type === RouteTypes.CALL
  ) {
    return false;
  }

  return !hasKnownTopicMessagesState(topicId);
};

const rememberOpenedMobileTopic = (topicId: string): void => {
  if (
    !topicId ||
    route.value.type === RouteTypes.AI ||
    openedMobileTopicIds.has(topicId)
  ) {
    return;
  }

  openedMobileTopicIds.add(topicId);

  try {
    localStorage.setItem(
      OPENED_MOBILE_TOPIC_IDS_KEY,
      JSON.stringify([...openedMobileTopicIds])
    );
  } catch {
    // Local storage can be unavailable in restricted webviews.
  }
};

const revealMobileMessageContent = (token: number): void => {
  if (
    token !== mobileRouteContentToken ||
    !isMobile.value ||
    !hasActiveChatRoute.value
  ) {
    return;
  }

  clearMobileRouteContentSchedule();
  mobileRouteContentFrameId = window.requestAnimationFrame(() => {
    mobileRouteContentFrameId = window.requestAnimationFrame(() => {
      mobileRouteContentFrameId = null;

      if (
        token === mobileRouteContentToken &&
        isMobile.value &&
        hasActiveChatRoute.value
      ) {
        isMobileMessageContentReady.value = true;
      }
    });
  });
};

const scheduleMobileMessageContentReveal = (): void => {
  const token = ++mobileRouteContentToken;

  clearMobileRouteContentSchedule();
  isMobileMessageContentReady.value = false;
  mobileRouteContentTimerId = window.setTimeout(() => {
    mobileRouteContentTimerId = null;
    revealMobileMessageContent(token);
  }, MOBILE_ROUTE_CONTENT_DELAY_MS);
};

const syncMobileMessageContentState = (topicId?: string): void => {
  if (!topicId) {
    clearMobileRouteContentSchedule();
    ++mobileRouteContentToken;
    isMobileMessageContentReady.value = false;
    currentMobileTopicUsesSkeleton.value = false;
    return;
  }

  if (!currentMobileTopicUsesSkeleton.value) {
    clearMobileRouteContentSchedule();
    ++mobileRouteContentToken;
    isMobileMessageContentReady.value = true;
    return;
  }

  if (hasKnownTopicMessagesState(topicId)) {
    clearMobileRouteContentSchedule();
    ++mobileRouteContentToken;
    isMobileMessageContentReady.value = true;
    return;
  }

  scheduleMobileMessageContentReveal();
};

const prepareMobileMessageRoute = (topicId: string): void => {
  const shouldShowSkeleton = shouldShowFirstOpenSkeleton(topicId);

  currentMobileTopicUsesSkeleton.value = shouldShowSkeleton;
  rememberOpenedMobileTopic(topicId);
  clearMobileRouteContentSchedule();

  ++mobileRouteContentToken;
  isMobileMessageListMounted.value = true;
  isMobileMessageContentReady.value = true;
};

const handleMobileRouteAnimationEnd = (event: AnimationEvent): void => {
  if (
    !mobileTransitionName.value ||
    !(event.target instanceof HTMLElement) ||
    !event.target.classList.contains(mobileTransitionName.value) ||
    !['chat-mobile-route-forward-in', 'chat-mobile-route-back-in'].includes(
      event.animationName
    )
  ) {
    return;
  }

  // Освобождаем слой анимации и у переписки, и у списка после возврата.
  mobileTransitionName.value = '';
};

watch(activeChatRouteKey, (topicId, previousTopicId) => {
  if (!topicId || !renderedMessageTopic.value.topicId) {
    messageViewportSnapshot.value = null;
  }

  if (!isMobile.value) {
    clearMobileRouteContentSchedule();
    isMobileMessageListMounted.value = true;
    isMobileMessageContentReady.value = true;
    currentMobileTopicUsesSkeleton.value = false;
    return;
  }

  mobileTransitionName.value =
    topicId && route.value.type === RouteTypes.CALL
      ? ''
      : !topicId && previousTopicId
        ? 'chat-mobile-route-back'
        : 'chat-mobile-route-forward';

  if (!topicId) {
    syncMobileMessageContentState(topicId);
    isMobileMessageListMounted.value = false;
    currentMobileTopicUsesSkeleton.value = false;
    return;
  }

  if (!isLocalPbxPreviewRoute.value) prepareMobileMessageRoute(topicId);
});

watch(
  isMobile,
  mobile => {
    if (!mobile) {
      clearMobileRouteContentSchedule();
      isMobileMessageListMounted.value = true;
      isMobileMessageContentReady.value = true;
      currentMobileTopicUsesSkeleton.value = false;
      return;
    }

    if (activeChatRouteKey.value) {
      prepareMobileMessageRoute(activeChatRouteKey.value);
      return;
    }

    syncMobileMessageContentState(activeChatRouteKey.value || undefined);
    isMobileMessageListMounted.value = false;
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  clearMobileRouteContentSchedule();
});

defineExpose({
  handleClear: () =>
    isAiRoute.value
      ? aiAssistantRef.value?.handleClear()
      : messageListRef.value?.handleClear(),
  focusComposer: () => {
    if (isAiRoute.value) {
      aiAssistantRef.value?.focusComposer();
    }
  }
});
</script>
