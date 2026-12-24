<template>
  <div
    class="chat-poll"
    :class="{ 'chat-poll--results': showResults }"
    data-testid="ChatPoll"
    @click.stop
    @pointerdown.stop
  >
    <p class="chat-poll__question">{{ poll.question }}</p>
    <p class="chat-poll__type">
      {{
        poll.closed
          ? 'Опрос завершён'
          : `${poll.anonymous ? 'Анонимный опрос' : 'Открытый опрос'}${poll.multiple ? ' · Несколько ответов' : poll.anonymous ? '' : ' · Один ответ'}`
      }}
    </p>
    <div class="chat-poll__options" role="group" aria-label="Варианты ответа">
      <div
        v-for="(option, index) in poll.options"
        :key="index"
        class="chat-poll__option"
      >
        <label
          class="chat-poll__choice"
          :class="{ 'chat-poll__choice--selected': checked(index) }"
        >
          <input
            :type="poll.multiple ? 'checkbox' : 'radio'"
            :name="messageId"
            :checked="checked(index)"
            :disabled="!canSelect"
            @change="select(index)"
          />
          <span>{{ option }}</span>
          <span v-if="showResults" class="chat-poll__percent"
            >{{ percent(index) }}%</span
          >
        </label>
        <div v-if="showResults" class="chat-poll__track" aria-hidden="true">
          <div :style="{ width: `${percent(index)}%` }" />
        </div>
      </div>
    </div>
    <div v-if="!poll.closed && !readOnly" class="chat-poll__actions">
      <button
        v-if="showResults"
        type="button"
        class="poll-button poll-button--secondary"
        :disabled="busy"
        @click="startRevote"
      >
        Переголосовать
      </button>
      <button
        v-else
        type="button"
        class="poll-button"
        :disabled="busy || !picked.length"
        @click="mutate('vote')"
      >
        Проголосовать
      </button>
      <button
        v-if="outgoing"
        type="button"
        class="poll-button poll-button--secondary"
        :disabled="busy"
        @click="confirmClose = true"
      >
        Завершить опрос
      </button>
    </div>
    <p v-if="error" class="poll-error" role="alert">
      {{ error }}
      <button v-if="!view" type="button" @click="refresh">Повторить</button>
    </p>
    <div class="chat-poll__footer">
      <button
        v-if="view?.voterPreview.length && showResults"
        class="chat-poll__voters"
        type="button"
        aria-label="Проголосовавшие"
        @click="openVoters"
      >
        {{ voterLabel }}
        <span class="chat-poll__avatars"
          ><PollAvatar
            v-for="voter in view.voterPreview"
            :key="voter.id"
            :voter="voter"
        /></span>
      </button>
      <span v-else>{{ voterLabel }}</span>
    </div>
    <PollModal
      v-if="confirmClose"
      title="Завершить опрос"
      confirm
      :busy="busy"
      @close="confirmClose = false"
    >
      <p class="chat-poll__confirm">Вы уверены, что хотите завершить опрос?</p>
      <template #footer>
        <button
          type="button"
          class="poll-button poll-button--secondary"
          :disabled="busy"
          @click="confirmClose = false"
        >
          Нет
        </button>
        <button
          type="button"
          class="poll-button"
          :disabled="busy"
          @click="mutate('close')"
        >
          Да
        </button>
      </template>
    </PollModal>
    <PollModal
      v-if="votersOpen"
      title="Проголосовали"
      class="poll-voters"
      @close="votersOpen = false"
    >
      <p class="poll-voters__question">
        {{ poll.question }} <span>{{ poll.totalVoters }}</span>
      </p>
      <ul class="poll-voters__list">
        <li v-for="voter in voters" :key="voter.id">
          <PollAvatar :voter="voter" />
          <div>
            {{ voter.name
            }}<small>{{
              voter.choices.map(index => poll.options[index]).join(', ')
            }}</small>
          </div>
        </li>
      </ul>
      <p v-if="voterError" class="poll-error" role="alert">{{ voterError }}</p>
      <button
        v-if="nextOffset !== null"
        type="button"
        class="poll-button poll-button--secondary"
        :disabled="votersLoading"
        @click="loadVoters"
      >
        Показать ещё
      </button>
    </PollModal>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { getChatSDK } from '../../services/useChat';
