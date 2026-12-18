<template>
  <ContextMenu
    :class="[
      'message-context-menu',
      { 'message-context-menu--emoji-picker': showEmojies }
    ]"
    :visible="!!props.isOpen[props.messageId]"
    @pointerdown.capture="preserveComposerFocus"
    @mousedown.capture="preserveComposerFocus"
    :position="contextMenuPosition"
    :fixed-position="showEmojies"
    :top-overflow="
      !showEmojies &&
      !isSelectionContextMenu &&
      !(isMobile && showReadDetails) &&
      !canRetryMessage
        ? 47
        : 0
    "
    @unmount-close="handleClosePopover"
    :data-testid="`${props.dataTestid}-MessageBubble-ContextMenu`"
  >
    <template v-if="isSelectionContextMenu">
      <Button
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        @click.stop="handleOpenForwardModal"
        :data-testid="`${props.dataTestid}-MessageBubble-SelectionForwardButton`"
      >
        <ForwardIcon /> Переслать
      </Button>

      <Button
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        @click.stop="handleCancelSelection"
        :data-testid="`${props.dataTestid}-MessageBubble-SelectionCancelButton`"
      >
        <SelectIcon /> Отменить выбор
      </Button>

      <Button
        v-if="isAllDeletableSelectedMessages"
        class="red-context-button"
        :type="ButtonTypeEnum.popover"
        :size="SizesEnum.small"
        @click.stop="handleOpenDeleteModal"
        :data-testid="`${props.dataTestid}-MessageBubble-SelectionDeleteButton`"
      >
        <Icon :name="IconNameEnum.deleteSmall" /> Удалить
      </Button>
    </template>

    <EmojiPickerPanel
      ref="reactionRow"
      :class="[
        'message-context-menu__emoji-picker',
        {
          'message-context-menu__emoji-picker--ready': emojiPickerReady
        }
      ]"
      v-on-click-outside="toggleShowEmojies"
      v-else-if="showEmojies"
      @select="handleSelectEmoji"
    />

    <template v-else-if="isMobile && showReadDetails">
      <div
        class="message-context-menu__mobile-details"
        :style="{ paddingTop: `${mobileReadDetailsOffsetTop}px` }"
      >
        <div
          class="message-context-menu__mobile-back"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleBackToMenu"
          :data-testid="`${props.dataTestid}-MessageBubble-DetailsBackButton`"
        >
          <span class="message-context-menu__mobile-back-content">
            <Button
              class="message-context-menu__mobile-back-button"
              :type="ButtonTypeEnum.popover"
              :size="SizesEnum.small"
              @click.stop="handleBackToMenu"
              :data-testid="`${props.dataTestid}-MessageBubble-DetailsBackButton`"
            >
              <Icon :name="IconNameEnum.arrowLeft" :width="20" :height="20" />
            </Button>
          </span>
          <span>Данные сообщения</span>
        </div>

        <MessageReceiptList
          v-if="currentMessage"
          :message="currentMessage"
          :topic="currentTopic"
          :data-testid="`${props.dataTestid}-MessageBubble-ReceiptList`"
          @select-user="handleOpenReadDetailUser"
        />
      </div>
    </template>

    <template v-else>
      <template v-if="canRetryMessage">
        <Button
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleRetryUpload"
          :data-testid="`${props.dataTestid}-MessageBubble-RetryButton`"
        >
          <RetryIcon /> Отправить повторно
        </Button>

        <Button
          class="red-context-button"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleOpenDeleteModal"
          :data-testid="`${props.dataTestid}-MessageBubble-DeleteButton`"
        >
          <Icon :name="IconNameEnum.deleteSmall" /> Удалить
        </Button>
      </template>

      <template v-else>
        <div
          class="select-reactions"
          ref="reactionRow"
          :class="{
            'select-reactions--flip': flipReactions,
            'select-reactions--flip-y': flipReactionsY,
            'select-reactions--ready': reactionsPositionReady
          }"
        >
          <div
            v-for="value in quickReactonList"
            :key="value"
            :aria-disabled="props.previewRecording ? true : undefined"
            @click.stop="handleReactMessage(value)"
            class="select-reactions-item"
            v-emoji
          >
            {{ value }}
          </div>
          <div>
            <Button
              class="select-reactions-list-button"
              :type="ButtonTypeEnum.primary"
              :size="SizesEnum.little"
              :disabled="!!props.previewRecording"
              @click="toggleShowEmojies"
            >
              <Icon
                :name="IconNameEnum.plus"
                :data-testid="`${props.dataTestid}-Reaction-PlusIcon`"
              />
            </Button>
          </div>
        </div>

        <Button
          v-if="props.pinListMode"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="
            handleClosePopover();
            emits('unmount-navigate-original');
          "
          :data-testid="`${props.dataTestid}-MessageBubble-ShowOriginalButton`"
        >
          <Icon :name="IconNameEnum.chevronRight" /> Показать в чате
        </Button>

        <Button
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :disabled="!!props.previewRecording"
          @click.stop="handleReplyMessage"
          :data-testid="`${props.dataTestid}-MessageBubble-ReplyButton`"
        >
          <ReplyIcon /> {{ replyButtonLabel }}
        </Button>

        <Button
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :disabled="!!previewMessages || !!props.previewRecording"
          @click.stop="handleOpenForwardModal"
          :data-testid="`${props.dataTestid}-MessageBubble-ForwardButton`"
        >
          <ForwardIcon /> Переслать
        </Button>

        <Button
          v-if="
            props.isMeSender &&
            !!props.message &&
            !getMessageSticker(props.messageEx, props.media)
          "
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleEditMessage"
          :data-testid="`${props.dataTestid}-MessageBubble-EditButton`"
        >
          <EditIcon /> Редактировать
        </Button>

        <Button
          v-if="canCopyContent"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleCopyContent"
          :data-testid="`${props.dataTestid}-MessageBubble-CopyContentButton`"
        >
          <CopyIcon /> {{ copyContentLabel }}
        </Button>

        <Button
          v-else-if="!copyContent && !!props.message && !messageSticker"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleCopyMessage"
          :data-testid="`${props.dataTestid}-MessageBubble-CopyButton`"
        >
          <CopyIcon /> Копировать текст
        </Button>

        <Button
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :disabled="!!previewMessages || !!props.previewRecording"
          @click.stop="handlePinMessage"
          :data-testid="`${props.dataTestid}-MessageBubble-PinButton`"
        >
          <template v-if="!props.isPin"> <PinIcon /> Закрепить </template>
          <template v-else> <UnpinIcon /> Открепить </template>
        </Button>

        <Button
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          :disabled="!!previewMessages || !!props.previewRecording"
          @click.stop="handleSelectMessage"
          :data-testid="`${props.dataTestid}-MessageBubble-SelectButton`"
        >
          <SelectIcon />
          Выбрать
        </Button>

        <Button
          v-if="hasDownloadableMedia || props.previewRecording"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleDownloadMenuAction"
          :data-testid="`${props.dataTestid}-MessageBubble-DownloadButton`"
        >
          <Icon :name="IconNameEnum.download" />
          {{
            props.previewRecording ? 'Скачать аудиозапись' : downloadButtonLabel
          }}
        </Button>

        <Button
          v-if="canShowNativeFileInFolder(contextMedia)"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleShowInFolder"
          :data-testid="`${props.dataTestid}-MessageBubble-ShowInFolderButton`"
        >
          <Icon :name="IconNameEnum.folder" /> Показать в папке
        </Button>

        <Button
          v-if="canShowMessageDetails"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          ref="detailsTriggerRef"
          class="message-context-menu__details-trigger"
          :class="{
            'message-context-menu__details-trigger--active': showReadDetails
          }"
          @click.stop="toggleReadDetails"
          @mouseenter="handleHoverReadDetails"
          @mouseleave="handleLeaveReadDetails"
          @focus="handleHoverReadDetails"
          :data-testid="`${props.dataTestid}-MessageBubble-DetailsButton`"
        >
          <span class="message-context-menu__details-trigger-content">
            <span class="message-context-menu__details-trigger-label">
              <Icon :name="IconNameEnum.info" />
              <span>Данные</span>
            </span>
            <Icon :name="IconNameEnum.chevronRight" />
          </span>
        </Button>

        <div
          v-if="showReadDetails && !isMobile"
          ref="detailsPanelRef"
          class="message-context-menu__details-panel"
          :class="{
            'message-context-menu__details-panel--flip': flipReadDetails
          }"
          :style="{ top: `${readDetailsOffsetTop}px` }"
          @mouseenter="handleHoverReadDetails"
          @mouseleave="handleLeaveReadDetails"
        >
          <div class="message-context-menu__details-title">
            Данные сообщения
          </div>

          <MessageReceiptList
            v-if="currentMessage"
            :message="currentMessage"
            :topic="currentTopic"
            :data-testid="`${props.dataTestid}-MessageBubble-ReceiptList`"
            @select-user="handleOpenReadDetailUser"
          />
        </div>

        <Button
          v-if="props.isMeSender"
          class="red-context-button"
          :type="ButtonTypeEnum.popover"
          :size="SizesEnum.small"
          @click.stop="handleOpenDeleteModal"
          :data-testid="`${props.dataTestid}-MessageBubble-DeleteButton`"
        >
          <Icon :name="IconNameEnum.deleteSmall" /> Удалить
        </Button>
      </template>
    </template>
  </ContextMenu>

  <PinConfirmModal
    :open="pinModalOpen"
    title="Закрепить сообщение"
    description="Вы уверены, что хотите закрепить это сообщение?"
    scope-label="Закрепить у всех в чате"
    :pin-for-everyone="pinForEveryone"
    :comments-enabled="pinCommentState.support === 'available'"
    v-model:comment="pinCommentText"
    :error="pinCommentError"
    @update:pin-for-everyone="pinForEveryone = $event"
    @unmount-close="handleClosePinModal"
    @unmount-confirm="handleConfirmPinMessage"
  />

  <ConfirmModal
    :open="deleteModalOpen"
    :title="deleteModalTitle"
    :description="deleteModalDescription"
    @unmount-close="handleCloseDeleteModal"
    @unmount-confirm="handleDeleteMessage"
  />

  <ConfirmModal
    :open="unpinModalOpen"
    title="Открепить сообщение"
    description="Вы уверены, что хотите открепить сообщение?"
    @unmount-close="handleCloseUnpinModal"
    @unmount-confirm="handleConfirmUnpinMessage"
  />

  <ForwardModal
    :open="forwardModalOpen"
    @unmount-close="handleCloseForwardModal"
    @unmount-select-topic="handleForwardMessage"
    @unmount-select-ai-session="handleForwardMessageToAi"
  />
