import assert from 'node:assert/strict';
import { mock } from 'bun:test';

export async function setupAiAccess(): Promise<void> {
  await import('vue');

  Object.defineProperty(globalThis, 'document', {
    value: {
      documentElement: { dataset: {} },
      addEventListener(): void {},
      removeEventListener(): void {}
    },
    configurable: true
  });

  mock.module('../src/services/useConfig', () => ({
    getConfig: () => ({
      CHAT_API_DOMAIN: 'https://chat.test/api',
      CHAT_MASTRA_URL: 'http://127.0.0.1:4111'
    })
  }));
}

export const aiAccess = {
  authedUser: { value: { id: 'local-test-user' } },
  fetchWithAuthRedirect: async (target: string): Promise<Response> => {
    assert.equal(target, 'https://chat.test/api/users/me/access');

    return Response.json({
      userId: 'local-test-user',
      effective: { client: true, ai: true }
    });
  }
};
