import { ref, watch, type InjectionKey, type Ref } from 'vue';
import { authedUser } from '../../composables/useAuth';
import type { IMessage } from '../interfaces/interfaces';

export const localPbxPreview =
  import.meta.env.DEV && import.meta.env.VITE_CHAT580_PBX_PREVIEW === 'true';
export const localPbxPreviewTopic = 'chat-580-local-preview';
export const previewCallTab = ref<'internal' | 'external'>('internal');
export const previewCallMessagesKey: InjectionKey<Ref<IMessage[]>> = Symbol(
  'preview-call-messages'
);
export const previewCallMessages = ref<IMessage[]>([]);
watch(
  () => authedUser.value?.id,
  () => {
    previewCallMessages.value = [];
  }
);
export const previewCallPhone = '+7 999 000-05-80';
export const previewCallAudio = '/chat-580-sample-call.wav';
export const previewCallInformation = {
  title: 'Информация о звонке от 18 декабря с тестовым клиентом.',
  date: '18 декабря',
  time: '14:35'
};

export function togglePreviewReaction(
  messages: Ref<IMessage[]>,
  id: string,
  userId: string,
  text: string
) {
  const message = messages.value.find(item => item.id === id);
  if (!message) return;
  const reactions = message.reactions ?? [];
  const existing = reactions.find(
    reaction => reaction.senderUserId === userId && reaction.text === text
  );
  const now = new Date();
  const updatedReactions = existing
    ? reactions.filter(reaction => reaction.id !== existing.id)
    : [
        ...reactions,
        {
          id: crypto.randomUUID(),
          text,
          senderUserId: userId,
          messageId: message.id,
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        }
      ];
  messages.value = messages.value.map(item =>
    item.id === id ? { ...item, reactions: updatedReactions } : item
  );
}

export function createPreviewCallActions(addReply: (text: string) => void) {
  function download(href: string, name: string) {
    const link = document.createElement('a');
    link.href = href;
    link.download = name;
    link.click();
  }

  return {
    available: true,
    summary: async () => {
      await new Promise(resolve => window.setTimeout(resolve, 700));
      addReply('Участники проверили воспроизведение записи рабочего звонка.');
    },
    transcript: () => {
      const transcript =
        'Это тестовая запись рабочего звонка. Давайте проверим, как работает аудиоплеер. Можно поставить запись на паузу и перемотать вперёд. Спасибо, проверка закончена.';
      const href = URL.createObjectURL(
        new Blob([transcript], { type: 'text/plain;charset=utf-8' })
      );
      download(href, 'Тестовый-звонок.txt');
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    },
    audio: () => download(previewCallAudio, 'Тестовый-звонок.wav'),
    actions: async () => {
      await new Promise(resolve => window.setTimeout(resolve, 700));
      addReply('Проверить паузу и перемотку, затем скачать аудиозапись.');
    }
  };
}
