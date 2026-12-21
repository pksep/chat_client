<template>
  <div v-if="!state.isLoading && appMode" class="chat_container_alert">
    {{ appMode }}
  </div>
  <main
    id="chat-container-image"
    :class="chatContainerClasses"
    :style="chatContainerStyle"
    :data-testid="`${props.dataTestid}-ChatContainer-Container`"
  >
    <ChatWallpaperLayer
      v-if="isAndroid"
      :wallpaper-style="chatWallpaperStyle"
    />
    <Header
      v-if="shouldShowHeader"
      class="chat__header"
      :display-route="headerDisplayRoute"
      :data-testid="`${props.dataTestid}-ChatContainer-Header`"
      @unmount-click="handleHeaderClick"
      @unmount-information="handleInformationClick"
      @unmount-clear="handleClearClick"
    />
    <HeaderMenu
      class="chat__header-menu"
      v-else
      :dataTestid="`${props.dataTestid}-ChatContainer-HeaderMenu`"
    />
    <Menu
      v-if="!isMobile"
      class="chat__menu"
      :dataTestid="`${props.dataTestid}-ChatContainer-Menu`"
      @unmount-collapse="handleCollapse"
      @unmount-new-contact="handleNewContact"
      @unmount-new-bot="handleNewBot"
      @unmount-new-group="handleNewGroup"
    />
    <Chat
      class="chat__messages"
      ref="chatRef"
      :base-url="props.baseUrl ?? props.config?.CHAT_MASTRA_URL"
      :dataTestid="`${props.dataTestid}-ChatContainer-Chat`"
      @rendered-topic-change="emit('rendered-topic-change', $event)"
    />
    <WinterDecoration
      v-if="!isMobile"
      variant="right"
      class="chat-container__winter-corner"
    />
    <template v-if="!isMobile">
      <Modal
        v-if="isAiInfoOpen"
        :open="isAiInfoOpen"
        class="chat__user-info-modal"
        position="right"
        width="404px"
        @close="closeAiInfo"
      >
        <AiConversationInfoPanel @close="closeAiInfo" />
      </Modal>
      <Modal
        v-if="hasOpenedGroupInfo"
        :open="state.isMenuDesktopOpen"
        class="chat__info__modal"
        position="right"
        width="404px"
        @close="handleMenuToggle(false)"
      >
        <MenuInfo
          class="chat__info"
          :open="state.isMenuDesktopOpen"
          :active-tab-id="state.activeTabId"
          :dataTestid="`${props.dataTestid}-ChatContainer-MenuInfo`"
          @unmount-collapse="handleMenuToggle"
        />
      </Modal>

      <Modal
        v-if="hasOpenedUserInfo"
        :open="isUserInfoOpen"
        class="chat__user-info-modal"
        position="right"
        width="404px"
        @close="closeUserInfo"
      >
        <BotInfoPanel
          v-if="isBotUserInfo"
          :user="activeUser"
          :topic="activeTopic"
          show-header
          :data-testid="`${props.dataTestid}-ChatContainer-BotInfoPanel`"
          @close="closeUserInfo"
        />
        <UserInfoPanel
          v-else
          :user="activeUser"
          :topic="activeTopic"
          :inquiry="activeInquiry"
          :contact-description="contactDescription"
          :external-call-contact="externalCallContact"
          :erp-phone="erpPhone"
          :open="isUserInfoOpen"
          show-header
          :data-testid="`${props.dataTestid}-ChatContainer-UserInfoPanel`"
          @close="closeUserInfo"
        />
      </Modal>
    </template>
    <MobileModal
      v-if="isMobile && isAiInfoOpen"
      :open="isAiInfoOpen"
      title="Информация о чате"
      close-button-text="Назад"
      @unmount-close="closeAiInfo"
    >
      <AiConversationInfoPanel mobile />
    </MobileModal>
    <MobileModal
      v-if="isMobile"
      :open="isUserInfoOpen"
      :title="userInfoModalTitle"
      close-button-text="Назад"
      :class="{ 'chat__header-modal-info--active': true }"
      :data-testid="`${props.dataTestid}-ChatContainer-MobileUserInfoModal`"
      @unmount-close="closeUserInfo"
    >
      <BotInfoPanel
        v-if="isBotUserInfo"
        :user="activeUser"
        :topic="activeTopic"
        is-mobile
        :data-testid="`${props.dataTestid}-ChatContainer-MobileBotInfoPanel`"
        @close="closeUserInfo"
      />
      <UserInfoPanel
        v-else
        :user="activeUser"
        :topic="activeTopic"
        :inquiry="activeInquiry"
        :contact-description="contactDescription"
        :external-call-contact="externalCallContact"
        :erp-phone="erpPhone"
        :open="isUserInfoOpen"
        :data-testid="`${props.dataTestid}-ChatContainer-MobileUserInfoPanel`"
        @close="closeUserInfo"
      />
    </MobileModal>
    <NewContactModal
      v-if="mountedCreationModals.contact"
      :open="state.isNewContactOpen"
      :data-testid="`${props.dataTestid}-ChatContainer-NewContactModal`"
      @unmount-close="closeModals"
    />

    <NewBotModal
      v-if="mountedCreationModals.bot"
      :open="state.isNewBotOpen"
      :data-testid="`${props.dataTestid}-ChatContainer-NewBotModal`"
      @unmount-close="closeModals"
    />

    <NewGroupModal
      v-if="mountedCreationModals.group"
      :user="authUser"
      :contacts="users"
      :open="state.isNewGroupOpen"
      :data-testid="`${props.dataTestid}-ChatContainer-NewGroupModal`"
      @unmount-close="closeModals"
      @unmount-new-group="handleNewGroupMessage"
    />
  </main>

  <DesktopCallWindow
    v-if="
      isTauriRuntime() &&
      (shouldRenderCallModal || desktopCallPreparationRequested)
    "
  />
  <CallModal v-else-if="shouldRenderCallModal" />
  <VpnConfirmModal
    :open="isVpnConfirmModalOpen"
    :data-testid="`${props.dataTestid}-VpnConfirmModal`"
    @close="handleCloseVpnConfirmModal"
    @open-settings="handleOpenVpnSettings"
  />
