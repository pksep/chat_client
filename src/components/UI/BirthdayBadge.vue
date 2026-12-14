<template>
  <Tooltip
    class="birthday-badge-tooltip"
    hint="День рождения"
    position="top-center"
    size="small"
    :is-show="showHint"
    :is-can-show="showHint"
  >
    <button
      type="button"
      class="birthday-badge"
      aria-label="День рождения"
      @pointerenter="showHint = $event.pointerType === 'mouse'"
      @pointerleave="showHint = false"
      @focus="showHint = true"
      @blur="showHint = false"
      @click.stop="showHint = true"
      @keydown.enter.stop
      @keydown.space.stop
      @keydown.esc.stop="showHint = false"
    >
      <span aria-hidden="true">🎂</span>
    </button>
  </Tooltip>
</template>

<script setup lang="ts">
import { Tooltip } from '@pksep/yui';
import { ref } from 'vue';

const showHint = ref(false);
</script>

<style scoped>
.birthday-badge-tooltip {
  flex: none;
  display: inline-flex;
  align-items: center;
}

.birthday-badge {
  display: inline-flex;
  align-items: center;
  border: 0;
  padding: 0;
  background: none;
  color: inherit;
  font-size: 0.875em;
  line-height: 1;
  cursor: inherit;
}
</style>
