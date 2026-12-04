import { expect, test, type Page } from '@playwright/test';
import {
  makeMessages,
  openFixture,
  openTopic
} from './fixtures/topic-performance-page';

const url = 'https://example.com/watch?v=2&downloadName=video.mp4';
const metadata = {
  url,
  title: 'Заголовок страницы',
  description: 'Описание страницы',
  image:
    'UklGRjoAAABXRUJQVlA4IC4AAADQAQCdASoQABAAAUAmJaACdLoB+AADsAD+7l4//oSfgk/BJ/CZ/8KvjchYUAAA'
};
const editor = (page: Page) =>
  page.locator('.chat__input .ProseMirror[contenteditable="true"]');
const composerPreview = (page: Page) =>
  page.locator('.editor-component .chat__input__action.draft-link-preview');
const send = (page: Page) =>
  page.locator('.chat__input button.toolbar-button.right:visible').click();
const renderedLink = (parent: Page | ReturnType<Page['locator']>) =>
  parent.locator(`a[href="${url}"]`).first();

const pasteLink = (page: Page, html: string, text = '') =>
  editor(page).evaluate(
    (element, payload) => {
      (element as HTMLElement).focus();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', payload.html);
      clipboardData.setData('text/plain', payload.text);
      element.dispatchEvent(
        new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData
        })
      );
    },
    { html, text }
  );

const prepare = async (page: Page, topicCount = 1) => {
  await openFixture(page, { count: 0, topicCount });
  await openTopic(page, 0);
  await expect(editor(page)).toBeVisible();
};

const sentBubble = (page: Page) =>
  page.locator('.message[data-is-me-sender="true"]').last();

const vkUrl =
  'https://vkvideo.ru/video-214590567_456239550?showAutoLoginModal=1';
const vkPlayer = 'https://vkvideo.ru/video_ext.php?oid=-214590567&id=456239550';

test('показывает обложку VK Видео и открывает плеер по нажатию', async ({
  page
}) => {
  await prepare(page);
  await page.route('https://vkvideo.ru/video_ext.php?**', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>VK Видео</title>' })
  );
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({
      json: {
        preview: {
          ...metadata,
          url: vkUrl,
          siteName: 'VK Видео',
          wideImage: metadata.image
        }
      }
    })
  );

  await pasteLink(page, '', vkUrl);
  await expect(composerPreview(page).locator('h5')).toHaveText(metadata.title);
  await send(page);

  const card = sentBubble(page).locator('.message-link-preview');
  await expect(card).toContainText('VK Видео');
  await expect(card).toContainText(metadata.description);
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 16);
  await expect(card.locator('iframe')).toHaveCount(0);
  await card.getByRole('button', { name: 'Воспроизвести видео' }).click();
  await expect(card.locator('iframe')).toHaveAttribute(
    'src',
    `${vkPlayer}&autoplay=1`
  );
});

test('показывает плеер VK Видео, если метаданные ещё загружаются', async ({
  page
}) => {
  await prepare(page);
  let releaseResponse!: () => void;
  const pending = new Promise<void>(resolve => (releaseResponse = resolve));
  await page.route('**/performance-api/messages/link-preview', async route => {
    await pending;
    await route.fulfill({ json: { preview: null } });
  });
  await page.route('https://vkvideo.ru/video_ext.php?**', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>VK Видео</title>' })
  );

  try {
    await pasteLink(page, '', vkUrl);
    await expect(composerPreview(page).getByRole('status')).toBeVisible();
    await send(page);
    const card = sentBubble(page).locator('.message-link-preview');
    await expect(card).toContainText('VK Видео');
    await expect(card.locator('iframe')).toHaveAttribute('src', vkPlayer);
  } finally {
    releaseResponse();
  }
});

test('открывает прямую ссылку на видео во встроенном плеере', async ({
  page
}) => {
  await prepare(page);
  const videoUrl = 'https://media.example/clip.webm';
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({ json: { preview: { url: videoUrl } } })
  );
  let releaseVideo!: () => void;
  const pending = new Promise<void>(resolve => (releaseVideo = resolve));
  await page.route(videoUrl, async route => {
    await pending;
    await route.abort();
  });

  try {
    await pasteLink(page, '', videoUrl);
    await send(page);
    const card = sentBubble(page).locator('.message-link-preview');
    await expect(card.locator('video')).toHaveCount(0);
    await card.getByRole('button', { name: 'Воспроизвести видео' }).click();
    await expect(card.locator('video')).toHaveAttribute('src', videoUrl);
  } finally {
    releaseVideo();
  }
});