</template>

<script setup lang="ts">
import { usePinComments } from '../../services/usePinComments';
import {
  BackButtonPriority,
  useBackButtonHandler
} from '../../composables/useBackButton';
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch
} from 'vue';
import {
  previewCallMessagesKey,
  togglePreviewReaction
} from '../Calls/pbx-local-preview';
import {
  Button,
  ButtonTypeEnum,
  EmojiPickerPanel,
  Icon,
  IconNameEnum,
  SizesEnum
} from '@pksep/yui';

import ContextMenu from '../ContactList/ContextMenu.vue';
import { getVisibleViewport } from '../../utils/visible-viewport';
import { getAndroidKeyboardInset } from '../../utils/android-keyboard-viewport';
import ConfirmModal from '../UI/ConfirmModal.vue';
import PinConfirmModal from '../UI/PinConfirmModal.vue';
import MessageReceiptList from './MessageReceiptList.vue';
import ReplyIcon from '../UI/ReplyIcon.vue';
import EditIcon from '../UI/EditIcon.vue';
import { getMessageSticker } from '../../utils/stickers';
import { isFavoriteTopic } from '../../utils/favorite-topic';
import {
  createChatClipboardContent,
  writeChatClipboardContent,
  canCopyChatMedia,
  usesNativeChatMediaClipboard,
  type PreparedChatClipboardMedia
} from '../../utils/chat-clipboard';
import { prepareChatClipboardMedia } from '../../services/chat-clipboard-media';
import {
  canShowNativeFileInFolder,
  isNativeFileDownloadSupported,
  refreshNativeFileDownloadStatus,
  showNativeFileInFolder
} from '../../services/useNativeFile';
import { useMessageMedia } from './composables/useMessageMedia';
import { copyWithFeedback } from '../../utils/clipboard-feedback';
import { copyTextToClipboard } from '../../utils/copyTextToClipboard';
import { MediaType } from '@pksep/zod-shared-chat';
import PinIcon from '../UI/PinIcon.vue';
import UnpinIcon from '../UI/UnpinIcon.vue';
import CopyIcon from '../UI/CopyIcon.vue';
import ForwardIcon from '../UI/ForwardIcon.vue';
import ForwardModal from './ForwardModal.vue';
import SelectIcon from '../UI/SelectIcon.vue';
import RetryIcon from '../UI/RetryIcon.vue';

