import { MediaType } from '@pksep/zod-shared-chat';
import {
  readChatClipboardContent,
  readNativeChatClipboardContent
} from '../utils/chat-clipboard';
import { AI_MAX_ATTACHMENT_BYTES } from './aiAttachmentLimits';
import { readChatClipboardMediaFile } from './useChatClipboard';
import { readResponseBlobWithinLimit } from './useMediaBlobCache';

const imageUnavailable =
  'Не удалось прочитать скопированную картинку. Сохраните её и выберите через скрепку.';

async function readWebImage(
  source: string,
  signal: AbortSignal
): Promise<File> {
  let blob: Blob;
  const data = /^data:(image\/[\w.+-]+);base64,/i.exec(source);

  if (data) {
    const encoded = source.slice(data[0].length);
    if (encoded.length > Math.ceil(AI_MAX_ATTACHMENT_BYTES / 3) * 4)
      throw new Error('Скопированная картинка превышает ограничение 50 МБ.');

    let decoded: string;
    try {
      decoded = atob(encoded);
    } catch {
      throw new Error(imageUnavailable);
    }

    const bytes = new Uint8Array(decoded.length);
    for (let index = 0; index < decoded.length; index++)
      bytes[index] = decoded.charCodeAt(index);

    blob = new Blob([bytes], { type: data[1] });
  } else {
    let url: URL;
    try {
      url = new URL(source);
    } catch {
      throw new Error(imageUnavailable);
    }

    if (
      !['https:', 'http:', 'blob:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error(imageUnavailable);

    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    }).catch(() => {
      throw new Error(imageUnavailable);
    });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.toLowerCase().startsWith('image/')
    )
      throw new Error(imageUnavailable);

    const image = await readResponseBlobWithinLimit(
      response,
      AI_MAX_ATTACHMENT_BYTES
    );
    if (!image)
      throw new Error('Скопированная картинка превышает ограничение 50 МБ.');

    blob = image;
  }

  const mimeType = blob.type.split(';')[0];
  const extension = mimeType.slice('image/'.length).split('+')[0];

  return new File([blob], `image.${extension}`, {
    type: mimeType
  });
}

export function readAiClipboardImage(
  data: DataTransfer,
  signal: AbortSignal
): Promise<File> | null {
  if (data.files.length > 1) return null;

  const html = data.getData('text/html');
  const content =
    (html.includes('data-sep-chat-clipboard') &&
      readChatClipboardContent(html)) ||
    readNativeChatClipboardContent(data.getData('text/plain'));
  if (content) {
    if (content.kind === 'sticker' || content.media.type !== MediaType.Image)
      return null;
    const preview = data.files[0];

    return readChatClipboardMediaFile(content, signal).catch(
      (error: unknown) => {
        if (preview?.type.startsWith('image/')) return preview;
        throw error;
      }
    );
  }

  if (data.files.length || !/<img\b/i.test(html)) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const images = template.content.querySelectorAll('img');
  if (images.length !== 1 || template.content.textContent?.trim()) return null;

  const src = images[0].getAttribute('src');

  return src ? readWebImage(src, signal) : null;
}
