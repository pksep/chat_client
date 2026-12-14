import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { shallowRef } from 'vue';

const isBirthdayPreviewEnabled =
  import.meta.env.DEV &&
  import.meta.env.MODE === 'birthday-preview' &&
  !isTauri() &&
  !Capacitor.isNativePlatform();

const birthdayClock = shallowRef(Date.now());
const birthdayDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Yekaterinburg',
  dateStyle: 'short'
});

export const showsBirthdayBadge = (
  user?: { birthdayUntil?: string | null } | null
): boolean =>
  isBirthdayPreviewEnabled ||
  (!!user?.birthdayUntil &&
    Date.parse(user.birthdayUntil) > birthdayClock.value);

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
