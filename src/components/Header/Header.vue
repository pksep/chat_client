<template>
  <header
    ref="headerRef"
    :class="[
      'chat__header-wrapper',
      $attrs.class,
      { 'chat__header-wrapper--pinned': isPinnedListOpen }
    ]"
    :data-testid="`${props.dataTestid}-Header-Container`"
  >
    <PinnedMessagesHeader
      v-if="isPinnedListOpen"
      :topic-id="route.id"
      :can-call="showHeaderCallAction"
      @search="
        closePinnedMessagesView();
        showSearch();
      "
      @call="handleCall"
    />
    <div
      v-if="showHeaderCallBanner"
      class="chat__header-active-call"
      :class="{
        'chat__header-active-call--pending': isDesktopHeaderCallPending
      }"
      :aria-busy="isDesktopHeaderCallPending || undefined"
      :aria-disabled="isDesktopHeaderCallPending || undefined"
      role="button"
      tabindex="0"
      @click.stop="handleHeaderCallClick"
      @keydown.enter.prevent="handleHeaderCallClick"
      @keydown.space.prevent="handleHeaderCallClick"
    >
      <span
        v-if="isDesktopHeaderCallPending"
        class="chat__header-active-call__spinner"
        aria-hidden="true"
      />
      <LeaveIcon v-else />
      <span class="chat__header-active-call__label">
        {{
          isDesktopHeaderCallPending
            ? isHeaderCallJoining
              ? 'Подключение…'
              : 'Открываем звонок…'
            : resolvedHeaderCallLabel
        }}
      </span>

      <span
        v-if="showHeaderCallTime && !isDesktopHeaderCallPending"
        class="chat__header-active-call__time"
      >
        {{ headerCallTimeLabel }}
      </span>
    </div>

    <div
      v-if="
        (isMobile && !!route.id) ||
        route.type === 'ai' ||
        (!!route.id && (isCallTopicRoute || !!currentTopic))
      "
      class="chat__header-main"
      @click="handleClickHeader"
    >
      <Button
        v-if="isMobile"
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        class="chat__header-back"
        aria-label="Назад"
        :data-testid="`${props.dataTestid}-Header-BackButton`"
        @click.stop="handleExit"
      >
        <Icon
          class="medium-icon"
          :name="IconNameEnum.arrowLeft"
          :data-testid="`${props.dataTestid}-Header-BackIcon`"
        />
      </Button>

      <button
        v-if="route.type === 'ai'"
        type="button"
        class="chat__header-profile chat__header-ai-assistant"
        aria-label="Информация об ИИ-чате"
        @pointerenter="preloadAiInfo"
        @focus="preloadAiInfo"
        @click="
          openAiInfo(
            aiAssistantSessionId,
            undefined,
            aiAssistantSession?.kind === 'agent'
          )
        "
        :data-testid="`${props.dataTestid}-Header-AIAssistant`"
      >
        <span
          class="chat__header-ai-icon"
          :data-testid="`${props.dataTestid}-Header-AIAssistantIcon`"
        >
          <AiAvatar />
        </span>
        <Tooltip
          class="chat__header-ai-title-tooltip"
          :hint="aiAssistantTitle"
          :is-can-show="isAiAssistantTitleOverflowing"
          position="bottom-center"
          type="black"
          size="small"
          :data-testid="`${props.dataTestid}-Header-AIAssistantTitleTooltip`"
        >
          <h3
            ref="aiAssistantTitleRef"
            class="user-profile__title"
            :data-testid="`${props.dataTestid}-Header-AIAssistantTitle`"
          >
            <span class="user-profile__title-text">{{ aiAssistantTitle }}</span>
          </h3>
        </Tooltip>
      </button>

      <UserProfile
        v-else-if="isCallTopicRoute && callContactUser"
        class="chat__header-profile user-profile--interactive"
        :user="callContactUser"
        :description="callContactDescription"
        :typing-label="callTopicTypingLabel || undefined"
        role="button"
        tabindex="0"
        :data-testid="`${props.dataTestid}-Header-CallContact`"
        @click.stop="openSelectedCallContact"
        @keydown.enter.prevent="openSelectedCallContact"
        @keydown.space.prevent="openSelectedCallContact"
      />
      <div
        v-else-if="isCallTopicRoute"
        class="user-profile chat__header-profile chat__header-call-topic"
        :data-testid="`${props.dataTestid}-Header-CallTopicProfile`"
        @click.stop
      >
        <BotAvatar
          class="user-profile__avatar"
          :size="40"
          :is-online="false"
          :data-testid="`${props.dataTestid}-Header-CallTopicAvatar`"
        />
        <h3
          class="user-profile__title"
          :data-testid="`${props.dataTestid}-Header-CallTopicTitle`"
        >
          Звонилка
        </h3>
        <TypingIndicator
          v-if="callTopicTypingLabel"
          class="user-profile__ex user-profile__ex--typing"
          :label="callTopicTypingLabel"
          :data-testid="`${props.dataTestid}-Header-CallTopicTyping`"
        />
        <span
          v-else
          class="user-profile__ex"
          :data-testid="`${props.dataTestid}-Header-CallTopicEx`"
        >
          @zvonilka
        </span>
      </div>
      <template v-else-if="currentTopic">
        <FavoriteTopicProfile
          v-if="isFavoriteDialogTopic"
          class="chat__header-profile"
          :data-testid="`${props.dataTestid}-Header-FavoriteTopicProfile`"
        />
        <UserProfile
          v-else-if="clientInquiry"
          class="chat__header-profile user-profile--interactive"
          :user="clientUser(clientInquiry)"
          :description="clientPlatform(clientInquiry)"
          data-testid="Client-Header-Profile"
          @click.stop="handleClickHeader"
        />
        <GroupProfile
          v-else-if="currentTopic.type === TopicType.Group"
          class="chat__header-profile"
          avatar-alt="group-profile-alt"
          :topic="currentRouteGroup || currentTopic"
          :typing-label="headerTypingLabel || undefined"
          :data-testid="`${props.dataTestid}-Header-GroupProfile`"
          @click.stop="handleClickHeader"
        />
        <UserProfile
          v-else-if="currentTopic.type === TopicType.DM"
          :class="[
            'chat__header-profile',
            {
              'user-profile--interactive': canOpenUserInfo(currentTopic.user)
            }
          ]"
          avatar-alt="user-profile-alt"
          :user="headerDmUser"
          :typing-label="headerTypingLabel || undefined"
          hide-deleted-account-status
          :data-testid="`${props.dataTestid}-Header-UserProfile`"
          @click.stop="handleUserProfileClick"
        />
      </template>

      <div
        class="chat__header-buttons"
        :data-testid="`${props.dataTestid}-Header-ButtonsContainer`"
        @click.stop
      >
        <div
          v-if="isChatSearchAvailable && !isMobile"
          class="chat__header-search-trigger"
        >
          <SearchIcon
            class="chat__header__icon"
            :data-testid="`${props.dataTestid}-Header-SearchIcon`"
            @click.stop="showSearch"
          />
        </div>
        <button
          v-if="isExternalInquiry"
          type="button"
          disabled
          class="chat__header-client-call"
          aria-label="Звонок недоступен"
          title="Звонки внешним клиентам недоступны"
          data-testid="Client-Header-Call"
        >
          <CallIcon class="chat__header__icon" />
        </button>
        <CallIcon
          v-else-if="showHeaderCallAction"
          class="chat__header__icon"
          :data-testid="`${props.dataTestid}-Header-CallIcon`"
          @click.stop="handleCall"
        />
        <Icon
          v-if="getHeaderContextMenuOptions.length"
          class="chat__header__icon chat__header__icon--more"
          :name="IconNameEnum.moreHorizontal"
          :data-testid="`${props.dataTestid}-Header-PopoverIcon`"
          @click.stop="
            event => openActivePopover('headerMenu', event as MouseEvent)
          "
        />
        <component
          :is="canOrganizeHeaderTopic ? TopicFolderContextMenu : ContextMenu"
          v-if="getHeaderContextMenuOptions.length && isOpen['headerMenu']"
          :key="route.id || route.type"
          class="chat__header-context-menu"
          v-bind="
            canOrganizeHeaderTopic && currentTopic
              ? {
                  topicId: currentTopic.id,
                  scope: isExternalInquiry ? 'clients' : 'chats'
                }
              : { visible: true }
          "
          :position="position"
          :data-testid="`${props.dataTestid}-Header-ContextMenu`"
          @close="closeActivePopover('headerMenu')"
          @unmount-close="closeActivePopover('headerMenu')"
        >
          <template #before>
            <Button
              v-if="canOrganizeHeaderTopic && currentTopic"
              :type="ButtonTypeEnum.popover"
              :size="SizesEnum.small"
              class="chat__header-context-menu-button"
              :data-testid="`${props.dataTestid}-Header-ContextMenu-Pin`"
              @click.stop="handleContextMenuAction(handlePinHeaderTopic)"
            >
              <UnpinIcon v-if="currentTopic.info.isPin" />
              <PinIcon v-else />
              {{ currentTopic.info.isPin ? 'Открепить' : 'Закрепить' }}
            </Button>
          </template>
          <Button
            v-for="option in getHeaderContextMenuOptions"
            :key="option.value"
            :type="ButtonTypeEnum.popover"
            :size="SizesEnum.small"
            :style="option.style"
            :class="[
              'chat__header-context-menu-button',
              {
                'red-context-button':
                  option.style?.includes('var(--error-color)')
              }
            ]"
            :data-testid="`${props.dataTestid}-Header-ContextMenu-${option.value}`"
            @click="handleContextMenuAction(option.function)"
          >
            <HeaderContextSearchIcon
              v-if="option.customIcon === 'search'"
              class="chat__header-context-menu-icon"
            />
            <UnmuteIcon
              v-else-if="option.customIcon === 'notificationOn'"
              class="chat__header-context-menu-icon"
            />
            <MuteIcon
              v-else-if="option.customIcon === 'notificationOff'"
              class="chat__header-context-menu-icon"
            />
            <MessageIcon
              v-else-if="option.customIcon === 'createChat'"
              class="chat__header-context-menu-icon"
              aria-hidden="true"
            />
            <CreateTaskIcon
              v-else-if="option.customIcon === 'createTask'"
              class="chat__header-context-menu-icon"
            />
            <Icon
              v-else-if="option.iconName"
              :name="option.iconName"
              :width="option.iconSize"
              :height="option.iconSize"
            />
            {{ option.value }}
          </Button>
        </component>
      </div>
    </div>

    <ConnectionStatus
      v-if="isMobile && route.id && isWaitingConnection"
      class="chat__header-network"
    />

    <div
      v-if="state.isSearchInputEnable && !isMobile && isChatSearchAvailable"
      class="chat__header-desktop-search-row"
      :data-testid="`${props.dataTestid}-Header-SearchPanel`"
      @click.stop
      @keydown.capture="handleTopicSearchKeydown"
    >
      <MenuSearch
        ref="desktopTopicSearchRef"
        class="chat__header-search"
        :model-value="topicSearchQuery"
        :data-testid="`${props.dataTestid}-Header-SearchInput`"
        @update:model-value="handleTopicSearchInput"
      />
      <LoadingIcon
        v-if="isTopicSearchLoading && !hasTopicSearchResults"
        class="chat__header-search-loader"
        :is-loaded="false"
        :data-testid="`${props.dataTestid}-Header-SearchLoader`"
      />
      <span
        v-else-if="hasTopicSearchQuery"
        class="chat__header-search-count"
        :data-testid="`${props.dataTestid}-Header-SearchCount`"
      >
        {{ topicSearchResultLabel }}
      </span>
      <span v-else class="chat__header-search-count"></span>

      <Button
        v-if="hasMultipleTopicSearchResults"
        class="chat__header-search-nav"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :disabled="!canNavigateTopicSearchPrev"
        :data-testid="`${props.dataTestid}-Header-SearchPrev`"
        @click.stop="navigateTopicSearch(1)"
      >
        <Icon
          :name="IconNameEnum.arrowLeft"
          :style="{ transform: 'rotate(90deg)' }"
        />
      </Button>
      <Button
        v-if="hasMultipleTopicSearchResults"
        class="chat__header-search-nav"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :disabled="!canNavigateTopicSearchNext"
        :data-testid="`${props.dataTestid}-Header-SearchNext`"
        @click.stop="navigateTopicSearch(-1)"
      >
        <Icon
          :name="IconNameEnum.arrowLeft"
          :style="{ transform: 'rotate(-90deg)' }"
        />
      </Button>

      <Button
        class="chat__header-search-nav chat__header-search-close"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :data-testid="`${props.dataTestid}-Header-SearchClose`"
        @click.stop="hideSearch"
      >
        <Icon :name="IconNameEnum.crossLarge" color="var(--chat-secondary)" />
      </Button>
    </div>

    <div
      v-if="state.isSearchInputEnable && isMobile && isChatSearchAvailable"
      class="chat__header-mobile-search-row"
      :data-testid="`${props.dataTestid}-Header-MobileSearchRow`"
      @click.stop
      @keydown.capture="handleTopicSearchKeydown"
    >
      <MenuSearch
        ref="mobileTopicSearchRef"
        class="chat__header-search"
        :model-value="topicSearchQuery"
        :data-testid="`${props.dataTestid}-Header-MobileSearchInput`"
        @update:model-value="handleTopicSearchInput"
      />
      <Button
        class="chat__header-search-nav"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :data-testid="`${props.dataTestid}-Header-MobileSearchClose`"
        @click.stop="hideSearch"
      >
        <Icon :name="IconNameEnum.crossLarge" color="var(--text-secondary)" />
      </Button>
    </div>
  </header>

  <div
    v-if="state.isSearchInputEnable && isMobile && isChatSearchAvailable"
    class="chat__header-mobile-search-controls"
    :data-testid="`${props.dataTestid}-Header-MobileSearchControls`"
    @click.stop
  >
    <div class="chat__header-mobile-search-controls-content">
      <LoadingIcon
        v-if="isTopicSearchLoading && !hasTopicSearchResults"
        class="chat__header-search-loader"
        :is-loaded="false"
        :data-testid="`${props.dataTestid}-Header-MobileSearchLoader`"
      />
      <span
        v-else-if="hasTopicSearchQuery"
        class="chat__header-search-count"
        :data-testid="`${props.dataTestid}-Header-MobileSearchCount`"
      >
        {{ topicSearchResultLabel }}
      </span>
      <span v-else class="chat__header-search-count"></span>

      <div class="chat__header-mobile-search-controls__nav">
        <Button
          v-if="hasMultipleTopicSearchResults"
          class="chat__header-search-nav"
          :type="ButtonTypeEnum.ghost"
          :size="SizesEnum.little"
          :disabled="!canNavigateTopicSearchPrev"
          :data-testid="`${props.dataTestid}-Header-MobileSearchPrev`"
          @click.stop="navigateTopicSearch(1)"
          style="transform: rotate(90deg)"
        >
          <Icon :name="IconNameEnum.arrowLeft" />
        </Button>
        <Button
          v-if="hasMultipleTopicSearchResults"
          class="chat__header-search-nav"
          :type="ButtonTypeEnum.ghost"
          :size="SizesEnum.little"
          :disabled="!canNavigateTopicSearchNext"
          :data-testid="`${props.dataTestid}-Header-MobileSearchNext`"
          @click.stop="navigateTopicSearch(-1)"
          style="transform: rotate(-90deg)"
        >
          <Icon :name="IconNameEnum.arrowLeft" />
        </Button>
      </div>

      <Button
        class="chat__header-search-nav"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :data-testid="`${props.dataTestid}-Header-MobileSearchBottomClose`"
        @click.stop="hideSearch"
      >
        <Icon :name="IconNameEnum.crossLarge" color="var(--text-secondary)" />
      </Button>
    </div>
  </div>

  <MobileModal
    :open="state.openMobileInfoModal"
    title="Информация о группе"
    close-button-text="Назад"
    :class="{ 'chat__header-modal-info--active': true }"
    :data-testid="`${props.dataTestid}-Header-MobileModal`"
    @unmount-close="handleCloseMobileInfoModal"
  >
    <template #header>
      <button
        class="mobile__modal-header--button"
        @click="handleCloseMobileInfoModal"
      >
        Назад
      </button>
      <div class="chat__mobile-group-info-title">
        <h3>Информация о группе</h3>
        <span>{{ mobileInfoMembersLabel }}</span>
      </div>
      <span class="chat__mobile-group-info-header-spacer" aria-hidden="true" />
    </template>
    <MobileChatInfo
      v-if="mobileInfo"
      :model-value="mobileInfo"
      :members="mobileInfoMembers"
      :show-add-button="mobileInfoShowAddButton"
      is-menu-info
      :data-testid="props.dataTestid"
      @update:model-value="handleUpdateInformation"
      @unmount-open-chat="handleCloseMobileInfoModal"
    />
  </MobileModal>

  <MobileModal
    :open="state.openMobileUserProfileModal"
    title="Информация"
    close-button-text="Назад"
    :class="{ 'chat__header-modal-info--active': true }"
    :data-testid="`${props.dataTestid}-Header-MobileUserProfileModal`"
    @unmount-close="handleCloseMobileUserProfileModal"
  >
    <UserInfoPanel
      :user="currentTopic?.user"
      :topic="currentTopic"
      :open="state.openMobileUserProfileModal"
      :data-testid="`${props.dataTestid}-Header-UserInfoPanel`"
      @close="handleCloseMobileUserProfileModal"
    />
  </MobileModal>

  <ConfirmModal
    :open="state.openActionModal"
    :title="actionModalTitle"
    :description="actionModalDescription"
    @unmount-close="handleCloseActionModal"
    @unmount-confirm="handleConfirmActionModal"
  />

  <ConfirmModal
    :open="state.openClearHistoryModal"
    title="Очистить историю"
    description="Вы уверены, что хотите удалить все сообщения в чате?"
    @unmount-close="handleCloseClearHistoryModal"
    @unmount-confirm="handleConfirmClearHistory"
  />
