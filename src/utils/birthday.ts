import { shallowRef } from 'vue';

const birthdayClock = shallowRef(Date.now());
const birthdayDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Yekaterinburg',
  dateStyle: 'short'
});

export const showsBirthdayBadge = (
  user?: { birthdayUntil?: string | null } | null
): boolean =>
  !!user?.birthdayUntil && Date.parse(user.birthdayUntil) > birthdayClock.value;

export function activeBirthdayYear(
  birthdayUntil?: string | null
): string | null {
  const expiresAt = Date.parse(birthdayUntil ?? '');
  const now = Math.max(birthdayClock.value, Date.now());
  if (!(expiresAt > now)) return null;
  const today = birthdayDay.format(now);
  return birthdayDay.format(expiresAt - 1) === today ? today.slice(0, 4) : null;
}

export function observeBirthdayDay(
  refreshUsers: () => Promise<boolean>
): () => void {
  let pending = false;
  let refreshing = false;
  const check = async () => {
    const now = Date.now();
    if (birthdayDay.format(now) !== birthdayDay.format(birthdayClock.value)) {
      birthdayClock.value = now;
      pending = true;
    }
    if (!pending || refreshing || document.hidden) return;
    refreshing = true;
    try {
      pending = !(await refreshUsers());
    } catch {
      pending = true;
    } finally {
      refreshing = false;
    }
  };
  let timeout: number;
  const schedule = () => {
    timeout = window.setTimeout(
      () => {
        void check();
        schedule();
      },
      60_000 - (Date.now() % 60_000)
    );
  };
  schedule();
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    window.clearTimeout(timeout);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
  };
}