import { stripHtml } from '../../utils/stripHtml';
import {
  normalizeReplyQuoteText,
  normalizeReplyQuoteWhitespace
} from '../../utils/messageReplyQuote';
import { MAX_W_MD } from '../../utils/constants';
import { getAuthUser } from '../../composables/useAuth';
import { closeActivePopover } from '../../composables/useContextMenu';
import { getSelectedTopic } from '../../composables/useTopics';
import { useResizeState } from '../../composables/useResizeState';
import {
  clearSelectedMessages,
  enterMessageSelection,
  useSelectedMessages
} from '../../composables/useSelectedMessages';
import { openForwardDraft } from '../../composables/useForwardMessages';
import { openAiForwardDraft } from '../../composables/useAiForwardDraft';
import type { AiAssistantSession } from '../../composables/useAiAssistant';
import { useUserInfoModal } from '../../composables/useUserInfoModal';
import {
  deleteMessageChat,
  setReactionMessage,
  togglePinMessageChat
} from '../../services/useChat';
import {
  editMessageFromLocal,
  deleteMessageFromLocal,
  getMessagesByTopicId,
  getPinnedMessagesByTopicId,
  isMessagePinnedOnlyForMe,
  pinMessageOnlyForMe,
  unpinLocalMessageForMe
} from '../../services/useMessages';

import type { ITopic } from '../interfaces/interfaces';
import type { IMessageContextMenu } from './interface/interface';
import { MessageStatus } from '../../services/useChatSDK/types';

const props = withDefaults(defineProps<IMessageContextMenu>(), {
  dataTestid: 'MessageContextMenu'
});
const { openUserInfo } = useUserInfoModal();
const previewMessages = inject(previewCallMessagesKey, null);

const emits = defineEmits([
  'unmount-edit-message-id',
  'unmount-reply-message-id',
  'unmount-forward-message',
  'unmount-retry-message-id',
  'unmount-download-message-media',
  'unmount-navigate-original'
]);

