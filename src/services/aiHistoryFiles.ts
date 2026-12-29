import type { AIMessage } from '../types/messages';

type LocalFile = NonNullable<AIMessage['localFiles']>[number];

type SavedFile = Pick<File, 'name' | 'type' | 'lastModified'> & {
  bytes: ArrayBuffer;
};

type SavedLocalFile = Omit<LocalFile, 'file' | 'preview'> & {
  file: SavedFile;
  preview?: SavedFile;
};

type StoredMessage = AIMessage & { localFileBytes?: SavedLocalFile[] };

let useFileBytes = false;

const saveFile = async (file: File): Promise<SavedFile> => {
  const bytes = await file.arrayBuffer();

  if (bytes.byteLength !== file.size) {
    throw new Error('Не удалось прочитать файл. Выберите его ещё раз.');
  }

  return {
    name: file.name,
    type: file.type,
    lastModified: file.lastModified,
    bytes
  };
};

const restoreFile = ({ bytes, name, type, lastModified }: SavedFile): File =>
  new File([bytes], name, { type, lastModified });

export const restoreHistoryFiles = (message: StoredMessage): AIMessage => {
  if (!message.localFileBytes) return message;

  const { localFileBytes, ...rest } = message;

  return {
    ...rest,
    localFiles: localFileBytes.map(({ file, preview, ...metadata }) => ({
      ...metadata,
      file: restoreFile(file),
      ...(preview ? { preview: restoreFile(preview) } : {})
    }))
  };
};

// В частном сеансе WebKit может отклонить File в IndexedDB. Повторяем
// только локальную запись и только после ошибки подготовки файла.
export async function writeHistoryWithFiles(
  messages: AIMessage[],
  write: (snapshot: StoredMessage[]) => Promise<void>
): Promise<void> {
  if (!messages.some(message => message.localFiles?.length)) {
    return write(messages);
  }

  if (!useFileBytes) {
    try {
      await write(messages);

      return;
    } catch (error) {
      if (
        !(error instanceof DOMException) ||
        error.name !== 'UnknownError' ||
        !/\b(?:blob|file)\b/i.test(error.message)
      ) {
        throw error;
      }
    }
  }

  const snapshot: StoredMessage[] = [];

  for (const message of messages) {
    if (!message.localFiles?.length) {
      snapshot.push(message);
      continue;
    }

    const { localFiles, ...rest } = message;
    const localFileBytes: SavedLocalFile[] = [];

    for (const { file, preview, ...metadata } of localFiles) {
      localFileBytes.push({
        ...metadata,
        file: await saveFile(file),
        ...(preview ? { preview: await saveFile(preview) } : {})
      });
    }

    snapshot.push({ ...rest, localFileBytes });
  }

  await write(snapshot);
  useFileBytes = true;
}