</template>

<script setup lang="ts">
import { desktopCallPreparationRequested } from '../services/desktop-call-presentation';
import { Capacitor } from '@capacitor/core';
import { isTauri as isTauriRuntime } from '@tauri-apps/api/core';
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  reactive,
  ref,
  watch
} from 'vue';
import Header from './Header/Header.vue';
import HeaderMenu from './Header/HeaderMenu.vue';
import Chat from './Chat.vue';
import ChatWallpaperLayer from './ChatWallpaperLayer.vue';
import Menu from './Menu.vue';
import WinterDecoration from './UI/WinterDecoration.vue';
import {
  type IChatContainerProps,
  type IHeaderDisplayRoute,
  type IMessageRenderedTopicState
} from './interfaces/interfaces';
import { useResizeState } from '../composables/useResizeState';
import { MAX_W_MD } from '../utils/constants';
import { getAuthUser } from '../composables/useAuth';
import MobileModal from './UI/MobileModal.vue';
import {
  navigateToDefault,
  navigateToGroup,
  useUrlWatcher
} from '../composables/navigation';
import { getChatSDK } from '../services/useChat';
import { getUsersList } from '../composables/useUsers';
import { RouteTypes } from '../composables/navigation/useUrlRouting';
import Modal from './UI/Modal.vue';
import { useMobileApp } from '../composables/useMobileApp';
import {
  invitedGroupCallInfo,
  isAnyCallDialing,
  isAnyCallIncoming,
  isCallActive,
  isAnyCallModalVisible
} from '../services/useCallState';
import { useChatWallpaper } from '../composables/useChatWallpaper';
import { useAiAssistant } from '../composables/useAiAssistant';
import { useAiConversationInfo } from '../composables/useAiConversationInfo';
import { useUserInfoModal } from '../composables/useUserInfoModal';
import VpnConfirmModal from './UI/VpnConfirmModal.vue';
import { useVpnStatus } from '../services/useVpnStatus';
import { isBotTopic, isBotUser } from '../utils/bot';
import { clearMessagesForTopic } from '../services/useMessages';
import { getSelectedTopic } from '../composables/useTopics';
import { isFavoriteTopic } from '../utils/favorite-topic';
import {
  useChatAccess,
  useChatAccessSubscription
} from '../composables/useChatAccess';
import { useChatMenu } from '../composables/useChatMenu';
import {
  BackButtonPriority,
  useBackButtonHandler
} from '../composables/useBackButton';
import { useShareSelection } from '../composables/useShareSelection';
import { getTopicList, setTopics, useTopics } from '../composables/useTopics';
import {
  isClientTopic,
  useManagerInquiries
} from '../composables/useManagerInquiries';
import {
  localPbxPreview,
  localPbxPreviewTopic
} from './Calls/pbx-local-preview';

