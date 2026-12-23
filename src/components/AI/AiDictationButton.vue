<template>
  <Button
    :type="ButtonTypeEnum.primary"
    :size="SizesEnum.small"
    :class="{
      'mobile-buttons': mobile,
      'ai-assistant__dictation-button--chat': chatComposer
    }"
    class="toolbar-button ai-assistant__dictation-button"
    :disabled="disabled"
    :aria-label="label"
    :aria-pressed="phase === 'recording'"
    :aria-busy="busy"
    :data-dictation-phase="phase"
    :title="label"
    @click.stop="emit('toggle')"
  >
    <span v-if="busy" class="dictation-spinner" aria-hidden="true"></span>
    <span
      v-else-if="phase === 'recording' && !chatComposer"
      class="ai-assistant__stop-square"
      aria-hidden="true"
    ></span>
    <svg
      v-else-if="chatComposer"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.25"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="6" y="2" width="4" height="8" rx="2" />
      <path d="M4 7.5v.75a4 4 0 0 0 8 0V7.5M8 12.25V14" />
    </svg>
    <MicIcon v-else />
  </Button>
</template>

<script setup lang="ts">
import { Button, ButtonTypeEnum, SizesEnum } from '@pksep/yui';
import { computed } from 'vue';
import type { DictationPhase } from '../../services/dictation';
import MicIcon from '../CallModal/UI/MicIcon.vue';

const props = defineProps<{
  mobile?: boolean;
  chatComposer?: boolean;
  disabled: boolean;
  label: string;
  phase?: DictationPhase;
}>();
const emit = defineEmits<{ toggle: [] }>();
const busy = computed(() => !!props.phase && props.phase !== 'recording');
</script>

<style scoped>
.dictation-spinner {
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: dictation-spin 0.85s linear infinite;
}

@keyframes dictation-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .dictation-spinner {
    animation: none;
  }
}
</style>
