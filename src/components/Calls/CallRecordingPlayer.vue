<template>
  <div
    class="call-audio"
    :class="{ 'call-audio--outgoing': props.outgoing }"
    data-testid="ExternalCallAudio"
  >
    <audio
      v-if="source"
      :key="source"
      ref="audio"
      :src="source"
      preload="metadata"
      @loadedmetadata="handleMetadata"
      @durationchange="syncTime"
      @timeupdate="syncTime"
      @seeked="syncTime"
      @play="playing = true"
      @playing="startProgress"
      @waiting="stopProgress"
      @pause="pauseProgress"
      @ended="finishPlayback"
      @error="handleMediaError"
    />
    <button
      class="call-audio__play"
      type="button"
      :disabled="props.loading && playRequested"
      :aria-label="playLabel"
      :aria-busy="props.loading && playRequested"
      data-testid="ExternalCallAudio-Play"
      @click="togglePlayback"
    >
      <span
        aria-hidden="true"
        :class="[
          'call-audio__glyph',
          props.loading && playRequested
            ? 'call-audio__glyph--loading'
            : playing
              ? 'call-audio__glyph--pause'
              : 'call-audio__glyph--play'
        ]"
      />
    </button>

    <div class="call-audio__timeline">
      <div
        ref="waveformElement"
        class="call-audio__waveform"
        :style="{ '--call-audio-bar-size': `${barSize}px` }"
        :class="{
          'call-audio__waveform--seekable': duration > 0,
          'call-audio__waveform--placeholder': !waveform.length
        }"
        @pointerdown="startSeek"
        @pointermove="moveSeek"
        @pointerup="finishSeek"
        @pointercancel="cancelSeek"
        @lostpointercapture="cancelSeek"
      >
        <div
          v-for="layer in ['base', 'elapsed']"
          :key="layer"
          class="call-audio__bars"
          :class="{ 'call-audio__bars--elapsed': layer === 'elapsed' }"
          aria-hidden="true"
        >
          <span
            v-for="(height, index) in visibleWaveform"
            :key="index"
            :style="{ height: `${height}%` }"
          />
        </div>
        <input
          class="call-audio__seek"
          type="range"
          min="0"
          :max="duration || 1"
          :value="position"
          step="0.1"
          :disabled="!duration"
          aria-label="Позиция воспроизведения"
          :aria-valuetext="`${formatTime(position)} из ${formatTime(Math.round(duration))}`"
          @input="seek"
        />
      </div>
      <div class="call-audio__meta">
        <span v-if="props.failed" class="call-audio__status" role="status"
          >Запись недоступна</span
        >
        <template v-else>
          <span v-if="position > 0" class="call-audio__elapsed">{{
            formatTime(position)
          }}</span>
          <span>{{
            displayedDuration
              ? formatTime(Math.round(displayedDuration))
              : '–:––'
          }}</span>
        </template>
      </div>
    </div>

    <button
      class="call-audio__speed"
      type="button"
      :disabled="!source"
      :aria-label="`Скорость воспроизведения ${speed}×`"
      @click="changeSpeed"
    >
      {{ speed }}×
    </button>
  </div>
</template>

<script setup lang="ts">
import { useElementSize } from '@vueuse/core';
import { computed, onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{
  recording?: Blob;
  durationHint?: number;
  outgoing?: boolean;
  loading: boolean;
  failed: boolean;
}>();
const emit = defineEmits<{ load: []; 'playback-error': [] }>();
const audio = ref<HTMLAudioElement>();
const waveformElement = ref<HTMLDivElement>();
const source = ref('');
const playing = ref(false);
const playRequested = ref(false);
const position = ref(0);
const duration = ref(0);
const displayedDuration = computed(
  () => duration.value || props.durationHint || 0
);
const barSize = 2;
const barCount = 44;
const placeholderWaveform = Array.from({ length: barCount }, () => 18);
const waveform = ref<number[]>([]);
const { width: waveformWidth } = useElementSize(waveformElement);
const visibleWaveform = computed(() => {
  const samples = waveform.value.length ? waveform.value : placeholderWaveform;
  const count = Math.min(
    samples.length,
    Math.floor((waveformWidth.value + barSize) / (barSize * 2))
  );
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor((index * samples.length) / count);
    const end = Math.floor(((index + 1) * samples.length) / count);
    return Math.max(...samples.slice(start, end));
  });
});
const speeds = [1, 1.5, 2] as const;
const speedIndex = ref(0);
const speed = computed(() => speeds[speedIndex.value]);
let progressFrame = 0;
let seekPointer: { id: number; x: number; y: number; active: boolean } | null =
  null;

