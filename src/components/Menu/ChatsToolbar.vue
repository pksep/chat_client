<template>
  <div
    :class="[
      'chats-toolbar',
      { 'chats-toolbar--with-folders': !!$slots.folders }
    ]"
    :data-testid="`${props.dataTestid}-ChatsToolbar`"
  >
    <MenuSectionHeading
      as="div"
      class="chats-toolbar__headline"
      network-status
      :refresh-failed="getTopicsRefreshFailed()"
      :seasonal="props.seasonal && !props.isCollapse"
    >
      <h4
        v-if="!props.isCollapse"
        class="chats-toolbar__title"
        :data-testid="`${props.dataTestid}-ChatsToolbar-Title`"
      >
        {{ props.title }}
      </h4>

      <slot v-if="!props.isCollapse" name="title-action" />

      <Button
        v-if="$slots.folders && !props.isCollapse"
        class="chats-toolbar__folders-button"
        :type="ButtonTypeEnum.secondary"
        :size="SizesEnum.little"
        aria-label="Открыть папки"
        :data-testid="`${props.dataTestid}-ChatsToolbar-FoldersButton`"
        @click="emits('manage-folders')"
      >
        <span class="chat-folder-rail__manage-icon" aria-hidden="true" />
      </Button>

      <Button
        v-if="props.showCreate"
        class="chats-toolbar__create-button"
        :type="ButtonTypeEnum.secondary"
        :size="SizesEnum.little"
        :data-testid="`${props.dataTestid}-ChatsToolbar-CreateButton`"
        @click="evt => openActivePopover('plusMenu', evt as MouseEvent)"
      >
        <Icon
          :name="IconNameEnum.plus"
          viewBox="0 0 24 24"
          :data-testid="`${props.dataTestid}-ChatsToolbar-PlusIcon`"
        />
      </Button>

      <ConnectionStatus
        v-if="!props.isCollapse && !!isWaitingConnection"
        class="chats-toolbar__desktop-network"
        :refresh-failed="getTopicsRefreshFailed()"
      />

      <ContextMenu
        v-if="props.showCreate"
        :visible="!!isOpen['plusMenu']"
        :position="props.contextMenuPosition || position"
        @unmount-close="closeActivePopover('plusMenu')"
        @click="closeActivePopover('plusMenu')"
        :data-testid="`${props.dataTestid}-ChatsToolbar-ContextMenu`"
        class="chats-toolbar__context-menu"
      >
        <Button
          @click="handleCreateChat"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :data-testid="`${props.dataTestid}-ChatsToolbar-CreateChatButton`"
        >
          <MessageIcon /> Создать чат
        </Button>
        <Button
          @click="handleCreateGroup"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :data-testid="`${props.dataTestid}-ChatsToolbar-CreateGroupButton`"
        >
          <GroupIcon /> Создать группу
        </Button>
        <Button
          @click="handleCreateBot"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :data-testid="`${props.dataTestid}-ChatsToolbar-CreateBotButton`"
        >
          <BotIcon /> Создать бота
        </Button>
      </ContextMenu>
    </MenuSectionHeading>

    <Line :data-testid="`${props.dataTestid}-ChatsToolbar-Line`" />

    <div class="chats-toolbar__controls">
      <MenuSearch
        v-if="!props.isCollapse"
        class="chats-toolbar__search"
        :model-value="props.modelValue"
        @update:model-value="value => emits('update:modelValue', value)"
        :data-testid="`${props.dataTestid}-ChatsToolbar-Search`"
      />

      <div v-if="$slots.folders" class="chats-toolbar__folders">
        <slot name="folders" />
      </div>

      <template v-else-if="!props.isCollapse && props.showFilters">
        <slot name="filters">
          <ChatsToolbarFilters
            :model-value="props.filter"
            :options="filterOptions"
            :counts="props.filterCounts"
            :muted-only="props.filterMutedOnly"
            :data-testid="`${props.dataTestid}-ChatsToolbar`"
            @update:model-value="emits('update:filter', $event)"
          />
        </slot>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  Button,
  ButtonTypeEnum,
  Icon,
  IconNameEnum,
  SizesEnum
} from '@pksep/yui';
import Line from '../UI/Line.vue';
import MenuSectionHeading from '../UI/MenuSectionHeading.vue';
import MenuSearch from '../UI/MenuSearch.vue';
import { useContextMenu } from '../../composables/useContextMenu';
import ContextMenu from '../ContactList/ContextMenu.vue';
import BotIcon from '../UI/BotIcon.vue';
import MessageIcon from '../UI/MessageIcon.vue';
import GroupIcon from '../UI/GroupIcon.vue';
import {
  chatsToolbarFilterOptions,
  type ChatsToolbarFilter
} from '../../composables/useChatsToolbarState';
import ConnectionStatus from '../UI/ConnectionStatus.vue';
import ChatsToolbarFilters from './ChatsToolbarFilters.vue';
import { getTopicsRefreshFailed } from '../../composables/useTopics';
import { useDelayedConnectionStatus } from '../../composables/useDelayedConnectionStatus';
import {
  getHasBrowserNetwork,
  getHasWebsocketConnection
} from '../../services/useChat';

type ChatsToolbarCounts = Record<ChatsToolbarFilter, number>;
type ChatsToolbarMutedOnly = Record<ChatsToolbarFilter, boolean>;

const props = withDefaults(
  defineProps<{
    modelValue: string;
    title?: string;
    showCreate?: boolean;
    showFilters?: boolean;
    filter?: ChatsToolbarFilter | null;
    filterCounts?: ChatsToolbarCounts;
    filterMutedOnly?: ChatsToolbarMutedOnly;
    isCollapse?: boolean;
    seasonal?: boolean;
    dataTestid?: string;
    contextMenuPosition?: { x: number; y: number };
  }>(),
  {
    title: 'Чаты',
    showCreate: true,
    showFilters: true,
    filter: 'all',
    filterCounts: () => ({
      all: 0,
      chats: 0,
      groups: 0,
      bots: 0
    }),
    filterMutedOnly: () => ({
      all: false,
      chats: false,
      groups: false,
      bots: false
    }),
    isCollapse: false,
    dataTestid: 'ChatsToolbar'
  }
);

const emits = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'update:filter', value: ChatsToolbarFilter): void;
  (e: 'create-chat'): void;
  (e: 'create-group'): void;
  (e: 'create-bot'): void;
  (e: 'manage-folders'): void;
}>();

const isWaitingConnection = useDelayedConnectionStatus(
  () =>
    !getHasBrowserNetwork() ||
    getTopicsRefreshFailed() ||
    !getHasWebsocketConnection()
);

const { isOpen, position, openActivePopover, closeActivePopover } =
  useContextMenu();

const handleCreateChat = () => {
  closeActivePopover('plusMenu');
  emits('create-chat');
};

const handleCreateGroup = () => {
  closeActivePopover('plusMenu');
  emits('create-group');
};

const handleCreateBot = () => {
  closeActivePopover('plusMenu');
  emits('create-bot');
};

const filterOptions = chatsToolbarFilterOptions;
</script>