const quickReactonList = computed(() => ['❤️', '🔥', '👍', '😂', '👌', '😭']);
const { state: isMobile } = useResizeState(MAX_W_MD);
const messages = computed(() => {
  if (previewMessages) return previewMessages.value;
  if (!props.topicId) return [];
  const loaded = getMessagesByTopicId(props.topicId);
  if (!props.pinListMode) return loaded;
  const loadedIds = new Set(loaded.map(message => message.id));
  return [
    ...loaded,
    ...getPinnedMessagesByTopicId(props.topicId).filter(
      message => !loadedIds.has(message.id)
    )
  ];
});
const currentTopic = computed(() =>
  props.topicId ? getSelectedTopic(props.topicId) : undefined
);
const { getSelectedMessagesForTopic } = useSelectedMessages();

const selectedMessages = computed(() =>
  getSelectedMessagesForTopic(props.topicId).sort(
    (left, right) =>
      new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()
  )
);

const isAllDeletableSelectedMessages = computed(() => {
  const currentUserId = getAuthUser()?.id;

  return (
    selectedMessages.value.length > 0 &&
    selectedMessages.value.every(
      message => !!currentUserId && message.senderUserId === currentUserId
    )
  );
});

const isSelectionContextMenu = computed(
  () => !!props.isSelectionMode && !!props.isSelected
);
const hasDownloadableMedia = computed(() => !!props.media?.length);
const messageSticker = computed(() =>
  getMessageSticker(props.messageEx, props.media)
);
const contextMedia = computed(
  () =>
    props.media?.find(media => media.id === props.contextMediaId) ||
    (props.media?.length === 1 && !stripHtml(props.message || '').trim()
      ? props.media[0]
      : undefined)
);
const downloadButtonLabel = computed(() =>
  !contextMedia.value && (props.media?.length || 0) > 1
    ? 'Скачать всё'
    : 'Скачать'
);
watch(
  contextMedia,
  media => {
    if (media && isNativeFileDownloadSupported())
      void refreshNativeFileDownloadStatus(media, true);
  },
  { immediate: true }
);