test('открывает YouTube, Vimeo и Rutube при недоступных метаданных', async ({
  page
}) => {
  await prepare(page);
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({ json: { preview: null } })
  );
  const providers = [
    [
      'https://youtu.be/aqz-KE-bpKQ',
      'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ'
    ],
    ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
    [
      'https://rutube.ru/video/0123456789abcdef0123456789abcdef/',
      'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef'
    ]
  ];
  for (const [link, player] of providers) {
    await page.route(`${player}?**`, route =>
      route.fulfill({ contentType: 'text/html', body: '<title>Плеер</title>' })
    );
    await pasteLink(page, '', link);
    await send(page);
    const card = sentBubble(page).locator('.message-link-preview');
    await card.getByRole('button', { name: 'Воспроизвести видео' }).click();
    await expect(card.locator('iframe')).toHaveAttribute(
      'src',
      `${player}?autoplay=1`
    );
  }
});

test('сохраняет плеер произвольного сайта и загружает его по нажатию', async ({
  page
}) => {
  await prepare(page);
  const source = 'https://publisher.example/film/42';
  const player = 'https://player.example/film?id=42';
  const video = { kind: 'embed', url: player };
  await page.route(player, route =>
    route.fulfill({ contentType: 'text/html', body: '<title>Плеер</title>' })
  );
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({ json: { preview: { ...metadata, url: source, video } } })
  );

  await pasteLink(page, '', source);
  await expect(composerPreview(page).locator('h5')).toHaveText(metadata.title);
  await send(page);
  const outbound = await page.evaluate(() =>
    (window as any).topicPerformance.messages
      .getFullMessagesByTopicId('performance-0')
      .find((message: any) => message.senderUserId === 'performance-user')
  );
  const ex =
    typeof outbound.ex === 'string' ? JSON.parse(outbound.ex) : outbound.ex;
  expect(ex.linkPreview.video).toEqual(video);

  const incoming = {
    ...makeMessages('performance-0', 1)[0],
    id: 'peer-external-video',
    text: outbound.text,
    ex: outbound.ex,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await page.evaluate(
    row =>
      (window as any).topicPerformance.emitChatEvent({
        type: 'changeMessage',
        payload: { type: 'NEW', topicId: row.topicId, data: row }
      }),
    incoming
  );
  const card = page.locator(
    '[data-message-id="peer-external-video"] .message-link-preview'
  );
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 16);
  await expect(card.locator('iframe')).toHaveCount(0);
  await card.getByRole('button', { name: 'Воспроизвести видео' }).click();
  await expect(card.locator('iframe')).toHaveAttribute('src', player);
  await expect(card.locator('iframe')).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-presentation'
  );
});

test('запрашивает HLS-поток после нажатия кнопки воспроизведения', async ({
  page
}) => {
  await prepare(page);
  const source = 'https://broadcast.example/live';
  const stream = 'https://media.example/manifest';
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({
      json: {
        preview: {
          ...metadata,
          url: source,
          video: { kind: 'hls', url: stream }
        }
      }
    })
  );
  await page.route(stream, route =>
    route.fulfill({
      headers: {
        'access-control-allow-origin': '*',
        'content-type': 'application/vnd.apple.mpegurl'
      },
      body: '#EXTM3U\n#EXT-X-ENDLIST'
    })
  );
  await pasteLink(page, '', source);
  await expect(composerPreview(page).locator('h5')).toHaveText(metadata.title);
  await send(page);
  const card = sentBubble(page).locator('.message-link-preview');
  await expect(card.locator('video')).toHaveCount(0);
  const request = page.waitForRequest(stream);
  await card.getByRole('button', { name: 'Воспроизвести видео' }).click();
  await request;
});

