import { expect, test } from 'bun:test';
import {
  approvalDecisionFromMessage,
  findPendingToolApproval,
  formatApprovalMessage,
  isApprovalReply,
  type PendingToolApproval
} from '../src/services/mastraApproval';

const skill = {
  title: 'Проверка заказа',
  trigger: 'Проверь заказ',
  instruction: 'Покажи ПЗ родителя',
  services: ['sep', 'board'],
  access: 'read',
  expectedVersion: 0
};

const approval = (
  toolName: string,
  args: Record<string, unknown>
): PendingToolApproval => ({
  runId: 'skill-run',
  toolCallId: 'skill-call',
  toolName,
  args
});

test('предлагает сохранить правило в чате с фразой, инструкцией и доступом', () => {
  const request = approval('skill_save', skill);
  const text = formatApprovalMessage(request);

  expect(text).toContain('Сохранить навык «Проверка заказа»?');
  expect(text).toContain('Фраза запуска «Проверь заказ»');
  expect(text).toContain('СЭП, Доска');
  expect(text).toContain('Только чтение');
  expect(text).toContain(skill.instruction);
  expect(findPendingToolApproval([{ pendingToolApproval: request }])).toEqual(request);
});

test('показывает точное имя удаляемого навыка и предупреждает о потере истории', () => {
  const args = { title: 'Заказ <отчёт>', expectedVersion: 4 };
  const question = formatApprovalMessage(approval('skill_delete', args));

  expect(question).toContain('Удалить навык «Заказ &lt;отчёт&gt;»');
  expect(question).toContain('версия 4');
  expect(question).toContain('Все версии и история запусков');
  expect(question).not.toContain('skill_delete');
  expect(question).not.toContain('<отчёт>');
  expect(isApprovalReply('да')).toBe(true);
  expect(approvalDecisionFromMessage('да')).toBeNull();
  expect(approvalDecisionFromMessage('удали его')).toBeNull();
  expect(approvalDecisionFromMessage('нет')).toBe('decline');
});

test('отличает удаление от архива и восстановления', () => {
  for (const archived of [true, false]) {
    const text = formatApprovalMessage(approval('skill_set_archived', {
      title: skill.title,
      expectedVersion: 2,
      archived
    }));

    expect(text).toContain(archived ? 'Архивировать' : 'Восстановить');
    expect(text).not.toContain('Удалить');
    expect(text).toContain(skill.title);
  }
});
