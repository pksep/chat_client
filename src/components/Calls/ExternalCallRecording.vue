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
    <component
      :is="audioPlayer"
      v-if="source && audioPlayer"
      :src="source"
      data-testid="ExternalCallAudio"
      @error="markPlaybackFailed"
    />
    <audio
      v-else-if="source"
      :src="source"
      controls
      autoplay
      @error="markPlaybackFailed"
    />
    <button v-else type="button" :disabled="loading" @click="load">
      {{
        loading
          ? 'Загрузка записи…'
          : failed
            ? 'Повторить загрузку записи'
            : 'Воспроизвести запись'
      }}
    </button>
  </div>
</template>

<script setup lang="ts">
import * as yui from '@pksep/yui';
import { onBeforeUnmount, ref, watch, type Component } from 'vue';
import {
  requestExternalRecording,
  type ExternalCall
} from '../../services/useExternalCalls';

const props = defineProps<{ call: ExternalCall; recordingId: string }>();
const emit = defineEmits<{ 'update:recordingId': [id: string] }>();
// Старые выпуски YUI позволяют воспроизводить запись системным плеером.
const audioPlayer = Reflect.get(yui, 'AudioPlayer') as Component | undefined;
const source = ref('');
const loading = ref(false);
const failed = ref(false);
let request: AbortController | undefined;

function reset() {
  request?.abort();
  request = undefined;
  if (source.value) URL.revokeObjectURL(source.value);
  source.value = '';
  loading.value = false;
  failed.value = false;
}

watch(() => [props.call.id, props.recordingId], reset);
onBeforeUnmount(reset);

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
    if (!signal.aborted) source.value = URL.createObjectURL(audio);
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
  width: min(320px, 100%);
  margin-top: 6px;
}

.external-call-recording audio {
  width: 100%;
}

.external-call-recording button,
.external-call-recording select {
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  color: var(--text-primary);
  background: var(--surface-overlay);
}
</style>