test('загрузка и готовая карточка сохраняют высоту редактора', async ({
  page
}) => {
  await prepare(page);
  let releaseResponse!: () => void;
  const pending = new Promise<void>(resolve => (releaseResponse = resolve));
  await page.route('**/performance-api/messages/link-preview', async route => {
    await pending;
    await route.fulfill({ json: { preview: metadata } });
  });
  const request = page.waitForRequest(
    '**/performance-api/messages/link-preview'
  );
  const heights = () =>
    composerPreview(page).evaluate(node => ({
      card: node.getBoundingClientRect().height,
      composer: node.closest('.chat__input')!.getBoundingClientRect().height,
      editor: node
        .closest('.editor-component')!
        .querySelector('.ProseMirror')!
        .getBoundingClientRect().height
    }));
  try {
    await pasteLink(page, '', url);
    await expect(composerPreview(page).getByRole('status')).toBeVisible();
    await request;
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
    });
    const loading = await heights();
    releaseResponse();
    await expect(composerPreview(page).locator('img')).toHaveJSProperty(
      'naturalWidth',
      16
    );
    await expect(composerPreview(page).locator('h5')).toHaveText(
      metadata.title
    );
    await expect.poll(heights).toEqual(loading);
    expect(
      await composerPreview(page)
        .locator('.chat__input__action__blog')
        .evaluate(node => getComputedStyle(node, '::after').display)
    ).toBe('none');
    await composerPreview(page).screenshot({
      path: test.info().outputPath('draft-link-preview.png')
    });
  } finally {
    releaseResponse();
  }
});

test('показывает загрузку сразу и позволяет закрыть карточку до ответа', async ({
  page
}) => {
  await prepare(page);
  let releaseResponse!: () => void;
  const waitForResponse = new Promise<void>(
    resolve => (releaseResponse = resolve)
  );
  await page.route('**/performance-api/messages/link-preview', async route => {
    await waitForResponse;
    await route.fulfill({ json: { preview: metadata } });
  });
  const endpoint = '**/performance-api/messages/link-preview';
  const request = page.waitForRequest(endpoint);

  try {
    await pasteLink(page, '', url);
    const loading = composerPreview(page).getByRole('status');
    await expect(loading).toHaveText('Загружаем данные ссылки…');
    await expect(composerPreview(page).locator('p')).toHaveText('example.com');
    await request;
    await composerPreview(page)
      .getByRole('button', { name: 'Убрать предпросмотр ссылки' })
      .click();
    await expect(editor(page)).toHaveText(url);
    const response = page.waitForResponse(endpoint);
    releaseResponse();
    await response;
    await expect(composerPreview(page)).toHaveCount(0);
    await send(page);
    await expect(renderedLink(sentBubble(page))).toHaveText(url);
    await expect(sentBubble(page).locator('.message-link-preview')).toHaveCount(
      0
    );
  } finally {
    releaseResponse();
  }
});

