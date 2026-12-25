<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="poll-modal"
      :class="{
        'poll-modal--full': fullscreen,
        'poll-modal--confirm': confirm
      }"
      :aria-label="title"
      @cancel.prevent="dismiss"
      @click.self="dismiss"
    >
      <section class="poll-modal__surface">
        <header class="poll-modal__header">
          <button
            v-if="fullscreen"
            type="button"
            class="poll-modal__back"
            :class="{ 'poll-modal__back--label': mobileBackLabel }"
            aria-label="Назад"
            @click="dismiss"
          >
            <template v-if="mobileBackLabel">{{ mobileBackLabel }}</template>
            <Icon
              v-else
              :name="IconNameEnum.arrowLeft"
              :width="20"
              :height="20"
              aria-hidden="true"
            />
          </button>
          <h2>{{ title }}</h2>
          <button
            v-if="!confirm"
            type="button"
            class="poll-modal__close"
            aria-label="Закрыть"
            :disabled="busy"
            @click="dismiss"
          >
            <Icon
              :name="IconNameEnum.crossSmall"
              :width="16"
              :height="16"
              viewBox="4 4.62714 16 16"
              aria-hidden="true"
            />
          </button>
        </header>
        <div class="poll-modal__body"><slot /></div>
        <footer v-if="$slots.footer" class="poll-modal__footer">
          <slot name="footer" />
        </footer>
      </section>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { Icon, IconNameEnum } from '@pksep/yui';
import { onMounted, ref } from 'vue';

const props = defineProps<{
  title: string;
  busy?: boolean;
  fullscreen?: boolean;
  mobileBackLabel?: string;
  confirm?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
const dismiss = () => {
  if (!props.busy) emit('close');
};
onMounted(() => dialog.value?.showModal());
</script>

<style src="../../assets/chat-polls.css"></style>
