import { getVersion } from '@tauri-apps/api/app';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { computed, nextTick, ref } from 'vue';
import { desktopBrowserPlatform } from '../utils/desktop-app-downloads';
import {
  createDesktopUpdater,
  type DesktopUpdateAttempt
} from './desktop-updater';
import {
  desktopUpdateOsErrorCode,
  DESKTOP_UPDATE_MESSAGES
} from './desktop-update-messages';
import { settleDesktopUpdateStorage } from './desktop-storage-settle';
import { flushDesktopPermissionPreferences } from './desktop-permission-preferences';
import { hasActiveWebUpdateOperations } from './web-update-activity';
import {
  createTelemetryTraceId,
  flushTelemetryEvents,
  getTelemetryErrorPayload,
  recordTelemetryEvent,
  type TelemetryLevel
} from './useTelemetry';
import {
  activeCallTopicId,
  isAnyCallDialing,
  isAnyCallIncoming,
  isAnyCallModalVisible,
  isCallActive
} from './useCallState';

export const desktopAppVersion = ref('');
export const desktopInstallBlockers = new Set<() => string>();
export const desktopBeforeInstall = new Set<() => void | Promise<void>>();
export const hasDesktopAttachmentPreviews = () =>
  Boolean(
    document.querySelector(
      '.attach-modal__media-tile, .attach-modal__attachment-name'
    )
  );

const blockingReason = () => {
  if (
    isCallActive.value ||
    isAnyCallDialing.value ||
    isAnyCallIncoming.value ||
    isAnyCallModalVisible.value ||
    activeCallTopicId.value
  )
    return DESKTOP_UPDATE_MESSAGES.activeCall;
  if (hasActiveWebUpdateOperations()) {
    return DESKTOP_UPDATE_MESSAGES.fileTransfer;
  }
  if (hasDesktopAttachmentPreviews()) {
    return DESKTOP_UPDATE_MESSAGES.draftAttachments;
  }
  for (const check of desktopInstallBlockers) {
    const reason = check();
    if (reason) return reason;
  }
  return '';
};

interface DesktopUpdateJournalEntry {
  traceId: string;
  currentVersion: string;
  targetVersion: string;
  stage: 'install' | 'restart';
  handedOffAt: number;
}

const reportUpdate = (
  name: string,
  level: TelemetryLevel,
  attempt: Pick<DesktopUpdateAttempt, 'traceId' | 'targetVersion'>,
  details: Record<string, unknown> = {}
) => {
  try {
    recordTelemetryEvent({
      category: 'app',
      name: `app.update.desktop.${name}`,
      level,
      traceId: attempt.traceId,
      entityType: 'app_update',
      entityId: attempt.targetVersion || undefined,
      context: { location: undefined },
      payload: {
        currentVersion: desktopAppVersion.value,
        targetVersion: attempt.targetVersion,
        ...details
      }
    });
    void flushTelemetryEvents();
  } catch {
    console.warn('Не удалось записать диагностику обновления приложения');
  }
};

const updateErrorDetails = (error: unknown) => {
  const { errorName, errorCode, errorMessage } =
    getTelemetryErrorPayload(error);
  const message = String(errorMessage || '');
  return {
    errorName,
    errorCode,
    osErrorCode: desktopUpdateOsErrorCode(message),
    errorMessage: message
      .replace(/https?:\/\/[^\s]+/gi, '[url]')
      .replace(
        /(?:[a-z]:[\\/]|\\\\|\/(?:home|Users|tmp|var|private|opt|mnt|Volumes|run)\/)[^\r\n]*/gi,
        '[path]'
      )
      .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
      .replace(
        /\b(token|password|authorization|signature)\s*=\s*[^\s,;]+/gi,
        '$1=[redacted]'
      )
  };
};

const clearUpdateJournal = async (
  attempt: Pick<DesktopUpdateAttempt, 'traceId' | 'targetVersion'>
) => {
  if (!attempt.traceId) return;
  try {
    await invoke('desktop_update_journal', {
      request: { operation: 'clear', traceId: attempt.traceId }
    });
  } catch (error) {
    reportUpdate('journal_failed', 'warn', attempt, {
      operation: 'clear',
      ...updateErrorDetails(error)
    });
  }
};

const reportPreviousHandoff = async () => {
  if (!desktopAppVersion.value) return;
  try {
    const attempt = await invoke<DesktopUpdateJournalEntry | null>(
      'desktop_update_journal',
      { request: { operation: 'read' } }
    );
    if (!attempt) return;
    const confirmed = desktopAppVersion.value === attempt.targetVersion;
    reportUpdate(
      confirmed ? 'version_confirmed' : 'version_unconfirmed',
      confirmed ? 'info' : 'warn',
      attempt,
      {
        previousVersion: attempt.currentVersion,
        stage: attempt.stage,
        elapsedMs: Math.max(0, Date.now() - attempt.handedOffAt)
      }
    );
    await clearUpdateJournal(attempt);
  } catch (error) {
    reportUpdate(
      'journal_failed',
      'warn',
      { targetVersion: '' },
      {
        operation: 'read',
        ...updateErrorDetails(error)
      }
    );
  }
};

