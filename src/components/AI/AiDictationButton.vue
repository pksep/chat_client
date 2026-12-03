<template>
  <Button
    :type="ButtonTypeEnum.primary"
    :size="SizesEnum.small"
    :class="{ 'mobile-buttons': mobile }"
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
      v-else-if="phase === 'recording'"
      class="ai-assistant__stop-square"
      aria-hidden="true"
    ></span>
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