const playLabel = computed(() => {
  if (props.loading && playRequested.value) return 'Загружаем запись…';
  if (props.failed) return 'Повторить загрузку записи';
  if (!source.value) return 'Воспроизвести запись';
  return playing.value ? 'Пауза' : 'Воспроизвести';
});

watch(
  () => props.recording,
  (recording, _, onCleanup) => {
    stopProgress();
    playing.value = false;
    position.value = 0;
    duration.value = 0;
    waveform.value = [];
    drawProgress(0);
    const url = recording ? URL.createObjectURL(recording) : '';
    source.value = url;
    if (url) onCleanup(() => URL.revokeObjectURL(url));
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

onBeforeUnmount(stopProgress);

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
    level => 9 + 85 * Math.min(1, (level / reference) ** 0.7)
  );
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function drawProgress(time: number) {
  const percentage = duration.value
    ? Math.min(time / duration.value, 1) * 100
    : 0;
  waveformElement.value?.style.setProperty(
    '--call-audio-progress',
    `${percentage}%`
  );
}

function syncTime() {
  const element = audio.value;
  if (!element) return;
  duration.value = Number.isFinite(element.duration) ? element.duration : 0;
  position.value = element.currentTime;
  drawProgress(position.value);
  if (element.playbackRate !== speed.value) element.playbackRate = speed.value;
}

function stopProgress() {
  cancelAnimationFrame(progressFrame);
  progressFrame = 0;
}

function frame() {
  const element = audio.value;
  if (!element || element.paused || element.ended) {
    progressFrame = 0;
    return;
  }
  drawProgress(element.currentTime);
  progressFrame = requestAnimationFrame(frame);
}

function startProgress() {
  playing.value = true;
  if (!progressFrame) frame();
}

function pauseProgress() {
  playing.value = false;
  stopProgress();
  syncTime();
}

function finishPlayback() {
  if (audio.value) audio.value.currentTime = 0;
  pauseProgress();
}

function handleMediaError(event: Event) {
  if (event.currentTarget === audio.value) emit('playback-error');
}

function handleMetadata() {
  syncTime();
  const element = audio.value;
  if (playRequested.value && element) {
    playRequested.value = false;
    void play(element);
  }
}

function seek(event: Event) {
  seekTo((event.target as HTMLInputElement).valueAsNumber);
}

function seekTo(seconds: number) {
  if (!audio.value || !duration.value || !Number.isFinite(seconds)) return;
  audio.value.currentTime = Math.max(0, Math.min(seconds, duration.value));
  syncTime();
}

function seekAt(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement;
  const { left, width } = target.getBoundingClientRect();
  if (width > 0) seekTo(((event.clientX - left) / width) * duration.value);
}

function startSeek(event: PointerEvent) {
  if (!duration.value || !event.isPrimary || event.button !== 0) return;
  const target = event.currentTarget as HTMLElement;
  const active = event.pointerType === 'mouse';
  seekPointer = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    active
  };
  target.setPointerCapture(event.pointerId);
  if (active) seekAt(event);
}

function moveSeek(event: PointerEvent) {
  const pointer = seekPointer;
  if (pointer?.id !== event.pointerId) return;
  const dx = Math.abs(event.clientX - pointer.x);
  const dy = Math.abs(event.clientY - pointer.y);
  if (dx >= 4 && dx > dy) pointer.active = true;
  if (pointer.active) seekAt(event);
}

function finishSeek(event: PointerEvent) {
  const pointer = seekPointer;
  if (pointer?.id !== event.pointerId) return;
  if (pointer.active || Math.abs(event.clientY - pointer.y) < 8) seekAt(event);
  cancelSeek(event);
}

