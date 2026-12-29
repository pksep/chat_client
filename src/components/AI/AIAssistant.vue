<template>
  <section
    ref="assistantRoot"
    :inert="isResolvingChatLink"
    :aria-busy="isResolvingChatLink || undefined"
    :class="[
      'ai-assistant',
      {
        'ai-assistant--has-pinned-message':
          !!currentPinnedMessage
      }
    ]"
    data-testid="AI-Assistant"
    @click.capture="handleExclusiveMenuClick"
    @pointerdown.capture="prepareEmojiDrag"
    @dragstart.capture="handleEmojiDragStart"
    @dragend.capture="handleEmojiDragEnd"
  >
    <PinnedMessageBanner
      v-if="currentPinnedMessage"
      class="ai-assistant__pinned-messages"
      :preview-text="currentPinnedMessagePreview"
      :preview-key="currentPinnedMessage.id"
      data-testid="AI-Assistant-PinnedMessage"
      @navigate="handlePinnedMessageClick"
      @request-unpin="openPinnedMessageUnpinModal"
    />

    <div
      ref="scrollRef"
      class="ai-assistant__scroll"
      @scroll.passive="handleScroll"
    >
      <div v-if="showEmptyConversation" class="ai-assistant__empty">
        <span class="ai-assistant__hero-icon">
          <AiAvatar />
        </span>
        <h1>Чем вам помочь сегодня?</h1>
        <div v-if="activeView === 'chat'" class="ai-assistant__suggestions">
          <button
            type="button"
            class="ai-assistant__suggestion ai-assistant__suggestion--photo"
            @click="photoSearchInput?.click()"
          >
            <Icon :name="IconNameEnum.camera" :width="18" :height="18" />
            Поиск по фотографии
          </button>
          <input
            :key="composerKey"
            ref="photoSearchInput"
            type="file"
            :accept="photoSearchTypes.join(',')"
            hidden
            @change="preparePhotoSearch"
          />
          <button
            type="button"
            class="ai-assistant__suggestion ai-assistant__suggestion--tasks"
            @click="handleSuggestion('tasks')"
          >
            <TasksSuggestionIcon />
            Мои задачи на сегодня
          </button>
          <button
            type="button"
            class="ai-assistant__suggestion ai-assistant__suggestion--summary"
            @click="handleSuggestion('summary')"
          >
            <ChatSummaryIcon />
            Сводка по чатам за сегодня
          </button>
        </div>
        <div
          v-else
          class="ai-assistant__suggestions ai-assistant__suggestions--agent"
        >
          <button
            v-for="shortcut in agentShortcuts"
            :key="shortcut.label"
            type="button"
            class="ai-assistant__suggestion"
            @click="applyAgentShortcut(shortcut.prompt)"
          >
            <component :is="shortcut.icon" />
            {{ shortcut.label }}
          </button>
        </div>
      </div>

      <div
        v-else
        class="ai-assistant__conversation"
        :class="{
          'ai-assistant__conversation--agent': activeView === 'agents'
        }"
      >
        <template
          v-for="(message, index) in visibleMessages"
          :key="
            message.role === 'assistant' && message.requestId
              ? `${activeSessionId}:${message.requestId}:${index}`
              : message.id
          "
        >
          <time
            v-if="isNewConversationDay(message, visibleMessages[index - 1])"
            class="ai-assistant__date"
          >
            {{ formatConversationDate(message.timestamp) }}
          </time>
          <div
            :class="[
              'ai-assistant__message',
              `ai-assistant__message--${message.role}`,
              {
                message: message.role === 'assistant',
                'ai-assistant__message--selection-active': isSelectionMode,
                'ai-assistant__message--selected': isMessageSelected(
                  message.id
                ),
                highlighted: highlightedMessageId === message.id
              }
            ]"
            :data-message-id="message.id"
            :data-is-me-sender="message.role === 'user'"
            @click="
              message.role === 'assistant' &&
                !message.pending &&
                handleMessageSelectionClick(message, $event)
            "
            @contextmenu="
              !message.pending && handleMessageContextMenu(message, $event)
            "
            @copy="copyMessageSelection"
          >
            <div
              v-if="message.role === 'assistant'"
              :class="[
                'ai-assistant__message-selection',
                {
                  'ai-assistant__message-selection--hidden':
                    !isSelectionMode || message.pending
                }
              ]"
            >
              <Checkbox
                v-if="isSelectionMode && !message.pending"
                :model-value="isMessageSelected(message.id)"
                :circular="CheckboxCircularEnum.circled"
                @update:model-value="toggleMessageSelection(message.id)"
                @click.stop
              />
            </div>
            <div
              v-if="message.role === 'assistant'"
              class="ai-assistant__message-content ai-assistant__answer"
              :class="{
                'ai-assistant__message-files': message.outputAttachments?.length || message.localFiles?.length
              }"
            >
              <AgentWorkTimeline
                v-if="
                  message.durationMs != null ||
                  message.workLog?.length ||
                  message.reasoningSummaries?.length
                "
                :entries="message.workLog"
                :summaries="message.reasoningSummaries"
                :duration="
                  message.durationMs != null
                    ? formatAgentDuration(message.durationMs)
                    : ''
                "
              />
              <AiAnswerMarkdown
                :content="
                  visibleActionTasks.get(message.id)?.summary
                    ? ''
                    : message.text
                "
                :files="message.projectFiles"
                :reveal="message.actionTask ? undefined : answerReveal(message)"
                :streaming="!!streamingAnswerId && !!answerReveal(message)"
                @layout="onAnswerLayout(message.id)"
                :data-testid="`AI-Assistant-Message-${message.id}-MessageText`"
              />
              <AiProductionSurface
                v-if="message.productionActivity && message.nativeId && !message.actionTask"
                :message-id="message.nativeId"
                :activity="message.productionActivity"
                :selection="isSelectionMode"
                @draft="applyAgentShortcut"
                @layout="onAnswerLayout(message.id)"
              />
              <small v-if="message.receivedTokens" class="ai-assistant__progress-detail">
                Получено токенов: {{ message.receivedTokens.toLocaleString('ru-RU') }}
              </small>
              <AIActionPipeline
                v-if="visibleActionTasks.has(message.id)"
                :task="visibleActionTasks.get(message.id)!"
                :class="{
                  'ai-assistant__arrival': answerReveal(message) === 'gradual'
                }"
              />
              <div
                v-for="file in message.projectFiles"
                :key="file.path"
                class="ai-assistant__project-file"
              >
                <button
                  type="button"
                  title="Показать в папке"
                  @click.stop="revealAgentFile(file.path)"
                >
                  {{ file.path }}
                </button>
                <small v-if="file.imageError" role="alert">{{
                  file.imageError
                }}</small>
              </div>
              <AiAgentPhotos
                v-if="message.projectFiles?.length"
                :message="message"
              />
              <MessageBubbleFiles
                v-else-if="message.outputAttachments?.length"
                :message="''"
                :time="message.time"
                :is-pin="message.pinned"
                :is-me-sender="false"
                :is-dialog="true"
                :continues-with-next="true"
                :media="getMessageOutputMedia(message)"
                :data-testid="`AI-Assistant-Message-${message.id}`"
                @set-slider="handleOutputAttachmentClick"
              />
            </div>
            <AiOutgoingMessage
              v-else
              :message="message"
              :caption="getMessageHtml(outgoingCaption(message))"
              :reply-author="
                message.replyTo ? getMessageAuthor(message.replyTo.role) : ''
              "
              :selecting="isSelectionMode && !message.pending"
              :selected="isMessageSelected(message.id)"
              :continues-from-previous="
                continuesOutgoingGroup(message, visibleMessages[index - 1])
              "
              :continues-with-next="
                continuesOutgoingGroup(message, visibleMessages[index + 1])
              "
              @toggle-selection="toggleMessageSelection(message.id)"
            />
            <div
              v-if="
                visibleActionTasks.get(message.id)?.status ===
                  'waiting_approval' ||
                (message.showApproval && !message.approvalState)
              "
              class="ai-assistant__approval"
            >
              <button
                type="button"
                class="ai-assistant__approval-reject"
                @click="handleApproval(message.id, 'rejected')"
              >
                Отклонить
              </button>
              <button
                type="button"
                class="ai-assistant__approval-confirm"
                :disabled="visibleActionTasks.has(message.id) && taskBusy"
                @click="handleApproval(message.id, 'approved')"
              >
                Подтвердить
              </button>
            </div>
            <Teleport v-if="isMessageContextOpen(message.id)" to="body">
              <AIMessageContextMenu
                :visible="isMessageContextOpen(message.id)"
                :position="messageContextPosition"
                :message="message"
                :selected-text="contextMessage?.selectedText"
                :selection-mode="isSelectionMode"
                :selected="isMessageSelected(message.id)"
                :can-delete-selection="canDeleteSelectedMessages"
                @close="closeMessageContextMenu(message.id)"
                @action="handleMessageAction($event, message)"
              />
            </Teleport>
          </div>
        </template>
        <div
          v-if="conversationError"
          class="ai-assistant__thinking"
          role="alert"
        >
          {{ conversationError }}
        </div>
        <div
          v-if="isThinking"
          class="ai-assistant__thinking ai-assistant__progress"
          role="status"
          :aria-live="activeAgentChat ? 'off' : 'polite'"
        >
          <AgentWorkTimeline
            v-if="activeAgentChat?.startedAt != null"
            :key="activeAgentChat.id + ':' + activeAgentChat.startedAt"
            :duration="formatAgentDuration(agentElapsedMs)"
            live
          />
          <span class="ai-assistant__current-stage">
            {{ preparationStatus }}
            <span class="ai-assistant__thinking-dots" aria-hidden="true"
              >•••</span
            >
          </span>
        </div>
      </div>
    </div>

    <div
      v-if="!!activeSession && isShowScrollToBottomButton"
      class="chat__message-bubble__scroll-indicators ai-assistant__scroll-indicators"
    >
      <button
        type="button"
        class="chat__message-bubble__arrow-down"
        data-testid="AI-Assistant-ScrollToBottom"
        aria-label="Перейти к новым сообщениям"
        @click="handleScrollToBottom"
      >
        <Icon :name="IconNameEnum.arrowDown" />
      </button>
    </div>

    <div
      v-if="isSelectionMode"
      class="selected-messages ai-assistant__selected-messages"
    >
      <SelectedMessagesActions
        :count="selectedMessages.length"
        :can-delete="canDeleteSelectedMessages"
        data-testid="AI-Assistant"
        @delete="requestDeleteSelectedMessages"
        @forward="openSelectedMessagesForward"
      />
    </div>

    <div
      v-if="!isSelectionMode && (activeView !== 'agents' || hasDesktopAgentTab)"
      :class="[
        'chat__input emoji-font-host ai-assistant__composer',
        {
          'ai-assistant__composer--can-stop': canStopAgent,
          'ai-assistant__composer--thinking': isThinking
        }
      ]"
    >
      <AiComposerSettings
        ref="composerSettingsRef"
        class="ai-assistant__editor"
        :project="agentProjectSetting"
        :models="composerModels"
        :model="composerModel"
        :efforts="composerEfforts"
        :effort="composerEffort"
        :apply-model="applyComposerModel"
        :apply-effort="applyComposerEffort"
        :directory-pending="isChoosingAgentDirectory"
        :pending="activeView === 'agents' && activeAgentChat?.busy === 'config'"
        :models-loading="
          !composerModels.length &&
          (activeView === 'agents' ? agentModelsLoading : catalogLoading)
        "
        :models-error="
          !composerModels.length
            ? activeView === 'agents'
              ? agentModelsError
              : catalogError
            : ''
        "
        @choose-directory="openAgentDirectory"
        @open="openComposerSettings"
        @retry-models="openComposerSettings"
        @error="reportComposerSettingsError"
      />
      <div
        ref="composerHost"
        class="ai-assistant__editor"
        :inert="activeView === 'agents' && (isChoosingAgentDirectory || !!activeAgentChat?.busy)"
        @change.capture="validateAttachmentSelection"
        @drop.capture="validateAttachmentSelection"
        @paste.capture="validateAttachmentSelection"
        @keydown.enter.capture="handleCompactEnter"
      >
        <ContentEditor
          ref="contentEditorRef"
          v-model="draft"
          :attachment-draft-key="composerKey"
          :suspended="route.type !== RouteTypes.AI"
          :active-attach-file="true"
          :active-send="!!activeForwardDraft"
          :disable-send-on-enter="sendUnavailable"
          @unmount-send="handleSend"
          @unmount-attach-file="queueComposerFiles"
        >
          <template v-if="activeForwardDraft" #action>
            <div class="chat__input__action">
              <ForwardIcon />
              <div class="chat__input__action__blog">
                <h5>{{ activeForwardDraft.title }}</h5>
                <p>{{ activeForwardDraft.preview }}</p>
              </div>
              <Button
                :type="ButtonTypeEnum.ghost"
                :size="SizesEnum.little"
                aria-label="Убрать пересланное сообщение"
                @click="clearActiveForwardDraft"
              >
                <Icon :name="IconNameEnum.crossLarge" />
              </Button>
            </div>
          </template>
          <template v-else-if="editingMessage" #action>
            <div class="chat__input__action">
              <EditIcon />
              <div class="chat__input__action__blog">
                <h5>Редактирование</h5>
                <p>{{ editingMessage.text }}</p>
              </div>
              <Button
                :type="ButtonTypeEnum.ghost"
                :size="SizesEnum.little"
                @click="cancelMessageEdit"
              >
                <Icon :name="IconNameEnum.crossLarge" />
              </Button>
            </div>
          </template>
          <template v-else-if="replyMessage" #action>
            <div class="chat__input__action">
              <ReplyIcon />
              <div class="chat__input__action__blog">
                <h5>В ответ {{ getMessageAuthor(replyMessage.role) }}</h5>
                <p>{{ replyMessage.text }}</p>
              </div>
              <Button
                :type="ButtonTypeEnum.ghost"
                :size="SizesEnum.little"
                @click="cancelMessageReply"
              >
                <Icon :name="IconNameEnum.crossLarge" />
              </Button>
            </div>
          </template>
          <template
            v-for="placement in composerControlPlacements"
            #[placement.slot]
          >
            <div
              v-if="placement.permission && activeView === 'agents' && activeAgentChat?.project?.workspaceId"
              :key="`${placement.slot}-permission`"
              :class="[
                'ai-assistant__permission-control',
                `ai-assistant__permission-control--${placement.variant}`
              ]"
            >
              <Button
                :type="ButtonTypeEnum.ghost"
                :size="SizesEnum.small"
                :class="[
                  'toolbar-button ai-assistant__permission-trigger',
                  `ai-assistant__permission-trigger--${placement.variant}`,
                  { 'mobile-buttons': placement.variant === 'mobile' }
                ]"
                :aria-label="permissionLabel"
                :title="permissionLabel"
                aria-haspopup="menu"
                :aria-expanded="isPermissionMenuOpen"
                @click.stop="togglePermissionMenu"
              >
                <PermissionHandIcon v-if="permissionMode === 'ask'" />
                <PermissionCheckCircleIcon v-else />
                <span>{{ permissionLabel }}</span>
              </Button>
              <div
                v-if="isPermissionMenuOpen"
                class="ai-assistant__permission-menu"
                role="menu"
                aria-label="Изменения в локальной папке"
              >
                <button
                  type="button"
                  role="menuitemradio"
                  :aria-checked="permissionMode === 'automatic'"
                  @click="selectPermission('automatic')"
                >
                  <PermissionCheckCircleIcon />
                  <span>Изменять локальные файлы без запроса</span>
                </button>
                <button
                  type="button"
                  role="menuitemradio"
                  :aria-checked="permissionMode === 'ask'"
                  @click="selectPermission('ask')"
                >
                  <PermissionHandIcon />
                  <span>Подтверждать изменения файлов</span>
                </button>
              </div>
            </div>
            <AiDictationButton
              v-if="placement.variant === 'mobile' && showDictation"
              :key="`${placement.slot}-dictation`"
              mobile
              :disabled="dictationDisabled"
              :label="dictationButtonLabel"
              :phase="dictationPhase"
              @toggle="toggleDictation"
            />
            <Button
              v-if="placement.variant === 'mobile' && canStopAgent"
              :type="ButtonTypeEnum.primary"
              :size="SizesEnum.small"
              class="toolbar-button mobile-buttons ai-assistant__stop-button"
              :key="`${placement.slot}-stop`"
              title="Остановить ответ"
              aria-label="Остановить ответ"
              @click.stop="stopAgentResponse"
            >
              <span class="ai-assistant__stop-square" aria-hidden="true"></span>
            </Button>
          </template>
          <template #desktop-right-action>
            <AiDictationButton
              v-if="showDictation"
              :disabled="dictationDisabled"
              :label="dictationButtonLabel"
              :phase="dictationPhase"
              @toggle="toggleDictation"
            />
            <Button
              v-if="canStopAgent"
              :type="ButtonTypeEnum.primary"
              :size="SizesEnum.small"
              class="toolbar-button ai-assistant__stop-button"
              title="Остановить ответ"
              aria-label="Остановить ответ"
              @click.stop="stopAgentResponse"
            >
              <span class="ai-assistant__stop-square" aria-hidden="true"></span>
            </Button>
          </template>
        </ContentEditor>
      </div>
      <TauriFileDropzone
        v-if="route.type === RouteTypes.AI"
        :target="composerHost"
        :context-key="composerKey"
        test-id="AI-TauriDropzone"
        :on-files-dropped="queueComposerFiles"
        :validate-selection="validateAiAttachments"
      />
    </div>
  </section>

  <ForwardModal
    :open="forwardModalOpen"
    data-testid="AI-MessageForward"
    @unmount-close="closeForwardModal"
    @unmount-select-topic="handleForwardTopic"
    @unmount-select-ai-session="handleForwardAiSession"
  />

  <ConfirmModal
    :open="pendingDeleteMessageIds.length > 0"
    :title="
      pendingDeleteMessageIds.length > 1
        ? 'Удалить сообщения'
        : 'Удалить сообщение'
    "
    description="Удалить выбранные сообщения из истории AI-чата?"
    @unmount-close="cancelDeleteMessages"
    @unmount-confirm="confirmDeleteMessages"
  />

  <ConfirmModal
    :open="isPinnedMessageUnpinModalOpen"
    title="Открепить сообщение"
    description="Вы уверены, что хотите открепить сообщение?"
    @unmount-close="closePinnedMessageUnpinModal"
    @unmount-confirm="confirmPinnedMessageUnpin"
  />
