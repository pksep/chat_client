import type { IMedia } from '../components/interfaces/interfaces';
import { buildMediaObjectUrl } from '../utils/media-url';
import {
  AI_MAX_ATTACHMENT_BYTES,
  validateAiAttachments
} from './aiAttachmentLimits';
import { getConfig } from './useConfig';
import {
  ensureMediaObjectUrl,
  isInquiryFile,
  readResponseBlobWithinLimit
} from './useMediaBlobCache';

async function originalMediaUrl(media: IMedia): Promise<string | null> {
  if (isInquiryFile(media.path)) return ensureMediaObjectUrl(media.path);
  if (!media.path)
    return media.localPath?.startsWith('blob:') ? media.localPath : null;

  const { CHAT_PATH_TO_FILE_CDN, CHAT_API_DOMAIN } = getConfig();
  const cdn =
    CHAT_PATH_TO_FILE_CDN ||
    (CHAT_API_DOMAIN && `${CHAT_API_DOMAIN.replace(/\/+$/, '')}/media/object`);
  if (!cdn) return null;
  const base = new URL(cdn.replace(/\/+$/, '') + '/', window.location.href);
  const url = new URL(
    buildMediaObjectUrl(cdn, media.path),
    window.location.href
  );
  if (
    url.origin !== base.origin ||
    !url.pathname.startsWith(base.pathname) ||
    !['http:', 'https:'].includes(url.protocol)
  )
    return null;

  url.searchParams.delete('preview');
  return url.href;
}

export async function readForwardedChatFiles(
  media: IMedia[],
  addedFiles: File[]
): Promise<File[]> {
  validateAiAttachments([
    ...media.map(item => ({ name: item.originName, size: Number(item.size) })),
    ...addedFiles
  ]);

  const files: File[] = [];
  for (const item of media) {
    const url = await originalMediaUrl(item);
    if (!url) throw new Error(`Исходный файл «${item.originName}» недоступен.`);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(60_000)
    }).catch(() => null);
    if (!response?.ok) {
      await response?.body?.cancel();
      throw new Error(
        `Не удалось прочитать файл «${item.originName}» из сообщения.`
      );
    }

    const blob = await readResponseBlobWithinLimit(
      response,
      AI_MAX_ATTACHMENT_BYTES
    );
    if (!blob)
      throw new Error(`Файл «${item.originName}» превышает ограничение 50 МБ.`);
    const file = new File([blob], item.originName, { type: blob.type });
    validateAiAttachments([file]);
    files.push(file);
  }

  return files;
}
