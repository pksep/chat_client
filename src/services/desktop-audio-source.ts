import { isTauri } from '@tauri-apps/api/core';

const sources = new Map<string, Promise<string>>();

export const resolveChatAudioSource = (
  path: string
): string | Promise<string> => {
  if (!isTauri() || !/Linux/i.test(navigator.userAgent)) return path;

  // WebKitGTK не открывает медиафайлы по схеме tauri:// напрямую.
  let source = sources.get(path);
  if (!source) {
    source = fetch(path)
      .then(async response => {
        if (!response.ok) throw new Error('Не удалось загрузить звук.');
        return URL.createObjectURL(await response.blob());
      })
      .catch(error => {
        sources.delete(path);
        throw error;
      });
    sources.set(path, source);
  }
  return source;
};
