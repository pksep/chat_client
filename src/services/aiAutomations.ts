import { z } from 'zod';
import type { AIMessage } from '../types/messages';
import { fetchAiPersonalResource } from './aiPersonalApi';

const automationRunResultSchema = z.object({
  runId: z.string().optional(),
  completedAt: z.number().int().positive(),
  outcome: z.enum(['success', 'failed', 'aborted']),
  text: z.string()
});

const automationSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  task: z.string().min(1),
  schedule: z.string().min(1),
  timezone: z.string().min(1),
  status: z.enum(['active', 'paused']),
  nextRunAt: z.number().nullable(),
  lastRunAt: z.number().nullable(),
  lastResult: automationRunResultSchema.optional(),
  watchResults: z.array(automationRunResultSchema).max(20).optional(),
  sessionId: z.string().min(1)
});

const automationListSchema = z.object({
  automations: z.array(automationSummarySchema)
});

export type AiAutomationSummary = z.infer<typeof automationSummarySchema>;

export function newAutomationMessages(
  automation: AiAutomationSummary,
  deliveredAt = 0
): AIMessage[] {
  const entries = [...(automation.watchResults ?? [])];
  if (automation.lastResult) entries.push(automation.lastResult);

  const messages = new Map<string, AIMessage>();
  for (const result of entries.sort((a, b) => a.completedAt - b.completedAt)) {
    if (result.completedAt <= deliveredAt || !result.text.trim()) continue;
    const sourceId = `automation:${automation.id}:${result.runId ?? result.completedAt}`;

    messages.set(sourceId, {
      role: 'assistant',
      content: result.text,
      timestamp: result.completedAt,
      sourceId
    });
  }

  return [...messages.values()];
}

export function undeliveredMessages(
  history: AIMessage[],
  incoming: AIMessage[]
): AIMessage[] {
  const known = new Set(history.map(item => item.sourceId));

  return incoming.filter(message => message.sourceId && !known.has(message.sourceId));
}

/** Загружает только расписания авторизованного пользователя из chat_ai. */
export const fetchAiAutomations = async (): Promise<
  AiAutomationSummary[] | null
> => {
  const response = await fetchAiPersonalResource('automations');
  if (!response) return null;

  if (!response.ok) {
    throw new Error('Не удалось загрузить автоматизированные задачи');
  }

  return automationListSchema.parse(await response.json()).automations;
};
