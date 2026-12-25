import { describe, expect, test } from 'bun:test';
import { aiActionTaskSchema } from '../src/services/aiActionTaskContract';
import {
  approvalDecisionFromMessage,
  formatPlannedAction,
  formatApprovalMessage,
  isStaleApprovalResponse
} from '../src/services/mastraApproval';

describe('переход в карточку после операции', () => {
  const step = {
    key: 'create',
    title: 'Создать деталь',
    status: 'completed',
    dependencies: [],
    details: { toolName: 'erp_entity_editor_create', input: {} }
  };
  const schema = aiActionTaskSchema.shape.steps.element;

  test('принимает прямую ссылку СЭП и прежний ответ без ссылки', () => {
    const erpCardUrl = 'http://127.0.0.1:8080/baseproducts/detal/edit/false/45';

    expect(schema.parse({ ...step, erpCardUrl }).erpCardUrl).toBe(erpCardUrl);
    expect(schema.parse(step)).toEqual(step);
  });

  test.each([
    'fileQ=a.png',
    'fileQ=a.png&fileId=17',
    'fileCategory=ban&fileQ=a%26b.png&fileId=17'
  ])('сохраняет переход в базу файлов %s', query => {
    const erpCardUrl = 'http://127.0.0.1:8080/filebase?' + query;

    expect(schema.parse({ ...step, erpCardUrl }).erpCardUrl).toBe(erpCardUrl);
  });

  test.each([
    'https://portal.example/filebase?fileQ=a.png&fileId=0',
    'https://portal.example/filebase?fileQ=a.png&fileId=1.5',
    'https://portal.example/filebase?fileQ=a.png&fileId=1&fileId=2',
    'https://portal.example/filebase?fileQ=a.png&fileId=9007199254740992',
    'https://portal.example/filebase?fileQ=a.png&fileId=1&next=other',
    'https://portal.example/filebase?fileQ=a.png&fileCategory=other',
    'https://portal.example/filebase?fileQ=a.png&fileQ=b.png',
    'javascript:alert(1)',
    'https://portal.example/redirect/45',
    'https://login:password@portal.example/cbed/edit/false/45',
    'https://portal.example/cbed/edit/false/45?token=secret'
  ])('сохраняет результат и скрывает неподходящую ссылку %s', erpCardUrl => {
    const result = schema.parse({ ...step, erpCardUrl });

    expect(result.status).toBe('completed');
    expect(result.erpCardUrl).toBeUndefined();
  });
});

describe('isStaleApprovalResponse', () => {
  test.each([
    'could not find an active or suspended run for thread',
    'could not find a suspended run for runId',
    {
      error:
        'The run may have already completed. Ensure resumeStream() is called with a currently-suspended run.'
    },
    { code: 'AGENT_SEND_TOOL_APPROVAL_NO_ACTIVE_THREAD_RUN' }
  ])('распознаёт устаревшее подтверждение Mastra', payload => {
    expect(isStaleApprovalResponse(payload)).toBe(true);
  });

  test('не считает обычную серверную ошибку устаревшим подтверждением', () => {
    expect(isStaleApprovalResponse({ error: 'Internal Server Error' })).toBe(
      false
    );
  });
});

describe('formatApprovalMessage', () => {
  test('короткий ответ не подтверждает изменения вместо карточки', () => {
    for (const text of ['да', 'Да!', 'Ок', 'подтверждаю', 'согласен']) {
      expect(approvalDecisionFromMessage(text)).toBeNull();
    }

    expect(approvalDecisionFromMessage('отмена')).toBe('decline');
  });

  test('показывает параметры шага из настоящей команды, включая количество', () => {
    const text = formatPlannedAction('sep_erp_specification_item_add', {
      parentType: 'cbed', parentName: 'Узел A', section: 'listDetal',
      itemName: 'Ось & вал', quantity: 7, position: 4
    });

    expect(text).toContain('Узел A');
    expect(text).toContain('Ось & вал');
    expect(text).toContain('количестве 7');
    expect(text).toContain('позицию 4');
  });

  test('показывает всю инструкцию, сервисы и режим, экранирует разметку', () => {
    const text = formatApprovalMessage({
      runId: 'r', toolCallId: 't', toolName: 'skill_save',
      args: {
        title: 'Проверка', expectedVersion: 3, trigger: 'Проверь заказ',
        instruction: 'Показать '.repeat(30) + '<img> сроки', services: ['sep', 'board'], access: 'read'
      }
    });

    expect(text).toContain('версия 4');
    expect(text).toContain('Только чтение');
    expect(text).toContain('СЭП, Доска');
    expect(text).toContain('&lt;img&gt; сроки');
  });

  test('показывает точную область наблюдения до создания расписания', () => {
    const text = formatApprovalMessage({
      runId: 'r', toolCallId: 't', toolName: 'automation_schedule_create',
      args: {
        title: 'Готовность', task: 'Показать дефицит', recurrence: { kind: 'daily', times: ['08:00'] },
        watch: { type: 'detal', reference: 'Д-16', orderNumber: '154', parentTaskNumber: '13.1', notify: 'risks' }
      }
    });

    expect(text).toContain('Д-16');
    expect(text).toContain('ПЗ родителя 13.1');
    expect(text).toContain('заказ 154');
    expect(text).toContain('рисках');
    expect(text).toContain('08:00');
  });

  test('показывает только вопрос для карточки с кнопками подтверждения', () => {
    const message = formatApprovalMessage({
      runId: 'run-test',
      toolCallId: 'tool-test',
      toolName: 'erp_actions_erp_specification_item_update',
      args: {
        parentType: 'cbed',
        parentName: 'Насосная станция',
        parentDesignation: '022.01-12.00СБ',
        section: 'detal',
        itemName: 'Палец (комбипривод)',
        itemDesignation: '119.01-03.03.03',
        quantity: 1
      }
    });

    expect(message).not.toContain('Ответьте');
    expect(message).not.toMatch(/[—–]/u);
    expect(message).toContain('количество: 1');
  });

  test('описывает расписание без технического токена и cron', () => {
    const message = formatApprovalMessage({
      runId: 'run-test',
      toolCallId: 'tool-test',
      toolName: 'automation_schedule_create',
      args: {
        title: 'Утренняя сводка',
        task: 'Подготовь сводку по дефициту изделий ERP',
        recurrence: { kind: 'daily', times: ['08:00'] },
        timezone: 'Europe/Moscow',
        capabilityCheckToken: 'internal-token'
      }
    });

    expect(message).toContain('ежедневно в 08:00');
    expect(message).toContain('Подготовь сводку по дефициту изделий ERP');
    expect(message).not.toContain('internal-token');
    expect(message).not.toContain('cron');
  });

  test('понятно описывает создание отгрузки со счётом из чата', () => {
    const message = formatApprovalMessage({
      runId: 'run-test',
      toolCallId: 'tool-test',
      toolName: 'erp_actions_erp_shipment_create_with_attachment',
      args: {
        attachmentName: 'Счёт 174.pdf',
        productName: 'Насосная станция',
        productDesignation: '022.01-12.00СБ',
        buyerName: 'ООО Пример',
        quantity: 2,
        plannedShipmentAt: '2026-09-15'
      }
    });

    expect(message).toContain('Создать задачу на отгрузку');
    expect(message).toContain('ООО Пример');
    expect(message).toContain('Счёт 174.pdf');
    expect(message).toContain('прикреплён к задаче');
    expect(message).not.toMatch(/[—–]/u);
  });
});
