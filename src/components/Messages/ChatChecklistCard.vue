<template>
  <section
    class="chat-checklist"
    data-testid="ChatChecklist"
    :aria-label="checklist.title"
  >
    <p class="chat-checklist__title">{{ checklist.title }}</p>
    <div>
      <p
        class="chat-checklist__count"
        :class="{ 'chat-checklist__count--done': done }"
        aria-live="polite"
      >
        {{ completed }} из {{ items.length }} выполнено<span v-if="done">
          · Готово</span
        >
      </p>
      <div
        class="chat-checklist__progress"
        role="progressbar"
        aria-label="Выполнение задач"
        :aria-valuenow="completed"
        :aria-valuemin="0"
        :aria-valuemax="items.length"
      >
        <div :style="{ width: `${(completed / items.length) * 100}%` }" />
      </div>
    </div>
    <ul class="chat-checklist__items">
      <li v-for="item in items" :key="item.id">
        <label
          class="chat-checklist__item"
          :class="{ 'chat-checklist__item--done': item.completed }"
          @click="stopAction"
          @pointerdown="stopAction"
        >
          <input
            type="checkbox"
            :checked="item.completed"
            :disabled="!canCheck || busy"
            @change="check(item.id, $event.target as HTMLInputElement)"
          />
          <span>{{ item.text }}</span>
        </label>
      </li>
    </ul>
    <form
      v-if="adding && canAdd"
      class="chat-checklist__add-form"
      @submit.prevent="add"
      @click.stop
      @pointerdown.stop
    >
      <input
        ref="addField"
        v-model="draft"
        aria-label="Новая задача"
        :maxlength="MAX_CHECKLIST_TEXT"
        placeholder="Введите задачу"
        :disabled="busy"
        @keydown.esc.stop="cancelAdd"
      />
      <button
        type="submit"
        class="poll-button"
        :disabled="busy || !draft.trim()"
      >
        Добавить
      </button>
      <button
        type="button"
        class="poll-button poll-button--secondary"
        :disabled="busy"
        @click="cancelAdd"
      >
        Отмена
      </button>
    </form>
    <button
      v-else
      type="button"
      class="poll-button poll-button--secondary poll-create__add chat-checklist__add"
      :disabled="!canAdd || busy"
      @pointerdown="stopAction"
      @click.stop="openAdd"
    >
      <Icon
        :name="IconNameEnum.plusSmall"
        :width="16"
        :height="16"
        aria-hidden="true"
      />
      Добавить задачу
    </button>
    <p class="chat-checklist__footer">
      {{ checklist.allowCheck ? 'Могут отмечать все' : 'Может отмечать автор' }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { Icon, IconNameEnum } from '@pksep/yui';
import { computed, nextTick, ref, shallowRef } from 'vue';
import { showErrorNotification } from '../../composables/useNotifications';
import { getChatSDK } from '../../services/useChat';
import {
  editMessageFromLocal,
  getClientMessageById
} from '../../services/useMessages';
import { parseMessageEx } from '../../utils/messageReplyQuote';
import {
  type ChatChecklist,
  MAX_CHECKLIST_ITEMS,
  MAX_CHECKLIST_TEXT
} from '../../services/useChatSDK/checklists';

const props = defineProps<{
  topicId: string;
  messageId: string;
  messageList: ChatChecklist;
  outgoing: boolean;
  readOnly?: boolean;
}>();
const saved = shallowRef<ChatChecklist>();
const pending = shallowRef<{ id: string; completed: boolean }>();
const busy = ref(false);
const adding = ref(false);
const draft = ref('');
const addField = ref<HTMLInputElement>();
let retryItem: { id: string; text: string } | undefined;

const checklist = computed(() =>
  saved.value && saved.value.version >= props.messageList.version
    ? saved.value
    : props.messageList
);
const items = computed(() => {
  const change = pending.value;
  return change
    ? checklist.value.items.map(item =>
        item.id === change.id ? { ...item, completed: change.completed } : item
      )
    : checklist.value.items;
});
const completed = computed(
  () => items.value.filter(item => item.completed).length
);
const done = computed(() => completed.value === items.value.length);
const canCheck = computed(
  () => !props.readOnly && (props.outgoing || checklist.value.allowCheck)
);
const canAdd = computed(
  () =>
    !props.readOnly &&
    items.value.length < MAX_CHECKLIST_ITEMS &&
    (props.outgoing || checklist.value.allowAdd)
);

const stopAction = (event: Event) => {
  if (!props.readOnly) event.stopPropagation();
};
const openAdd = async () => {
  if (!canAdd.value || busy.value) return;
  adding.value = true;
  await nextTick();
  addField.value?.focus();
};
const cancelAdd = () => {
  if (busy.value) return;
  adding.value = false;
  draft.value = '';
  retryItem = undefined;
};

const saveChecklist = (updated: ChatChecklist) => {
  saved.value = updated;
  const message = getClientMessageById(props.topicId, props.messageId);
  if (!message) return;
  editMessageFromLocal(props.topicId, {
    ...message,
    ex: JSON.stringify({ ...parseMessageEx(message.ex), checklist: updated })
  });
};

const check = async (id: string, input: HTMLInputElement) => {
  if (!canCheck.value || busy.value) return;
  const sdk = getChatSDK();
  if (!sdk) {
    input.checked =
      checklist.value.items.find(item => item.id === id)?.completed ?? false;
    showErrorNotification('Нет подключения к чату');
    return;
  }
  const value = input.checked;
  busy.value = true;
  pending.value = { id, completed: value };
  try {
    const updated = await sdk.checklists.check(
      props.topicId,
      props.messageId,
      id,
      value
    );
    if (getChatSDK() === sdk) saveChecklist(updated);
  } catch (failure) {
    showErrorNotification(
      failure instanceof Error ? failure.message : 'Не удалось отметить задачу'
    );
  } finally {
    pending.value = undefined;
    busy.value = false;
  }
};

const add = async () => {
  const text = draft.value.trim();
  if (!text || !canAdd.value || busy.value) return;
  const sdk = getChatSDK();
  if (!sdk) {
    showErrorNotification('Нет подключения к чату');
    return;
  }
  const item =
    retryItem?.text === text ? retryItem : { id: crypto.randomUUID(), text };
  retryItem = item;
  busy.value = true;
  try {
    const updated = await sdk.checklists.add(
      props.topicId,
      props.messageId,
      item
    );
    if (getChatSDK() !== sdk) return;
    saveChecklist(updated);
    adding.value = false;
    draft.value = '';
    retryItem = undefined;
  } catch (failure) {
    showErrorNotification(
      failure instanceof Error ? failure.message : 'Не удалось добавить задачу'
    );
  } finally {
    busy.value = false;
  }
};
</script>

<style src="../../assets/chat-checklists.css"></style>
