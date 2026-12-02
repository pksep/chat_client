import { onMounted, onUnmounted, readonly, ref } from 'vue';

export const winterDecorationMonth = (date: Date): 1 | 12 | null => {
  const month = date.getMonth();
  return month === 11 ? 12 : month === 0 ? 1 : null;
};

const month = ref(winterDecorationMonth(new Date()));
const currentMonth = readonly(month);
let subscribers = 0;
let timer: number | undefined;

const refreshMonth = () => {
  window.clearTimeout(timer);
  const now = new Date();
  month.value = winterDecorationMonth(now);
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  timer = window.setTimeout(refreshMonth, tomorrow.getTime() - now.getTime());
};

export const useWinterDecorations = () => {
  onMounted(() => {
    if (++subscribers !== 1) return;
    refreshMonth();
    window.addEventListener('focus', refreshMonth);
    document.addEventListener('visibilitychange', refreshMonth);
  });

  onUnmounted(() => {
    if (--subscribers !== 0) return;
    window.clearTimeout(timer);
    window.removeEventListener('focus', refreshMonth);
    document.removeEventListener('visibilitychange', refreshMonth);
  });

  return currentMonth;
};
