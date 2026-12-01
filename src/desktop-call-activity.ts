import { invoke } from '@tauri-apps/api/core';
import { createApp, h, nextTick, shallowRef } from 'vue';
import AppNotification from './components/UI/AppNotification.vue';
import type { INotificationItem } from './composables/useNotifications';
import { createNotificationTimeouts } from './utils/notification-timeouts';
import '@pksep/yui/styles';
import '@fontsource-variable/inter';
import './assets/globals.css';
import './assets/notification-column.css';
import './assets/desktop-call-activity.css';

type Card = Pick<INotificationItem, 'title' | 'description' | 'type'> & {
  dark: boolean;
};
type Frame = { revision: number; cards: [number, Card][] };

declare global {
  interface Window {
    renderCallActivity(frame: Frame): Promise<void>;
  }
}

const stack = document.querySelector<HTMLElement>('#call-activity')!;
const cards = shallowRef<Frame['cards']>([]);
const shown = new Set<number>();
const hovered = new Set<number>();
let lastRevision = 0;

const reportError = (error: unknown) =>
  console.warn('Не удалось обновить уведомление звонка:', error);
const act = (id: number, activate: boolean) => {
  timeouts.pause(id);
  void invoke('desktop_call_toast_action', { id, activate }).catch(reportError);
};
const timeouts = createNotificationTimeouts(id => act(id, false));

createApp({
  render: () =>
    cards.value.map(([id, card]) =>
      h(AppNotification, {
        key: id,
        notification: {
          key: id,
          title: card.title,
          description: card.description,
          type: card.type
        },
        onPointerenter: () => {
          hovered.add(id);
          timeouts.pause(id);
        },
        onPointerleave: () => {
          hovered.delete(id);
          if (shown.has(id)) timeouts.resume(id);
        },
        onClose: () => act(id, false),
        onClick: (event: MouseEvent) => {
          if (
            event.target instanceof Element &&
            !event.target.closest('button')
          )
            act(id, true);
        }
      })
    )
}).mount(stack);

window.renderCallActivity = async ({ revision, cards: next }) => {
  lastRevision = revision;
  const ids = new Set(next.map(([id]) => id));
  for (const [id] of cards.value) {
    if (ids.has(id)) continue;
    timeouts.pause(id);
    shown.delete(id);
    hovered.delete(id);
  }
  cards.value = next;
  if (!next.length) return;

  const dark = next.at(-1)?.[1].dark === true;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('theme-dark', dark);
  document.documentElement.classList.toggle('theme-light', !dark);
  await nextTick();
  // Сначала инициируем раскладку, чтобы дождаться реально используемого шрифта.
  stack.getBoundingClientRect();
  await document.fonts.ready;
  if (revision !== lastRevision) return;
  const placed = await invoke<boolean>('desktop_call_toast_rendered', {
    revision,
    height: Math.ceil(document.body.getBoundingClientRect().height)
  }).catch(reportError);
  if (!placed || revision !== lastRevision) return;
  for (const [id] of next) {
    if (shown.has(id)) continue;
    shown.add(id);
    if (!hovered.has(id)) timeouts.resume(id);
  }
};

void invoke('desktop_call_toast_ready').catch(reportError);
