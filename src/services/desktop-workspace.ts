import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { fetchWithAiAccess } from '../composables/useChatAccess';
import { getChatAuthSession } from '../composables/useAuth';
import type { AgentProjectFile } from '../types/messages';
import { getAiServerAccess } from './aiResponseModels';
import type { MastraStreamEvent } from './mastraEventStream';

export interface DesktopWorkspace {
  id: string;
  ownerId: string;
}

const path = z.string().min(1).max(1024);
const text = z.string().max(64 * 1024);
const input = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list'), path }),
  z.object({ operation: z.literal('read'), path }),
  z.object({ operation: z.literal('share'), path }),
  z.object({ operation: z.literal('create'), path, text }),
  z.object({ operation: z.literal('edit'), path, before: text, after: text })
]);
const operation = z.object({ id: z.string().uuid(), workspaceId: z.string().uuid(), input });
const nativeResult = z.object({
  text: text.optional(),
  entries: z.array(z.object({ name: path, directory: z.boolean() })).max(150).optional(),
  file: path.optional(),
  localFile: z.object({ path: z.string(), relativePath: path }).optional()
});

export async function restoreDesktopWorkspace(workspace: DesktopWorkspace): Promise<void> {
  if (getChatAuthSession()?.user?.id !== workspace.ownerId)
    throw new Error('Папка проекта доступна только владельцу.');

  await invoke('desktop_workspace_restore', {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId
  });
}

/** Выполняет только запрос запущенного серверного инструмента. Имена и пути из текста модели не исполняются. */
export async function handleDesktopWorkspaceEvent(
  event: MastraStreamEvent,
  workspace: DesktopWorkspace,
  handled: Set<string>,
  signal: AbortSignal,
  recordFile: (file: AgentProjectFile) => Promise<void>
): Promise<void> {
  if (event.type !== 'data-desktop-workspace') return;

  const command = operation.parse(event.data ?? event.payload?.data ?? event.payload);
  if (command.workspaceId !== workspace.id || handled.has(command.id)) return;
  handled.add(command.id);
  signal.throwIfAborted();

  const { baseUrl, token } = getAiServerAccess();
  let result: ({ success: true; warning?: string } & Omit<z.infer<typeof nativeResult>, 'localFile'>) | { success: false; message: string };
  try {
    await restoreDesktopWorkspace(workspace);
    signal.throwIfAborted();
    const { localFile, ...data } = nativeResult.parse(await invoke('desktop_workspace_execute', {
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      operationId: command.id,
      input: command.input
    }));
    result = { success: true, ...data };
    if (localFile?.path && localFile.relativePath) {
      try {
        await recordFile({ path: localFile.path, relativePath: localFile.relativePath });
      } catch {
        result.warning = 'Файл доступен в папке проекта. Не удалось сохранить его копию в истории.';
      }
    }
  } catch (error: unknown) {
    const message = typeof error === 'string' ? error : 'Не удалось выполнить действие в выбранной папке.';
    result = { success: false, message: message.slice(0, 512) };
  }

  if (getChatAuthSession()?.user?.id !== workspace.ownerId) return;

  const response = await fetchWithAiAccess(`${baseUrl}/desktop-workspace/${command.id}/result`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspaceId: workspace.id, result }),
    signal
  });
  if (!response.ok) throw new Error('Сервер не принял результат файловой операции. Проверьте файл.');
}
