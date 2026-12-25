import type { Reqi } from '@pksep/reqi';
import type { Message } from '@pksep/zod-shared-chat';
import { parseMessageEx } from '../../utils/messageReplyQuote';
import { withNetworkTimeout } from '../../utils/network-timeout';
import { readJson } from './read-json';

export interface PollDraft {
  question: string;
  options: string[];
  anonymous: boolean;
  multiple: boolean;
}

export interface ChatPoll extends PollDraft {
  closed: boolean;
  version: number;
  totalVoters: number;
  counts: number[];
}

export interface PollVoter {
  id: string;
  name: string;
  avatarUrl?: string | null;
  choices: number[];
}

export interface PollView {
  poll: ChatPoll;
  selection: number[];
  voterPreview: PollVoter[];
}

export const readChatPoll = (ex: unknown): ChatPoll | null => {
  const poll = parseMessageEx(ex).poll as Partial<ChatPoll> | undefined;
  if (
    !poll ||
    typeof poll.question !== 'string' ||
    !Array.isArray(poll.options) ||
    !Array.isArray(poll.counts) ||
    poll.options.length === 0 ||
    poll.options.length !== poll.counts.length ||
    !poll.options.every(option => typeof option === 'string') ||
    !poll.counts.every(Number.isSafeInteger) ||
    !Number.isSafeInteger(poll.version) ||
    !Number.isSafeInteger(poll.totalVoters) ||
    typeof poll.anonymous !== 'boolean' ||
    typeof poll.multiple !== 'boolean' ||
    typeof poll.closed !== 'boolean'
  )
    return null;
  return poll as ChatPoll;
};

export class ChatPolls {
  constructor(private readonly reqi: Reqi) {}

  create(topicId: string, draft: PollDraft & { clientId: string }) {
    return this.post<Message>(this.path(topicId), draft);
  }

  details(topicId: string, id: string) {
    return readJson<PollView>(this.reqi, this.path(topicId, id), {
      reusePending: false
    });
  }

  vote(topicId: string, id: string, choices: number[]) {
    return this.post<PollView>(`${this.path(topicId, id)}/vote`, { choices });
  }

  close(topicId: string, id: string) {
    return this.post<PollView>(`${this.path(topicId, id)}/close`, {});
  }

  voters(topicId: string, id: string, offset: number) {
    return readJson<{ voters: PollVoter[]; nextOffset: number | null }>(
      this.reqi,
      `${this.path(topicId, id)}/voters?offset=${offset}`,
      { reusePending: false }
    );
  }

  private path(topicId: string, id?: string) {
    const root = `/messages/topic/${encodeURIComponent(topicId)}/polls`;
    return id ? `${root}/${encodeURIComponent(id)}` : root;
  }

  private post<T>(path: string, body: object) {
    return withNetworkTimeout(async signal => {
      const response = await this.reqi.post(path, body, {
        parsed: false,
        requset: { signal }
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          typeof result?.message === 'string'
            ? result.message
            : 'Не удалось сохранить опрос'
        );
      return result as T;
    }, 20_000);
  }
}
