<template>
  <ChatFoldersPanel
    v-if="isManagingAiFolders && !props.isCollapse"
    scope="ai"
    :topics="[]"
    :choices="folderChoices"
    :folders="aiFolders"
    :loading="isFoldersLoading"
    :mobile="isMobile"
    :selected-folder-id="activeAiFolderId"
    @close="closeFolderManager"
    @select-folder="selectAiFolder"
    @select-choice="handleFolderChoiceSelect"
  />
  <section
    v-else
    :class="[
      'ai-menu-panel',
      {
        'ai-menu-panel--searching': !props.isCollapse && query.trim(),
        'ai-menu-panel--with-folders': isMobile && !props.isCollapse,
        'ai-menu-panel--collapse': props.isCollapse
      }
    ]"
    data-testid="AI-MenuPanel"
  >
    <MenuSectionHeading
      network-status
      :class="[
        'ai-menu-panel__header',
        'chats-toolbar__headline',
        { 'ai-menu-panel__header--collapse': props.isCollapse }
      ]"
    >
      <h2 v-if="!props.isCollapse">
        {{ activeAiFolder?.name || 'ИИ-Ассистент' }}
      </h2>
      <WinterDecoration
        v-if="isMobile && !props.isCollapse"
        v-show="!activeAiFolder"
        variant="mobile-menu"
      />
      <Button
        v-if="isMobile && !props.isCollapse"
        class="chats-toolbar__folders-button"
        :type="ButtonTypeEnum.secondary"
        :size="SizesEnum.little"
        aria-label="Открыть папки"
        data-testid="AI-MenuPanel-FoldersButton"
        @click="openFolderManager"
      >
        <span class="chat-folder-rail__manage-icon" aria-hidden="true" />
      </Button>
      <button
        type="button"
        class="ai-menu-panel__new chats-toolbar__create-button"
        aria-label="Создать чат"
        @click="handleNewSession"
      >
        <Icon :name="IconNameEnum.plus" viewBox="0 0 24 24" />
      </button>
    </MenuSectionHeading>

    <ChatsToolbarControls v-if="isMobile && !props.isCollapse" v-model="query">
      <template #folders>
        <ChatFolderRail
          mobile
          tabs
          scope="ai"
          :folders="aiFolders"
          :topics="[]"
          :loading="isFoldersLoading"
          :selected-folder-id="activeAiFolderId"
          is-active
          :is-managing="false"
          @select="selectAiFolder"
          @manage="openFolderManager"
        >
          <template #filters>
            <ChatsToolbarFilters
              :model-value="activeTab"
              :options="sectionTabs"
              tablist-label="Разделы ИИ"
              data-testid="AI-MenuPanel"
              @update:model-value="handleTab"
            />
          </template>
        </ChatFolderRail>
      </template>
    </ChatsToolbarControls>
    <div v-else-if="!props.isCollapse" class="ai-menu-panel__search-shell">
      <MenuSearch v-model="query" class="ai-menu-panel__search" />
    </div>

    <ChatsToolbarFilters
      v-if="!isMobile && !props.isCollapse && !query.trim()"
      class="ai-menu-panel__tabs"
      :model-value="activeTab"
      :options="sectionTabs"
      tablist-label="Разделы ИИ"
      data-testid="AI-MenuPanel"
      @update:model-value="handleTab"
    />

    <div v-menu-list-press class="ai-menu-panel__list">
      <template v-if="props.isCollapse">
        <nav
          v-if="collapsedItems.length"
          class="ai-menu-panel__collapsed-list contact-list"
          aria-label="Чаты с ИИ"
        >
          <div
            v-for="(item, index) in collapsedItems"
            :key="item.id"
            :class="[
              'ai-menu-panel__collapsed-entry menu-list-row',
              { 'menu-list-row--active': isCollapsedItemActive(item) }
            ]"
          >
            <button
              type="button"
              :class="[
                'ai-menu-panel__collapsed-item',
                'contact-list__item menu-list-item',
                {
                  'ai-menu-panel__collapsed-item--active':
                    isCollapsedItemActive(item),
                  'contact-list__item--active': isCollapsedItemActive(item)
                }
              ]"
              :aria-label="getCollapsedItemLabel(item)"
              :aria-current="isCollapsedItemActive(item) ? 'page' : undefined"
              @click="handleCollapsedItemSelect(item)"
              @contextmenu="handleCollapsedItemContextMenu(item, $event)"
              @mouseenter="showCollapsedItemPreview(item, $event)"
              @mouseleave="scheduleCollapsedItemPreviewClose"
              @focus="showCollapsedItemPreview(item, $event)"
              @blur="scheduleCollapsedItemPreviewClose"
            >
              <span class="ai-menu-panel__collapsed-avatar" aria-hidden="true">
                <Icon
                  :name="IconNameEnum.chat"
                  :width="24"
                  :height="24"
                  class="ai-menu-panel__collapsed-icon"
                />
                <span
                  v-if="item.activityStatus"
                  :class="[
                    'ai-menu-panel__activity-status',
                    `ai-menu-panel__activity-status--${item.activityStatus}`
                  ]"
                ></span>
              </span>
            </button>
            <span
              v-if="index < collapsedItems.length - 1"
              class="ai-menu-panel__collapsed-divider menu-list-divider"
              aria-hidden="true"
            />
          </div>
        </nav>
      </template>

      <template v-else-if="filteredSessions.length">
        <template v-for="session in filteredSessions" :key="session.id">
          <article
            :class="[
              'ai-menu-panel__row menu-list-row',
              {
                'ai-menu-panel__row--active': isSessionActive(session.id),
                'menu-list-row--active': isSessionActive(session.id)
              }
            ]"
            @contextmenu="openActivePopover(sessionMenuId(session.id), $event)"
          >
            <button
              type="button"
              class="ai-menu-panel__row-main menu-list-item"
              :aria-current="isSessionActive(session.id) ? 'true' : undefined"
              :aria-expanded="!!isOpen[sessionMenuId(session.id)]"
              aria-haspopup="menu"
              @click="handleSelectSession(session.id)"
            >
              <span class="ai-menu-panel__row-copy">
                <strong>{{ session.title }}</strong>
                <small>{{ session.description }}</small>
              </span>
              <span class="ai-menu-panel__row-meta">
                <time>{{ session.time }}</time>
                <Tooltip
                  v-if="backgroundActivityStatusBySessionId[session.id]"
                  :hint="
                    getAiActivityStatusLabel(
                      backgroundActivityStatusBySessionId[session.id]
                    )
                  "
                  position="top-center"
                  type="black"
                  size="small"
                  :data-testid="`AI-MenuPanel-ActivityTooltip-${session.id}`"
                >
                  <span
                    :class="[
                      'ai-menu-panel__activity-status',
                      `ai-menu-panel__activity-status--${backgroundActivityStatusBySessionId[session.id]}`
                    ]"
                    :aria-label="
                      getAiActivityStatusLabel(
                        backgroundActivityStatusBySessionId[session.id]
                      )
                    "
                  ></span>
                </Tooltip>
                <div
                  v-else-if="session.pinned"
                  class="contact-list__pin"
                  aria-label="Закреплено"
                >
                  <PinIcon />
                </div>
              </span>
            </button>
          </article>

          <div class="ai-menu-panel__delimetr menu-list-divider"></div>
        </template>
      </template>

      <MenuEmptyState
        v-else
        :text="query.trim() ? 'Ничего не найдено' : 'Здесь будут чаты'"
        :hide-icon="!query.trim()"
      />
    </div>
  </section>

  <Teleport to="body">
    <TopicFolderContextMenu
      scope="ai"
      :ai-item="{ type: 'session', id: session.id }"
      v-for="session in sessions.filter(item => isOpen[sessionMenuId(item.id)])"
      :key="sessionMenuId(session.id)"
      :position="position"
      :data-testid="`AI-MenuPanel-SessionContext-${session.id}`"
      @close="() => closeActivePopover(sessionMenuId(session.id))"
    >
      <Button
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        @click.stop="handlePinSession(session.id)"
      >
        <template v-if="session.pinned">
          <UnpinIcon /> Открепить
        </template>
        <template v-else> <PinIcon /> Закрепить </template>
      </Button>
      <Button
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        @click.stop="handleClearSession(session.id)"
      >
        <Icon :name="IconNameEnum.imagePaint" />
        Очистить чат
      </Button>
      <Button
        class="red-context-button"
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        @click.stop="handleDeleteSession(session.id)"
      >
        <Icon :name="IconNameEnum.deleteSmall" />
        Удалить чат
      </Button>
    </TopicFolderContextMenu>
    <ContextMenu
      :visible="props.isCollapse && !!collapsedPreviewItem"
      :position="collapsedPreviewPosition"
      :style="collapsedPreviewStyle"
      class="ai-activity-popover ai-menu-panel__collapsed-preview"
      data-testid="AI-MenuPanel-CollapsedPreview"
      @mouseenter="cancelCollapsedItemPreviewClose"
      @mouseleave="scheduleCollapsedItemPreviewClose"
      @unmount-close="closeCollapsedItemPreview"
    >
      <AIActivityPanel
        :activities="collapsedPreviewActivities"
        aria-label="Состояние выбранного пункта ИИ"
        data-testid="AI-MenuPanel-CollapsedPreview-Activity"
        show-status
        @select="handleCollapsedPreviewSelect"
      />
    </ContextMenu>
  </Teleport>

  <ConfirmModal
    :open="!!pendingDeleteSessionId"
    title="Удаление чата"
    description="Вы действительно хотите удалить чат?"
    @unmount-close="handleCloseDeleteSessionModal"
    @unmount-confirm="handleConfirmDeleteSession"
  />
