import { fetchWithAiAccess } from '../composables/useChatAccess';
import { getAuthToken } from '../composables/useLogin';
import { getStoredChatAccessToken } from '../composables/useAuth';
import { getConfig } from './useConfig';

export const fetchAiPersonalResource = async (
  path: string,
  body?: unknown
): Promise<Response | null> => {
  const token = getAuthToken() || getStoredChatAccessToken();
  const baseUrl = getConfig().CHAT_MASTRA_URL?.replace(/\/+$/, '');
  if (!token || !baseUrl) return null;

  const server = baseUrl.endsWith('/api') ? baseUrl.slice(0, -4) : baseUrl;

  return fetchWithAiAccess(`${server}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
};
