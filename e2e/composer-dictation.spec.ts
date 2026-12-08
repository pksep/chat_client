import { expect, test, type Locator, type Page } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';
import { stickerPreviewBytes } from './fixtures/sticker-catalog';

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream'
    ]
  },
  permissions: ['microphone']
});

const microphoneGeometry = (button: Locator) =>
  button.evaluate(element => {
    const icon = element.querySelector('svg')!;
    const { width, height } = getComputedStyle(element);
    const iconStyle = getComputedStyle(icon);
    return {
      width,
      height,
      iconWidth: iconStyle.width,
      iconHeight: iconStyle.height,
      paths: Array.from(
        icon.querySelectorAll('path[fill="currentColor"]'),
        path => path.getAttribute('d')
      )
    };
  });

const toolbarPalette = (button: Locator) =>
  button.evaluate(async element => {
    await Promise.allSettled(
      element.getAnimations().map(animation => animation.finished)
    );
    const { backgroundColor, color } = getComputedStyle(element);
    const iconColor = getComputedStyle(element.querySelector('svg')!).color;
    return [backgroundColor, color, iconColor].join('|');
  });

async function openDictationFixture(page: Page) {
  await openFixture(page, {
    shell: true,
    count: 0,
    topicCount: 2,
    notifications: true
  });
  await page.route('**/users/me/access', route =>
    route.fulfill({
      json: {
        userId: 'performance-user',
        effective: { client: true, ai: true }
      }
    })
  );
  await page.route('**/speech/dictation-polish', route =>
    route.fulfill({ json: { text: 'Готовый текст <3\nВторая строка' } })
  );
  await page.evaluate(async () => {
    const configPath = '/src/services/useConfig.ts';
    const loginPath = '/src/composables/useLogin.ts';
    const accessPath = '/src/composables/useChatAccess.ts';
    const [config, login, access] = await Promise.all([
      import(/* @vite-ignore */ configPath),
      import(/* @vite-ignore */ loginPath),
      import(/* @vite-ignore */ accessPath)
    ]);
    config.setConfig({
      ...config.getConfig(),
      CHAT_MASTRA_URL: `${location.origin}/performance-api`
    });
    login.setAuthToken('performance-test');
    await access.refreshChatAccess();

    const fixture = (window as any).topicPerformance;
    const listeners = new Map<string, (...args: any[]) => void>();
    let id: string;
    const socket = {
      connected: true,
      on(event: string, handler: (...args: any[]) => void) {
        listeners.set(event, handler);
      },
      off(event: string) {
        listeners.delete(event);
      },
      timeout() {
        return {
          async emitWithAck(event: string, payload: string) {
            if (event === 'dictationStart') {
              id = payload;
              listeners.get('dictationUpdate')?.({ id, type: 'ready' });
            }
            return { ok: true };
          }
        };
      },
      emit(event: string) {
        if (event === 'dictationFinish')
          listeners.get('dictationUpdate')?.({ id, type: 'done' });
      }
    };
    fixture.sdk.getDictationSocket = () => (socket.connected ? socket : null);
    fixture.sdk.connectionStateListener(true);
    fixture.dictation = {
      recognize(text: string) {
        listeners.get('dictationUpdate')?.({
          id,
          type: 'partial',
          segmentId: 0,
          text
        });
      },
      connect(connected: boolean) {
        socket.connected = connected;
        if (!connected) listeners.get('disconnect')?.();
        fixture.sdk.connectionStateListener(connected);
      }
    };
  });
  await openTopic(page, 0);
}

const openAgent = (page: Page) =>
  page.evaluate(async () => {
    const navigationPath = '/src/composables/navigation/index.ts';
    const { navigateToAI } = await import(/* @vite-ignore */ navigationPath);
    navigateToAI();
  });

for (const theme of ['light', 'dark']) {
  test(`диктовка в чате ${theme} использует цвета ИИ-агента`, async ({
    page
  }) => {
    await openDictationFixture(page);
    await page.evaluate(theme => {
      document.documentElement.dataset.theme = theme;
    }, theme);

    const microphone = page.getByRole('button', { name: 'Начать диктовку' });
    const disabled = page.getByRole('button', {
      name: 'Диктовка недоступна без связи с Чатом'
    });
    const connect = (connected: boolean) =>
      page.evaluate(connected => {
        (window as any).topicPerformance.dictation.connect(connected);
      }, connected);

    const chatPalette = await toolbarPalette(microphone);
    await connect(false);
    const chatDisabledPalette = await toolbarPalette(disabled);
    await connect(true);
    await openAgent(page);
    expect(await toolbarPalette(microphone)).toEqual(chatPalette);
    await connect(false);
    expect(await toolbarPalette(disabled)).toEqual(chatDisabledPalette);
  });
}

test('диктовка дополняет черновик чата и оставляет текст в редакторе', async ({
  page
}) => {
  await openDictationFixture(page);
  const editor = page.locator('.chat__input .ProseMirror');
  await editor.fill('Мой черновик');
  const microphone = page.getByRole('button', { name: 'Начать диктовку' });
  await expect(microphone).toHaveCSS('width', '30px');
  await expect(microphone).toHaveCSS('height', '30px');
  await expect(microphone.locator('svg')).toHaveCSS('width', '16px');
  await expect(microphone.locator('svg')).toHaveCSS('height', '16px');
  await microphone.click();
  const stop = page.getByRole('button', { name: 'Завершить диктовку' });
  await expect(stop).toBeVisible();
  await page.evaluate(() =>
    (window as any).topicPerformance.dictation.recognize('Черновая расшифровка')
  );
  await stop.click();

  await expect(editor.locator('p')).toHaveText([
    'Мой черновик',
    'Готовый текст <3',
    'Вторая строка'
  ]);
  await expect(
    page.getByRole('button', { name: 'Начать диктовку' })
  ).toBeVisible();
});

