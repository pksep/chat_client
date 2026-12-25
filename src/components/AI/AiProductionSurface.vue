<template>
  <Card
    v-if="reading"
    class="ai-production"
    data-testid="AI-Production"
    role="group"
    :aria-label="'Производственное задание ' + reading.taskNumber"
  >
    <div class="ai-production__body">
      <div class="ai-production__line">
        <strong>ПЗ {{ reading.taskNumber }}</strong>
        <time :datetime="reading.dataAsOf">{{
          date.format(new Date(reading.dataAsOf))
        }}</time>
      </div>
      <template v-if="'operations' in reading">
        <div>
          <strong>{{ reading.entity.name }}</strong>
          <span v-if="reading.entity.designation">
            · {{ reading.entity.designation }}</span
          >
        </div>
        <div v-if="context.length" class="ai-production__context">
          {{ context.join(' · ') }}
        </div>
        <div class="ai-production__line">
          <span>Выпуск</span>
          <strong>{{ reading.completed }} из {{ reading.quantity }}</strong>
        </div>
        <div class="ai-production__line">
          <span>С учётом плановых поступлений</span>
          <Badges
            class="ai-production__deficit"
            :type="
              reading.deficitWithPlannedIncoming < 0
                ? BadgesTypeEnum.orange
                : BadgesTypeEnum.green
            "
            :disabled="true"
            :text="
              reading.deficitWithPlannedIncoming < 0
                ? 'Не хватает ' + Math.abs(reading.deficitWithPlannedIncoming)
                : 'Дефицита нет'
            "
            data-testid="AI-Production-Deficit"
          />
        </div>
        <Accordion
          v-if="reading.operations.length"
          class="ai-production__operations"
          data-testid="AI-Production-Operations"
          @toggle="onToggle"
        >
          <template #summary
            >Операции ({{ reading.operations.length }})</template
          >
          <div
            v-for="(step, index) in reading.operations"
            :key="index"
            class="ai-production__line"
          >
            <span>{{ step.name }}</span>
            <strong>{{ step.completed ?? 'Нет данных' }}</strong>
          </div>
        </Accordion>
        <Accordion
          v-if="reading.relatedTask"
          class="ai-production__operations"
          data-testid="AI-Production-Related"
          @toggle="onToggle"
        >
          <template #summary>
            Состав ПЗ {{ reading.relatedTask.taskNumber }}
            ({{ reading.relatedTask.positions.length }})
          </template>
          <AiProductionPositions :task="reading.relatedTask" />
        </Accordion>
        <Button
          v-if="
            !selection &&
            reading.relatedTask?.taskNumber !==
              (reading.parentTaskNumber ?? reading.taskNumber)
          "
          class="ai-production__ask"
          :type="ButtonTypeEnum.outline"
          :size="SizesEnum.small"
          data-testid="AI-Production-Ask"
          @click.stop="ask(reading.parentTaskNumber ?? reading.taskNumber)"
          >Вставить вопрос по ПЗ
          {{ reading.parentTaskNumber ?? reading.taskNumber }}</Button
        >
      </template>
      <AiProductionPositions v-else :task="reading" />
    </div>
  </Card>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import {
  Accordion,
  Badges,
  BadgesTypeEnum,
  Button,
  ButtonTypeEnum,
  Card,
  SizesEnum
} from '@pksep/yui';
import { readProductionActivity } from '../../services/aiProductionSurface';
import AiProductionPositions from './AiProductionPositions.vue';

const props = defineProps<{
  messageId: string;
  activity: unknown;
  selection: boolean;
}>();
const emit = defineEmits<{ draft: [question: string]; layout: [] }>();
const date = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit'
});
const reading = computed(() =>
  readProductionActivity(props.messageId, props.activity)
);

const context = computed(() => {
  const value = reading.value;

  if (!value || !('operations' in value)) return [];

  return [
    value.orderNumber && 'Заказ ' + value.orderNumber,
    value.stockOrderNumber && 'Заказ склада ' + value.stockOrderNumber,
    value.parentTaskNumber && 'ПЗ родителя ' + value.parentTaskNumber
  ].filter(Boolean);
});

onMounted(() => {
  if (reading.value) emit('layout');
});

function onToggle(event: Event): void {
  if (
    event.target instanceof HTMLDetailsElement &&
    event.target.open &&
    event.target.clientHeight < 240
  ) {
    emit('layout');
  }
}

function ask(number: string): void {
  emit(
    'draft',
    `Покажи состав ПЗ ${number}, выпуск и остаток по каждой позиции.`
  );
}
</script>

<style scoped>
.ai-production {
  min-width: 0;
  box-sizing: border-box;
  width: min(100%, 480px);
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.4;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.ai-production__body {
  width: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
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

.ai-production__context,
.ai-production time {
  display: block;
  font-size: 12px;
  color: color-mix(in srgb, var(--text-secondary) 70%, var(--text-primary));
}

.ai-production__deficit {
  --tag-orange-text: var(--text-black, #181818);
  --tag-green-text: var(--text-black, #181818);
}

.ai-production__operations {
  --padding: 8px 10px;
  --padding-left: 10px;
  --padding-right: 10px;
  --padding-bottom: 0;
}

.ai-production__operations :deep(summary) {
  font-size: 14px;
  color: var(--text-primary);
}

.ai-production__operations .ai-production__positions {
  padding: 6px 10px 10px;
}

.ai-production__operations .ai-production__line {
  border-top: 1px solid var(--border-table);
  padding: 6px 10px;
}

.ai-production__ask {
  justify-self: start;
  max-width: 100%;
  white-space: normal;
  height: auto;
  min-height: 32px;
}
</style>
