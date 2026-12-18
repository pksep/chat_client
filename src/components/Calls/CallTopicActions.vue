<template>
  <section
    class="call-topic-actions"
    :data-testid="`${props.dataTestid}-Container`"
  >
    <button
      type="button"
      class="call-topic-actions__button"
      :disabled="isActionPending || !canUseTranscriptActions"
      @click="
        props.external
          ? runExternalAction('генерируем текст', props.external.summary)
          : handleSendSummary()
      "
    >
      <span
        class="call-topic-actions__icon call-topic-actions__icon--file-text"
        aria-hidden="true"
      />
      <span>Сделать краткое содержание</span>
    </button>
    <button
      type="button"
      class="call-topic-actions__button"
      :disabled="isActionPending || !canUseTranscriptActions"
      @click="
        props.external
          ? runExternalAction(
              'скачиваем транскрибацию',
              props.external.transcript
            )
          : handleDownloadTranscript()
      "
    >
      <span
        class="call-topic-actions__icon call-topic-actions__icon--download"
        aria-hidden="true"
      />
      <span>Скачать транскрибацию звонка</span>
    </button>
    <button
      type="button"
      class="call-topic-actions__button"
      :disabled="
        isActionPending || !props.external || props.external.available === false
      "
      @click="
        props.external
          ? runExternalAction('скачиваем аудиозапись', props.external.audio)
          : handleDownloadVideo()
      "
    >
      <span
        class="call-topic-actions__icon call-topic-actions__icon--download"
        aria-hidden="true"
      />
      <span>{{
        props.external ? 'Скачать аудиозапись' : 'Скачать видео-запись'
      }}</span>
    </button>
    <button
      type="button"
      class="call-topic-actions__button"
      :disabled="isActionPending || !canUseTranscriptActions"
      @click="
        props.external
          ? runExternalAction('генерируем текст', props.external.actions)
          : handleSendActionList()
      "
    >
      <span
        class="call-topic-actions__icon call-topic-actions__icon--list"
        aria-hidden="true"
      />
      <span>Список действий по звонку</span>
    </button>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ITopic } from '../interfaces/interfaces';
import {
  downloadCallRecording,
  downloadCallTranscript,
  loadLatestCallSummary,
  sendCallSummaryPromptToChat,
  sendGeneratedCallActionListToChat,
  sendGeneratedCallSummaryBriefToChat,
  type CallSummaryDto,
  withCallMaterialActivity
} from '../../services/useCallSummaries';
import { showErrorNotification } from '../../composables/useNotifications';
import { parseCallTopicDescription } from '../../utils/call-topic';

const props = withDefaults(
  defineProps<{
    topic?: ITopic | null;
    topicId?: string;
    roomId?: string | null;
    dataTestid?: string;
    external?: {
      available?: boolean;
      summary: () => void | Promise<void>;
      transcript: () => void | Promise<void>;
      audio: () => void | Promise<void>;
      actions: () => void | Promise<void>;
    };
  }>(),
  {
    dataTestid: 'CallTopicActions'
  }
);

const summary = ref<CallSummaryDto | null>(null);
const isActionPending = ref(false);
let summaryLoadToken = 0;

interface SummaryActionContext {
  topicId: string;
  roomId: string | null;
}

const callTopicMeta = computed(() =>
  parseCallTopicDescription(props.topic?.group?.description)
);
const summaryTopicId = computed(() => props.topic?.id || props.topicId || '');
const summaryRoomId = computed(
  () => callTopicMeta.value?.roomId || props.roomId || null
);

const canUseTranscriptActions = computed(() =>
  props.external
    ? props.external.available !== false
    : Boolean(summary.value?.transcript || summary.value?.hasTranscript)
);

async function runExternalAction(
  label: string,
  action: () => void | Promise<void>
) {
  isActionPending.value = true;
  try {
    await withCallMaterialActivity(summaryTopicId.value, label, async () => {
      await action();
    });
  } catch (error) {
    showErrorNotification(
      error instanceof Error ? error.message : 'Материалы звонка недоступны'
    );
  } finally {
    isActionPending.value = false;
  }
}

const hydrateSummary = async (): Promise<void> => {
  const token = ++summaryLoadToken;
  const roomId = summaryRoomId.value;
  const topicId = summaryTopicId.value;
  summary.value = null;

  if (props.external || !topicId) {
    return;
  }

  const latestSummary = await loadLatestCallSummary(topicId, roomId);
  if (token === summaryLoadToken) {
    summary.value = latestSummary;
  }
};

const getSummaryActionContext = (): SummaryActionContext => ({
  topicId: summaryTopicId.value,
  roomId: summaryRoomId.value
});

const isSummaryForContext = (
  readySummary: CallSummaryDto,
  context: SummaryActionContext
): boolean =>
  context.roomId
    ? readySummary.roomId === context.roomId
    : readySummary.topicId === context.topicId;

const ensureReadySummary = async (
  context: SummaryActionContext,
  options: { requireTranscript?: boolean } = {}
): Promise<CallSummaryDto | null> => {
  if (
    summary.value &&
    isSummaryForContext(summary.value, context) &&
    (!options.requireTranscript || summary.value.transcript)
  ) {
    return summary.value;
  }

  const latestSummary = await loadLatestCallSummary(
    context.topicId,
    context.roomId
  );
  if (latestSummary && isSummaryForContext(latestSummary, context)) {
    summary.value = latestSummary;
  }
  return latestSummary;
};

