import { Clipboard } from '@capacitor/clipboard';
import { Capacitor } from '@capacitor/core';
import { MediaType } from '@pksep/zod-shared-chat';
import { showErrorNotification } from '../composables/useNotifications';
import { loadChatClipboardMedia } from './chat-clipboard-media';
import {
  CHAT_CLIPBOARD_CONTENT_TYPE,
  CHAT_CLIPBOARD_FILE_TYPE,
  MAX_CHAT_CLIPBOARD_BYTES,
  readChatClipboardContent,
  readChatClipboardJson,
  readNativeChatClipboardContent,
  usesNativeChatMediaClipboard,
  type ChatClipboardContent
} from '../utils/chat-clipboard';
import type { CopiedSticker } from '../utils/stickers';

type CopiedAttachment = { content: ChatClipboardContent; original?: Blob };

const readClipboardAttachment = async (
  items: ClipboardItem[]
): Promise<CopiedAttachment | null> => {
  for (const item of items) {
    let content: ChatClipboardContent | null = null;
    if (item.types.includes(CHAT_CLIPBOARD_CONTENT_TYPE))
      content = readChatClipboardJson(
        await (await item.getType(CHAT_CLIPBOARD_CONTENT_TYPE)).text()
      );
    if (!content && item.types.includes('text/html'))
      content = readChatClipboardContent(
        await (await item.getType('text/html')).text()
      );
    if (!content) continue;
    if (
      content.kind !== 'sticker' &&
      item.types.includes(CHAT_CLIPBOARD_FILE_TYPE)
    ) {
      const original = await item.getType(CHAT_CLIPBOARD_FILE_TYPE);
      if (!original.size || original.size > MAX_CHAT_CLIPBOARD_BYTES)
        throw new Error('Вложение слишком большое для вставки');
      return { content, original };
    }
    return { content };
  }
  return null;
};

// Один ClipboardItem может содержать несколько представлений одного файла.
const readClipboardFile = async (item: ClipboardItem): Promise<File | null> => {
  const type = item.types.find(
    type =>
      /^(image|video|audio|application)\//.test(type) &&
      type !== 'application/rtf'
  );
  if (!type) return null;
  const blob = await item.getType(type);
  if (blob instanceof File) return blob;
  if (!blob.size) return null;
  const [kind, subtype] = type.split('/');
  const extension = subtype.split('+')[0];
  const name = kind === 'application' ? 'file' : kind;
  return new File([blob], `${name}.${extension}`, { type });
};

export async function readComposerClipboard(
  readText: () => Promise<string>
): Promise<CopiedAttachment | { files: File[] } | { text: string }> {
  if (!Capacitor.isNativePlatform() && navigator.clipboard?.read) {
    const items = await navigator.clipboard.read();
    // У фото из чата есть и оригинал, и PNG-превью, и текст с именем файла.
    const copied = await readClipboardAttachment(items);
    if (copied) return copied;

    const files = (await Promise.all(items.map(readClipboardFile))).filter(
      (file): file is File => !!file
    );
    if (files.length) return { files };
    const plain = items.find(item => item.types.includes('text/plain'));
    if (plain) {
      const blob = await plain.getType('text/plain');
      if (blob instanceof File) return { files: [blob] };
      return { text: await blob.text() };
    }
    if (items.length) return { text: '' };
  }
  const text = await readText();
  const content = readNativeChatClipboardContent(text);
  return content ? { content } : { text };
}

const readNativeClipboardAttachment =
  async (): Promise<ChatClipboardContent | null> => {
    if (!usesNativeChatMediaClipboard()) return null;
    const { value } = await Clipboard.read();
    return readNativeChatClipboardContent(value || '');
  };

export async function readChatClipboardMediaFile(
  content: Exclude<ChatClipboardContent, { kind: 'sticker' }>,
  signal: AbortSignal,
  copiedBlob?: Blob
): Promise<File> {
  let blob = copiedBlob;
  if (!blob && navigator.clipboard?.read) {
    try {
      const copied = await readClipboardAttachment(
        await navigator.clipboard.read()
      );
      if (
        copied?.content.kind === content.kind &&
        copied.content.media.id === content.media.id &&
        copied.content.media.path === content.media.path
      )
        blob = copied.original;
    } catch {
      // При недоступном чтении буфера используется исходный файл сервера.
    }
  }

  blob ??= await loadChatClipboardMedia(content, signal);

  return new File([blob], content.media.originName || 'file', {
    type: content.media.mimeType || blob.type
  });
}

