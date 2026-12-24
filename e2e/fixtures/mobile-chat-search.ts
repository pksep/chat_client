import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import NotificationStack from '../../src/components/UI/NotificationStack.vue';
import { showErrorNotification } from '../../src/composables/useNotifications';
import '../../src/assets/chat-container.css';
import type {
  IMessage,
  ITopic,
  IUser
} from '../../src/components/interfaces/interfaces';

const params = new URLSearchParams(location.search);
Object.assign(window, { showIosFixtureError: showErrorNotification });
if (params.has('native-platform')) {
  const { Capacitor } = await import('@capacitor/core');
  Capacitor.getPlatform = () => params.get('native-platform')!;
}
const isAi = params.get('kind') === 'ai';
const hasPinnedMessage = !params.has('no-pinned');
const topicId = 'mobile-search-fixture';
const userId = 'mobile-search-user';
const apiDomain = '/e2e/ios-api';

document.documentElement.classList.add(
  `theme-${params.get('theme') || 'light'}`
);

// Страница использует отдельное хранилище и не меняет данные открытого приложения.
const storage = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear()
  }
});
storage.set(
  'sep:chat:ai-assistant:v1',
  JSON.stringify({
    sessions: [
      {
        id: topicId,
        historyScope: JSON.stringify([apiDomain, userId]),
        title: 'Проверка поиска',
        description: '',
        time: '10:00',
        messages: []
      }
    ],
    tasks: [],
    permissionMode: 'ask',
    responseMode: 'quick'
  })
);

const [
  { default: Header },
  { default: MessageList },
  { default: AIAssistant },
  { default: PinnedMessageBanner },
  { authedUser },
  { setConfig },
  { setTopics },
  { saveMessagesToLocal },
  { initRoute },
  { emojiDirective },
  { useAiAssistant },
  { open: callOpen, user: callUser },
  { default: ChatsToolbar }
] = await Promise.all([
  import('../../src/components/Header/Header.vue'),
  import('../../src/components/MessageList.vue'),
  import('../../src/components/AI/AIAssistant.vue'),
  import('../../src/components/Messages/PinnedMessageBanner.vue'),
  import('../../src/composables/useAuth'),
  import('../../src/services/useConfig'),
  import('../../src/composables/useTopics'),
  import('../../src/services/useMessages'),
  import('../../src/composables/navigation/useUrlRouting'),
  import('../../src/directives/emoji'),
  import('../../src/composables/useAiAssistant'),
  import('../../src/services/useCallState'),
  import('../../src/components/Menu/ChatsToolbar.vue')
]);
const fullShell = params.has('shell');
const wallpaper = params.has('wallpaper')
  ? (await import('../../src/composables/useChatWallpaper')).useChatWallpaper()
  : null;
wallpaper?.selectWallpaper('wallpaper1');
const { default: ChatContainer } = fullShell
  ? await import('../../src/components/ChatContainer.vue')
  : { default: null };

setConfig({ CHAT_API_DOMAIN: apiDomain });

