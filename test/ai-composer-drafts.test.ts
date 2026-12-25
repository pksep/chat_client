import { afterAll, beforeEach, expect, test } from 'bun:test';
import { computed, watch } from 'vue';
import {
  aiDraftKey,
  clearAiDraft,
  clearAiDraftsForUser,
  moveAiDraft,
  readAiDraft,
  writeAiDraft
} from '../src/utils/ai-composer-drafts';

const saved = new Map<string, string>();
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const owner = JSON.stringify(['https://local.test', '1']);
const peer = JSON.stringify(['https://local.test', '2']);
const elsewhere = JSON.stringify(['https://other.test', '1']);
const first = aiDraftKey(owner, 'a');
const second = aiDraftKey(owner, 'b');
const blank = aiDraftKey(owner, 'new-chat');
const read = (key: string): string | undefined =>
  readAiDraft(key, value => value)?.html;
let blocked = false;

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length(): number {
      return saved.size;
    },
    key: (index: number): string | undefined => [...saved.keys()][index],
    setItem(key: string, value: string): void {
      if (blocked) throw new Error('недоступно');

      saved.set(key, value);
    },
    getItem: (key: string): string | null => saved.get(key) ?? null,
    removeItem(key: string): void {
      if (blocked) throw new Error('недоступно');

      saved.delete(key);
    }
  }
});

beforeEach((): void => {
  blocked = false;

  for (const scope of [owner, peer, elsewhere]) clearAiDraftsForUser(scope);
  saved.clear();
});

afterAll((): void => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

test('текст раздельный для вкладок, пользователей и серверов', (): void => {
  writeAiDraft(first, 'А');
  writeAiDraft(second, 'Б');
  writeAiDraft(blank, 'Новый');

  expect(read(first)).toBe('А');
  expect(read(second)).toBe('Б');
  expect(read(blank)).toBe('Новый');
  expect(read(aiDraftKey(owner, 'new-agent'))).toBeUndefined();
  expect(read(aiDraftKey(peer, 'a'))).toBeUndefined();
  expect(read(aiDraftKey(elsewhere, 'a'))).toBeUndefined();
  expect(read(aiDraftKey(undefined, 'a'))).toBeUndefined();
  expect(saved.size).toBe(3);
});

test('восстановление обрабатывает хранимую разметку и не повторяет чтение', (): void => {
  saved.set(first, '<p>Черновик</p><script>1</script>');
  const draft = readAiDraft(first, value => value.split('<script>')[0]);

  expect(draft?.html).toBe('<p>Черновик</p>');
  expect(read(first)).toBe('<p>Черновик</p>');
});

test('поздняя квитанция не удаляет заново набранный текст', (): void => {
  writeAiDraft(first, 'Отправлено');
  const sent = readAiDraft(first, value => value);

  writeAiDraft(first, '');
  writeAiDraft(first, 'Отправлено');
  clearAiDraft(first, sent);

  expect(read(first)).toBe('Отправлено');
});

test('переносит первый запрос в созданную сессию до приёма сервером', (): void => {
  writeAiDraft(blank, 'Начало');
  const sent = readAiDraft(blank, value => value);

  moveAiDraft(blank, first);
  expect(read(first)).toBe('Начало');
  expect(read(blank)).toBeUndefined();
  clearAiDraft(first, sent);
  expect(read(first)).toBeUndefined();
  expect(saved.size).toBe(0);
});

test('при выходе удаляет только записи этого пользователя, включая неоткрытые чаты', (): void => {
  writeAiDraft(first, 'А');
  saved.set(second, 'Б');
  writeAiDraft(aiDraftKey(peer, 'a'), 'В');
  saved.set('inputs', 'Обычные сообщения');

  clearAiDraftsForUser(owner);

  expect(read(first)).toBeUndefined();
  expect(read(second)).toBeUndefined();
  expect(read(aiDraftKey(peer, 'a'))).toBe('В');
  expect(saved.get('inputs')).toBe('Обычные сообщения');
});

test('запрет записи не ломает ввод, удаление и повторное отображение', (): void => {
  writeAiDraft(first, 'Предыдущий');
  blocked = true;
  const shown = computed(() => read(first));

  expect(shown.value).toBe('Предыдущий');
  writeAiDraft(first, 'Следующий');
  expect(shown.value).toBe('Следующий');
  writeAiDraft(first, '<p><br></p>');
  expect(shown.value).toBeUndefined();
  expect(read(first)).toBeUndefined();
});

test('снятие текста принятым запросом меняет открытый заново редактор', (): void => {
  writeAiDraft(first, '<p>Запрос</p>');
  const current = computed(() => read(first));

  expect(current.value).toBe('<p>Запрос</p>');
  clearAiDraft(first);
  expect(current.value).toBeUndefined();
  expect(saved.has(first)).toBe(false);
});

test('синхронный читатель видит очистку после удаления текста', (): void => {
  writeAiDraft(first, 'Стереть');
  const current = computed(() => read(first));
  const stop = watch(current, () => {}, { flush: 'sync' });

  writeAiDraft(first, '<p></p>');
  stop();
  expect(current.value).toBeUndefined();
  expect(read(first)).toBeUndefined();
});