const MenuInfo = defineAsyncComponent(() => import('./MenuInfo.vue'));
const UserInfoPanel = defineAsyncComponent(() => import('./UserInfoPanel.vue'));
const BotInfoPanel = defineAsyncComponent(() => import('./BotInfoPanel.vue'));
const NewContactModal = defineAsyncComponent(
  () => import('./NewChat/NewContactModal.vue')
);
const NewBotModal = defineAsyncComponent(
  () => import('./NewChat/NewBotModal.vue')
);
const NewGroupModal = defineAsyncComponent(
  () => import('./NewChat/NewGroupModal.vue')
);
const CallModal = defineAsyncComponent(
  () => import('./CallModal/CallModal.vue')
);
const DesktopCallWindow = defineAsyncComponent(
  () => import('./Desktop/DesktopCallWindow.vue')
);

// Проверка обновлений работает и в мобильном вебе без прежнего окна установки.
useMobileApp();

const route = useUrlWatcher();
const { access: chatAccess, ready: chatAccessReady } = useChatAccess();
const showPreviewCallHeader = computed(
  () =>
    localPbxPreview &&
    chatAccess.value.client &&
    route.value.type === RouteTypes.CALL &&
    route.value.id === localPbxPreviewTopic
);
const { activeSection, setActiveSection } = useChatMenu();
const { isShareSelectionActive, closeShareSelection } = useShareSelection();
useBackButtonHandler(isShareSelectionActive, closeShareSelection);
const { byTopic: clientInquiries } = useManagerInquiries();
useChatAccessSubscription();
const customerTopicIds = new Set<string>();

watch(
  [
    () => route.value.type,
    () => route.value.id,
    () => clientInquiries.value.has(route.value.id || '')
  ],
  ([routeType, topicId], [previousRouteType, previousTopicId]) => {
    const routeChanged =
      routeType !== previousRouteType || topicId !== previousTopicId;
    // Фоновое уточнение типа переписки не меняет выбранный раздел меню.
    if (
      !routeChanged &&
      activeSection.value !== 'chats' &&
      activeSection.value !== 'clients'
    )
      return;

    if (routeType === RouteTypes.CALL) {
      setActiveSection('calls');
    } else if (
      routeType === RouteTypes.AI ||
      routeType === RouteTypes.ASSISTANT
    ) {
      setActiveSection('ai');
    } else if (
      routeType === RouteTypes.DIALOGS ||
      routeType === RouteTypes.GROUP ||
      routeType === RouteTypes.FAVORITES
    ) {
      // Возврат к списку сохраняет выбранный раздел, включая клиентов.
      if (!topicId) return;

      setActiveSection(
        clientInquiries.value.has(topicId || '') ||
          isClientTopic(getTopicList().find(topic => topic.id === topicId))
          ? 'clients'
          : 'chats'
      );
    }
  },
  { immediate: true }
);

