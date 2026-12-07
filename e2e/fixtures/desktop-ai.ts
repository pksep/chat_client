import { expect, type Page } from '@playwright/test';

export const desktopApi = 'http://127.0.0.1:65530';

export async function openDesktopAi(page: Page): Promise<void> {
  await page.route(desktopApi + '/config', route =>
    route.fulfill({
      contentType: 'text/plain',
      body: `VITE_CHAT_API_DOMAIN=${desktopApi}\nVITE_MASTRA_URL=http://127.0.0.1:4111`
    })
  );
  await page.route(desktopApi + '/auth/session', route =>
    route.fulfill({
      json: { id: 'local-ui-test-user', name: 'Тест' }
    })
  );
  await page.addInitScript(url => {
    localStorage.setItem('chat_runtime_last_organization', url);
    localStorage.setItem(
      'chat_runtime_organizations',
      JSON.stringify([
        {
          url,
          config: {
            CHAT_API_DOMAIN: url,
            CHAT_MASTRA_URL: 'http://127.0.0.1:4111'
          }
        }
      ])
    );
    localStorage.setItem(
      'chat_auth_session',
      JSON.stringify({
        token: 'qa-only-token',
        source: 'chat_credentials',
        user: { id: 'local-ui-test-user', name: 'Тест' }
      })
    );
    sessionStorage.setItem('menu-collapse', 'false');
    Object.defineProperties(window, {
      isTauri: { value: true },
      __TAURI_INTERNALS__: {
        value: {
          metadata: {
            currentWindow: { label: 'main' },
            currentWebview: { label: 'main' }
          },
          transformCallback: (): number => 0,
          unregisterCallback: (): void => {},
          invoke: async (
            command: string,
            args: { attachments?: unknown } = {}
          ): Promise<unknown> => {
            if (command === 'get_telemetry_os') return 'windows';
            if (command === 'desktop_agent_models') return { models: [] };
            if (command === 'desktop_agent_pick_directory')
              return {
                directory: 'C:/Projects/Example',
                sessionId: 'image-test',
                configOptions: []
              };
            if (command === 'desktop_agent_prompt') {
              sessionStorage.setItem(
                'test-agent-images',
                JSON.stringify(args.attachments)
              );
              return { stopReason: 'end_turn', responseText: 'Получено' };
            }
            return null;
          }
        }
      }
    });
  }, desktopApi);
  await page.goto('/ai?organization=' + encodeURIComponent(desktopApi));
  await expect(page.locator('.ai-assistant__editor .ProseMirror')).toBeVisible({
    timeout: 30_000
  });
  await expect(page.locator('#startup-shell')).toHaveCount(0);
}
