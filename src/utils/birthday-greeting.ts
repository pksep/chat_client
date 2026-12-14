const openedGreetings = new Set<string>();

export async function claimBirthdayGreeting(
  accountKey: string,
  year: string,
  isCurrent: () => boolean
): Promise<boolean> {
  const key = `chat:birthday-greeting:shown:${accountKey}:${year}`;
  const claim = () => {
    if (!isCurrent() || openedGreetings.has(key)) return false;
    try {
      if (localStorage.getItem(key)) return false;
      localStorage.setItem(key, 'shown');
    } catch {
      // При недоступном хранилище помним показ до закрытия страницы.
    }
    openedGreetings.add(key);
    return true;
  };

  if (navigator.locks) {
    try {
      return await navigator.locks.request(key, claim);
    } catch {
      return claim();
    }
  }
  return claim();
}
