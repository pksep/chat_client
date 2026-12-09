import { navigateToAI } from '../composables/navigation';
import { useAiAssistant } from '../composables/useAiAssistant';
import { isChatSessionEnding } from '../composables/useAuth';
import { requireAiAccess, useChatAccess } from '../composables/useChatAccess';
import { useChatMenu } from '../composables/useChatMenu';
import { showErrorNotification } from '../composables/useNotifications';
import { getChatAuthSession } from '../utils/stored-chat-session';
import { activateTauriAppWindow } from './useTauriNotifications';

const submittedReplies = new Set<string>();

export async function handleAiNotification(
  payload: Record<string, unknown>
): Promise<void> {
  const { accountId, threadId, messageId, action } = payload;
  const isOwner = (): boolean =>
    !isChatSessionEnding() &&
    typeof accountId === 'string' &&
    accountId === getChatAuthSession()?.user?.id;
  if (
    !isOwner() ||
    typeof threadId !== 'string' ||
    typeof messageId !== 'string' ||
    payload.topicId !== `ai:${accountId}:${threadId}` ||
    (action !== undefined && action !== 'read' && action !== 'reply')
  )
    return;

  const assistant = useAiAssistant();
  try {
    await requireAiAccess();
  } catch {
    return;
  }
  if (!isOwner() || !useChatAccess().access.value.ai) return;
  if (action === 'read') {
    assistant.markActivityRead(threadId, messageId);
    return;
  }

  const replyKey = `${accountId}:${messageId}`;
  if (action === 'reply') {
    if (
      submittedReplies.has(replyKey) ||
      !assistant.isCurrentActivityNotification(threadId, messageId)
    )
      return;
    submittedReplies.add(replyKey);
  }

  let accepted = false;
  try {
    if (!assistant.sessions.value.some(session => session.id === threadId)) {
      await assistant.refreshConversationDirectory();
    }
    if (!isOwner()) return;
    if (!assistant.sessions.value.some(session => session.id === threadId)) {
      throw new Error('Этот диалог СЭПи недоступен.');
    }

    await activateTauriAppWindow();
    if (!isOwner()) return;
    assistant.selectSession(threadId);
    useChatMenu().setActiveSection('ai');
    navigateToAI(threadId);
    if (action !== 'reply') return;

    const replyText =
      payload.replyInApp === true
        ? window.prompt('Введите ответ СЭПи')
        : payload.replyText;
    if (typeof replyText !== 'string' || !replyText.trim() || !isOwner())
      return;
    if (assistant.activeSessionId.value !== threadId) return;

    await assistant.sendMessage(
      replyText.trim(),
      [],
      undefined,
      undefined,
      () => {
        accepted = true;
      }
    );
    if (!accepted && isOwner()) {
      throw new Error('Ответ не отправлен. Проверьте состояние диалога СЭПи.');
    }
  } catch (error) {
    if (isOwner())
      showErrorNotification(
        error instanceof Error
          ? error.message
          : 'Не удалось открыть диалог СЭПи.'
      );
  } finally {
    if (!accepted) submittedReplies.delete(replyKey);
    if (submittedReplies.size > 256)
      submittedReplies.delete(submittedReplies.values().next().value!);
  }
}
