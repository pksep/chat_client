import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { MessageTypeEnum } from '@pksep/yui';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { LogicalSize } from '@tauri-apps/api/dpi';
import {
  cursorPosition,
  getCurrentWindow,
  monitorFromPoint,
  primaryMonitor,
  Window as TauriWindow
} from '@tauri-apps/api/window';
import NotificationStack from '../../src/components/UI/NotificationStack.vue';
import DesktopTitleBar from '../../src/components/Desktop/DesktopTitleBar.vue';
import { useNotifications } from '../../src/composables/useNotifications';
import { desktopCallPageSize } from '../../src/services/desktop-call-layout';
import { openDesktopCallWindow } from '../../src/services/desktop-call-window';
import { authedUser } from '../../src/composables/useAuth';
import { setConfig } from '../../src/services/useConfig';
import { useTopics } from '../../src/composables/useTopics';
import { useThemeStore } from '../../src/stores/theme';
import { showTauriCallActivityNotification } from '../../src/services/useTauriNotifications';
import { readDesktopWindowState } from '../../src/services/desktop-window-state';
import * as call from '../../src/services/useCallState';
import '../../src/assets/chat-container.css';

setConfig({ CHAT_API_DOMAIN: location.origin + '/synthetic-only' });
authedUser.value = { id: 'local-portability', initials: 'Вы' } as any;
const app = createApp({
  render: () => [
    h(DesktopTitleBar),
    h('p', 'Синтетическая проверка отдельного окна звонка'),
    h(NotificationStack)
  ]
});
const pinia = createPinia();
app.use(pinia).mount(document.body.appendChild(document.createElement('main')));
useThemeStore(pinia).setTheme(false);
useTopics().setTopics([
  { id: 'local-portability-topic', type: 'GROUP', name: 'Проверка окна' } as any
]);
call.topicId.value = 'local-portability-topic';
call.roomId.value = 'local-portability-room';
call.user.value = {
  id: 'local-participant-1',
  initials: 'Синтетический участник'
} as any;
call.state.connectionQuality = 'excellent';
call.isIncoming.value = true;
call.open.value = true;
call.isModalVisible.value = true;
call.remoteParticipants.value = Array.from({ length: 8 }, (_, i) => ({
  identity: `local-participant-${i + 1}`,
  name: `Участник ${i + 1}`,
  videoStream: null,
  cameraStream: null,
  screenShareStream: null,
  audioStream: null,
  isVideoActive: false,
  isScreenShareActive: false,
  isHandRaised: false,
  activeReaction: null,
  activeReactionExpiresAt: null,
  isSpeaking: false,
  audioLevel: 0,
  isMicActive: false,
  connectionQuality: 'excellent'
}));
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function wait(check: () => boolean | Promise<boolean>, label: string) {
  const until = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() >= until) throw new Error(label);
    await sleep(30);
  }
}
const report = (value: unknown) =>
  fetch('http://127.0.0.1:5213/report', {
    method: 'POST',
    body: JSON.stringify(value)
  });

