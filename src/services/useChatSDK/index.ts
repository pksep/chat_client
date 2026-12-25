import { refreshChatAccess } from '../../composables/useChatAccess';
import { watchIosUpload } from '../../utils/ios-upload-watchdog';
import { observeUploadRequest } from '../upload-request-telemetry';
import { deferWebUpdateReload } from '../web-update-activity';
import { bindIncomingChatEvents } from './incoming-events';
import { socketCloseDiagnostics } from './close-diagnostics';
import { createMessageDeliveryQueue } from '../message-delivery-queue';
import type {
  PinComment,
  PinCommentAck,
  PinCommentCommand
} from '../pin-comments';
import { createSocketReconnectScheduler } from '../socket-reconnect';
import { CallInvitePreviewError } from '../call-invite-preview';
import {
  User,
  Topic,
  Group,
  Message,
  TopicSetting,
  Media
} from '@pksep/zod-shared-chat';

import {
  WebSocketEventType,
  WebSocketEventHandler,
  WebSocketEventPayloads
} from './websocketEvents';
import { Reqi } from '@pksep/reqi';
import io, { Socket } from 'socket.io-client';
import {
  SearchParams,
  PaginatedResponse,
  MessageStatus,
  CallHistoryResponse
} from './types';

import { ChatAuth, ChatAuthInterface } from './auth';
import { configureJsonReads } from './read-json';
import { ChatUser, ChatUserInterface } from './user';
import type {
  CustomBackgroundImage,
  CustomBackgroundKind
} from '../customBackgroundLibrary';
import type { UserStatusValue } from '../../utils/userStatus';
import {
  ChatTopic,
  ChatTopicInterface,
  type TopicQuery,
  type TopicPagesOptions
} from './topic';
import {
  ChatFolderApi,
  ChatFolderInterface,
  type ChatFolder,
  type ChatFolderScope,
  type CreateChatFolderPayload,
  type SaveChatFolderPayload,
  type AiFolderItem
} from './chat-folder';
import {
  ChatMessage,
  ChatMessageInterface,
  type TopicAttachmentsOptions,
  type TopicAttachmentsPage
} from './message';
import { ChatGroup, ChatGroupInterface } from './group';
import { ChatMedia, ChatMediaInterface } from './media';
import { ChatWS, ChatWSInterface } from './ws';
import { ChatUtils, ChatUtilsInterface } from './utils';
import { IMessage, ITopic } from '../../components/interfaces/interfaces';
import { getAuthToken, subscribeAuthToken } from '../../composables/useLogin';
import {
  handleConfirmedInactiveSession,
  isAuthError,
  isChatSessionEnding,
  tryRefreshErpSession,
  withErpRefreshOnAuthError
} from '../../composables/useAuth';
import { getAuthUser } from '../../composables/useAuth';
import { getConfig } from '../useConfig';
import { getMessageIdDiagnostic } from '../../utils/message-range-diagnostic';
import { recordMessageTelemetry } from '../message-telemetry';
import { getVideoThumbnail } from '../../utils/mediaPreview';
import type { MediaPreviewDimensions } from '../../utils/mediaPreview';
import {
  createTelemetryTraceId,
  getFileTelemetryPayload,
  getTelemetryErrorPayload,
  recordTelemetryEvent
} from '../useTelemetry';
import {
  getPersistedMultipartUploadsForScope,
  MultipartUploadSession,
  MultipartUploadTransport,
  removePersistedMultipartUpload,
  removePersistedMultipartUploadByKey,
  shouldUseMultipartUpload,
  uploadMultipartFile
} from './multipart-upload';

export interface ChatSDKOptions {
  apiUrl: string;
  wsUrl: string;
  token?: string;
}

export interface WebSocketEvent {
  type: string;
  payload: any;
  timestamp?: Date;
}

const UPLOAD_RETRY_MAX_DELAY_MS = 5000;
const VIDEO_UPLOAD_COVER_TIMEOUT_MS = 8000;
const IMMEDIATE_NETWORK_RECONNECT_THROTTLE_MS = 1000;
const SOCKET_HEALTH_CHECK_INTERVAL_MS = 10000;
const SOCKET_HEALTH_CHECK_TIMEOUT_MS = 5000;
const PUBLIC_CALL_INVITE_PATHS = [
  '/calls/invite-preview',
  '/calls/invite-livekit-token'
] as const;

const isPublicCallInviteRequest = (url: unknown): boolean => {
  if (typeof url !== 'string') {
    return false;
  }

  return PUBLIC_CALL_INVITE_PATHS.some(
    path => url === path || url.startsWith(`${path}?`)
  );
};

interface UploadTarget {
  objectName: string;
  uploadUrl: string;
}

export interface UploadTelemetryContext {
  traceId?: string;
  topicId?: string;
  messageId?: string;
  fileId?: string;
  source?: string;
  signal?: AbortSignal;
  getConnectionState?: () => Record<string, unknown>;
}

export interface NetworkReachabilityProbeResult {
  reachable: boolean;
  httpStatus?: number;
}

import { ChatChecklists } from './checklists';
import { ChatPolls } from './polls';

export class ChatSDK {
  readonly polls: ChatPolls;
  readonly checklists: ChatChecklists;
  private readonly deliveryQueue = createMessageDeliveryQueue({
    getUserId: () => getAuthUser()?.id,
    isConnected: () => !!this.socket?.connected,
    onQueued: (topicId, messageIds, pendingCount) => {
      recordMessageTelemetry({
        name: 'chat.delivery_receipt.queued',
        level: this.socket?.connected ? 'info' : 'warn',
        entityType: 'topic',
        entityId: topicId,
        payload: {
          topicId,
          ...getMessageIdDiagnostic(messageIds),
          pendingCount,
          socketConnected: !!this.socket?.connected
        }
      });
    },
    send: async (topicId, messageIds) => {
      const traceId = createTelemetryTraceId('delivery');
      const startedAt = Date.now();
      const record = (stage: string, confirmed: boolean) =>
        recordMessageTelemetry({
          name: `chat.delivery_receipt.${stage}`,
          level: stage === 'failed' ? 'warn' : 'info',
          traceId,
          entityType: 'topic',
          entityId: topicId,
          payload: {
            topicId,
            ...getMessageIdDiagnostic(messageIds),
            elapsedMs: Date.now() - startedAt,
            socketConnected: !!this.socket?.connected,
            serverConfirmed: confirmed
          }
        });
      record('emitted', false);
      try {
        const result = await this.ws.sendWebSocketEventWithAck<
          WebSocketEventType.DELIVER_MESSAGE,
          { success: boolean }
        >(WebSocketEventType.DELIVER_MESSAGE, {
          topicId,
          messageIds
        });
        record(result?.success ? 'confirmed' : 'failed', !!result?.success);
        return result;
      } catch (error) {
        record('failed', false);
        throw error;
      }
    }
  });
  private apiUrl: string;
  private wsUrl: string;
  private token?: string;
  private socket: Socket | null = null;
  private removeIncomingChatEvents: (() => void) | null = null;
  private removeAuthTokenListener: (() => void) | null = null;
  private removeConnectionListeners: (() => void) | null = null;
  private readonly multipartUploadAbortControllers = new Map<
    string,
    AbortController
  >();

  private auth: ChatAuthInterface;
  private user: ChatUserInterface;
  private topic: ChatTopicInterface;
  private chatFolder: ChatFolderInterface;
  private message: ChatMessageInterface;
  private group: ChatGroupInterface;
  private media: ChatMediaInterface;
  private ws: ChatWSInterface;
  private utils: ChatUtilsInterface;
  private connectionStateListener?: (connected: boolean) => void;
  private lastImmediateNetworkReconnectAt = 0;
  private connectionPromise: Promise<void> | null = null;
  private cancelConnectionAttempt: (() => void) | null = null;
  private authRecoveryInFlight = false;
  private socketHealthSupported = false;
  private socketHealthFailures = 0;
  private lastSocketHealthCheckAt = 0;
  private socketHealthProbe: Promise<void> | null = null;
  private socketAttempt: { id: string; startedAt: number } | null = null;
  private readonly socketReconnect = createSocketReconnectScheduler({
    getSocket: () => this.socket,
    isEnabled: () => !isChatSessionEnding() && !this.authRecoveryInFlight,
    onAttempt: (reason, attempt) => {
      if (this.socket) this.beginSocketAttempt(this.socket, reason);
      recordTelemetryEvent({
        category: 'network',
        name: 'network.websocket.retry_inactive',
        level: 'warn',
        entityType: 'websocket',
        payload: { reason, attempt, ...this.getSocketAttemptTiming() }
      });
    }
  });

  private reqi: Reqi;