const handleShowInFolder = async (): Promise<void> => {
  const media = contextMedia.value;
  handleClosePopover();
  if (media) await showNativeFileInFolder(media);
};
const copyContent = computed(() => {
  if ((props.media?.length || 0) > 1 && !contextMedia.value) return null;
  return createChatClipboardContent(
    props.messageEx,
    props.media || [],
    contextMedia.value
  );
});
const copyContentLabel = computed(() => {
  const content = copyContent.value;
  if (content?.kind !== 'media') return 'Копировать стикер';
  if (content.media.type === MediaType.Image) return 'Копировать фото';
  if (content.media.type === MediaType.Video) return 'Копировать видео';
  return 'Копировать файл';
});
const { getFullMediaPath } = useMessageMedia();
const copyPreparation = shallowRef<Promise<PreparedChatClipboardMedia> | null>(
  null
);
const copyUnavailable = ref(false);
const canCopyContent = computed(
  () =>
    copyContent.value?.kind === 'sticker' ||
    (!!copyPreparation.value && !copyUnavailable.value)
);
watch(
  [copyContent, () => props.isOpen[props.messageId]],
  ([content, opened], _, onCleanup) => {
    copyPreparation.value = null;
    copyUnavailable.value = false;
    if (!opened || !content || content.kind === 'sticker') return;
    const media = messageSticker.value ? props.media?.[0] : contextMedia.value;
    if (!media || !canCopyChatMedia(media)) return;
    if (usesNativeChatMediaClipboard()) {
      // Android copies a reference through the native clipboard. Downloading
      // the complete media here is both unnecessary and caused false failures
      // in WebView before the user could press "Copy".
      copyPreparation.value = Promise.resolve({ original: new Blob() });
      return;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const preparation = prepareChatClipboardMedia(content, controller.signal);
    copyPreparation.value = preparation;
    void preparation.catch(() => {
      if (!controller.signal.aborted) copyUnavailable.value = true;
    });
  },
  { immediate: true }
);
const currentMessage = computed(() =>
  messages.value.find(message => message.id === props.messageId)
);

type SelectedReplyQuote = {
  text: string;
  copyText?: string;
  occurrenceIndex?: number;
};

const emptySelectedReplyQuote: SelectedReplyQuote = {
  text: ''
};

const isNodeInside = (root: HTMLElement, node: Node): boolean =>
  root === node || root.contains(node);

const countQuoteOccurrences = (value: string, quoteText: string): number => {
  if (!quoteText) {
    return 0;
  }

  let count = 0;
  let fromIndex = 0;
  let occurrenceIndex = value.indexOf(quoteText, fromIndex);

  while (occurrenceIndex >= 0) {
    count += 1;
    fromIndex = occurrenceIndex + quoteText.length;
    occurrenceIndex = value.indexOf(quoteText, fromIndex);
  }

  return count;
};

const getSelectedQuoteOccurrenceIndex = (
  root: HTMLElement,
  range: Range,
  quoteText: string
): number | undefined => {
  if (
    !isNodeInside(root, range.startContainer) ||
    !isNodeInside(root, range.endContainer)
  ) {
    return undefined;
  }

  const beforeSelectionRange = document.createRange();
  beforeSelectionRange.selectNodeContents(root);

  try {
    beforeSelectionRange.setEnd(range.startContainer, range.startOffset);
  } catch {
    return undefined;
  }

  return countQuoteOccurrences(
    normalizeReplyQuoteWhitespace(beforeSelectionRange.toString()),
    quoteText
  );
};

const selectedReplyQuote = computed<SelectedReplyQuote>(() => {
  props.isOpen[props.messageId];

  const selection = window.getSelection();
  const selectedText = normalizeReplyQuoteText(selection?.toString());

  if (!selectedText || !selection || selection.rangeCount === 0) {
    return emptySelectedReplyQuote;
  }

  const range = selection.getRangeAt(0);
  const container =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const messageElement = container?.closest('.message[data-message-id]');

  if (messageElement?.getAttribute('data-message-id') !== props.messageId) {
    return emptySelectedReplyQuote;
  }

  const contentElement =
    messageElement.querySelector<HTMLElement>('.message-content__html') ||
    messageElement.querySelector<HTMLElement>('.message-call__title') ||
    (messageElement as HTMLElement);

  return {
    text: selectedText,
    copyText: selection.toString(),
    occurrenceIndex: getSelectedQuoteOccurrenceIndex(
      contentElement,
      range,
      selectedText
    )
  };
});
const replyButtonLabel = computed(() =>
  selectedReplyQuote.value.text ? 'Ответить на фрагмент' : 'Ответить'
);
const isPinnedOnlyForMe = computed(
  () =>
    Boolean(currentMessage.value?.isPinnedOnlyMe) ||
    isMessagePinnedOnlyForMe(props.topicId, props.messageId)
);

const currentMessageClientId = computed(() => {
  if (!currentMessage.value?.ex) {
    return null;
  }

  try {
    const parsed = JSON.parse(currentMessage.value.ex) as {
      clientId?: string;
    };

    return typeof parsed.clientId === 'string' ? parsed.clientId : null;
  } catch {
    return null;
  }
});

const isLocalPendingMessage = computed(
  () =>
    !!currentMessage.value &&
    !!currentMessageClientId.value &&
    currentMessage.value.id === currentMessageClientId.value
);

const canRetryMessage = computed(
  () =>
    !!props.isMeSender &&
    (currentMessage.value?.status === MessageStatus.NotDelivered ||
      currentMessage.value?.status === MessageStatus.Wait ||
      isLocalPendingMessage.value ||
      !!currentMessage.value?.media?.some(media => media.uploadError))
);

const canShowMessageDetails = computed(
  () =>
    !!props.isMeSender &&
    !isFavoriteTopic(currentTopic.value, getAuthUser()?.id) &&
    !isSelectionContextMenu.value &&
    !canRetryMessage.value &&
    !!currentMessage.value
);

const deleteModalTitle = computed(() =>
  isSelectionContextMenu.value ? 'Удалить сообщения' : 'Удалить сообщение'
);

const deleteModalDescription = computed(() =>
  isSelectionContextMenu.value
    ? 'Вы уверены, что хотите удалить выбранные сообщения?'
    : 'Вы уверены, что хотите удалить сообщение для всех участников чата?'
);

const deleteModalOpen = ref(false);
const pinModalOpen = ref(false);
const pinCommentText = ref('');
const pinCommentError = ref('');
watch(
  [() => getAuthUser()?.id, () => props.topicId],
  () => {
    pinCommentText.value = '';
    pinCommentError.value = '';
    pinModalOpen.value = false;
  },
  { flush: 'sync' }
);
const { state: pinCommentState, pinComments } = usePinComments(
  () => props.topicId || ''
);
const pinForEveryone = ref(false);
const unpinModalOpen = ref(false);
const forwardModalOpen = ref(false);
const hasOpenActionModal = computed(
  () =>
    pinModalOpen.value ||
    deleteModalOpen.value ||
    unpinModalOpen.value ||
    forwardModalOpen.value
);
const reactionRow = ref<HTMLElement | null>(null);
const detailsTriggerRef = ref<HTMLElement | null>(null);
const detailsPanelRef = ref<HTMLElement | null>(null);
const flipReactions = ref(false);
const flipReactionsY = ref(false);
const flipReadDetails = ref(false);
const mobileReadDetailsOffsetTop = ref(0);
const readDetailsOffsetTop = ref(0);
const reactionsPositionReady = ref(false);
const showEmojies = ref(false);
const emojiPickerReady = ref(false);
const emojiPickerPosition = ref<{ x: number; y: number } | null>(null);
const showReadDetails = ref(false);
let readDetailsHoverTimeout: ReturnType<typeof setTimeout> | null = null;
let reactionLayoutObserver: ResizeObserver | null = null;
let emojiPickerRevealFrame: number | null = null;

const contextMenuPosition = computed(() =>
  showEmojies.value && emojiPickerPosition.value
    ? emojiPickerPosition.value
    : props.position
);

const preserveComposerFocus = (event: Event) => {
  if (
    !event.cancelable ||
    !document.documentElement.classList.contains('chat-android-ime') ||
    getAndroidKeyboardInset() <= 100 ||
    (event.target instanceof Element &&
      event.target.closest('input, textarea, select, [contenteditable="true"]'))
  )
    return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.isContentEditable &&
    active.closest('.chat__input')
  )
    event.preventDefault();
};

