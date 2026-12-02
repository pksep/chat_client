import { expect, test } from '@playwright/test';
import {
  makeMessages,
  message,
  openFixture,
  openTopic
} from './fixtures/topic-performance-page';

test('баннер длинного закрепа доходит до краёв чата без горизонтальной прокрутки', async ({
  page
}, testInfo) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openFixture(page, { shell: true, pinOutsideHistory: true });
  const [pinned] = makeMessages('performance-0', 1);
  const preview = `https://example.test/${'long-message'.repeat(120)}`;
  await page.route('**/messages/topic/performance-0/pinned', route =>
    route.fulfill({ json: [{ ...pinned, text: preview, isPin: true }] })
  );
  await openTopic(page, 0);

  const banner = page.getByTestId('Pinned-Messages');
  await expect(banner).toContainText(preview);
  await expect(banner.getByTestId('Pinned-Messages-ListButton')).toBeVisible();
  await expect(banner.getByTestId('Pinned-Messages-CloseButton')).toBeVisible();
  for (const width of [1000, 800, 768, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(async () => {
      const layout = await banner.evaluate(element => {
        const chat = element.closest('.chat') as HTMLElement | null;
        const messages = chat?.querySelector('.chat__message-wrapper');
        if (!chat || !messages) return null;
        return {
          chatOverflow: chat.scrollWidth - chat.clientWidth,
          messagesOverflow: messages.scrollWidth - messages.clientWidth,
          bannerLeft: element.getBoundingClientRect().left,
          bannerRight: element.getBoundingClientRect().right,
          chatLeft: chat.getBoundingClientRect().left,
          chatRight: chat.getBoundingClientRect().right
        };
      });
      expect(layout).not.toBeNull();
      expect(layout!.chatOverflow).toBe(0);
      expect(layout!.messagesOverflow).toBe(0);
      expect(
        Math.abs(layout!.bannerLeft - layout!.chatLeft)
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(layout!.bannerRight - layout!.chatRight)
      ).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5000 });
    if (width === 1000 || width === 390)
      await page.screenshot({
        path: testInfo.outputPath(`pinned-${width}.png`)
      });
  }
});

for (const { delayMs, targetInCache } of [
  { delayMs: 0, targetInCache: true },
  { delayMs: 2200, targetInCache: true },
  { delayMs: 0, targetInCache: false }
]) {
  test(`закреплённое сообщение сохраняет позицию после начальной загрузки: задержка ${delayMs} мс, цель в кеше ${targetInCache}`, async ({
    page
  }) => {
    const state = await openFixture(page, {
      shell: true,
      count: 120,
      pinOutsideHistory: true
    });
    await openTopic(page, 1);
    await expect(message(page, 1, 119)).toBeInViewport();

    await page.evaluate(
      rows => {
        (window as any).topicPerformance.seed('performance-0', rows);
      },
      makeMessages('performance-0', 120).slice(targetInCache ? 0 : 60)
    );

    let releaseHistory!: () => void;
    const historyGate = new Promise<void>(resolve => {
      releaseHistory = resolve;
    });
    await page.route('**/messages/topic/performance-0?*', async route => {
      await historyGate;
      const limit = Number(
        new URL(route.request().url()).searchParams.get('limit')
      );
      await route.fulfill({
        json: makeMessages('performance-0', 120).slice(-limit)
      });
    });

    let releaseContext = () => {};
    if (!targetInCache) {
      const contextGate = new Promise<void>(resolve => {
        releaseContext = resolve;
      });
      await page.route(
        '**/messages/performance-0-message-0/around*',
        async route => {
          await contextGate;
          await route.fulfill({ json: makeMessages('performance-0', 30) });
        }
      );
    }

    try {
      await openTopic(page, 0);
      await expect(page.getByTestId('Pinned-Messages')).toBeVisible();
      if (delayMs) await page.waitForTimeout(delayMs);
      await page
        .getByTestId('Pinned-Messages')
        .locator('.chat__input__action__blog')
        .click();
      if (!targetInCache) {
        await expect(message(page, 0, 0)).not.toBeAttached();
        releaseContext();
      }
      await expect(message(page, 0, 0)).toBeInViewport();

      const historyResponse = page.waitForResponse(response =>
        /\/messages\/topic\/performance-0\?/.test(response.url())
      );
      releaseHistory();
      await historyResponse;
      await page.waitForTimeout(1000);

      await expect(message(page, 0, 0)).toBeInViewport();
      if (!targetInCache) {
        await expect(message(page, 0, 29)).toBeAttached();
        await page.waitForTimeout(300);
        await expect(message(page, 0, 0)).toBeInViewport();
      }
      expect(state.errors).toEqual([]);
    } finally {
      releaseHistory();
      releaseContext();
    }
  });
}
