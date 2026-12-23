<template>
  <CallRecordingPlayer
    :recording="recording"
    :stream-url="source"
    :outgoing="outgoing"
    :loading="loading"
    :failed="failed"
    @load="load"
    @playback-error="resetFailed"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, shallowRef, watch } from 'vue';
import type { IMedia } from '../interfaces/interfaces';
import CallRecordingPlayer from '../Calls/CallRecordingPlayer.vue';
import {
  buildMediaSourceUrl,
  ensureMediaObjectUrl,
  inquiryMediaRevision,
  isInquiryFile,
  readResponseBlobWithinLimit
} from '../../services/useMediaBlobCache';

const props = defineProps<{ media: IMedia; outgoing?: boolean }>();
const source = shallowRef('');
const recording = shallowRef<Blob>();
const loading = shallowRef(false);
const failed = shallowRef(false);
let current: AbortController | undefined;
const maxWaveformBytes = 12 * 1024 * 1024;
const path = () => props.media.localPath || props.media.path || '';

function reset() {
  current?.abort();
  current = undefined;
  source.value = '';
  recording.value = undefined;
  loading.value = false;
  failed.value = false;
}

function resetFailed() {
  reset();
  failed.value = true;
}

watch(
  [path, () => (isInquiryFile(path()) ? inquiryMediaRevision.value : 0)],
  reset,
  { flush: 'sync' }
);
onBeforeUnmount(reset);

async function load() {
  const mediaPath = path();
  if (!mediaPath || loading.value) return;
  const controller = new AbortController();
  current = controller;
  loading.value = true;
  failed.value = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (isInquiryFile(mediaPath)) {
      const url = await ensureMediaObjectUrl(mediaPath);
      if (current !== controller) return;
      if (!url) throw new Error('Аудиозапись недоступна');
      source.value = url;
      return;
    }

    const url = buildMediaSourceUrl(mediaPath);
    if (props.media.size > 0 && props.media.size <= maxWaveformBytes) {
      timeout = setTimeout(() => controller.abort(), 20_000);
      const response = await fetch(url, {
        credentials: 'include',
        signal: controller.signal
      }).catch(() => undefined);
      const blob = response?.ok
        ? await readResponseBlobWithinLimit(response, maxWaveformBytes).catch(
            () => undefined
          )
        : undefined;
      if (current !== controller) return;
      if (blob?.size) {
        recording.value = blob;
        return;
      }
    }
    if (current === controller) source.value = url;
  } catch {
    if (current === controller) failed.value = true;
  } finally {
    clearTimeout(timeout);
    if (current === controller) {
      loading.value = false;
      current = undefined;
    }
  }
}
</script>