export const desktopUpdater = createDesktopUpdater({
  check: async () => {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check({
      timeout: 20_000,
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (!update) return null;
    return {
      version: update.version,
      body: update.body,
      download: onEvent =>
        update.download(onEvent, { timeout: 30 * 60 * 1000 }),
      install: () => update.install(),
      close: () => update.close()
    };
  },
  createTraceId: () => createTelemetryTraceId('desktop-update'),
  blockingReason,
  prepareToInstall: async runStep => {
    await runStep('drafts', async () => {
      await nextTick();
      for (const save of desktopBeforeInstall) await save();
    });
    await runStep('permissions', flushDesktopPermissionPreferences);
    await runStep('recovery', settleDesktopUpdateStorage);
    // Нативные передачи могут продолжаться после закрытия их UI.
    await runStep('prepare', () => invoke('desktop_update_prepare'));
  },
  onBlocked: async (reason, attempt) => {
    const reasonCode =
      Object.entries(DESKTOP_UPDATE_MESSAGES).find(
        ([, message]) => message === reason
      )?.[0] || 'app_state';
    reportUpdate('install_blocked', 'info', attempt, { reasonCode });
    await clearUpdateJournal(attempt);
  },
  beforeHandoff: async (stage, attempt) => {
    if (!attempt.traceId) return;
    try {
      await invoke('desktop_update_journal', {
        request: {
          operation: 'save',
          attempt: {
            traceId: attempt.traceId,
            currentVersion: desktopAppVersion.value,
            targetVersion: attempt.targetVersion,
            stage,
            handedOffAt: Date.now()
          } satisfies DesktopUpdateJournalEntry
        }
      });
    } catch (error) {
      reportUpdate('journal_failed', 'warn', attempt, {
        operation: 'save',
        stage,
        ...updateErrorDetails(error)
      });
    }
    reportUpdate('handoff_requested', 'info', attempt, {
      stage,
      elapsedMs: attempt.elapsedMs
    });
  },
  relaunch: async () => {
    await invoke('desktop_restart');
  },
  onFailure: async (stage, error, attempt) => {
    const checkpoint =
      stage === 'verify'
        ? 'download'
        : ['drafts', 'permissions', 'recovery', 'prepare'].includes(stage)
          ? 'install'
          : stage;
    reportUpdate(`${checkpoint}_failed`, 'error', attempt, {
      stage,
      reasonCode: attempt.reason,
      elapsedMs: attempt.elapsedMs,
      receivedBytes: attempt.receivedBytes,
      expectedBytes: attempt.expectedBytes,
      ...updateErrorDetails(error)
    });
    if (stage === 'install' || stage === 'restart') {
      await clearUpdateJournal(attempt);
    }
  }
});

export const isLinuxDesktopUpdater = () =>
  isTauri() && desktopBrowserPlatform(navigator) === 'linux';

export const desktopUpdateVisible = computed(() => {
  const { phase, version } = desktopUpdater.state.value;
  return (
    phase === 'downloaded' ||
    phase === 'installing' ||
    (isLinuxDesktopUpdater() &&
      !!version &&
      ['available', 'downloading', 'error'].includes(phase))
  );
});

let consumers = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let lastCheck: number | null = null;
const interval = 5 * 60 * 1000;
const retryInterval = 60 * 1000;
const checkAutomatically = (minimumInterval = interval) => {
  const delay =
    desktopUpdater.state.value.phase === 'error'
      ? retryInterval
      : minimumInterval;
  if (
    !consumers ||
    (!isLinuxDesktopUpdater() &&
      (!navigator.onLine || document.visibilityState !== 'visible')) ||
    (lastCheck !== null && Date.now() - lastCheck < delay)
  )
    return;
  lastCheck = Date.now();
  void desktopUpdater.check();
};
const checkOnTimer = () => checkAutomatically();
const checkOnResume = () => checkAutomatically(retryInterval);
const checkWhenOnline = () => {
  lastCheck = null;
  checkAutomatically();
};

export const startDesktopUpdater = async () => {
  if (!isTauri()) return;
  consumers += 1;
  if (consumers > 1) return;
  window.addEventListener('online', checkWhenOnline);
  window.addEventListener('focus', checkOnResume);
  document.addEventListener('visibilitychange', checkOnResume);
  timer = setInterval(checkOnTimer, retryInterval);
  try {
    desktopAppVersion.value = await getVersion();
  } catch {
    desktopAppVersion.value = '';
  }
  await reportPreviousHandoff();
  checkAutomatically();
};

export const stopDesktopUpdater = () => {
  if (!isTauri()) return;
  consumers = Math.max(0, consumers - 1);
  if (consumers) return;
  if (timer) clearInterval(timer);
  timer = null;
  lastCheck = null;
  window.removeEventListener('online', checkWhenOnline);
  window.removeEventListener('focus', checkOnResume);
  document.removeEventListener('visibilitychange', checkOnResume);
};
