import { expect, test, type FileChooser, type Page } from './fixtures/ai-history';
import { stickerPreviewBytes as png } from './fixtures/sticker-catalog';
import { desktopApi as api, openDesktopAi } from './fixtures/desktop-ai';

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, 'Проверка настольного раздела ИИ');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openDesktopAi(page);
});

async function stagePhoto(
  page: Page,
  bytes: Buffer,
  name: string
): Promise<{
  uploadUrl: string;
  reference: { name: string; contentType: string; transferToken: string };
}> {
  const uploadUrl = api + '/media/encrypted-upload/ai-attachments/photo.png';
  const reference = {
    name,
    size: bytes.length,
    contentType: 'image/png',
    transferToken: 'x'.repeat(64),
    expiresAt: Date.now() + 60_000
  };

  await page.route('**/media/ai-attachments/upload-target', route =>
    route.fulfill({ json: { uploadUrl, attachmentToken: 'test-stage' } })
  );
  await page.route(uploadUrl, route =>
    route.fulfill({ status: 200, body: '' })
  );
  await page.route('**/media/ai-attachments/complete', route =>
    route.fulfill({ json: reference })
  );
  await page.route('**/media/ai-attachments/content', route =>
    route.fulfill({ contentType: 'image/png', body: bytes })
  );
  await page.route(/\/(?:api\/agents\/generalAgent|desktop-workspace)\/stream/, route =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"type":"text-delta","payload":{"text":"Получено"}}\n\ndata: {"type":"finish"}\n\n'
    })
  );

  return {
    uploadUrl,
    reference: {
      name,
      contentType: reference.contentType,
      transferToken: reference.transferToken
    }
  };
}

async function pasteHtml(
  page: Page,
  html: string,
  focused: boolean
): Promise<void> {
  await page.evaluate(
    async ({ html, focused }) => {
      const target = focused
        ? document.querySelector<HTMLElement>(
            '.ai-assistant__editor .ProseMirror'
          )!
        : document.body;
      if (focused) target.focus();
      else if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' })
        })
      ]);
    },
    { html, focused }
  );
  await page.keyboard.press('Control+v');
}

async function expectPngPreview(page: Page): Promise<void> {
  const image = page.locator(
    'dialog.attach-modal-container[open] .attach-modal img'
  );
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const bytes = await image.evaluate(async (img: HTMLImageElement) =>
    Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer()))
  );
  expect(Buffer.from(bytes)).toEqual(png);
}

test('Быстрый фотопоиск отправляет выбранное фото и запрос в ERP', async ({
  page
}) => {
  const quickSearch = page.getByRole('button', {
    name: 'Поиск по фотографии',
    exact: true
  });
  const editor = page.locator('.ai-assistant__editor .ProseMirror:visible');
  const preview = page.locator('dialog.attach-modal-container[open]');
  await expect(
    page.getByRole('button', { name: 'Голосовой режим', exact: true })
  ).toHaveCount(0);
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 830 });
    await expect(quickSearch).toBeInViewport();
    const top = await quickSearch.boundingBox();
    const tasks = await page
      .getByRole('button', { name: 'Мои задачи на сегодня' })
      .boundingBox();
    expect(top!.y + top!.height).toBeLessThanOrEqual(tasks!.y);
  }
  await editor.fill('Нужен артикул');
  const choose = async (
    files: Parameters<FileChooser['setFiles']>[0]
  ): Promise<void> => {
    const picker = page.waitForEvent('filechooser');
    await quickSearch.click();
    await (await picker).setFiles(files);
  };
  await choose([]);
  await expect(editor).toHaveText('Нужен артикул');
  await choose({
    name: 'текст.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('abc')
  });
  await expect(preview).toHaveCount(0);
  await expect(editor).toHaveText('Нужен артикул');
  await choose({ name: 'фото.png', mimeType: 'image/png', buffer: png });
  await expectPngPreview(page);
  const { uploadUrl } = await stagePhoto(page, png, 'фото.png');
  const upload = page.waitForRequest(uploadUrl);
  const stream = page.waitForRequest('**/api/agents/generalAgent/stream*');
  await preview.locator('.attach-modal button.right').click();
  expect((await upload).postDataBuffer()).toEqual(png);
  const body = (await stream).postDataJSON();
  expect(body.requestContext.attachments).toMatchObject([
    {
      name: 'фото.png',
      contentType: 'image/png',
      transferToken: 'x'.repeat(64)
    }
  ]);
  expect(JSON.stringify(body.messages)).toContain(
    'Найди деталь по этой фотографии через фотопоиск ERP'
  );
  expect(JSON.stringify(body.messages)).toContain('Нужен артикул');
  await expect(
    page.locator('.ai-assistant__message--user').last()
  ).toContainText('по этой фотографии');
});

