import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { buildPiSidecar, photonWasm } from '../scripts/build-pi-sidecar';

test('собранный агент передаёт пиксели и оригинал, а повреждённое фото останавливает запрос', async (): Promise<void> => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAQSURBVBhXY2BoYPjPQBkAAGEEAYDFVg0mAAAAAElFTkSuQmCC',
    'base64'
  );
  const built = buildPiSidecar([]);
  const root = await mkdtemp(join(tmpdir(), 'sep-photo-runtime-'));
  const project = join(root, 'project');
  const executable = join(
    root,
    process.platform === 'win32' ? 'agent.exe' : 'agent'
  );
  const model = 'opencode-go|vision-test';
  let calls = 0;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request): Promise<Response> {
      if (new URL(request.url).pathname === '/response-models') {
        return Response.json({
          defaults: { quick: model, advanced: model },
          models: [
            {
              id: model,
              provider: 'opencode-go',
              name: 'Тест',
              supportsImages: true,
              efforts: []
            }
          ]
        });
      }

      calls++;
      const { projectModelRequest } = await request.json();
      const parts = projectModelRequest.messages.at(-1).content;
      const image = parts.find(
        (part: { type: string }): boolean => part.type === 'image_url'
      );
      expect(image.image_url.url).toBe(
        'data:image/png;base64,' + png.toString('base64')
      );
      const text = parts.find(
        (part: { type: string }): boolean => part.type === 'text'
      ).text;
      const original = text.match(
        /Путь к копии файла на время ответа: ([^\r\n]+)/
      );
      expect(await readFile(original[1])).toEqual(png);
      const chunk = {
        id: 'test',
        object: 'chat.completion.chunk',
        model: 'vision-test',
        created: 1
      };
      const chunks = [
        {
          ...chunk,
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: 'Получено' },
              finish_reason: null
            }
          ]
        },
        { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
      ];

      return new Response(
        chunks.map(item => 'data: ' + JSON.stringify(item) + '\n\n').join('') +
          'data: [DONE]\n\n',
        {
          headers: { 'content-type': 'text/event-stream' }
        }
      );
    }
  });

  try {
    await mkdir(project);
    await copyFile(built, executable);
    await copyFile(join(dirname(built), photonWasm), join(root, photonWasm));
    await writeFile(
      join(root, 'sep-chat-communication.md'),
      'Отвечайте по-русски.'
    );
    const child = spawn(executable, [], {
      cwd: project,
      env: { ...process.env, SEP_CHAT_PI_DATA_DIR: root },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    });
    const exit = once(child, 'exit');
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const access = { baseUrl: server.url.origin, token: 'test-token' };
    let id = 0;
    async function call(
      method: string,
      params: Record<string, unknown>
    ): Promise<{
      result?: { sessionId?: string; responseText?: string };
      error?: { data?: string };
    }> {
      const requestId = ++id;
      child.stdin.write(
        JSON.stringify({
          id: requestId,
          method,
          params: { ...params, access }
        }) + '\n'
      );
      for (;;) {
        const line = await lines.next();
        if (line.done) throw new Error('Агент завершился до ответа');
        const message = JSON.parse(line.value);
        if (message.id === requestId) return message;
      }
    }

    try {
      const opened = await call('session/new', { cwd: project });
      const prompt = (bytes: Buffer): Record<string, unknown> => ({
        sessionId: opened.result?.sessionId,
        prompt: [
          { type: 'text', text: 'Прочитай фото' },
          {
            type: 'resource',
            resource: {
              uri: pathToFileURL(join(project, 'image.png')).href,
              mimeType: 'image/png',
              blob: bytes.toString('base64')
            }
          }
        ]
      });
      const valid = await call('session/prompt', prompt(png));
      expect(valid.error).toBeUndefined();
      expect(valid.result?.responseText).toBe('Получено');
      const damaged = await call(
        'session/prompt',
        prompt(Buffer.from('invalid'))
      );
      expect(damaged.error?.data).toBe('image_unavailable');
      expect(calls).toBe(1);
    } finally {
      child.kill();
      await exit;
    }
  } finally {
    await server.stop(true);
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
