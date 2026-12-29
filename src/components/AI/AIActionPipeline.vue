<template>
  <section
    class="ai-action-pipeline"
    data-testid="AI-ActionPipeline"
    :aria-label="task.title"
  >
    <ol class="ai-action-pipeline__steps">
      <li
        v-for="(step, index) in task.steps"
        :key="step.key"
        class="ai-action-pipeline__step"
        :data-step="step.key"
        :data-status="step.status"
        :aria-label="stepLabel(step, index)"
        :aria-current="isRunning(step) ? 'step' : undefined"
      >
        <span
          class="ai-action-pipeline__indicator"
          :class="{ 'ai-action-pipeline__indicator--running': isRunning(step) }"
          :data-testid="`AI-ActionPipeline-Status-${step.key}`"
        >
          <Badges
            class="ai-action-pipeline__number"
            :text="String(index + 1)"
            :type="badgeTypes[step.status]"
            :disabled="true"
            :data-testid="`AI-ActionPipeline-Number-${step.key}`"
            aria-hidden="true"
          />
          <span
            v-if="isRunning(step)"
            class="ai-action-pipeline__progress"
            aria-hidden="true"
          />
        </span>
        <span class="ai-action-pipeline__copy">
          {{ step.title }}
          <span
            v-if="missingErpConfirmation(step)"
            class="ai-action-pipeline__unconfirmed"
          >
            {{ unconfirmedLabel }}
          </span>
          <a
            v-if="cardLinks.has(index)"
            class="ai-action-pipeline__link"
            :href="step.erpCardUrl"
            target="_blank"
            rel="noopener noreferrer"
            @click.stop="openErpCard"
            >Открыть в СЭП</a
          >
        </span>
      </li>
    </ol>
    <div
      v-if="task.summary"
      class="ai-action-pipeline__summary"
      data-testid="AI-ActionPipeline-Summary"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ task.summary }}
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Badges, BadgesTypeEnum } from '@pksep/yui';
import type { AiActionTask } from '../../services/aiActionTasks';
import { openErpCard } from '../../services/aiErpCard';
import { erpCardIdentity } from '../../services/aiActionTaskContract';

const props = defineProps<{
  task: AiActionTask;
}>();

type Step = AiActionTask['steps'][number];

const cardLinks = computed((): Set<number> => {
  const seen = new Set<string>();
  const links = new Set<number>();

  props.task.steps.forEach((step, index) => {
    if (step.status !== 'completed' || !step.erpCardUrl) return;

    const card = erpCardIdentity(step.erpCardUrl);
    if (!card || seen.has(card)) return;

    seen.add(card);
    links.add(index);
  });

  return links;
});

const statusLabels: Record<Step['status'], string> = {
  pending: 'Ожидает выполнения',
  running: 'Выполняется',
  verifying: 'Проверяю результат',
  completed: 'Выполнено и проверено',
  failed: 'Не выполнено',
  uncertain: 'Результат требует проверки',
  cancelled: 'Отменено',
  blocked: 'Ожидает предыдущий шаг',
  waiting_approval: 'Ожидает подтверждения'
};
const unconfirmedLabel =
  'СЭП пока не подтвердила этот запрос. Повтор заблокирован.';

function missingErpConfirmation(step: Step): boolean {
  return (
    step.status === 'uncertain' &&
    step.retryable === false &&
    step.details?.toolName.startsWith('erp_') === true
  );
}

function stepLabel(step: Step, index: number): string {
  const status = missingErpConfirmation(step)
    ? unconfirmedLabel
    : statusLabels[step.status];

  return `${index + 1}. ${step.title}. ${status}`;
}

const badgeTypes: Record<Step['status'], BadgesTypeEnum> = {
  pending: BadgesTypeEnum.default,
  running: BadgesTypeEnum.blue,
  verifying: BadgesTypeEnum.blue,
  completed: BadgesTypeEnum.green,
  failed: BadgesTypeEnum.red,
  uncertain: BadgesTypeEnum.orange,
  cancelled: BadgesTypeEnum.disabled,
  blocked: BadgesTypeEnum.default,
  waiting_approval: BadgesTypeEnum.blue
};
const isRunning = (step: Step): boolean =>
  ['running', 'verifying'].includes(step.status);
</script>

<style scoped>
.ai-action-pipeline {
  align-self: flex-start;
  box-sizing: border-box;
  min-width: 0;
  width: fit-content;
  max-width: 100%;
  margin-top: 8px;
  padding: 0;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}
.ai-action-pipeline__summary {
  margin-top: 12px;
  font-size: 14px;
  line-height: 21px;
  white-space: pre-line;
  -webkit-user-select: text;
  user-select: text;
}

.ai-action-pipeline__steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}
.ai-action-pipeline__step {
  position: relative;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  gap: 8px;
  min-width: 0;
}
.ai-action-pipeline__step:not(:last-child)::before {
  content: '';
  position: absolute;
  top: 28px;
  bottom: -8px;
  left: 11.5px;
  width: 1px;
  background: var(--border-table);
  pointer-events: none;
}
.ai-action-pipeline__indicator {
  position: relative;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 24px;
  height: 24px;
}
.ai-action-pipeline__number {
  cursor: default;
}
.ai-action-pipeline__number :deep(.badges-text) {
  box-sizing: border-box;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 50%;
  font-variant-numeric: tabular-nums;
}
.ai-action-pipeline__indicator--running :deep(.badges-text) {
  width: 20px;
  height: 20px;
}
.ai-action-pipeline__progress {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border-radius: 50%;
  pointer-events: none;
}
.ai-action-pipeline__unconfirmed {
  display: block;
  font-size: 13px;
  line-height: 18px;
}

.ai-action-pipeline__link {
  display: block;
  width: fit-content;
  color: var(--text-link, var(--action-primary-bg));
}

.ai-action-pipeline__copy {
  min-width: 0;
  font-size: 14px;
  line-height: 24px;
  cursor: text;
  -webkit-user-select: text;
  user-select: text;
}
</style>
