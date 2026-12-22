<template>
  <div
    ref="player"
    class="call-audio"
    :class="{
      'call-audio--outgoing': props.outgoing,
      'call-audio--unloaded': !source
    }"
    @loadedmetadata.capture="handleMetadata"
  >
    <AudioPlayer
      :src="source || undefined"
      :waveform="visibleWaveform"
      data-testid="ChatAudioPlayer"
      @error="emit('playback-error')"
    />
    <button
      v-if="!source"
      class="call-audio__load"
      type="button"
      :disabled="props.loading && playRequested"
      :aria-busy="props.loading && playRequested"
      :aria-label="loadLabel"
      @click="requestPlayback"
    >
      <span
        aria-hidden="true"
        :class="{
          'call-audio__loading': props.loading && playRequested,
          'call-audio__play': !props.loading || !playRequested
        }"
      />
    </button>
    <span
      v-if="!source"
      class="call-audio__meta"
      :role="props.failed ? 'status' : undefined"
    >
      {{ props.failed ? 'Запись недоступна' : durationLabel }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { AudioPlayer } from '@pksep/yui';
import { useElementSize } from '@vueuse/core';
import { computed, ref, watch } from 'vue';

const props = defineProps<{
  recording?: Blob;
  streamUrl?: string;
  durationHint?: number;
  outgoing?: boolean;
  loading: boolean;
  failed: boolean;
}>();
const emit = defineEmits<{ load: []; 'playback-error': [] }>();
const player = ref<HTMLDivElement>();
const source = ref('');
const playRequested = ref(false);
const duration = ref(0);
const waveform = ref<number[]>([]);
const barCount = 44;
const placeholderWaveform = Array.from({ length: barCount }, () => 0.18);
const { width: playerWidth } = useElementSize(player);
const visibleWaveform = computed(() => {
  const samples = waveform.value.length ? waveform.value : placeholderWaveform;
  if (!playerWidth.value) return samples;
  // 40 px and 5 px on each side, plus 15 px horizontal padding.
  const availableWidth = playerWidth.value - 120;
  const count = Math.min(
    samples.length,
    Math.max(1, Math.floor((availableWidth + 2) / 4))
  );
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor((index * samples.length) / count);
    const end = Math.floor(((index + 1) * samples.length) / count);
    return Math.max(...samples.slice(start, end));
  });
});
const loadLabel = computed(() => {
  if (props.loading && playRequested.value) return 'Загружаем запись…';
  return props.failed ? 'Повторить загрузку записи' : 'Воспроизвести запись';
});
const durationLabel = computed(() => {
  if (!props.durationHint) return '–:––';
  const seconds = Math.round(props.durationHint);
  return [Math.floor(seconds / 60), seconds % 60]
    .map(value => String(value).padStart(2, '0'))
    .join(':');
});

watch(
  [() => props.recording, () => props.streamUrl],
  ([recording, streamUrl], _, onCleanup) => {
    duration.value = 0;
    waveform.value = [];
    const url = recording ? URL.createObjectURL(recording) : streamUrl || '';
    source.value = url;
    if (recording) onCleanup(() => URL.revokeObjectURL(url));
  },
  { immediate: true }
);

watch(
  [() => props.recording, duration],
  async ([recording, length], _, onCleanup) => {
    // Декодирование копит PCM в памяти. Длинные записи сохраняют шкалу перемотки.
    if (
      !recording ||
      !length ||
      length > 1800 ||
      recording.size > 12 * 1024 * 1024 ||
      typeof OfflineAudioContext === 'undefined'
    )
      return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      const encoded = await recording.arrayBuffer();
      if (!active) return;
      const decoded = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(
        encoded
      );
      if (active) waveform.value = getWaveform(decoded);
    } catch {
      // Воспроизведение доступно и для форматов, которые Web Audio не декодирует.
    }
  }
);

watch(
  () => props.failed,
  failed => {
    if (failed) playRequested.value = false;
  }
);