</template>

<script setup lang="ts">
import {
  BackButtonPriority,
  useBackButtonHandler
} from '../../composables/useBackButton';
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch
} from 'vue';
import {
  onKeyStroke,
  useDocumentVisibility,
  useMediaQuery,
  useWindowFocus
} from '@vueuse/core';
import { getIsAppWindowActive } from '../../services/useAppVisibility';
import {
  Button,
  ButtonTypeEnum,
  Checkbox,
  CheckboxCircularEnum,
  ContentEditor,
  Icon,
  IconNameEnum,
  SizesEnum
} from '@pksep/yui';
import AiAvatar from './AiAvatar.vue';
import AiComposerSettings from './AiComposerSettings.vue';
import AiOutgoingMessage from './AiOutgoingMessage.vue';
import { aiMessageCaption } from '../../services/aiConversationAttachments';
import TauriFileDropzone from '../Messages/TauriFileDropzone.vue';
import AiDictationButton from './AiDictationButton.vue';
import { useComposerDictation } from '../../composables/useComposerDictation';
import AiAnswerMarkdown from './AiAnswerMarkdown.vue';
import AgentWorkTimeline from './AgentWorkTimeline.vue';
import { getAiErrorMessage } from '../../services/aiErrorMessages';
import {
  agentChoices,
} from '../../composables/useDesktopAgentChats';
import ChatSummaryIcon from './ChatSummaryIcon.vue';
import TasksSuggestionIcon from './TasksSuggestionIcon.vue';
import PermissionHandIcon from './PermissionHandIcon.vue';
import PermissionCheckCircleIcon from './PermissionCheckCircleIcon.vue';
import AIMessageContextMenu from './AIMessageContextMenu.vue';
import AIActionPipeline from './AIActionPipeline.vue';
import {
  type AiAssistantMessage,
  currentHistoryScope,
  useAiAssistant
} from '../../composables/useAiAssistant';
import {
  navigateBackFromChat,
  navigateToAI,
  useUrlWatcher
} from '../../composables/navigation';
import { RouteTypes } from '../../composables/navigation/useUrlRouting';
import { showErrorNotification } from '../../composables/useNotifications';
import { useContextMenu } from '../../composables/useContextMenu';
import { openMessageDraft } from '../../composables/useMessageDraftTransfer';
import {
  clearAiForwardDraft,
  openAiForwardDraft,
  useAiForwardDraft
} from '../../composables/useAiForwardDraft';
import { useAiMessageSearch } from '../../composables/useAiMessageSearch';
import { useIosPwaFilePicker } from '../../composables/useIosPwaFilePicker';
import { stageAiAttachments } from '../../services/aiAttachments';
import { readForwardedChatFiles } from '../../services/aiForwardAttachments';
import { readAiClipboardImage } from '../../services/aiClipboardImage';
import type { AIMessageReference, AiMessageSource } from '../../types/messages';
import { validateAiAttachments } from '../../services/aiAttachmentLimits';
import { MediaType } from '@pksep/zod-shared-chat';
import {
  getCurrentUserId,
  getHasWebsocketConnection
} from '../../services/useChat';
import { getConfig } from '../../services/useConfig';
import { stripHtml } from '../../utils/stripHtml';
import { sanitizeMessageHtml } from '../../utils/sanitizeMessageHtml';
import {
  aiDraftKey,
  clearAiDraft,
  moveAiDraft,
  readAiDraft,
  writeAiDraft
} from '../../utils/ai-composer-drafts';
import { copyMessageSelection } from '../../utils/copyMessageSelection';
import type { IMedia, ITopic } from '../interfaces/interfaces';
import type { AiAssistantSession } from '../../composables/useAiAssistant';
import { requireAiAccess } from '../../composables/useChatAccess';
import ConfirmModal from '../UI/ConfirmModal.vue';
import EditIcon from '../UI/EditIcon.vue';
import ForwardIcon from '../UI/ForwardIcon.vue';
import ReplyIcon from '../UI/ReplyIcon.vue';
import ForwardModal from '../Messages/ForwardModal.vue';
import SelectedMessagesActions from '../Header/SelectedMessagesActions.vue';
import MessageBubbleFiles from '../Messages/MessageBubbleFiles.vue';
import AiAgentPhotos from './AiAgentPhotos.vue';
import { revealAgentFile } from '../../services/desktop-agent-output';
import PinnedMessageBanner from '../Messages/PinnedMessageBanner.vue';
import { useMessageMedia } from '../Messages/composables/useMessageMedia';
import { downloadNativeFile } from '../../services/useNativeFile';
import { triggerBrowserDownload } from '../../utils/media-download';

