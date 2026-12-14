// Текст причины и объект события могут содержать произвольные данные.
// Передаём только стандартные числовые коды и признак корректного закрытия.
export function socketCloseDiagnostics(detail: unknown): {
  closeCode?: number;
  wasClean?: boolean;
} {
  if (!detail || typeof detail !== 'object' || !('context' in detail))
    return {};
  const event = detail.context;
  if (!event || typeof event !== 'object' || !('code' in event)) return {};
  const code = event.code;
  if (
    typeof code !== 'number' ||
    !Number.isInteger(code) ||
    code < 1000 ||
    code > 4999
  )
    return {};
  return {
    closeCode: code,
    ...('wasClean' in event && typeof event.wasClean === 'boolean'
      ? { wasClean: event.wasClean }
      : {})
  };
}
