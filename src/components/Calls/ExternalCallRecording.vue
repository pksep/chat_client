<template>
  <div v-if="props.call.recordingIds.length" class="external-call-recording">
    <select
      v-if="props.call.recordingIds.length > 1"
      :value="props.recordingId"
      aria-label="Запись звонка"
      @change="
        emit('update:recordingId', ($event.target as HTMLSelectElement).value)
      "
    >
      <option
        v-for="(id, index) in props.call.recordingIds"
        :key="id"
        :value="id"
      >
        Запись {{ index + 1 }}
      </option>
    </select>
    <CallRecordingPlayer
      :key="`${props.call.id}:${props.recordingId}`"
      :recording="recording"
      :duration-hint="
        props.call.recordingIds.length === 1 ? props.call.durationSeconds : 0
      "
      :outgoing="props.call.direction !== 1"
      :loading="loading"
      :failed="failed"
      @load="load"
      @playback-error="markPlaybackFailed"
      @contextmenu="openMenu"
    />
    <Teleport v-if="props.download && isOpen[menuKey]" to="body">
      <MessageContextMenu
        :message-id="menuKey"
        :message="''"
        :is-open="isOpen"
        :position="position"
        :download-recording="props.download"
        data-testid="ExternalCallRecording"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import CallRecordingPlayer from './CallRecordingPlayer.vue';
import MessageContextMenu from '../Messages/MessageContextMenu.vue';
import {
  closeActivePopover,
  isOpen,
  openActivePopover,
  position
} from '../../composables/useContextMenu';
import {
  requestExternalRecording,
  type ExternalCall
} from '../../services/useExternalCalls';

const props = defineProps<{
  call: ExternalCall;
  recordingId: string;
  download?: () => void;
}>();
const emit = defineEmits<{ 'update:recordingId': [id: string] }>();
const menuKey = computed(() => `external-call-recording:${props.call.id}`);
const recording = shallowRef<Blob>();
const loading = ref(false);
const failed = ref(false);
let request: AbortController | undefined;

function reset() {
  request?.abort();
  request = undefined;
  recording.value = undefined;
  loading.value = false;
  failed.value = false;
}

watch(
  [() => props.call.id, () => props.recordingId],
  () => {
    reset();
    // У коротких записей волна готова к первому нажатию. Большие грузим по запросу.
    if (props.call.durationSeconds > 0 && props.call.durationSeconds <= 600) {
      void load();
    }
  },
  { immediate: true }
);
watch(menuKey, (_, previous) => {
  if (isOpen.value[previous]) closeActivePopover(previous);
});
onBeforeUnmount(() => {
  if (isOpen.value[menuKey.value]) closeActivePopover(menuKey.value);
  reset();
});

function openMenu(event: MouseEvent) {
  if (props.recordingId && props.download) openActivePopover(menuKey.value, event);
}

function markPlaybackFailed() {
  reset();
  failed.value = true;
}

async function load() {
  if (!props.recordingId || loading.value) return;
  request = new AbortController();
  const { signal } = request;
  loading.value = true;
  failed.value = false;
  try {
    const response = await requestExternalRecording(
      props.call,
      props.recordingId,
      undefined,
      'GET',
      signal
    );
    const audio = await response.blob();
    if (!signal.aborted) recording.value = audio;
  } catch {
    if (!signal.aborted) failed.value = true;
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}
</script>

<style scoped>
.external-call-recording {
  display: grid;
  gap: 6px;
  width: min(288px, calc(100% - 20px));
  margin-top: 6px;
}

.external-call-recording select {
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  color: var(--text-primary);
  background: var(--surface-overlay);
}

@media (width <= 768px) {
  .external-call-recording {
    width: min(288px, calc(100% - 8px));
  }
}
</style>
