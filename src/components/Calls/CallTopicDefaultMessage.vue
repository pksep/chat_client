<template>
  <div
    v-if="props.externalCall || (callTopicMeta && shouldRenderMessage)"
    class="call-topic-default-message"
    :data-testid="`${props.dataTestid}-Container`"
  >
    <div class="top-element">
      <div class="date-divider">
        <span>{{ props.externalCall?.date || dividerLabel }}</span>
      </div>
    </div>

    <div class="message-group">
      <div class="message-group__messages">
        <MessageBubble
          class="message__bubble"
          :message="messageHtml"
          :message-ex="messageEx"
          :time="props.externalCall?.time || timeLabel"
          :parsed-call-message="null"
          :is-me-sender="false"
          :is-dialog="true"
          :data-testid="props.dataTestid"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ITopic } from '../interfaces/interfaces';
import MessageBubble from '../Messages/MessageBubble.vue';
import { formatDay, formatTime } from '../../composables/useTime';
import {
  loadLatestCallSummary,
  type CallSummaryDto
} from '../../services/useCallSummaries';
import {
  useCallBot,
  type CallBotCallSummaryBrief
} from '../../services/useCallBot';
import { TopicType } from '../../services/useChatSDK/types';
import {
  CALL_TOPIC_DEFAULT_MESSAGE_TYPE,
  parseCallTopicDescription
} from '../../utils/call-topic';

const props = withDefaults(
  defineProps<{
    topic?: ITopic;
    externalCall?: {
      title: string;
      date: string;
      time: string;
      hasRecording: boolean;
    };
    dataTestid?: string;
  }>(),
  {
    dataTestid: 'CallTopicDefaultMessage'
  }
);

const { selectedCall } = useCallBot();
const summary = ref<CallSummaryDto | CallBotCallSummaryBrief | null>(null);
const isLoadingSummary = ref(false);
let summaryLoadToken = 0;

const callTopicMeta = computed(() =>
  parseCallTopicDescription(props.topic?.group?.description)
);
const selectedCallForTopic = computed(() =>
  selectedCall.value?.topicId === props.topic?.id ? selectedCall.value : null
);
const selectedCallSummary = computed(
  () => selectedCallForTopic.value?.callSummary || null
);
const summaryDate = computed(() => {
  const selectedCreatedAt = selectedCallForTopic.value?.createdAt;
  if (typeof selectedCreatedAt === 'number' && selectedCreatedAt > 0) {
    return new Date(selectedCreatedAt);
  }

  if (summary.value?.createdAt) {
    return new Date(summary.value.createdAt);
  }

  return new Date();
});
const dividerLabel = computed(
  () =>
    selectedCallForTopic.value?.fullDateLabel || formatDay(summaryDate.value)
);
const timeLabel = computed(
  () => selectedCallForTopic.value?.timeLabel || formatTime(summaryDate.value)
);
const targetLabel = computed(() => {
  const call = selectedCallForTopic.value;
  if (!call?.displayName) {
    return '';
  }

  if (!call.sourceTopicId) {
    return '';
  }

  return call.sourceTopicType === TopicType.Group
    ? ` в группе ${call.displayName}`
    : ` с ${call.displayName}`;
});
const titleText = computed(
  () => `Информация о звонке от ${dividerLabel.value}${targetLabel.value}.`
);
const hasRecording = computed(
  () =>
    !!summary.value &&
    (summary.value.status !== 'FAILED' ||
      summary.value.videoStatus !== 'FAILED')
);
const statusText = computed(() => {
  if (!props.externalCall && !summary.value && isLoadingSummary.value) {
    return '';
  }

  return (props.externalCall?.hasRecording ?? hasRecording.value)
    ? 'Запись звонка найдена.'
    : 'Запись звонка не найдена.';
});
const messageEx = { type: CALL_TOPIC_DEFAULT_MESSAGE_TYPE };
const messageHtml = computed(() => {
  const title = (props.externalCall?.title || titleText.value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  const status = statusText.value ? `<p>${statusText.value}</p>` : '';
  const actions = (props.externalCall?.hasRecording ?? hasRecording.value)
    ? '<p>Вы можете выбрать доступное действие из меню.</p>'
    : '';
  return `<p><strong>${title}</strong></p>${status}${actions}`;
});
const shouldRenderMessage = computed(
  () => !!selectedCallForTopic.value || !!summary.value
);

const hydrateSummary = async (): Promise<void> => {
  const token = ++summaryLoadToken;
  const roomId = callTopicMeta.value?.roomId || null;
  summary.value = selectedCallSummary.value;

  if (props.externalCall || !props.topic?.id || !roomId) {
    return;
  }

  isLoadingSummary.value = true;
  try {
    const latestSummary = await loadLatestCallSummary(props.topic.id, roomId);
    if (token === summaryLoadToken) {
      summary.value = latestSummary;
    }
  } finally {
    if (token === summaryLoadToken) {
      isLoadingSummary.value = false;
    }
  }
};

watch(
  () => [
    props.topic?.id,
    props.topic?.group?.description,
    selectedCall.value?.messageId,
    selectedCallSummary.value?.id
  ],
  () => {
    void hydrateSummary();
  },
  { immediate: true }
);
</script>

<style scoped>
.call-topic-default-message {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  width: 100%;
}

.call-topic-default-message > .top-element {
  width: 100%;
  display: flex;
  justify-content: center;
  pointer-events: none;
}
</style>
