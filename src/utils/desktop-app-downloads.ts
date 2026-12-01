export type DesktopBrowserPlatform =
  | 'windows'
  | 'macos'
  | 'linux'
  | 'unknown'
  | 'mobile';

export const DESKTOP_APP_OPEN_URL = 'sepchat://open';
export const DESKTOP_APP_DOWNLOAD_PAGE_URL = 'https://pksep.ru/chat/#contacts';

const DESKTOP_INSTALLERS_URL =
  'https://chat-server-prod.pksep.ru/api/downloads/desktop';
export const desktopAppInstallers = [
  { platform: 'windows-x64', name: 'Windows', format: 'EXE · x64' },
  { platform: 'linux-x64', name: 'Linux', format: 'AppImage · x64' },
  {
    platform: 'macos-arm64',
    name: 'macOS Apple Silicon',
    format: 'DMG · ARM64'
  },
  { platform: 'macos-x64', name: 'macOS Intel', format: 'DMG · x64' }
].map(item => ({ ...item, url: `${DESKTOP_INSTALLERS_URL}/${item.platform}` }));

export const desktopBrowserPlatform = (
  device: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>
): DesktopBrowserPlatform => {
  const { userAgent, platform, maxTouchPoints } = device;
  if (
    /Android|iPhone|iPad|iPod/i.test(userAgent) ||
    (platform === 'MacIntel' && maxTouchPoints > 1)
  )
    return 'mobile';
  if (/Win/i.test(platform || userAgent)) return 'windows';
  if (/Mac/i.test(platform || userAgent)) return 'macos';
  if (/Linux/i.test(platform || userAgent) && !/CrOS/i.test(userAgent))
    return 'linux';
  return 'unknown';
};
