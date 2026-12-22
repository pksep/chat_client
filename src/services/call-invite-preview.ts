export type CallInviteFailure = 'ended' | 'invalid' | 'unavailable';

export class CallInvitePreviewError extends Error {
  constructor(readonly reason: CallInviteFailure) {
    super(reason);
  }
}
