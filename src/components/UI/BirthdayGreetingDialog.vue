<template>
  <Modal
    :open="open"
    :position="isMobile ? 'bottom' : 'center'"
    class="birthday-greeting-modal"
    :aria-labelledby="titleId"
    :aria-describedby="descriptionId"
    data-testid="BirthdayGreeting"
    @close="emit('close')"
  >
    <div class="birthday-greeting">
      <div class="birthday-greeting__art" aria-hidden="true">
        <span class="birthday-greeting__spark birthday-greeting__spark--large"
          >✦</span
        >
        <span class="birthday-greeting__cake">🎂</span>
        <span class="birthday-greeting__spark birthday-greeting__spark--small"
          >✦</span
        >
      </div>
      <h2 :id="titleId">С днём рождения!</h2>
      <p :id="descriptionId">Желаем радости, вдохновения и тёплых встреч.</p>
      <Button
        class="birthday-greeting__button"
        :type="ButtonTypeEnum.primary"
        :size="SizesEnum.large"
        @click="emit('close')"
      >
        Спасибо
      </Button>
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { Button, ButtonTypeEnum, SizesEnum } from '@pksep/yui';
import { useId } from 'vue';
import { useResizeState } from '../../composables/useResizeState';
import { MAX_W_MD } from '../../utils/constants';
import Modal from './Modal.vue';

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const { state: isMobile } = useResizeState(MAX_W_MD);
const titleId = useId();
const descriptionId = useId();
</script>

<style>
dialog.birthday-greeting-modal.modal-yui-kit.modal-yui-kit_center,
dialog.birthday-greeting-modal.modal-yui-kit.modal-yui-kit_bottom {
  box-sizing: border-box;
  width: min(390px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  border: 0;
  border-radius: 22px;
  background-color: var(--surface-overlay);
}

.birthday-greeting-modal > .modal-yui-kit__modal-content {
  box-sizing: border-box;
  width: 100%;
  padding: 22px;
}

.birthday-greeting {
  display: grid;
  text-align: center;
  color: var(--text-primary);
}

.birthday-greeting__art {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 124px;
  border-radius: 16px;
  overflow: hidden;
  background: radial-gradient(
    ellipse at 50% 30%,
    color-mix(in srgb, var(--surface-overlay) 72%, #ffbf78),
    color-mix(in srgb, var(--surface-overlay) 89%, #ed8ea7)
  );
}

.birthday-greeting__cake {
  font-size: 58px;
  line-height: 1;
}

.birthday-greeting__spark {
  position: absolute;
  color: #ce8053;
  line-height: 1;
}

.birthday-greeting__spark--large {
  top: 24px;
  inset-inline-start: calc(50% - 65px);
  font-size: 24px;
}

.birthday-greeting__spark--small {
  right: calc(50% - 65px);
  bottom: 23px;
  font-size: 17px;
}

.birthday-greeting h2 {
  margin: 20px 0 7px;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
}

.birthday-greeting p {
  margin: 0 auto;
  max-width: 29ch;
  color: var(--text-secondary);
  font-size: 15px;
  line-height: 1.4;
}

.birthday-greeting button.button-yui-kit.birthday-greeting__button {
  width: 100%;
  height: 44px;
  min-height: 44px;
  margin-top: 21px;
  justify-content: center;
  padding: 0 16px;
  border-radius: 12px;
}

@media (width <= 768px) {
  dialog.birthday-greeting-modal.modal-yui-kit.modal-yui-kit_bottom {
    inset: auto 0 0;
    margin: 0;
    width: 100%;
    height: auto;
    min-height: 0;
    max-height: calc(100dvh - 16px);
    border-radius: 22px 22px 0 0;
  }

  .birthday-greeting-modal > .modal-yui-kit__modal-content {
    padding: 18px 16px calc(16px + env(safe-area-inset-bottom));
  }
}
</style>
