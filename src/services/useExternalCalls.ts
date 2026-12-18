import { reactive, shallowRef, watch } from 'vue';
import {
  authedUser,
  fetchWithAuthRedirect,
  getStoredChatAccessToken
} from '../composables/useAuth';
import { useChatAccess } from '../composables/useChatAccess';
import { getAuthToken } from '../composables/useLogin';
import { addTopicList } from '../composables/useTopics';
import type { ITopic } from '../components/interfaces/interfaces';
import { parseCallTopicDescription } from '../utils/call-topic';
import { getChatSDK } from './useChat';
import { getConfig } from './useConfig';

export interface ExternalCall {
  id: string;
  number: string | null;
  workNumber: string | null;
  inquiryId?: string | null;
  direction: number;
  startedAt: number;
  durationSeconds: number;
  answered: boolean;
  recordingIds: string[];
}

interface ExternalCallPage {
  enabled: boolean;
  items: ExternalCall[];
  hasMore: boolean;
}

const pageSize = 50;
const { access } = useChatAccess();
const calls = shallowRef<ExternalCall[]>([]);
const topicCalls = reactive(new Map<string, ExternalCall>());
const history = reactive({
  loading: false,
  loaded: false,
  hasMore: false,
  error: false
});
let requestVersion = 0;
let nextOffset = 0;

watch(
  [
    () => authedUser.value?.id,
    () => getConfig().CHAT_API_DOMAIN,
    () => access.value.client
  ],
  () => {
    requestVersion++;
    nextOffset = 0;
    calls.value = [];
    topicCalls.clear();
    Object.assign(history, {
      loading: false,
      loaded: false,
      hasMore: false,
      error: false
    });
  },
  { flush: 'sync' }
);

async function externalCallRequest(
  path = '',
  init?: RequestInit
): Promise<Response> {
  const base = getConfig().CHAT_API_DOMAIN?.replace(/\/+$/, '');
  const token = getAuthToken() || getStoredChatAccessToken();
  if (!base || !token || !access.value.client)
    throw new Error('Нет доступа к внешним звонкам');

  const version = requestVersion;
  const response = await fetchWithAuthRedirect(
    `${base}/calls/external${path}`,
    {
      ...init,
      headers: { Authorization: `Bearer ${token}` }
    }
  );
  if (version !== requestVersion) throw new Error('Сессия изменилась');
  return response;
}

async function loadExternalCalls(): Promise<void> {
  if (
    history.loading ||
    (history.loaded && !history.hasMore) ||
    !access.value.client
  )
    return;

  const version = requestVersion;
  history.loading = true;
  history.error = false;
  try {
    const response = await externalCallRequest(
      `?limit=${pageSize}&offset=${nextOffset}`
    );
    const page: ExternalCallPage =
      response.status === 404 || response.status === 403
        ? { enabled: false, items: [], hasMore: false }
        : await response.json();
    if (version !== requestVersion) return;
    if (!response.ok && response.status !== 404 && response.status !== 403)
      throw new Error();
    nextOffset += page.items.length;
    const next = new Map(calls.value.map(call => [call.id, call]));
    for (const call of page.items) next.set(call.id, call);
    calls.value = page.enabled ? Array.from(next.values()) : [];
    history.hasMore = page.enabled && page.hasMore && page.items.length > 0;
    history.loaded = true;
  } catch {
    if (version === requestVersion) history.error = true;
  } finally {
    if (version === requestVersion) history.loading = false;
  }
}

export async function openExternalCallTopic(
  call: ExternalCall
): Promise<string> {
  const existing = Array.from(topicCalls).find(
    ([, current]) => current.id === call.id
  );
  if (existing) return existing[0];
  const version = requestVersion;
  const response = await externalCallRequest(
    `/${encodeURIComponent(call.id)}/conversation`,
    {
      method: 'POST'
    }
  );
  if (!response.ok) throw new Error('Не удалось открыть переписку звонка');
  const { topicId, roomId } = await response.json();
  if (typeof topicId !== 'string' || roomId !== `telphin:${call.id}`)
    throw new Error();
  const topic = await getChatSDK()?.getTopicById(topicId);
  if (!topic || version !== requestVersion) throw new Error();
  addTopicList(topic as ITopic);
  topicCalls.set(topicId, call);
  return topicId;
}

export function getExternalCallForTopic(
  topicId: string,
  topic?: ITopic | null
) {
  if (!access.value.client) return undefined;
  const roomId = parseCallTopicDescription(topic?.group?.description)?.roomId;
  return (
    topicCalls.get(topicId) ||
    calls.value.find(call => roomId === `telphin:${call.id}`)
  );
}

export function useExternalCalls() {
  return { calls, history, loadExternalCalls };
}

export async function requestExternalRecording(
  call: ExternalCall,
  recordingId: string,
  action?: 'transcript' | 'brief' | 'actions',
  method = 'GET',
  signal?: AbortSignal
) {
  const recordingPath = `/${encodeURIComponent(call.id)}/recordings/${encodeURIComponent(recordingId)}`;
  const response = await externalCallRequest(
    action ? `${recordingPath}/materials/${action}` : recordingPath,
    { method, signal }
  );
  if (!response.ok) throw new Error('Материалы звонка недоступны');
  return response;
}