</template>

<script setup lang="ts">
import MenuSearch from '../UI/MenuSearch.vue';
import { vMenuListPress } from '../../directives/menu-list-press';
import MenuSectionHeading from '../UI/MenuSectionHeading.vue';
import WinterDecoration from '../UI/WinterDecoration.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getConfig } from '../../services/useConfig';
import { getAuthUser } from '../../composables/useAuth';
import { useChatAccess } from '../../composables/useChatAccess';
import { useChatFolders } from '../../composables/useChatFolders';
import { useResizeState } from '../../composables/useResizeState';
import { MAX_W_MD } from '../../utils/constants';
import { folderContainsAiItem } from '../../utils/ai-folder';
import type {
  AiFolderChoice,
  AiFolderItem
} from '../../services/useChatSDK/chat-folder';
import ChatFoldersPanel from '../Menu/ChatFoldersPanel.vue';
import ChatFolderRail from '../Menu/ChatFolderRail.vue';
import ChatsToolbarFilters from '../Menu/ChatsToolbarFilters.vue';
import ChatsToolbarControls from '../Menu/ChatsToolbarControls.vue';
import TopicFolderContextMenu from '../ContactList/TopicFolderContextMenu.vue';
import {
  Button,
  ButtonTypeEnum,
  Icon,
  IconNameEnum,
  SizesEnum,
  Tooltip
} from '@pksep/yui';
import { navigateToAI } from '../../composables/navigation';
import { useContextMenu } from '../../composables/useContextMenu';
import {
  type AiAssistantActivity,
  type AiAssistantActivityStatus,
  getAiActivityStatusLabel,
  type AiAssistantTab,
  useAiAssistant
} from '../../composables/useAiAssistant';
import ContextMenu from '../ContactList/ContextMenu.vue';
import MenuEmptyState from '../Menu/MenuEmptyState.vue';
import ConfirmModal from '../UI/ConfirmModal.vue';
import PinIcon from '../UI/PinIcon.vue';
import UnpinIcon from '../UI/UnpinIcon.vue';
import AIActivityPanel from './AIActivityPanel.vue';