watch(
  [
    () => chatAccess.value.ai,
    () => chatAccess.value.client,
    () => chatAccessReady.value,
    () => route.value.type,
    () => route.value.id,
    () => getTopicList()
  ],
  () => {
    const topics = getTopicList();
    for (const topic of topics)
      if (isClientTopic(topic)) customerTopicIds.add(topic.id);
    if (
      route.value.type === RouteTypes.AI ||
      route.value.type === RouteTypes.ASSISTANT
    ) {
      if (chatAccess.value.ai) setActiveSection('ai');
      else if (chatAccessReady.value) navigateToDefault();
    }
    if (chatAccessReady.value && !chatAccess.value.client) {
      if (route.value.id && customerTopicIds.has(route.value.id))
        navigateToDefault();
      const visible = topics.filter(topic => !customerTopicIds.has(topic.id));
      if (visible.length !== topics.length) setTopics(visible);
    }
    if (
      (activeSection.value === 'ai' && !chatAccess.value.ai) ||
      (activeSection.value === 'clients' && !chatAccess.value.client)
    )
      setActiveSection('chats');
  },
  { immediate: true }
);
const { loadClientTopics } = useTopics();
watch(
  [() => chatAccess.value.client, activeSection, () => getAuthUser()?.id],
  ([allowed, section]) => {
    if (allowed && section === 'clients')
      void loadClientTopics({ isAllowed: () => chatAccess.value.client });
  },
  { immediate: true }
);
watch(
  () => getAuthUser()?.id,
  () => customerTopicIds.clear()
);

const { state: isMobile } = useResizeState(MAX_W_MD);
useBackButtonHandler(
  () =>
    isMobile.value &&
    activeSection.value !== 'chats' &&
    !route.value.id &&
    route.value.type !== RouteTypes.AI,
  () => {
    setActiveSection('chats');
    navigateToDefault();
  },
  BackButtonPriority.navigation
);
const {
  isVpnActive,
  ensureVpnStatusPolling,
  openVpnSettings,
  refreshVpnStatus
} = useVpnStatus();

const { toggle } = useResizeState({
  breakpoint: MAX_W_MD,
  storageKey: 'menu-collapse'
});

// После первого открытия сохраняем экземпляр для закрывающей анимации и черновика.
const mountedCreationModals = reactive({
  contact: false,
  bot: false,
  group: false
});
const state = reactive({
  isMenuDesktopOpen: false,
  isMenuMobileOpen: false,
  activeTabId: null,
  groupId: null,
  isNewContactOpen: false,
  isNewBotOpen: false,
  isNewGroupOpen: false,
  isLoading: true,
  isActiveHeader: false
});

const resolveAppMode = (): string | null => {
  const envMode = import.meta.env.VITE_APP_MODE;

  if (['local', 'test', 'beta'].includes(envMode)) {
    return envMode;
  }

  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();

    if (host === 'beta-chat.pksep.ru' || host.startsWith('beta-chat.')) {
      return 'beta';
    }
  }

  return null;
};

const appMode = resolveAppMode();
const { currentWallpaperStyle: chatWallpaperStyle, isWallpaperApplied } =
  useChatWallpaper();
const isAndroid = Capacitor.getPlatform() === 'android';
const chatContainerStyle = computed(() =>
  isAndroid
    ? { ...chatWallpaperStyle.value, background: undefined }
    : chatWallpaperStyle.value
);

