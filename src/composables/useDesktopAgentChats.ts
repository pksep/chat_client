import { invoke } from '@tauri-apps/api/core';
import { reactive, shallowReactive } from 'vue';
import { archiveAgentHistory } from '../services/desktop-agent-history';
import {
  fetchAiResponseCatalog,
  type ResponseCatalog
} from '../services/aiResponseModels';
import { restoreDesktopWorkspace } from '../services/desktop-workspace';
import { getChatHistorySnapshot, saveMessages } from '../services/useChatDb';
import { isAIMessage, type AIMessage } from '../types/messages';

export interface AgentChoice {
  name: string;
  value: string;
}

export interface DesktopAgentModel extends AgentChoice {
  efforts: AgentChoice[];
  defaultEffort: string;
}

export async function fetchDesktopAgentModels(): Promise<DesktopAgentModel[]> {
  const catalog = await fetchAiResponseCatalog(AbortSignal.timeout(12_000));
  return workspaceModels(catalog);
}

function workspaceModels({ models }: ResponseCatalog): DesktopAgentModel[] {
  return models.map(model => ({
    name: model.name,
    value: model.id,
    efforts: model.efforts.map(value => ({ name: value, value })),
    defaultEffort: model.defaultEffort ?? 'default'
  }));
}

export interface AgentOption {
  id: string;
  category?: string;
  currentValue: string;
  options: AgentChoice[];
}

export interface AgentProject {
  directory: string;
  workspaceId?: string;
}

export interface DesktopAgentChat {
  id: string;
  storageKey: string;
  ownerId: string;
  archiveTitle?: string;
  archivePending?: boolean;
  project: AgentProject | null;
  connected: boolean;
  configOptions: AgentOption[];
  messages: AIMessage[];
  busy: 'directory' | 'config' | null;
  running: boolean;
  startedAt: number | null;
  loadingHistory: boolean;
}

const chats = shallowReactive(new Map<string, DesktopAgentChat>());
const historyLoads = new Map<string, Promise<void>>();

export function getDesktopAgentChat(
  id?: string | null
): DesktopAgentChat | undefined {
  return id ? chats.get(id) : undefined;
}

export async function loadDesktopAgentChat(
  id: string,
  ownerId: string,
  project: AgentProject | null
): Promise<DesktopAgentChat> {
  let chat = chats.get(id);
  const storageKey = desktopAgentStorageKey(id, ownerId);
  if (chat && chat.storageKey !== storageKey) {
    throw new Error('Локальный чат доступен только владельцу.');
  }
  if (!chat) {
    chat = reactive<DesktopAgentChat>({
      id,
      storageKey,
      ownerId,
      project,
      connected: false,
      configOptions: [],
      messages: [],
      busy: null,
      running: false,
      startedAt: null,
      loadingHistory: true
    });
    chats.set(id, chat);
    const current = chat;
    const load = getChatHistorySnapshot(current.storageKey)
      .then(({ messages }): void => {
        current.messages = messages.filter(isAIMessage).map(message => ({
          ...message,
          loading: false
        }));
      })
      .catch((error: unknown): never => {
        chats.delete(id);
        throw error;
      })
      .finally((): void => {
        current.loadingHistory = false;
        historyLoads.delete(id);
      });
    historyLoads.set(id, load);
  }

  await historyLoads.get(id);
  return chat;
}

export function desktopAgentStorageKey(id: string, ownerId: string): string {
  return `desktop-agent:${ownerId}:${id}`;
}

export function agentChoices(option?: AgentOption): AgentChoice[] {
  return option?.options ?? [];
}

function workspaceOptions(
  preferredModel: string,
  catalog: ResponseCatalog
): AgentOption[] {
  const models = workspaceModels(catalog);
  const current =
    models.find(model => model.value === preferredModel) ?? models[0];

  return [
    {
      id: 'model',
      category: 'model',
      currentValue: current.value,
      options: models
    },
    {
      id: 'thought_level',
      category: 'thought_level',
      currentValue: current.defaultEffort,
      options: current.efforts
    }
  ];
}

export async function connectDesktopAgentChat(
  chat: DesktopAgentChat,
  preferredModel: string,
  directorySelection:
    | { previousDirectory?: string }
    | { savedProject: AgentProject }
): Promise<AgentProject | null> {
  if (chat.busy || chat.running) return null;

  chat.busy = 'directory';
  try {
    const saved =
      'savedProject' in directorySelection
        ? directorySelection.savedProject
        : undefined;
    const catalog = await fetchAiResponseCatalog(AbortSignal.timeout(12_000));
    const options = workspaceOptions(preferredModel, catalog);
    const oldWorkspaceId = chat.project?.workspaceId;
    const workspaceId = saved?.workspaceId ?? crypto.randomUUID();
    let directory: string;

    if (saved?.workspaceId) {
      await restoreDesktopWorkspace({ id: workspaceId, ownerId: chat.ownerId });
      directory = saved.directory;
    } else {
      const previousDirectory =
        saved?.directory ??
        ('previousDirectory' in directorySelection
          ? directorySelection.previousDirectory
          : undefined);
      const selected = await invoke<string | null>('desktop_workspace_pick', {
        workspaceId,
        ownerId: chat.ownerId,
        previousDirectory
      });
      if (!selected) return null;

      directory = selected;
    }

    if (chats.get(chat.id) !== chat) {
      await invoke('desktop_workspace_close', { workspaceId });
      return null;
    }

    if (oldWorkspaceId && oldWorkspaceId !== workspaceId) {
      await invoke('desktop_workspace_close', { workspaceId: oldWorkspaceId });
    }

    chat.project = { directory, workspaceId };
    chat.configOptions = options;
    chat.connected = true;

    return chat.project;
  } finally {
    chat.busy = null;
  }
}

export async function setDesktopAgentOption(
  chat: DesktopAgentChat,
  category: 'model' | 'thought_level',
  value: string
): Promise<void> {
  const option = chat.configOptions.find(item => item.category === category);
  if (!option || option.currentValue === value || chat.busy || chat.running)
    return;
  if (!agentChoices(option).some(choice => choice.value === value)) return;

  if (category === 'thought_level') {
    option.currentValue = value;
    return;
  }

  chat.busy = 'config';
  try {
    const catalog = await fetchAiResponseCatalog(AbortSignal.timeout(12_000));
    chat.configOptions = workspaceOptions(value, catalog);
  } finally {
    chat.busy = null;
  }
}

export async function persistDesktopAgentMessages(
  chat: DesktopAgentChat
): Promise<void> {
  await saveMessages(
    chat.storageKey,
    chat.messages.map(message => ({
      ...message,
      ...(message.reasoningSummaries
        ? { reasoningSummaries: [...message.reasoningSummaries] }
        : {}),
      ...(message.replyTo ? { replyTo: { ...message.replyTo } } : {})
    }))
  );
  if (chat.archiveTitle) void syncDesktopAgentArchive(chat);
}

export async function syncDesktopAgentArchive(
  chat: DesktopAgentChat
): Promise<void> {
  if (!chat.archiveTitle) return;
  try {
    await archiveAgentHistory(
      chat.ownerId,
      chat.id,
      chat.archiveTitle,
      chat.messages
    );
    chat.archivePending = false;
  } catch {
    chat.archivePending = true;
  }
}

export async function discardDesktopAgentChat(
  chat: DesktopAgentChat
): Promise<void> {
  if (chat.project?.workspaceId) {
    await invoke('desktop_workspace_close', {
      workspaceId: chat.project.workspaceId
    });
  }

  chats.delete(chat.id);
}
