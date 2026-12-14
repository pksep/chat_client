import { expect, test } from 'bun:test';
import { socketCloseDiagnostics } from '../src/services/useChatSDK/close-diagnostics';

test('only exports close code and clean flag, including unclean resets', () => {
  expect(
    socketCloseDiagnostics({
      context: { code: 1006, wasClean: false, reason: 'private' }
    })
  ).toEqual({ closeCode: 1006, wasClean: false });
  expect(
    socketCloseDiagnostics({ context: { code: 1000, wasClean: true } })
  ).toEqual({ closeCode: 1000, wasClean: true });
  for (const detail of [
    null,
    new Error('private'),
    { context: { code: 0 } },
    { context: { code: '1006' } }
  ]) {
    expect(socketCloseDiagnostics(detail)).toEqual({});
  }
});
