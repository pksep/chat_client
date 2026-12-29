import { expect, test } from 'bun:test';
import {
  currentRoute,
  getActiveChatTopicId,
  RouteTypes
} from '../src/composables/navigation/useUrlRouting';
import {
  chatMessageAtLocation,
  chatMessageSource
} from '../src/utils/chat-message-link';

const topic = '11111111-1111-4111-8111-111111111111';
const message = '22222222-2222-4222-8222-222222222222';
const path = '/dialogs/' + topic + '?message=' + message;

test('повторное подключение в ИИ не запрашивает обычную историю по номеру сессии', (): void => {
  const initial = currentRoute.value;

  try {
    for (const type of [
      RouteTypes.AI,
      RouteTypes.ASSISTANT,
      RouteTypes.DEFAULT
    ]) {
      currentRoute.value = { type, id: topic };
      expect(getActiveChatTopicId()).toBeNull();
    }

    for (const type of [
      RouteTypes.DIALOGS,
      RouteTypes.GROUP,
      RouteTypes.FAVORITES,
      RouteTypes.CALL
    ]) {
      currentRoute.value = { type, id: topic };
      expect(getActiveChatTopicId()).toBe(topic);
      currentRoute.value = { type, id: null };
      expect(getActiveChatTopicId()).toBeNull();
    }
  } finally {
    currentRoute.value = initial;
  }
});

test('ссылка на найденное сообщение привязана к его беседе', (): void => {
  for (const url of [path, path.replace('dialogs', 'group')]) {
    expect(chatMessageSource(url)).toEqual({
      type: 'topic',
      topicType: url.startsWith('/group/') ? 'GROUP' : 'DM',
      threadId: topic,
      messageId: message
    });
  }
});

test('учитывает параметр организации только при открытии текущего адреса', (): void => {
  const current = new URL(path + '&organization=test', 'https://local.test');

  expect(chatMessageAtLocation(current)).toEqual(chatMessageSource(path));
  expect(chatMessageSource(current.pathname + current.search)).toBeNull();

  current.searchParams.set('next', 'other');
  expect(chatMessageAtLocation(current)).toBeNull();
});

test('явный выбор веб-версии сохраняет только проверенную ссылку в адресной строке', (): void => {
  const current = new URL(path, 'https://local.test');

  current.searchParams.set('appClient', 'web');
  expect(chatMessageAtLocation(current)).toEqual(chatMessageSource(path));
  expect(chatMessageSource(current.pathname + current.search)).toBeNull();

  current.searchParams.set('organization', 'test');
  expect(chatMessageAtLocation(current)).toEqual(chatMessageSource(path));

  current.searchParams.append('appClient', 'web');
  expect(chatMessageAtLocation(current)).toBeNull();

  current.searchParams.set('appClient', 'app');
  expect(chatMessageAtLocation(current)).toBeNull();

  current.searchParams.set('appClient', 'web');
  current.searchParams.set('next', 'other');
  expect(chatMessageAtLocation(current)).toBeNull();
});

test('отбрасывает другие адреса и дополнительные параметры', (): void => {
  for (const url of [
    null,
    '',
    '//local.test' + path,
    'https://other.test' + path,
    path + '&next=other',
    path + '?message=' + topic,
    path.replace('/dialogs/', '/ai/'),
    path.slice(0, -1),
    path.replace(topic, '..'),
    path.replace(message, 'test')
  ])
    expect(chatMessageSource(url)).toBeNull();
});
