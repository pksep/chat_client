import {
  getApiProvider,
  lazyStream,
  type Api,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
  type Model,
  type SimpleStreamOptions,
  type TranscriptContext
} from '@earendil-works/pi-ai/compat';
import { z } from 'zod';
import { chatAssistantStreamUrl } from '../src/services/ai-agent-route';

export const providerNames = {
  openai: 'codex-lb',
  'opencode-go': 'sep-opencode-go',
  openrouter: 'sep-openrouter'
} as const;

type Provider = keyof typeof providerNames;

const reserveSchema = z
  .array(
    z.object({
      provider: z.enum(['openai', 'opencode-go', 'openrouter']),
      modelName: z.string().min(1).max(180)
    })
  )
  .max(2);

function readReserve(value: string): z.infer<typeof reserveSchema> {
  try {
    return reserveSchema.parse(JSON.parse(value));
  } catch {
    return [];
  }
}

const transientError = z.object({
  code: z.enum([
    'preferred_account_unavailable',
    'server_error',
    'rate_limit_exceeded'
  ])
});

const failedResponse = z.object({
  response: z.object({ error: transientError })
});

function unavailableEvent(event: unknown): boolean {
  if (!event || typeof event !== 'object' || !('type' in event)) return false;
  if (event.type === 'error') return transientError.safeParse(event).success;

  return (
    event.type === 'response.failed' && failedResponse.safeParse(event).success
  );
}

export function streamChatModel(
  baseUrl: string,
  provider: Provider,
  model: Model<Api>,
  context: TranscriptContext,
  options: SimpleStreamOptions | undefined,
  findModel: (provider: Provider, name: string) => Model<Api> | undefined
): AssistantMessageEventStream {
  async function* stream(): AsyncGenerator<AssistantMessageEvent> {
    const includesImages = context.messages.some(
      message =>
        message.role === 'user' &&
        Array.isArray(message.content) &&
        message.content.some(part => part.type === 'image')
    );
    const candidates = [{ provider, model }];
    for (const [index, candidate] of candidates.entries()) {
      const codec = getApiProvider(candidate.model.api);
      if (!codec) throw new Error('Подключение к модели недоступно.');

      let retryable = false;
      const send: typeof fetch = Object.assign(
        async (
          input: RequestInfo | URL,
          init?: RequestInit
        ): Promise<Response> => {
          const request = new Request(input, init);
          const headers = new Headers(request.headers);
          headers.set('X-Sep-Pi-Provider', candidate.provider);
          headers.delete('Content-Length');

          const response = await fetch(chatAssistantStreamUrl(baseUrl), {
            method: 'POST',
            headers,
            signal: request.signal,
            redirect: 'error',
            body: JSON.stringify({ projectModelRequest: await request.json() })
          });
          const reserve = response.headers.get('X-Sep-Pi-Fallback');
          if (reserve && index === 0) {
            for (const entry of readReserve(reserve)) {
              const next = findModel(entry.provider, entry.modelName);
              if (
                next &&
                (!includesImages || next.input.includes('image')) &&
                !candidates.some(item => item.provider === entry.provider)
              )
                candidates.push({ provider: entry.provider, model: next });
            }
          }
          retryable = Boolean(reserve) && !response.ok;

          return response;
        },
        { preconnect: fetch.preconnect }
      );

      const events = codec.streamSimple(candidate.model, context, {
        ...options,
        reasoning: index ? undefined : options?.reasoning,
        transport: 'sse',
        fetch: send,
        onProviderStreamEvent: async (data, source): Promise<void> => {
          if (unavailableEvent(data)) retryable = true;
          await options?.onProviderStreamEvent?.(data, source);
        }
      });

      // После первого содержательного события переход запрещён: в частности,
      // вызов инструмента мог уже попасть в локальную очередь Pi.
      let delivered = false;
      let retry = false;
      const prefix: AssistantMessageEvent[] = [];
      for await (const event of events) {
        if (
          !delivered &&
          event.type === 'error' &&
          retryable &&
          !options?.signal?.aborted &&
          candidates[index + 1]
        ) {
          retry = true;
          break;
        }
        if (
          !delivered &&
          prefix.length < 8 &&
          ['start', 'text_start', 'thinking_start'].includes(event.type)
        ) {
          prefix.push(event);
          continue;
        }
        if (!delivered) {
          yield* prefix;
          delivered = true;
        }
        yield event;
        if (event.type === 'done' || event.type === 'error') return;
      }
      if (!retry)
        throw new Error('Соединение прервалось до завершения ответа.');
    }
  }

  return lazyStream(model, async () => stream(), undefined, options?.signal);
}
