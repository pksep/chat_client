import type { Reqi } from '@pksep/reqi';
import type { Message } from '@pksep/zod-shared-chat';
import { parseMessageEx } from '../../utils/messageReplyQuote';
import { withNetworkTimeout } from '../../utils/network-timeout';

export const MAX_CHECKLIST_ITEMS = 30;
export const MAX_CHECKLIST_TEXT = 300;

export interface ChecklistItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface ChecklistDraft {
  title: string;
  items: string[];
  allowCheck: boolean;
  allowAdd: boolean;
}

export interface ChatChecklist extends Omit<ChecklistDraft, 'items'> {
  items: ChecklistItem[];
  version: number;
}

export const readChatChecklist = (ex: unknown): ChatChecklist | null => {
  const list = parseMessageEx(ex).checklist as
    | Partial<ChatChecklist>
    | undefined;
  if (
    !list ||
    typeof list.title !== 'string' ||
    typeof list.allowCheck !== 'boolean' ||
    typeof list.allowAdd !== 'boolean' ||
    !Number.isSafeInteger(list.version) ||
    !Array.isArray(list.items) ||
    !list.items.length ||
    !list.items.every(
      item =>
        item &&
        typeof item.id === 'string' &&
        typeof item.text === 'string' &&
        typeof item.completed === 'boolean'
    )
  )
    return null;
  return list as ChatChecklist;
};

export class ChatChecklists {
  constructor(private readonly reqi: Reqi) {}

  create(topicId: string, draft: ChecklistDraft & { clientId: string }) {
    return this.write<Message>(
      'post',
      this.path(topicId),
      draft,
      'Не удалось создать список задач'
    );
  }

  add(topicId: string, messageId: string, item: { id: string; text: string }) {
    return this.write<ChatChecklist>(
      'post',
      `${this.path(topicId, messageId)}/items`,
      item,
      'Не удалось добавить задачу'
    );
  }

  check(
    topicId: string,
    messageId: string,
    itemId: string,
    completed: boolean
  ) {
    const path = `${this.path(topicId, messageId)}/items/${encodeURIComponent(itemId)}`;
    return this.write<ChatChecklist>(
      'patch',
      path,
      { completed },
      'Не удалось отметить задачу'
    );
  }

  private path(topicId: string, id?: string) {
    const root = `/messages/topic/${encodeURIComponent(topicId)}/checklists`;
    return id ? `${root}/${encodeURIComponent(id)}` : root;
  }

  private async write<T>(
    method: 'post' | 'patch',
    path: string,
    body: object,
    failureMessage: string
  ): Promise<T> {
    return withNetworkTimeout(async signal => {
      const options = { parsed: false as const, requset: { signal } };
      const response = await (method === 'post'
        ? this.reqi.post(path, body, options)
        : this.reqi.patch(path, body, options));
      const result = await response.json().catch(() => undefined);
      if (!response.ok || !result) {
        throw new Error(
          response.status < 500 && typeof result?.message === 'string'
            ? result.message
            : failureMessage
        );
      }
      return result as T;
    }, 20_000);
  }
}