const setEmojiPickerPosition = (trigger: HTMLElement): void => {
  const menu = trigger.closest('.message-context-menu');
  if (!menu) return;

  const menuRect = menu.getBoundingClientRect();
  // Панель заменяет меню; ContextMenu подвинет её только при нехватке места.
  emojiPickerPosition.value = {
    x: menuRect.left,
    y: menuRect.top
  };
};

const resolveElement = (
  value: HTMLElement | { $el?: Element | null } | null
): HTMLElement | null => {
  if (value instanceof HTMLElement) {
    return value;
  }

  return value?.$el instanceof HTMLElement ? value.$el : null;
};

const clearReadDetailsHoverTimeout = () => {
  if (readDetailsHoverTimeout) {
    clearTimeout(readDetailsHoverTimeout);
    readDetailsHoverTimeout = null;
  }
};

const waitForPaint = async () => {
  await nextTick();
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
};

const disconnectReactionLayoutObserver = () => {
  reactionLayoutObserver?.disconnect();
  reactionLayoutObserver = null;
};

const cancelEmojiPickerReveal = () => {
  if (emojiPickerRevealFrame !== null) {
    cancelAnimationFrame(emojiPickerRevealFrame);
    emojiPickerRevealFrame = null;
  }
};

const revealEmojiPicker = async () => {
  cancelEmojiPickerReveal();
  emojiPickerReady.value = false;
  await nextTick();

  emojiPickerRevealFrame = requestAnimationFrame(() => {
    emojiPickerRevealFrame = requestAnimationFrame(() => {
      emojiPickerRevealFrame = null;

      if (showEmojies.value) {
        emojiPickerReady.value = true;
      }
    });
  });
};

const ensureReactionLayoutObserver = () => {
  if (typeof ResizeObserver === 'undefined') {
    return;
  }

  const reactionElement = resolveElement(reactionRow.value);
  const menuElement = reactionElement?.closest(
    '.message-context-menu'
  ) as HTMLElement | null;

  if (!reactionElement || !menuElement) {
    return;
  }

  disconnectReactionLayoutObserver();
  reactionLayoutObserver = new ResizeObserver(() => {
    void checkFlip();
  });
  reactionLayoutObserver.observe(menuElement);
  reactionLayoutObserver.observe(reactionElement);
};

const checkFlip = async () => {
  reactionsPositionReady.value = false;
  await waitForPaint();

  const el = resolveElement(reactionRow.value);
  if (!el) return;

  const menu = el.closest('.message-context-menu') as HTMLElement | null;
  if (!menu) return;

  const menuRect = menu.getBoundingClientRect();
  const rowWidth = el.offsetWidth;
  const rowHeight = el.offsetHeight;
  const defaultRight = menuRect.left + rowWidth;
  const defaultTop = menuRect.top - rowHeight - 5;

  const viewport = getVisibleViewport();
  flipReactions.value = defaultRight > viewport.right - 8;
  flipReactionsY.value = defaultTop < viewport.top + 8;
  reactionsPositionReady.value = true;
};

const initializeReactionLayout = async () => {
  await checkFlip();
  ensureReactionLayoutObserver();
};

const syncReadDetailsPosition = async () => {
  await nextTick();

  const trigger = resolveElement(detailsTriggerRef.value);
  const menu = trigger?.closest('.message-context-menu') as HTMLElement | null;

  if (!trigger || !menu) {
    return;
  }

  const triggerRect = trigger.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();

  if (isMobile.value) {
    mobileReadDetailsOffsetTop.value = Math.max(
      0,
      triggerRect.top - menuRect.top + 6
    );
    return;
  }

  const panel = resolveElement(detailsPanelRef.value);

  if (!panel) {
    return;
  }

  const panelRect = panel.getBoundingClientRect();
  const viewport = getVisibleViewport();
  const minTop = viewport.top + 8;
  const maxTop = Math.max(minTop, viewport.bottom - panelRect.height - 8);
  const clampedTop = Math.max(minTop, Math.min(triggerRect.top, maxTop));

  readDetailsOffsetTop.value = clampedTop - menuRect.top;
  flipReadDetails.value =
    triggerRect.right + panelRect.width + 12 > window.innerWidth;
};

watch(
  () => props.isOpen[props.messageId],
  opened => {
    if (opened) {
      void initializeReactionLayout();

      if (showReadDetails.value) {
        void syncReadDetailsPosition();
      }

      return;
    }

    showReadDetails.value = false;
    mobileReadDetailsOffsetTop.value = 0;
    reactionsPositionReady.value = false;
    disconnectReactionLayoutObserver();
    flipReactions.value = false;
    flipReactionsY.value = false;
  },
  { immediate: true }
);

watch(showReadDetails, opened => {
  if (opened) {
    void syncReadDetailsPosition();
  }
});

watch(showEmojies, opened => {
  if (opened) {
    void revealEmojiPicker();
    return;
  }

  cancelEmojiPickerReveal();
  emojiPickerReady.value = false;
});

const handleOpenDeleteModal = () => {
  deleteModalOpen.value = true;
};

