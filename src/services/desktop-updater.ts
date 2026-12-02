import { shallowRef } from 'vue';
import {
  describeDesktopUpdateFailure,
  DESKTOP_UPDATE_MESSAGES
} from './desktop-update-messages';

export type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

export interface DesktopUpdateResource {
  version: string;
  body?: string;
  download: (onEvent: (event: DownloadEvent) => void) => Promise<void>;
  install: () => Promise<void>;
  close: () => Promise<void>;
}

type DesktopPreparationStep = 'drafts' | 'permissions' | 'recovery' | 'prepare';
type DesktopHandoffStep = 'install' | 'restart';
export type DesktopUpdateStage =
  | 'check'
  | 'download'
  | 'verify'
  | DesktopPreparationStep
  | DesktopHandoffStep;

export interface DesktopUpdateAttempt {
  traceId?: string;
  targetVersion: string;
  elapsedMs: number;
}

export interface DesktopUpdateDependencies {
  check: () => Promise<DesktopUpdateResource | null>;
  blockingReason: () => string;
  prepareToInstall: (
    runStep: (
      stage: DesktopPreparationStep,
      operation: () => Promise<unknown>
    ) => Promise<void>
  ) => Promise<void>;
  relaunch: () => Promise<void>;
  createTraceId?: () => string;
  onBlocked?: (
    reason: string,
    attempt: DesktopUpdateAttempt
  ) => void | Promise<void>;
  beforeHandoff?: (
    stage: DesktopHandoffStep,
    attempt: DesktopUpdateAttempt
  ) => Promise<void>;
  onFailure?: (
    stage: DesktopUpdateStage,
    error: unknown,
    attempt: DesktopUpdateAttempt & {
      reason: string;
      receivedBytes?: number;
      expectedBytes?: number;
    }
  ) => void | Promise<void>;
}

export interface DesktopUpdateState {
  phase: DesktopUpdatePhase;
  version: string;
  notes: string;
  progress: number | null;
  error: string;
}

// Один ресурс обновления на приложение: повторные клики не запускают второй запрос.
export function createDesktopUpdater(deps: DesktopUpdateDependencies) {
  const state = shallowRef<DesktopUpdateState>({
    phase: 'idle',
    version: '',
    notes: '',
    progress: null,
    error: ''
  });
  let update: DesktopUpdateResource | null = null;
  let downloaded = false;
  let installed = false;
  let pending: Promise<void> | null = null;
  let traceId: string | undefined;
  let startedAt = 0;
  const attempt = (): DesktopUpdateAttempt => ({
    traceId,
    targetVersion: state.value.version,
    elapsedMs: Math.max(0, Date.now() - startedAt)
  });
  const patch = (value: Partial<DesktopUpdateState>) => {
    state.value = { ...state.value, ...value };
  };
  const failureMessage = async (
    stage: DesktopUpdateStage,
    error: unknown,
    transfer?: { receivedBytes: number; expectedBytes?: number }
  ) => {
    const failure = describeDesktopUpdateFailure(stage, error);
    await deps.onFailure?.(stage, error, {
      ...attempt(),
      ...transfer,
      reason: failure.reason
    });
    return failure.message;
  };
  const release = async () => {
    const previous = update;
    update = null;
    downloaded = false;
    installed = false;
    if (previous) await previous.close().catch(() => undefined);
  };

  const findUpdate = async () => {
    patch({ phase: 'checking', error: '', progress: null });
    try {
      const next = await deps.check();
      // Старый ответ CDN не отменяет уже найденный релиз в работающем приложении.
      if (!next && state.value.version) {
        patch({
          phase: update ? 'available' : 'error',
          error: update ? '' : DESKTOP_UPDATE_MESSAGES.temporarilyUnavailable
        });
        return;
      }
      await release();
      update = next;
      patch({
        phase: next ? 'available' : 'latest',
        version: next?.version ?? '',
        notes: next?.body ?? ''
      });
    } catch (error) {
      const message = await failureMessage('check', error);
      patch({
        phase: 'error',
        error: message
      });
    }
  };

  const run = (operation: () => Promise<void>) => {
    if (pending) return pending;
    traceId = deps.createTraceId?.();
    startedAt = Date.now();
    pending = operation().finally(() => {
      pending = null;
    });
    return pending;
  };

  const download = async () => {
    if (!update) return;
    let total = 0;
    let received = 0;
    let finished = false;
    patch({ phase: 'downloading', progress: null, error: '' });
    try {
      await update.download(event => {
        if (event.event === 'Started') total = event.data.contentLength ?? 0;
        if (event.event === 'Progress') received += event.data.chunkLength;
        if (event.event === 'Finished') finished = true;
        // Finished означает конец передачи; доверять пакету можно лишь после
        // успешного возврата download(), когда нативный плагин проверил подпись.
        patch({
          progress:
            total > 0
              ? Math.min(99, Math.floor((received / total) * 100))
              : null
        });
      });
      downloaded = true;
      patch({ phase: 'downloaded', progress: null });
    } catch (error) {
      const message = await failureMessage(
        finished ? 'verify' : 'download',
        error,
        {
          receivedBytes: received,
          expectedBytes: total || undefined
        }
      );
      await release();
      patch({
        phase: 'error',
        progress: null,
        error: message
      });
    }
  };

  const check = (): Promise<void> => {
    if (downloaded || state.value.phase === 'installing') {
      return pending ?? Promise.resolve();
    }
    return run(async () => {
      await findUpdate();
      if (update && state.value.phase === 'available') await download();
    });
  };

  const install = async () => {
    const blocked = deps.blockingReason();
    if (blocked) {
      await deps.onBlocked?.(blocked, attempt());
      patch({ error: blocked });
      return;
    }
    patch({ phase: 'installing', error: '' });
    let stage: DesktopUpdateStage = 'prepare';
    try {
      await deps.prepareToInstall(async (step, operation) => {
        stage = step;
        await operation();
      });
      if (!installed) {
        stage = 'install';
        await deps.beforeHandoff?.(stage, attempt());
      }
      // Пока сохранялись черновики, мог начаться звонок или загрузка.
      const blockedAfterSave = deps.blockingReason();
      if (blockedAfterSave) {
        await deps.onBlocked?.(blockedAfterSave, attempt());
        patch({ phase: 'downloaded', error: blockedAfterSave });
        return;
      }
      if (!installed) {
        await update!.install();
        installed = true;
      }
      // Windows сам завершает приложение и запускает установщик.
      stage = 'restart';
      await deps.beforeHandoff?.(stage, attempt());
      await deps.relaunch();
    } catch (error) {
      const message = await failureMessage(stage, error);
      patch({
        phase: 'downloaded',
        error: message
      });
    }
  };

  // Клик до готовности пакета только повторяет подготовку: он не даёт согласия
  // на установку после завершения фоновой загрузки.
  const act = () => {
    if (!downloaded || !update) return check();
    return run(install);
  };

  return { state, check, act };
}