const chatContainerClasses = computed(() => [
  'chat-container',
  {
    'menu-collapse':
      (route.value && route.value.type === 'ai') ||
      (route.value && route.value.type === 'assistant')
        ? true
        : !state.isMenuDesktopOpen,
    'chat-container--wallpaper': isWallpaperApplied.value
  }
]);
const shouldRenderCallModal = computed(
  () =>
    isCallActive.value ||
    isAnyCallModalVisible.value ||
    isAnyCallDialing.value ||
    isAnyCallIncoming.value
);
const AiConversationInfoPanel = defineAsyncComponent(
  () => import('./AI/AiConversationInfoPanel.vue')
);
const {
  isOpen: isAiInfoOpen,
  open: openAiInfo,
  close: closeAiInfo
} = useAiConversationInfo();
const { activeSessionId: aiSessionId } = useAiAssistant();
const shouldShowHeader = computed(
  () =>
    state.isActiveHeader || isCallActive.value || showPreviewCallHeader.value
);

const users = computed(() => getUsersList());
const {
  isUserInfoOpen,
  activeUser,
  activeTopic,
  activeInquiry,
  contactDescription,
  externalCallContact,
  erpPhone,
  closeUserInfo
} = useUserInfoModal();
watch(
  () => route.value.id,
  (_, previousId) => {
    if (
      previousId &&
      isUserInfoOpen.value &&
      (activeInquiry.value || contactDescription.value !== undefined)
    ) {
      closeUserInfo();
    }
  }
);
const hasOpenedGroupInfo = ref(false);
const hasOpenedUserInfo = ref(false);
watch(
  () => state.isMenuDesktopOpen,
  open => {
    if (open) hasOpenedGroupInfo.value = true;
  },
  { immediate: true }
);
watch(
  isUserInfoOpen,
  open => {
    if (open) hasOpenedUserInfo.value = true;
  },
  { immediate: true }
);
const isBotUserInfo = computed(
  () => isBotTopic(activeTopic.value) || isBotUser(activeUser.value)
);
const userInfoModalTitle = computed(() =>
  isBotUserInfo.value ? 'Информация о боте' : 'Информация'
);

const props = withDefaults(defineProps<IChatContainerProps>(), {
  dataTestid: 'ChatContainer'
});
const emit = defineEmits<{
  (e: 'rendered-topic-change', payload: IMessageRenderedTopicState): void;
}>();

const chatRef = ref<InstanceType<typeof Chat> | null>(null);
const isVpnConfirmModalOpen = ref(false);
const hasDismissedActiveVpnWarning = ref(false);

const authUser = computed(() => getAuthUser());

const headerDisplayRoute = computed<IHeaderDisplayRoute>(() => {
  const currentRoute = route.value;

  return {
    type: currentRoute.type,
    id: currentRoute.id
  };
});

watch(
  () => isMobile.value,
  newIsMobile => {
    if (newIsMobile) {
      state.isMenuDesktopOpen = false;
    }
  }
);

const handleCollapse = (): void => {
  toggle();
  void nextTick(() => chatRef.value?.focusComposer());
};

const handleMenuToggle = (isOpen: boolean): void => {
  state.isMenuDesktopOpen = isOpen;
};

const handleHeaderClick = (): void => {
  if (route.value.type === RouteTypes.AI) {
    openAiInfo(aiSessionId.value);
    return;
  }
  if (route.value.type === RouteTypes.FAVORITES) {
    return;
  }

  if (!isMobile.value) {
    state.activeTabId = 1;
    state.isMenuDesktopOpen = true;
    return;
  }
  state.isMenuMobileOpen = true;
};

const handleNewContact = async (config): Promise<void> => {
  if (isMobile.value) {
    return;
  }
  state.isNewContactOpen = config.isChapterOpen;
  if (config.isChapterOpen) mountedCreationModals.contact = true;
};

const handleNewBot = async (config): Promise<void> => {
  if (isMobile.value) {
    return;
  }

  state.isNewBotOpen = config.isChapterOpen;
  if (config.isChapterOpen) mountedCreationModals.bot = true;
};

const handleNewGroup = (config): void => {
  state.isNewGroupOpen = config.isChapterOpen;
  if (config.isChapterOpen) mountedCreationModals.group = true;
};

