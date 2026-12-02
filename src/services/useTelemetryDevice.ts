import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle
} from '@capacitor/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';

type TelemetryDeviceInfo = Record<string, unknown>;

export type NativeNetworkStatus = {
  networkConnected: boolean;
  networkRevision?: number;
  networkBlocked?: boolean;
  networkMetered?: boolean;
  networkRestrictBackgroundStatus?: number;
  networkValidated?: boolean;
  networkVpn?: boolean;
  networkWifi?: boolean;
  networkCellular?: boolean;
  networkEthernet?: boolean;
  downstreamKbps?: number;
  upstreamKbps?: number;
};

export type NativeEndpointProbe = NativeNetworkStatus & {
  reachable: boolean;
  httpStatus?: number;
  durationMs: number;
  errorClass?: string;
  errorMessage?: string;
};

interface TelemetryDevicePlugin {
  getDeviceInfo: () => Promise<TelemetryDeviceInfo>;
  getNetworkStatus: () => Promise<NativeNetworkStatus>;
  probeHttp: (options: {
    url: string;
    timeoutMs?: number;
  }) => Promise<NativeEndpointProbe>;
  addListener: (
    eventName: 'networkStatusChange',
    listener: (status: NativeNetworkStatus) => void
  ) => Promise<PluginListenerHandle>;
}

const TelemetryDevice =
  registerPlugin<TelemetryDevicePlugin>('TelemetryDevice');

const TELEMETRY_INSTALLATION_ID_KEY = 'chat.telemetry.installationId';

let cachedDeviceContext: TelemetryDeviceInfo | null = null;
let isDeviceContextHydrating = false;

const operatingSystems = [
  'windows',
  'linux',
  'macos',
  'android',
  'ios'
] as const;
type OperatingSystem = (typeof operatingSystems)[number] | 'unknown';

const parseOperatingSystem = (value: string): OperatingSystem => {
  if (/android/i.test(value)) return 'android';
  if (/iphone|ipad|ipod|\bios\b/i.test(value)) return 'ios';
  if (/windows|win32|win64/i.test(value)) return 'windows';
  if (/mac/i.test(value)) return 'macos';
  if (/linux/i.test(value)) return 'linux';
  return 'unknown';
};

const getRuntimeContext = () => {
  const platform = Capacitor.getPlatform();
  const runtime = isTauri()
    ? 'tauri'
    : Capacitor.isNativePlatform()
      ? 'capacitor'
      : 'browser';

  if (runtime === 'capacitor' && ['android', 'ios'].includes(platform)) {
    return { runtime, os: platform, osSource: 'capacitor' };
  }

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const userAgentPlatform = (
    nav as (Navigator & { userAgentData?: { platform?: string } }) | undefined
  )?.userAgentData?.platform;
  const clientHintOs = parseOperatingSystem(userAgentPlatform || '');
  let os =
    clientHintOs !== 'unknown'
      ? clientHintOs
      : parseOperatingSystem(`${nav?.userAgent || ''} ${nav?.platform || ''}`);
  if (os === 'macos' && (nav?.maxTouchPoints || 0) > 1) os = 'ios';

  return {
    runtime,
    os,
    osSource: clientHintOs !== 'unknown' ? 'user_agent_data' : 'navigator'
  };
};

const createUuid = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const random = (Math.random() * 16) | 0;
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
};

export const getTelemetryInstallationId = (): string => {
  if (typeof localStorage === 'undefined') {
    return `install-${createUuid()}`;
  }

  const existing = localStorage.getItem(TELEMETRY_INSTALLATION_ID_KEY);
  if (existing) {
    return existing;
  }

  const nextInstallationId = `install-${createUuid()}`;
  localStorage.setItem(TELEMETRY_INSTALLATION_ID_KEY, nextInstallationId);
  return nextInstallationId;
};

const getBrowserDeviceContext = (): TelemetryDeviceInfo => {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const screenInfo = typeof screen !== 'undefined' ? screen : undefined;
  const viewport =
    typeof window !== 'undefined'
      ? {
          width: window.innerWidth,
          height: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio
        }
      : {};

  return {
    installationId: getTelemetryInstallationId(),
    platform: Capacitor.getPlatform(),
    isNative: Capacitor.isNativePlatform(),
    ...getRuntimeContext(),
    language: nav?.language,
    languages: nav?.languages,
    hardwareConcurrency: nav?.hardwareConcurrency,
    deviceMemory: (nav as (Navigator & { deviceMemory?: number }) | undefined)
      ?.deviceMemory,
    userAgent: nav?.userAgent,
    screenWidthPx: screenInfo?.width,
    screenHeightPx: screenInfo?.height,
    colorDepth: screenInfo?.colorDepth,
    viewport
  };
};

export const hydrateTelemetryDeviceContext = async (): Promise<void> => {
  if (isDeviceContextHydrating) {
    return;
  }

  isDeviceContextHydrating = true;

  try {
    const baseContext = getBrowserDeviceContext();
    const nativeContext: TelemetryDeviceInfo =
      Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
        ? await TelemetryDevice.getDeviceInfo()
        : {};
    if (baseContext.runtime === 'tauri') {
      const [nativeOs, appVersion] = await Promise.all([
        invoke<string>('get_telemetry_os').catch(() => undefined),
        getVersion().catch(() => undefined)
      ]);
      if (
        nativeOs &&
        (operatingSystems as readonly string[]).includes(nativeOs)
      ) {
        nativeContext.os = nativeOs;
        nativeContext.osSource = 'tauri_native';
      }
      if (appVersion) nativeContext.appVersion = appVersion;
    }

    cachedDeviceContext = {
      ...baseContext,
      ...nativeContext,
      installationId: getTelemetryInstallationId()
    };
  } catch (error) {
    cachedDeviceContext = getBrowserDeviceContext();
    console.warn('[Telemetry] Failed to hydrate native device context:', error);
  } finally {
    isDeviceContextHydrating = false;
  }
};

export const getTelemetryDeviceContext = (): TelemetryDeviceInfo => {
  if (!cachedDeviceContext) {
    cachedDeviceContext = getBrowserDeviceContext();
    void hydrateTelemetryDeviceContext();
  }

  return cachedDeviceContext;
};

export const getNativeNetworkStatus =
  async (): Promise<NativeNetworkStatus | null> => {
    if (
      !Capacitor.isNativePlatform() ||
      Capacitor.getPlatform() !== 'android'
    ) {
      return null;
    }

    return TelemetryDevice.getNetworkStatus();
  };

export const probeNativeEndpoint = async (
  url: string,
  timeoutMs = 3500
): Promise<NativeEndpointProbe | null> => {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return null;
  }

  return TelemetryDevice.probeHttp({ url, timeoutMs });
};

export const addNativeNetworkStatusListener = async (
  listener: (status: NativeNetworkStatus) => void
): Promise<PluginListenerHandle | null> => {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return null;
  }

  return TelemetryDevice.addListener('networkStatusChange', status => {
    cachedDeviceContext = {
      ...(cachedDeviceContext || getBrowserDeviceContext()),
      ...status,
      networkBlocked: status.networkBlocked
    };
    listener(status);
  });
};
