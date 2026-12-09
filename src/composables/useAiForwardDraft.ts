import { useChatAccess } from './useChatAccess';
import { ref } from 'vue';
import type { IMessage, IMedia } from '../components/interfaces/interfaces';
import type { AiAssistantMessage, AiAssistantSession } from './useAiAssistant';
import { currentHistoryScope, useAiAssistant } from './useAiAssistant';
import { useChatMenu } from './useChatMenu';
import { navigateToAI } from './navigation';
import { stripHtml } from '../utils/stripHtml';
import { getTopicById, navigateToSearchResult } from './useMessageSearch';
import type { AiMessageSource } from '../types/messages';
import { getClientMessageById } from '../services/useMessages';
import { getChatSDK } from '../services/useChat';
import { showErrorNotification } from './useNotifications';

type ForwardSourceMessage = IMessage | AiAssistantMessage;

export interface AiForwardDraft {
  sessionId: string;
  title: string;
  preview: string;
  context: string;
  messageCount: number;
  media?: IMedia[];
  historyScope?: string;
  origin?: AiMessageSource;
}

const pendingAiForwardDraft = ref<AiForwardDraft | null>(null);

const isAiMessage = (
  message: ForwardSourceMessage
): message is AiAssistantMessage => 'role' in message;

const getMediaLabel = (media?: IMedia[]): string =>
  (media || [])
    .map(file => file.originName)
    .filter(Boolean)
    .join(', ');

const getMessageAuthor = (message: ForwardSourceMessage): string => {
  if (isAiMessage(message)) {
    return message.role === 'assistant' ? 'СЭПи' : 'Пользователь';
  }

  return message.senderUser?.initials || 'Пользователь';
};

const getMessageText = (message: ForwardSourceMessage): string => {
  const text = stripHtml(message.text || '').trim();
  if (text) return text;

  if (isAiMessage(message)) {
    const names = [
      ...(message.attachments ?? []).map(file => file.name),
      ...(message.localFiles ?? []).map(({ file }) => file.name),
      ...(message.outputAttachments ?? []).map(file => file.name)
    ];
    if (names.length) return names.join(', ');
  } else {
    const mediaLabel = getMediaLabel(message.media);
    if (mediaLabel) return `Вложения: ${mediaLabel}`;
  }

  return 'Сообщение без текста';
};

const createAiForwardDraft = (
  sessionId: string,
  messages: ForwardSourceMessage[],
  sourceThreadId?: string
): AiForwardDraft | null => {
  const normalizedMessages = messages.filter(Boolean);
  if (!sessionId || normalizedMessages.length === 0) return null;

  const firstMessage = normalizedMessages[0];
  const aiThread =
    sourceThreadId ??
    (isAiMessage(firstMessage)
      ? useAiAssistant().activeSessionId.value
      : undefined);
  const firstAuthor = getMessageAuthor(firstMessage);
  const preview = getMessageText(firstMessage);
  const title =
    normalizedMessages.length === 1
      ? `Переслано от ${firstAuthor}`
      : `Переслано сообщений: ${normalizedMessages.length}`;

  return {
    sessionId,
    title,
    preview,
    messageCount: normalizedMessages.length,
    media: normalizedMessages.flatMap(message =>
      isAiMessage(message) ? [] : message.media ?? []
    ),
    historyScope: currentHistoryScope(),
    origin: aiThread
      ? {
          type: 'ai',
          threadId: aiThread,
          messageId:
            (isAiMessage(firstMessage) && firstMessage.nativeId) ||
            firstMessage.id
        }
      : !isAiMessage(firstMessage)
        ? {
            type: 'topic',
            threadId: firstMessage.topicId,
            messageId: firstMessage.id
          }
        : undefined,
    context: [
      title,
      ...normalizedMessages.map(
        message => `${getMessageAuthor(message)}:\n${getMessageText(message)}`
      )
    ].join('\n\n')
  };
};

export const restoreAiForwardDraft = (draft: AiForwardDraft): void => {
  pendingAiForwardDraft.value = { ...draft };
};

export async function openForwardOrigin(
  origin: AiMessageSource
): Promise<void> {
  if (origin.type === 'topic') {
    try {
      const message =
        getClientMessageById(origin.threadId, origin.messageId) ??
        (await getChatSDK().getAroundMessage(origin.messageId)).find(
          item =>
            item.id === origin.messageId && item.topicId === origin.threadId
        );
      if (!message) throw new Error();
      const topic = getTopicById(origin.threadId)
        ?? await getChatSDK().getTopicById(origin.threadId);
      navigateToSearchResult({
        id: message.id,
        topicId: message.topicId,
        message,
        topic,
        previewText: getMessageText(message),
        createdAt: message.createdAt
      });
    } catch {
      showErrorNotification('Исходное сообщение недоступно.');
    }
    return;
  }

  const assistant = useAiAssistant();
  if (!assistant.sessions.value.some(session => session.id === origin.threadId))
    await assistant.refreshConversationDirectory();

  if (
    !assistant.sessions.value.some(session => session.id === origin.threadId)
  ) {
    showErrorNotification('Исходное сообщение недоступно.');
    return;
  }
  assistant.requestMessageNavigation(origin.threadId, origin.messageId);
  assistant.selectSession(origin.threadId);
  useChatMenu().setActiveSection('ai');
  navigateToAI(origin.threadId);
}

export const clearAiForwardDraft = (sessionId?: string): void => {
  if (sessionId && pendingAiForwardDraft.value?.sessionId !== sessionId) {
    return;
  }

  pendingAiForwardDraft.value = null;
};

export const openAiForwardDraft = (
  session: AiAssistantSession,
  messages: ForwardSourceMessage[] | ForwardSourceMessage,
  sourceThreadId?: string
): void => {
  if (!useChatAccess().access.value.ai) return;
  const draft = createAiForwardDraft(
    session.id,
    Array.isArray(messages) ? messages : [messages],
    sourceThreadId
  );
  if (!draft) return;

  pendingAiForwardDraft.value = draft;
  useAiAssistant().selectSession(session.id);
  useChatMenu().setActiveSection('ai');
  navigateToAI(session.id);
};

export const useAiForwardDraft = () => ({
  pendingAiForwardDraft,
  clearAiForwardDraft,
  restoreAiForwardDraft,
  openAiForwardDraft
});