const props = withDefaults(
  defineProps<{
    isCollapse?: boolean;
  }>(),
  {
    isCollapse: false
  }
);

interface CollapsedAiMenuItem {
  id: string;
  title: string;
  description: string;
  status: AiAssistantActivityStatus;
  statusLabel: string;
  activityStatus?: AiAssistantActivityStatus;
}

const {
  sessions,
  refreshConversationDirectory,
  refreshAgentPreviews,
  activeTab,
  hasDesktopAgentTab,
  activeSessionId,
  backgroundActivities,
  startNewSession,
  selectSession,
  setTab,
  toggleSessionPin,
  clearSession,
  deleteSession
} = useAiAssistant();

const query = ref('');
const { state: isMobile } = useResizeState(MAX_W_MD);
const {
  folders: aiFolders,
  activeFolderId: activeAiFolderId,
  activeFolder: activeAiFolder,
  isManagingFolders: isManagingAiFolders,
  isLoading: isFoldersLoading,
  loadFolders,
  selectFolder: selectAiFolder,
  openFolderManager,
  closeFolderManager
} = useChatFolders('ai');
let historyRefresh: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  void loadFolders();
  window.addEventListener('focus', refreshConversationDirectory);
  window.addEventListener('online', refreshConversationDirectory);
  historyRefresh = setInterval(() => {
    if (document.visibilityState === 'visible') void refreshConversationDirectory();
  }, 30_000);
});
watch(() => [useChatAccess().access.value.ai, activeTab.value, getAuthUser()?.id, getConfig().CHAT_API_DOMAIN], () => {
  void refreshConversationDirectory();
  void refreshAgentPreviews();
}, { immediate: true });
onBeforeUnmount(() => {
  clearInterval(historyRefresh);
  window.removeEventListener('focus', refreshConversationDirectory);
  window.removeEventListener('online', refreshConversationDirectory);
});
watch(activeAiFolderId, () => {
  query.value = '';
});