import type {
  ChatPoll,
  PollView,
  PollVoter
} from '../../services/useChatSDK/polls';
import PollAvatar from './PollAvatar.vue';
import PollModal from './PollModal.vue';

const props = defineProps<{
  topicId: string;
  messageId: string;
  messagePoll: ChatPoll;
  outgoing: boolean;
  readOnly?: boolean;
}>();
const view = shallowRef<PollView>();
const picked = ref<number[]>([]);
const revote = ref(false);
const busy = ref(false);
const error = ref('');
const confirmClose = ref(false);
const votersOpen = ref(false);
const voters = ref<PollVoter[]>([]);
const nextOffset = ref<number | null>(null);
const voterError = ref('');
const votersLoading = ref(false);
let reads = 0;

const poll = computed(() =>
  view.value && view.value.poll.version >= props.messagePoll.version
    ? view.value.poll
    : props.messagePoll
);
const showResults = computed(
  () => poll.value.closed || (!revote.value && !!view.value?.selection.length)
);
const canSelect = computed(
  () => !!view.value && !props.readOnly && !busy.value && !showResults.value
);
const checked = (index: number) =>
  (showResults.value ? view.value?.selection ?? [] : picked.value).includes(
    index
  );
const percent = (index: number) =>
  poll.value.totalVoters
    ? Math.round((100 * poll.value.counts[index]) / poll.value.totalVoters)
    : 0;
const voterLabel = computed(() => {
  const count = poll.value.totalVoters;
  if (!count) return 'Пока нет голосов';
  const rest = count % 100;
  const word =
    rest > 10 && rest < 15
      ? 'голосов'
      : count % 10 === 1
        ? 'голос'
        : count % 10 >= 2 && count % 10 <= 4
          ? 'голоса'
          : 'голосов';
  return `${count} ${word}`;
});

const refresh = async () => {
  const sdk = getChatSDK();
  if (!sdk) return;
  const requested = ++reads;
  try {
    const result = await sdk.polls.details(props.topicId, props.messageId);
    if (
      requested === reads &&
      result.poll.version >= (view.value?.poll.version ?? 0)
    ) {
      view.value = result;
      error.value = '';
    }
  } catch {
    if (requested === reads && !view.value)
      error.value = 'Не удалось загрузить опрос';
  }
};
watch(() => props.messagePoll.version, refresh, { immediate: true });

const select = (index: number) => {
  if (!canSelect.value) return;
  picked.value = !poll.value.multiple
    ? [index]
    : picked.value.includes(index)
      ? picked.value.filter(value => value !== index)
      : [...picked.value, index];
};
const startRevote = () => {
  picked.value = [];
  revote.value = true;
};

const mutate = async (action: 'vote' | 'close') => {
  const sdk = getChatSDK();
  if (busy.value || !sdk || props.readOnly) return;
  busy.value = true;
  error.value = '';
  try {
    const result =
      action === 'vote'
        ? await sdk.polls.vote(props.topicId, props.messageId, picked.value)
        : await sdk.polls.close(props.topicId, props.messageId);
    if (result.poll.version >= (view.value?.poll.version ?? 0))
      view.value = result;
    picked.value = [];
    revote.value = false;
  } catch (failure) {
    error.value =
      failure instanceof Error ? failure.message : 'Не удалось сохранить опрос';
    void refresh();
  } finally {
    busy.value = false;
    confirmClose.value = false;
  }
};

const loadVoters = async () => {
  const sdk = getChatSDK();
  if (!sdk || votersLoading.value || nextOffset.value === null) return;
  votersLoading.value = true;
  voterError.value = '';
  try {
    const page = await sdk.polls.voters(
      props.topicId,
      props.messageId,
      nextOffset.value
    );
    voters.value = [...voters.value, ...page.voters];
    nextOffset.value = page.nextOffset;
  } catch {
    voterError.value = 'Не удалось загрузить список';
  } finally {
    votersLoading.value = false;
  }
};
const openVoters = () => {
  if (votersLoading.value) return;
  voters.value = [];
  nextOffset.value = 0;
  votersOpen.value = true;
  void loadVoters();
};
</script>
