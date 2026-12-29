const pending = new Map<string, Promise<void>>();

/** Открытие чата и фоновая запись не должны брать две разные копии его истории. */
export async function withSessionHistory<T>(
  sessionId: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = pending.get(sessionId) ?? Promise.resolve();
  const result = previous.then(operation);
  // Ошибку получает вызывающий код. Следующее открытие должно остаться доступным.
  const settled = result.then(
    () => undefined,
    () => undefined
  );
  pending.set(sessionId, settled);

  try {
    return await result;
  } finally {
    if (pending.get(sessionId) === settled) pending.delete(sessionId);
  }
}