test('карточка отправляется вместе со ссылкой и загружается из истории', async ({
  page,
  browser
}) => {
  await prepare(page);
  await page.route('**/performance-api/messages/link-preview', async route => {
    expect(route.request().postDataJSON()).toEqual({ url });
    await route.fulfill({ json: { preview: metadata } });
  });

  await pasteLink(page, '', url);
  await expect(composerPreview(page)).toContainText(metadata.title);
  await expect(composerPreview(page)).toContainText(metadata.description);
  await expect(composerPreview(page).locator('img')).toHaveJSProperty(
    'naturalWidth',
    16
  );
  await send(page);
  await expect(sentBubble(page).locator('.message-link-preview')).toContainText(
    metadata.title
  );
  await expect(sentBubble(page).locator('.message-link-preview')).toHaveCSS(
    'border-inline-start-width',
    '0px'
  );
  await sentBubble(page).screenshot({
    path: test.info().outputPath('sent-link-preview.png')
  });
  await expect(renderedLink(sentBubble(page))).toHaveText(url);

  const outbound = await page.evaluate(() =>
    (window as any).topicPerformance.messages
      .getFullMessagesByTopicId('performance-0')
      .find((message: any) => message.senderUserId === 'performance-user')
  );
  const ex =
    typeof outbound.ex === 'string' ? JSON.parse(outbound.ex) : outbound.ex;
  expect(ex.linkPreview).toMatchObject(metadata);

  const peer = makeMessages('performance-0', 1)[0];
  const incoming = {
    ...peer,
    text: outbound.text,
    ex: outbound.ex,
    id: 'peer-link-message',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await page.evaluate(
    row =>
      (window as any).topicPerformance.emitChatEvent({
        type: 'changeMessage',
        payload: { type: 'NEW', topicId: row.topicId, data: row }
      }),
    incoming
  );
  const received = page.locator('[data-message-id="peer-link-message"]');
  await expect(received.locator('.message-link-preview')).toContainText(
    metadata.title
  );
  await expect(renderedLink(received)).toHaveText(url);

  const history = await browser.newPage();
  try {
    await openFixture(history, { count: 0, topicCount: 1 });
    await history.route(
      '**/performance-api/messages/topic/performance-0?*',
      route => route.fulfill({ json: [incoming] })
    );
    await openTopic(history, 0);
    await expect(
      history.locator(
        '[data-message-id="peer-link-message"] .message-link-preview'
      )
    ).toContainText(metadata.title);
  } finally {
    await history.close();
  }
});

test('закрытие карточки сохраняется при правке черновика и возврате в чат', async ({
  page
}) => {
  await prepare(page, 2);
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({ json: { preview: metadata } })
  );
  await editor(page).fill(url);
  await expect(composerPreview(page)).toContainText(metadata.title);
  await page
    .getByRole('button', { name: 'Убрать предпросмотр ссылки' })
    .click();
  await openTopic(page, 1);
  await openTopic(page, 0);
  await expect(editor(page)).toHaveText(url);
  await editor(page).fill(`${url} в сообщении`);
  await expect(editor(page)).toHaveText(`${url} в сообщении`);
  await page.waitForTimeout(600);
  await expect(composerPreview(page)).toHaveCount(0);
  await send(page);
  await expect(renderedLink(sentBubble(page))).toHaveText(url);
  await expect(sentBubble(page).locator('.message-link-preview')).toHaveCount(
    0
  );
});

test('длинные метаданные не расширяют редактор, а изображение помещается в пузыре', async ({
  page
}) => {
  const viewport = page.viewportSize()!;
  await page.setViewportSize({
    width: viewport.width < 600 ? 320 : 980,
    height: viewport.height
  });
  await prepare(page);
  const link = 'http://armmate.am/';
  const title =
    'Տուրիստների աջակցություն Հայաստանում․ անձնական ասիստենտ | արմմեյթ '.repeat(
      3
    );
  const description =
    'Անձնական ասիստենտ Հայաստանում՝ խորհուրդներ, տրանսպորտի և ամրագրումների կազմակերպման օգնություն։ '.repeat(
      4
    );
  await page.route('**/performance-api/messages/link-preview', route =>
    route.fulfill({
      json: {
        preview: {
          url: link,
          title,
          description,
          image: metadata.image,
          wideImage: metadata.image
        }
      }
    })
  );
  await editor(page).fill(link);
  const draft = composerPreview(page);
  await expect(draft.locator('h5')).toContainText('արմմեյթ');
  await expect(draft.locator('h5')).toHaveCSS('text-overflow', 'ellipsis');
  await expect(draft.locator('p')).toHaveCSS('text-overflow', 'ellipsis');
  expect(
    await draft.evaluate(node => {
      const composer = node.closest('.chat__input')!.getBoundingClientRect();
      const rows = [...node.querySelectorAll('h5, p')];
      return {
        fits:
          composer.left >= -1 &&
          composer.right <= document.documentElement.clientWidth + 1,
        truncates: rows.every(row => row.scrollWidth > row.clientWidth),
        noPageOverflow:
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth
      };
    })
  ).toEqual({ fits: true, truncates: true, noPageOverflow: true });

  await send(page);
  const card = sentBubble(page).locator('.message-link-preview--wide');
  await expect(card).toBeVisible();
  const layout = await card.evaluate(node => {
    const bubble = node.closest('.message-content')!.getBoundingClientRect();
    const card = node.getBoundingClientRect();
    const text = node
      .querySelector('.message-link-preview__text')!
      .getBoundingClientRect();
    const image = node.querySelector('img')!.getBoundingClientRect();
    return {
      fits:
        card.left >= -1 &&
        card.right <= document.documentElement.clientWidth + 1,
      fullWidth:
        Math.abs(card.width - bubble.width) <= 1 &&
        Math.abs(image.width - text.width) <= 1,
      belowText: image.top >= text.bottom,
      noPageOverflow:
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth
    };
  });
  expect(layout).toEqual({
    fits: true,
    fullWidth: true,
    belowText: true,
    noPageOverflow: true
  });
});