function cancelSeek(event: PointerEvent) {
  if (seekPointer?.id === event.pointerId) seekPointer = null;
}

function changeSpeed() {
  speedIndex.value = (speedIndex.value + 1) % speeds.length;
  if (audio.value) audio.value.playbackRate = speed.value;
}

function togglePlayback() {
  const element = audio.value;
  if (!element) {
    playRequested.value = true;
    if (!source.value && !props.loading) emit('load');
    return;
  }
  if (!element.paused) {
    element.pause();
    return;
  }
  playRequested.value = false;
  void play(element);
}

async function play(element: HTMLAudioElement) {
  try {
    await element.play();
  } catch (error) {
    if (
      element === audio.value &&
      !(
        error instanceof DOMException &&
        ['AbortError', 'NotAllowedError'].includes(error.name)
      )
    ) {
      emit('playback-error');
    }
  }
}
</script>

<style scoped>
.call-audio {
  --call-audio-accent: var(--action-primary-bg);
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 40px;
  align-items: center;
  gap: 5px;
  padding: 10px 15px;
  border-radius: 20px;
  color: var(--text-primary);
  background: var(--surface-overlay);
}

.call-audio--outgoing {
  background: var(--tag-blue-bg);
}

:is([data-theme='dark'], .theme-dark) .call-audio--outgoing {
  background: var(--surface-overlay);
}

.call-audio audio {
  display: none;
}

.call-audio__play,
.call-audio__speed {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  cursor: pointer;
}

.call-audio__play {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--call-audio-accent);
  color: var(--text-on-brand);
}

:is([data-theme='dark'], .theme-dark) .call-audio__play {
  color: var(--surface-overlay);
}

.call-audio__glyph--play {
  width: 0;
  height: 0;
  margin-left: 3px;
  border-block: 7px solid transparent;
  border-left: 11px solid currentColor;
}

.call-audio__glyph--pause {
  width: 12px;
  height: 14px;
  border-inline: 4px solid currentColor;
  border-radius: 1px;
}

.call-audio__glyph--loading {
  width: 16px;
  height: 16px;
  border: 2px solid rgb(255 255 255 / 35%);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: call-audio-spinner 0.8s linear infinite;
}

.call-audio__timeline {
  min-width: 0;
}

.call-audio__waveform {
  position: relative;
  height: 28px;
  touch-action: pan-y pinch-zoom;
  user-select: none;
}

.call-audio__waveform--seekable {
  cursor: pointer;
}

.call-audio__bars {
  position: absolute;
  inset: 2px 0;
  display: flex;
  align-items: center;
  gap: var(--call-audio-bar-size);
  overflow: hidden;
  color: var(--text-secondary);
  pointer-events: none;
}

.call-audio__bars span {
  flex: 0 0 var(--call-audio-bar-size);
  border-radius: 0.5px;
  background: currentColor;
}

.call-audio__bars--elapsed {
  color: var(--call-audio-accent);
  clip-path: inset(0 calc(100% - var(--call-audio-progress, 0%)) 0 0);
}

.call-audio__waveform--placeholder
  .call-audio__bars:not(.call-audio__bars--elapsed) {
  opacity: 0.5;
}

.call-audio__seek {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}

.call-audio__meta {
  display: flex;
  min-height: 15px;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 15px;
}

.call-audio__elapsed {
  color: var(--text-primary);
}

.call-audio__elapsed::after {
  margin-left: 6px;
  color: var(--text-secondary);
  content: '/';
}

.call-audio__status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.call-audio__speed {
  min-height: 22px;
  align-self: start;
  margin-top: 3px;
  border-radius: 999px;
  color: var(--text-primary);
  background: var(--surface-input-secondary);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.call-audio button:disabled,
.call-audio__seek:disabled {
  cursor: default;
}

.call-audio__speed:disabled {
  color: var(--text-secondary);
}

.call-audio button:focus-visible,
.call-audio__waveform:focus-within {
  outline: 2px solid var(--text-link);
  outline-offset: 3px;
}

@keyframes call-audio-spinner {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .call-audio__glyph--loading {
    animation: none;
  }
}
</style>