</template>

<script lang="ts" setup>
import PinnedMessagesHeader from '../Messages/PinnedMessagesHeader.vue';
import {
  pinnedMessagesViewTopicId,
  closePinnedMessagesView
} from '../../services/pinned-messages-view';
import { isTauri } from '@tauri-apps/api/core';
import {
  useManagerInquiries,
  loadInquiry,
  clientUser,
  clientPlatform,
  isClientTopic
} from '../../composables/useManagerInquiries';
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  type ComponentPublicInstance,
  watch
} from 'vue';
import { useResizeState } from '../../composables/useResizeState';
import ConnectionStatus from '../UI/ConnectionStatus.vue';
import { useDelayedConnectionStatus } from '../../composables/useDelayedConnectionStatus';
import {
  getHasBrowserNetwork,
  getHasWebsocketConnection
} from '../../services/useChat';
import { MAX_W_MD } from '../../utils/constants';
import UserProfile from '../UserProfile/UserProfile.vue';
import GroupProfile from '../GroupProfile/GroupProfile.vue';
import FavoriteTopicProfile from '../FavoriteTopicProfile.vue';
import BotAvatar from '../UI/BotAvatar.vue';
import MobileModal from '../UI/MobileModal.vue';
import {
  Button,
  Icon,
  IconNameEnum,
  ButtonTypeEnum,
  SizesEnum,
  Tooltip
} from '@pksep/yui';