test('диктовка в окне фото дополняет подпись и блокирует отправку до завершения', async ({
  page,
  isMobile
}) => {
  await openDictationFixture(page);
  await page
    .locator('.chat__input input[type="file"][accept="image/*,video/*"]')
    .setInputFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: stickerPreviewBytes
    });
  const modal = page.locator('dialog.attach-modal-container[open]');
  await expect(modal.locator('img[alt="photo.png"]')).toBeVisible();
  const caption = modal.locator('.tiptap');
  await caption.fill('Подпись к фото');
  await modal.getByRole('button', { name: 'Начать диктовку' }).click();
  const stop = modal.getByRole('button', { name: 'Завершить диктовку' });
  await expect(stop).toBeVisible();
  const send = modal.locator('.attach-modal__toolbar button.right');
  await expect(send).toBeDisabled();
  await caption.press('Enter');
  await expect(modal).toBeVisible();
  await page.evaluate(() =>
    (window as any).topicPerformance.dictation.recognize('Черновая расшифровка')
  );
  await stop.click();
  await expect(caption.locator('p')).toHaveText([
    'Подпись к фото',
    ...(isMobile ? [''] : []),
    'Готовый текст <3',
    'Вторая строка'
  ]);
  await expect(send).toBeEnabled();

  await modal.getByRole('button', { name: 'Начать диктовку' }).click();
  await expect(stop).toBeVisible();
  await modal.locator('.attach-modal__close').click();
  await expect(modal).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Начать диктовку' })
  ).toBeEnabled();
});

test('обрыв диктовки сохраняет черновик и показывает общее уведомление', async ({
  page
}) => {
  await openDictationFixture(page);
  const editor = page.locator('.chat__input .ProseMirror');
  await page.getByRole('button', { name: 'Начать диктовку' }).click();
  await expect(
    page.getByRole('button', { name: 'Завершить диктовку' })
  ).toBeVisible();
  await page.evaluate(() => {
    const dictation = (window as any).topicPerformance.dictation;
    dictation.recognize('Уже распознанный текст');
    dictation.connect(false);
  });

  const notice = page.locator('.app-notification-stack').getByRole('alert');
  await expect(notice).toContainText(
    'Связь с Чатом прервалась во время диктовки.'
  );
  await expect(editor).toHaveText('Уже распознанный текст');
  await expect(
    page.getByRole('button', { name: 'Диктовка недоступна без связи с Чатом' })
  ).toBeDisabled();
  await expect(page.locator('.chat__input')).not.toContainText(
    'Связь с Чатом прервалась во время диктовки.'
  );
  await notice.getByRole('button', { name: 'Закрыть уведомление' }).click();

  await page.evaluate(() =>
    (window as any).topicPerformance.navigate('performance-1')
  );
  await expect(notice).toHaveCount(0);
  await expect(editor).toHaveText('');
  await page.evaluate(() => {
    const fixture = (window as any).topicPerformance;
    fixture.navigate('performance-0');
    fixture.dictation.connect(true);
  });
  await expect(editor).toHaveText('Уже распознанный текст');
  const retry = page.getByRole('button', { name: 'Начать диктовку' });
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(
    page.getByRole('button', { name: 'Завершить диктовку' })
  ).toBeVisible({ timeout: 15_000 });
  await expect(notice).toHaveCount(0);
});

test('ошибка диктовки в ИИ-агенте показывается общим уведомлением', async ({
  page
}) => {
  await openDictationFixture(page);
  const chatMicrophone = await microphoneGeometry(
    page.getByRole('button', { name: 'Начать диктовку' })
  );
  await openAgent(page);
  const assistant = page.locator('.ai-assistant');
  await expect(assistant.getByRole('button', { name: 'Голосовой режим' })).toHaveCount(0);
  const microphone = assistant.getByRole('button', { name: 'Начать диктовку' });
  expect(await microphoneGeometry(microphone)).toEqual(chatMicrophone);
  await microphone.click();
  await expect(
    assistant.getByRole('button', { name: 'Завершить диктовку' })
  ).toBeVisible();
  await page.evaluate(() => {
    const dictation = (window as any).topicPerformance.dictation;
    dictation.recognize('Черновик для агента');
    dictation.connect(false);
  });

  const notice = page.locator('.app-notification-stack').getByRole('alert');
  await expect(notice).toContainText(
    'Связь с Чатом прервалась во время диктовки.'
  );
  const editor = assistant.locator('.ProseMirror');
  await expect(editor).toHaveText('Черновик для агента');
  await expect(assistant.locator('.ai-assistant__composer')).not.toContainText(
    'Связь с Чатом прервалась во время диктовки.'
  );
  await notice.getByRole('button', { name: 'Закрыть уведомление' }).click();
  await expect(notice).toHaveCount(0);
  await expect(editor).toHaveText('Черновик для агента');
});
