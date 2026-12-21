<template>
  <div class="call-audio" data-testid="ExternalCallAudio">
    <audio
      v-if="source"
      :key="source"
      ref="audio"
      :src="source"
      autoplay
      preload="metadata"
      @durationchange="syncTime"
      @timeupdate="syncTime"
      @seeked="syncTime"
      @play="playing = true"
      @playing="startProgress"
      @waiting="stopProgress"
      @pause="pauseProgress"
      @ended="pauseProgress"
      @error="handleMediaError"
    />
    <button
      class="call-audio__play"
      type="button"
      :disabled="props.loading"
      :aria-label="playLabel"
      data-testid="ExternalCallAudio-Play"
      @click="togglePlayback"
    >
      <span
        aria-hidden="true"
        :class="[
          'call-audio__glyph',
          props.loading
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
        :class="{ 'call-audio__waveform--flat': !waveform.length }"
      >
        <div
          v-for="layer in ['base', 'elapsed']"
          :key="layer"
          class="call-audio__bars"
          :class="{ 'call-audio__bars--elapsed': layer === 'elapsed' }"
          aria-hidden="true"
        >
          <span
            v-for="(height, index) in waveform"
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
          :aria-valuetext="`${formatTime(position)} из ${formatTime(duration)}`"
          @input="seek"
        />
      </div>
      <div class="call-audio__meta">
        <span
          v-if="props.loading || props.failed"
          class="call-audio__status"
          role="status"
          >{{ props.loading ? 'Загружаем запись…' : 'Запись недоступна' }}</span
        >
        <template v-else>
          <span class="call-audio__elapsed">{{ formatTime(position) }}</span>
          <span>{{ duration ? formatTime(duration) : '–:––' }}</span>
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
import { computed, onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{
  recording?: Blob;
  loading: boolean;
  failed: boolean;
}>();
const emit = defineEmits<{ load: []; 'playback-error': [] }>();
const audio = ref<HTMLAudioElement>();
const waveformElement = ref<HTMLDivElement>();
const source = ref('');
const playing = ref(false);
const position = ref(0);
const duration = ref(0);
const waveform = ref<number[]>([]);
const speeds = [1, 1.5, 2] as const;
const speedIndex = ref(0);
const speed = computed(() => speeds[speedIndex.value]);
let progressFrame = 0;

const playLabel = computed(() => {
  if (props.loading) return 'Загружаем запись…';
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

onBeforeUnmount(stopProgress);

function getWaveform(buffer: AudioBuffer): number[] {
  const barCount = 64;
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
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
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

function handleMediaError(event: Event) {
  if (event.currentTarget === audio.value) emit('playback-error');
}

function seek(event: Event) {
  const target = event.target as HTMLInputElement;
  if (!audio.value || !duration.value) return;
  audio.value.currentTime = Math.min(target.valueAsNumber, duration.value);
  syncTime();
}

function changeSpeed() {
  speedIndex.value = (speedIndex.value + 1) % speeds.length;
  if (audio.value) audio.value.playbackRate = speed.value;
}

async function togglePlayback() {
  const element = audio.value;
  if (!source.value) {
    emit('load');
    return;
  }
  if (!element) return;
  if (!element.paused) {
    element.pause();
    return;
  }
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
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 40px;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border-table);
  border-radius: 16px;
  color: var(--text-primary);
  background: var(--surface-overlay);
  background: linear-gradient(
      115deg,
      color-mix(in srgb, var(--text-link) 6%, transparent),
      transparent 68%
    ),
    var(--surface-overlay);
  box-shadow: 0 2px 8px rgb(0 0 0 / 6%);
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
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: linear-gradient(155deg, #6398ff, #3164db);
  color: #fff;
  box-shadow: 0 2px 6px rgb(49 100 219 / 26%);
}

.call-audio__play:hover:not(:disabled) {
  background: linear-gradient(155deg, #5488f6, #2458cd);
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
  height: 34px;
  border-radius: 4px;
}

.call-audio__bars {
  position: absolute;
  inset: 3px 0;
  display: flex;
  align-items: center;
  gap: clamp(1px, 0.3vw, 2px);
  color: var(--text-secondary);
  color: color-mix(in srgb, var(--text-link) 30%, var(--border-table));
  pointer-events: none;
}

.call-audio__bars span {
  flex: 1;
  min-width: 0;
  border-radius: 999px;
  background: currentColor;
}

.call-audio__bars--elapsed {
  color: var(--text-link);
  clip-path: inset(0 calc(100% - var(--call-audio-progress, 0%)) 0 0);
}

.call-audio__waveform--flat .call-audio__bars::before {
  width: 100%;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
  content: '';
}

.call-audio__seek {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.call-audio__meta {
  display: flex;
  min-height: 15px;
  justify-content: space-between;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 15px;
}

.call-audio__elapsed {
  color: var(--text-primary);
}

.call-audio__status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.call-audio__speed {
  min-height: 32px;
  border: 1px solid var(--border-table);
  border: 1px solid
    color-mix(in srgb, var(--text-link) 18%, var(--border-table));
  border-radius: 999px;
  color: var(--text-link);
  background: var(--surface-input-primary);
  background: color-mix(in srgb, var(--text-link) 9%, var(--surface-overlay));
  font-size: 12px;
  font-weight: 600;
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
