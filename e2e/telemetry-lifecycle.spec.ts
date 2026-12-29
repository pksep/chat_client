import { expect, test, type Page } from '@playwright/test';

type Scenario =
  | { event: 'beforeunload' | 'pagehide'; large: boolean }
  | { retry: 'unload' | 'regular' };

type Batch = { keepalive: boolean; bytes: number; names: string[] };

const captureBatches = async (
  page: Page,
  scenario: Scenario
): Promise<Batch[]> => {
  await page.route('**/__telemetry-lifecycle', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div id="app"></div>'
    })
  );
  await page.goto('/__telemetry-lifecycle');

  return page.evaluate(async (input): Promise<Batch[]> => {
    document.cookie = 'authToken=lifecycle-test;path=/';
    const { setConfig, telemetry } = await import(
      '/e2e/fixtures/telemetry-storage-harness.ts'
    );
    const api = `${location.origin}/telemetry-test-api`;

    setConfig({ CHAT_API_DOMAIN: api });

    const batches: Batch[] = [];
    const originalFetch = window.fetch;

    window.fetch = async (url, init): Promise<Response> => {
      if (url !== `${api}/telemetry/events` || typeof init?.body !== 'string') {
        return originalFetch(url, init);
      }

      const data: { events: { name: string }[] } = JSON.parse(init.body);
      const bytes = new TextEncoder().encode(init.body).byteLength;

      batches.push({
        keepalive: init.keepalive === true,
        bytes,
        names: data.events.map(item => item.name)
      });

      const tooLarge = 'retry' in input && bytes > 32 * 1024;

      return new Response(null, { status: tooLarge ? 413 : 204 });
    };

    try {
      telemetry.recordTelemetryEvent({ category: 'chat', name: 'regular' });
      await telemetry.flushTelemetryEvents();

      if ('retry' in input) {
        batches.length = 0;
        for (let i = 1; i <= 4; i++) {
          telemetry.recordTelemetryEvent({
            category: 'chat',
            name: `event-${i}`,
            payload: { lines: Array(14).fill('я'.repeat(650)) }
          });
        }

        await telemetry.flushTelemetryEvents(
          input.retry === 'unload' ? 'unload' : undefined
        );
        // Доставляем остаток и проверяем, что пустая очередь ничего не отправит.
        for (let i = 0; i < 4; i++) await telemetry.flushTelemetryEvents();
      } else {
        telemetry.recordTelemetryEvent({
          category: 'chat',
          name: 'final',
          payload: input.large ? { lines: Array(27).fill('я'.repeat(650)) } : {}
        });
        window.dispatchEvent(new Event(input.event));
        window.dispatchEvent(new Event('pagehide'));
      }

      return batches;
    } finally {
      window.fetch = originalFetch;
    }
  }, scenario);
};

for (const [event, large] of [
  ['beforeunload', false],
  ['pagehide', false],
  ['pagehide', true]
] as const) {
  const expectation = large
    ? 'пакет больше 32 КиБ отправляется обычным запросом'
    : 'для небольшого пакета используется keepalive';

  test(`при ${event} ${expectation}`, async ({ page }): Promise<void> => {
    const requests = await captureBatches(page, { event, large });

    expect(requests).toHaveLength(2);
    expect(requests[0].keepalive).toBe(false);
    expect(requests[0].names).toContain('regular');
    expect(requests[1].names).toContain('final');
    expect(requests[1].names).not.toContain('regular');
    expect(requests[1].bytes > 32 * 1024).toBe(large);
    expect(requests[1].keepalive).toBe(!large);
  });
}

for (const retry of ['unload', 'regular'] as const) {
  const mode =
    retry === 'unload' ? 'при закрытии страницы' : 'при обычной отправке';

  test(`после двух ответов 413 ${mode} учитывается размер повтора`, async ({
    page
  }): Promise<void> => {
    const batches = await captureBatches(page, { retry });

    expect(batches.map(batch => batch.names.length)).toEqual([
      4, 2, 1, 1, 1, 1
    ]);
    expect(batches.slice(0, 2).every(item => item.bytes > 32 * 1024)).toBe(
      true
    );
    expect(batches[2].bytes).toBeLessThanOrEqual(32 * 1024);
    expect(batches.slice(2).flatMap(item => item.names)).toEqual([
      'event-1',
      'event-2',
      'event-3',
      'event-4'
    ]);
    expect(batches.map(item => item.keepalive)).toEqual([
      false,
      false,
      retry === 'unload',
      false,
      false,
      false
    ]);
  });
}