const runSummaryAction = async (
  label: string,
  action: (
    readySummary: CallSummaryDto,
    context: SummaryActionContext
  ) => Promise<boolean>
): Promise<void> => {
  if (isActionPending.value) {
    return;
  }

  const context = getSummaryActionContext();
  isActionPending.value = true;
  try {
    await withCallMaterialActivity(context.topicId, label, async () => {
      const readySummary = await ensureReadySummary(context);
      if (!readySummary || !isSummaryForContext(readySummary, context)) {
        showErrorNotification('Запись звонка не найдена');
        return;
      }

      await action(readySummary, context);
    });
  } finally {
    isActionPending.value = false;
  }
};

const handleSendSummary = (): void => {
  void runSummaryAction('генерируем текст', async (readySummary, context) => {
    if (!readySummary.transcript && !readySummary.hasTranscript) {
      showErrorNotification('Краткое содержание ещё не готово');
      return false;
    }

    const promptSent = await sendCallSummaryPromptToChat(
      context.topicId,
      'Сделать краткое содержание'
    );
    if (!promptSent) {
      showErrorNotification('Не удалось отправить запрос Звонилке');
      return false;
    }

    return sendGeneratedCallSummaryBriefToChat(readySummary, context.topicId);
  });
};

const handleDownloadTranscript = (): void => {
  void runSummaryAction(
    'скачиваем транскрибацию',
    async (readySummary, context) => {
      const summaryWithTranscript = readySummary.transcript
        ? readySummary
        : await ensureReadySummary(context, { requireTranscript: true });

      if (
        !summaryWithTranscript?.transcript ||
        !isSummaryForContext(summaryWithTranscript, context)
      ) {
        showErrorNotification('Транскрибация ещё не готова');
        return false;
      }

      return downloadCallTranscript(summaryWithTranscript);
    }
  );
};

const handleDownloadVideo = (): void => {
  void runSummaryAction('скачиваем видеозапись', async readySummary => {
    if (!readySummary.videoAvailable) {
      showErrorNotification('Видео-запись для этого звонка недоступна');
      return false;
    }

    return downloadCallRecording(readySummary);
  });
};

const handleSendActionList = (): void => {
  void runSummaryAction('генерируем текст', async (readySummary, context) => {
    if (!readySummary.transcript && !readySummary.hasTranscript) {
      showErrorNotification('Список действий ещё не готов');
      return false;
    }

    const promptSent = await sendCallSummaryPromptToChat(
      context.topicId,
      'Список действий по звонку'
    );
    if (!promptSent) {
      showErrorNotification('Не удалось отправить запрос Звонилке');
      return false;
    }

    return sendGeneratedCallActionListToChat(readySummary, context.topicId);
  });
};

watch(
  () => [summaryTopicId.value, summaryRoomId.value],
  () => {
    void hydrateSummary();
  },
  { immediate: true }
);
</script>

<style scoped>
.call-topic-actions {
  grid-row: 3;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 8px 15px 6px;
  border-top: 0;
  background: transparent;
  overflow-x: auto;
  scrollbar-width: none;
}

.call-topic-actions::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.call-topic-actions__button {
  box-sizing: border-box;
  height: 30px;
  min-height: 30px;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border: 1px solid var(--border-table);
  border-radius: 5px;
  background: var(--surface-input-primary);
  color: var(--text-brand);
  font: inherit;
  font-family: 'Inter Variable', sans-serif;
  font-size: 14px;
  font-weight: 400;
  line-height: 100%;
  letter-spacing: 0;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
}

.call-topic-actions__button:hover:not(:disabled) {
  color: var(--text-primary);
}

.call-topic-actions__button:active:not(:disabled) {
  background: var(--action-pressed-bg);
}

.call-topic-actions__button:disabled {
  border-width: 0.5px;
  border-color: var(--border-table);
  background: linear-gradient(var(--surface-disabled), var(--surface-disabled)),
    var(--surface-main);
  color: var(--text-secondary);
  cursor: not-allowed;
  opacity: 1;
}

:global(.theme-dark .call-topic-actions__button:not(:disabled)),
:global([data-theme='dark'] .call-topic-actions__button:not(:disabled)) {
  background: var(--surface-overlay);
}

.call-topic-actions__icon {
  width: 16px;
  height: 16px;
  display: inline-flex;
  flex: 0 0 16px;
  align-items: center;
  justify-content: center;
  background-color: currentColor;
}

.call-topic-actions__icon--file-text {
  -webkit-mask: url('../../assets/call-topic-file-text.svg') center / 16px 16px
    no-repeat;
  mask: url('../../assets/call-topic-file-text.svg') center / 16px 16px
    no-repeat;
}

.call-topic-actions__icon--download {
  -webkit-mask: url('../../assets/call-topic-download.svg') center / 16px 16px
    no-repeat;
  mask: url('../../assets/call-topic-download.svg') center / 16px 16px no-repeat;
}

.call-topic-actions__icon--list {
  -webkit-mask: url('../../assets/call-topic-list.svg') center / 16px 16px
    no-repeat;
  mask: url('../../assets/call-topic-list.svg') center / 16px 16px no-repeat;
}

.call-topic-actions--message-inline {
  grid-row: auto;
  flex: 0 0 auto;
  width: 100%;
}

@media screen and (width <= 768px) {
  .call-topic-actions {
    flex-direction: column;
    flex-wrap: nowrap;
    justify-content: flex-start;
    align-items: flex-start;
    gap: 15px;
    padding: 0 16px 8px;
    overflow-x: visible;
  }

  .call-topic-actions__button {
    width: max-content;
    min-height: 40px;
    max-width: none;
    justify-content: flex-start;
    padding: 8px 10px;
  }

  .call-topic-actions--message-inline {
    padding: 8px 16px 10px;
  }
}

@media screen and (width <= 480px) {
  .call-topic-actions--message-inline {
    padding: 8px 0 10px;
  }
}
</style>
