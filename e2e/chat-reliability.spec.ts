import { expect, test } from '@playwright/test';
import { openFixture, openTopic } from './fixtures/topic-performance-page';

test('время остаётся рядом с последней строкой текста при свободном месте', async ({
  page
}) => {
  await openFixture(page, { count: 2 });
  await openTopic(page, 0);
  const rows = [
    { id: 'time-short', text: '<p>Короткий ответ</p>' },
    {
      id: 'time-long',
      text: '<p>Первая строка длинного ответа.</p><p>Готово</p>'
    }
  ];
  await page.evaluate(rows => {
    const fixture = (window as any).topicPerformance;
    for (const row of rows) {
      fixture.emitChatEvent({
        type: 'newMessage',
        payload: {
          ...row,
          topicId: fixture.topics[0].id,
          type: 'TEXT',
          senderUserId: 'peer-0',
          senderUser: { id: 'peer-0', name: 'Собеседник' },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          status: 'DELIVERED',
          media: [],
          reactions: [],
          messageRead: [],
          isReadByMe: true
        }
      });
    }
  }, rows);

  for (const { id } of rows) {
    const row = page.locator(`[data-message-id="${id}"]`);
    await expect(row.locator('.message-time--flow')).toBeVisible();
    const layout = await row.evaluate(element => {
      const lastLine = element.querySelector(
        '.message-content__html p:last-child'
      )!;
      const time = element.querySelector('[data-testid$="-TimeText"]')!;
      const range = document.createRange();
      range.selectNodeContents(lastLine);
      const textRect = Array.from(range.getClientRects()).at(-1)!;
      const timeRect = time.getBoundingClientRect();
      return {
        gap: timeRect.left - textRect.right,
        centerDelta: Math.abs(
          (timeRect.bottom + timeRect.top - textRect.bottom - textRect.top) / 2
        )
      };
    });
    expect(layout.gap).toBeGreaterThanOrEqual(4);
    expect(layout.centerDelta).toBeLessThan(5);
  }
});

test('новое socket-сообщение в открытой истории добавляется без следующей прокрутки', async ({
  page
}) => {
  const { errors } = await openFixture(page, { count: 80 });
  await openTopic(page, 0);

  const scroller = page.locator('.chat__message-wrapper');
  await expect(
    page.locator('[data-message-id="performance-0-message-79"]')
  ).toBeVisible();

  await scroller.evaluate(element => {
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -500 }));
    element.scrollTop -= 500;
    element.dispatchEvent(new Event('scroll'));
  });

  const messageId = await page.evaluate(() => {
    const fixture = (window as any).topicPerformance;
    const topicId = fixture.topics[0].id;
    const messageId = `${topicId}-socket-arrived`;

    fixture.emitChatEvent({
      type: 'newMessage',
      payload: {
        id: messageId,
        topicId,
        text: 'Сообщение из socket',
        type: 'TEXT',
        senderUserId: 'peer-0',
        senderUser: { id: 'peer-0', name: 'Собеседник 0' },
        createdAt: '2026-10-06T10:00:00.000Z',
        updatedAt: '2026-10-06T10:00:00.000Z',
        status: 'DELIVERED',
        media: [],
        reactions: [],
        messageRead: [],
        isReadByMe: false
      }
    });

    return messageId;
  });

  await expect(page.locator(`[data-message-id="${messageId}"]`)).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { getBufferedIncomingMessagesCountForTopic } = await import(
          /* @vite-ignore */ '/src/services/useChat.ts'
        );
        return getBufferedIncomingMessagesCountForTopic('performance-0');
      })
    )
    .toBe(0);
  expect(errors).toEqual([]);
});