interface IContentEditorSendPayload {
  content?: string;
  files?: FileList;
  mediaFiles?: FileList;
}

// Одинаковые кнопки и меню в штатных слотах редактора на обеих ширинах.
const composerControlPlacements = [
  {
    slot: 'mobile-trailing-action',
    variant: 'mobile',
    permission: true
  },
  {
    slot: 'desktop-left-action',
    variant: 'desktop',
    permission: true
  }
] as const;

const AiProductionSurface = defineAsyncComponent(() => import('./AiProductionSurface.vue'));

// Ответы ИИ хранятся как текст, а общий компонент сообщений принимает HTML.
const getMessageHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '<br>');

const {
  sessions,
  refreshConversationDirectory,
  hasDesktopAgentTab,
  activeView,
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
  canStopResponse: canStopAgent,
  streamingAnswerId,
  stopAgentResponse: stopGeneration,
  activeSessionId,
  activeSession,
  pendingMessageNavigation,
  isThinking,
  isResponseBusy,
  visibleMessages,
  preparationStatus,
  conversationError,
  taskBusy,
  resolveActionTask,
  permissionMode,
  responseMode,
  startNewSession,
  selectSession,
  sendMessage,
  sendSuggestedPrompt,
  updateApproval,
  toggleMessagePin,
  deleteMessages,
  editMessageAndResend,
  setViewedSession,
  clearAll
} = useAiAssistant();

const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

type AnswerReveal = 'gradual' | 'instant';

const freshAnswer = ref<{ id: string; reveal: AnswerReveal }>();

// Только начатый здесь ответ сохраняет выделение при поступлении новых частей.
watch(
  streamingAnswerId,
  id => {
    if (id) {
      freshAnswer.value = {
        id,
        reveal: reducedMotion.value ? 'instant' : 'gradual'
      };
    }
  },
  { flush: 'sync' }
);

watch(
  [activeSessionId, reducedMotion],
  ([id, reduced], [previous]) => {
    if (id !== previous) freshAnswer.value = undefined;
    else if (reduced && freshAnswer.value) freshAnswer.value.reveal = 'instant';
  },
  { flush: 'sync' }
);

function stopAgentResponse(): void {
  if (freshAnswer.value) freshAnswer.value.reveal = 'instant';
  stopGeneration();
}

function answerReveal(message: AiAssistantMessage): AnswerReveal | undefined {
  const answer = freshAnswer.value;

  if (
    !answer ||
    (message.requestId ?? message.nativeId) !== answer.id ||
    message.id !== visibleMessages.value.at(-1)?.id ||
    conversationError.value
  )
    return;

  return answer.reveal;
}

const agentShortcuts = [
  {
    label: 'Найти файл',
    prompt: 'Найди в проекте файл ',
    icon: ChatSummaryIcon
  },
  {
    label: 'Изучить проект',
    prompt: 'Объясни структуру проекта и с чего начать знакомство с кодом.',
    icon: TasksSuggestionIcon
  },
  {
    label: 'Разобрать ошибку',
    prompt: 'Найди причину ошибки в проекте: ',
    icon: ChatSummaryIcon
  }
];

const showEmptyConversation = computed<boolean>(
  () =>
    !activeSession.value ||
      (activeView.value === 'agents' &&
        visibleMessages.value.length === 0 &&
        !isThinking.value &&
        !conversationError.value)
);

const applyAgentShortcut = (prompt: string): void => {
  appendToDraft(prompt);
  focusComposer();
};

function refreshResponseModelNames(): void {
  if (activeView.value !== 'agents') void refreshResponseCatalog();
}

watch(
  [
    getCurrentUserId,
    () => getConfig().CHAT_API_DOMAIN,
    () => getConfig().CHAT_MASTRA_URL
  ],
  refreshResponseModelNames,
  { immediate: true }
);
watch(
  [activeView, getHasWebsocketConnection],
  () => void refreshResponseModelNames()
);

