<template>
  <PollModal
    title="Создать опрос"
    fullscreen
    :busy="sending"
    @close="$emit('close')"
  >
    <form :id="clientId" class="poll-create" @submit.prevent="send">
      <label class="poll-create__field"
        >Вопрос
        <input
          v-model="question"
          maxlength="300"
          placeholder="Введите вопрос"
          :disabled="sending"
        />
      </label>
      <div
        v-for="(row, index) in rows"
        :key="row.id"
        class="poll-create__field"
      >
        <label :for="`${clientId}-${row.id}`"
          >Вариант ответа {{ index + 1 }}</label
        >
        <div class="poll-create__input-wrap">
          <input
            :id="`${clientId}-${row.id}`"
            v-model="row.text"
            maxlength="200"
            placeholder="Введите ответ"
            :disabled="sending"
          />
          <button
            v-if="index > 0 && rows.length > 2"
            class="poll-create__remove"
            type="button"
            :aria-label="`Удалить вариант ${index + 1}`"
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
        v-if="rows.length < 10"
        class="poll-button poll-button--secondary poll-create__add"
        type="button"
        :disabled="sending"
        @click="addOption"
      >
        <Icon
          :name="IconNameEnum.plusSmall"
          :width="16"
          :height="16"
          aria-hidden="true"
        />
        Добавить вариант ответа
      </button>
      <fieldset class="poll-create__settings" :disabled="sending">
        <label :for="`${clientId}-anonymous`">
          <input
            :id="`${clientId}-anonymous`"
            v-model="anonymous"
            type="checkbox"
          />
          <span>Анонимное голосование</span>
        </label>
        <label :for="`${clientId}-multiple`">
          <input
            :id="`${clientId}-multiple`"
            v-model="multiple"
            type="checkbox"
          />
          <span>Можно выбрать несколько ответов</span>
        </label>
      </fieldset>
      <p v-if="duplicate" class="poll-error" role="status">
        Варианты ответа должны отличаться
      </p>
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
        {{ sending ? 'Создаём…' : 'Создать опрос' }}
      </button>
    </template>
  </PollModal>
</template>

<script setup lang="ts">
import { Icon, IconNameEnum } from '@pksep/yui';
import { computed, nextTick, ref } from 'vue';
import { getChatSDK } from '../../services/useChat';
import PollModal from './PollModal.vue';

const props = defineProps<{ topicId: string }>();
const emit = defineEmits<{ close: [] }>();
const clientId = crypto.randomUUID();
const question = ref('');
const rows = ref([
  { id: 1, text: '' },
  { id: 2, text: '' },
  { id: 3, text: '' }
]);
let lastId = 3;
const anonymous = ref(true);
const multiple = ref(true);
const sending = ref(false);
const error = ref('');
const options = computed(() => rows.value.map(row => row.text.trim()));
const duplicate = computed(() => {
  const nonempty = options.value
    .filter(Boolean)
    .map(option => option.toLowerCase());
  return new Set(nonempty).size !== nonempty.length;
});
const valid = computed(
  () =>
    !!question.value.trim() && options.value.every(Boolean) && !duplicate.value
);

const addOption = async () => {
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
  try {
    await sdk.polls.create(props.topicId, {
      question: question.value.trim(),
      options: options.value,
      anonymous: anonymous.value,
      multiple: multiple.value,
      clientId
    });
    emit('close');
  } catch (failure) {
    error.value =
      failure instanceof Error ? failure.message : 'Не удалось создать опрос';
  } finally {
    sending.value = false;
  }
};
</script>