test('реакция на видимое собственное сообщение очищается без прокрутки', async ({
  page
}) => {
  const { errors } = await openFixture(page, { count: 5 });
  await openTopic(page, 0);

  const wasCleared = await page.evaluate(async () => {
    const fixture = (window as any).topicPerformance;
    const topicId = fixture.topics[0].id;
    const message = fixture.appendOwnMessage(topicId);

    fixture.setMessageVisibility(topicId, false);
    fixture.emitChatEvent({
      type: 'reactionUpdated',
      payload: {
        action: 'added',
        topicId,
        messageId: message.id,
        messageSenderUserId: 'performance-user',
        reactionSenderUserId: 'peer-0',
        reaction: {
          id: 'reaction-from-peer',
          senderUserId: 'peer-0',
          text: '❤️'
        }
      }
    });
    fixture.setMessageVisibility(topicId, true);

    const { getSelectedTopic } = await import(
      /* @vite-ignore */ '/src/composables/useTopics.ts'
    );
    return new Promise<boolean>(resolve => {
      window.setTimeout(
        () => resolve(!getSelectedTopic(topicId)?.hasUnreadReaction),
        80
      );
    });
  });

  expect(wasCleared).toBe(true);
  expect(errors).toEqual([]);
});

for (const runtime of ['браузер', 'Tauri']) {
  test(`сердечко исчезает после возврата фокуса (${runtime})`, async ({
    page
  }) => {
    await page.addInitScript(() => {
      let active = false;
      Object.defineProperty(document, 'hasFocus', { value: () => active });
      Object.defineProperty(document, 'visibilityState', {
        get: () => (active ? 'visible' : 'hidden')
      });
      window.addEventListener('focus', () => {
        active = true;
      });
    });
    const { errors } = await openFixture(page, { count: 5 });
    await openTopic(page, 0);
    await expect(
      page.locator('[data-message-id="performance-0-message-4"]')
    ).toBeInViewport();

    const messageId = await page.evaluate(() => {
      const fixture = (window as any).topicPerformance;
      fixture.reactionSeenRequests = [];
      const send = fixture.sdk.sendWebSocketEvent.bind(fixture.sdk);
      fixture.sdk.sendWebSocketEvent = (
        type: string,
        payload: { topicId: string }
      ) => {
        if (type !== 'markReactionSeen') return send(type, payload);
        fixture.reactionSeenRequests.push(payload.topicId);
        return true;
      };
      const topicId = fixture.topics[0].id;
      const message = fixture.appendOwnMessage(topicId);
      fixture.emitChatEvent({
        type: 'reactionUpdated',
        payload: {
          action: 'added',
          topicId,
          messageId: message.id,
          messageSenderUserId: 'performance-user',
          reactionSenderUserId: 'peer-0',
          reaction: {
            id: 'reaction-before-focus',
            senderUserId: 'peer-0',
            text: '❤️'
          }
        }
      });
      return message.id;
    });
    await expect(
      page.locator(`[data-message-id="${messageId}"]`)
    ).toBeInViewport();
    const hasUnreadReaction = () =>
      page.evaluate(
        () =>
          (window as any).topicPerformance.getSelectedTopic('performance-0')
            .hasUnreadReaction
      );
    // Даём первоначальной проверке после отрисовки завершиться в фоновом окне.
    await page.waitForTimeout(500);
    expect(await hasUnreadReaction()).toBe(true);
    await page.evaluate(tauri => {
      if (tauri) {
        const win = window as any;
        win.isTauri = true;
        win.__TAURI_INTERNALS__ = {
          invoke: async (method: string) =>
            method === 'desktop_window_state'
              ? {
                  label: 'main',
                  focused: true,
                  visible: true,
                  minimized: false
                }
              : undefined
        };
      }
      window.dispatchEvent(new Event('focus'));
    }, runtime === 'Tauri');

    if (runtime === 'Tauri') {
      await page.evaluate(
        () =>
          new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
      expect(await hasUnreadReaction()).toBe(true);
      await page.evaluate(async () => {
        const { syncTauriWindowState } = await import(
          /* @vite-ignore */ '/src/services/useAppVisibility.ts'
        );
        await syncTauriWindowState();
      });
    }
    await expect.poll(hasUnreadReaction).toBe(false);
    expect(
      await page.evaluate(
        () => (window as any).topicPerformance.reactionSeenRequests
      )
    ).toEqual(['performance-0']);
    expect(errors).toEqual([]);
  });
}
