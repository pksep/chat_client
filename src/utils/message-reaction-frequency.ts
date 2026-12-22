const defaultReactions = ['❤️', '🔥', '👍', '😂', '👌', '😭'];
const historyLimit = 64;
const storageKey = (apiUrl: string, userId: string) =>
  `chat.reaction-frequency.v1:${JSON.stringify([apiUrl.replace(/\/+$/, ''), userId])}`;

const validReaction = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 48;

function readReactionHistory(key: string): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || 'null');
    return Array.isArray(data)
      ? data.slice(-historyLimit).filter(validReaction)
      : [];
  } catch {
    return [];
  }
}

export function getQuickMessageReactions(
  apiUrl: string,
  userId?: string
): string[] {
  const history =
    apiUrl && userId ? readReactionHistory(storageKey(apiUrl, userId)) : [];
  const counts = new Map<string, number>();
  for (const emoji of history) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
  const frequent = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([emoji]) => emoji);
  return [...new Set([...frequent, ...defaultReactions])].slice(
    0,
    defaultReactions.length
  );
}

export function rememberMessageReaction(
  apiUrl: string,
  userId: string | undefined,
  reaction: string
): void {
  if (!apiUrl || !userId || !validReaction(reaction)) return;
  const key = storageKey(apiUrl, userId);
  const history = readReactionHistory(key);
  try {
    localStorage.setItem(
      key,
      JSON.stringify([...history, reaction].slice(-historyLimit))
    );
  } catch {
    // Быстрые реакции доступны со стандартным набором и без локального хранилища.
  }
}
