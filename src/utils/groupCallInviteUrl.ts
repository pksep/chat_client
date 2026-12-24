import { isTauri } from '@tauri-apps/api/core';

const CALL_INVITE_PARAM = 'callInvite';
const CALL_ROOM_PARAM = 'callRoom';
export const CALL_BROWSER_CHOICE_PARAM = 'callClient';
const TRUSTED_CALL_INVITE_ORIGINS = new Set(['https://chat.pksep.ru']);

export interface GroupCallInviteParams {
  inviteToken: string;
  organization: string | null;
  roomId: string;
}

const readInviteParams = (
  params: URLSearchParams
): GroupCallInviteParams | null => {
  if (
    params.getAll(CALL_ROOM_PARAM).length !== 1 ||
    params.getAll(CALL_INVITE_PARAM).length !== 1 ||
    params.getAll('organization').length > 1
  )
    return null;

  const roomId = params.get(CALL_ROOM_PARAM);
  const inviteToken = params.get(CALL_INVITE_PARAM);
  if (!roomId || !inviteToken) return null;

  return {
    roomId,
    inviteToken,
    organization: params.get('organization') || null
  };
};

export const isCurrentGroupCallInvite = (
  invite: GroupCallInviteParams,
  url = new URL(window.location.href)
): boolean => {
  const current = readInviteParams(url.searchParams);
  return (
    current?.roomId === invite.roomId &&
    current.inviteToken === invite.inviteToken &&
    current.organization === invite.organization
  );
};

export const clearGroupCallInviteFromUrl = (
  expected?: GroupCallInviteParams
): boolean => {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  if (expected && !isCurrentGroupCallInvite(expected, url)) return false;

  for (const key of [
    CALL_ROOM_PARAM,
    CALL_INVITE_PARAM,
    CALL_BROWSER_CHOICE_PARAM,
    'callAppFallback'
  ])
    url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
  return true;
};

const resolveCurrentOrigin = (currentOrigin?: string | null): string | null => {
  if (typeof currentOrigin === 'string') {
    return currentOrigin;
  }

  if (typeof window !== 'undefined') {
    return window.location.origin;
  }

  return null;
};

const isNativeClient = (): boolean => {
  if (typeof window === 'undefined') return false;

  const capacitor = (
    window as typeof window & {
      Capacitor?: {
        isNativePlatform?: () => boolean;
      };
    }
  ).Capacitor;

  return isTauri() || capacitor?.isNativePlatform?.() === true;
};

export const buildPublicGroupCallInviteUrl = (
  invite: GroupCallInviteParams
): string => {
  const url = new URL('https://chat.pksep.ru/');
  url.searchParams.set(CALL_ROOM_PARAM, invite.roomId);
  url.searchParams.set(CALL_INVITE_PARAM, invite.inviteToken);
  if (invite.organization)
    url.searchParams.set('organization', invite.organization);
  return url.toString();
};

export const buildDesktopGroupCallInviteUrl = (
  value: string
): string | null => {
  const invite = parseGroupCallInviteUrl(value, { allowTrustedOrigin: true });
  if (!invite) return null;
  const url = new URL('sepchat://invite');
  url.search = new URL(buildPublicGroupCallInviteUrl(invite)).search;
  return url.toString();
};

/** Явное нажатие в Android-браузере открывает установленный пакет даже до re-verify домена. */
export const buildAndroidGroupCallInviteUrl = (
  value: string
): string | null => {
  const invite = parseGroupCallInviteUrl(value, {
    currentOrigin: 'https://chat.pksep.ru'
  });
  if (!invite) return null;
  const publicUrl = new URL(buildPublicGroupCallInviteUrl(invite));
  const fallback = new URL(publicUrl);
  fallback.searchParams.set('callAppFallback', '1');
  return (
    `intent://${publicUrl.host}${publicUrl.pathname}${publicUrl.search}` +
    '#Intent;scheme=https;package=sep.pksep.app;' +
    `S.browser_fallback_url=${encodeURIComponent(fallback.toString())};end`
  );
};

export const parseDesktopGroupCallInviteUrl = (
  value: string
): string | null => {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'sepchat:' ||
      url.hostname !== 'invite' ||
      !['', '/'].includes(url.pathname) ||
      url.username ||
      url.password ||
      url.port
    )
      return null;
    const roomId = url.searchParams.get(CALL_ROOM_PARAM);
    const inviteToken = url.searchParams.get(CALL_INVITE_PARAM);
    if (!roomId || !inviteToken) return null;
    return buildPublicGroupCallInviteUrl({
      roomId,
      inviteToken,
      organization: url.searchParams.get('organization')
    });
  } catch {
    return null;
  }
};

export const parseGroupCallInviteUrl = (
  value: string | URL,
  options?: {
    allowTrustedNativeOrigin?: boolean;
    allowTrustedOrigin?: boolean;
    currentOrigin?: string | null;
  }
): GroupCallInviteParams | null => {
  try {
    const currentOrigin = resolveCurrentOrigin(options?.currentOrigin);
    const url =
      value instanceof URL
        ? value
        : new URL(
            value,
            currentOrigin && currentOrigin !== 'null'
              ? currentOrigin
              : 'http://localhost'
          );

    if (!['http:', 'https:'].includes(url.protocol)) {
      return null;
    }

    if (url.username || url.password) return null;

    const allowTrustedOrigin =
      options?.allowTrustedOrigin ??
      options?.allowTrustedNativeOrigin ??
      isNativeClient();
    const isTrustedOrigin =
      allowTrustedOrigin && TRUSTED_CALL_INVITE_ORIGINS.has(url.origin);

    if (currentOrigin && url.origin !== currentOrigin && !isTrustedOrigin) {
      return null;
    }

    return readInviteParams(url.searchParams);
  } catch {
    return null;
  }
};

export const getCurrentGroupCallInvite = (): GroupCallInviteParams | null => {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);

  // В Tauri на macOS приглашение восстанавливается из адреса самого вебвью.
  if (
    isTauri() &&
    url.protocol === 'tauri:' &&
    url.host === 'localhost' &&
    !url.username &&
    !url.password
  )
    return readInviteParams(url.searchParams);

  return parseGroupCallInviteUrl(url);
};

export const isGroupCallInviteUrl = (
  value: string | URL,
  options?: {
    allowTrustedNativeOrigin?: boolean;
    allowTrustedOrigin?: boolean;
    currentOrigin?: string | null;
  }
): boolean => Boolean(parseGroupCallInviteUrl(value, options));

export const buildGroupCallInviteAuthorizationUrl = (
  value: string | URL
): string => {
  const currentUrl =
    value instanceof URL ? new URL(value.toString()) : new URL(value);
  const authorizationUrl = new URL('/', currentUrl.origin);
  const invite = parseGroupCallInviteUrl(currentUrl, {
    currentOrigin: currentUrl.origin
  });

  if (!invite) {
    return authorizationUrl.toString();
  }

  authorizationUrl.searchParams.set(CALL_ROOM_PARAM, invite.roomId);
  authorizationUrl.searchParams.set(CALL_INVITE_PARAM, invite.inviteToken);

  if (invite.organization) {
    authorizationUrl.searchParams.set('organization', invite.organization);
  }

  // Выбор браузера относится к текущему приглашению и переживает переход на вход.
  if (currentUrl.searchParams.get(CALL_BROWSER_CHOICE_PARAM) === 'web')
    authorizationUrl.searchParams.set(CALL_BROWSER_CHOICE_PARAM, 'web');

  return authorizationUrl.toString();
};