export const bindChatClipboardPaste = (options: {
  getTargetElement: () => HTMLElement | null;
  getTopicId: () => string | undefined;
  canPasteSticker: () => boolean;
  canPasteMedia: () => boolean;
  onSticker: (sticker: CopiedSticker) => void;
  onKeyboardSticker: (file: File) => void;
  onMedia: (payload: { file: File; isMedia: boolean }) => void;
}) => {
  const requests = new Set<AbortController>();
  let disposed = false;
  const sendContent = (content: ChatClipboardContent, copiedBlob?: Blob) => {
    const root = options.getTargetElement();
    if (disposed || !root?.isConnected) return;
    const isSticker = content.kind !== 'media';
    if (!(isSticker ? options.canPasteSticker() : options.canPasteMedia())) {
      showErrorNotification(
        'В этом поле нельзя отправить скопированное вложение'
      );
      return;
    }
    if (content.kind === 'sticker') {
      options.onSticker(content.sticker);
      return;
    }
    const topicId = options.getTopicId();
    const controller = new AbortController();
    requests.add(controller);
    void (async () => {
      try {
        const file = await readChatClipboardMediaFile(
          content,
          controller.signal,
          copiedBlob
        );
        if (
          disposed ||
          root !== options.getTargetElement() ||
          topicId !== options.getTopicId()
        )
          return;
        if (!(isSticker ? options.canPasteSticker() : options.canPasteMedia()))
          return;
        if (content.kind === 'keyboard-sticker')
          options.onKeyboardSticker(file);
        else
          options.onMedia({
            file,
            isMedia: content.media.type !== MediaType.File
          });
      } catch (error) {
        if (!disposed && !controller.signal.aborted)
          showErrorNotification(
            error instanceof Error
              ? error.message
              : 'Не удалось вставить вложение'
          );
      } finally {
        requests.delete(controller);
      }
    })();
  };
  const handlePaste = (event: ClipboardEvent) => {
    const root = options.getTargetElement();
    if (
      event.defaultPrevented ||
      !root ||
      !event
        .composedPath()
        .some(
          target =>
            target instanceof Element &&
            root.contains(target) &&
            target.matches('.ProseMirror[contenteditable="true"]')
        )
    )
      return;
    const content =
      readChatClipboardContent(
        event.clipboardData?.getData('text/html') || ''
      ) ||
      readNativeChatClipboardContent(
        event.clipboardData?.getData('text/plain') || ''
      );
    if (!content) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    sendContent(content);
  };
  const pasteFromClipboard = async (): Promise<boolean> => {
    const root = options.getTargetElement();
    const topicId = options.getTopicId();
    if (disposed || !root?.isConnected) return false;
    try {
      const nativeContent = await readNativeClipboardAttachment();
      if (nativeContent) {
        if (
          !disposed &&
          root === options.getTargetElement() &&
          topicId === options.getTopicId()
        )
          sendContent(nativeContent);
        return true;
      }
    } catch {
      // A normal text clipboard is not a chat-media reference.
    }
    if (!navigator.clipboard?.read) return false;
    try {
      const items = await navigator.clipboard.read();
      const copied = await readClipboardAttachment(items);
      if (copied) {
        if (
          !disposed &&
          root === options.getTargetElement() &&
          topicId === options.getTopicId()
        )
          sendContent(copied.content, copied.original);
        return true;
      }
    } catch {
      // Если чтение HTML недоступно, остаётся существующая вставка текста.
    }
    return false;
  };
  document.addEventListener('paste', handlePaste, true);
  const dispose = () => {
    disposed = true;
    document.removeEventListener('paste', handlePaste, true);
    for (const request of requests) request.abort();
    requests.clear();
  };
  return { dispose, pasteFromClipboard, pasteAttachment: sendContent };
};
