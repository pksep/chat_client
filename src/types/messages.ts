import type { Message as ChatSDKMessage } from '@pksep/zod-shared-chat';
import type { AiMessageAttachment } from '../services/aiAttachmentReferences';
import type { AiOutputAttachment } from '../services/aiOutputAttachments';
import type { PendingToolApproval } from '../services/mastraApproval';
import type { AiActionTask } from '../services/aiActionTasks';
import type { AgentWorkEntry } from './agent-work';

export interface AIMessageReference {
  role: 'user' | 'assistant';
  content: string;
  source?: AiMessageSource;
  forwardTitle?: string;
}

export interface AiMessageSource {
  type: 'topic' | 'ai';
  threadId: string;
  messageId: string;
}

export interface AgentProjectFile {
  path: string;
  relativePath: string;
  linkOnly?: boolean;
  imageError?: string;
}

export interface AIMessage {
  id?: string;
  requestId?: string;
  actionTask?: AiActionTask;
  productionActivity?: unknown;
  role: 'user' | 'assistant';
  content: string;
  modelContent?: string;
  loading?: boolean;
  timestamp?: number;
  durationMs?: number;
  receivedTokens?: number;
  reasoningSummaries?: string[];
  workLog?: AgentWorkEntry[];
  projectFiles?: AgentProjectFile[];
  localFiles?: { file: File; projectPath?: string; preview?: File; previewId?: string }[];
  pinned?: boolean;
  pinVersion?: number;
  replyTo?: AIMessageReference;
  /** Описания исходников не исчезают вместе с временным доступом; перед отправкой доступ обновляется. */
  attachments?: AiMessageAttachment[];
  /** Постоянные файлы, сформированные сервисами и доставленные AI через обычное медиа-хранилище чата. */
  outputAttachments?: AiOutputAttachment[];
  /** Источник фонового результата для защиты от повторного добавления. */
  sourceId?: string;
  /** Служебная связь с ожидающим подтверждением сохраняется при обновлении страницы. */
  pendingToolApproval?: PendingToolApproval;
  /** При обрыве связи можно только проверить, ожидает ли сервер исходное решение. */
  approvalCheck?: {
    promptId: string;
    approval: PendingToolApproval;
    decision: 'approve' | 'decline';
    /** Сверка решения не подтверждает остановку вывода на сервере. */
    stopUnconfirmed?: true;
  };
}

export function getLocalAiMessageId(
  sessionId: string,
  message: AIMessage,
  index: number
): string {
  return `${sessionId}:${message.timestamp ?? 'message'}:${index}`;
}

export interface ChatMessage extends ChatSDKMessage {
  id: string;
  systemMessageType?: string;
  systemMessageContent?: string;
  senderNickname?: string;
  loading?: boolean;
  media?: any[];
  reactions?: any[];
  tempId?: string;
}

export type Message = AIMessage | ChatMessage;

export function isAIMessage(message: Message): message is AIMessage {
  return 'role' in message && 'content' in message;
}

export function isChatMessage(message: Message): message is ChatMessage {
  return 'topicId' in message && 'senderUserId' in message;
}
