import { expect, test, type Locator, type Page } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';

const photo = (name: string, color: string) => ({
  name,
  mimeType: 'image/svg+xml',
  buffer: Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="${color}"/></svg>`
  )
});

const fixtures = async (page: Page) => {
  const buffer = Buffer.from(
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 80;
      const drawing = canvas.getContext('2d')!;
      const stream = canvas.captureStream(12);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = ({ data }) => chunks.push(data);
      const stopped = new Promise<void>(resolve => {
        recorder.onstop = () => resolve();
      });
      recorder.start();
      for (let frame = 0; frame < 5; frame++) {
        drawing.fillStyle = frame % 2 ? 'navy' : 'coral';
        drawing.fillRect(0, 0, canvas.width, canvas.height);
        await new Promise(resolve => setTimeout(resolve, 90));
      }
      recorder.stop();
      await stopped;
      stream.getTracks().forEach(track => track.stop());
      return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    })
  );
  return [
    photo('первое.svg', 'coral'),
    { name: 'видео.webm', mimeType: 'video/webm', buffer },
    photo('третье.svg', 'navy')
  ];
};

const selectMedia = async (
  page: Page,
  files: Awaited<ReturnType<typeof fixtures>>,
  composer: Locator = page.locator('.chat__input')
) => {
  await composer.locator('.attach-file-button:visible').click();
  const picker = page.waitForEvent('filechooser');
  await composer
    .locator('.attach-file-popover .popover-yui-kit__content:visible')
    .getByText('Фото или видео', { exact: true })
    .click();
  await (await picker).setFiles(files);
};

const swipe = async (
  page: Page,
  viewer: Locator,
  direction: 'left' | 'right'
) => {
  const box = (await viewer.locator('.slider-modal__item').boundingBox())!;
  const devtools = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  const start = direction === 'left' ? 0.8 : 0.2;
  const delta = direction === 'left' ? -0.6 : 0.6;
  try {
    await devtools.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + start * box.width, y }]
    });
    for (let step = 1; step <= 6; step++) {
      await devtools.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: box.x + (start + (step * delta) / 6) * box.width, y }
        ]
      });
    }
    await devtools.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: []
    });
  } finally {
    await devtools.detach();
  }
};

test('выбранное видео открывается между фотографиями в предпросмотре', async ({
  page
}) => {
  await openFixture(page, { shell: true });
  await openTopic(page, 0);
  await selectMedia(page, await fixtures(page));

  const draft = page.locator('dialog.attach-modal-container[open]');
  const photos = draft.getByRole('button', { name: 'Увеличить фото' });
  const video = draft.getByRole('button', { name: 'Открыть видео' });
  const source = await video.getAttribute('src');
  const firstSource = await photos.first().getAttribute('src');
  const lastSource = await photos.last().getAttribute('src');
  await video.click();

  const viewer = page.locator('dialog[open]:has(.slider-modal__content)');
  await expect(viewer.locator('video.slider-modal__video')).toHaveAttribute(
    'src',
    source!
  );
  const mobile = test.info().project.name.includes('mobile');
  const directions = viewer.locator(
    '.slider-modal__nav-block > .slider-modal__side-button'
  );
  const previous = () =>
    mobile ? swipe(page, viewer, 'right') : directions.first().click();
  const next = () =>
    mobile ? swipe(page, viewer, 'left') : directions.last().click();
  await previous();
  await expect(viewer.locator('img.slider-modal__image')).toHaveAttribute(
    'src',
    firstSource!
  );
  await next();
  await expect(viewer.locator('video.slider-modal__video')).toHaveAttribute(
    'src',
    source!
  );
  await next();
  await expect(viewer.locator('img.slider-modal__image')).toHaveAttribute(
    'src',
    lastSource!
  );
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(draft).toBeVisible();
  await expect(photos).toHaveCount(2);
});

test('одно фото тоже открывается в просмотрщике с клавиатуры', async ({
  page
}) => {
  await openFixture(page, { shell: true });
  await openTopic(page, 0);
  await selectMedia(page, [photo('одиночное.svg', 'coral')]);
  const thumbnail = page.getByRole('button', { name: 'Увеличить фото' });
  await thumbnail.focus();
  await page.keyboard.press('Enter');
  const viewer = page.locator('dialog[open]:has(.slider-modal__content)');
  await expect(viewer.locator('img.slider-modal__image')).toBeVisible();
  await expect(viewer.locator('.slider-modal__bottom-slider')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const draft = page.locator('dialog.attach-modal-container[open]');
  await selectMedia(page, [photo('добавленное.svg', 'navy')], draft);
  await expect(
    draft.getByRole('button', { name: 'Увеличить фото' })
  ).toHaveCount(2);
});