const composerModels = computed(() =>
  activeView.value === 'agents'
    ? availableAgentModels.value
    : (responseCatalog.value?.models ?? []).map(({ id, name }) => ({
        value: id,
        name: name.replace(/^(GPT-\d+(?:\.\d+)?)-(?=[A-Za-z])/, '$1 ')
      }))
);
const composerModel = computed<string>(() =>
  activeView.value === 'agents'
    ? preferredAgentModel.value
    : activeResponseModel.value?.id ?? ''
);
const effortTranslations = new Map([
  ['none', 'Без рассуждения'],
  ['minimal', 'Минимальный'],
  ['low', 'Лёгкий'],
  ['default', 'Обычный'],
  ['medium', 'Средний'],
  ['high', 'Высокий'],
  ['xhigh', 'Очень высокий'],
  ['extra high', 'Очень высокий'],
  ['max', 'Максимальный'],
  ['maximum', 'Максимальный'],
  ['off', 'Обычный'],
  ['ultra', 'Ультра']
]);
const composerEfforts = computed(() => {
  const choices =
    activeView.value === 'agents'
      ? agentChoices(availableAgentEffort.value)
      : (activeResponseModel.value?.efforts ?? []).map(value => ({
          value,
          name: value
        }));
  return choices
    .map(({ value, name }) => ({
      value,
      name: effortTranslations.get(name.toLowerCase()) ?? name
    }))
    .sort(
      (a, b) => Number(b.value === 'default') - Number(a.value === 'default')
    );
});
const composerEffort = computed<string>(() => {
  if (activeView.value !== 'agents')
    return modelSelection.value?.effort ?? 'default';
  const selected = preferredAgentEffort.value;
  return composerEfforts.value.some(choice => choice.value === selected)
    ? selected
    : availableAgentEffort.value?.currentValue ?? 'default';
});
const agentProjectSetting = computed(() => {
  if (!hasDesktopAgentTab.value || activeView.value !== 'agents')
    return undefined;

  return {
    directory: activeSession.value?.project?.directory ?? ''
  };
});
const agentElapsedMs = ref(0);
function formatAgentDuration(durationMs: number): string {
  const seconds = Math.max(1, Math.floor(durationMs / 1_000));

  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} мин ${seconds % 60} с` : `${seconds} с`;
}

watch(
  () => activeAgentChat.value?.startedAt,
  (startedAt, _previous, onCleanup): void => {
    if (startedAt == null) return;

    const updateElapsed = (): void => {
      agentElapsedMs.value = Math.max(0, Date.now() - startedAt);
    };

    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1_000);
    onCleanup((): void => window.clearInterval(timer));
  },
  { immediate: true, flush: 'sync' }
);

async function applyComposerModel(value: string): Promise<void> {
  if (activeView.value === 'agents') {
    await setAgentModel(value);
    return;
  }

  setAssistantModel(value);
}

async function applyComposerEffort(value: string): Promise<void> {
  if (activeView.value === 'agents') await setAssistantEffort(value);
  else setChatEffort(value);
}

function reportComposerSettingsError(error: unknown): void {
  showErrorNotification(
    typeof error === 'string' ? error : getAiErrorMessage(error)
  );
}

function openComposerSettings(): void {
  isPermissionMenuOpen.value = false;
  if (activeView.value === 'agents') void refreshAgentModels();
  else void refreshResponseModelNames();
}

function openAgentDirectory(): void {
  void chooseAgentDirectory().catch(reportComposerSettingsError);
}

// Каждый план показан в своём сообщении один раз, в последней сохранённой версии.
// Незавершённые поручения остаются управляемыми, старые итоги — в истории чата.
const visibleActionTasks = computed(() => {
  const plans = new Map<
    string,
    { messageId: string; task: NonNullable<AiAssistantMessage['actionTask']> }
  >();
  for (const message of activeSession.value?.messages || []) {
    const task = message.actionTask;
    if (
      task &&
      (!plans.has(task.id) || plans.get(task.id)!.task.version <= task.version)
    ) {
      plans.set(task.id, { messageId: message.id, task });
    }
  }
  const ordered = [...plans.values()];
  return new Map(ordered.map(({ messageId, task }) => [messageId, task]));
});

const route = useUrlWatcher();
const { activeTarget: activeSearchTarget } = useAiMessageSearch();
const { pendingAiForwardDraft } = useAiForwardDraft();
const assistantRoot = ref<HTMLElement | null>(null);
const contentEditorRef = ref<InstanceType<typeof ContentEditor> | null>(null);
const composerHost = ref<HTMLElement | null>(null);

const queueComposerFiles = async (
  files: FileList | File[],
  onlyMedia: boolean
): Promise<void> => {
  try {
    validateAiAttachments(Array.from(files));
    await contentEditorRef.value?.queueAttachFiles(files, onlyMedia);
  } catch (error) {
    showErrorNotification(error);
  }
};

const photoSearchInput = ref<HTMLInputElement | null>(null);
const photoSearchTypes = ['image/jpeg', 'image/png', 'image/webp'];
const photoSearchPrompt =
  'Найди деталь по этой фотографии через фотопоиск ERP. Покажи найденные карточки со ссылками.';

async function preparePhotoSearch(event: Event): Promise<void> {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement) || input !== photoSearchInput.value) {
    return;
  }

  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  if (!photoSearchTypes.includes(file.type)) {
    showErrorNotification(
      'Для поиска выберите фотографию в формате JPEG, PNG или WebP.'
    );
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showErrorNotification('Для поиска выберите фотографию размером до 10 МБ.');
    return;
  }

  try {
    validateAiAttachments([file]);
    if (!stripHtml(draft.value).includes(photoSearchPrompt)) {
      appendToDraft(photoSearchPrompt);
    }
    await nextTick();
    if (input === photoSearchInput.value) {
      await contentEditorRef.value?.queueAttachFiles([file], true);
    }
  } catch (error) {
    showErrorNotification(error);
  }
}

useIosPwaFilePicker(composerHost, queueComposerFiles, validateAiAttachments);
const scrollRef = ref<HTMLElement | null>(null);
const isShowScrollToBottomButton = ref(false);
const highlightedMessageId = ref<string | null>(null);
const currentPinnedMessageId = ref<string | null>(null);
const isPinnedMessageUnpinModalOpen = ref(false);
const isNearBottom = ref(true);
const isPermissionMenuOpen = ref(false);
const composerSettingsRef = ref<InstanceType<typeof AiComposerSettings> | null>(
  null
);
const isUploadingAttachments = ref(false);
const contextMessage = ref<{
  message: AiAssistantMessage;
  selectedText: string;
} | null>(null);
const selectedMessageIds = ref<Set<string>>(new Set());
const replyMessage = ref<(Pick<AiAssistantMessage, 'role' | 'text'> & { source?: AiMessageSource; forwardTitle?: string }) | null>(
  null
);
const editingMessage = ref<AiAssistantMessage | null>(null);

type ComposerDraft = {
  editText: string;
  reply: typeof replyMessage.value;
  editing: typeof editingMessage.value;
  files: File[];
  mediaFiles: File[];
};

const composerKey = computed(() =>
  aiDraftKey(
    currentHistoryScope(),
    activeSessionId.value ??
      (activeView.value === 'agents' ? 'new-agent' : 'new-chat')
  )
);

const editText = ref('');
const storedDraft = computed(() =>
  readAiDraft(composerKey.value, sanitizeMessageHtml)
);
const draft = computed<string>({
  get: () =>
    editingMessage.value ? editText.value : storedDraft.value?.html ?? '',
  set: (html: string): void => {
    if (editingMessage.value) editText.value = html;
    else writeAiDraft(composerKey.value, html);
  }
});

const appendToDraft = (text: string): void => {
  const html = `<p>${getMessageHtml(text)}</p>`;
  draft.value = stripHtml(draft.value).trim() ? draft.value + html : html;
};
const {
  phase: dictationPhase,
  disabled: dictationDisabled,
  label: dictationButtonLabel,
  toggle: toggleDictation
} = useComposerDictation({
  context: () => [route.value.type, activeView.value, composerKey.value],
  mode: () => responseMode.value,
  onText: text => {
    appendToDraft(text);
    focusComposer();
  }
});

const composerDrafts = new Map<string, ComposerDraft>();
const composerSubmissions = new Map<string, { key: string }>();
let selectingSubmissionSession: { key: string } | undefined;

/** Возвращает непринятые файлы штатному редактору только в их исходном чате. */
const restoreComposerFiles = async (key: string) => {
  await nextTick();
  if (
    !isAssistantMounted ||
    composerKey.value !== key ||
    !contentEditorRef.value
  )
    return;
  const saved = composerDrafts.get(key);
  if (!saved || (!saved.files.length && !saved.mediaFiles.length)) return;
  for (const kind of ['files', 'mediaFiles'] as const) {
    if (
      !isAssistantMounted ||
      composerKey.value !== key ||
      !contentEditorRef.value
    )
      return;
    const files = [...saved[kind]];
    if (!files.length) continue;
    try {
      await contentEditorRef.value.queueAttachFiles(
        files,
        kind === 'mediaFiles'
      );
      saved[kind].splice(0, files.length);
    } catch (error) {
      showErrorNotification(error);
      return;
    }
  }
};
const forwardModalOpen = ref(false);
const forwardMessages = ref<AiAssistantMessage[]>([]);
let forwardTopicRequest: AbortController | undefined;
const pendingDeleteMessageIds = ref<string[]>([]);
const activeForwardDraft = computed(() =>
  pendingAiForwardDraft.value?.sessionId === activeSessionId.value
    ? pendingAiForwardDraft.value
    : null
);

const compactComposer = useMediaQuery('(max-width: 768px)');
const showDictation = computed<boolean>(
  () =>
    !compactComposer.value ||
    !!dictationPhase.value ||
    (!stripHtml(draft.value) &&
      !activeForwardDraft.value &&
      !canStopAgent.value)
);

const sendUnavailable = computed<boolean>(() => {
  const canWaitForHistory = activeView.value === 'chat' && !editingMessage.value;
  const busy = canWaitForHistory ? isResponseBusy.value : isThinking.value;

  return (
    busy ||
    isUploadingAttachments.value ||
    (activeView.value === 'agents' &&
      (isChoosingAgentDirectory.value || !!activeAgentChat.value?.busy))
  );
});

function handleCompactEnter(event: KeyboardEvent): void {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    !event.code ||
    event.shiftKey ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    !window.matchMedia('(max-width: 480px) and (pointer: fine)').matches ||
    !(event.target instanceof Node) ||
    !contentEditorRef.value?.editor?.view.dom.contains(event.target) ||
    sendUnavailable.value
  )
    return;

  const send = composerHost.value?.querySelector<HTMLButtonElement>(
    '.right-buttons button.toolbar-button.right'
  );
  if (!send?.getClientRects().length || send.disabled) return;

  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) send.click();
}

const {
  isOpen: messageContextOpen,
  position: messageContextPosition,
  openActivePopover: openMessageContextPopover,
  closeActivePopover: closeMessageContextPopover
} = useContextMenu();
let isMenuSyncInProgress = false;
let composerFocusFrame: number | null = null;
let messageHighlightTimeoutId: number | null = null;
let isAssistantMounted = false;
const { getFullMediaPath } = useMessageMedia();

const pinnedMessages = computed(() =>
  (activeSession.value?.messages || []).filter(message => message.pinned)
);
const currentPinnedMessage = computed(() => {
  const messages = pinnedMessages.value;
  if (messages.length === 0) return null;

  return (
    messages.find(message => message.id === currentPinnedMessageId.value) ||
    messages[messages.length - 1]
  );
});
const currentPinnedMessagePreview = computed(() =>
  stripHtml(currentPinnedMessage.value?.text || 'Вложение')
);

/** Преобразует постоянные AI-вложения в тот же формат, который использует обычное сообщение чата. */
const getMessageOutputMedia = (message: AiAssistantMessage): IMedia[] =>
  (message.outputAttachments || []).map(attachment => ({
    id: attachment.id,
    type: MediaType.File,
    path: attachment.path,
    thumbnailPath: attachment.thumbnailPath,
    originName: attachment.name,
    size: attachment.size
  })) as IMedia[];

/** Скачивает AI-файл тем же объектным путём медиа-хранилища, что и обычные вложения. */
const handleOutputAttachmentClick = async (
  medias: IMedia[],
  index = 0
): Promise<void> => {
  const media = medias[index];
  if (!media?.path) return;
  if (await downloadNativeFile(media)) return;
  triggerBrowserDownload(
    getFullMediaPath(media, false),
    media.originName || 'file'
  );
};

type AIMessageMenuAction =
  | 'reply'
  | 'forward'
  | 'edit'
  | 'togglePin'
  | 'select'
  | 'delete'
  | 'forwardSelection'
  | 'cancelSelection'
  | 'deleteSelection';

const selectedMessages = computed(() =>
  (activeSession.value?.messages || []).filter(message =>
    selectedMessageIds.value.has(message.id)
  )
);
const isSelectionMode = computed(() => selectedMessages.value.length > 0);
const canDeleteSelectedMessages = computed(
  () =>
    selectedMessages.value.length > 0 &&
    selectedMessages.value.every(message => message.role === 'user')
);
const permissionLabel = computed(() =>
  permissionMode.value === 'ask'
    ? 'Файлы с подтверждением'
    : 'Файлы без запроса'
);

function outgoingCaption(message: AiAssistantMessage): string {
  const caption = aiMessageCaption(message);
  const title = message.replyTo?.forwardTitle;
  return title && message.replyTo?.source && caption.startsWith(title + '\n\n')
    ? caption.slice(title.length + 2)
    : caption;
}
const formatConversationDate = (timestamp?: number): string =>
  new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long'
  }).format(new Date(timestamp ?? Date.now()));

const isNewConversationDay = (
  message: AiAssistantMessage,
  previous?: AiAssistantMessage
): boolean =>
  !previous ||
  new Date(message.timestamp ?? Date.now()).toDateString() !==
    new Date(previous.timestamp ?? Date.now()).toDateString();

function continuesOutgoingGroup(
  message: AiAssistantMessage,
  adjacent?: AiAssistantMessage
): boolean {
  return (
    adjacent?.role === 'user' &&
    !message.replyTo &&
    !adjacent.replyTo &&
    !isNewConversationDay(message, adjacent)
  );
}

/** Возвращает фокус, не меняя выделение пользователя в уже активном редакторе. */
const focusComposer = (keepMessageSelection = false): void => {
  if (!isAssistantMounted) return;

  void nextTick(() => {
    if (composerFocusFrame !== null) {
      window.cancelAnimationFrame(composerFocusFrame);
    }

    composerFocusFrame = window.requestAnimationFrame(() => {
      composerFocusFrame = null;

      if (
        !isAssistantMounted ||
        route.value.type !== RouteTypes.AI ||
        isSelectionMode.value ||
        forwardModalOpen.value ||
        pendingDeleteMessageIds.value.length > 0
      ) {
        return;
      }

      if (
        keepMessageSelection &&
        scrollRef.value &&
        getSelectedMessageText(scrollRef.value)
      )
        return;

      const editor = contentEditorRef.value?.editor;
      if (editor) {
        if (!editor.isDestroyed && !editor.view.hasFocus()) {
          // Кадр уже наступил: второй отложенный focus может сбросить новое выделение.
          editor.commands.setTextSelection(editor.state.doc.content.size);
          editor.view.focus();
        }
        return;
      }

      contentEditorRef.value?.focus();
    });
  });
};

/** Возвращает фокус после выбора файла в основном или модальном композере. */
const handleComposerFileChange = (event: Event): void => {
  const input = event.target;

  if (
    route.value.type !== RouteTypes.AI ||
    !(input instanceof HTMLInputElement) ||
    input.type !== 'file' ||
    !input.files?.length
  ) {
    return;
  }

  const belongsToAiComposer = Boolean(
    input.closest('.ai-assistant') || input.closest('.attach-modal-container')
  );

  if (belongsToAiComposer) focusComposer();
};

const clipboardLifetime = new AbortController();

const handleImagePaste = (event: ClipboardEvent): void => {
  const data = event.clipboardData;
  const target = event.target;
  const host = composerHost.value;

  if (
    event.defaultPrevented ||
    !data ||
    route.value.type !== RouteTypes.AI ||
    !host?.getClientRects().length ||
    !(target instanceof HTMLElement) ||
    document.querySelector('dialog:modal') ||
    target.closest('input, textarea, select') ||
    ((target.isContentEditable || target.closest('[role="textbox"]')) &&
      !host.contains(target))
  )
    return;

  const pendingImage = readAiClipboardImage(data, clipboardLifetime.signal);
  if (!pendingImage) {
    if (
      !(host.contains(target) && target.isContentEditable) &&
      Array.from(data.files).some(file => file.type.startsWith('image/'))
    ) {
      event.preventDefault();
      void queueComposerFiles(data.files, true);
    }
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  const key = composerKey.value;
  void pendingImage
    .then(async (file): Promise<void> => {
      if (!isAssistantMounted) return;
      if (key === composerKey.value) {
        await queueComposerFiles([file], true);
      } else {
        validateAiAttachments([file]);
        composerDrafts.get(key)?.mediaFiles.push(file);
      }
    })
    .catch((error: unknown) => {
      if (isAssistantMounted) showErrorNotification(error);
    });
};

const getEmojiButton = (
  target: EventTarget | null
): HTMLButtonElement | null =>
  target instanceof Element
    ? target.closest<HTMLButtonElement>('.v3-emojis button')
    : null;

const prepareEmojiDrag = (event: PointerEvent): void => {
  if (event.pointerType === 'touch') return;

  const button = getEmojiButton(event.target);
  if (button) button.draggable = true;
};

const handleEmojiDragStart = (event: DragEvent): void => {
  const button = getEmojiButton(event.target);
  const emoji = button?.textContent?.trim();

  if (!button || !emoji || !event.dataTransfer) return;

  event.dataTransfer.effectAllowed = 'copy';
  event.dataTransfer.setData('text/plain', emoji);
  button.classList.add('ai-assistant__emoji--dragging');
};

const handleEmojiDragEnd = (event: DragEvent): void => {
  getEmojiButton(event.target)?.classList.remove(
    'ai-assistant__emoji--dragging'
  );
};

const runMenuSync = (action: () => void): void => {
  isMenuSyncInProgress = true;
  try {
    action();
  } finally {
    isMenuSyncInProgress = false;
  }
};

const closeEmojiPicker = (root: HTMLElement): boolean => {
  const openPicker = Array.from(
    root.querySelectorAll<HTMLElement>('.smile-button .emoji-picker--open')
  ).find(picker => picker.getClientRects().length > 0);

  const trigger = openPicker?.closest<HTMLButtonElement>('.smile-button');
  if (!trigger) return false;
  runMenuSync(() => trigger.click());
  return true;
};

const closeAttachmentPopover = (root: HTMLElement): void => {
  const trigger = root.querySelector<HTMLButtonElement>(
    '.popover-yui-kit__wrapper.active-yui-kit .attach-file-button'
  );

  if (trigger) runMenuSync(() => trigger.click());
};

const handleExclusiveMenuClick = (event: MouseEvent): void => {
  if (isMenuSyncInProgress || !(event.target instanceof Element)) return;

  const root = event.currentTarget as HTMLElement;
  const target = event.target;

  if (target.closest('.v3-emojis button')) {
    focusComposer();
    return;
  }

  if (target.closest('.attach-file-button')) {
    isPermissionMenuOpen.value = false;
    composerSettingsRef.value?.close();
    closeEmojiPicker(root);
    return;
  }

  if (target.closest('.smile-button') && !target.closest('.emoji-picker')) {
    isPermissionMenuOpen.value = false;
    composerSettingsRef.value?.close();
    closeAttachmentPopover(root);
    return;
  }

  if (target.closest('.ai-assistant__permission-trigger')) {
    composerSettingsRef.value?.close();
    closeEmojiPicker(root);
    closeAttachmentPopover(root);
  }

  if (target.closest('.ai-assistant__response-trigger')) {
    isPermissionMenuOpen.value = false;
    closeEmojiPicker(root);
    closeAttachmentPopover(root);
  }
};

const SCROLL_TO_BOTTOM_BUTTON_THRESHOLD_PX = 24;

/** Синхронизирует кнопку перехода вниз с фактическим положением прокрутки. */
const handleScroll = (): void => {
  const container = scrollRef.value;
  if (!container) return;

  const distanceFromBottom = Math.max(
    0,
    container.scrollHeight - container.clientHeight - container.scrollTop
  );
  const hasScrollableContent = container.scrollHeight > container.clientHeight;
  const shouldShowButton =
    hasScrollableContent &&
    distanceFromBottom > SCROLL_TO_BOTTOM_BUTTON_THRESHOLD_PX;

  isShowScrollToBottomButton.value = shouldShowButton;
  isNearBottom.value = !shouldShowButton;
};

const scrollToBottom = async (smooth = false): Promise<void> => {
  await nextTick();
  const container = scrollRef.value;
  if (!container) return;

  container.scrollTo({
    top: container.scrollHeight,
    behavior: smooth ? 'smooth' : 'auto'
  });
  isShowScrollToBottomButton.value = false;
  isNearBottom.value = true;
};

const onAnswerLayout = (messageId: string): void => {
  if (isNearBottom.value && visibleMessages.value.at(-1)?.id === messageId && !activeSearchTarget.value) {
    void scrollToBottom();
  }
};

const handleScrollToBottom = (): void => {
  void scrollToBottom(true);
};

const clearMessageHighlight = (): void => {
  if (messageHighlightTimeoutId !== null) {
    window.clearTimeout(messageHighlightTimeoutId);
    messageHighlightTimeoutId = null;
  }

  highlightedMessageId.value = null;
};

/** Переходит к AI-сообщению и выделяет его так же, как цель перехода в обычном чате. */
const navigateToAiMessage = async (
  messageId: string,
  behavior: 'auto' | 'smooth' = 'smooth'
): Promise<boolean> => {
  clearMessageHighlight();
  highlightedMessageId.value = messageId;
  await nextTick();

  const container = scrollRef.value;
  const messageElement = Array.from(
    container?.querySelectorAll<HTMLElement>('[data-message-id]') || []
  ).find(element => element.dataset.messageId === messageId);

  if (!messageElement || !container) {
    highlightedMessageId.value = null;
    return false;
  }

  const messageBounds = messageElement.getBoundingClientRect();
  container.scrollTo({
    top:
      container.scrollTop +
      messageBounds.top -
      container.getBoundingClientRect().top -
      (container.clientHeight - messageBounds.height) / 2,
    behavior
  });
  messageHighlightTimeoutId = window.setTimeout(() => {
    if (highlightedMessageId.value === messageId) {
      highlightedMessageId.value = null;
    }
    messageHighlightTimeoutId = null;
  }, 3400);

  return true;
};

watch(
  [pendingMessageNavigation, () => activeSession.value?.messages],
  async (): Promise<void> => {
    const target = pendingMessageNavigation.value;
    if (!target || target.sessionId !== activeSessionId.value) return;
    const message = activeSession.value?.messages.find(
      item => item.nativeId === target.messageId || item.id === target.messageId
    );
    if (message && (await navigateToAiMessage(message.id)))
      pendingMessageNavigation.value = null;
  },
  { immediate: true }
);

/** Переходит к показанному закрепу и подготавливает следующий закреп для навигации. */
const handlePinnedMessageClick = (): void => {
  const message = currentPinnedMessage.value;
  const messages = pinnedMessages.value;
  if (!message || messages.length === 0) return;

  void navigateToAiMessage(message.id);
  const currentIndex = messages.findIndex(item => item.id === message.id);
  const nextIndex = (currentIndex - 1 + messages.length) % messages.length;
  currentPinnedMessageId.value = messages[nextIndex]?.id || null;
};

const openPinnedMessageUnpinModal = (): void => {
  isPinnedMessageUnpinModalOpen.value = true;
};

const closePinnedMessageUnpinModal = (): void => {
  isPinnedMessageUnpinModalOpen.value = false;
};

const confirmPinnedMessageUnpin = async (): Promise<void> => {
  const message = currentPinnedMessage.value;
  closePinnedMessageUnpinModal();
  if (!message) return;

  try {
    await toggleMessagePin(message.id);
    if (currentPinnedMessageId.value === message.id) {
      currentPinnedMessageId.value = null;
    }
  } catch (error) {
    showErrorNotification(error);
  } finally {
    focusComposer();
  }
};

const scrollOpenedChatToBottom = async (): Promise<void> => {
  isNearBottom.value = true;
  await scrollToBottom();
  requestAnimationFrame(() => {
    void scrollToBottom();
  });
};

/** Возвращает понятное имя автора AI-сообщения. */
const getMessageAuthor = (role: AiAssistantMessage['role']): string =>
  role === 'user' ? 'Вы' : 'СЭПи';

/** Проверяет, открыто ли контекстное меню конкретного AI-сообщения. */
const isMessageContextOpen = (messageId: string): boolean =>
  Boolean(messageContextOpen.value[`ai-message:${messageId}`]);

/** Закрывает контекстное меню AI-сообщения и очищает выбранный фрагмент. */
const closeMessageContextMenu = (messageId?: string): void => {
  closeMessageContextPopover(messageId ? `ai-message:${messageId}` : undefined);
  contextMessage.value = null;
};

/** Возвращает выделенный текст, только если он находится внутри сообщения. */
const getSelectedMessageText = (element: HTMLElement): string => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return '';

  const range = selection.getRangeAt(0);
  if (
    !element.contains(range.startContainer) ||
    !element.contains(range.endContainer)
  ) {
    return '';
  }

  return selection.toString().trim();
};

/** Открывает меню сообщения и запоминает выделенный пользователем фрагмент. */
const handleMessageContextMenu = (
  message: AiAssistantMessage,
  event: MouseEvent
): void => {
  if (isSelectionMode.value && !isMessageSelected(message.id)) {
    event.preventDefault();
    return;
  }

  const element = event.currentTarget as HTMLElement;
  contextMessage.value = {
    message,
    selectedText: getSelectedMessageText(element)
  };
  openMessageContextPopover(`ai-message:${message.id}`, event);
};

/** Проверяет, выбрано ли сообщение в режиме групповых действий. */
const isMessageSelected = (messageId: string): boolean =>
  selectedMessageIds.value.has(messageId);

/** Добавляет или удаляет сообщение из текущего выбора. */
const toggleMessageSelection = (messageId: string): void => {
  const nextIds = new Set(selectedMessageIds.value);
  if (nextIds.has(messageId)) nextIds.delete(messageId);
  else nextIds.add(messageId);
  selectedMessageIds.value = nextIds;
};

/** Обрабатывает нажатие по сообщению, когда включён групповой выбор. */
const handleMessageSelectionClick = (
  message: AiAssistantMessage,
  event: MouseEvent
): void => {
  if (!isSelectionMode.value) return;
  const target = event.target;
  if (target instanceof Element && target.closest('button, a, input')) return;
  toggleMessageSelection(message.id);
};

/** Завершает режим группового выбора AI-сообщений. */
const clearMessageSelection = (): void => {
  selectedMessageIds.value = new Set();
  focusComposer();
};

onKeyStroke('Escape', event => {
  if (
    event.defaultPrevented ||
    route.value.type !== RouteTypes.AI ||
    !isSelectionMode.value ||
    forwardModalOpen.value ||
    pendingDeleteMessageIds.value.length ||
    contextMessage.value ||
    document.querySelector('dialog[open]')
  ) {
    return;
  }

  clearMessageSelection();
});

useBackButtonHandler(
  () => route.value.type === RouteTypes.AI,
  () => {
    if (assistantRoot.value && closeEmojiPicker(assistantRoot.value)) return;
    if (isSelectionMode.value) clearMessageSelection();
    else navigateBackFromChat(route.value);
  },
  BackButtonPriority.navigation
);

/** Подготавливает ответ на сообщение или выделенный фрагмент. */
const startMessageReply = (message: AiAssistantMessage): void => {
  replyMessage.value = {
    ...message,
    text: contextMessage.value?.selectedText || message.text
  };
  editingMessage.value = null;
  focusComposer();
};

/** Переносит пользовательский запрос в редактор для изменения и повторного запуска. */
const startMessageEdit = (message: AiAssistantMessage): void => {
  if (message.role !== 'user') return;
  editingMessage.value = message;
  replyMessage.value = message.replyTo
    ? { ...message.replyTo, text: message.replyTo.content }
    : null;
  draft.value = message.text;
  focusComposer();
};

/** Отменяет редактирование AI-сообщения. */
const cancelMessageEdit = (): void => {
  editText.value = '';
  editingMessage.value = null;
  replyMessage.value = null;
  focusComposer();
};

/** Убирает ответ на сообщение и оставляет пользователя в поле ввода. */
const cancelMessageReply = (): void => {
  replyMessage.value = null;
  focusComposer();
};

/** Убирает пересланный контекст текущего AI-чата и возвращает ввод. */
const clearActiveForwardDraft = (): void => {
  const sessionId = activeForwardDraft.value?.sessionId;
  if (sessionId) clearAiForwardDraft(sessionId);
  focusComposer();
};

/** Открывает выбор получателя для одного AI-сообщения. */
const openMessageForward = (message: AiAssistantMessage): void => {
  forwardMessages.value = [
    {
      ...message,
      text: contextMessage.value?.selectedText || message.text
    }
  ];
  forwardModalOpen.value = true;
};

/** Открывает выбор получателя для всех выбранных AI-сообщений. */
const openSelectedMessagesForward = (): void => {
  if (selectedMessages.value.length === 0) return;
  forwardMessages.value = [...selectedMessages.value];
  forwardModalOpen.value = true;
};

/** Закрывает выбор получателя и очищает подготовленную пересылку. */
const closeForwardModal = (): void => {
  forwardTopicRequest?.abort();
  forwardModalOpen.value = false;
  forwardMessages.value = [];
  focusComposer();
};

/** Формирует понятный текст пересылки без внутренних идентификаторов. */
const formatForwardDraft = (messages: AiAssistantMessage[]): string =>
  [
    'Переслано из ИИ-Ассистента',
    ...messages.map(
      message => `${getMessageAuthor(message.role)}:\n${message.text.trim()}`
    )
  ].join('\n\n');

/** Переносит выбранные AI-сообщения в редактор указанного обычного чата. */
const handleForwardTopic = async (topic: ITopic): Promise<void> => {
  if (forwardMessages.value.length === 0) return;
  if (!activeSessionId.value) return;
  const threadId = activeSessionId.value;
  const messages = [...forwardMessages.value];
  if (activeSession.value?.kind === 'agent') {
    openMessageDraft(topic, formatForwardDraft(messages));
    closeForwardModal();
    clearMessageSelection();
    return;
  }
  forwardTopicRequest?.abort();
  const request = new AbortController();
  forwardTopicRequest = request;
  try {
    const { fetchAiConversationInfo } = await import(
      '../../services/aiConversationInfo'
    );
    const info = await fetchAiConversationInfo(
      threadId,
      undefined,
      request.signal
    );
    if (request.signal.aborted || activeSessionId.value !== threadId) return;
    openMessageDraft(topic, formatForwardDraft(messages), {
      threadId: info.threadId,
      ownerId: info.ownerId,
      organizationId: info.organizationId,
      title: info.title || activeSession.value?.title || 'СЭПи'
    });
  } catch {
    if (request.signal.aborted) return;
    showErrorNotification(
      'Не удалось проверить исходный ИИ-диалог. Повторите пересылку позже.'
    );
    return;
  } finally {
    if (forwardTopicRequest === request) forwardTopicRequest = undefined;
  }
  closeForwardModal();
  clearMessageSelection();
};

/** Переносит сообщение в выбранный AI-чат и оставляет поле для поручения. */
const handleForwardAiSession = (session: AiAssistantSession): void => {
  if (forwardMessages.value.length === 0) return;

  editingMessage.value = null;
  replyMessage.value = null;
  openAiForwardDraft(session, forwardMessages.value);
  closeForwardModal();
  clearMessageSelection();
};

/** Запрашивает подтверждение удаления одного пользовательского сообщения. */
const requestDeleteMessage = (message: AiAssistantMessage): void => {
  if (message.role === 'user') pendingDeleteMessageIds.value = [message.id];
};

/** Запрашивает подтверждение удаления выбранных пользовательских сообщений. */
const requestDeleteSelectedMessages = (): void => {
  if (!canDeleteSelectedMessages.value) return;
  pendingDeleteMessageIds.value = selectedMessages.value.map(
    message => message.id
  );
};

/** Закрывает подтверждение удаления без потери готовности к вводу. */
const cancelDeleteMessages = (): void => {
  pendingDeleteMessageIds.value = [];
  focusComposer();
};

/** Применяет решение по действию агента и возвращает пользователя к вводу. */
const handleApproval = async (
  messageId: string,
  state: 'approved' | 'rejected'
): Promise<void> => {
  try {
    const task = visibleActionTasks.value.get(messageId);
    if (task?.status === 'waiting_approval') {
      await resolveActionTask(
        task.id,
        state === 'approved' ? 'approve' : 'cancel'
      );
    } else {
      await updateApproval(messageId, state);
    }
  } finally {
    focusComposer();
  }
};

/** Удаляет подтверждённые сообщения; отказ сервера не подменяется локальным успехом. */
const confirmDeleteMessages = async (): Promise<void> => {
  const messageIds = [...pendingDeleteMessageIds.value];
  pendingDeleteMessageIds.value = [];
  try {
    await deleteMessages(messageIds);
    clearMessageSelection();
  } catch (error) {
    showErrorNotification(error);
  } finally {
    focusComposer();
  }
};

/** Выполняет выбранное пользователем действие контекстного меню. */
const handleMessageAction = async (
  action: AIMessageMenuAction,
  message: AiAssistantMessage
): Promise<void> => {
  try {
    if (action === 'reply') startMessageReply(message);
    else if (action === 'forward') openMessageForward(message);
    else if (action === 'edit') startMessageEdit(message);
    else if (action === 'togglePin') {
      const wasPinned = Boolean(message.pinned);
      await toggleMessagePin(message.id);
      currentPinnedMessageId.value = wasPinned ? null : message.id;
      focusComposer();
    } else if (action === 'select') toggleMessageSelection(message.id);
    else if (action === 'delete') requestDeleteMessage(message);
    else if (action === 'forwardSelection') openSelectedMessagesForward();
    else if (action === 'cancelSelection') clearMessageSelection();
    else if (action === 'deleteSelection') requestDeleteSelectedMessages();
  } catch (error) {
    showErrorNotification(error);
  }
};

/** Останавливает недопустимый выбор ещё до добавления файлов в редактор. */
const validateAttachmentSelection = (event: Event): void => {
  const files =
    event instanceof DragEvent
      ? event.dataTransfer?.files
      : event instanceof ClipboardEvent
        ? event.clipboardData?.files
        : event.target instanceof HTMLInputElement &&
            event.target.type === 'file'
          ? event.target.files
          : undefined;
  if (!files?.length) return;
  try {
    validateAiAttachments(Array.from(files));
  } catch (error) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.target instanceof HTMLInputElement) event.target.value = '';
    showErrorNotification(
      error instanceof Error
        ? error.message
        : 'Не удалось проверить вложения. Выберите файлы заново.'
    );
  }
};

const handleSend = async (
  payload?: IContentEditorSendPayload
): Promise<void> => {
  const submittedVersion = storedDraft.value;
  const submittedDraft = draft.value;
  const submittedHtml =
    payload?.content ??
    contentEditorRef.value?.editor?.getHTML() ??
    submittedDraft;
  const value = stripHtml(submittedHtml);
  const submittedForwardDraft = activeForwardDraft.value;
  const forwardPrompt =
    value || (submittedForwardDraft?.media?.length
      ? 'Прочитай пересланные вложения и кратко изложи их содержание.'
      : '');
  const submittedReply = replyMessage.value;
  const replyTo: AIMessageReference | undefined = submittedForwardDraft?.origin
    ? { role: 'user', content: submittedForwardDraft.preview, source: submittedForwardDraft.origin, forwardTitle: submittedForwardDraft.title }
    : submittedReply
      ? { role: submittedReply.role, content: submittedReply.text, source: submittedReply.source, forwardTitle: submittedReply.forwardTitle }
      : undefined;
  const editedMessage = editingMessage.value;
  const regularFiles = payload?.files ? Array.from(payload.files) : [];
  const mediaFiles = payload?.mediaFiles ? Array.from(payload.mediaFiles) : [];
  const files = [...mediaFiles, ...regularFiles];
  if (!value && files.length === 0 && !submittedForwardDraft) return;
  const attempt = { key: composerKey.value };
  const keepFiles = () => {
    const saved = composerDrafts.get(attempt.key) ?? {
      editText: editedMessage ? submittedHtml : '',
      reply: submittedReply,
      editing: editedMessage,
      files: [],
      mediaFiles: []
    };
    saved.files.push(...regularFiles);
    saved.mediaFiles.push(...mediaFiles);
    composerDrafts.set(attempt.key, saved);
    return restoreComposerFiles(attempt.key);
  };
  if (isUploadingAttachments.value) {
    await keepFiles();
    return;
  }
  let accepted = false;
  const releaseBusy = () => {
    if (composerSubmissions.get(attempt.key) === attempt)
      composerSubmissions.delete(attempt.key);
    isUploadingAttachments.value = composerSubmissions.has(composerKey.value);
  };
  const onAccepted = (): void => {
    accepted = true;
    releaseBusy();
    // Пользователь мог дописать новый текст во время подготовки. Не затираем его.
    if (isAssistantMounted && composerKey.value === attempt.key) {
      const editor = contentEditorRef.value?.editor;
      if (
        (editedMessage || storedDraft.value === submittedVersion) &&
        (draft.value === submittedDraft || draft.value === submittedHtml) &&
        (!editor || editor.getHTML() === submittedHtml) &&
        replyMessage.value === submittedReply &&
        editingMessage.value === editedMessage &&
        activeForwardDraft.value === submittedForwardDraft
      ) {
        editor?.commands.clearContent(false);
        draft.value = '';
        if (replyMessage.value === submittedReply) replyMessage.value = null;
        if (editingMessage.value === editedMessage) editingMessage.value = null;
      }
      void scrollToBottom();
    } else {
      const saved = composerDrafts.get(attempt.key);

      if (!editedMessage) clearAiDraft(attempt.key, submittedVersion);

      if (
        saved &&
        (!editedMessage ||
          saved.editText === submittedDraft ||
          saved.editText === submittedHtml) &&
        saved.reply === submittedReply &&
        saved.editing === editedMessage
      ) {
        saved.editText = '';
        saved.reply = null;
        saved.editing = null;
      }
    }
    if (
      submittedForwardDraft &&
      pendingAiForwardDraft.value === submittedForwardDraft
    )
      clearAiForwardDraft(submittedForwardDraft.sessionId);
  };
  composerSubmissions.set(attempt.key, attempt);
  isUploadingAttachments.value = true;
  const forwardStillCurrent = (): boolean =>
    !submittedForwardDraft?.media?.length ||
    (activeForwardDraft.value === submittedForwardDraft &&
      !!submittedForwardDraft.historyScope &&
      submittedForwardDraft.historyScope === currentHistoryScope());

  try {
    if (submittedForwardDraft?.media?.length) {
      if (!forwardStillCurrent())
        throw new Error('Перешлите файл из текущей учётной записи.');

      const forwarded = await readForwardedChatFiles(submittedForwardDraft.media, files);
      if (!isAssistantMounted || composerKey.value !== attempt.key || !forwardStillCurrent()) return;
      files.unshift(...forwarded);
    }

    if (activeView.value === 'agents') {
      if (
        isChoosingAgentDirectory.value ||
        activeAgentChat.value?.busy ||
        isThinking.value
      )
        return;

      if (!activeAgentChat.value?.connected && !activeSession.value?.project) {
        const connected = await chooseAgentDirectory((activate): void => {
          selectingSubmissionSession = attempt;
          try {
            activate();
          } finally {
            selectingSubmissionSession = undefined;
          }
        });
        if (
          !connected?.connected ||
          !isAssistantMounted ||
          activeView.value !== 'agents' ||
          activeSessionId.value !== connected.id
        )
          return;
      }

      if (!forwardStillCurrent()) return;
      const text = submittedForwardDraft
        ? [submittedForwardDraft.context, forwardPrompt].filter(Boolean).join('\n\n')
        : value;
      await sendAgentMessage(
        text,
        files,
        replyTo,
        onAccepted,
        editedMessage?.id
      );
      return;
    }
    const attachments = files.length > 0 ? await stageAiAttachments(files) : [];
    if (!isAssistantMounted || composerKey.value !== attempt.key || !forwardStillCurrent()) return;
    const visibleValue = submittedForwardDraft
      ? [submittedForwardDraft.context, value].filter(Boolean).join('\n\n')
      : value;
    const modelValue = submittedForwardDraft
      ? [
          'Используй пересланное сообщение как контекст для поручения.',
          submittedForwardDraft.context,
          forwardPrompt
            ? `Поручение пользователя:\n${forwardPrompt}`
            : 'Поручение пользователя:\nПроанализируй сообщение и предложи дальнейшие действия.'
        ].join('\n\n')
      : undefined;
    let request: Promise<unknown>;
    selectingSubmissionSession = attempt;
    try {
      request = editedMessage
        ? editMessageAndResend(
            editedMessage.id,
            visibleValue,
            attachments,
            replyTo,
            onAccepted
          )
        : sendMessage(
            visibleValue,
            attachments,
            replyTo,
            modelValue,
            onAccepted
          );
    } finally {
      selectingSubmissionSession = undefined;
    }
    await request;
  } catch (error) {
    showErrorNotification(
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'Не удалось отправить сообщение.'
    );
  } finally {
    releaseBusy();
    if (!accepted) await keepFiles();
    // Сотрудник мог выделить текст, пока ответ ещё поступал.
    if (composerKey.value === attempt.key) focusComposer(true);
  }
};

const handleSuggestion = (prompt: 'summary' | 'tasks'): void => {
  sendSuggestedPrompt(prompt);
  void scrollToBottom();
  focusComposer();
};

const selectPermission = (mode: 'ask' | 'automatic'): void => {
  permissionMode.value = mode;
  isPermissionMenuOpen.value = false;
  focusComposer();
};

const togglePermissionMenu = (): void => {
  composerSettingsRef.value?.close();
  isPermissionMenuOpen.value = !isPermissionMenuOpen.value;
};

watch(
  [
    () => route.value.type,
    () => route.value.id,
    activeView,
    () => activeForwardDraft.value?.sessionId
  ],
  ([routeType]) => {
    if (routeType === RouteTypes.AI) focusComposer();
  },
  { immediate: true, flush: 'post' }
);

const isResolvingChatLink = ref(false);

watch(
  [
    () => route.value.type,
    () => route.value.id,
    getCurrentUserId,
    () => getConfig().CHAT_API_DOMAIN
  ],
  async ([routeType, sessionId], _, onCleanup): Promise<void> => {
    if (routeType !== RouteTypes.AI || !sessionId) return;

    let active = true;
    onCleanup(() => {
      active = false;
      isResolvingChatLink.value = false;
    });

    if (!sessions.value.some(item => item.id === sessionId)) {
      isResolvingChatLink.value = true;
      try {
        await requireAiAccess();
        if (active) await refreshConversationDirectory();
      } catch (error) {
        if (active) showErrorNotification(getAiErrorMessage(error));
      }
      if (!active) return;
      isResolvingChatLink.value = false;
    }

    if (sessions.value.some(item => item.id === sessionId)) {
      selectSession(sessionId);
      void scrollOpenedChatToBottom();
      return;
    }

    startNewSession();
    navigateToAI();
  },
  { immediate: true }
);

const syncViewedSession = (): void => {
  const viewingConversation =
    isAssistantMounted &&
    route.value.type === RouteTypes.AI &&
    getIsAppWindowActive();
  setViewedSession(viewingConversation ? activeSessionId.value : null);
};

watch(
  [
    () => route.value.type,
    activeSessionId,
    activeView,
    useWindowFocus(),
    useDocumentVisibility(),
    getIsAppWindowActive
  ],
  syncViewedSession,
  { flush: 'sync' }
);

watch([activeSessionId, activeView], ([sessionId]) => {
  if (route.value.type !== RouteTypes.AI || isResolvingChatLink.value) return;
  navigateToAI(sessionId);
});

watch(
  composerKey,
  (key, previousKey) => {
    if (selectingSubmissionSession?.key === previousKey) {
      moveAiDraft(previousKey, key);
      composerSubmissions.delete(previousKey);
      selectingSubmissionSession.key = key;
      composerSubmissions.set(key, selectingSubmissionSession);
    } else {
      const previous = composerDrafts.get(previousKey);
      composerDrafts.set(previousKey, {
        editText: editingMessage.value ? editText.value : '',
        reply: replyMessage.value,
        editing: editingMessage.value,
        files: previous?.files ?? [],
        mediaFiles: previous?.mediaFiles ?? []
      });
      const saved = composerDrafts.get(key);
      editText.value = saved?.editText ?? '';
      replyMessage.value = saved?.reply ?? null;
      editingMessage.value = saved?.editing ?? null;
      void restoreComposerFiles(key);
    }
    isUploadingAttachments.value = composerSubmissions.has(key);
    if (forwardModalOpen.value) closeForwardModal();
    closeMessageContextMenu();
    closePinnedMessageUnpinModal();
    clearMessageHighlight();
    clearMessageSelection();
    currentPinnedMessageId.value = null;
    pendingDeleteMessageIds.value = [];
    isNearBottom.value = true;
    void scrollToBottom();
  },
  { flush: 'sync' }
);

watch(
  [
    () => visibleMessages.value.length,
    () => visibleMessages.value.at(-1)?.text,
    preparationStatus,
    isThinking,
    visibleActionTasks,
    conversationError
  ],
  () => {
    if (isNearBottom.value) void scrollToBottom();
  }
);

watch(
  () => activeSearchTarget.value?.requestId,
  async () => {
    const target = activeSearchTarget.value;
    if (!target || target.sessionId !== activeSessionId.value) return;
    await navigateToAiMessage(target.messageId, 'auto');
  },
  { flush: 'post' }
);

onMounted(() => {
  isAssistantMounted = true;
  syncViewedSession();
  window.addEventListener('focus', refreshResponseModelNames);
  document.addEventListener('change', handleComposerFileChange, true);
  document.addEventListener('paste', handleImagePaste, true);
  focusComposer();
});

onDeactivated((): void => {
  // Не оставляем всплывающие окна поверх обычного чата. Файлы остаются в редакторе.
  if (forwardModalOpen.value) closeForwardModal();
  closeMessageContextMenu();
  closePinnedMessageUnpinModal();
  composerSettingsRef.value?.close();
  isPermissionMenuOpen.value = false;
  clearMessageSelection();
  pendingDeleteMessageIds.value = [];
  clearMessageHighlight();
  setViewedSession(null);
});

onBeforeUnmount(() => {
  forwardTopicRequest?.abort();
  isAssistantMounted = false;
  window.removeEventListener('focus', refreshResponseModelNames);
  document.removeEventListener('change', handleComposerFileChange, true);
  document.removeEventListener('paste', handleImagePaste, true);
  clipboardLifetime.abort();
  if (composerFocusFrame !== null) {
    window.cancelAnimationFrame(composerFocusFrame);
    composerFocusFrame = null;
  }
  clearMessageHighlight();
  setViewedSession(null);
});

defineExpose({
  handleClear: clearAll,
  focusComposer
});
</script>