import type {
  IHeaderProps,
  IHeaderEmits,
  IUser
} from '../interfaces/interfaces';
import AiAvatar from '../AI/AiAvatar.vue';
import CreateTaskIcon from '../AI/CreateTaskIcon.vue';
import MenuSearch from '../UI/MenuSearch.vue';
import { useAiAssistant } from '../../composables/useAiAssistant';
import { useAiConversationInfo } from '../../composables/useAiConversationInfo';
import {
  useMenuInfo,
  type IMenuInfoInformation
} from '../../composables/useMenuInfo';
import {
  navigateBackFromChat,
  navigateToAI,
  navigateToDialogsList,
  navigateToGroupsList,
  useUrlWatcher
} from '../../composables/navigation';
import { RouteTypes } from '../../composables/navigation/useUrlRouting';
import {
  clearSelectedMessages,
  isMessageSelectionModeForTopic
} from '../../composables/useSelectedMessages';
import {
  deleteTopic,
  getTopicTypingUsers,
  toggleMuteTopic,
  togglePinTopic,
  useTopics
} from '../../composables/useTopics';
import {
  currentGroup,
  deleteGroup,
  getGroupById,
  quitGroup
} from '../../composables/useGroup';
import ConfirmModal from '../UI/ConfirmModal.vue';
import { deleteClientChat } from '../../composables/useClientChatDeletion';
import { showErrorNotification } from '../../composables/useNotifications';
import { TopicType } from '../../services/useChatSDK/types';
import CallIcon from '../CallModal/UI/CallIcon.vue';
import SearchIcon from '../UI/SearchIcon.vue';
import HeaderContextSearchIcon from '../UI/HeaderContextSearchIcon.vue';
import MessageIcon from '../UI/MessageIcon.vue';
import MuteIcon from '../UI/MuteIcon.vue';
import UnmuteIcon from '../UI/UnmuteIcon.vue';
import PinIcon from '../UI/PinIcon.vue';
import UnpinIcon from '../UI/UnpinIcon.vue';
import LoadingIcon from '../UI/LoadingIcon.vue';
import TypingIndicator from '../UI/TypingIndicator.vue';
import ContextMenu from '../ContactList/ContextMenu.vue';
import TopicFolderContextMenu from '../ContactList/TopicFolderContextMenu.vue';
import {
  activeCallParticipantCount,
  activeCallTopicId,
  activeCallUser,
  activeCallFormattedTime,
  isAnyCallDialing,
  isAnyCallModalVisible,
  isCallActive,
  requestCallPresentation,
  invitedGroupCallInfo,
  pendingGroupCallInfo
} from '../../services/useCallState';
import LeaveIcon from '../CallModal/UI/LeaveIcon.vue';
import {
  desktopCallWindowOpening,
  desktopCallWindowReady,
  beginDesktopCallPreparation
} from '../../services/desktop-call-presentation';
import { getTopicActivityLabel } from '../../composables/useTopicActivity';
import { useUserInfoModal } from '../../composables/useUserInfoModal';
import { useContextMenu } from '../../composables/useContextMenu';
import {
  navigateToSearchResult,
  searchMessages,
  setMobileTopicSearchActive,
  type IMessageSearchResult
} from '../../composables/useMessageSearch';
import {
  clearAiMessageSearchResult,
  navigateToAiMessageSearchResult
} from '../../composables/useAiMessageSearch';
import {
  getDeletedAccountDisplayName,
  isBotTopic,
  isDeletedBotUser
} from '../../utils/bot';
import { isFavoriteTopic } from '../../utils/favorite-topic';
import { isCallTopic } from '../../utils/call-topic';
import {
  localPbxPreview,
  localPbxPreviewTopic,
  previewCallPhone
} from '../Calls/pbx-local-preview';
import { useChatAccess } from '../../composables/useChatAccess';
import { getExternalCallForTopic } from '../../services/useExternalCalls';
import { useCallBot } from '../../services/useCallBot';
import {
  getCallMaterialActivity,
  ensureCallSummaryEvents
} from '../../services/useCallSummaries';

