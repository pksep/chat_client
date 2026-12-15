<template>
  <Teleport :to="target">
    <div
      v-if="items.length"
      ref="layer"
      class="notification-column app-notification-stack"
      :class="{ 'app-notification-stack--in-call': props.inCall }"
      :popover="supportsPopover ? 'manual' : undefined"
    >
      <AppNotification
        v-for="notification in items"
        :key="notification.key"
        :notification="notification"
        :data-testid="props.dataTestid"
        @pointerenter="pauseNotificationTimeout(notification.key)"
        @pointerleave="resumeAfterInteraction($event, notification.key)"
        @focusin="pauseNotificationTimeout(notification.key)"
        @focusout="resumeAfterInteraction($event, notification.key)"
        @close="closeNotification(notification.key)"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch
} from 'vue';
import AppNotification from './AppNotification.vue';
import { useDesktopCallWindowContext } from '../Desktop/call-window-context';
import '../../assets/notification-column.css';
import { useNotifications } from '../../composables/useNotifications';
import { isModalVisible, open, roomId } from '../../services/useCallState';

const props = withDefaults(
  defineProps<{ dataTestid?: string; inCall?: boolean }>(),
  {
    dataTestid: 'Notification'
  }
);
const {
  state,
  closeNotification,
  pauseNotificationTimeout,
  resumeNotificationTimeout
} = useNotifications();
const resumeAfterInteraction = (
  event: PointerEvent | FocusEvent,
  key: number
) => {
  const card = event.currentTarget as HTMLElement;
  if (event.type === 'pointerleave') {
    if (card.matches(':focus-within')) return;
  } else if (
    card.matches(':hover') ||
    card.contains(event.relatedTarget as Node | null)
  ) {
    return;
  }
  resumeNotificationTimeout(key);
};
const renderWindow = useDesktopCallWindowContext()?.renderWindow ?? window;
const renderDocument = renderWindow.document;
const target = shallowRef<HTMLElement>(renderDocument.body);
const layer = ref<HTMLElement | null>(null);
const supportsPopover =
  typeof renderWindow.HTMLElement.prototype.showPopover === 'function';
const items = computed(() =>
  state.items.filter(item => {
    if (!item.callRoomId) return !props.inCall;
    return (
      open.value &&
      item.callRoomId === roomId.value &&
      isModalVisible.value === Boolean(props.inCall)
    );
  })
);
let dialogs: HTMLDialogElement[] = [];
let observer: MutationObserver | undefined;

const trackDialog = (dialog: HTMLDialogElement) => {
  if (dialog.matches(':modal') && !dialogs.includes(dialog))
    dialogs.push(dialog);
};

onMounted(() => {
  renderDocument
    .querySelectorAll<HTMLDialogElement>('dialog:modal')
    .forEach(trackDialog);
  target.value = dialogs.at(-1) || renderDocument.body;
  // Внешние popover видны, но остаются inert при открытом native dialog.
  observer = new renderWindow.MutationObserver(records => {
    for (const record of records) {
      if (
        record.type === 'attributes' &&
        (record.target as Element).matches('dialog')
      ) {
        const dialog = record.target as HTMLDialogElement;
        dialogs = dialogs.filter(current => current !== dialog);
        trackDialog(dialog);
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const element = node as Element;
        if (element.matches('dialog'))
          trackDialog(element as HTMLDialogElement);
        element
          .querySelectorAll<HTMLDialogElement>('dialog:modal')
          .forEach(trackDialog);
      }
    }
    dialogs = dialogs.filter(
      dialog => dialog.isConnected && dialog.matches(':modal')
    );
    target.value = dialogs.at(-1) || renderDocument.body;
  });
  observer.observe(renderDocument.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['open']
  });
});

watch(
  [target, layer],
  () => {
    if (
      supportsPopover &&
      layer.value?.isConnected &&
      !layer.value.matches(':popover-open')
    ) {
      layer.value.showPopover();
    }
  },
  { flush: 'post' }
);

onBeforeUnmount(() => {
  observer?.disconnect();
});
</script>

<style scoped>
.app-notification-stack {
  position: fixed;
  inset: calc(var(--notification-viewport-top, 0px) + 16px) 16px auto auto;
  z-index: 3000;
  box-sizing: border-box;
  display: flex;
  width: min(320px, calc(100vw - 32px));
  /* WKWebView может растянуть top-layer элемент. Размер карточек задаёт flex. */
  height: 0;
  min-height: 0;
  max-height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
  pointer-events: none;
}
.app-notification-stack[popover]:not(:popover-open) {
  display: none;
}
.app-notification-stack--in-call {
  z-index: 100000;
}
</style>