test('при редактировании первый крестик убирает карточку, а второй отменяет правку', async ({
  page
}) => {
  await prepare(page);
  const topicId = 'performance-0';
  const row = {
    ...makeMessages(topicId, 1)[0],
    text: `<p><a href="${url}">${url}</a></p>`,
    senderUserId: 'performance-user',
    senderUser: { id: 'performance-user', name: 'Автор' },
    ex: { clientId: 'existing-id', linkPreview: metadata }
  };
  await page.evaluate(row => {
    const fixture = (window as any).topicPerformance;
    fixture.emitChatEvent({
      type: 'changeMessage',
      payload: { type: 'NEW', topicId: row.topicId, data: row }
    });
    fixture.sdk.sendWebSocketEvent = (type: string, payload: any) => {
      if (type !== 'editMessage') return true;
      (window as any).lastPreviewEdit = payload;
      const ex = { clientId: row.ex.clientId };
      fixture.emitChatEvent({
        type: 'changeMessage',
        payload: {
          type: 'CHANGE',
          topicId: row.topicId,
          data: {
            ...row,
            isEdit: true,
            text: payload.text,
            ex: payload.linkPreview === null ? ex : row.ex
          }
        }
      });
      return true;
    };
  }, row);

  const edit = async () => {
    await sentBubble(page).dispatchEvent('contextmenu', {
      button: 2,
      clientX: 160,
      clientY: 120
    });
    await page
      .getByRole('button', { name: 'Редактировать', exact: true })
      .dispatchEvent('click');
  };
  const removePreview = page.getByRole('button', {
    name: 'Убрать предпросмотр ссылки'
  });
  const cancelEdit = page.getByRole('button', {
    name: 'Отменить редактирование'
  });
  await expect(sentBubble(page).locator('.message-link-preview')).toBeVisible();
  await edit();
  await expect(cancelEdit).toHaveCount(0);
  await removePreview.click();
  await expect(composerPreview(page)).toHaveCount(0);
  await expect(editor(page)).toHaveText(url);
  await cancelEdit.click();
  await expect(editor(page)).toHaveText('');
  await expect(sentBubble(page).locator('.message-link-preview')).toBeVisible();

  await edit();
  await removePreview.click();
  await send(page);
  await expect
    .poll(() => page.evaluate(() => (window as any).lastPreviewEdit))
    .toMatchObject({
      messageId: row.id,
      linkPreview: null
    });
  await expect(renderedLink(sentBubble(page))).toHaveText(url);
  await expect(sentBubble(page).locator('.message-link-preview')).toHaveCount(
    0
  );
});

test('вставка ссылки из HTML без видимой подписи сохраняет адрес в поле ввода и в пузыре', async ({
  page
}) => {
  await prepare(page);
  let releaseResponse!: () => void;
  const waitForResponse = new Promise<void>(
    resolve => (releaseResponse = resolve)
  );
  await page.route('**/performance-api/messages/link-preview', async route => {
    await waitForResponse;
    await route.fulfill({ json: { preview: null } });
  });
  const request = page.waitForRequest(
    '**/performance-api/messages/link-preview'
  );
  try {
    await pasteLink(
      page,
      `<a href="${url.replaceAll('&', '&amp;')}"><span>&#8203;</span></a>`,
      '\u200b'
    );
    await expect(renderedLink(editor(page))).toBeVisible();
    await expect(renderedLink(editor(page))).toHaveText(url);
    await request;
    await send(page);
    await expect(renderedLink(sentBubble(page))).toHaveText(url);
    await expect(sentBubble(page).locator('.message-link-preview')).toHaveCount(
      0
    );
  } finally {
    releaseResponse();
  }
});
