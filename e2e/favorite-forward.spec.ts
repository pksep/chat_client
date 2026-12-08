import { expect, test } from '@playwright/test';
import {
  makeMessages,
  openFixture,
  openTopic
} from './fixtures/topic-performance-page';

const testImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

const cases = [
  {
    title: 'показывает фото и тексты после нажатия «Отправить»',
    offline: false
  },
  {
    title: 'сохраняет пересылку без связи и отправляет после подключения',
    offline: true
  },
  {
    title: 'повторяет неподтверждённую пересылку сразу после смены сокета',
    offline: false,
    reconnect: true
  },
  {
    title: 'показывает комментарий после пересланных сообщений',
    offline: false,
    comment: 'Комментарий к пересылке'
  }
];

test('получатель видит копии по порядку, даже если между ними пришло обычное сообщение', async ({
  page
}) => {
  await openFixture(page, { count: 0 });
  await openTopic(page, 0);
  await expect(page.locator('.chat__input .ProseMirror')).toBeVisible();

  const topicId = 'performance-0';
  const orders = [2, null, 0, 3, 1];
  const incoming = makeMessages(topicId, orders.length).map(
    (message, index) => {
      const order = orders[index];
      return {
        ...message,
        id: `recipient-${order ?? 'regular'}`,
        status: 'DELIVERED',
        ex:
          order === null
            ? {}
            : {
                clientId: `sender-copy-${order}`,
                forwardBatchId: 'sender-forward-batch',
                forwardBatchOrder: order
              }
      };
    }
  );

  await page.evaluate(
    ({ topicId, incoming }) => {
      const app = (window as any).topicPerformance;
      for (const data of incoming) {
        app.emitChatEvent({
          type: 'changeMessage',
          payload: { type: 'NEW', topicId, data }
        });
      }
    },
    { topicId, incoming }
  );

  const rows = page.locator('[data-message-id^="recipient-"]');
  await expect
    .poll(() =>
      rows.evaluateAll(items =>
        items.map(item => item.getAttribute('data-message-id'))
      )
    )
    .toEqual([
      'recipient-0',
      'recipient-regular',
      'recipient-1',
      'recipient-2',
      'recipient-3'
    ]);
});

