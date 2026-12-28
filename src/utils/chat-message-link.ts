import { TopicType } from '../services/useChatSDK/types';
import type { AiMessageSource } from '../types/messages';
import { APP_CLIENT_PARAM } from './chat-app-link';

export interface ChatMessageLink extends AiMessageSource {
  type: 'topic';
  topicType: TopicType;
}

const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const source = new RegExp(
  '^/(dialogs|group)/(' + id + ')\\?message=(' + id + ')$',
  'iu'
);

/** Ссылка на реплику может вести только в текущий Чат. */
export function chatMessageSource(
  value?: string | null
): ChatMessageLink | null {
  if (!value) return null;
  const match = source.exec(value);

  if (!match) return null;

  return {
    type: 'topic',
    topicType:
      match[1].toLowerCase() === 'group' ? TopicType.Group : TopicType.DM,
    threadId: match[2],
    messageId: match[3]
  };
}

/** В адресной строке учитываем выбранную организацию и явный выбор веб-версии. */
export function chatMessageAtLocation(
  location: Pick<Location, 'search' | 'pathname'>
): ChatMessageLink | null {
  const params = new URLSearchParams(location.search);
  const clients = params.getAll(APP_CLIENT_PARAM);

  if (clients.length === 1 && clients[0] === 'web')
    params.delete(APP_CLIENT_PARAM);

  params.delete('organization');

  return chatMessageSource(location.pathname + '?' + params.toString());
}
