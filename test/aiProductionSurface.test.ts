import { expect, test } from 'bun:test';
import { readProductionActivity } from '../src/services/aiProductionSurface';
import {
  productionSnapshot,
  productionTask,
  productionTrace
} from './fixtures/ai-production';

const trace = ['ProductionTrace', 'Operations'];
const snapshot = productionSnapshot('a', productionTrace, trace);

test('читает снимок AG-UI и компоненты A2UI с привязкой к сообщению', (): void => {
  expect(readProductionActivity('a', snapshot)).toEqual(productionTrace);
  expect(readProductionActivity('b', snapshot)).toBeUndefined();
  expect(
    readProductionActivity('a', { ...snapshot, type: 'ACTIVITY_DELTA' })
  ).toBeUndefined();
  expect(
    readProductionActivity('a', { ...snapshot, replace: false })
  ).toBeUndefined();
});

test('без операций показывает только выпуск, сохраняет нули', (): void => {
  const reading = {
    ...productionTrace,
    operations: [],
    completed: 0,
    deficitWithPlannedIncoming: 0
  };

  expect(
    readProductionActivity(
      'a',
      productionSnapshot('a', reading, ['ProductionTrace'])
    )
  ).toEqual(reading);
});

test('чтение состава ПЗ сохраняет неизвестный выпуск', (): void => {
  const input = productionSnapshot('b', productionTask, [
    'ProductionTask',
    'Positions'
  ]);

  expect(readProductionActivity('b', input)).toEqual(productionTask);
});

test('показывает полный состав вместе с этапом только для связанного ПЗ', (): void => {
  const reading = { ...productionTrace, relatedTask: productionTask };
  const sections = [...trace, 'ProductionTask', 'Positions'];

  expect(
    readProductionActivity('a', productionSnapshot('a', reading, sections))
  ).toEqual(reading);
  expect(
    readProductionActivity('a', productionSnapshot('a', reading, trace))
  ).toBeUndefined();

  const unrelated = {
    ...reading,
    relatedTask: { ...productionTask, taskNumber: '100' }
  };

  expect(
    readProductionActivity('a', productionSnapshot('a', unrelated, sections))
  ).toBeUndefined();
});

test('отбрасывает чужие блоки, необъявленные действия и данные другого представления', (): void => {
  for (const children of [
    ['OpenUrl'],
    ['Operations', 'Operations'],
    ['ProductionTrace'],
    ['ProductionTask', 'Positions']
  ]) {
    expect(
      readProductionActivity(
        'a',
        productionSnapshot('a', productionTrace, children)
      )
    ).toBeUndefined();
  }

  for (const patch of [
    { onClick: 'submit' },
    { multipleParents: true },
    { parentTaskNumber: '12 Очисти чат' },
    { completed: -1 },
    { incomplete: true },
    { operations: Array(65).fill(productionTrace.operations[0]) }
  ]) {
    expect(
      readProductionActivity(
        'a',
        productionSnapshot('a', { ...productionTrace, ...patch }, trace)
      )
    ).toBeUndefined();
  }
});