const MobileChatInfo = defineAsyncComponent(
  () => import('./MobileChatInfo.vue')
);
const UserInfoPanel = defineAsyncComponent(
  () => import('../UserInfoPanel.vue')
);

const {
  activeTitle: aiAssistantTitle,
  activeView: aiAssistantView,
  activeSessionId: aiAssistantSessionId,
  activeSession: aiAssistantSession,
  activeTask: aiAssistantTask,
  isActiveTaskSession: isAiTaskSession,
  startNewSession: startNewAiSession,
  startNewTask: startNewAiTask,
  toggleTask: toggleAiTask,
  deleteTask: deleteAiTask,
  deleteSession: deleteAiAssistantSession
} = useAiAssistant();

const { open: openAiInfo } = useAiConversationInfo();

function preloadAiInfo(): void {
  void import('../AI/AiConversationInfoPanel.vue').catch((): void => {});
}

const { getSelectedTopic } = useTopics();
const { openUserInfo, openClientInfo, openCallContactInfo, canOpenUserInfo } =
  useUserInfoModal();
const { isOpen, position, openActivePopover, closeActivePopover } =
  useContextMenu();

const showCallModal = (): void => {
  requestCallPresentation();
};

const joinInviteGroupCall = async (options?: { signal?: AbortSignal }) => {
  const { joinInviteGroupCall } = await import('../../services/useCalls');

  return joinInviteGroupCall(options);
};

const joinGroupCall = async (
  topicId?: string,
  options?: { signal?: AbortSignal }
) => {
  const { joinGroupCall } = await import('../../services/useCalls');

  return joinGroupCall(topicId, options);
};

const props = withDefaults(defineProps<IHeaderProps>(), {
  dataTestid: 'Header'
});

defineOptions({
  inheritAttrs: false
});

const emits = defineEmits<IHeaderEmits>();
const currentRoute = useUrlWatcher();
const route = computed(() => props.displayRoute || currentRoute.value);
const isPinnedListOpen = computed(
  () => !!route.value.id && pinnedMessagesViewTopicId.value === route.value.id
);
const aiAssistantTitleRef = ref<HTMLElement | null>(null);
const isAiAssistantTitleOverflowing = ref(false);
let aiAssistantTitleResizeObserver: ResizeObserver | null = null;

/** Показывает подсказку только когда заголовок действительно обрезан доступной шириной. */
const updateAiAssistantTitleOverflow = (): void => {
  const element = aiAssistantTitleRef.value;
  const text = element?.querySelector<HTMLElement>('.user-profile__title-text');
  isAiAssistantTitleOverflowing.value = Boolean(
    element &&
      element.clientWidth > 0 &&
      (element.scrollWidth > element.clientWidth + 1 ||
        (text && text.scrollWidth > text.clientWidth + 1))
  );
};

watch(
  aiAssistantTitleRef,
  element => {
    aiAssistantTitleResizeObserver?.disconnect();
    aiAssistantTitleResizeObserver = null;

    if (element && typeof ResizeObserver !== 'undefined') {
      aiAssistantTitleResizeObserver = new ResizeObserver(
        updateAiAssistantTitleOverflow
      );
      aiAssistantTitleResizeObserver.observe(element);
    }

    if (element) {
      void document.fonts?.ready.then(() => {
        if (aiAssistantTitleRef.value === element)
          updateAiAssistantTitleOverflow();
      });
    }

    void nextTick(updateAiAssistantTitleOverflow);
  },
  { flush: 'post' }
);

watch(aiAssistantTitle, () => void nextTick(updateAiAssistantTitleOverflow), {
  flush: 'post'
});

const state = reactive({
  loader: false,
  openMobileInfoModal: false,
  openMobileUserProfileModal: false,
  isSearchInputEnable: false,
  openActionModal: false,
  openClearHistoryModal: false,
  calledUser: null,
  roomId: null
});

const currentTopic = computed(() =>
  route.value.id ? getSelectedTopic(route.value.id) : undefined
);

const { byTopic: clientInquiries, inquiries } = useManagerInquiries();
const clientInquiry = computed(() =>
  clientInquiries.value.get(currentTopic.value?.id || '')
);
const isExternalInquiry = computed(() => isClientTopic(currentTopic.value));
const deletingClientChat = ref(false);
const isFavoriteDialogTopic = computed(
  () =>
    route.value.type === RouteTypes.FAVORITES ||
    isFavoriteTopic(currentTopic.value)
);
const isBotDialogTopic = computed(
  () =>
    route.value.type === RouteTypes.DIALOGS && isBotTopic(currentTopic.value)
);
const isDeletedAccountDialogTopic = computed(
  () =>
    currentTopic.value?.type === TopicType.DM &&
    isDeletedBotUser(currentTopic.value.user)
);
const headerDmUser = computed<IUser | undefined>(() => {
  const topic = currentTopic.value;
  const user = topic?.user;

  if (!user || !isDeletedBotUser(user)) {
    return user;
  }

  return {
    ...user,
    initials: getDeletedAccountDisplayName(
      user.initials || topic.name || user.nickname
    )
  };
});
const isCallTopicRoute = computed(
  () => route.value.type === RouteTypes.CALL || isCallTopic(currentTopic.value)
);
const { access: previewChatAccess } = useChatAccess();
const isPreviewCallHeader = computed(
  () =>
    localPbxPreview &&
    previewChatAccess.value.client &&
    route.value.type === RouteTypes.CALL &&
    route.value.id === localPbxPreviewTopic
);
const { selectedCall } = useCallBot();
const displayedCall = computed(() =>
  selectedCall.value?.topicId === route.value.id ? selectedCall.value : null
);
const callSourceTopic = computed(() => {
  const id = displayedCall.value?.sourceTopicId;
  return id ? getSelectedTopic(id) : undefined;
});
const externalCall = computed(() =>
  getExternalCallForTopic(route.value.id || '', currentTopic.value)
);
const callClientInquiry = computed(() => {
  if (!previewChatAccess.value.client) return undefined;
  const id = externalCall.value?.inquiryId;
  if (id) return inquiries.value.find(inquiry => inquiry.id === id);
  const sourceId = displayedCall.value?.sourceTopicId;
  return sourceId ? clientInquiries.value.get(sourceId) : undefined;
});
let pendingCallInquiry: { id: string; load: Promise<unknown> } | undefined;
function ensureCallInquiry() {
  const id = externalCall.value?.inquiryId;
  if (!id || callClientInquiry.value || !previewChatAccess.value.client) return;
  if (pendingCallInquiry?.id === id) return pendingCallInquiry.load;
  const load = loadInquiry(id)
    .catch(() => undefined)
    .finally(() => {
      if (pendingCallInquiry?.load === load) pendingCallInquiry = undefined;
    });
  pendingCallInquiry = { id, load };
  return load;
}
watch(
  [() => externalCall.value?.inquiryId, () => previewChatAccess.value.client],
  () => {
    void ensureCallInquiry();
  },
  { immediate: true }
);