async function checkNotificationLayout() {
  const { showNotification, closeNotification, pauseNotificationTimeout } =
    useNotifications();
  const titleBar = document.querySelector<HTMLElement>(
    '[data-testid="DesktopTitleBar"]'
  );
  if (!titleBar) throw new Error('Нет шапки основного окна');
  const modal = document.createElement('dialog');
  modal.textContent = 'Настройки звонка';
  modal.style.cssText = 'height:70vh;width:50vw;transform:translateZ(0)';
  document.body.append(modal);

  const cards = () => [
    ...document.querySelectorAll<HTMLElement>('[data-testid="Notification"]')
  ];
  const isIn = (card: HTMLElement, target: HTMLElement) =>
    card.closest('.app-notification-stack')?.parentElement === target;
  const bounds = () => cards().map(card => card.getBoundingClientRect());
  const verify = async (target: HTMLElement) => {
    await wait(
      () =>
        cards().length === 2 &&
        cards().every(
          card => isIn(card, target) && card.getBoundingClientRect().height > 0
        ),
      'Уведомления не появились в нужном слое'
    );
    const [first, second] = bounds();
    // Системный масштаб и шрифт могут добавить вторую строку короткому тексту.
    if (
      first.height < 47 ||
      first.height > 70 ||
      second.height < 47 ||
      second.height > 144
    )
      throw new Error(
        `Вытянутая карточка уведомления: ${first.height}, ${second.height}`
      );
    if (
      Math.abs(first.top - titleBar.getBoundingClientRect().bottom - 16) > 1 ||
      Math.abs(innerWidth - first.right - 16) > 1 ||
      Math.abs(first.width - Math.min(320, innerWidth - 32)) > 1 ||
      second.top < first.bottom + 7
    )
      throw new Error(
        `Уведомления вышли за отступы: ${JSON.stringify(bounds())}`
      );
    return bounds().map(rect => rect.toJSON());
  };

  try {
    const mainWindow = getCurrentWindow();
    const startingSize = await mainWindow.innerSize();
    const scale = await mainWindow.scaleFactor();
    await mainWindow.setFocus().catch(() => undefined);
    for (const dark of [false, true]) {
      useThemeStore(pinia).setTheme(dark);
      pauseNotificationTimeout(
        showNotification({
          title: 'Тестовый участник',
          description: 'покинул звонок',
          type: MessageTypeEnum.success
        })
      );
      pauseNotificationTimeout(
        showNotification({
          title: 'Уведомление',
          description:
            'Второе уведомление с длинной строкой для проверки переноса текста в колонке уведомлений.',
          type: MessageTypeEnum.info
        })
      );
      await nextTick();
      const regular = await verify(document.body);
      modal.showModal();
      const overDialog = await verify(modal);
      await report({
        step: dark ? 'native-notifications-dark' : 'native-notifications-light',
        passed: true,
        regular,
        overDialog,
        viewport: { width: innerWidth, height: innerHeight },
        userAgent: navigator.userAgent
      });
      const close = cards()[0].querySelector<HTMLButtonElement>(
        '[aria-label="Закрыть уведомление"]'
      );
      if (!close) throw new Error('Нет кнопки закрытия уведомления');
      const hitTarget = () => {
        const button = close.getBoundingClientRect();
        return document.elementFromPoint(
          button.x + button.width / 2,
          button.y + button.height / 2
        );
      };
      try {
        await wait(
          () => close.contains(hitTarget()),
          'Кнопка закрытия недоступна'
        );
      } catch (error) {
        const hit = hitTarget();
        throw new Error(
          `${String(error)}. Вместо кнопки: ${hit?.tagName} ${hit?.getAttribute('class')}`
        );
      }
      close.click();
      await wait(
        () => cards().length === 1,
        'Уведомление не закрылось над диалогом'
      );
      modal.close();
      await wait(
        () => !!cards()[0] && isIn(cards()[0], document.body),
        'Уведомление не вернулось из закрывшегося диалога'
      );
      closeNotification();
      if (!dark) {
        await mainWindow.setSize(new LogicalSize(440, 680));
        await wait(() => innerWidth < 500, 'Окно не стало узким');
      }
    }
    await mainWindow.setSize(
      new LogicalSize(startingSize.width / scale, startingSize.height / scale)
    );
  } finally {
    closeNotification();
    modal.remove();
    useThemeStore(pinia).setTheme(false);
  }
}

