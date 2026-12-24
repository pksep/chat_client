import type { YearReview } from '../../services/useChatSDK/user';
import { openChatDatabase } from '../../utils/chat-startup-databases';

type LoadYearReview = () => Promise<YearReview>;

interface CachedYearReview {
  cacheKey: string;
  cachedAt: number;
  summary: YearReview;
}

const cacheDurationMs = 60 * 60 * 1000;
const yearReviewCache = new Map<string, CachedYearReview>();
const activeRequests = new Map<string, Promise<YearReview | null>>();
const calendarYear = new Intl.DateTimeFormat('en', {
  year: 'numeric',
  timeZone: 'Europe/Moscow'
});
export const getMoscowYear = (date: Date) => Number(calendarYear.format(date));

const cacheKey = (account: string, year: number) =>
  `chat:year-review:${year}:${account}`;

async function useReviewStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | undefined> {
  const db = await openChatDatabase('chat-offline-state-db');
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entities', mode);
    const request = operation(tx.objectStore('entities'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? request.error);
  });
}

function freshSummary(
  cached: CachedYearReview | undefined,
  year: number
): YearReview | null {
  if (cached?.summary?.year !== year) return null;
  const elapsed = Date.now() - cached.cachedAt;
  return elapsed >= 0 && elapsed < cacheDurationMs ? cached.summary : null;
}

export function getCachedYearReview(
  account: string,
  year: number
): YearReview | null {
  return freshSummary(yearReviewCache.get(cacheKey(account, year)), year);
}

export function refreshYearReview(
  account: string,
  year: number,
  load: LoadYearReview
): Promise<YearReview | null> {
  const key = cacheKey(account, year);
  const active = activeRequests.get(key);
  if (active) return active;

  const refresh = async () => {
    const remembered = getCachedYearReview(account, year);
    if (remembered) return remembered;
    const cached = await useReviewStore<CachedYearReview>('readonly', store =>
      store.get(key)
    ).catch(() => undefined);
    const summaryFromDisk = freshSummary(cached, year);
    if (cached && summaryFromDisk) {
      yearReviewCache.set(key, cached);
      return summaryFromDisk;
    }

    try {
      const summary = await load();
      if (summary.year !== year) return null;
      const value = { cacheKey: key, cachedAt: Date.now(), summary };
      yearReviewCache.set(key, value);
      await useReviewStore('readwrite', store => store.put(value)).catch(
        () => undefined
      );
      return summary;
    } catch {
      return null;
    }
  };

  const request = (
    navigator.locks
      ? navigator.locks.request(key, refresh).catch(refresh)
      : refresh()
  ).finally(() => activeRequests.delete(key));
  activeRequests.set(key, request);
  return request;
}
