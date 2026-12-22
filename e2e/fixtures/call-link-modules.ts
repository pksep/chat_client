export const loadAuth = () => import('../../src/composables/useAuth');
export const loadCallKit = () => import('../../src/services/useCallKit');
export const loadCallState = () => import('../../src/services/useCallState');
export const loadCalls = () => import('../../src/services/useCalls');
export const loadChat = () => import('../../src/services/useChat');
export const loadChatSDK = () => import('../../src/services/useChatSDK');
export const loadDesktopCallLinks = () =>
  import('../../src/services/useDesktopCallLinks');
export const loadNotifications = () =>
  import('../../src/composables/useNotifications');