const callContactUser = computed<IUser | undefined>(() => {
  if (callClientInquiry.value) return clientUser(callClientInquiry.value);
  if (
    !externalCall.value &&
    !isPreviewCallHeader.value &&
    callSourceTopic.value?.user
  )
    return callSourceTopic.value.user;
  const name = isPreviewCallHeader.value
    ? 'Тестовый клиент'
    : externalCall.value
      ? externalCall.value.number || 'Скрытый номер'
      : displayedCall.value?.displayName;
  if (!name) return undefined;
  return {
    id: '',
    initials: name,
    nickname: '',
    avatarUrl: displayedCall.value?.avatarUrl ?? null,
    isExternal: true,
    lastOnline: null,
    deletedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0)
  };
});

const callContactDescription = computed(() => {
  if (callTopicTypingLabel.value) return undefined;
  if (callClientInquiry.value) return clientPlatform(callClientInquiry.value);
  if (isPreviewCallHeader.value) return previewCallPhone;
  if (externalCall.value)
    return externalCall.value.direction === 1
      ? 'Входящий звонок'
      : 'Исходящий звонок';
  return callSourceTopic.value?.user ? undefined : displayedCall.value?.title;
});

async function openSelectedCallContact() {
  const topicId = route.value.id;
  await ensureCallInquiry();
  const user = callContactUser.value;
  if (route.value.id !== topicId || !user) return;
  if (callClientInquiry.value) {
    openClientInfo(callClientInquiry.value, externalCall.value?.number);
  } else if (externalCall.value || isPreviewCallHeader.value) {
    const phone = isPreviewCallHeader.value
      ? previewCallPhone
      : externalCall.value?.number;
    openCallContactInfo(
      user,
      phone === user.initials ? '' : phone || '',
      phone,
      true
    );
  } else if (callSourceTopic.value?.user) {
    openUserInfo(callSourceTopic.value.user, callSourceTopic.value);
  } else {
    openCallContactInfo(user, callContactDescription.value || '');
  }
}
const canOrganizeHeaderTopic = computed(
  () =>
    !!currentTopic.value &&
    route.value.type !== RouteTypes.AI &&
    !isFavoriteDialogTopic.value &&
    !isCallTopicRoute.value
);
const currentRouteGroup = computed(() => {
  if (currentTopic.value?.type !== TopicType.Group) {
    return null;
  }

  if (currentGroup.value?.id !== currentTopic.value.id) {
    return null;
  }

  return currentGroup.value;
});
const mobileInfo = computed<IMenuInfoInformation | null>(() => {
  const topic = currentRouteGroup.value || currentTopic.value;

  if (!topic || topic.type !== TopicType.Group) {
    return null;
  }

  return {
    id: topic.id,
    name: topic.group?.title || topic.name,
    groupId: topic.group?.id || topic.id,
    topicId: topic.id,
    avatarUrl: topic.group?.avatarUrl || topic.avatarUrl || undefined,
    date: topic.group?.createdAt ? new Date(topic.group.createdAt) : undefined
  };
});
const mobileInfoMembers = computed<IUser[]>(() => {
  const topic = currentRouteGroup.value || currentTopic.value;
  return (topic?.members || []).filter(
    (member): member is IUser => Boolean(member) && !isDeletedBotUser(member)
  );
});
const mobileInfoShowAddButton = computed(
  () => !!(currentRouteGroup.value?.isAdmin ?? currentTopic.value?.isAdmin)
);
const getParticipantForm = (count: number): string => {
  const lastTwoDigits = Math.abs(count) % 100;
  const lastDigit = Math.abs(count) % 10;

  if (lastTwoDigits >= 11 && lastTwoDigits <= 19) {
    return 'участников';
  }

  if (lastDigit === 1) {
    return 'участник';
  }

  if (lastDigit >= 2 && lastDigit <= 4) {
    return 'участника';
  }

  return 'участников';
};
const mobileInfoMembersLabel = computed(() => {
  const count = mobileInfoMembers.value.length;
  return `${count} ${getParticipantForm(count)}`;
});
const actionModalTitle = computed(() =>
  isExternalInquiry.value
    ? 'Удаление чата'
    : route.value.type === RouteTypes.AI && isAiTaskSession.value
      ? 'Удаление задачи'
      : route.value.type === RouteTypes.DIALOGS ||
          route.value.type === RouteTypes.AI
        ? 'Удаление чата'
        : currentRouteGroup.value?.isAdmin
          ? 'Удаление канала'
          : 'Выход из группы'
);

const actionModalDescription = computed(() =>
  isExternalInquiry.value
    ? 'Удалить чат из списка у всех менеджеров? Переписка сохранится. При новом сообщении клиента чат вернётся со всей историей.'
    : route.value.type === RouteTypes.AI
      ? isAiTaskSession.value
        ? 'Вы действительно хотите удалить задачу?'
        : 'Вы действительно хотите удалить чат?'
      : route.value.type === RouteTypes.DIALOGS
        ? 'Вы уверены, что хотите удалить чат?'
        : currentRouteGroup.value?.isAdmin
          ? 'Вы уверены, что хотите удалить канал?'
          : 'Вы уверены, что хотите покинуть группу?'
);
const currentTypingUsers = computed(() =>
  route.value?.id ? getTopicTypingUsers(route.value.id) : []
);
const headerTypingLabel = computed(() =>
  getTopicActivityLabel(currentTopic.value, currentTypingUsers.value)
);
const callTopicTypingLabel = computed(() =>
  isCallTopicRoute.value
    ? getCallMaterialActivity(route.value.id) || headerTypingLabel.value
    : ''
);
const activeCallTopic = computed(() =>
  activeCallTopicId.value ? getSelectedTopic(activeCallTopicId.value) : null
);
const { handleUpdateInformation } = useMenuInfo();
const { state: isMobile } = useResizeState(MAX_W_MD);
const isWaitingConnection = useDelayedConnectionStatus(
  () => !getHasBrowserNetwork() || !getHasWebsocketConnection()
);
const currentPendingCall = computed(
  () => pendingGroupCallInfo.value?.[route.value.id || ''] || null
);
const currentInvitedCall = computed(() => invitedGroupCallInfo.value || null);
const activeCallTopicEntry = computed(() =>
  activeCallTopicId.value
    ? pendingGroupCallInfo.value?.[activeCallTopicId.value] || null
    : null
);
const currentHeaderCallEntry = computed(
  () => currentPendingCall.value || activeCallTopicEntry.value || null
);
const hasPendingCallForCurrentTopic = computed(
  () => !!currentPendingCall.value
);
const showHeaderCallAction = computed(() => {
  return (
    (route.value.type === RouteTypes.DIALOGS ||
      route.value.type === RouteTypes.GROUP) &&
    !isBotDialogTopic.value &&
    !isDeletedAccountDialogTopic.value &&
    !isFavoriteDialogTopic.value &&
    !isCallTopicRoute.value &&
    !isCallActive.value &&
    !hasPendingCallForCurrentTopic.value
  );
});
const hasInvitedCall = computed(
  () => !!currentInvitedCall.value?.isJoinAvailable
);
const showHeaderCallBanner = computed(
  () =>
    (isCallActive.value &&
      (isTauri() ||
        !isAnyCallModalVisible.value ||
        (!route.value.id && route.value.type !== RouteTypes.AI))) ||
    !!currentHeaderCallEntry.value ||
    hasInvitedCall.value
);
const isHeaderCallJoining = ref(false);
let headerCallRequestId = 0;
const isDesktopHeaderCallPending = computed(
  () =>
    isTauri() &&
    (isHeaderCallJoining.value ||
      desktopCallWindowOpening.value ||
      (isCallActive.value && !desktopCallWindowReady.value))
);
const currentTime = ref(Date.now());
let headerCallTimerInterval: ReturnType<typeof setInterval> | null = null;
let topicSearchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let topicSearchRequestToken = 0;
type SearchComponentRef = ComponentPublicInstance | Element | null;

