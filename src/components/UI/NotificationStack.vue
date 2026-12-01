<template>
  <Teleport :to="target">
    <div
      v-if="state.items.length"
      ref="layer"
      class="notification-column app-notification-stack"
      :popover="supportsPopover ? 'manual' : undefined"
    >
      <AppNotification
        v-for="notification in state.items"
        :key="notification.key"
        :notification="notification"
        :data-testid="props.dataTestid"
        @pointerenter="pauseNotificationTimeout(notification.key)"
        @pointerleave="resumeNotificationTimeout(notification.key)"
        @close="closeNotification(notification.key)"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import AppNotification from './AppNotification.vue';
import '../../assets/notification-column.css';
import { useNotifications } from '../../composables/useNotifications';

const props = withDefaults(defineProps<{ dataTestid?: string }>(), {
  dataTestid: 'Notification'
});
const {
  state,
  closeNotification,
  pauseNotificationTimeout,
  resumeNotificationTimeout
} = useNotifications();
const target = shallowRef<HTMLElement | string>('body');
const layer = ref<HTMLElement | null>(null);
const supportsPopover = typeof HTMLElement.prototype.showPopover === 'function';
let dialogs: HTMLDialogElement[] = [];
let observer: MutationObserver | undefined;

const trackDialog = (dialog: HTMLDialogElement) => {
  if (dialog.matches(':modal') && !dialogs.includes(dialog))
    dialogs.push(dialog);
};

onMounted(() => {
  document
    .querySelectorAll<HTMLDialogElement>('dialog:modal')
    .forEach(trackDialog);
  target.value = dialogs.at(-1) || 'body';
  // Внешние popover видны, но остаются inert при открытом native dialog.
  observer = new MutationObserver(records => {
    for (const record of records) {
      if (
        record.type === 'attributes' &&
        record.target instanceof HTMLDialogElement
      ) {
        dialogs = dialogs.filter(dialog => dialog !== record.target);
        trackDialog(record.target);
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node instanceof HTMLDialogElement) trackDialog(node);
        node
          .querySelectorAll<HTMLDialogElement>('dialog:modal')
          .forEach(trackDialog);
      }
    }
    dialogs = dialogs.filter(
      dialog => dialog.isConnected && dialog.matches(':modal')
    );
    target.value = dialogs.at(-1) || 'body';
  });
  observer.observe(document.body, {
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
</style>