const isInSelectedFolder = (item: AiFolderItem): boolean =>
  !activeAiFolder.value || folderContainsAiItem(activeAiFolder.value, item);

const handleFolderChoiceSelect = (item: AiFolderChoice): void => {
  handleSelectSession(item.id);
};

const pendingDeleteSessionId = ref<string | null>(null);
const collapsedPreviewItem = ref<CollapsedAiMenuItem | null>(null);
const collapsedPreviewPosition = ref({ x: 0, y: 0 });
const collapsedPreviewStyle = { width: '250px' };
let collapsedPreviewCloseTimer: ReturnType<typeof setTimeout> | null = null;
const { isOpen, position, openActivePopover, closeActivePopover } =
  useContextMenu();

const sessionMenuId = (sessionId: string): string => `session:${sessionId}`;

/** Подсвечивает сессию, которая фактически открыта в AI-ассистенте. */
const isSessionActive = (sessionId: string): boolean =>
  activeSessionId.value === sessionId;

const backgroundActivityStatusBySessionId = computed(
  () =>
    Object.fromEntries(
      backgroundActivities.value.map(activity => [
        activity.sessionId,
        activity.status
      ])
    ) as Record<string, AiAssistantActivityStatus | undefined>
);

const backgroundActivityBySessionId = computed(
  () =>
    new Map(
      backgroundActivities.value.map(activity => [activity.sessionId, activity])
    )
);

const normalizedQuery = computed(() =>
  query.value.trim().toLocaleLowerCase('ru-RU')
);

const filteredSessions = computed(() => {
  const items = sessions.value.filter(
    session =>
      (props.isCollapse ||
        (session.kind === 'agent') === (activeTab.value === 'agents')) &&
      isInSelectedFolder({ type: 'session', id: session.id })
  );
  if (!normalizedQuery.value) return items;
  return items.filter(session =>
    `${session.title} ${session.description}`
      .toLocaleLowerCase('ru-RU')
      .includes(normalizedQuery.value)
  );
});

const folderChoices = computed<AiFolderChoice[]>(() =>
  sessions.value.map(session => ({
    type: 'session' as const,
    id: session.id,
    title: session.title,
    description: session.description,
    kind: session.kind === 'agent' ? 'agents' : 'chats'
  }))
);

const getCollapsedItemActivity = (
  sessionId: string,
  fallback: {
    description: string;
    status: AiAssistantActivityStatus;
    statusLabel: string;
  }
): typeof fallback & { activityStatus?: AiAssistantActivityStatus } => {
  const activity = backgroundActivityBySessionId.value.get(sessionId);

  if (!activity) return fallback;

  return {
    description: activity.description,
    status: activity.status,
    activityStatus: activity.status,
    statusLabel: getAiActivityStatusLabel(activity.status)
  };
};

const collapsedItems = computed<CollapsedAiMenuItem[]>(() =>
  filteredSessions.value.map(session => ({
    id: session.id,
    title: session.title,
    ...getCollapsedItemActivity(session.id, {
      description: session.description,
      status: 'success' as const,
      statusLabel: 'Готов к работе'
    })
  }))
);

const collapsedPreviewActivities = computed<
  Array<AiAssistantActivity & { statusLabel: string }>
