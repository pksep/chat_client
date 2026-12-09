import type { IMessage } from '../components/interfaces/interfaces';
import { parseMessageEx } from './messageReplyQuote';

export const getMessageTimestamp = (message: IMessage): number =>
  message.createdAt instanceof Date
    ? message.createdAt.getTime()
    : new Date(message.createdAt).getTime();

const emptyMetadata: Record<string, unknown> = {};
const serializedMetadata = new WeakMap<
  IMessage,
  {
    source: string;
    clientId?: string;
    forwardBatchId?: string;
    forwardBatchOrder?: number;
  }
>();

const getOrderMetadata = (message: IMessage): Record<string, unknown> => {
  const source = message.ex;
  if (!source) return emptyMetadata;
  // JSONB может изменяться на месте; кешируем только неизменяемую строку.
  if (typeof source !== 'string') return parseMessageEx(source);
  const cached = serializedMetadata.get(message);
  if (cached?.source === source) return cached;
  const parsed = parseMessageEx(source);
  const value = {
    source,
    clientId: typeof parsed.clientId === 'string' ? parsed.clientId : undefined,
    forwardBatchId:
      typeof parsed.forwardBatchId === 'string'
        ? parsed.forwardBatchId
        : undefined,
    forwardBatchOrder:
      typeof parsed.forwardBatchOrder === 'number'
        ? parsed.forwardBatchOrder
        : undefined
  };
  serializedMetadata.set(message, value);
  return value;
};

const getMessageStableSortKey = (
  message: IMessage,
  metadata: Record<string, unknown>
): string => {
  const clientId = metadata.clientId;

  return (
    message.id || (typeof clientId === 'string' ? `client:${clientId}` : '')
  );
};

export const compareMessages = (left: IMessage, right: IMessage): number => {
  const timeDiff = getMessageTimestamp(left) - getMessageTimestamp(right);

  if (timeDiff !== 0) {
    return timeDiff;
  }

  return getMessageStableSortKey(left, getOrderMetadata(left)).localeCompare(
    getMessageStableSortKey(right, getOrderMetadata(right))
  );
};

export const sortMessages = (messages: IMessage[]): IMessage[] => {
  messages.sort(compareMessages);
  const batches = new Map<
    string,
    { index: number; order: number; message: IMessage }[]
  >();
  messages.forEach((message, index) => {
    const { forwardBatchId, forwardBatchOrder } = getOrderMetadata(message);
    if (
      typeof forwardBatchId !== 'string' ||
      typeof forwardBatchOrder !== 'number' ||
      !Number.isFinite(forwardBatchOrder)
    ) {
      return;
    }
    const key = JSON.stringify([message.senderUserId, forwardBatchId]);
    const batch = batches.get(key) ?? [];
    batch.push({ index, order: forwardBatchOrder, message });
    batches.set(key, batch);
  });

  // Копии занимают позиции своей группы, а сообщения между ними остаются на месте.
  for (const batch of batches.values()) {
    if (batch.length < 2) continue;
    const positions = batch.map(item => item.index);
    batch.sort((left, right) => left.order - right.order);
    batch.forEach((item, index) => {
      messages[positions[index]] = item.message;
    });
  }
  return messages;
};
