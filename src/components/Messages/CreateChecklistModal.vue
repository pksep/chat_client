<template>
  <PollModal
    title="Создать список задач"
    fullscreen
    :busy="sending"
    @close="$emit('close')"
  >
    <form :id="clientId" class="poll-create" @submit.prevent="send">
      <label class="poll-create__field">
        Название списка
        <input
          v-model="title"
          :maxlength="MAX_CHECKLIST_TEXT"
          placeholder="Введите название"
          :disabled="sending"
        />
      </label>
      <div
        v-for="(row, index) in rows"
        :key="row.id"
        class="poll-create__field"
      >
        <label :for="`${clientId}-${row.id}`">Задача {{ index + 1 }}</label>
        <div class="poll-create__input-wrap">
          <input
            :id="`${clientId}-${row.id}`"
            v-model="row.text"
            :maxlength="MAX_CHECKLIST_TEXT"
            placeholder="Введите задачу"
            :disabled="sending"
          />
          <button
            v-if="index > 0"
            class="poll-create__remove"
            type="button"
            :aria-label="`Удалить задачу ${index + 1}`"
            :disabled="sending"
            @click="rows.splice(index, 1)"
          >
            <Icon
              :name="IconNameEnum.deleteSmall"
              :width="20"
              :height="20"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
      <button
        v-if="rows.length < MAX_CHECKLIST_ITEMS"
        class="poll-button poll-button--secondary poll-create__add"
        type="button"
        :disabled="sending"
        @click="addRow"
      >
        <Icon
          :name="IconNameEnum.plusSmall"
          :width="16"
          :height="16"
          aria-hidden="true"
        />
        Добавить задачу
      </button>
      <fieldset class="poll-create__settings" :disabled="sending">
        <label>
          <input v-model="allowCheck" type="checkbox" />
          <span>Участники могут отмечать задачи</span>
        </label>
        <label>
          <input v-model="allowAdd" type="checkbox" />
          <span>Участники могут добавлять задачи</span>
        </label>
      </fieldset>
      <p v-if="error" class="poll-error" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <button
        class="poll-button poll-button--secondary poll-create__cancel"
        type="button"
        :disabled="sending"
        @click="$emit('close')"
      >
        Отменить
      </button>
      <button
        class="poll-button"
        type="submit"
        :form="clientId"
        :disabled="!valid || sending"
      >
        {{ sending ? 'Создаём…' : 'Создать список' }}
      </button>
    </template>
  </PollModal>
</template>

<script setup lang="ts">
import { Icon, IconNameEnum } from '@pksep/yui';
import { computed, nextTick, ref } from 'vue';
import { getChatSDK } from '../../services/useChat';
import { addMessageToLocal } from '../../services/useMessages';
import {
  MAX_CHECKLIST_ITEMS,
  MAX_CHECKLIST_TEXT
} from '../../services/useChatSDK/checklists';
import PollModal from './PollModal.vue';

const props = defineProps<{ topicId: string }>();
const emit = defineEmits<{ close: [] }>();
const clientId = crypto.randomUUID();
const title = ref('');
const rows = ref([{ id: 1, text: '' }]);
let lastId = 1;
const allowCheck = ref(true);
const allowAdd = ref(true);
const sending = ref(false);
const error = ref('');
const items = computed(() => rows.value.map(row => row.text.trim()));
const valid = computed(
  () => Boolean(title.value.trim()) && items.value.every(Boolean)
);

const addRow = async () => {
  const id = ++lastId;
  rows.value.push({ id, text: '' });
  await nextTick();
  document.getElementById(`${clientId}-${id}`)?.focus();
};

const send = async () => {
  if (!valid.value || sending.value) return;
  const sdk = getChatSDK();
  if (!sdk) {
    error.value = 'Нет подключения к чату';
    return;
  }
  sending.value = true;
  error.value = '';
  const topicId = props.topicId;
  try {
    const message = await sdk.checklists.create(topicId, {
      title: title.value.trim(),
      items: items.value,
      allowCheck: allowCheck.value,
      allowAdd: allowAdd.value,
      clientId
    });
    if (getChatSDK() !== sdk) return;
    addMessageToLocal(topicId, message);
    emit('close');
  } catch (failure) {
    error.value =
      failure instanceof Error
        ? failure.message
        : 'Не удалось создать список задач';
  } finally {
    sending.value = false;
  }
};
</script>
