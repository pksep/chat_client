import type { DesktopUpdateStage } from './desktop-updater';

export const DESKTOP_UPDATE_MESSAGES = {
  checkFailed:
    'Не удалось проверить обновления. Проверьте подключение и повторите.',
  temporarilyUnavailable:
    'Найденное обновление временно недоступно. Повторите проверку позже.',
  downloadFailed:
    'Не удалось скачать или проверить подпись обновления. Попробуйте ещё раз.',
  installFailed: 'Не удалось установить обновление. Повторите установку.',
  draftsFailed:
    'Не удалось сохранить черновики. Проверьте их перед обновлением и повторите попытку.',
  permissionsFailed:
    'Не удалось сохранить настройки разрешений. Перезапустите СЭП Чат и повторите попытку.',
  recoveryFailed:
    'Не удалось сохранить настройки входа. Перезапустите СЭП Чат и повторите попытку.',
  restartFailed: 'Обновление установлено. Повторите перезапуск приложения.',
  activeCall: 'Обновление готово. Завершите звонок, затем установите его.',
  fileTransfer: 'Дождитесь завершения отправки или скачивания файлов.',
  draftAttachments:
    'Отправьте или удалите прикреплённые к черновику файлы перед установкой.',
  otherDraftAttachments:
    'Отправьте или удалите прикреплённые к черновикам файлы перед установкой.'
} as const;

const updateFailureMessages = {
  offline:
    'Нет подключения к интернету. Подключитесь к сети и повторите попытку.',
  timeout: 'Сервер обновлений не ответил вовремя. Повторите попытку позже.',
  missingPlatform: 'В канале обновлений нет пакета для этой установки.',
  diskFull:
    'Не хватает места на диске. Освободите место и повторите обновление.',
  accessDenied:
    'Система не разрешила установить обновление. Разрешите запуск установщика или обратитесь к администратору.',
  fileLocked:
    'Файлы СЭП Чата заняты другой программой. Закройте её и повторите обновление.',
  installerMissing:
    'Система не нашла установщик. Перезапустите СЭП Чат, чтобы скачать обновление ещё раз.',
  invalidPackage:
    'Не удалось проверить пакет обновления. Попробуйте обновиться позже.',
  nativeDownload:
    'Дождитесь завершения скачивания файлов и повторите обновление.',
  agentBusy:
    'Дождитесь завершения работы локального агента и повторите обновление.'
} as const;

const stageMessages: Record<DesktopUpdateStage, string> = {
  check: DESKTOP_UPDATE_MESSAGES.checkFailed,
  download: DESKTOP_UPDATE_MESSAGES.downloadFailed,
  verify: updateFailureMessages.invalidPackage,
  drafts: DESKTOP_UPDATE_MESSAGES.draftsFailed,
  permissions: DESKTOP_UPDATE_MESSAGES.permissionsFailed,
  recovery: DESKTOP_UPDATE_MESSAGES.recoveryFailed,
  prepare: DESKTOP_UPDATE_MESSAGES.installFailed,
  install: DESKTOP_UPDATE_MESSAGES.installFailed,
  restart: DESKTOP_UPDATE_MESSAGES.restartFailed
};

export const desktopUpdateOsErrorCode = (
  message: string
): number | undefined => {
  const code = message.match(
    /(?:os error|ShellExecuteW failed with code|HRESULT)\s+(-?\d+)/i
  )?.[1];
  return code === undefined ? undefined : Number(code);
};

export const describeDesktopUpdateFailure = (
  stage: DesktopUpdateStage,
  error: unknown
) => {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error);
  const code = desktopUpdateOsErrorCode(message);
  const windows =
    typeof navigator !== 'undefined' && /win/i.test(navigator.platform);
  const known = (reason: keyof typeof updateFailureMessages) => ({
    reason,
    message: updateFailureMessages[reason]
  });
  if (stage === 'check' || stage === 'download') {
    if (
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      /network is unreachable|internet disconnected|not connected to the internet/i.test(
        message
      )
    )
      return known('offline');
    if (/timed?\s*out|timeout|deadline exceeded/i.test(message))
      return known('timeout');
  }
  if (
    stage === 'check' &&
    /None of the fallback platforms .* were found|the platform `[^`]+` was not found in the response `platforms` object/i.test(
      message
    )
  )
    return known('missingPlatform');
  if (
    /no space left on device|not enough (?:free |disk )?space|disk full/i.test(
      message
    ) ||
    code === (windows ? 112 : 28)
  )
    return known('diskFull');
  if (stage === 'install') {
    if (
      /access (?:is )?denied|permission denied|authentication failed or was cancelled/i.test(
        message
      ) ||
      code === (windows ? 5 : 13)
    )
      return known('accessDenied');
    if (
      /sharing violation|used by another process|resource busy/i.test(
        message
      ) ||
      (windows && (code === 32 || code === 33))
    )
      return known('fileLocked');
    if (windows && (code === 2 || code === 3)) return known('installerMissing');
  }
  if (
    stage === 'verify' ||
    (stage === 'download' &&
      /invalid signature|signature verification failed|signed for version/i.test(
        message
      ))
  )
    return known('invalidPackage');
  if (stage === 'prepare') {
    if (message === 'Дождитесь завершения скачивания файлов')
      return known('nativeDownload');
    if (message === 'Дождитесь завершения работы локального агента.')
      return known('agentBusy');
  }
  return { reason: 'unknown', message: stageMessages[stage] };
};
