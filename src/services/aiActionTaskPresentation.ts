import type { AiActionTask } from './aiActionTaskContract';

/** Для старых ответов без итога сохраняем причины отказа. */
export function actionTaskSummary(task: AiActionTask): string {
  if (task.summary) return task.summary;

  return task.steps
    .filter(
      step => step.status === 'failed' && (step.message || step.resolution)
    )
    .map(step => {
      const resolution = step.resolution?.startsWith(
        'Уточните указанные данные. Новые параметры нужно согласовать'
      )
        ? undefined
        : step.resolution;
      const reason = [step.message, resolution].filter(Boolean).join(' ');

      const creationConflict =
        step.details?.toolName.endsWith('erp_entity_editor_create') &&
        step.message?.includes('Новая карточка не создана.');

      return task.steps.length === 1 || creationConflict
        ? reason
        : `${step.title}: ${reason}`;
    })
    .join('\n');
}