for (const { title, offline, reconnect, comment } of cases) {
  test(title, async ({ page }) => {
    await openFixture(page, { count: 0 });
    await openTopic(page, 0);
    await expect(page.locator('.chat__input .ProseMirror')).toBeVisible();

    const sourceTopic = 'performance-0';
    const favoriteTopic = 'performance-favorite';
    const originals = makeMessages(sourceTopic, 4);
    const caption = 'Подпись к фото';
    Object.assign(originals[0], {
      text: caption,
      media: [
        {
          id: 'source-image',
          type: 'IMAGE',
          path: testImage,
          originName: 'example.png',
          size: 100
        }
      ]
    });

    await page.evaluate(
      async ({ sourceTopic, favoriteTopic, originals, offline }) => {
        const app = (window as any).topicPerformance;
        const network = await import(
          /* @vite-ignore */ '/e2e/fixtures/network-harness.ts'
        );
        const connection = network.controlConnection();
        let socketId = 'first-socket';
        app.sdk.getConnectedSocketId = () =>
          app.sdk.isConnected() ? socketId : undefined;
        app.reconnectForwardSocket = async () => {
          connection.loseConnection();
          await network.nextTick();
          socketId = 'second-socket';
          return app.sdk.connect();
        };
        if (offline) {
          const { connect, reconnectIfNeeded } = app.sdk;
          app.sdk.connect = async () => {};
          app.sdk.reconnectIfNeeded = () => {};
          app.restoreForwardConnection = () => {
            app.sdk.connect = connect;
            app.sdk.reconnectIfNeeded = reconnectIfNeeded;
            return app.sdk.connect();
          };
          connection.loseConnection();
        }
        app.forwardRequests = [];
        app.sdk.sendWebSocketEvent = (event: string, payload: any) => {
          if (event === 'sendMessage') app.forwardRequests.push(payload);
          return true;
        };
        app.setTopics([
          ...app.topics,
          {
            id: favoriteTopic,
            type: 'GROUP',
            name: 'Избранное',
            group: {
              title: 'Избранное',
              description: 'sep-chat:favorite-messages:v1'
            },
            members: [{ id: 'performance-user' }]
          }
        ]);
        app.seed(sourceTopic, originals);
        for (const message of originals)
          app.selection.toggleSelectedMessage(sourceTopic, message);
      },
      { sourceTopic, favoriteTopic, originals, offline }
    );

    await page.getByRole('button', { name: 'Переслать', exact: true }).click();
    await page
      .locator('.message-forward-modal:visible')
      .getByText('Избранное', { exact: true })
      .click();

    const localCopies = () =>
      page.evaluate(
        topicId =>
          (window as any).topicPerformance.messages
            .getFullMessagesByTopicId(topicId)
            .map((message: any) => ({
              id: message.id,
              text: message.text,
              media: message.media?.length,
              status: message.status
            })),
        favoriteTopic
      );
    const requests = () =>
      page.evaluate(() =>
        (window as any).topicPerformance.forwardRequests.map(
          (payload: any) => ({
            topicId: payload.topicId,
            text: payload.text,
            medias: payload.medias,
            forwardMessageId: payload.forwardMessageId,
            ex: JSON.parse(payload.ex)
          })
        )
      );
    const forwardDraft = page.getByRole('heading', { name: /^Переслать 4\b/ });
    await expect(forwardDraft).toBeVisible();
    expect(await localCopies()).toEqual([]);
    expect(await requests()).toEqual([]);

    if (comment) {
      await page.locator('.chat__input .ProseMirror').fill(comment);
    }
    await page.locator('.chat__input .toolbar-button.right:visible').click();

    const expectedTexts = originals.map(message => message.text);
    if (comment) expectedTexts.push(comment);
    await expect
      .poll(async () => (await localCopies()).length, { timeout: 1000 })
      .toBe(expectedTexts.length);
    const pending = await localCopies();
    // Сервер ещё не прислал ни одного подтверждения отправки.
    expect(
      pending.map((message: any) => message.text.replace(/<[^>]+>/g, ''))
    ).toEqual(expectedTexts);
    expect(pending.map((message: any) => message.media)).toEqual([
      1,
      0,
      0,
      0,
      ...(comment ? [0] : [])
    ]);
    expect(pending.every((message: any) => message.status === 'WAIT')).toBe(
      true
    );
    await expect(forwardDraft).toHaveCount(0);
    for (const [index, text] of expectedTexts.entries()) {
      await expect(
        page.locator(`[data-message-id="${pending[index].id}"]`)
      ).toContainText(text);
    }
    const forwardedPhoto = page.locator(
      `[data-message-id="${pending[0].id}"] .message-content__media img`
    );
    await expect(forwardedPhoto).toBeVisible();
    await expect(forwardedPhoto).toHaveJSProperty('naturalWidth', 1);

    if (offline) {
      expect(await requests()).toEqual([]);
      await page.evaluate(() =>
        (window as any).topicPerformance.restoreForwardConnection()
      );
    }
    await expect
      .poll(async () => (await requests()).length)
      .toBe(expectedTexts.length);
    const sent = await requests();
    if (reconnect) {
      await page.evaluate(() =>
        (window as any).topicPerformance.reconnectForwardSocket()
      );
      await expect
        .poll(async () => (await requests()).slice(sent.length), {
          timeout: 2000
        })
        .toEqual(sent);
    }
    const copies = sent.slice(0, originals.length);
    expect(copies.map((item: any) => item.forwardMessageId)).toEqual(
      originals.map(message => message.id)
    );
    expect(
      copies.every(
        (item: any) =>
          item.topicId === favoriteTopic &&
          item.text === '' &&
          !item.medias &&
          !item.ex.pendingForwardSourceMessageId
      )
    ).toBe(true);
    expect(sent.map((item: any) => item.ex.forwardBatchOrder)).toEqual(
      expectedTexts.map((_, index) => index)
    );
    expect(sent.map((item: any) => item.ex.clientId)).toEqual(
      pending.map((item: any) => item.id)
    );
    if (comment) {
      expect(sent.at(-1)?.text).toContain(comment);
      expect(sent.at(-1)?.forwardMessageId).toBeUndefined();
    }

    await page.evaluate(
      ({ favoriteTopic, sent, originals, comment }) => {
        const app = (window as any).topicPerformance;
        const confirmed = comment
          ? [...originals, { ...originals[1], text: comment }]
          : originals;
        for (let index = confirmed.length - 1; index >= 0; index--) {
          app.emitChatEvent({
            type: 'changeMessage',
            payload: {
              type: 'NEW',
              topicId: favoriteTopic,
              data: {
                ...confirmed[index],
                id: `confirmed-${index}`,
                topicId: favoriteTopic,
                senderUserId: 'performance-user',
                status: 'DELIVERED',
                createdAt: new Date().toISOString(),
                ex: JSON.stringify(sent[index].ex)
              }
            }
          });
        }
      },
      { favoriteTopic, sent, originals, comment }
    );
    await expect
      .poll(async () => (await localCopies()).map((message: any) => message.id))
      .toEqual(expectedTexts.map((_, index) => `confirmed-${index}`));
    expect(await requests()).toEqual(reconnect ? [...sent, ...sent] : sent);
  });
}