  constructor(options: ChatSDKOptions) {
    this.apiUrl = options.apiUrl;
    this.wsUrl = options.wsUrl;
    this.token = options.token;

    this.reqi = this.createReqiInstance();

    this.auth = new ChatAuth(this.apiUrl, this.token);
    this.user = new ChatUser(this.reqi);
    this.topic = new ChatTopic(this.reqi);
    this.ws = new ChatWS(null);
    this.chatFolder = new ChatFolderApi(this.reqi, this.ws);
    this.message = new ChatMessage(this.reqi);
    this.polls = new ChatPolls(this.reqi);
    this.checklists = new ChatChecklists(this.reqi);
    this.group = new ChatGroup(this.reqi);
    this.media = new ChatMedia(this.reqi);
    this.utils = new ChatUtils(this.reqi);
    this.removeAuthTokenListener = subscribeAuthToken(token => {
      if (!token) {
        this.disconnect();
        return;
      }

      void this.updateAccessToken(token);
    });
  }

  setConnectionStateListener(listener?: (connected: boolean) => void): void {
    this.connectionStateListener = listener;
  }

  private emitConnectionState(connected: boolean): void {
    if (connected) this.deliveryQueue.resume();
    this.connectionStateListener?.(connected);
  }

  private createReqiInstance(): Reqi {
    const reqi = new Reqi(this.apiUrl, {
      headers: {
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {})
      }
    });

    reqi.request.use(async (request: Request): Promise<Request> => {
      const token = getAuthToken() || this.token;

      if (token) {
        request.headers.set('Authorization', `Bearer ${token}`);
      } else {
        request.headers.delete('Authorization');
      }

      return request;
    });

    const methodNames = ['get', 'post', 'put', 'patch', 'delete'] as const;

    for (const methodName of methodNames) {
      const originalMethod = (reqi as any)[methodName];

      if (typeof originalMethod !== 'function') {
        continue;
      }

      (reqi as any)[methodName] = (...args: any[]) => {
        const request = () => originalMethod.apply(reqi, args);

        // Invite endpoints are public. Their 401 means that the invite is
        // invalid or expired, not that the current user's chat session ended.
        if (isPublicCallInviteRequest(args[0])) {
          return request();
        }

        return withErpRefreshOnAuthError(request);
      };
    }

