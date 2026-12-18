import { type Ref } from 'vue';
import type { IMessage, ITopic } from '../../interfaces/interfaces';
import {
  clearPendingForwardMessages,
  openForwardDraft
} from '../../../composables/useForwardMessages';

type ReplyMessagePayload =
  | string
  | {
      messageId?: string;
      message?: IMessage;
      quoteText?: string;
      quoteOccurrenceIndex?: number;
    }
  | null
  | undefined;

export function useMessageActions(
  state: {
    editMessage: IMessage | null;
    replyMessage: IMessage | null;
    forwardMessages: IMessage[];
    messages: IMessage[];
  },
  editInputText: Ref<string>,
  messageListInputRef: Ref<any>,
  resolveMessage = (id: string) =>
    state.messages.find(message => message.id === id)
) {
  const clearSellectedMessage = () => {
    messageListInputRef.value?.focus();
    state.replyMessage = null;
    state.editMessage = null;
    state.forwardMessages = [];
    clearPendingForwardMessages();
  };

  const handleSetEditMessage = (messageId?: string, fallback?: IMessage) => {
    clearSellectedMessage();
    state.editMessage = messageId
      ? resolveMessage(messageId) ||
        (fallback?.id === messageId ? fallback : null)
      : null;

    editInputText.value = state.editMessage?.text || '';
  };

  const handleSetReplyMessage = (payload?: ReplyMessagePayload) => {
    clearSellectedMessage();

    const messageId =
      typeof payload === 'string' ? payload : payload?.messageId;
    const quoteText =
      typeof payload === 'string' ? undefined : payload?.quoteText;
    const quoteOccurrenceIndex =
      typeof payload === 'string' ? undefined : payload?.quoteOccurrenceIndex;
    const message = messageId
      ? resolveMessage(messageId) ||
        (typeof payload === 'object' && payload?.message?.id === messageId
          ? payload.message
          : null)
      : null;

    state.replyMessage =
      message && quoteText
        ? {
            ...message,
            replyQuoteText: quoteText,
            replyQuoteOccurrenceIndex: quoteOccurrenceIndex
          }
        : message;
    if (message) messageListInputRef.value?.focusForReply?.();
  };

  const handleSetForwardMessage = (
    props: {
      message: IMessage;
      topic: ITopic;
    } | null
  ) => {
    clearSellectedMessage();
    if (!props) {
      return;
    }
    openForwardDraft(props.topic, props.message);

    setTimeout(() => {
      messageListInputRef.value?.focus();
    }, 500);
  };

  return {
    clearSellectedMessage,
    handleSetEditMessage,
    handleSetReplyMessage,
    handleSetForwardMessage
  };
}