const handleCloseDeleteModal = () => {
  deleteModalOpen.value = false;
  closePopoverState();
};

const handleOpenUnpinModal = () => {
  unpinModalOpen.value = true;
};

const handleCloseUnpinModal = () => {
  unpinModalOpen.value = false;
  closePopoverState();
};

const handleOpenPinModal = () => {
  pinCommentError.value = '';
  if (props.topicId) void pinComments.refresh(props.topicId);
  pinForEveryone.value = true;
  pinModalOpen.value = true;
};

const handleClosePinModal = () => {
  pinModalOpen.value = false;
  pinForEveryone.value = true;
  closePopoverState();
};

const handleOpenForwardModal = () => {
  forwardModalOpen.value = true;
};

const handleCloseForwardModal = () => {
  forwardModalOpen.value = false;
  closePopoverState();
};

const handleDeleteMessage = async (): Promise<void> => {
  if (previewMessages) {
    previewMessages.value = previewMessages.value.filter(
      message => message.id !== props.messageId
    );
    handleCloseDeleteModal();
    return;
  }

  if (isSelectionContextMenu.value) {
    if (!isAllDeletableSelectedMessages.value) {
      handleCloseDeleteModal();
      handleClosePopover();
      return;
    }

    const messagesToDelete = [...selectedMessages.value];

    clearSelectedMessages();
    handleCloseDeleteModal();
    handleClosePopover();
    await Promise.all(
      messagesToDelete.map(message =>
        deleteMessageChat({ messageId: message.id, topicId: message.topicId })
      )
    );
    return;
  }

  if (isLocalPendingMessage.value && currentMessage.value) {
    deleteMessageFromLocal(
      currentMessage.value.topicId,
      currentMessage.value.id
    );
    handleCloseDeleteModal();
    handleClosePopover();
    return;
  }

  const deletion = {
    messageId: props.messageId,
    topicId: props.topicId
  };
  handleCloseDeleteModal();
  handleClosePopover();
  await deleteMessageChat(deletion);
};

const handleEditMessage = () => {
  emits('unmount-edit-message-id', props.messageId);
  handleClosePopover();
};

const handleReplyMessage = () => {
  emits('unmount-reply-message-id', {
    messageId: props.messageId,
    quoteText: selectedReplyQuote.value.text || undefined,
    quoteOccurrenceIndex: selectedReplyQuote.value.occurrenceIndex
  });
  handleClosePopover();
};

const handleRetryUpload = () => {
  emits('unmount-retry-message-id', props.messageId);
  handleClosePopover();
};

const handleForwardMessage = (topic: ITopic) => {
  if (isSelectionContextMenu.value) {
    openForwardDraft(topic, selectedMessages.value);
    clearSelectedMessages();
    handleCloseForwardModal();
    return;
  }

  const message = messages.value.find(
    current => current.id === props.messageId
  );

  emits('unmount-forward-message', {
    message,
    topic
  });
  handleCloseForwardModal();
};

const handleForwardMessageToAi = (session: AiAssistantSession): void => {
  const messagesToForward = isSelectionContextMenu.value
    ? selectedMessages.value
    : currentMessage.value
      ? [currentMessage.value]
      : [];

  if (messagesToForward.length > 0) {
    openAiForwardDraft(session, messagesToForward);
  }

  if (isSelectionContextMenu.value) clearSelectedMessages();
  handleCloseForwardModal();
};

const handleSelectMessage = () => {
  if (!props.topicId) {
    return;
  }

  const message = messages.value.find(item => item.id === props.messageId);

  if (!message) {
    return;
  }

  enterMessageSelection(props.topicId, message);
  handleClosePopover();
};

const handleDownloadMessageMedia = () => {
  emits('unmount-download-message-media', contextMedia.value?.id);
  handleClosePopover();
};

const handleCancelSelection = () => {
  clearSelectedMessages();
  handleClosePopover();
};

const handleReactMessage = (emoji: string) => {
  if (props.previewRecording) return;
  if (previewMessages) {
    togglePreviewReaction(
      previewMessages,
      props.messageId,
      getAuthUser()?.id || '',
      emoji
    );
  } else {
    setReactionMessage({
      messageId: props.messageId,
      emoji,
      topicId: props.topicId
    });
  }
  handleClosePopover();
};

function handleDownloadMenuAction(): void {
  if (props.previewRecording) {
    props.previewRecording.download();
    handleClosePopover();
    return;
  }
  handleDownloadMessageMedia();
}

const handlePinMessage = async () => {
  if (props.isPin) {
    handleOpenUnpinModal();
    return;
  }

  handleOpenPinModal();
};

