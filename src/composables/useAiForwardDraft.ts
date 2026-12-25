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
import type { ChatMessageLink } from '../utils/chat-message-link';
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
  origin: AiMessageSource | ChatMessageLink,
  canNavigate: () => boolean = () => true
): Promise<void> {
  if (!canNavigate()) return;

  if (origin.type === 'topic') {
    const scope = currentHistoryScope();
    const from = window.location.href;

    try {
      const sdk = getChatSDK();
      const cached = getClientMessageById(origin.threadId, origin.messageId);
      const received = cached
        ? undefined
        : await sdk?.getAroundMessage(origin.messageId);
      const message =
        cached ?? received?.find(item => item.id === origin.messageId);
      const linkedType = 'topicType' in origin ? origin.topicType : undefined;

      if (
        linkedType &&
        received?.some(item => item.topicId !== origin.threadId)
      )
        throw new Error();

      if (
        !message ||
        message.deletedAt ||
        message.id !== origin.messageId ||
        message.topicId !== origin.threadId
      )
        throw new Error();

      // При открытии ссылки список чатов может ещё загружаться.
      // Тип из ссылки нужен только для выбора экрана после проверки самого сообщения.
      const topic =
        getTopicById(origin.threadId) ??
        (linkedType ? null : await sdk?.getTopicById(origin.threadId));

      if (
        !canNavigate() ||
        scope !== currentHistoryScope() ||
        from !== window.location.href ||
        (received && sdk !== getChatSDK())
      )
        return;
      if (topic ? topic.id !== origin.threadId : !linkedType) throw new Error();

      navigateToSearchResult({
        id: message.id,
        topicId: message.topicId,
        message,
        topic,
        linkedType,
        // Страница уже прочитана для проверки ссылки. Она нужна только текущему переходу.
        getLinkedContext:
          linkedType && received && scope
            ? (): IMessage[] | undefined =>
                scope === currentHistoryScope() && sdk === getChatSDK()
                  ? received
                  : undefined
            : undefined,
        previewText: getMessageText(message),
        createdAt: message.createdAt
      });
    } catch {
      if (
        canNavigate() &&
        scope === currentHistoryScope() &&
        from === window.location.href
      )
        showErrorNotification('Исходное сообщение недоступно.');
    }
    return;
  }

  const assistant = useAiAssistant();
  if (!assistant.sessions.value.some(session => session.id === origin.threadId))
    await assistant.refreshConversationDirectory();

  if (!canNavigate()) return;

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