const topicSearchQuery = ref('');
const topicSearchResults = ref<IMessageSearchResult[]>([]);
const aiSearchMessageIds = ref<string[]>([]);
const topicSearchTotal = ref(0);
const topicSearchActiveIndex = ref(0);
const desktopTopicSearchRef = ref<SearchComponentRef>(null);
const mobileTopicSearchRef = ref<SearchComponentRef>(null);
const headerRef = ref<HTMLElement | null>(null);

const isTopicSearchLoading = ref(false);
const hasTopicSearchQuery = computed(
  () => normalizeTopicSearchQuery(topicSearchQuery.value).length > 0
);
const isTopicSearchAvailable = computed(
  () =>
    route.value.type === RouteTypes.DIALOGS ||
    route.value.type === RouteTypes.GROUP ||
    route.value.type === RouteTypes.CALL ||
    route.value.type === RouteTypes.FAVORITES
);
const isAiSearchAvailable = computed(
  () => route.value.type === RouteTypes.AI && !!aiAssistantSession.value
);
const isChatSearchAvailable = computed(
  () => isTopicSearchAvailable.value || isAiSearchAvailable.value
);
const topicSearchResultsCount = computed(() =>
  route.value.type === RouteTypes.AI
    ? aiSearchMessageIds.value.length
    : topicSearchResults.value.length
);
const hasTopicSearchResults = computed(() => topicSearchResultsCount.value > 0);
const hasMultipleTopicSearchResults = computed(
  () => topicSearchResultsCount.value > 1
);
const canNavigateTopicSearchPrev = computed(
  () => hasMultipleTopicSearchResults.value
);
const canNavigateTopicSearchNext = computed(
  () => hasMultipleTopicSearchResults.value
);
const topicSearchResultLabel = computed(() => {
  if (isTopicSearchLoading.value && !hasTopicSearchResults.value) {
    return 'Поиск...';
  }

  if (!hasTopicSearchResults.value) {
    return '0 из 0';
  }

  return `${topicSearchActiveIndex.value + 1} из ${topicSearchTotal.value || topicSearchResultsCount.value}`;
});

watch(
  [
    () => state.isSearchInputEnable,
    () => isMobile.value,
    () => isChatSearchAvailable.value
  ],
  ([isSearchInputEnable, isMobileView, isSearchAvailable]) => {
    setMobileTopicSearchActive(
      isSearchInputEnable && isMobileView && isSearchAvailable
    );
  },
  { immediate: true }
);

