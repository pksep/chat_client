import { shallowReactive } from 'vue';

export type AiTextDraft = Readonly<{ html: string }>;

const prefix = 'sep:chat:ai-draft:v1:';
const texts = shallowReactive(new Map<string, AiTextDraft | null>());

export function aiDraftKey(scope: string | undefined, session: string): string {
  return scope ? prefix + scope + ':' + session : 'temporary:' + session;
}

/** Память приложения также сохраняет ввод при запрете записи в хранилище браузера. */
export function readAiDraft(
  key: string,
  sanitize: (html: string) => string
): AiTextDraft | null {
  const saved = texts.get(key);

  if (saved !== undefined) return saved;
  if (!key.startsWith(prefix)) return null;

  try {
    const raw = localStorage.getItem(key);

    if (raw) {
      const draft = { html: sanitize(raw) };

      texts.set(key, draft);

      return draft;
    }
  } catch {
    // Без доступа к хранилищу работаем в памяти текущего окна.
  }

  return null;
}

function store(key: string, value: AiTextDraft | null): void {
  // Синхронный наблюдатель может сразу прочитать ключ заново.
  // Сначала меняем хранилище, затем обновляем поле в открытой беседе.
  if (key.startsWith(prefix)) {
    try {
      if (value) localStorage.setItem(key, value.html);
      else if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    } catch {
      texts.set(key, value);

      return;
    }
  }

  if (value) texts.set(key, value);
  else texts.delete(key);
}

export function writeAiDraft(key: string, html: string): void {
  if (texts.get(key)?.html === html) return;

  const empty = /^(?:\s|<p>|<\/p>|<br\s*\/?>|&nbsp;)*$/iu.test(html);

  store(key, empty ? null : { html });
}

/** При первой отправке временный чат получает постоянный идентификатор. */
export function moveAiDraft(previous: string, current: string): void {
  const draft = texts.get(previous);

  if (!draft || previous === current) return;

  store(current, draft);
  store(previous, null);
}

export function clearAiDraft(
  key: string,
  submitted?: AiTextDraft | null
): void {
  // После отправки сотрудник мог вернуться в чат и ввести даже тот же текст заново.
  if (submitted !== undefined && texts.get(key) !== submitted) return;

  store(key, null);
}

export function clearAiDraftsForUser(scope: string): void {
  const ownerPrefix = prefix + scope + ':';
  const keys = new Set(texts.keys());

  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);

      if (key?.startsWith(ownerPrefix)) keys.add(key);
    }
  } catch {
    // В памяти очищаем и при недоступном хранилище.
  }

  for (const key of keys) {
    if (key.startsWith(ownerPrefix) || !key.startsWith(prefix))
      clearAiDraft(key);
  }
}
