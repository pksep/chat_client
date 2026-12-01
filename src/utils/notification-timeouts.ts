export const NOTIFICATION_TIMEOUT_MS = 3000;

export const createNotificationTimeouts = (close: (key: number) => void) => {
  const pending = new Map<number, ReturnType<typeof setTimeout>>();
  const pause = (key: number) => {
    clearTimeout(pending.get(key));
    pending.delete(key);
  };
  const resume = (key: number) => {
    pause(key);
    pending.set(
      key,
      setTimeout(() => {
        pending.delete(key);
        close(key);
      }, NOTIFICATION_TIMEOUT_MS)
    );
  };

  return { pause, resume };
};
