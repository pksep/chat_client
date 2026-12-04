import { z } from 'zod';
import type { AIMessage } from '../types/messages';
import { getLocalAiMessageId } from '../types/messages';
import { getChatAuthSession } from '../utils/stored-chat-session';
import { getConfig } from './useConfig';
import { requestConversationResource } from './aiConversationInfo';
import { generateUUID } from '../utils/generateUUID';
import { quoteSchema } from './aiConversationTranscript';

const role = z.enum(['user', 'assistant']);
const archivedMessage = z.object({
  id: z.string(), role, content: z.string(), timestamp: z.number(),
  durationMs: z.number().optional(), receivedTokens: z.number().optional(),
  replyTo: quoteSchema.extend({ content: z.string() }).optional(), pinned: z.boolean().optional(),
  fileNames: z.array(z.string()).optional()
});
const archive = z.object({ revision: z.number().int().positive(), messages: z.array(archivedMessage) });
const inFlight = new Map<string, Promise<void>>();

export async function fetchAgentHistory(id: string): Promise<z.infer<typeof archive>> {
  return archive.parse(await requestConversationResource('/agent-history/' + encodeURIComponent(id)));
}

export function archiveAgentHistory(
  ownerId: string, id: string, title: string, messages: AIMessage[], deleted = false
): Promise<void> {
  const api = getConfig().CHAT_API_DOMAIN;
  const key = 'sep:agent-history:' + JSON.stringify([api, ownerId, id]);
  // В переносимую историю попадают только реплики и названия файлов.
  const entries = messages.flatMap((message, index) => {
    if (message.loading) return [];
    const fileNames = [...new Set([
      ...(message.projectFiles ?? []).map(file => file.relativePath.split(/[\\/]/).at(-1) || ''),
      ...(message.localFiles ?? []).map(item => item.file.name)
    ].filter(Boolean))];

    return [{
      id: message.id ?? getLocalAiMessageId(id, message, index), role: message.role,
      content: message.content, timestamp: message.timestamp ?? 0,
      durationMs: message.durationMs, receivedTokens: message.receivedTokens,
      replyTo: message.replyTo, pinned: message.pinned, fileNames: fileNames.length ? fileNames : undefined
    }];
  });
  const sync = async (): Promise<void> => {
    if (getChatAuthSession()?.user?.id !== ownerId || getConfig().CHAT_API_DOMAIN !== api) return;
    const saved = JSON.parse(localStorage.getItem(key) || '{}') as { writerKey?: string; revision?: number; hash?: string; pendingHash?: string };
    const signature = JSON.stringify({ title, deleted, messages: entries });
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature));
    const hash = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
    if (hash === saved.hash && !saved.pendingHash) return;
    const writerKey = saved.writerKey ?? generateUUID();
    let revision = saved.revision ?? 0;
    if (saved.pendingHash && saved.pendingHash !== hash) {
      try {
        const remote = await fetchAgentHistory(id);
        // Только исходный ПК владеет ключом записи. Сверяем потерянное подтверждение.
        if (remote.revision === revision + 1) revision = remote.revision;
      } catch (error) {
        if (!(error instanceof Error && 'status' in error && error.status === 404)) throw error;
      }
    }
    if (getChatAuthSession()?.user?.id !== ownerId || getConfig().CHAT_API_DOMAIN !== api) return;
    localStorage.setItem(key, JSON.stringify({ writerKey, revision, pendingHash: hash }));
    const result = await requestConversationResource('/agent-history/' + encodeURIComponent(id), {
      input: { writerKey, revision, title, deleted, messages: entries }
    });
    revision = archive.pick({ revision: true }).parse(result).revision;
    localStorage.setItem(key, JSON.stringify({ writerKey, revision, hash }));
  };
  const previous = inFlight.get(key);
  const pending = (previous ?? Promise.resolve()).catch(() => undefined).then(
    (): Promise<void> => navigator.locks ? navigator.locks.request(key, sync) : sync()
  );
  inFlight.set(key, pending);

  return pending.finally(() => { if (inFlight.get(key) === pending) inFlight.delete(key); });
}
