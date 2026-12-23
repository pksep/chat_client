<template>
  <div
    ref="root"
    class="call-roster"
    :class="{ 'call-roster--touch': touchLayout }"
    @pointerenter="handlePointerEnter"
    @pointerleave="handlePointerLeave"
    @keydown.esc.stop.prevent="closeAndFocus"
  >
    <button
      ref="trigger"
      type="button"
      class="call-roster__trigger"
      :aria-label="`Участники звонка: ${participants.length}`"
      :aria-expanded="isOpen"
      :aria-controls="isOpen ? panelId : undefined"
      @click.stop="isOpen = !isOpen"
    >
      <TransitionGroup
        name="call-roster-avatar"
        tag="span"
        class="call-roster__avatars"
        aria-hidden="true"
      >
        <span
          v-for="(participant, index) in visibleParticipants"
          :key="participant.id"
          class="call-roster__avatar-slot"
          :style="{ zIndex: visibleLimit - index }"
        >
          <CachedAvatar
            :path="participant.avatarUrl"
            :initials="participant.initials || '?'"
            class="call-roster__avatar"
          />
        </span>
      </TransitionGroup>
      <span
        v-if="remainingCount > 0"
        class="call-roster__more"
        aria-hidden="true"
      >
        +{{ remainingCount }}
      </span>
    </button>
    <Transition name="call-roster-panel">
      <div v-if="isOpen" class="call-roster__popover" @click.stop>
        <section
          :id="panelId"
          class="call-roster__panel"
          :aria-labelledby="`${panelId}-title`"
        >
          <div class="call-roster__heading">
            <span :id="`${panelId}-title`">Участники звонка</span>
            <span class="call-roster__count">{{ participants.length }}</span>
          </div>
          <TransitionGroup
            name="call-roster-row"
            tag="ul"
            class="call-roster__list"
            aria-label="Участники звонка"
            tabindex="0"
          >
            <li
              v-for="participant in participants"
              :key="participant.id"
              class="call-roster__row"
            >
              <CachedAvatar
                :path="participant.avatarUrl"
                :initials="participant.initials || '?'"
                class="call-roster__avatar"
                aria-hidden="true"
              />
              <span class="call-roster__name" :title="participant.initials">
                {{ participant.initials || 'Участник звонка' }}
              </span>
            </li>
          </TransitionGroup>
        </section>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId } from 'vue';
import type { GroupCallParticipant } from '../../services/useCallState';
import CachedAvatar from '../UI/CachedAvatar.vue';

const props = withDefaults(
  defineProps<{
    participants: GroupCallParticipant[];
    touchLayout: boolean;
    visibleLimit?: number;
  }>(),
  { visibleLimit: 8 }
);

const visibleParticipants = computed(() =>
  props.participants.slice(0, props.visibleLimit)
);
const remainingCount = computed(
  () => props.participants.length - props.visibleLimit
);
const panelId = useId();
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const isOpen = ref(false);
let ownerDocument: Document | undefined;

function handlePointerEnter(event: PointerEvent) {
  if (!props.touchLayout && event.pointerType === 'mouse') isOpen.value = true;
}

function handlePointerLeave(event: PointerEvent) {
  if (!props.touchLayout && event.pointerType === 'mouse') isOpen.value = false;
}

function closeAndFocus() {
  isOpen.value = false;
  trigger.value?.focus();
}

function closeOnOutsideInteraction(event: Event) {
  if (root.value && !event.composedPath().includes(root.value)) {
    isOpen.value = false;
  }
}

onMounted(() => {
  ownerDocument = root.value?.ownerDocument;
  ownerDocument?.addEventListener('pointerdown', closeOnOutsideInteraction, true);
  ownerDocument?.addEventListener('focusin', closeOnOutsideInteraction, true);
});
onUnmounted(() => {
  ownerDocument?.removeEventListener('pointerdown', closeOnOutsideInteraction, true);
  ownerDocument?.removeEventListener('focusin', closeOnOutsideInteraction, true);
});
</script>

<style scoped>
.call-roster {
  position: relative;
  flex: none;
  color: var(--text-primary);
}

.call-roster__trigger,
.call-roster__avatars {
  display: flex;
  align-items: center;
}

.call-roster__trigger {
  gap: 4px;
  min-height: 28px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  cursor: pointer;
}

.call-roster__avatar-slot {
  position: relative;
  width: 24px;
  height: 24px;
  transition:
    width 180ms ease,
    opacity 180ms ease,
    scale 180ms ease;
}

.call-roster__avatar-slot + .call-roster__avatar-slot {
  margin-inline-start: -4px;
}

.call-roster :deep(.call-roster__avatar) {
  --size-avatar: 12px;
  flex: 0 0 24px;
  border-radius: 50%;
}

.call-roster__avatar-slot > :deep(.call-roster__avatar) {
  box-shadow: 0 0 0 1px var(--surface-input-primary);
}

.call-roster-avatar-enter-from,
.call-roster-avatar-leave-to {
  width: 0;
  opacity: 0;
  scale: 0.75;
}

.call-roster__popover {
  position: absolute;
  z-index: 45;
  inset-block-start: 100%;
  inset-inline-start: 50%;
  width: 240px;
  max-width: calc(100vw - 32px);
  padding-top: 6px;
  transform: translateX(-50%);
  cursor: default;
}

.call-roster--touch .call-roster__popover {
  inset-block-start: calc(100% + 28px);
}

.header-call-roster-enter-active,
.header-call-roster-leave-active {
  transition:
    opacity 180ms ease,
    scale 180ms ease;
}

.header-call-roster-enter-from,
.header-call-roster-leave-to {
  opacity: 0;
  scale: 0.9;
}

.call-roster__panel {
  box-sizing: border-box;
  padding: 8px 8px 4px;
  border-radius: 16px;
  background: var(--surface-input-primary);
  box-shadow: 0 2px 8px rgb(0 0 0 / 8%);
}

.call-roster__heading {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-bottom: 6px;
  font-size: 16px;
  line-height: 20px;
}

.call-roster__count {
  min-width: 20px;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: 10px;
  background: var(--action-primary-bg, #77a6ff);
  color: white;
  font-size: 14px;
  text-align: center;
}

.call-roster__list {
  max-height: min(356px, calc(100dvh - 120px));
  margin: 0;
  padding: 0;
  overflow: auto;
  overscroll-behavior: contain;
  list-style: none;
}

.call-roster__row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 44.5px;
  padding: 0 5px;
  border-top: 0.5px solid var(--border-table);
  font-size: 14px;
  line-height: 20px;
  transition:
    height 180ms ease,
    opacity 180ms ease;
}

.call-roster__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.call-roster-row-enter-from,
.call-roster-row-leave-to {
  height: 0;
  opacity: 0;
}

.call-roster-panel-enter-active,
.call-roster-panel-leave-active {
  transition: opacity 150ms ease;
}

.call-roster-panel-enter-from,
.call-roster-panel-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .call-roster__avatar-slot,
  .call-roster__row,
  .header-call-roster-enter-active,
  .header-call-roster-leave-active,
  .call-roster-panel-enter-active,
  .call-roster-panel-leave-active {
    transition: none;
  }
}
</style>
