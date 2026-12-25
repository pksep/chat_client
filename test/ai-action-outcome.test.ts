import { describe, expect, test } from 'bun:test';
import { aiActionTaskSchema } from '../src/services/aiActionTaskContract';
import { actionTaskSummary } from '../src/services/aiActionTaskPresentation';

const task = {
  id: 'p1',
  requestId: 'message',
  title: 'Внести изменения',
  revision: 1,
  version: 3,
  digest: 'a'.repeat(64),
  approved: true,
  createdAt: 1,
  updatedAt: 2,
  completed: 1,
  status: 'partial',
  steps: [
    {
      key: 'file',
      title: 'Прикрепить документ',
      status: 'completed',
      dependencies: [],
      details: { toolName: 'erp_actions_erp_entity_file_attach', input: {} }
    },
    {
      key: 'blank',
      title: 'Назначить заготовку',
      status: 'failed',
      message: 'Укажите длину и ширину в мм.',
      resolution:
        'Уточните указанные данные. Новые параметры нужно согласовать отдельно.',
      dependencies: [],
      details: { toolName: 'erp_actions_erp_entity_editor_update', input: {} }
    }
  ]
};

describe('итог поручения в тексте сообщения', () => {
  test('сохраняет подтверждённый итог целиком без повторения отказа', () => {
    const summary =
      'Выполнено 1 из 2. Файл прикреплён.\nМатериал не назначен. Укажите длину и ширину в мм.';
    const current = aiActionTaskSchema.parse({ ...task, summary });

    expect(actionTaskSummary(current)).toBe(summary);
  });

  test('принимает сохранённые ответы прежнего формата', () => {
    expect(actionTaskSummary(aiActionTaskSchema.parse(task))).toBe(
      'Назначить заготовку: Укажите длину и ширину в мм.'
    );
  });

  test('не теряет итог успешной записи', () => {
    const summary = 'Файл прикреплён.';
    const current = aiActionTaskSchema.parse({
      ...task,
      steps: [task.steps[0]],
      status: 'completed',
      summary
    });

    expect(actionTaskSummary(current)).toBe(summary);
  });
});
