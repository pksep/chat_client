import { expect, test } from '@playwright/test';

test('пересланное аудио FILE воспроизводится в сообщении по нажатию', async ({
  page
}) => {
  test.setTimeout(60_000);
  const pcmBytes = 16_000 * 2 * 4;
  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + pcmBytes, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(pcmBytes, 40);
  let requests = 0;
  await page.route(
    url => url.pathname === '/api/media/object/cancel-file-0',
    route => {
      requests += 1;
      return route.fulfill({ contentType: 'audio/wav', body: wav });
    }
  );
  await page.goto('/e2e/fixtures/file-download-cancel.html?audio=1', {
    waitUntil: 'domcontentloaded'
  });
  await expect(page.getByText('Переслано: от Тестовый автор')).toBeVisible();
  const attachment = page.locator('[data-message-media-id="cancel-file-0"]');
  await expect(attachment.getByTestId('ChatAudioPlayer')).toBeVisible();
  expect(requests).toBe(0);
  await attachment
    .getByRole('button', { name: 'Воспроизвести запись' })
    .click();
  await expect.poll(() => requests).toBe(1);
  await expect
    .poll(() =>
      attachment
        .locator('audio')
        .evaluate(audio => (audio as HTMLAudioElement).currentTime)
    )
    .toBeGreaterThan(0);
  expect(requests).toBe(1);
});
