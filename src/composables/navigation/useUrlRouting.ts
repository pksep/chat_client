import { ref } from 'vue';
import { useChatAccess } from '../useChatAccess';

const RouteTypes = {
  DIALOGS: 'dialogs',
  GROUP: 'group',
  CALL: 'call',
  FAVORITES: 'favorites',
  ASSISTANT: 'assistant',
  AI: 'ai',
  DEFAULT: 'default'
} as const;

type RouteType = (typeof RouteTypes)[keyof typeof RouteTypes];

interface Route {
  type: RouteType;
  id: string | null;
}

const normalizeHref = (value: string): string =>
  new URL(value, window.location.origin).href;

const parseUrl = (): Route => {
  if (typeof window === 'undefined') {
    return { type: RouteTypes.DEFAULT, id: null };
  }

  const url = new URL(window.location.href);
  const pathParts = url.pathname.split('/').filter(part => part !== '');

  if (pathParts.length >= 2) {
    const type = pathParts[0];
    const id = pathParts[1];

    if (type === RouteTypes.DIALOGS && id) {
      return { type: RouteTypes.DIALOGS, id };
    } else if (type === RouteTypes.GROUP && id) {
      return { type: RouteTypes.GROUP, id };
    } else if (type === RouteTypes.CALL && id) {
      return { type: RouteTypes.CALL, id };
    } else if (type === RouteTypes.FAVORITES && id) {
      return { type: RouteTypes.FAVORITES, id };
    } else if (type === RouteTypes.AI && id) {
      return { type: RouteTypes.AI, id };
    }
  } else if (pathParts.length === 1) {
    const type = pathParts[0];

    if (type === RouteTypes.DIALOGS) {
      return { type: RouteTypes.DIALOGS, id: null };
    } else if (type === RouteTypes.GROUP) {
      return { type: RouteTypes.GROUP, id: null };
    } else if (type === RouteTypes.CALL) {
      return { type: RouteTypes.CALL, id: null };
    } else if (type === RouteTypes.ASSISTANT) {
      return { type: RouteTypes.ASSISTANT, id: null };
    } else if (type === RouteTypes.AI) {
      return { type: RouteTypes.AI, id: null };
    }
  }

  const dialogsId = url.searchParams.get('dialogs');
  const groupId = url.searchParams.get('group');

  if (dialogsId) {
    return { type: RouteTypes.DIALOGS, id: dialogsId };
  } else if (groupId) {
    return { type: RouteTypes.GROUP, id: groupId };
  }

  return { type: RouteTypes.DEFAULT, id: null };
};

const currentRoute = ref<Route>(parseUrl());

// Номер сессии ИИ не относится к обычной истории сообщений и закреплениям.
const getActiveChatTopicId = (): string | null => {
  const { id, type } = currentRoute.value;

  if (
    type === RouteTypes.DIALOGS ||
    type === RouteTypes.GROUP ||
    type === RouteTypes.CALL ||
    type === RouteTypes.FAVORITES
  ) {
    return id;
  }

  return null;
};