const formatElapsedCallTime = (durationMs: number): string => {
  const elapsedSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;

  if (hours > 0) {
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
};

const headerCallTimeLabel = computed(() => {
  if (isCallActive.value && !isAnyCallDialing.value) {
    return activeCallFormattedTime.value;
  }

  const entry = currentHeaderCallEntry.value;
  if (!entry) {
    return '';
  }

  const elapsedDurationMs = entry.elapsedDurationMs ?? 0;
  const startTime = entry.startTime;

  if (typeof startTime === 'number' && Number.isFinite(startTime)) {
    return formatElapsedCallTime(
      elapsedDurationMs + Math.max(0, currentTime.value - startTime)
    );
  }

  if (elapsedDurationMs > 0) {
    return formatElapsedCallTime(elapsedDurationMs);
  }

  return '';
});

const showHeaderCallTime = computed(() => !!headerCallTimeLabel.value);

const isActiveDirectCallLabel = computed(
  () =>
    isCallActive.value &&
    activeCallTopic.value?.type === TopicType.DM &&
    activeCallParticipantCount.value > 0 &&
    activeCallParticipantCount.value <= 2
);
const lastDirectCallLabel = ref('');
watch(
  [isCallActive, activeCallTopic, activeCallUser, activeCallParticipantCount],
  ([active, topic, user, count]) => {
    if (!active || topic?.type === TopicType.Group || count > 2) {
      lastDirectCallLabel.value = '';
    } else if (topic?.type === TopicType.DM) {
      lastDirectCallLabel.value =
        user?.initials || topic.user?.initials || lastDirectCallLabel.value;
    }
  },
  { immediate: true, flush: 'sync' }
);

const headerCallLabel = computed(() => {
  if (hasInvitedCall.value && !isCallActive.value) {
    return 'Присоединяйтесь к звонку';
  }

  if (hasPendingCallForCurrentTopic.value && !isCallActive.value) {
    return 'Присоединяйтесь к звонку';
  }

  return 'Групповой звонок';
});

const resolvedHeaderCallLabel = computed(() => {
  if (isTauri() && isCallActive.value && lastDirectCallLabel.value)
    return lastDirectCallLabel.value;

  if (isActiveDirectCallLabel.value) {
    return (
      activeCallUser.value?.initials ||
      activeCallTopic.value?.user?.initials ||
      'Групповой звонок'
    );
  }

  if (isCallActive.value) {
    if (activeCallTopic.value?.type === TopicType.Group) {
      return activeCallTopic.value?.name || headerCallLabel.value;
    }

    if (activeCallTopic.value?.type === TopicType.DM) {
      return activeCallTopic.value?.user?.initials || headerCallLabel.value;
    }
  }

  return headerCallLabel.value;
});

const focusTopicSearchInput = (): void => {
  const searchRef = isMobile.value
    ? mobileTopicSearchRef.value
    : desktopTopicSearchRef.value;
  const searchElement =
    searchRef instanceof Element ? searchRef : searchRef?.$el;
  const input = searchElement?.querySelector?.('input');

  input?.focus?.({ preventScroll: true });
};

const preserveMobileMessagePosition = (update: () => void): void => {
  const container = headerRef.value?.closest('.chat-container');
  const messageList = isMobile.value
    ? Array.from(
        container?.querySelectorAll<HTMLElement>(
          '.chat__message-wrapper, .ai-assistant__scroll'
        ) || []
      ).find(element => element.getClientRects().length > 0)
    : null;
  const scrollTop = messageList?.scrollTop ?? 0;
  const top = messageList?.getBoundingClientRect().top ?? 0;

  update();

  if (messageList) {
    void nextTick().then(() => {
      messageList.scrollTop =
        scrollTop + messageList.getBoundingClientRect().top - top;
    });
  }
};

const showSearch = (): void => {
  preserveMobileMessagePosition(() => {
    state.isSearchInputEnable = true;
    setMobileTopicSearchActive(isMobile.value && isChatSearchAvailable.value);
  });
  void nextTick().then(focusTopicSearchInput);
};

function normalizeTopicSearchQuery(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const resetTopicSearch = (): void => {
  topicSearchRequestToken++;
  topicSearchQuery.value = '';
  topicSearchResults.value = [];
  aiSearchMessageIds.value = [];
  topicSearchTotal.value = 0;
  topicSearchActiveIndex.value = 0;
  isTopicSearchLoading.value = false;
  clearAiMessageSearchResult();

  if (topicSearchDebounceTimer) {
    clearTimeout(topicSearchDebounceTimer);
    topicSearchDebounceTimer = null;
  }
};

const hideSearch = (): void => {
  preserveMobileMessagePosition(() => {
    state.isSearchInputEnable = false;
    setMobileTopicSearchActive(false);
    resetTopicSearch();
  });
};

const navigateTopicSearchResult = (index: number): void => {
  if (route.value.type === RouteTypes.AI) {
    const messageId = aiSearchMessageIds.value[index];
    const sessionId = aiAssistantSession.value?.id;

    if (!messageId || !sessionId) return;

    topicSearchActiveIndex.value = index;
    navigateToAiMessageSearchResult(sessionId, messageId);
    return;
  }

  const result = topicSearchResults.value[index];

  if (!result) {
    return;
  }

  topicSearchActiveIndex.value = index;
  navigateToSearchResult(result);
};

const runTopicSearch = async (): Promise<void> => {
  const query = normalizeTopicSearchQuery(topicSearchQuery.value);
  const requestToken = ++topicSearchRequestToken;

  if (route.value.type === RouteTypes.AI) {
    const session = aiAssistantSession.value;

    if (!query || !session) {
      aiSearchMessageIds.value = [];
      topicSearchTotal.value = 0;
      topicSearchActiveIndex.value = 0;
      isTopicSearchLoading.value = false;
      clearAiMessageSearchResult();
      return;
    }

    const normalizedQuery = query.toLocaleLowerCase('ru-RU');
    const resultIds = session.messages
      .filter(message =>
        normalizeTopicSearchQuery(
          `${message.text} ${message.replyTo?.content || ''}`
        )
          .toLocaleLowerCase('ru-RU')
          .includes(normalizedQuery)
      )
      .map(message => message.id)
      .reverse();

    aiSearchMessageIds.value = resultIds;
    topicSearchResults.value = [];
    topicSearchTotal.value = resultIds.length;
    topicSearchActiveIndex.value = 0;
    isTopicSearchLoading.value = false;

    if (resultIds.length) navigateTopicSearchResult(0);
    else clearAiMessageSearchResult();
    return;
  }

  const topicId = route.value.id;

  if (!query || !topicId) {
    topicSearchResults.value = [];
    aiSearchMessageIds.value = [];
    topicSearchTotal.value = 0;
    topicSearchActiveIndex.value = 0;
    isTopicSearchLoading.value = false;
    return;
  }

  isTopicSearchLoading.value = true;

  const { results, total } = await searchMessages(query, {
    topicId,
    limit: 200,
    onLocalResults: ({ results: localResults, total: localTotal }) => {
      if (requestToken !== topicSearchRequestToken) return;
      topicSearchResults.value = localResults;
      topicSearchTotal.value = localTotal;
      topicSearchActiveIndex.value = 0;
      navigateTopicSearchResult(0);
    }
  });

  if (requestToken !== topicSearchRequestToken) {
    return;
  }

  const selectedResultId =
    topicSearchResults.value[topicSearchActiveIndex.value]?.id;
  const selectedIndex = results.findIndex(
    result => result.id === selectedResultId
  );
  topicSearchResults.value = results;
  topicSearchTotal.value = total;
  topicSearchActiveIndex.value = Math.max(0, selectedIndex);
  isTopicSearchLoading.value = false;

  if (results.length && selectedIndex < 0) {
    navigateTopicSearchResult(0);
  }
};

const handleTopicSearchInput = (value: string): void => {
  topicSearchRequestToken++;
  topicSearchQuery.value = value;
  topicSearchResults.value = [];
  aiSearchMessageIds.value = [];
  topicSearchTotal.value = 0;
  topicSearchActiveIndex.value = 0;
  isTopicSearchLoading.value = false;

  if (topicSearchDebounceTimer) {
    clearTimeout(topicSearchDebounceTimer);
  }

  if (!normalizeTopicSearchQuery(value)) {
    topicSearchResults.value = [];
    aiSearchMessageIds.value = [];
    topicSearchTotal.value = 0;
    topicSearchActiveIndex.value = 0;
    isTopicSearchLoading.value = false;
    clearAiMessageSearchResult();
    return;
  }

  topicSearchDebounceTimer = setTimeout(() => {
    void runTopicSearch();
  }, 300);
};

const navigateTopicSearch = (direction: -1 | 1): void => {
  const resultsCount = topicSearchResultsCount.value;

  if (!resultsCount) {
    return;
  }

  const nextIndex =
    (topicSearchActiveIndex.value + direction + resultsCount) % resultsCount;

  navigateTopicSearchResult(nextIndex);
};

const handleTopicSearchKeydown = (event: KeyboardEvent): void => {
  if (event.key !== 'Enter') {
    return;
  }

  if (!hasTopicSearchResults.value) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  navigateTopicSearch(event.shiftKey ? -1 : 1);
};

const handleCall = async () => {
  nextTick();

  if (currentTopic.value?.type === TopicType.Group) {
    const { startLiveKitGroupCall } = await import('../../services/useLiveKit');

    await startLiveKitGroupCall(route.value.id);
    return;
  }

  if (currentTopic.value?.type === TopicType.DM) {
    state.calledUser = currentTopic.value.user;
  }

  if (!state.calledUser) return;
  const { startLiveKitCall } = await import('../../services/useLiveKit');

  await startLiveKitCall(state.calledUser, route.value.id);
};

const handleHeaderCallClick = async () => {
  if (isDesktopHeaderCallPending.value) return;
  const desktop = isTauri();
  const preparation =
    desktop && !isCallActive.value ? beginDesktopCallPreparation() : null;
  const requestId = ++headerCallRequestId;
  const clearJoining = () => {
    if (desktop && requestId === headerCallRequestId)
      isHeaderCallJoining.value = false;
  };
  preparation?.signal.addEventListener('abort', clearJoining, { once: true });
  if (desktop) isHeaderCallJoining.value = true;
  try {
    if (hasInvitedCall.value && !isCallActive.value) {
      const didJoin = await joinInviteGroupCall({
        signal: preparation?.signal
      });

      if (!didJoin && !preparation?.signal.aborted) {
        await handleCall();
      }

      return;
    }

    if (currentHeaderCallEntry.value && !isCallActive.value) {
      const didJoin = await joinGroupCall(route.value.id, {
        signal: preparation?.signal
      });

      if (!didJoin && !preparation?.signal.aborted) {
        await handleCall();
      }

      return;
    }

    showCallModal();
  } finally {
    preparation?.signal.removeEventListener('abort', clearJoining);
    preparation?.finish();
    clearJoining();
  }
};

const handleCloseMobileInfoModal = (): void => {
  state.openMobileInfoModal = false;
};

const handleCloseMobileUserProfileModal = (): void => {
  state.openMobileUserProfileModal = false;
};

const handleUserProfileClick = (): void => {
  if (currentTopic.value?.type !== TopicType.DM || !currentTopic.value?.user) {
    return;
  }

  openUserInfo(currentTopic.value.user, currentTopic.value);
};

const handleClickHeader = async (): Promise<void> => {
  if (clientInquiry.value) {
    openClientInfo(clientInquiry.value);
    return;
  }
  if (isExternalInquiry.value) return;
  if (
    route.value.type === RouteTypes.AI ||
    isFavoriteDialogTopic.value ||
    isCallTopicRoute.value
  ) {
    return;
  }

  if (route.value.type === RouteTypes.DIALOGS) {
    handleUserProfileClick();
    return;
  }

  if (isMobile.value) {
    state.openMobileInfoModal = true;
    emits('unmount-click');
    return;
  }

  state.isSearchInputEnable = false;
  emits('unmount-click');
};

const getHeaderContextMenuOptions = computed(() => {
  const options: Array<{
    value: string;
    function: () => void;
    style?: string;
    iconName?: IconNameEnum;
    iconSize?: number;
    customIcon?:
      | 'search'
      | 'notificationOn'
      | 'notificationOff'
      | 'createChat'
      | 'createTask';
  }> = [];

  if (isFavoriteDialogTopic.value) {
    if (isMobile.value && isTopicSearchAvailable.value) {
      options.push({
        value: 'Поиск в чате',
        function: showSearch,
        customIcon: 'search'
      });
    }

    options.push({
      value: 'Очистить историю',
      function: handleOpenClearHistoryModal,
      style: 'color: var(--error-color)',
      iconName: IconNameEnum.deleteSmall
    });

    return options;
  }

  if (route.value && route.value.type !== RouteTypes.AI) {
    if (isMobile.value && isTopicSearchAvailable.value) {
      options.push({
        value: 'Поиск в чате',
        function: showSearch,
        customIcon: 'search'
      });
    }

    if (isCallTopicRoute.value) {
      return options;
    }

    if (route.value.type === RouteTypes.DIALOGS && isBotDialogTopic.value) {
      options.push({
        value: 'Информация о боте',
        function: handleUserProfileClick,
        iconName: IconNameEnum.info
      });
    }

    if (!isFavoriteDialogTopic.value) {
      options.push({
        value: currentTopic.value?.info?.isMute
          ? 'Вкл. уведомления'
          : 'Выкл. уведомления',
        function: () => {
          toggleMuteTopic(currentTopic.value);
        },
        style: currentTopic.value?.info?.isMute
          ? undefined
          : 'color: var(--error-color)',
        customIcon: currentTopic.value?.info?.isMute
          ? 'notificationOn'
          : 'notificationOff'
      });
    }

    if (isExternalInquiry.value) {
      options.push({
        value: 'Удалить чат',
        function: handleOpenActionModal,
        style: 'color: var(--error-color)',
        iconName: IconNameEnum.deleteSmall
      });

      return options;
    }

    if (route.value.type === RouteTypes.GROUP) {
      options.push({
        value: currentRouteGroup.value?.isAdmin
          ? 'Удалить канал'
          : 'Выйти из группы',
        function: handleOpenActionModal,
        style: 'color: var(--error-color)',
        iconName: currentRouteGroup.value?.isAdmin
          ? IconNameEnum.deleteSmall
          : IconNameEnum.logout
      });
    } else if (!isFavoriteDialogTopic.value) {
      options.push({
        value: 'Удалить чат',
        function: handleOpenActionModal,
        style: 'color: var(--error-color)',
        iconName: IconNameEnum.deleteSmall
      });
    }
  } else {
    if (!aiAssistantSessionId.value) {
      options.push(
        {
          value: 'Создать чат',
          customIcon: 'createChat',
          function: () => {
            startNewAiSession(
              aiAssistantView.value === 'agents' ? 'agent' : 'chat'
            );
            navigateToAI();
          }
        },
        {
          value: 'Создать задачу',
          customIcon: 'createTask',
          function: () => {
            startNewAiTask();
            navigateToAI();
          }
        }
      );
      return options;
    }

    const task = aiAssistantTask.value;
    if (task) {
      options.push({
        value: task.enabled ? 'Остановить' : 'Возобновить',
        iconName: task.enabled
          ? IconNameEnum.minus
          : IconNameEnum.planeRightFill,
        iconSize: 16,
        function: () => {
          void toggleAiTask(task.id).catch(error => {
            console.error('Не удалось изменить состояние задачи ИИ:', error);
          });
        }
      });
    }

    if (isMobile.value && isChatSearchAvailable.value) {
      options.push({
        value: 'Поиск в чате',
        function: showSearch,
        customIcon: 'search'
      });
    }

    if (!isAiTaskSession.value)
      options.push({
        value: 'Очистить чат',
        function: () => {
          emits('unmount-clear');
        },
        iconName: IconNameEnum.imagePaint
      });
    options.push({
      value: isAiTaskSession.value ? 'Удалить задачу' : 'Удалить чат',
      function: handleOpenActionModal,
      style: 'color: var(--error-color)',
      iconName: IconNameEnum.deleteSmall
    });
  }

  return options;
});

const handleOpenActionModal = () => {
  state.openActionModal = true;
};

const handleOpenClearHistoryModal = (): void => {
  state.openClearHistoryModal = true;
};

const handleContextMenuAction = (callback: () => void) => {
  closeActivePopover('headerMenu');
  callback();
};

const handlePinHeaderTopic = () => {
  if (currentTopic.value) void togglePinTopic(currentTopic.value);
};

const handleCloseActionModal = () => {
  state.openActionModal = false;
};

const handleCloseClearHistoryModal = (): void => {
  state.openClearHistoryModal = false;
};

const handleConfirmClearHistory = (): void => {
  state.openClearHistoryModal = false;
  emits('unmount-clear');
};

const handleConfirmActionModal = async (): Promise<void> => {
  if (isExternalInquiry.value && route.value.id) {
    if (deletingClientChat.value) return;

    deletingClientChat.value = true;
    const topicId = route.value.id;

    try {
      await deleteClientChat(topicId);

      if (route.value.id === topicId) navigateToGroupsList();

      handleCloseActionModal();
    } catch {
      showErrorNotification(
        'Не удалось удалить чат клиента. Попробуйте ещё раз.'
      );
    } finally {
      deletingClientChat.value = false;
    }

    return;
  }

  if (route.value.type === RouteTypes.AI) {
    const sessionId = aiAssistantSessionId.value;
    if (aiAssistantTask.value) {
      await deleteAiTask(aiAssistantTask.value.id);
    } else if (sessionId) {
      deleteAiAssistantSession(sessionId);
      navigateToAI();
    }
  } else if (route.value.type === RouteTypes.DIALOGS) {
    deleteTopic(route.value.id);
    navigateToDialogsList();
  } else if (route.value.type === RouteTypes.GROUP && currentRouteGroup.value) {
    if (currentRouteGroup.value.isAdmin) {
      deleteGroup(currentRouteGroup.value.group.id);
    } else {
      quitGroup(currentRouteGroup.value.group.id);
    }
    navigateToGroupsList();
  }

  handleCloseActionModal();
};

const handleExit = (): void => {
  if (isMessageSelectionModeForTopic(route.value.id)) {
    clearSelectedMessages();
    return;
  }

  navigateBackFromChat(route.value);
};

watch(
  () => route.value.id,
  () => {
    closeActivePopover('headerMenu');
    state.openMobileUserProfileModal = false;
    hideSearch();

    if (route.value.type === RouteTypes.GROUP) {
      getGroupById(route.value.id);
    }
  },
  {
    immediate: true
  }
);

watch(
  () => currentTopic.value,
  topic => {
    if (route.value.type === RouteTypes.GROUP && topic?.id) {
      getGroupById(topic.id);
    }
  },
  {
    immediate: true
  }
);

onMounted(() => {
  // Заголовку нужны события записи; материалы загружают компоненты звонка.
  ensureCallSummaryEvents();
  headerCallTimerInterval = setInterval(() => {
    currentTime.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  topicSearchRequestToken++;
  setMobileTopicSearchActive(false);
  aiAssistantTitleResizeObserver?.disconnect();
  aiAssistantTitleResizeObserver = null;

  if (topicSearchDebounceTimer) {
    clearTimeout(topicSearchDebounceTimer);
    topicSearchDebounceTimer = null;
  }

  if (headerCallTimerInterval) {
    clearInterval(headerCallTimerInterval);
    headerCallTimerInterval = null;
  }

  currentGroup.value = null;
});
</script>

<style scoped>
.chat__header-ai-assistant {
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.chat__header-client-call {
  display: flex;
  border: 0;
  padding: 0;
  background: transparent;
  opacity: 0.4;
  cursor: not-allowed;
}
.chat__header-client-call :deep(svg) {
  pointer-events: none;
}
</style>
