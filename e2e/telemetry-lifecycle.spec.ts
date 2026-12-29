import { expect, test } from '@playwright/test';

for (const [event, large] of [
  ['beforeunload', false],
  ['pagehide', false],
  ['pagehide', true]
] as const) {
  const expectation = large
    ? 'пакет больше 32 КиБ отправляется обычным запросом'
    : 'для небольшого пакета используется keepalive';

  test(`при ${event} ${expectation}`, async ({ page }) => {
    await page.route('**/__telemetry-lifecycle', route =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><div id="app"></div>'
      })
    );
    await page.goto('/__telemetry-lifecycle');

    const requests = await page.evaluate(
      async ({ name, large }) => {
        document.cookie = 'authToken=lifecycle-test;path=/';
        const { setConfig, telemetry } = await import(
          '/e2e/fixtures/telemetry-storage-harness.ts'
        );
        const api = `${location.origin}/telemetry-test-api`;

        setConfig({ CHAT_API_DOMAIN: api });

        const batches: {
          keepalive: boolean;
          bytes: number;
          names: string[];
        }[] = [];
        const originalFetch = window.fetch;

        window.fetch = async (input, init): Promise<Response> => {
          if (
            input !== `${api}/telemetry/events` ||
            typeof init?.body !== 'string'
          ) {
            return originalFetch(input, init);
          }

          const data: { events: { name: string }[] } = JSON.parse(init.body);

          batches.push({
            keepalive: init.keepalive === true,
            bytes: new TextEncoder().encode(init.body).byteLength,
            names: data.events.map(item => item.name)
          });

          return new Response(null, { status: 204 });
        };

        try {
          telemetry.recordTelemetryEvent({ category: 'chat', name: 'regular' });
          await telemetry.flushTelemetryEvents();
          telemetry.recordTelemetryEvent({
            category: 'chat',
            name: 'final',
            payload: large ? { lines: Array(27).fill('я'.repeat(650)) } : {}
          });
          window.dispatchEvent(new Event(name));
          window.dispatchEvent(new Event('pagehide'));

          return batches;
        } finally {
          window.fetch = originalFetch;
        }
      },
      { name: event, large }
    );

    expect(requests).toHaveLength(2);
    expect(requests[0].keepalive).toBe(false);
    expect(requests[0].names).toContain('regular');
    expect(requests[1].names).toContain('final');
    expect(requests[1].names).not.toContain('regular');
    expect(requests[1].bytes > 32 * 1024).toBe(large);
    expect(requests[1].keepalive).toBe(!large);
  });
}
