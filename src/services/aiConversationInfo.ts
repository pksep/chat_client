import { z } from 'zod';
import { fetchWithAiAccess } from '../composables/useChatAccess';
import { getAuthToken } from '../composables/useLogin';
import { getStoredChatAccessToken } from '../composables/useAuth';
import { getConfig } from './useConfig';
import {
  aiConversationPageSchema,
  type AiConversationPage
} from './aiConversationTranscript';

import {
  aiConversationSourceSchema,
  type AiConversationSource
} from './aiConversationSource';
export {
  aiConversationSourceSchema,
  type AiConversationSource
} from './aiConversationSource';

const infoSchema = aiConversationSourceSchema.extend({
  title: z.string().nullable(),
  generation: z.number().int().nonnegative(),
  deleted: z.literal(false),
  muted: z.boolean()
});

export type AiConversationInfo = z.infer<typeof infoSchema>;

function parseInfo(value: unknown): AiConversationInfo {
  const result = infoSchema.safeParse(value);
  if (!result.success) throw new AiConversationInfoError(503);

  return result.data;
}

export class AiConversationInfoError extends Error {
  constructor(readonly status: number) {
    super(
      status === 404
        ? 'Это личный ИИ-диалог. Его история доступна только владельцу.'
        : 'Не удалось загрузить информацию о чате. Повторите позже.'
    );
  }
}

const request = async (
  threadId: string | null,
  suffix: string,
  options?: { input?: unknown; signal?: AbortSignal }
): Promise<unknown> => requestConversationResource(
  '/conversations' + (threadId === null ? '' : '/' + encodeURIComponent(threadId) + '/') + suffix, options
);

export const requestConversationResource = async (
  path: string,
  options?: { input?: unknown; signal?: AbortSignal }
): Promise<unknown> => {
  const base = getConfig()
    .CHAT_MASTRA_URL?.replace(/\/+$/, '')
    .replace(/\/api$/, '');
  const token = getAuthToken() || getStoredChatAccessToken();
  if (!base || !token) throw new Error('Подключение к ИИ недоступно.');
  const timeout = AbortSignal.timeout(30_000);
  const signal = options?.signal
    ? AbortSignal.any([timeout, options.signal])
    : timeout;
  const input = options?.input;
  const response = await fetchWithAiAccess(
    base + path,
    {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(input === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      cache: 'no-store',
      signal
    }
  );
  if (!response.ok) throw new AiConversationInfoError(response.status);

  return response.json();
};

export async function fetchAiConversationInfo(
  threadId: string,
  expected?: AiConversationSource,
  signal?: AbortSignal
): Promise<AiConversationInfo> {
  const params = expected
    ? `?${new URLSearchParams({ ownerId: expected.ownerId, organizationId: expected.organizationId })}`
    : '';

  return parseInfo(await request(threadId, `info${params}`, { signal }));
}

const directoryPage = z.object({
  ownerId: z.string().min(1),
  organizationId: z.string().min(1),
  items: z.array(z.object({
    threadId: z.string().min(1),
    kind: z.enum(['chat', 'agent']),
    title: z.string().nullable(),
    updatedAt: z.number().int().nonnegative(),
    deleted: z.boolean(),
    muted: z.boolean()
  })),
  next: z.string().min(1).nullable()
});

export async function fetchAiConversationDirectory(
  ownerId: string,
  signal: AbortSignal
): Promise<z.infer<typeof directoryPage>['items']> {
  const items: z.infer<typeof directoryPage>['items'] = [];
  let after = '';
  let organizationId: string | undefined;
  for (;;) {
    const page = directoryPage.parse(await request(null, after ? '?' + new URLSearchParams({ after }) : '', { signal }));
    if (page.ownerId !== ownerId || (organizationId && page.organizationId !== organizationId))
      throw new Error('Владелец истории изменился.');
    organizationId = page.organizationId;
    items.push(...page.items);
    if (!page.next) return items;
    if (page.next <= after) throw new Error('Не удалось загрузить список диалогов.');
    after = page.next;
  }
}

export async function updateAiConversationInfo(
  threadId: string,
  patch: { generation: number; title?: string; muted?: boolean }
): Promise<AiConversationInfo> {
  return parseInfo(await request(threadId, 'info', { input: patch }));
}

export async function fetchAiConversationMediaPage(
  info: AiConversationInfo,
  after = 0
): Promise<AiConversationPage> {
  const params = new URLSearchParams({
    generation: String(info.generation),
    after: String(after),
    limit: '30'
  });
  const page = aiConversationPageSchema.parse(
    await request(info.threadId, `messages?${params}`)
  );
  if (page.generation !== info.generation || page.incompleteMessages.length)
    throw new Error(
      'Не удалось полностью загрузить вложения. Обновите информацию о чате.'
    );

  return page;
}