    configureJsonReads(reqi, () => getAuthToken() || this.token, this.apiUrl);
    return reqi;
  }

  private async readErrorResponse(
    response: Response,
    fallbackMessage: string
  ): Promise<string> {
    try {
      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        const data = (await response.json()) as Record<string, unknown>;
        const message =
          typeof data?.message === 'string'
            ? data.message
            : Array.isArray(data?.message)
              ? data.message.filter(Boolean).join(', ')
              : typeof data?.error === 'string'
                ? data.error
                : null;

        if (message) {
          return `${response.status} ${message}`;
        }
      } else {
        const text = (await response.text()).trim();
        if (text) {
          return `${response.status} ${text}`;
        }
      }
    } catch {
      // Ignore response parsing errors and fall back to the default message.
    }

    return fallbackMessage;
  }

  private uploadFileToMinio(
    uploadUrl: string,
    file: File,
    onProgress?: (percent: number) => void,
    telemetry?: UploadTelemetryContext & { objectName: string }
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.open('PUT', uploadUrl);

      if (file.type) {
        xhr.setRequestHeader('Content-Type', file.type);
      }

      xhr.upload.onprogress = event => {
        if (!event.lengthComputable || event.total === 0) {
          return;
        }

        onProgress?.((event.loaded / event.total) * 100);
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve();
          return;
        }

        reject(new Error(`Failed to upload media to storage: ${xhr.status}`));
      };

      xhr.onerror = () => {
        reject(new Error('Failed to upload media to storage: network error'));
      };

      xhr.onabort = () => {
        reject(new Error('Failed to upload media to storage: upload aborted'));
      };

      const diagnostics = observeUploadRequest(xhr, {
        traceId: telemetry?.traceId || createTelemetryTraceId('upload-put'),
        entityId: telemetry?.messageId || telemetry?.fileId,
        totalBytes: file.size,
        uploadHost: new URL(uploadUrl, location.href).host,
        payload: {
          ...getFileTelemetryPayload(file),
          topicId: telemetry?.topicId,
          messageId: telemetry?.messageId,
          fileId: telemetry?.fileId,
          source: telemetry?.source,
          objectName: telemetry?.objectName
        },
        getConnectionState: () => ({
          ...telemetry?.getConnectionState?.(),
          socketConnected: this.isConnected(),
          socketHealthSupported: this.socketHealthSupported,
          socketHealthFailures: this.socketHealthFailures
        })
      });
      const stopIosWatch = watchIosUpload(xhr);
      try {
        xhr.send(file);
      } catch (error) {
        diagnostics.sendFailed();
        stopIosWatch();
        reject(error);
      }
    });
  }

  private async createUploadTarget(
    file: File,
    isMedia = false,
    clientTraceId?: string
  ): Promise<UploadTarget> {
    const response = (await this.reqi.post<UploadTarget>(
      '/media/upload-target',
      {
        originName: file.name,
        size: file.size,
        contentType: file.type || undefined,
        isMedia,
        clientTraceId
      },
      {
        parsed: false
      }
    )) as any;

    return response.json();
  }

  private createMultipartUploadTransport(
    isMedia: boolean,
    clientTraceId?: string
  ): MultipartUploadTransport {
    const parseResponse = async <T>(response: any): Promise<T> =>
      response.json() as Promise<T>;

    return {
      init: async (file: File, signal?: AbortSignal) => {
        const response = await this.reqi.post(
          '/media/multipart/init',
          {
            originName: file.name,
            size: file.size,
            contentType: file.type || undefined,
            isMedia,
            clientTraceId
          },
          { parsed: false, requset: { signal } }
        );
        return parseResponse<MultipartUploadSession>(response);
      },
      status: async (uploadId: string, signal?: AbortSignal) => {
        const response = await this.reqi.get(
          `/media/multipart/${encodeURIComponent(uploadId)}/status`,
          { parsed: false, request: { signal } }
        );
        return parseResponse<MultipartUploadSession>(response);
      },
      uploadPart: async (session, partNumber, part, onPartProgress, signal) => {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          let stalled = false;
          const baseUrl = this.apiUrl.replace(/\/+$/, '');
          xhr.open(
            'PUT',
            `${baseUrl}/media/multipart/${encodeURIComponent(session.uploadId)}/parts/${partNumber}`
          );
          xhr.withCredentials = true;
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          const token = getAuthToken() || this.token;

          if (token) {
            xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          }

          const abort = () => xhr.abort();
          signal?.addEventListener('abort', abort, { once: true });
          xhr.upload.onprogress = event => onPartProgress(event.loaded);
          xhr.onload = () => {
            signal?.removeEventListener('abort', abort);

            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
              return;
            }

            let code: string | undefined;

            try {
              const response = JSON.parse(xhr.responseText) as {
                code?: unknown;
              };
              code =
                typeof response.code === 'string' ? response.code : undefined;
            } catch {
              // Some proxies return a non-JSON error page. The status is still
              // enough for the regular, bounded retry policy.
            }

            reject(
              Object.assign(
                new Error(`Failed to upload multipart part: ${xhr.status}`),
                { status: xhr.status, code }
              )
            );
          };
          xhr.onerror = () => {
            signal?.removeEventListener('abort', abort);
            reject(new Error('Failed to upload multipart part: network error'));
          };
          xhr.onabort = () => {
            signal?.removeEventListener('abort', abort);
            const timedOut = stalled && !signal?.aborted;
            const error = Object.assign(
              new Error(
                timedOut
                  ? 'Multipart upload stalled'
                  : 'Multipart upload aborted'
              ),
              {
                name: timedOut ? 'TimeoutError' : 'AbortError',
                status: timedOut ? 408 : undefined
              }
            );
            reject(error);
          };
          watchIosUpload(xhr, () => {
            stalled = true;
          });
          xhr.send(part);
        });
      },
      complete: async (uploadId: string, signal?: AbortSignal) => {
        const response = await this.reqi.post(
          `/media/multipart/${encodeURIComponent(uploadId)}/complete`,
          {},
          { parsed: false, requset: { signal } }
        );
        return parseResponse(response);
      },
      abort: async (uploadId: string, signal?: AbortSignal) => {
        await this.reqi.delete(
          `/media/multipart/${encodeURIComponent(uploadId)}`,
          { parsed: false, request: { signal } }
        );
      }
    };
  }

  private async uploadVideoCoverImage(
    file: File,
    traceId?: string
  ): Promise<string | null> {
    const startedAt = Date.now();

    try {
      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.video_cover.start',
        traceId,
        entityType: 'upload',
        payload: getFileTelemetryPayload(file)
      });

      const coverFile = await this.createVideoCoverFile(file);

      if (!coverFile) {
        recordTelemetryEvent({
          category: 'upload',
          name: 'upload.video_cover.skipped',
          level: 'warn',
          traceId,
          entityType: 'upload',
          payload: {
            ...getFileTelemetryPayload(file),
            elapsedMs: Date.now() - startedAt,
            reason: 'cover_not_created'
          }
        });
        return null;
      }

      const uploadTarget = await this.createUploadTarget(
        coverFile,
        false,
        traceId
      );
      await this.uploadFileToMinio(
        uploadTarget.uploadUrl,
        coverFile,
        undefined,
        {
          traceId,
          source: 'video_cover',
          objectName: uploadTarget.objectName
        }
      );

      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.video_cover.success',
        traceId,
        entityType: 'upload',
        payload: {
          ...getFileTelemetryPayload(coverFile),
          elapsedMs: Date.now() - startedAt
        }
      });

      return uploadTarget.objectName;
    } catch (error) {
      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.video_cover.failed',
        level: 'warn',
        traceId,
        entityType: 'upload',
        payload: {
          ...getFileTelemetryPayload(file),
          elapsedMs: Date.now() - startedAt,
          ...getTelemetryErrorPayload(error)
        }
      });
      console.warn('[ChatSDK] Failed to upload video cover image:', error);
      return null;
    }
  }

  private async createVideoCoverFile(file: File): Promise<File | null> {
    const thumbnailDataUrl = await getVideoThumbnail(file, {
      timeoutMs: VIDEO_UPLOAD_COVER_TIMEOUT_MS
    });

    if (!thumbnailDataUrl) {
      return null;
    }

    return this.dataUrlToFile(
      thumbnailDataUrl,
      this.getVideoCoverFileName(file.name)
    );
  }

  private getVideoCoverFileName(fileName: string): string {
    const baseName = fileName.replace(/\.[^.]*$/, '') || 'video';

    return `${baseName}-cover.jpg`;
  }

  private dataUrlToFile(dataUrl: string, fileName: string): File | null {
    const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/);

    if (!match) {
      return null;
    }

    const mimeType = match[1] || 'image/jpeg';
    const isBase64 = Boolean(match[2]);
    const data = match[3] || '';
    const binaryString = isBase64 ? atob(data) : decodeURIComponent(data);
    const bytes = new Uint8Array(binaryString.length);

    for (let index = 0; index < binaryString.length; index += 1) {
      bytes[index] = binaryString.charCodeAt(index);
    }

    return new File([bytes], fileName, { type: mimeType });
  }

  private getImageDimensions(file: File): Promise<{
    width?: number;
    height?: number;
  }> {
    return new Promise(resolve => {
      const image = new Image();
      const objectUrl = URL.createObjectURL(file);

      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve({
          width: image.naturalWidth,
          height: image.naturalHeight
        });
      };

      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve({});
      };

      image.src = objectUrl;
    });
  }

  private getVideoDimensions(file: File): Promise<{
    width?: number;
    height?: number;
  }> {
    return new Promise(resolve => {
      const video = document.createElement('video');
      const objectUrl = URL.createObjectURL(file);

      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        URL.revokeObjectURL(objectUrl);
        resolve({
          width: video.videoWidth,
          height: video.videoHeight
        });
      };

      video.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve({});
      };

      video.src = objectUrl;
    });
  }

  private async getFileDimensions(file: File): Promise<{
    width?: number;
    height?: number;
  }> {
    if (file.type.startsWith('image/')) {
      return this.getImageDimensions(file);
    }

    if (file.type.startsWith('video/')) {
      return this.getVideoDimensions(file);
    }

    return {};
  }

  private getPreviewDimensions(dimensions: {
    width?: number;
    height?: number;
  }): {
    previewWidth?: number;
    previewHeight?: number;
  } {
    const PREVIEW_MAX_WIDTH = 265;
    const PREVIEW_MAX_HEIGHT = 300;
    const { width, height } = dimensions;

    if (!width || !height) {
      return {};
    }

    const scale = Math.min(
      PREVIEW_MAX_WIDTH / width,
      PREVIEW_MAX_HEIGHT / height,
      1
    );

    return {
      previewWidth: Math.round(width * scale),
      previewHeight: Math.round(height * scale)
    };
  }

  async probeConnection(timeoutMs = 8000): Promise<boolean> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const token = getAuthToken() || this.token;
      const baseUrl = this.apiUrl.replace(/\/$/, '');
      const response = await fetch(
        `${baseUrl}/topics?page=1&limit=1&_=${Date.now()}`,
        {
          cache: 'no-store',
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          signal: controller.signal
        }
      );

      return response.status < 500;
    } catch (error) {
      console.warn('Chat HTTP health probe failed:', error);
      return false;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async probeNetworkReachability(
    signal: AbortSignal
  ): Promise<NetworkReachabilityProbeResult> {
    // Проверка сети не читает топики и не обращается к базе данных.
    const url = new URL('/live-health', this.apiUrl);
    url.searchParams.set('_', String(Date.now()));
    const response = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      signal
    });
    return {
      // HTTP 4xx подтверждает доступность DNS, TLS и маршрута до сервера;
      // ошибка сервера означает недоступность самого эндпоинта.
      reachable: response.status < 500,
      httpStatus: response.status
    };
  }

  getDictationSocket(): Pick<
    Socket,
    'connected' | 'on' | 'off' | 'emit' | 'timeout'
  > | null {
    return this.socket?.connected ? this.socket : null;
  }

  connect(): Promise<void> {
    if (this.socket?.connected) return Promise.resolve();
    if (this.connectionPromise) {
      this.reconnectIfNeeded();
      return this.connectionPromise;
    }

    const attempt = this.socket
      ? this.waitForReconnection(this.socket)
      : this.openConnection();
    this.connectionPromise = attempt;
    const clearAttempt = () => {
      if (this.connectionPromise === attempt) this.connectionPromise = null;
    };
    void attempt.then(clearAttempt, clearAttempt);
    return attempt;
  }

  private waitForReconnection(socket: Socket): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timeout);
        socket.off('connect', onConnect);
        if (this.cancelConnectionAttempt === cancel)
          this.cancelConnectionAttempt = null;
        if (error) reject(error);
        else resolve();
      };
      const onConnect = () => finish();
      const cancel = () =>
        finish(new DOMException('Подключение чата отменено', 'AbortError'));
      const timeout = setTimeout(
        () => finish(new Error('Истекло время восстановления соединения чата')),
        30000
      );
      this.cancelConnectionAttempt = cancel;
      socket.once('connect', onConnect);
      this.reconnectIfNeeded();
    });
  }

  getReconnectAttemptId(): string | undefined {
    return this.socketAttempt?.id;
  }

  private getSocketAttemptTiming() {
    const attempt = this.socketAttempt;
    return attempt
      ? {
          reconnectAttemptId: attempt.id,
          attemptElapsedMs: Math.round(performance.now() - attempt.startedAt)
        }
      : {};
  }

  private beginSocketAttempt(socket: Socket, reason: string): void {
    const id = createTelemetryTraceId('ws');
    this.socketAttempt = { id, startedAt: performance.now() };
    const query = socket.io.opts.query;
    socket.io.opts.query = {
      ...(typeof query === 'string'
        ? Object.fromEntries(new URLSearchParams(query))
        : query),
      reconnectAttemptId: id
    };
    recordTelemetryEvent({
      category: 'network',
      name: 'network.websocket.attempt_started',
      entityType: 'websocket',
      payload: { reconnectAttemptId: id, reason }
    });
  }

  private openConnection(): Promise<void> {
    return new Promise((resolve, reject) => {
      let authReconnectAttempted = false;
      let isSettled = false;
      let initialConnectionTimeout: ReturnType<typeof setTimeout> | null = null;

      const clearInitialConnectionTimeout = () => {
        if (!initialConnectionTimeout) return;

        clearTimeout(initialConnectionTimeout);
        initialConnectionTimeout = null;
        this.cancelConnectionAttempt = null;
      };

      const resolveOnce = () => {
        if (isSettled) return;

        isSettled = true;
        clearInitialConnectionTimeout();
        resolve();
      };

      const rejectOnce = (error: unknown) => {
        if (isSettled) return;

        isSettled = true;
        clearInitialConnectionTimeout();
        reject(error);
      };
      this.cancelConnectionAttempt = () =>
        rejectOnce(new DOMException('Подключение чата отменено', 'AbortError'));

      try {
        console.info('Socket.IO: Initializing chat connection', {
          wsUrl: this.wsUrl
        });

        const socket = io(this.wsUrl, {
          autoConnect: false,
          forceNew: true,
          transports: ['websocket', 'polling'],
          tryAllTransports: true,
          auth: cb => {
            cb({
              token: getAuthToken() || this.token
            });
          },

          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
          timeout: 30000
        });
        this.socket = socket;
        const managerListeners: Array<() => void> = [];
        const onManager = (
          event: string,
          listener: (...args: any[]) => void
        ) => {
          socket.io.on(event as any, listener);
          managerListeners.push(() => socket.io.off(event as any, listener));
        };
        let removeEngineListeners = () => {};
        const bindEngineListeners = () => {
          removeEngineListeners();
          const engine = socket.io.engine;
          if (!engine) return;
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.transport_open',
            entityType: 'websocket',
            payload: {
              transport: engine.transport.name,
              ...this.getSocketAttemptTiming()
            }
          });
          const onUpgrade = (transport: { name: string }) =>
            console.log('Socket.IO: Transport upgraded', {
              transport: transport.name
            });
          engine.on('upgrade', onUpgrade);
          removeEngineListeners = () => engine.off('upgrade', onUpgrade);
        };
        onManager('open', bindEngineListeners);
        this.removeConnectionListeners = () => {
          removeEngineListeners();
          managerListeners.forEach(remove => remove());
          socket.removeAllListeners();
        };

        initialConnectionTimeout = setTimeout(() => {
          rejectOnce(
            new Error(
              `Socket.IO: Initial connection timed out for ${this.wsUrl}`
            )
          );
        }, 30000);

        this.ws.setSocket(this.socket);

        this.socket.on('userAccessUpdated', () => {
          void refreshChatAccess();
        });
        this.socket.on(
          'authError',
          async (authError: {
            status?: number;
            code?: string;
            message?: string;
          }) => {
            if (authError?.status === 401) {
              if (this.authRecoveryInFlight || this.socket !== socket) return;
              this.authRecoveryInFlight = true;
              const { reconnectAttemptId } = this.getSocketAttemptTiming();
              const refreshStartedAt = performance.now();
              let outcome = 'no_token';
              try {
                const refreshed = await tryRefreshErpSession();
                if (this.socket !== socket || isChatSessionEnding()) return;

                if (refreshed?.token) {
                  outcome = 'refreshed';
                  await this.updateAccessToken(refreshed.token);
                  return;
                }

                await handleConfirmedInactiveSession('websocket');
              } catch (error) {
                outcome = 'failed';
                console.warn(
                  'Socket.IO: Не удалось обновить токен, сессия сохранена',
                  error
                );
                this.socketReconnect.schedule('auth_refresh_unavailable');
              } finally {
                this.recordSocketSessionRefresh(
                  reconnectAttemptId,
                  refreshStartedAt,
                  outcome
                );
                this.authRecoveryInFlight = false;
                if (this.socket === socket && !socket.connected) {
                  this.socketReconnect.schedule('auth_refresh_unavailable');
                }
              }
              return;
            }

            if (authError?.status === 503) {
              console.warn('Socket.IO: Сервис авторизации временно недоступен');
              recordTelemetryEvent({
                category: 'network',
                name: 'network.websocket.auth_unavailable',
                level: 'warn',
                entityType: 'websocket',
                payload: { status: 503, phase: 'event' }
              });
            }
          }
        );
        this.socket.on('connect', () => {
          if (this.socket !== socket) return;
          this.socketReconnect.reset();
          this.socketHealthSupported = false;
          this.socketHealthFailures = 0;
          this.lastSocketHealthCheckAt = 0;
          this.socketHealthProbe = null;
          void refreshChatAccess();
          authReconnectAttempted = false;
          this.emitConnectionState(true);
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.connected',
            entityType: 'websocket',
            payload: {
              socketId: this.socket?.id,
              transport: this.socket?.io?.engine?.transport?.name,
              wsUrl: this.wsUrl,
              ...this.getSocketAttemptTiming()
            }
          });
          console.log('Socket.IO: Connected to chat server', {
            socketId: this.socket?.id,
            transport: this.socket?.io?.engine?.transport?.name,
            wsUrl: this.wsUrl
          });
          resolveOnce();
        });

        this.socket.on('connectionReady', () => {
          if (this.socket !== socket || !socket.connected) return;
          this.socketHealthSupported = true;
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.application_ready',
            entityType: 'websocket',
            payload: {
              transport: socket.io.engine?.transport?.name,
              ...this.getSocketAttemptTiming()
            }
          });
        });

        this.socket.on('connect_error', async error => {
          if (this.socket !== socket || isChatSessionEnding()) return;
          const authStatus = (error as { data?: { status?: number } })?.data
            ?.status;

          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.connect_error',
            level: 'error',
            entityType: 'websocket',
            payload: {
              wsUrl: this.wsUrl,
              authStatus,
              active: socket.active,
              transport: socket.io.engine?.transport?.name,
              errorKind: authStatus
                ? 'auth'
                : error.message === 'timeout'
                  ? 'timeout'
                  : 'connection_error',
              ...this.getSocketAttemptTiming()
            }
          });

          if (authStatus === 503) {
            console.warn(
              'Socket.IO: Сервис авторизации временно недоступен, сессия сохранена'
            );
            this.emitConnectionState(false);
            this.socketReconnect.schedule('auth_unavailable');
            rejectOnce(error);
            return;
          }

          if (isAuthError(error)) {
            if (this.authRecoveryInFlight) return;
            if (authReconnectAttempted) {
              if (
                !(await handleConfirmedInactiveSession('websocket')) &&
                this.socket === socket
              ) {
                authReconnectAttempted = false;
                this.socketReconnect.schedule('auth_refresh_unavailable');
              }
              rejectOnce(error);
              return;
            }
            authReconnectAttempted = true;
            this.authRecoveryInFlight = true;
            const { reconnectAttemptId } = this.getSocketAttemptTiming();
            const refreshStartedAt = performance.now();
            let outcome = 'no_token';

            try {
              const refreshed = await tryRefreshErpSession();
              if (this.socket !== socket || isChatSessionEnding()) return;

              if (refreshed?.token && this.socket) {
                outcome = 'refreshed';
                this.token = refreshed.token;
                this.socket.auth = { token: refreshed.token };
                console.warn(
                  'Socket.IO: Retrying initial connection after token refresh'
                );
                this.beginSocketAttempt(socket, 'auth-refresh');
                socket.connect();
                return;
              }

              if (!(await handleConfirmedInactiveSession('websocket')))
                authReconnectAttempted = false;
              rejectOnce(error);
            } catch (refreshError) {
              outcome = 'failed';
              authReconnectAttempted = false;
              console.warn(
                'Socket.IO: Сервис обновления токена недоступен, сессия сохранена',
                refreshError
              );
              this.emitConnectionState(false);
              rejectOnce(error);
            } finally {
              this.recordSocketSessionRefresh(
                reconnectAttemptId,
                refreshStartedAt,
                outcome
              );
              this.authRecoveryInFlight = false;
              if (this.socket === socket && !socket.connected) {
                this.socketReconnect.schedule('auth_refresh_unavailable');
              }
            }
            return;
          }

          console.error('Socket.IO: Connection error:', error, {
            wsUrl: this.wsUrl,
            transport: this.socket?.io?.engine?.transport?.name,
            readyState: this.socket?.io?.engine?.readyState
          });
          this.emitConnectionState(false);
          if (!isAuthError(error))
            this.socketReconnect.schedule('connect_error');
        });

        this.socket.on('disconnect', (reason, detail) => {
          this.socketHealthProbe = null;
          this.socketHealthSupported = false;
          this.emitConnectionState(false);
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.disconnected',
            level: 'warn',
            entityType: 'websocket',
            payload: {
              reason,
              ...socketCloseDiagnostics(detail),
              transport: this.socket?.io?.engine?.transport?.name,
              readyState: this.socket?.io?.engine?.readyState,
              reconnectAttemptId: this.getReconnectAttemptId()
            }
          });
          console.log('Socket.IO: Disconnected from chat server:', {
            reason,
            transport: this.socket?.io?.engine?.transport?.name,
            readyState: this.socket?.io?.engine?.readyState
          });
          if (reason === 'io server disconnect') {
            this.socketReconnect.schedule('server_disconnect');
          }
        });

        onManager('reconnect_attempt', attemptNumber => {
          this.beginSocketAttempt(socket, 'manager-retry');
          this.emitConnectionState(false);
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.reconnect_attempt',
            level: 'warn',
            entityType: 'websocket',
            payload: {
              attemptNumber,
              wsUrl: this.wsUrl,
              ...this.getSocketAttemptTiming()
            }
          });
          console.log(
            `Socket.IO: Attempting to reconnect (${attemptNumber})...`,
            {
              wsUrl: this.wsUrl,
              transport: this.socket?.io?.engine?.transport?.name,
              ...this.getSocketAttemptTiming()
            }
          );
        });

        onManager('reconnect', attemptNumber => {
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.transport_reconnected',
            entityType: 'websocket',
            payload: {
              attemptNumber,
              namespaceReady: false,
              socketId: this.socket?.id,
              transport: this.socket?.io?.engine?.transport?.name
            }
          });
          console.log(
            `Reconnected to chat server after ${attemptNumber} attempts`,
            {
              socketId: this.socket?.id,
              transport: this.socket?.io?.engine?.transport?.name
            }
          );
        });

        onManager('reconnect_error', error => {
          this.emitConnectionState(false);
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.reconnect_error',
            level: 'error',
            entityType: 'websocket',
            payload: {
              wsUrl: this.wsUrl,
              transport: this.socket?.io?.engine?.transport?.name,
              readyState: this.socket?.io?.engine?.readyState,
              errorKind:
                error.message === 'timeout' ? 'timeout' : 'transport_error',
              ...this.getSocketAttemptTiming()
            }
          });
          console.error('Reconnection error:', error, {
            wsUrl: this.wsUrl,
            transport: this.socket?.io?.engine?.transport?.name,
            readyState: this.socket?.io?.engine?.readyState
          });
        });

        onManager('reconnect_failed', () => {
          this.emitConnectionState(false);
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.reconnect_failed',
            level: 'error',
            entityType: 'websocket',
            payload: {
              wsUrl: this.wsUrl
            }
          });
          console.error('Reconnection failed after maximum attempts');
        });

        onManager('error', error => {
          this.emitConnectionState(false);
          console.error('Socket.IO manager error:', error, {
            wsUrl: this.wsUrl
          });
        });

        this.removeIncomingChatEvents?.();
        this.removeIncomingChatEvents = bindIncomingChatEvents(
          this.socket,
          event => {
            this.handleWebSocketEvent(event);
          }
        );
        this.beginSocketAttempt(socket, 'initial');
        socket.connect();
      } catch (error) {
        rejectOnce(error);
      }
    });
  }

  disconnect(): void {
    this.deliveryQueue.dispose();
    this.socketReconnect.reset();
    this.cancelConnectionAttempt?.();
    this.cancelConnectionAttempt = null;
    this.connectionPromise = null;
    this.socketHealthProbe = null;
    this.socketHealthSupported = false;
    this.removeIncomingChatEvents?.();
    this.removeIncomingChatEvents = null;
    this.removeAuthTokenListener?.();
    this.removeAuthTokenListener = null;
    if (this.socket) {
      this.emitConnectionState(false);
      this.socket.disconnect();
      this.removeConnectionListeners?.();
      this.removeConnectionListeners = null;
      this.socket = null;
    }
  }

  private recordSocketSessionRefresh(
    reconnectAttemptId: string | undefined,
    startedAt: number,
    outcome: string
  ): void {
    recordTelemetryEvent({
      category: 'network',
      name: 'network.websocket.session_refresh_completed',
      entityType: 'websocket',
      payload: {
        reconnectAttemptId,
        durationMs: Math.round(performance.now() - startedAt),
        outcome
      }
    });
  }

  async updateAccessToken(token: string): Promise<boolean> {
    if (isChatSessionEnding()) return false;
    this.token = token;

    if (!this.socket) {
      return true;
    }

    const socket = this.socket;
    socket.auth = { token };

    if (!socket.connected) {
      if (!socket.active) this.beginSocketAttempt(socket, 'token-update');
      socket.connect();
      return true;
    }

    try {
      const response = (await socket
        .timeout(5000)
        .emitWithAck('authenticate', { token })) as {
        success?: boolean;
        status?: number;
      };

      if (response?.success === true) return true;
    } catch (error) {
      console.warn('Socket.IO: Не удалось обновить токен соединения', error);
    }

    if (
      !isChatSessionEnding() &&
      this.socket === socket &&
      this.token === token
    ) {
      // При потере подтверждения сервер мог сохранить прежний токен сокета.
      socket.disconnect();
      this.beginSocketAttempt(socket, 'token-update');
      socket.connect();
    }
    return false;
  }

  private handleWebSocketEvent(rawEvent: any): void {
    if (rawEvent.type === WebSocketEventType.NEW_MESSAGE)
      this.deliveryQueue.enqueue([rawEvent.payload]);
    if (
      rawEvent.type === WebSocketEventType.CHANGE_MESSAGE &&
      ['NEW', 'CHANGE'].includes(rawEvent.payload?.type)
    )
      this.deliveryQueue.enqueue([rawEvent.payload.data]);
    if (rawEvent.type === WebSocketEventType.SYNC_REPLAY)
      this.deliveryQueue.enqueue(
        (rawEvent.payload?.events || [])
          .filter((event: any) =>
            ['message.new', 'message.change'].includes(event.eventType)
          )
          .map((event: any) => event.payload.data)
      );
    this.ws.handleWebSocketEvent(rawEvent);
  }

  subscribeToEvent<T extends WebSocketEventType>(
    type: T,
    handler: WebSocketEventHandler<T>
  ): void {
    this.ws.subscribeToEvent(type, handler);
  }

  unsubscribeFromEvent<T extends WebSocketEventType>(
    type: T,
    handler: WebSocketEventHandler<T>
  ): void {
    this.ws.unsubscribeFromEvent(type, handler);
  }

  sendWebSocketEvent<T extends WebSocketEventType>(
    type: T,
    payload: WebSocketEventPayloads[T]
  ): boolean {
    return this.ws.sendWebSocketEvent(type, payload);
  }

  sendWebSocketEventWithAck<T extends WebSocketEventType, R = unknown>(
    type: T,
    payload: WebSocketEventPayloads[T],
    timeoutMs?: number
  ): Promise<R> {
    return this.ws.sendWebSocketEventWithAck<T, R>(type, payload, timeoutMs);
  }

  isConnected(): boolean {
    return !!this.socket?.connected;
  }

  getConnectedSocketId(): string | undefined {
    return this.socket?.connected ? this.socket.id : undefined;
  }

  reconnectIfNeeded(): void {
    if (!this.socket || isChatSessionEnding() || this.authRecoveryInFlight) {
      return;
    }

    if (!this.socket.connected) {
      // Транспортные ошибки уже повторяет Manager; отказ namespace требует повтора.
      this.socketReconnect.schedule('resume_or_poll');
    }
  }

  async checkConnectionHealth(
    options: { canReconnect?: () => boolean } = {}
  ): Promise<void> {
    const socket = this.socket;
    if (!socket || isChatSessionEnding() || this.authRecoveryInFlight) return;
    if (!socket.connected) {
      this.socketReconnect.schedule('inactive_socket');
      return;
    }
    if (this.socketHealthProbe) return this.socketHealthProbe;
    if (
      !this.socketHealthSupported ||
      Date.now() - this.lastSocketHealthCheckAt <
        SOCKET_HEALTH_CHECK_INTERVAL_MS
    )
      return;

    this.lastSocketHealthCheckAt = Date.now();
    const socketId = socket.id;
    const startedAt = performance.now();
    const isCurrentConnection = () =>
      this.socket === socket && socket.connected && socket.id === socketId;
    const probe = (async () => {
      try {
        const response = await socket
          .timeout(SOCKET_HEALTH_CHECK_TIMEOUT_MS)
          .emitWithAck('checkConnection');
        if (!isCurrentConnection()) return;
        if (response?.success !== true) {
          throw new Error('Сервер не подтвердил готовность соединения чата');
        }
        // HTTP/resume мог сбросить готовность UI без сбоя проверки сокета.
        this.emitConnectionState(true);
        if (this.socketHealthFailures > 0) {
          recordTelemetryEvent({
            category: 'network',
            name: 'network.websocket.health_recovered',
            entityType: 'websocket',
            payload: { durationMs: Math.round(performance.now() - startedAt) }
          });
        }
        this.socketHealthFailures = 0;
      } catch (error) {
        if (!isCurrentConnection()) return;
        this.socketHealthFailures++;
        this.emitConnectionState(false);
        recordTelemetryEvent({
          category: 'network',
          name: 'network.websocket.health_failed',
          level: 'warn',
          entityType: 'websocket',
          payload: {
            failures: this.socketHealthFailures,
            durationMs: Math.round(performance.now() - startedAt),
            ...getTelemetryErrorPayload(error)
          }
        });
        // Два подтверждённых сбоя защищают от лишнего reconnect на медленной сети.
        if (
          this.socketHealthFailures >= 2 &&
          (options.canReconnect?.() ?? true)
        ) {
          this.reconnectImmediatelyAfterNetworkRestore('socket-health');
        }
      }
    })();
    this.socketHealthProbe = probe;
    try {
      await probe;
    } finally {
      if (this.socketHealthProbe === probe) this.socketHealthProbe = null;
    }
  }

  reconnectImmediatelyAfterNetworkRestore(reason = 'network-restore'): void {
    const socket = this.socket;

    if (!socket || isChatSessionEnding() || this.authRecoveryInFlight) {
      return;
    }

    const now = Date.now();

    if (
      now - this.lastImmediateNetworkReconnectAt <
      IMMEDIATE_NETWORK_RECONNECT_THROTTLE_MS
    ) {
      return;
    }

    this.lastImmediateNetworkReconnectAt = now;
    this.socketReconnect.reset();
    console.info('Socket.IO: Reconnecting immediately after network restore');
    recordTelemetryEvent({
      category: 'network',
      name: 'network.websocket.immediate_reconnect',
      entityType: 'websocket',
      payload: {
        reason,
        wsUrl: this.wsUrl
      }
    });

    // При смене сети connected может быть устаревшим. Сбрасываем соединение и
    // задержку Manager, сохраняя подписки на события того же Socket.
    socket.disconnect();
    this.beginSocketAttempt(socket, reason);
    socket.connect();
  }

  async getUsers(params?: SearchParams): Promise<PaginatedResponse<User>> {
    return this.user.getUsers(params);
  }

  async createUser(userData: Partial<User>): Promise<User> {
    return this.user.createUser(userData);
  }

  async getUserProfile(userId: string): Promise<User> {
    return this.user.getUserProfile(userId);
  }

  getUserProfileDetails(userId: string) {
    return this.user.getUserProfileDetails(userId);
  }

  getYearReview(year: number) {
    return this.user.getYearReview(year);
  }

  updateUserAbout(about: string | null) {
    return this.user.updateUserAbout(about);
  }

  async updateUserProfile(
    userId: string,
    profileData: Partial<User>
  ): Promise<User> {
    return this.user.updateUserProfile(userId, profileData);
  }

  async removeUserStatusPreset(status: UserStatusValue): Promise<User> {
    return this.user.removeUserStatusPreset(status);
  }

  getCustomBackgrounds(kind: CustomBackgroundKind) {
    return this.user.getCustomBackgrounds(kind);
  }

  getCustomBackground(kind: CustomBackgroundKind, id: string) {
    return this.user.getCustomBackground(kind, id);
  }

  saveCustomBackground(
    kind: CustomBackgroundKind,
    image: CustomBackgroundImage
  ) {
    return this.user.saveCustomBackground(kind, image);
  }

  deleteCustomBackground(kind: CustomBackgroundKind, id: string) {
    return this.user.deleteCustomBackground(kind, id);
  }

  async getRecentTopics(userId: string): Promise<Topic[]> {
    return this.user.getRecentTopics(userId);
  }

  async authenticateUser(credentials: {
    email: string;
    password: string;
  }): Promise<{ user: User; token: string }> {
    const result = await this.auth.authenticateUser(credentials);

    this.token = result.token;
    this.reqi = this.createReqiInstance();

    this.auth = new ChatAuth(this.apiUrl, this.token);

    return result;
  }

  async getTopics(params?: TopicQuery): Promise<PaginatedResponse<ITopic>> {
    return this.topic.getTopics(params);
  }

  syncTopics(state: import('../../utils/topic-sync').TopicSyncState) {
    return this.topic.syncTopics(state);
  }

  getAllTopics(options?: TopicPagesOptions): Promise<ITopic[]> {
    return this.topic.getAllTopics(options);
  }

  async getChatFolders(): Promise<ChatFolder[]> {
    return this.chatFolder.getChatFolders();
  }

  async setChatFolderAiItem(
    folderId: string,
    item: AiFolderItem,
    included: boolean
  ): Promise<ChatFolder> {
    return this.chatFolder.setChatFolderAiItem(folderId, item, included);
  }

  async syncChatFolders(): Promise<ChatFolder[]> {
    return this.chatFolder.syncChatFolders();
  }

  async setChatFolderTopic(
    folderId: string,
    topicId: string,
    included: boolean
  ): Promise<ChatFolder> {
    return this.chatFolder.setChatFolderTopic(folderId, topicId, included);
  }

  async createChatFolder(
    payload: CreateChatFolderPayload
  ): Promise<ChatFolder> {
    return this.chatFolder.createChatFolder(payload);
  }

  async updateChatFolder(
    folderId: string,
    payload: SaveChatFolderPayload
  ): Promise<ChatFolder> {
    return this.chatFolder.updateChatFolder(folderId, payload);
  }

  async deleteChatFolder(folderId: string): Promise<void> {
    return this.chatFolder.deleteChatFolder(folderId);
  }

  async reorderChatFolders(
    scope: ChatFolderScope,
    folderIds: string[]
  ): Promise<ChatFolder[]> {
    return this.chatFolder.reorderChatFolders(scope, folderIds);
  }

  async createTopic(topicData: { peerId: string }): Promise<Topic> {
    return await this.topic.createTopic(topicData);
  }

  async deleteTopic(topicId: string): Promise<void> {
    return await this.topic.deleteTopic(topicId);
  }

  async togglePinTopic(topicId: string): Promise<TopicSetting> {
    return await this.topic.togglePinTopic(topicId);
  }

  async toggleMuteTopic(topicId: string): Promise<TopicSetting> {
    return await this.topic.toggleMuteTopic(topicId);
  }

  async setTopicMarkedUnread(
    topicId: string,
    isMarkedUnread: boolean
  ): Promise<TopicSetting> {
    return await this.topic.setTopicMarkedUnread(topicId, isMarkedUnread);
  }

  async getTopicSettings(
    topicId: string,
    userId: string
  ): Promise<TopicSetting> {
    return await this.topic.getTopicSettings(topicId, userId);
  }

  async updateTopicSettings(
    topicId: string,
    userId: string,
    settings: Partial<TopicSetting>
  ): Promise<TopicSetting> {
    return await this.topic.updateTopicSettings(topicId, userId, settings);
  }

  async leaveTopic(topicId: string): Promise<void> {
    return await this.topic.leaveTopic(topicId);
  }

  async getTopicById(topicId: string): Promise<Topic> {
    return await this.topic.getTopicById(topicId);
  }

  async getTopicParticipants(topicId: string): Promise<User[]> {
    return await this.topic.getTopicParticipants(topicId);
  }

  async createDMWithUser(peerId: string): Promise<Topic> {
    return await this.topic.createDMWithUser(peerId);
  }

  async updateTopic(
    topicId: string,
    topicData: Partial<{
      title?: string;
      description?: string;
      avatarUrl?: string;
    }>
  ): Promise<Topic> {
    return await this.topic.updateTopic(topicId, topicData);
  }

  async joinTopic(topicId: string): Promise<void> {
    this.ws.sendWebSocketEvent(WebSocketEventType.JOIN_TOPIC, { topicId });
  }

  async createGroup(groupData: {
    title: string;
    description?: string;
    avatarUrl?: string;
    memberIds: string[];
    admins: string[];
  }): Promise<Group> {
    return await this.group.createGroup(groupData);
  }

  async deleteGroup(groupId: string): Promise<void> {
    return await this.group.deleteGroup(groupId);
  }

  async getGroup(
    groupId: string
  ): Promise<{ group: Group; members: PaginatedResponse<User> }> {
    const topic = await this.group.getGroup(groupId);
    return topic;
  }

  async updateGroup(
    groupId: string,
    groupData: Partial<{
      title: string;
      description?: string;
      avatarUrl?: string;
      memberIds: string[];
      admins: string[];
    }>
  ): Promise<Group> {
    return await this.group.updateGroup(groupId, groupData);
  }

  async leaveGroup(groupId: string): Promise<void> {
    return await this.group.leaveGroup(groupId);
  }

  async addGroupMembers(groupId: string, userIds: string[]): Promise<User[]> {
    return await this.group.addGroupMembers(groupId, userIds);
  }

  async removeGroupMember(
    groupId: string,
    userId: string
  ): Promise<{ success: boolean }> {
    const result = await this.group.removeGroupMember(groupId, userId);

    if (typeof result === 'number') {
      return { success: result > 0 };
    }
    return result;
  }

  async promoteToAdmin(
    groupId: string,
    userId: string
  ): Promise<{ success: boolean }> {
    return await this.group.promoteToAdmin(groupId, userId);
  }

  async demoteFromAdmin(
    groupId: string,
    userId: string
  ): Promise<{ success: boolean }> {
    return await this.group.demoteFromAdmin(groupId, userId);
  }

  async addUsersToGroup(
    groupId: string,
    userIds: string[]
  ): Promise<{ success: boolean; addedMembers: User[] }> {
    return await this.group.addUsersToGroup(groupId, userIds);
  }

  async removeUserFromGroup(
    groupId: string,
    userId: string
  ): Promise<{ success: boolean }> {
    const result = await this.group.removeUserFromGroup(groupId, userId);

    if (typeof result === 'number') {
      return { success: result > 0 };
    }
    return result;
  }

  async editGroup(
    groupId: string,
    groupData: Partial<{
      title: string;
      description?: string;
      avatarUrl?: string;
      memberIds: string[];
      admins: string[];
    }>
  ): Promise<Group> {
    return await this.group.editGroup(groupId, groupData);
  }

  async getMessages(
    topicId: string,
    opts?: {
      limit?: number;
      lastMessageId?: string;
      afterMessageId?: string;
      newMessages?: boolean;
      fresh?: boolean;
    }
  ): Promise<Message[]> {
    const messages = await this.message.getMessages(topicId, opts);
    this.deliveryQueue.enqueue(messages as IMessage[]);
    return messages;
  }

  async getTopicMedia(
    topicId: string,
    opts?: TopicAttachmentsOptions
  ): Promise<TopicAttachmentsPage> {
    return await this.message.getTopicMedia(topicId, opts);
  }

  async getTopicFiles(
    topicId: string,
    opts?: TopicAttachmentsOptions
  ): Promise<TopicAttachmentsPage> {
    return await this.message.getTopicFiles(topicId, opts);
  }

  async getPinnedMessages(topicId: string): Promise<Message[]> {
    return await this.message.getPinnedMessages(topicId);
  }

  getPinComments(
    topicId: string
  ): Promise<{ version: number; comments: PinComment[] }> {
    return this.message.getPinComments(topicId);
  }

  getLinkPreview(url: string) {
    return this.message.getLinkPreview(url);
  }

  sendPinCommentCommand(
    topicId: string,
    command: PinCommentCommand
  ): Promise<PinCommentAck> {
    return this.message.sendPinCommentCommand(topicId, command);
  }

  async getCallHistory(opts?: {
    page?: number;
    limit?: number;
  }): Promise<CallHistoryResponse> {
    return await this.message.getCallHistory(opts);
  }

  async getAroundMessage(messageId: string): Promise<Message[]> {
    const messages = await this.message.getAroundMessage(messageId);
    this.deliveryQueue.enqueue(messages as IMessage[]);
    return messages;
  }

  async editMessage(
    topicId: string,
    messageId: string,
    content: string
  ): Promise<Message> {
    return await this.message.editMessage(topicId, messageId, content);
  }

  async deleteMessage(topicId: string, messageId: string): Promise<void> {
    return await this.message.deleteMessage(topicId, messageId);
  }

  async clearTopicHistory(topicId: string): Promise<void> {
    return await this.message.clearTopicHistory(topicId);
  }

  async toggleMessageReaction(
    topicId: string,
    messageId: string,
    emoji: string
  ): Promise<{ success: boolean }> {
    return await this.message.toggleMessageReaction(topicId, messageId, emoji);
  }

  async markMessagesAsRead(
    topicId: string,
    messageIds: string[],
    reachedEnd = false
  ): Promise<void> {
    recordTelemetryEvent({
      category: 'chat',
      name: 'chat.read_receipt.emitted',
      entityType: 'topic',
      entityId: topicId,
      level: this.socket?.connected ? 'info' : 'warn',
      payload: {
        topicId,
        messageIds,
        messageCount: messageIds.length,
        lastReadMessageId: messageIds.at(-1),
        reachedEnd,
        socketConnected: !!this.socket?.connected,
        socketId: this.socket?.id,
        bufferedEventCount: this.socket?.sendBuffer?.length,
        deliveryConfirmed: false
      }
    });
    this.socket.emit(WebSocketEventType.READ_MESSAGE, {
      messageIds,
      topicId,
      reachedEnd
    });
  }

  async uploadFile(
    file: File,
    previewMeta?: MediaPreviewDimensions,
    onProgress?: (percent: number) => void,
    isMedia = false,
    telemetry?: UploadTelemetryContext
  ): Promise<{
    objectName: string;
    thumbnailObjectName: string | null;
    ex?: {
      width?: number;
      height?: number;
      previewWidth?: number;
      previewHeight?: number;
    };
  }> {
    const traceId = telemetry?.traceId || createTelemetryTraceId('upload');
    const startedAt = Date.now();
    const basePayload = {
      ...getFileTelemetryPayload(file),
      isMedia,
      topicId: telemetry?.topicId,
      messageId: telemetry?.messageId,
      fileId: telemetry?.fileId,
      source: telemetry?.source
    };

    recordTelemetryEvent({
      category: 'upload',
      name: 'upload.start',
      traceId,
      entityType: 'upload',
      entityId: telemetry?.messageId || telemetry?.fileId,
      payload: basePayload
    });

    const usedMultipart = shouldUseMultipartUpload(file);
    const multipartPersistenceKey =
      usedMultipart && telemetry?.messageId && telemetry.fileId !== undefined
        ? `${telemetry.messageId}:${telemetry.fileId}`
        : undefined;
    const multipartAbortController = multipartPersistenceKey
      ? new AbortController()
      : null;
    const abortFromCaller = (): void => multipartAbortController?.abort();

    if (multipartPersistenceKey && multipartAbortController) {
      this.multipartUploadAbortControllers.set(
        multipartPersistenceKey,
        multipartAbortController
      );

      if (telemetry?.signal?.aborted) {
        multipartAbortController.abort();
      } else {
        telemetry?.signal?.addEventListener('abort', abortFromCaller, {
          once: true
        });
      }
    }
    let lastReportedUploadProgress = -1;
    const reportUploadProgress = (percent: number): void => {
      const normalizedPercent = Math.max(0, Math.min(100, Math.round(percent)));

      if (normalizedPercent <= lastReportedUploadProgress) {
        return;
      }

      lastReportedUploadProgress = normalizedPercent;
      onProgress?.(normalizedPercent);
    };
    reportUploadProgress(0);
    let currentUploadStep = 'start';
    const releaseWebUpdateReload = deferWebUpdateReload();

    try {
      const videoCoverObjectNamePromise =
        isMedia && file.type.startsWith('video/')
          ? this.uploadVideoCoverImage(file, traceId)
          : Promise.resolve(null);

      currentUploadStep = 'target';
      const targetStartedAt = Date.now();
      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.target.start',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: basePayload
      });

      let uploadTarget: UploadTarget;

      if (usedMultipart) {
        currentUploadStep = 'multipart_upload';
        const { completed } = await uploadMultipartFile(
          file,
          this.createMultipartUploadTransport(isMedia, traceId),
          {
            onProgress: percent => {
              reportUploadProgress(percent);
            },
            persistenceKey: multipartPersistenceKey,
            signal: multipartAbortController?.signal || telemetry?.signal
          }
        );
        uploadTarget = {
          objectName: completed.objectName,
          uploadUrl: ''
        };
      } else {
        uploadTarget = await this.createUploadTarget(file, isMedia, traceId);
      }

      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.target.success',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          objectName: uploadTarget.objectName,
          elapsedMs: Date.now() - targetStartedAt
        }
      });

      currentUploadStep = 'storage_put';
      const minioStartedAt = Date.now();
      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.storage_put.start',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          objectName: uploadTarget.objectName
        }
      });

      if (!usedMultipart) {
        await this.uploadFileToMinio(
          uploadTarget.uploadUrl,
          file,
          reportUploadProgress,
          { ...telemetry, traceId, objectName: uploadTarget.objectName }
        );
      }

      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.storage_put.success',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          objectName: uploadTarget.objectName,
          elapsedMs: Date.now() - minioStartedAt
        }
      });

      currentUploadStep = 'video_cover';
      const videoCoverObjectName = await videoCoverObjectNamePromise;
      currentUploadStep = 'complete';
      const completeStartedAt = Date.now();

      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.complete.start',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          objectName: uploadTarget.objectName,
          hasVideoCover: Boolean(videoCoverObjectName)
        }
      });

      const response = await this.completeMediaUpload(
        {
          objectName: uploadTarget.objectName,
          originName: file.name,
          size: file.size,
          contentType: file.type || undefined,
          width: previewMeta?.width,
          height: previewMeta?.height,
          previewWidth: previewMeta?.previewWidth,
          previewHeight: previewMeta?.previewHeight,
          thumbnailObjectName: videoCoverObjectName || undefined,
          isMedia,
          clientTraceId: traceId
        },
        telemetry?.signal
      );
      const data = await response.json();
      if (usedMultipart) {
        removePersistedMultipartUpload(file, multipartPersistenceKey);
      }
      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.complete.success',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          objectName: data.objectName,
          thumbnailObjectName: data.thumbnailObjectName,
          elapsedMs: Date.now() - completeStartedAt
        }
      });

      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.success',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          objectName: data.objectName,
          totalElapsedMs: Date.now() - startedAt
        }
      });

      return {
        objectName: data.objectName,
        thumbnailObjectName: data.thumbnailObjectName,
        ex: data.ex
      };
    } catch (error) {
      recordTelemetryEvent({
        category: 'upload',
        name: 'upload.failed',
        level: 'error',
        traceId,
        entityType: 'upload',
        entityId: telemetry?.messageId || telemetry?.fileId,
        payload: {
          ...basePayload,
          failedStep: currentUploadStep,
          totalElapsedMs: Date.now() - startedAt,
          ...getTelemetryErrorPayload(error)
        }
      });
      throw error;
    } finally {
      releaseWebUpdateReload();
      telemetry?.signal?.removeEventListener('abort', abortFromCaller);

      if (
        multipartPersistenceKey &&
        this.multipartUploadAbortControllers.get(multipartPersistenceKey) ===
          multipartAbortController
      ) {
        this.multipartUploadAbortControllers.delete(multipartPersistenceKey);
      }
    }
  }

  async abortPendingMessageUploads(messageId: string): Promise<void> {
    if (!messageId) {
      return;
    }

    const scopePrefix = `${messageId}:`;

    this.multipartUploadAbortControllers.forEach((controller, scope) => {
      if (scope.startsWith(scopePrefix)) {
        controller.abort();
      }
    });

    const persistedUploads = getPersistedMultipartUploadsForScope(scopePrefix);

    await Promise.all(
      persistedUploads.map(async upload => {
        try {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 5000);

          try {
            await this.reqi.delete(
              `/media/multipart/${encodeURIComponent(upload.uploadId)}`,
              { parsed: false, request: { signal: controller.signal } }
            );
          } finally {
            window.clearTimeout(timeoutId);
          }
        } catch {
          // The server also expires unfinished multipart sessions. Removing
          // local state here prevents a user-deleted upload from resuming.
        } finally {
          removePersistedMultipartUploadByKey(upload.persistenceKey);
        }
      })
    );
  }

  async abortPendingFileUpload(
    messageId: string,
    fileId: string
  ): Promise<void> {
    if (!messageId || fileId === undefined || fileId === null) {
      return;
    }

    const scope = `${messageId}:${fileId}`;
    this.multipartUploadAbortControllers.get(scope)?.abort();
    const persistedUploads = getPersistedMultipartUploadsForScope(scope);

    await Promise.all(
      persistedUploads.map(async upload => {
        try {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 5000);

          try {
            await this.reqi.delete(
              `/media/multipart/${encodeURIComponent(upload.uploadId)}`,
              { parsed: false, request: { signal: controller.signal } }
            );
          } finally {
            window.clearTimeout(timeoutId);
          }
        } catch {
          // Cleanup is also retried by the server expiry worker.
        } finally {
          removePersistedMultipartUploadByKey(upload.persistenceKey);
        }
      })
    );
  }

  private getUploadErrorStatus(error: unknown): number | undefined {
    const candidate = Number(
      (error as { status?: unknown; response?: { status?: unknown } })
        ?.status ??
        (error as { response?: { status?: unknown } })?.response?.status
    );

    if (Number.isSafeInteger(candidate)) {
      return candidate;
    }

    const message = error instanceof Error ? error.message : String(error);
    const matchedStatus = message.match(/\b([45]\d{2})\b/);
    return matchedStatus ? Number(matchedStatus[1]) : undefined;
  }

  private isTransientUploadError(error: unknown): boolean {
    if ((error as { name?: unknown })?.name === 'AbortError') {
      return false;
    }

    const status = this.getUploadErrorStatus(error);
    return (
      status === undefined ||
      status === 408 ||
      status === 425 ||
      status === 429 ||
      status >= 500
    );
  }

  private waitForUploadRetry(
    attempt: number,
    signal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const error = new Error('Upload aborted');
        error.name = 'AbortError';
        reject(error);
        return;
      }

      const delay = Math.min(
        UPLOAD_RETRY_MAX_DELAY_MS,
        300 * 2 ** Math.min(attempt, 5)
      );
      const onAbort = (): void => {
        clearTimeout(timeoutId);
        const error = new Error('Upload aborted');
        error.name = 'AbortError';
        reject(error);
      };
      const timeoutId = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, delay);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async completeMediaUpload(
    payload: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<any> {
    let attempt = 0;

    for (;;) {
      try {
        return (await this.reqi.post<Media>('/media/upload', payload, {
          parsed: false,
          requset: { signal }
        })) as any;
      } catch (error) {
        if (!this.isTransientUploadError(error)) {
          throw error;
        }

        await this.waitForUploadRetry(attempt, signal);
        attempt += 1;
      }
    }
  }

  async updateMessageStatus(
    messageId: string,
    status: MessageStatus
  ): Promise<{ success: boolean }> {
    return await this.message.updateMessageStatus(messageId, status);
  }

  async searchMessages(
    query: string,
    params?: SearchParams
  ): Promise<PaginatedResponse<Message & { topic: Topic }>> {
    return await this.utils.searchMessages(query, params);
  }

  async searchTopics(
    query: string,
    params?: SearchParams
  ): Promise<PaginatedResponse<Topic>> {
    return await this.utils.searchTopics(query, params);
  }

  async getUnreadCounts(): Promise<{
    totalUnread: number;
    topicsUnread: { [topicId: string]: number };
  }> {
    return await this.utils.getUnreadCounts();
  }

  getConfig() {
    return getConfig();
  }

  async getLiveKitToken(
    roomId: string,
    diagnostics?: {
      traceId: string;
      callSessionId: string;
      connectionAttemptId: number;
    }
  ): Promise<string | null> {
    try {
      const query = new URLSearchParams({ roomId });
      if (diagnostics) {
        query.set('traceId', diagnostics.traceId);
        query.set('callSessionId', diagnostics.callSessionId);
        query.set(
          'connectionAttemptId',
          String(diagnostics.connectionAttemptId)
        );
      }
      const response = (await this.reqi.get<{ token: string }>(
        `/calls/livekit-token?${query.toString()}`,
        { parsed: false }
      )) as any;

      if (!response.ok) {
        throw new Error(
          await this.readErrorResponse(
            response,
            `Failed to fetch call token: ${response.status}`
          )
        );
      }

      const data = await response.json();
      return data.token;
    } catch (error) {
      console.error(
        `[LiveKit] Failed to fetch call token for room ${roomId}:`,
        error
      );
      return null;
    }
  }

  async getLiveKitCallStatus(
    roomId: string,
    options: { includeRoomState?: boolean; inviteToken?: string } = {}
  ): Promise<{
    active: boolean;
    topicId?: string | null;
    startTime?: number | null;
    roomReady?: boolean;
    participantCount?: number;
    wasAnswered?: boolean;
    groupMode?: boolean;
    elapsedDurationMs?: number;
  } | null> {
    try {
      const queryParams = new URLSearchParams({ roomId });
      if (options.includeRoomState) {
        queryParams.set('includeRoomState', 'true');
      }
      if (options.inviteToken) {
        queryParams.set('invite', options.inviteToken);
      }

      const response = (await this.reqi.get<{
        active: boolean;
        topicId?: string | null;
        startTime?: number | null;
        roomReady?: boolean;
        participantCount?: number;
        wasAnswered?: boolean;
        groupMode?: boolean;
        elapsedDurationMs?: number;
      }>(`/calls/status?${queryParams.toString()}`, {
        parsed: false
      })) as any;
      return await response.json();
    } catch (error) {
      console.error('[LiveKit] Failed to fetch call status:', error);
      return null;
    }
  }

  async createGroupCallInvite(roomId: string): Promise<{
    inviteToken: string;
    roomId: string;
    topicId?: string | null;
  } | null> {
    try {
      const response = (await this.reqi.get<{
        invite: {
          inviteToken: string;
          roomId: string;
          topicId?: string | null;
        };
      }>(`/calls/invite-link?roomId=${encodeURIComponent(roomId)}`, {
        parsed: false
      })) as any;
      const data = await response.json();
      return data.invite || null;
    } catch (error) {
      console.error('[LiveKit] Failed to create invite link:', error);
      return null;
    }
  }

  async getGroupCallInvitePreview(
    roomId: string,
    inviteToken: string
  ): Promise<{
    roomId: string;
    topicId?: string | null;
    title: string;
    avatarUrl?: string | null;
    startTime?: number | null;
    elapsedDurationMs?: number;
    participantCount: number;
    members: User[];
  } | null> {
    const started = Date.now();
    try {
      const response = (await this.reqi.get<{
        preview: {
          roomId: string;
          topicId?: string | null;
          title: string;
          avatarUrl?: string | null;
          startTime?: number | null;
          elapsedDurationMs?: number;
          participantCount: number;
          members: User[];
        };
      }>(
        `/calls/invite-preview?roomId=${encodeURIComponent(roomId)}&invite=${encodeURIComponent(inviteToken)}`,
        { parsed: false }
      )) as any;
      const data = await response.json();
      if (data.preview?.roomId !== roomId) {
        throw new CallInvitePreviewError('unavailable');
      }
      recordTelemetryEvent({
        name: 'call.invite.preview',
        category: 'call',
        entityType: 'call',
        entityId: roomId,
        payload: { result: 'ready', elapsedMs: Date.now() - started }
      });
      return data.preview;
    } catch (error) {
      const status =
        error &&
        typeof error === 'object' &&
        typeof (error as { status?: unknown }).status === 'number'
          ? (error as { status: number }).status
          : undefined;
      const reason =
        status === 404 || status === 410
          ? 'ended'
          : status === 400 || status === 401 || status === 403
            ? 'invalid'
            : 'unavailable';
      recordTelemetryEvent({
        name: 'call.invite.preview',
        category: 'call',
        level: 'warn',
        entityType: 'call',
        entityId: roomId,
        payload: {
          result: reason,
          httpStatus: status,
          elapsedMs: Date.now() - started
        }
      });
      throw new CallInvitePreviewError(reason);
    }
  }

  async getInviteLiveKitToken(
    roomId: string,
    inviteToken: string,
    diagnostics?: {
      traceId: string;
      callSessionId: string;
      connectionAttemptId: number;
    }
  ): Promise<string | null> {
    try {
      const query = new URLSearchParams({ roomId, invite: inviteToken });
      if (diagnostics) {
        query.set('traceId', diagnostics.traceId);
        query.set('callSessionId', diagnostics.callSessionId);
        query.set(
          'connectionAttemptId',
          String(diagnostics.connectionAttemptId)
        );
      }
      const response = (await this.reqi.get<{ token: string }>(
        `/calls/invite-livekit-token?${query.toString()}`,
        { parsed: false }
      )) as any;
      const data = await response.json();
      return data.token;
    } catch (error) {
      console.error('[LiveKit] Failed to fetch invite call token:', error);
      return null;
    }
  }
}