if (fullShell) {
  const { initializeChat } = await import('../../src/services/useChat');
  const { ChatSDK } = await import('../../src/services/useChatSDK');
  ChatSDK.prototype.connect = () => new Promise<void>(() => {});
  await initializeChat({
    userId,
    token: 'ios-test',
    apiUrl: `${location.origin}${apiDomain}`,
    wsUrl: 'ws://127.0.0.1:65530'
  });
  const { getChatSDK } = await import('../../src/services/useChat');
  const { topics } = await import('../../src/composables/useTopics');
  const { currentGroup } = await import('../../src/composables/useGroup');
  (window as any).iosPwaFixture = { sdk: getChatSDK(), topics, currentGroup };
}
authedUser.value = { id: userId, initials: 'Тест' } as IUser;
setTopics([
  {
    id: topicId,
    type: 'GROUP',
    name: 'Проверка поиска',
    isAdmin: true,
    members: [],
    group: {
      id: 'fixture-group-id',
      title: 'Проверка поиска',
      ...(params.has('call-topic') && !params.has('missing-call-meta')
        ? {
            description:
              'sep-chat:call-topic:v1:fixture-room:mobile-search-user'
          }
        : {})
    },
    info: { unreadCount: 0 }
  } as ITopic
]);
const historyMessages = Array.from(
  { length: Number(params.get('message-count') || 40) },
  (_, index) => ({
    id: `message-${index}`,
    topicId,
    senderUserId: userId,
    senderUser: { id: userId, initials: 'Тест' },
    text: `Сообщение ${index + 1}: проверка поиска и сохранения прокрутки`,
    createdAt: new Date(2026, 9, 5, 10, index).toISOString(),
    media: [],
    ...(params.has('call-topic') && index === 0
      ? {
          ex: {
            type: 'call-topic-default',
            callTopicDefault: { roomId: 'fixture-room' }
          }
        }
      : {}),
    isReadByMe: true
  })
) as IMessage[];
if (fullShell) (window as any).iosPwaFixture.historyMessages = historyMessages;
saveMessagesToLocal(topicId, historyMessages, {
  skipPersist: true,
  syncLastMessage: false
});
history.replaceState(
  {},
  '',
  `/${isAi ? 'ai' : params.has('call-topic') ? 'call' : 'group'}/${topicId}`
);
initRoute();
if (params.has('call')) {
  callUser.value = {
    id: 'fixture-call-peer',
    initials: 'Проверка звонка'
  } as IUser;
  callOpen.value = true;
}
const aiSession = useAiAssistant().sessions.value[0];
if (aiSession) {
  aiSession.messages = Array.from({ length: 40 }, (_, index) => ({
    id: `ai-message-${index}`,
    role: index % 2 ? 'assistant' : 'user',
    text: `Сообщение ${index + 1}: проверка поиска и сохранения прокрутки`,
    time: '10:00',
    timestamp: new Date(2026, 9, 5, 10, index).getTime(),
    pinned: hasPinnedMessage && index === 0
  }));
}

createApp({
  setup() {
    if (fullShell)
      return () => [
        h(NotificationStack),
        params.has('beta')
          ? h('div', { class: 'chat_container_alert' }, 'beta')
          : null,
        h(ChatContainer!, { dataTestid: 'Fixture' })
      ];
    return () => [
      h(NotificationStack),
      params.has('beta')
        ? h('div', { class: 'chat_container_alert' }, 'beta')
        : null,
      h(
        'main',
        {
          class: [
            'chat-container',
            { 'chat-container--wallpaper': wallpaper?.isWallpaperApplied.value }
          ],
          style: wallpaper?.currentWallpaperStyle.value
        },
        [
          h(Header, { class: 'chat__header', dataTestid: 'Fixture' }),
          h('aside', { hidden: true }, [
            h(ChatsToolbar, {
              dataTestid: 'Fixture-Chats',
              modelValue: '',
              showCreate: false
            })
          ]),
          h(
            'section',
            {
              class: `chat chat__messages ${isAi ? 'chat--ai-route' : 'chat--mobile-route'}`
            },
            isAi
              ? [h(AIAssistant)]
              : [
                  h(
                    'div',
                    {
                      class: `chat__mobile-route-view chat__mobile-route-view--${params.has('call-topic') ? 'call' : 'messages'}`
                    },
                    [
                      hasPinnedMessage
                        ? h(PinnedMessageBanner, {
                            previewText: 'Проверка закреплённого сообщения'
                          })
                        : null,
                      h(MessageList, { dataTestid: 'Fixture' })
                    ]
                  )
                ]
          )
        ]
      )
    ];
  }
})
  .use(createPinia())
  .directive('emoji', emojiDirective)
  .mount('#app');
await nextTick();
