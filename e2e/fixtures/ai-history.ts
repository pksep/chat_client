import { test as base, type Page } from '@playwright/test';
export * from '@playwright/test';

// Общая граница серверной истории для UI-регрессий. Тесты протокола могут
// перекрыть этот маршрут своим ответом; настоящие бизнес-сервисы не вызываются.
export const test = base.extend<{
  aiHistory: void;
  dismissDesktopInstall: boolean;
  aiUserId: string;
}>({
  dismissDesktopInstall: [false, { option: true }],
  aiUserId: ['', { option: true }],
  aiHistory: [
    async ({ page, dismissDesktopInstall, aiUserId }, use): Promise<void> => {
      await mockAiHistory(page, dismissDesktopInstall, aiUserId);
      await use();
    },
    { auto: true }
  ]
});

export async function mockAiHistory(page: Page, dismissDesktopInstall = false, aiUserId = ''): Promise<void> {
      if (dismissDesktopInstall) {
        await page.addInitScript(() => {
          const showModal = HTMLDialogElement.prototype.showModal;
          HTMLDialogElement.prototype.showModal = function (): void {
            if (!this.classList.contains('desktop-install-prompt')) showModal.call(this);
          };
        });
      }

      await page.route('**/users/me/access', async route => {
        let userId: string | undefined = aiUserId;

        if (!userId) {
          try {
            userId = await page.evaluate((): string | undefined => {
              const session: { user?: { id?: string } } = JSON.parse(
                localStorage.getItem('chat_auth_session') || '{}'
              );

              return session.user?.id;
            });
          } catch (error) {
            // При перезагрузке отменяем только запрос из уничтоженного документа.
            if (
              error instanceof Error &&
              error.message.includes('Execution context was destroyed')
            ) {
              return route.abort('aborted');
            }

            throw error;
          }
        }

        return route.fulfill({
          json: {
            userId,
            erpUserId: null,
            erpRoleId: null,
            access: { client: true, ai: true },
            effective: { client: true, ai: true }
          }
        });
      });
      await page.route('**/response-models', route =>
        route.fulfill({ json: {
          defaults: { quick: 'model-a', advanced: 'model-a' },
          models: [
            { id: 'model-a', name: 'Модель А', efforts: ['low', 'high'], defaultEffort: 'low' },
            { id: 'model-b', name: 'Модель Б', efforts: ['low', 'high'], defaultEffort: 'high' }
          ]
        } })
      );
      await page.route('**/automations', route =>
        route.fulfill({ json: { automations: [] } })
      );
      await page.route('**/action-tasks/**', route => {
        if (route.request().method() !== 'GET')
          throw new Error(
            'Тест должен явно описать ответ на изменение поручения.'
          );
        return route.fulfill({ json: { tasks: [] } });
      });
      const states = new Map<
        string,
        { generation: number; deleted: boolean; protocol?: 0 | 1 }
      >();
      const receipts = new Map<
        string,
        { generation: number; deleted: boolean }
      >();
      await page.route('**/conversations/**', async route => {
        const path = new URL(route.request().url()).pathname.split('/');
        const index = path.indexOf('conversations');
        const id = path[index + 1];
        const state = states.get(id) ?? { generation: 0, deleted: false };
        if (
          route.request().method() === 'GET' &&
          path.at(-1) === 'messages' &&
          state.protocol === 1
        )
          return route.fulfill({
            json: {
              protocol: 1,
              generation: state.generation,
              messages: [],
              tasks: [],
              incompleteMessages: [],
              nextCursor: null
            }
          });
        if (route.request().method() === 'GET')
          return route.fulfill({ json: state });
        const request = route.request().postDataJSON();
        if (
          path.at(-1) === 'initialize' &&
          !state.deleted &&
          request.generation === state.generation
        ) {
          const next = { ...state, protocol: 1 as const };
          states.set(id, next);
          return route.fulfill({ json: next });
        }
        const key = `${id}:${request.operationId}`;
        if (receipts.has(key))
          return route.fulfill({ json: receipts.get(key) });
        if (state.deleted || request.generation !== state.generation)
          return route.fulfill({
            status: 409,
            json: {
              code: 'AI_CONVERSATION_CHANGED',
              userMessage: 'История чата уже изменена. Обновите чат.'
            }
          });
        const next = {
          generation: state.generation + 1,
          deleted: path.at(-1) === 'delete'
        };
        states.set(id, next);
        receipts.set(key, next);
        return route.fulfill({ json: next });
      });
}

export async function mockDesktopAiWorkspace(page: Page): Promise<void> {
  await page.addInitScript((): void => {
    sessionStorage.setItem('menu-collapse', 'false');
    Object.defineProperties(window, {
      isTauri: { value: true, configurable: true },
      __TAURI_INTERNALS__: {
        configurable: true,
        value: {
          metadata: {
            currentWindow: { label: 'main' },
            currentWebview: { label: 'main' }
          },
          invoke: async (command: string): Promise<unknown> => {
            if (command === 'desktop_workspace_pick') return 'C:/Projects/Example';
            if (command === 'desktop_workspace_execute') return { file: 'test.txt' };
            if (command.startsWith('desktop_agent_'))
              throw new Error('Устаревшая настольная команда: ' + command);

            return 0;
          },
          transformCallback: (): number => 0,
          unregisterCallback: (): void => {}
        }
      }
    });
  });
}