const handleConfirmPinMessage = async () => {
  if (
    pinCommentState.value.support === 'available' &&
    pinCommentText.value.trim()
  ) {
    try {
      pinComments.pin(
        props.topicId,
        props.messageId,
        pinForEveryone.value ? 'ALL' : 'SELF',
        pinCommentText.value
      );
      pinCommentText.value = '';
      handleClosePinModal();
      handleClosePopover();
    } catch (error) {
      pinCommentError.value = (error as Error).message;
    }
    return;
  }
  if (pinComments.pending(props.topicId, props.messageId)) {
    pinCommentError.value = 'Сначала дождитесь сохранения комментария';
    return;
  }
  if (pinForEveryone.value) {
    await togglePinMessageChat({
      messageId: props.messageId,
      topicId: props.topicId,
      scope: 'ALL'
    });
  } else {
    pinMessageOnlyForMe(props.topicId, props.messageId);
    await togglePinMessageChat({
      messageId: props.messageId,
      topicId: props.topicId,
      scope: 'SELF'
    });
  }

  handleClosePinModal();
  handleClosePopover();
};

const handleConfirmUnpinMessage = async () => {
  if (pinComments.pending(props.topicId, props.messageId)) return;
  if (currentMessage.value?.isPin && !isPinnedOnlyForMe.value) {
    editMessageFromLocal(props.topicId, {
      ...currentMessage.value,
      isPin: false
    });

    await togglePinMessageChat({
      messageId: props.messageId,
      topicId: props.topicId,
      scope: 'ALL'
    });
  } else {
    unpinLocalMessageForMe(props.topicId, props.messageId);
    await togglePinMessageChat({
      messageId: props.messageId,
      topicId: props.topicId,
      scope: 'SELF'
    });
  }

  handleCloseUnpinModal();
  handleClosePopover();
};

const toggleShowEmojies = (event?: Event) => {
  if (showEmojies.value) {
    showEmojies.value = false;
    emojiPickerPosition.value = null;
    return;
  }

  const trigger = event?.currentTarget;

  if (trigger instanceof HTMLElement) {
    setEmojiPickerPosition(trigger);
  }

  showEmojies.value = true;
};

const handleHoverReadDetails = () => {
  if (isMobile.value || !canShowMessageDetails.value) {
    return;
  }

  clearReadDetailsHoverTimeout();
  showReadDetails.value = true;
};

const handleLeaveReadDetails = () => {
  if (isMobile.value) {
    return;
  }

  clearReadDetailsHoverTimeout();
  readDetailsHoverTimeout = setTimeout(() => {
    showReadDetails.value = false;
  }, 120);
};

const toggleReadDetails = () => {
  if (!canShowMessageDetails.value) {
    return;
  }

  if (isMobile.value) {
    showReadDetails.value = true;
    return;
  }

  showReadDetails.value = !showReadDetails.value;
};

const handleBackToMenu = () => {
  showReadDetails.value = false;
  mobileReadDetailsOffsetTop.value = 0;
};

useBackButtonHandler(
  () =>
    !!props.isOpen[props.messageId] &&
    (showEmojies.value || showReadDetails.value),
  () => {
    if (showEmojies.value) toggleShowEmojies();
    else handleBackToMenu();
  },
  BackButtonPriority.overlay
);

const handleOpenReadDetailUser = (user?: any) => {
  if (!user) {
    return;
  }

  openUserInfo(user);
};

const handleSelectEmoji = (emoji: { i: string }) => {
  handleReactMessage(emoji.i);
};

const handleCopyMessage = async () => {
  const selectedText = selectedReplyQuote.value.copyText;

  if (selectedText) {
    if (
      await copyWithFeedback(
        () => copyTextToClipboard(selectedText),
        'Текст скопирован'
      )
    )
      handleClosePopover();
    return;
  }

  const textToCopy = stripHtml(props.message);

  if (textToCopy) {
    if (
      !(await copyWithFeedback(
        () => copyTextToClipboard(textToCopy),
        'Текст скопирован'
      ))
    )
      return;
  }

  handleClosePopover();
};

const handleCopyContent = async () => {
  const content = copyContent.value;
  if (!content || !canCopyContent.value) return;
  const sticker = messageSticker.value;
  const media = sticker ? props.media?.[0] : contextMedia.value;
  const source = sticker?.src || (media ? getFullMediaPath(media, false) : '');
  const preview =
    sticker?.previewSrc ||
    (media?.type === MediaType.Image
      ? getFullMediaPath(media, false)
      : undefined);
  const copied = await copyWithFeedback(
    () =>
      writeChatClipboardContent(
        content,
        source,
        preview,
        copyPreparation.value || undefined
      ),
    'Вложение скопировано'
  );
  if (copied) {
    handleClosePopover();
  } else {
    copyUnavailable.value = true;
  }
};

const closePopoverState = () => {
  clearReadDetailsHoverTimeout();
  disconnectReactionLayoutObserver();
  closeActivePopover(props.messageId);
  showEmojies.value = false;
  emojiPickerPosition.value = null;
  showReadDetails.value = false;
  mobileReadDetailsOffsetTop.value = 0;
  reactionsPositionReady.value = false;
  flipReactions.value = false;
  flipReactionsY.value = false;
};

const handleClosePopover = () => {
  if (hasOpenActionModal.value) {
    return;
  }

  closePopoverState();
};

onBeforeUnmount(() => {
  clearReadDetailsHoverTimeout();
  disconnectReactionLayoutObserver();
  cancelEmojiPickerReveal();
});
</script>

<style scoped>
.message-context-menu__details-item--interactive {
  cursor: pointer;
}
</style>