const closeModals = (): void => {
  state.isNewContactOpen = false;
  state.isNewBotOpen = false;
  state.isNewGroupOpen = false;
};

const handleInformationClick = (): void => {
  if (route.value.type === RouteTypes.AI) {
    openAiInfo(aiSessionId.value);
    return;
  }
  state.isMenuDesktopOpen = true;
  state.activeTabId = 2;
};

const handleClearClick = async (): Promise<void> => {
  if (route.value && route.value.type === 'ai' && chatRef.value) {
    await chatRef.value.handleClear();
    return;
  }

  if (!route.value.id) {
    return;
  }

  const selectedTopic = getSelectedTopic(route.value.id);
  const isFavorite =
    route.value.type === RouteTypes.FAVORITES ||
    isFavoriteTopic(selectedTopic, getAuthUser()?.id);

  if (!isFavorite) {
    return;
  }

  const sdk = getChatSDK();

  if (!sdk) {
    return;
  }

  try {
    await sdk.clearTopicHistory(route.value.id);
    clearMessagesForTopic(route.value.id, { syncLastMessage: true });
  } catch (error) {
    console.error('Не удалось очистить историю Избранного:', error);
  }
};

const handleCloseVpnConfirmModal = (): void => {
  hasDismissedActiveVpnWarning.value = true;
  isVpnConfirmModalOpen.value = false;
};

const handleOpenVpnSettings = async (): Promise<void> => {
  hasDismissedActiveVpnWarning.value = true;
  isVpnConfirmModalOpen.value = false;

  try {
    await openVpnSettings();
  } catch (error) {
    console.warn('Failed to open VPN settings:', error);
  }
};

const handleNewGroupMessage = async (group: any): Promise<void> => {
  if (!group || !(group.conversationId || group.topicId)) {
    console.error('Invalid group data');
    closeModals();
    return;
  }

  navigateToGroup(state.groupId);

  try {
    const sdk = getChatSDK();

    const conversationId = group.conversationId || group.topicId;
    await sdk.joinTopic(conversationId);
  } catch (error) {
    console.error('Failed to join topic in handleNewGroupMessage:', error);
  }
};

const isActiveHeader = (
  routeObj: { type?: string | null; id?: string | null } | null
): boolean => {
  if (invitedGroupCallInfo.value?.isJoinAvailable) {
    return true;
  }

  if (!routeObj) return false;
  if (routeObj.type === 'ai') return true;
  if (routeObj.type === RouteTypes.CALL) return !!routeObj.id;
  if (routeObj.id !== null) {
    if (routeObj.type === 'group') return true;
    if (routeObj.type === 'dialogs') return true;
    if (routeObj.type === 'favorites') return true;
    if (!isMobile.value) {
      return false;
    }
    return true;
  } else if (!isMobile.value) {
    navigateToDefault();
    return false;
  }
  return false;
};

watch(
  () => [route.value?.id, route.value?.type],
  () => {
    state.isActiveHeader = route.value ? isActiveHeader(route.value) : false;
    if (
      route.value.type === RouteTypes.DIALOGS ||
      route.value.type === RouteTypes.FAVORITES
    ) {
      state.isMenuDesktopOpen = false;
      state.isNewContactOpen = false;
      state.isNewBotOpen = false;
      state.isNewGroupOpen = false;
    }

    if (!route.value?.id) {
      state.isMenuDesktopOpen = false;
    }
  }
);

watch(
  isVpnActive,
  active => {
    if (!active) {
      hasDismissedActiveVpnWarning.value = false;
      isVpnConfirmModalOpen.value = false;
      return;
    }

    if (!hasDismissedActiveVpnWarning.value) {
      isVpnConfirmModalOpen.value = true;
    }
  },
  { immediate: true }
);

onMounted(async () => {
  ensureVpnStatusPolling();

  try {
    state.isActiveHeader = route.value ? isActiveHeader(route.value) : false;
    await refreshVpnStatus();
  } finally {
    state.isLoading = false;
  }
});
</script>