for (const tab of ['Чаты', 'Агенты']) {
  test(`Перетаскивание в зоны файла и фото, ${tab}`, async ({ page }) => {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    const transfer = await page.evaluateHandle(bytes => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], 'photo.png', { type: 'image/png' })
      );

      return transfer;
    }, Array.from(png));

    for (const mode of ['file', 'media']) {
      await page
        .locator('body')
        .dispatchEvent('dragenter', { dataTransfer: transfer });
      const zone = page
        .getByTestId('AI-TauriDropzone')
        .locator(`[data-drop-mode="${mode}"]`);
      const box = await zone.boundingBox();
      if (!box) throw new Error('Зона перетаскивания не появилась');
      await page.locator('body').dispatchEvent('drop', {
        dataTransfer: transfer,
        clientX: box.x + box.width / 2,
        clientY: box.y + box.height / 2
      });

      if (mode === 'media') await expectPngPreview(page);
      else
        await expect(
          page.locator('.attach-modal__attachment-name')
        ).toContainText('photo');
      await page.locator('.attach-modal button').first().click();
      await expect(
        page.locator('dialog.attach-modal-container[open]')
      ).toHaveCount(0);
    }
    await transfer.dispose();
  });

  test(`Картинка из буфера и выбор файла в узком окне, ${tab}`, async ({
    page
  }) => {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    const imageUrl = 'https://clipboard.example/photo.png';
    await page.route(imageUrl, route =>
      route.fulfill({ contentType: 'image/png', body: png })
    );
    await pasteHtml(
      page,
      `<a href="https://clipboard.example/"><img src="${imageUrl}"></a>`,
      false
    );
    await expectPngPreview(page);
    await page.locator('.attach-modal button').first().click();
    await expect(
      page.locator('dialog.attach-modal-container[open]')
    ).toHaveCount(0);

    await page.setViewportSize({ width: 460, height: 800 });
    await page
      .locator('.ai-assistant__editor .attach-file-button:visible')
      .click();
    const choosing = page.waitForEvent('filechooser');
    await page
      .locator('.attach-file-popover .popover-yui-kit__content:visible')
      .getByText('Фото или видео', { exact: true })
      .click();
    await (
      await choosing
    ).setFiles({ name: 'фото.png', mimeType: 'image/png', buffer: png });
    await expectPngPreview(page);
    const { uploadUrl, reference } = await stagePhoto(page, png, 'фото.png');
    const upload = page.waitForRequest(uploadUrl);
    const prompt = page.waitForRequest(tab === 'Агенты' ? '**/desktop-workspace/stream' : '**/api/agents/generalAgent/stream*');
    await page.locator('.attach-modal button.right').click();
    expect((await upload).postDataBuffer()).toEqual(png);
    const context = (await prompt).postDataJSON().requestContext;
    expect(context.attachments).toMatchObject([reference]);
    if (tab === 'Агенты')
      expect(context.desktopWorkspaceId).toMatch(/^[0-9a-f-]{36}$/);

    const sentImage = page
      .locator(
        '.ai-assistant__message--user .message-content__media-item img, .ai-assistant__message--user [data-testid^="AI-Input-"] img'
      )
      .first();
    await expect(sentImage).toBeVisible();
    await expect
      .poll(() =>
        sentImage.evaluate(async (img: HTMLImageElement) => {
          if (!img.complete || !img.naturalWidth) return [];

          return Array.from(
            new Uint8Array(await (await fetch(img.src)).arrayBuffer())
          );
        })
      )
      .toEqual(Array.from(png));
    if (tab === 'Чаты') {
      const composer = page.locator('.ai-assistant__editor:has(.ProseMirror)');
      await composer.locator('.ProseMirror').fill('Посмотри ещё раз');
      await composer.locator('.toolbar-button.right:visible').click();
      await expect(
        page.locator('.ai-assistant__message--user').last()
      ).toContainText('Посмотри ещё раз');
      await expect(
        page.locator(
          '.ai-assistant__message--user:has([data-testid^="AI-Input-"] img)'
        )
      ).toHaveCount(1);
    }
  });
}