const updateUrl = (route: Route): void => {
  let newUrl: string;

  if (route.type === RouteTypes.DIALOGS && route.id) {
    newUrl = `${window.location.origin}/dialogs/${route.id}`;
  } else if (route.type === RouteTypes.DIALOGS && !route.id) {
    newUrl = `${window.location.origin}/dialogs`;
  } else if (route.type === RouteTypes.GROUP && route.id) {
    newUrl = `${window.location.origin}/group/${route.id}`;
  } else if (route.type === RouteTypes.GROUP && !route.id) {
    newUrl = `${window.location.origin}/group`;
  } else if (route.type === RouteTypes.CALL && route.id) {
    newUrl = `${window.location.origin}/call/${route.id}`;
  } else if (route.type === RouteTypes.CALL && !route.id) {
    newUrl = `${window.location.origin}/call`;
  } else if (route.type === RouteTypes.FAVORITES && route.id) {
    newUrl = `${window.location.origin}/favorites/${route.id}`;
  } else if (route.type === RouteTypes.ASSISTANT && !route.id) {
    newUrl = `${window.location.origin}/assistant`;
  } else if (route.type === RouteTypes.AI) {
    newUrl = route.id
      ? `${window.location.origin}/ai/${route.id}`
      : `${window.location.origin}/ai`;
  } else {
    newUrl = window.location.origin;
  }

  const currentUrl = new URL(window.location.href);
  const searchParams = new URLSearchParams(currentUrl.search);

  searchParams.delete('message');
  searchParams.delete('dialogs');
  searchParams.delete('group');
  searchParams.delete('call');
  searchParams.delete('favorites');
  searchParams.delete('assistant');
  searchParams.delete('ai');

  if (searchParams.toString()) {
    newUrl += '?' + searchParams.toString();
  }

  const currentHref = normalizeHref(window.location.href);
  const nextHref = normalizeHref(newUrl);

  if (
    currentRoute.value.type === route.type &&
    currentRoute.value.id === route.id &&
    currentHref === nextHref
  ) {
    return;
  }

  currentRoute.value = route;

  if (currentHref !== nextHref) {
    window.history.replaceState({}, document.title, nextHref);
  }
};

const navigateToDialogs = (dialogsId: string): void => {
  updateUrl({ type: RouteTypes.DIALOGS, id: dialogsId });
};

const navigateToDialogsList = (): void => {
  updateUrl({ type: RouteTypes.DIALOGS, id: null });
};

const navigateToGroup = (groupId: string): void => {
  updateUrl({ type: RouteTypes.GROUP, id: groupId });
};

const navigateToGroupsList = (): void => {
  updateUrl({ type: RouteTypes.GROUP, id: null });
};

const navigateToCall = (topicId: string): void => {
  updateUrl({ type: RouteTypes.CALL, id: topicId });
};

const navigateToCallsList = (): void => {
  updateUrl({ type: RouteTypes.CALL, id: null });
};

const navigateToFavorites = (topicId: string): void => {
  updateUrl({ type: RouteTypes.FAVORITES, id: topicId });
};

const navigateToAssistant = (): void => {
  if (!useChatAccess().access.value.ai) return;
  updateUrl({ type: RouteTypes.ASSISTANT, id: null });
};

const navigateToAI = (sessionId: string | null = null): void => {
  if (!useChatAccess().access.value.ai) return;
  updateUrl({ type: RouteTypes.AI, id: sessionId });
};

const navigateToDefault = (): void => {
  updateUrl({ type: RouteTypes.DEFAULT, id: null });
};

const navigateBackFromChat = (route: { type: string | null }): void => {
  if (route.type === RouteTypes.AI) navigateToAssistant();
  else if (route.type === RouteTypes.DIALOGS) navigateToDialogsList();
  else if (route.type === RouteTypes.GROUP) navigateToGroupsList();
  else if (route.type === RouteTypes.CALL) navigateToCallsList();
  else navigateToDefault();
};

const initRoute = (): void => {
  currentRoute.value = parseUrl();
};

const setupUrlWatcher = (): void => {
  window.addEventListener('popstate', () => {
    currentRoute.value = parseUrl();
  });
};

const getIdForRouteType = (): { type: RouteType; id: string | null } => {
  const route = parseUrl();
  return { type: route.type, id: route.id };
};

export {
  currentRoute,
  getActiveChatTopicId,
  parseUrl,
  initRoute,
  navigateToDialogs,
  navigateToDialogsList,
  navigateToGroup,
  navigateToGroupsList,
  navigateToCall,
  navigateToCallsList,
  navigateBackFromChat,
  navigateToFavorites,
  navigateToAssistant,
  navigateToAI,
  navigateToDefault,
  getIdForRouteType,
  setupUrlWatcher,
  type RouteType,
  RouteTypes
};
