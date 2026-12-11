import { expect, test } from './fixtures/ai-history';

test.setTimeout(90_000);

for (const outcome of [
  'cancel',
  'error',
  'connected',
  'shared',
  'saved'
] as const) {
  test(`выбор папки только во вкладке агентов Tauri: ${outcome}`, async ({
    page
  }, testInfo) => {
    test.skip(
      testInfo.project.use.isMobile,
      'Локальные папки доступны в настольном Tauri'
    );
    const api = 'http://127.0.0.1:65530';
    await page.route(api + '/config', route =>
      route.fulfill({
        contentType: 'text/plain',
        body: `VITE_MASTRA_URL=http://127.0.0.1:4111\nVITE_CHAT_API_DOMAIN=${api}`
      })
    );
    await page.route(api + '/auth/session', route =>
      route.fulfill({ json: { id: 'local-ui-test-user', name: 'Тест' } })
    );
    let returnedFile: unknown;
    if (outcome === 'shared' || outcome === 'saved') {
      const id = '8ed14d31-cdf3-4de3-a410-90f29cd3a21e';
      await page.route(`**/desktop-workspace/${id}/result`, route => {
        returnedFile = route.request().postDataJSON();
        return route.fulfill({ json: { received: true } });
      });
      await page.route('**/desktop-workspace/stream', route => {
        const request = route.request().postDataJSON();
        expect(request.requestContext.desktopWorkspaceId).toMatch(
          /^[0-9a-f-]{36}$/
        );
        if (outcome === 'saved')
          expect(request.requestContext.threadId).toBe('saved-project');
        const event = {
          type: 'data-desktop-workspace',
          data: {
            id,
            workspaceId: request.requestContext.desktopWorkspaceId,
            input: { operation: 'read', path: 'report.txt' }
          }
        };
        return route.fulfill({
          contentType: 'text/event-stream',
          body: [
            event,
            {
              type: 'text-delta',
              payload: { text: 'Локальный результат получен.' }
            },
            { type: 'finish' }
          ]
            .map(chunk => `data: ${JSON.stringify(chunk)}\n\n`)
            .join('')
        });
      });
    }
    await page.addInitScript(
      ({ api, outcome }) => {
        const user = { id: 'local-ui-test-user', name: 'Тест' };
        const directory = outcome === 'saved'
          ? 'C:/Projects/Конструкторская документация опытного производства'
          : 'C:/Projects/Example';
        localStorage.setItem(
          'chat_runtime_organizations',
          JSON.stringify([
            {
              url: api,
              config: {
                CHAT_MASTRA_URL: 'http://127.0.0.1:4111',
                CHAT_API_DOMAIN: api,
                CHAT_WS_DOMAIN: 'ws://127.0.0.1:65530',
                CHAT_ERP_URL: api
              }
            }
          ])
        );
        localStorage.setItem('chat_runtime_last_organization', api);
        localStorage.setItem(
          'chat_auth_session',
          JSON.stringify({
            token: 'qa-only-token',
            user,
            source: 'chat_credentials'
          })
        );
        if (outcome === 'saved') {
          localStorage.setItem(
            'sep:chat:ai-assistant:v1',
            JSON.stringify({
              sessions: [
                {
                  id: 'saved-project',
                  kind: 'agent',
                  agentOwnerId: user.id,
                  title: 'Сохранённый проект',
                  description: 'Тест',
                  time: '10:00',
                  messages: [],
                  project: {
                    directory,
                    sessionId: 'retired-session'
                  }
                }
              ]
            })
          );
        }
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
              transformCallback: () => 0,
              unregisterCallback: () => {},
              invoke: async (
                command: string,
                args: { previousDirectory?: string } = {}
              ): Promise<unknown> => {
                if (command === 'get_telemetry_os') return 'windows';
                if (command === 'desktop_workspace_execute')
                  return { text: 'Текст локального отчёта' };
                if (command.startsWith('desktop_agent_'))
                  throw new Error('Устаревшая настольная команда: ' + command);
                if (command !== 'desktop_workspace_pick') return null;

                (window as any).qaFolderRequests =
                  ((window as any).qaFolderRequests || 0) + 1;
                if (
                  outcome === 'saved' &&
                  args.previousDirectory !== directory
                )
                  throw new Error('Не подставлена папка сохранённого диалога.');
                if (outcome === 'cancel') return null;
                if (outcome === 'error')
                  throw 'Не удалось открыть папку проекта.';

                return directory;
              }
            }
          }
        });
      },
      { api, outcome }
    );

    await page.setViewportSize({ width: 1100, height: 800 });
    const path = outcome === 'saved' ? '/ai/saved-project' : '/ai';
    await page.goto(path + '?organization=' + encodeURIComponent(api));
    const assistant = page.getByTestId('AI-Assistant');
    const folder = assistant.getByRole('button', {
      name: 'Выбрать папку проекта',
      exact: true
    });
    const model = assistant.locator('.ai-composer-settings__trigger');
    const editor = assistant.getByRole('textbox');
    const tabs = page.getByRole('tablist', { name: 'Разделы ИИ' });
    await expect(model).toHaveAttribute('title', 'Модель А', {
      timeout: 60_000
    });
    if (outcome === 'saved') {
      await expect(tabs.getByRole('tab', { name: 'Агенты' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await page.setViewportSize({ width: 320, height: 680 });
      const directory = assistant.getByRole('button', { name: 'Сменить папку проекта' });
      await expect(directory).toBeVisible();
      const folderBox = (await directory.boundingBox())!;
      const modelBox = (await model.boundingBox())!;
      expect(folderBox.x + folderBox.width).toBeLessThanOrEqual(modelBox.x);
      expect(modelBox.x + modelBox.width).toBeLessThanOrEqual(320);
      await editor.fill('Первая строка');
      await editor.press('Shift+Enter');
      await page.keyboard.insertText('Вторая строка');
      await expect.poll(() => editor.innerText()).toMatch(/Первая строка\n+Вторая строка/);
      await expect(assistant.locator('[data-message-id]')).toHaveCount(0);
      await editor.fill('Прочитай report.txt');
      await editor.press('Enter');
      await expect(
        assistant.getByText('Локальный результат получен.')
      ).toBeVisible();
      expect(returnedFile).toMatchObject({
        result: { success: true, text: 'Текст локального отчёта' }
      });
      await expect(assistant.locator('.ai-assistant__message--user')).toHaveCount(1);
      return;
    }

    await expect(folder).toHaveCount(0);
    await expect(
      tabs.getByRole('tab', { name: 'Чаты', exact: true })
    ).toHaveAttribute('aria-selected', 'true');
    await editor.fill('Черновик обычного ИИ-чата');
    const agents = tabs.getByRole('tab', { name: 'Агенты', exact: true });
    const chats = tabs.getByRole('tab', { name: 'Чаты', exact: true });
    await tabs.getByRole('tab', { name: 'Задачи', exact: true }).click();
    await expect(folder).toHaveCount(0);
    await agents.click();
    await expect(folder).toHaveText('Выбрать папку');
    await editor.fill('Черновик агента');
    await folder.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).qaFolderRequests))
      .toBe(1);

    if (outcome === 'cancel' || outcome === 'error') {
      await expect(folder).toBeEnabled();
      await expect(editor).toHaveText('Черновик агента');
      await expect(agents).toHaveAttribute('aria-selected', 'true');
      if (outcome === 'error')
        await expect(
          page.getByText('Не удалось открыть папку проекта.', { exact: true })
        ).toBeVisible();
      await chats.click();
      await expect(folder).toHaveCount(0);
      await expect(editor).toHaveText('Черновик обычного ИИ-чата');
      return;
    }

    await expect(
      tabs.getByRole('tab', { name: 'Агенты', exact: true })
    ).toHaveAttribute('aria-selected', 'true');
    await expect(
      assistant.getByRole('button', {
        name: 'Сменить папку проекта',
        exact: true
      })
    ).toHaveText('Example');
    await expect(model).toHaveAttribute('title', 'Модель А');
    if (outcome === 'shared') {
      await expect(
        assistant.getByRole('button', { name: 'Сменить папку проекта' })
      ).toBeEnabled();
      await editor.fill('Прочитай report.txt');
      await assistant
        .locator('.chat__input .toolbar-button.right:visible')
        .click();
      await expect(
        assistant.getByText('Локальный результат получен.')
      ).toBeVisible({ timeout: 20_000 });
      expect(returnedFile).toMatchObject({
        result: { success: true, text: 'Текст локального отчёта' }
      });
    }
    await expect(editor).not.toContainText('Черновик обычного ИИ-чата');
    await chats.click();
    await expect(
      assistant.locator('.ai-composer-settings__folder')
    ).toHaveCount(0);
    await expect(editor).toHaveText('Черновик обычного ИИ-чата');
    await expect(model).toHaveAttribute('title', 'Модель А');
  });
}