test('Отправленное фото целиком видно в сообщении и открывается по нажатию', async ({
  page
}) => {
  await page.getByRole('tab', { name: 'Агенты', exact: true }).click();
  for (const [width, height] of [
    [960, 360],
    [320, 960]
  ]) {
    const caption = width > height ? 'Оба края фотографии' : '';
    await page.locator('.ai-assistant__editor .ProseMirror').fill(caption);
    const data = await page.evaluate(
      ([w, h]) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#e23030';
        ctx.fillRect(0, 0, w / 6, h);
        ctx.fillStyle = '#164ad1';
        ctx.fillRect((5 * w) / 6, 0, w / 6, h);

        return canvas.toDataURL('image/png').split(',')[1];
      },
      [width, height]
    );
    const chooser = page.waitForEvent('filechooser');
    await page
      .locator('.ai-assistant__editor .attach-file-button:visible')
      .click();
    await page
      .locator('.attach-file-popover .popover-yui-kit__content:visible')
      .getByText('Фото или видео', { exact: true })
      .click();
    const bytes = Buffer.from(data, 'base64');
    await stagePhoto(page, bytes, 'Края.png');
    await (
      await chooser
    ).setFiles({ name: 'Края.png', mimeType: 'image/png', buffer: bytes });
    await page.locator('.attach-modal button.right').click();
    const row = page.locator('.ai-assistant__message--user').last();
    const image = row.locator('.message-content__media img');
    if (caption)
      await expect(row.locator('.message__article')).toContainText(caption);
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(width);
    for (const viewport of [1200, 460, 320]) {
      await page.setViewportSize({ width: viewport, height: 800 });
      await image.scrollIntoViewIfNeeded();
      const geometry = await image.evaluate((img: HTMLImageElement) => {
        const bounds = img.getBoundingClientRect();
        const article = img
          .closest('.message__article')!
          .getBoundingClientRect();
        const container = img
          .closest('.ai-assistant__conversation')!
          .getBoundingClientRect();

        return {
          width: bounds.width,
          height: bounds.height,
          clipped: Math.max(
            article.left - bounds.left,
            bounds.right - article.right,
            container.left - bounds.left,
            bounds.right - container.right
          ),
          fit: getComputedStyle(img).objectFit
        };
      });
      expect(geometry.fit).toBe('contain');
      expect(geometry.clipped, JSON.stringify(geometry)).toBeLessThanOrEqual(1);
      if (viewport > 320 || width < height) {
        expect(geometry.width).toBeCloseTo(width > height ? 265 : 100, 0);
        expect(geometry.height).toBeCloseTo(width > height ? 100 : 300, 0);
      } else {
        expect(geometry.width).toBeGreaterThan(180);
        expect(geometry.width / geometry.height).toBeCloseTo(2.65, 1);
      }
    }
    await image.click();
    await expect(page.locator('dialog[open] img').last()).toBeVisible();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1200, height: 800 });
  }
});

test('Оригинал из сообщения СЭП возвращается в черновик исходной вкладки', async ({
  page
}) => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/qa-original.png*', async route => {
    await ready;
    await route.fulfill({ contentType: 'image/png', body: png });
  });
  const request = page.waitForRequest('**/qa-original.png*');
  const content = {
    version: 1,
    backend: api,
    kind: 'media',
    media: {
      type: 'IMAGE',
      id: 'qa-photo',
      path: 'qa-original.png',
      originName: 'из чата.png',
      size: png.length
    }
  };
  await pasteHtml(
    page,
    `<span data-sep-chat-clipboard="${encodeURIComponent(JSON.stringify(content))}">из чата.png</span>`,
    true
  );
  await request;
  await page.getByRole('tab', { name: 'Агенты', exact: true }).click();
  const received = page.waitForEvent('requestfinished', req =>
    req.url().includes('qa-original.png')
  );
  release();
  await received;
  await expect(page.locator('dialog.attach-modal-container[open]')).toHaveCount(
    0
  );
  await page.getByRole('tab', { name: 'Чаты', exact: true }).click();
  await expectPngPreview(page);
});

test('Недоступная картинка показывает ошибку и сохраняет текст сообщения', async ({
  page
}) => {
  const editor = page.locator('.ai-assistant__editor .ProseMirror');
  await editor.fill('Черновик');
  const imageUrl = 'https://clipboard.example/unavailable.png';
  await page.route(imageUrl, route => route.abort());
  await pasteHtml(page, `<img src="${imageUrl}">`, true);

  await expect(
    page.getByText(
      'Не удалось прочитать скопированную картинку. Сохраните её и выберите через скрепку.'
    )
  ).toBeVisible();
  await expect(editor).toHaveText('Черновик');
  await expect(page.locator('dialog.attach-modal-container[open]')).toHaveCount(
    0
  );
});