>(() => {
  const item = collapsedPreviewItem.value;
  if (!item) return [];

  return [
    {
      sessionId: item.id,
      title: item.title,
      description: item.description,
      status: item.status,
      statusLabel: item.statusLabel,
      updatedAt: 0,
      isBackground: false
    }
  ];
});

const isCollapsedItemActive = (item: CollapsedAiMenuItem): boolean =>
  isSessionActive(item.id);

const getCollapsedItemLabel = (item: CollapsedAiMenuItem): string =>
  `Чат с ИИ: ${item.title}`;

const cancelCollapsedItemPreviewClose = (): void => {
  if (collapsedPreviewCloseTimer) {
    clearTimeout(collapsedPreviewCloseTimer);
    collapsedPreviewCloseTimer = null;
  }
};

const closeCollapsedItemPreview = (): void => {
  cancelCollapsedItemPreviewClose();
  collapsedPreviewItem.value = null;
};

const scheduleCollapsedItemPreviewClose = (): void => {
  cancelCollapsedItemPreviewClose();
  collapsedPreviewCloseTimer = setTimeout(() => {
    collapsedPreviewItem.value = null;
    collapsedPreviewCloseTimer = null;
  }, 120);
};

const showCollapsedItemPreview = (
  item: CollapsedAiMenuItem,
  event: MouseEvent | FocusEvent
): void => {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement)) return;

  cancelCollapsedItemPreviewClose();
  const rect = target.getBoundingClientRect();
  collapsedPreviewPosition.value = {
    x: rect.right + 8,
    y: rect.top
  };
  collapsedPreviewItem.value = item;
};

const handleCollapsedPreviewSelect = (): void => {
  const item = collapsedPreviewItem.value;
  closeCollapsedItemPreview();
  if (item) handleCollapsedItemSelect(item);
};

const handleCollapsedItemSelect = (item: CollapsedAiMenuItem): void => {
  closeCollapsedItemPreview();
  handleSelectSession(item.id);
};

const handleCollapsedItemContextMenu = (
  item: CollapsedAiMenuItem,
  event: MouseEvent
): void => {
  closeCollapsedItemPreview();
  openActivePopover(sessionMenuId(item.id), event);
};

const openAssistant = (sessionId: string | null = null): void => {
  navigateToAI(sessionId);
};

const handleNewSession = (): void => {
  closeActivePopover();
  startNewSession(activeTab.value === 'agents' ? 'agent' : 'chat');
  openAssistant();
};

const handleSelectSession = (sessionId: string): void => {
  selectSession(sessionId);
  openAssistant(sessionId);
};

const allSectionTabs: { value: AiAssistantTab; label: string }[] = [
  { value: 'agents', label: 'Агенты' },
  { value: 'chats', label: 'Чаты' }
];

const sectionTabs = computed(() =>
  allSectionTabs.filter(
    tab => tab.value !== 'agents' || hasDesktopAgentTab.value
  )
);

const handleTab = (tab: AiAssistantTab): void => {
  if (isMobile.value) {
    selectAiFolder(null);
    query.value = '';
  }

  setTab(tab);
  closeActivePopover();

  if (tab === 'agents' || !isMobile.value) {
    openAssistant();
  }
};

const handlePinSession = (sessionId: string): void => {
  toggleSessionPin(sessionId);
  closeActivePopover(sessionMenuId(sessionId));
};

const handleClearSession = async (sessionId: string): Promise<void> => {
  closeActivePopover(sessionMenuId(sessionId));
  await clearSession(sessionId);
};

const handleDeleteSession = (sessionId: string): void => {
  closeActivePopover(sessionMenuId(sessionId));
  pendingDeleteSessionId.value = sessionId;
};

const handleCloseDeleteSessionModal = (): void => {
  pendingDeleteSessionId.value = null;
};

const handleConfirmDeleteSession = (): void => {
  const sessionId = pendingDeleteSessionId.value;
  if (!sessionId) return;

  const wasActive = activeSessionId.value === sessionId;
  deleteSession(sessionId);
  pendingDeleteSessionId.value = null;

  if (wasActive) openAssistant();
};

watch(
  () => props.isCollapse,
  isCollapse => {
    if (!isCollapse) closeCollapsedItemPreview();
  }
);

onBeforeUnmount(cancelCollapsedItemPreviewClose);
</script>
