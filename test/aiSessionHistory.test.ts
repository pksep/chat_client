import { expect, test } from 'bun:test';
import { withSessionHistory } from '../src/services/aiSessionHistory';

test('открытие дожидается фоновой записи только своего чата', async (): Promise<void> => {
  let history = 'прежний ответ';
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const save = withSessionHistory('a', async () => {
    await gate;
    history = 'результат';
  });
  const open = withSessionHistory('a', async () => history);

  expect(await withSessionHistory('b', async () => history)).toBe('прежний ответ');
  finish();

  await save;
  expect(await open).toBe('результат');
});

test('отказ записи возвращается доставке и не блокирует открытие и повтор', async (): Promise<void> => {
  const failed = withSessionHistory('а', async () => { throw new Error('нет места'); });
  const next = withSessionHistory('а', async () => 1);

  await expect(failed).rejects.toThrow('нет места');
  expect(await next).toBe(1);
  expect(await withSessionHistory('а', async () => 2)).toBe(2);
});