function getWaveform(buffer: AudioBuffer): number[] {
  const samples = Array.from(
    { length: buffer.numberOfChannels },
    (_, channel) => buffer.getChannelData(channel)
  );
  const samplesPerBar = Math.max(1, Math.ceil(buffer.length / barCount));
  const stride = Math.max(1, Math.floor(samplesPerBar / 240));
  const amplitudes = Array.from({ length: barCount }, (_, bar) => {
    const start = bar * samplesPerBar;
    const end = Math.min(start + samplesPerBar, buffer.length);
    let peak = 0;
    let energy = 0;
    let count = 0;
    for (const channel of samples) {
      for (let index = start; index < end; index += stride) {
        const level = Math.abs(channel[index]);
        peak = Math.max(peak, level);
        energy += level * level;
        count++;
      }
    }
    return count ? 0.6 * Math.sqrt(energy / count) + 0.4 * peak : 0;
  });
  const sorted = [...amplitudes].sort((a, b) => a - b);
  const reference = Math.max(0.01, sorted[Math.floor(barCount * 0.9)]);
  return amplitudes.map(
    level => 0.13 + 0.81 * Math.min(1, (level / reference) ** 0.7)
  );
}

function requestPlayback() {
  playRequested.value = true;
  if (!props.loading) emit('load');
}

async function handleMetadata(event: Event) {
  const element = event.target;
  if (!(element instanceof HTMLAudioElement) || element.src !== source.value)
    return;
  duration.value = Number.isFinite(element.duration) ? element.duration : 0;
  if (!playRequested.value) return;
  playRequested.value = false;
  try {
    await element.play();
  } catch (error) {
    if (
      element.src === source.value &&
      !(
        error instanceof DOMException &&
        ['AbortError', 'NotAllowedError'].includes(error.name)
      )
    )
      emit('playback-error');
  }
}
</script>

<style scoped>
.call-audio {
  --call-audio-accent: var(--action-primary-bg);
  position: relative;
}

.call-audio :deep(.yui-audio-player) {
  grid-template-columns: 40px minmax(0, 1fr) 40px;
  min-height: 60px;
  gap: 5px;
  padding: 10px 15px;
  border: 0;
  border-radius: 20px;
  background: var(--surface-overlay);
}

.call-audio--outgoing :deep(.yui-audio-player) {
  background: var(--tag-blue-bg);
}

:is([data-theme='dark'], .theme-dark)
  .call-audio--outgoing
  :deep(.yui-audio-player) {
  background: var(--surface-overlay);
}

.call-audio :deep(.yui-audio-player__toggle),
.call-audio__load {
  width: 40px;
  height: 40px;
  background: var(--call-audio-accent);
  color: var(--text-on-brand);
}

.call-audio__load {
  position: absolute;
  top: 50%;
  left: 15px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  transform: translateY(-50%);
  cursor: pointer;
}

:is([data-theme='dark'], .theme-dark)
  .call-audio
  :deep(.yui-audio-player__toggle),
:is([data-theme='dark'], .theme-dark) .call-audio__load {
  color: var(--surface-overlay);
}

.call-audio__play {
  width: 0;
  height: 0;
  margin-left: 3px;
  border-block: 7px solid transparent;
  border-left: 11px solid currentColor;
}

.call-audio__loading {
  width: 16px;
  height: 16px;
  border: 2px solid rgb(255 255 255 / 35%);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: call-audio-spinner 0.8s linear infinite;
}

.call-audio :deep(.yui-audio-player__timeline) {
  min-width: 0;
  gap: 0;
}

.call-audio :deep(.yui-audio-player__bars) {
  inset: 2px 0;
  gap: 2px;
  overflow: hidden;
  opacity: 1;
  pointer-events: none;
}

.call-audio :deep(.yui-audio-player__bars span) {
  flex: 0 0 2px;
  border-radius: 0.5px;
}

.call-audio :deep(.yui-audio-player__bars--played) {
  color: var(--call-audio-accent);
}

.call-audio :deep(.yui-audio-player__seek) {
  touch-action: pan-y pinch-zoom;
}

.call-audio :deep(.yui-audio-player__time),
.call-audio__meta {
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 15px;
}

.call-audio__meta {
  position: absolute;
  right: 60px;
  bottom: 10px;
  left: 60px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}

.call-audio--unloaded :deep(.yui-audio-player__time),
.call-audio--unloaded :deep(.yui-audio-player__toggle) {
  visibility: hidden;
}

.call-audio--unloaded :deep(.yui-audio-player__bars) {
  opacity: 0.5;
}

.call-audio :deep(.yui-audio-player__speed) {
  align-self: start;
  min-width: 0;
  min-height: 22px;
  margin-top: 3px;
  background: var(--surface-input-secondary);
  font-size: 12px;
  font-weight: 500;
}

.call-audio__load:focus-visible {
  outline: 2px solid var(--text-link);
  outline-offset: 3px;
}

@keyframes call-audio-spinner {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .call-audio__loading {
    animation: none;
  }
}
</style>
