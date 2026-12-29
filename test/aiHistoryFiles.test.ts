import { expect, test } from 'bun:test';

import { writeHistoryWithFiles } from '../src/services/aiHistoryFiles';
import type { AIMessage } from '../src/types/messages';

const withFile = (file = new File(['текст'], 'Документ.txt')): AIMessage[] => [
  { role: 'user', content: 'Проверь файл', localFiles: [{ file }] }
];

test('при обычной записи оригинал сохраняется без повторного чтения', async (): Promise<void> => {
  const messages = withFile();
  let attempts = 0;

  await writeHistoryWithFiles(messages, async snapshot => {
    attempts++;
    expect(snapshot).toBe(messages);
  });

  expect(attempts).toBe(1);
});

for (const failure of [
  new DOMException('File quota exceeded', 'QuotaExceededError'),
  new DOMException('Storage closed', 'UnknownError'),
  new DOMException('Transaction aborted', 'AbortError')
]) {
  test(`ошибка ${failure.name} не приводит к повторной записи истории`, async (): Promise<void> => {
    let attempts = 0;

    const result = writeHistoryWithFiles(withFile(), async () => {
      attempts++;
      throw failure;
    });

    await expect(result).rejects.toBe(failure);
    expect(attempts).toBe(1);
  });
}

const fileError = new DOMException(
  'Error preparing Blob/File data to be stored in object store',
  'UnknownError'
);

test('для текста без вложений ошибка хранилища не приводит к повтору', async (): Promise<void> => {
  let attempts = 0;

  const result = writeHistoryWithFiles(
    [{ role: 'assistant', content: 'Ответ' }],
    async () => {
      attempts++;
      throw fileError;
    }
  );

  await expect(result).rejects.toBe(fileError);
  expect(attempts).toBe(1);
});

test('отказ при сохранении байтов не скрывается и не меняет исходное сообщение', async (): Promise<void> => {
  const file = new File(['текст'], 'Документ.txt');
  const messages = withFile(file);
  const failure = new Error('Диалог очищен');
  let attempts = 0;

  const result = writeHistoryWithFiles(messages, async snapshot => {
    attempts++;
    if (attempts === 1) throw fileError;

    expect(snapshot[0].localFiles).toBeUndefined();
    expect(snapshot[0].localFileBytes?.[0].file.bytes.byteLength).toBe(
      file.size
    );

    throw failure;
  });

  await expect(result).rejects.toBe(failure);
  expect(attempts).toBe(2);
  expect(messages[0].localFiles?.[0].file).toBe(file);
});

test('если исходный файл прочитан не полностью, неполная копия не записывается', async (): Promise<void> => {
  const file = new File(['текст'], 'Документ.txt');
  file.arrayBuffer = async (): Promise<ArrayBuffer> => new ArrayBuffer(1);
  let attempts = 0;

  const result = writeHistoryWithFiles(withFile(file), async () => {
    attempts++;
    throw fileError;
  });

  await expect(result).rejects.toThrow('Не удалось прочитать файл');
  expect(attempts).toBe(1);
});
