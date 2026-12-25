<template>
  <div class="ai-production__positions">
    <div class="ai-production__line">
      <strong>Позиции ({{ items.length }})</strong>
      <Button
        v-if="canFilter"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :aria-pressed="remaining"
        data-testid="AI-Production-Filter"
        @click.stop="remaining = !remaining"
        >{{ remaining ? 'Показать все' : 'Только с остатком' }}</Button
      >
    </div>
    <div
      v-for="(item, index) in items"
      :key="index"
      class="ai-production__line ai-production__row"
    >
      <span
        >{{ item.name
        }}<small v-if="item.designation">{{
          item.designation
        }}</small></span
      >
      <strong v-if="item.completed !== null"
        >{{ item.completed }} из {{ item.quantity }}</strong
      >
      <span v-else class="ai-production__unknown">
        План {{ item.quantity }}
        <small>Нет данных о выпуске</small>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Button, ButtonTypeEnum, SizesEnum } from '@pksep/yui';
import type { ProductionTask } from '../../services/aiProductionSurface';

const props = defineProps<{ task: ProductionTask }>();
const remaining = ref(false);

const unfinished = computed(() =>
  props.task.positions.filter(p => p.completed !== null && p.completed < p.quantity)
);
const canFilter = computed(
  () =>
    unfinished.value.length > 0 &&
    unfinished.value.length < props.task.positions.length
);
const items = computed(() =>
  remaining.value && canFilter.value ? unfinished.value : props.task.positions
);
</script>

<style scoped>
.ai-production__positions {
  display: grid;
  min-width: 0;
  gap: 8px;
}

.ai-production__line {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  justify-content: space-between;
}

.ai-production__line > span {
  flex: 1 1 130px;
}

.ai-production__positions small {
  display: block;
  font-size: 12px;
  color: color-mix(in srgb, var(--text-secondary) 70%, var(--text-primary));
}

.ai-production__line > .ai-production__unknown {
  flex: 0 1 auto;
  text-align: end;
}

.ai-production__row {
  border-top: 1px solid var(--border-table);
  padding-top: 6px;
}
</style>