async function checkDesktopCallActivity(wayland: boolean) {
  const roomId = 'local-portability-room';
  const main = getCurrentWindow();
  if (wayland) {
    const accepted = await invoke<boolean>('desktop_call_toast_show', {
      card: {
        key: 'wayland',
        roomId,
        title: '',
        type: 'info',
        description: 'Участник поднимает руку',
        dark: false
      }
    });
    if (accepted) throw new Error('В Wayland ожидалось системное уведомление');
    await report({
      step: 'native-call-activity-wayland-fallback',
      passed: true
    });
    return;
  }
  await main.setFocus();
  await wait(
    async () => (await readDesktopWindowState('main')).focused,
    'Основное окно не получило фокус'
  );
  const push = async (kind: 'hand' | 'joined' | 'left') => {
    if (
      !(await showTauriCallActivityNotification({
        roomId,
        topicId: call.topicId.value,
        participantId: 'local-participant-1',
        participantName: 'Тестовый участник',
        kind
      }))
    )
      throw new Error(`Уведомление звонка отклонено: ${kind}`);
  };
  const cardWindow = () => TauriWindow.getByLabel('call-activity');
  try {
    await push('hand');
    await wait(
      async () => !!(await (await cardWindow())?.isVisible()),
      'Нет окна уведомления'
    );
    const overlay = (await cardWindow())!;
    const alwaysOnTop = await overlay.isAlwaysOnTop();
    const mainFocused = (await readDesktopWindowState('main')).focused;
    if (!alwaysOnTop || !mainFocused) {
      throw new Error(
        `Уведомление изменило положение или фокус: ${JSON.stringify({ alwaysOnTop, mainFocused })}`
      );
    }
    await main.minimize();
    await wait(() => main.isMinimized(), 'Основное окно не свернулось');
    await push('joined');
    await push('left');
    await wait(
      async () =>
        (await overlay.innerSize()).height >=
        176 * (await overlay.scaleFactor()) - 2,
      'События звонка не собрались в стек'
    );
    const cursor = await cursorPosition();
    const monitor =
      (await monitorFromPoint(cursor.x, cursor.y)) ?? (await primaryMonitor());
    const size = await overlay.outerSize();
    const point = await overlay.outerPosition();
    if (!monitor) throw new Error('Нет монитора для проверки');
    const { position, size: work } = monitor.workArea;
    const margin = 8 * monitor.scaleFactor;
    if (
      Math.abs(position.x + work.width - point.x - size.width - margin) > 2 ||
      Math.abs(point.y - position.y - margin) > 2 ||
      !(await main.isMinimized()) ||
      (await overlay.isFocused())
    )
      throw new Error(
        `Уведомление не в правом верхнем углу: ${JSON.stringify({ point, size, monitor })}`
      );
    await report({
      step: 'native-call-activity',
      passed: true,
      point,
      size,
      workArea: monitor.workArea
    });
    await wait(
      async () => !(await overlay.isVisible()),
      'Уведомления не закрылись по таймеру'
    );
    await push('hand');
    await wait(
      () => overlay.isVisible(),
      'Окно уведомлений не открылось повторно'
    );
  } finally {
    await invoke('desktop_call_toast_clear', { roomId });
    await main.unminimize();
  }
  const overlay = (await cardWindow())!;
  await wait(
    async () => !(await overlay.isVisible()),
    'Уведомления остались после завершения звонка'
  );
}
window.addEventListener(
  'unhandledrejection',
  e => void report({ passed: false, error: String(e.reason) })
);
window.addEventListener(
  'error',
  e => void report({ passed: false, error: e.message })
);
let host: Awaited<ReturnType<typeof openDesktopCallWindow>>;
let endCount = 0;
const options = {
  appContext: app._context,
  signal: new AbortController().signal,
  actions: {
    acceptCall: () => {
      call.isIncoming.value = false;
    },
    leaveCall: () => {
      endCount++;
      call.open.value = false;
    },
    toggleMic: () => {
      call.state.isMicActive = !call.state.isMicActive;
    }
  }
};
try {
  await report({ step: 'fixture-start', passed: true });
  // Входящий вызов должен открываться без нажатия пользователя.
  await sleep(600);
  await report({ step: 'version-probe-request' });
  await report({ step: 'version-probe-response', version: await getVersion() });
  await report({ step: 'capabilities-probe-request' });
  await report({
    step: 'capabilities-probe-response',
    capabilities: await invoke('desktop_call_window_capabilities')
  });
  const activation = navigator.userActivation?.isActive || false;
  host = await openDesktopCallWindow(options);
  if (!host) throw new Error('Отдельное окно недоступно');
  await host.show();
  const doc = host.popup.document;
  await wait(
    () => !!doc.querySelector('[data-testid="DesktopTitleBar"]'),
    'Нет шапки звонка'
  );
  await sleep(400);
  if (!doc.querySelector('.call-modal'))
    throw new Error('DOM окна потерян после навигации');
  await checkNotificationLayout();
  const capabilities = await invoke<any>('desktop_call_window_capabilities');
  await checkDesktopCallActivity(
    capabilities.os === 'linux' && !capabilities.pinSupported
  );
  const readPin = () =>
    capabilities.os === 'linux'
      ? invoke<boolean>('desktop_call_window_pinned')
      : host!.context.nativeWindow.isAlwaysOnTop();
  const readFullscreen = () =>
    capabilities.os === 'linux' && capabilities.pinSupported
      ? invoke<boolean>('desktop_call_window_fullscreen')
      : host!.context.nativeWindow.isFullscreen();
  await report({
    step: 'incoming-without-activation',
    passed: true,
    activation,
    capabilities,
    opener: host.popup.opener === window,
    documentUrl: doc.URL
  });
  doc
    .querySelector<HTMLButtonElement>('.call-modal__control-button--answer')!
    .click();
  const pin = doc.querySelector<HTMLButtonElement>('.desktop-titlebar__pin')!;
  if (!pin) throw new Error('Нет кнопки пина');
  if (host.context.pinSupported) {
    const toggle = host.context.toggleAlwaysOnTop;
    host.context.toggleAlwaysOnTop = async () => {
      try {
        await toggle();
      } catch (error) {
        await report({
          step: 'pin-failure-detail',
          passed: false,
          error: String(error),
          actual: await readPin()
        });
        throw error;
      }
    };
    pin.click();
    await sleep(150);
    await report({
      step: 'pin-observed',
      supported: host.context.pinSupported,
      changing: host.context.pinChanging.value,
      native: await readPin(),
      pressed: pin.getAttribute('aria-pressed'),
      disabled: pin.disabled
    });
    await wait(() => host!.context.alwaysOnTop.value, 'Пин не включился');
    if (!(await readPin())) throw new Error('ОС не закрепила окно');
    await host.context.showMain();
    if (!(await readPin())) throw new Error('Пин потерялся после смены фокуса');
    await host.show();
    for (let cycle = 1; cycle <= 3; cycle++) {
      await host.context.setFullscreen(true);
      await wait(readFullscreen, 'Нет fullscreen');
      await host.context.setFullscreen(false);
      await wait(
        async () => !(await readFullscreen()),
        'Fullscreen не завершился'
      );
      await wait(readPin, 'Пин не восстановлен после fullscreen');
      await report({ step: 'fullscreen-cycle', cycle, passed: true });
    }
    pin.click();
    await wait(() => !host!.context.alwaysOnTop.value, 'Пин не выключился');
  } else {
    if (!pin.disabled || pin.getAttribute('aria-pressed') !== 'false')
      throw new Error('Неподдерживаемый пин показан активным');
    await host.context.setFullscreen(true);
    if (!(await host.context.nativeWindow.isFullscreen()))
      throw new Error('Нет fullscreen без пина');
    await host.context.setFullscreen(false);
    if (await host.context.nativeWindow.isFullscreen())
      throw new Error('Fullscreen без пина не завершился');
  }
  await report({
    step: 'native-pin',
    passed: true,
    supported: host.context.pinSupported
  });
  const largeSize = new LogicalSize(
    Math.min(1400, screen.availWidth),
    Math.min(950, screen.availHeight - 40)
  );
  await host.context.nativeWindow.setSize(largeSize);
  await sleep(1200);
  await host.context.nativeWindow.setSize(largeSize);
  await host.context.nativeWindow.center().catch(() => undefined);
  await sleep(300);
  const area = doc
    .querySelector('.call-modal__participants-panel--grid')
    ?.getBoundingClientRect();
  await report({
    step: 'native-resized',
    viewport: { width: host.popup.innerWidth, height: host.popup.innerHeight },
    screen: { width: screen.width, height: screen.height },
    area: area?.toJSON(),
    count: doc.querySelectorAll('.call-modal__remote-tile').length
  });
  const expectedTiles = area
    ? desktopCallPageSize(area.width, area.height - 40)
    : 6;
  await wait(
    () =>
      doc.querySelectorAll('.call-modal__remote-tile').length === expectedTiles,
    `Неверное число участников для фактической области окна: нужно ${expectedTiles}`
  );
  const tiles = [...doc.querySelectorAll('.call-modal__remote-tile')].map(t => {
    const b = t.getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  });
  if (tiles.some(t => t.y < 0 || t.y + t.height > host!.popup.innerHeight))
    throw new Error('Плитки обрезаны');
  await report({
    step: 'native-grid',
    passed: true,
    expectedTiles,
    nineLimitedByScreen: expectedTiles !== 9,
    tiles,
    viewport: { width: host.popup.innerWidth, height: host.popup.innerHeight }
  });
  await host.dispose();
  await report({ step: 'first-disposed', passed: true });
  host = await openDesktopCallWindow(options);
  if (!host) throw new Error('Повторный звонок не открылся');
  await host.show();
  if (host.context.alwaysOnTop.value)
    throw new Error('Новый звонок унаследовал пин');
  await host.dispose();
  if (endCount) throw new Error('Техническое закрытие завершило звонок');
  await report({ step: 'complete', passed: true });
} catch (error) {
  await report({
    passed: false,
    error: String(error),
    stack: (error as Error).stack
  });
}
