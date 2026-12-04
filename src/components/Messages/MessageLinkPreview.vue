<template>
  <div
    class="message-link-preview"
    :class="{
      'message-link-preview--wide': wide || video,
      'message-link-preview--site-only': siteOnly
    }"
    :data-testid="`${props.dataTestid}-LinkPreview`"
  >
    <a
      class="message-link-preview__content"
      :href="props.preview.url"
      target="_blank"
      rel="noopener noreferrer"
      @dblclick.stop
    >
      <span class="message-link-preview__text">
        <span class="message-link-preview__domain" :title="site">{{
          site
        }}</span>
        <strong
          v-if="props.preview.title && props.preview.title !== site"
          class="message-link-preview__title"
          :title="props.preview.title"
        >
          {{ props.preview.title }}
        </strong>
        <span
          v-if="props.preview.description"
          class="message-link-preview__description"
          :title="props.preview.description"
        >
          {{ props.preview.description }}
        </span>
      </span>
      <img
        v-if="!video && image"
        :key="image"
        class="message-link-preview__image"
        :src="`data:image/webp;base64,${image}`"
        alt=""
        decoding="async"
        @error="markImageFailed"
      />
    </a>
    <div v-if="video" class="message-link-preview__video" @dblclick.stop>
      <iframe
        v-if="frameUrl"
        :src="frameUrl"
        :title="
          props.preview.title ||
          (video.provider ? `Плеер ${video.provider}` : 'Видеоплеер')
        "
        loading="lazy"
        allow="autoplay; fullscreen; picture-in-picture"
        allowfullscreen
        :referrerpolicy="
          video.provider ? 'strict-origin-when-cross-origin' : 'no-referrer'
        "
        :sandbox="
          video.provider
            ? 'allow-scripts allow-same-origin allow-presentation'
            : 'allow-scripts allow-presentation'
        "
      />
      <video
        v-else-if="playing && !videoFailed && video.kind !== 'embed'"
        ref="videoElement"
        :src="video.kind === 'file' ? video.url : undefined"
        autoplay
        controls
        playsinline
        @error="videoFailed = true"
      />
      <a
        v-else-if="videoFailed"
        :href="props.preview.url"
        target="_blank"
        rel="noopener noreferrer"
      >
        Открыть видео
      </a>
      <button
        v-else
        type="button"
        class="message-link-preview__play"
        aria-label="Воспроизвести видео"
        @click.stop="playing = true"
      >
        <img
          v-if="image"
          :key="image"
          :src="`data:image/webp;base64,${image}`"
          alt=""
          decoding="async"
          @error="markImageFailed"
        />
        <span aria-hidden="true"><PlayIcon /></span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PlayIcon from '../UI/PlayIcon.vue';
import { getLinkPreviewVideo } from '../../utils/link-preview-video';
import type { MessageLinkPreview } from '../../utils/message-links';

const props = defineProps<{
  preview: MessageLinkPreview;
  dataTestid?: string;
}>();
const video = computed(() =>
  getLinkPreviewVideo(props.preview.url, props.preview.video)
);
const site = computed(
  () =>
    props.preview.siteName ||
    video.value?.provider ||
    new URL(props.preview.url).hostname
);
const siteOnly = computed(
  () =>
    !props.preview.description &&
    (!props.preview.title || props.preview.title === site.value)
);
const failedImages = ref(new Set<string>());
const image = computed(() =>
  [props.preview.wideImage, props.preview.image].find(
    candidate => candidate && !failedImages.value.has(candidate)
  )
);
const markImageFailed = () => {
  if (image.value) failedImages.value.add(image.value);
};
const playing = ref(false);
const videoFailed = ref(false);
const videoElement = ref<HTMLVideoElement>();
const frameUrl = computed(() => {
  const source = video.value;
  if (
    source?.kind !== 'embed' ||
    (!playing.value && (!source.showPlayerWithoutCover || image.value))
  )
    return;
  if (!playing.value || !source.provider) return source.url;

  const url = new URL(source.url);
  url.searchParams.set('autoplay', '1');
  return url.href;
});

watch(
  [video, videoElement],
  async ([source, element], _previous, onCleanup) => {
    if (source?.kind !== 'hls' || !element) return;
    if (element.canPlayType('application/vnd.apple.mpegurl')) {
      element.src = source.url;
      return;
    }

    let active = true;
    let player: import('hls.js').default | undefined;
    onCleanup(() => {
      active = false;
      player?.destroy();
    });

    try {
      const { default: Hls } = await import('hls.js');
      if (!active) return;
      if (!Hls.isSupported()) {
        videoFailed.value = true;
        return;
      }

      player = new Hls();
      player.on(Hls.Events.ERROR, (_event, error) => {
        if (error.fatal) videoFailed.value = true;
      });
      player.on(Hls.Events.MANIFEST_PARSED, () => {
        void element.play().catch(() => undefined);
      });
      player.loadSource(source.url);
      player.attachMedia(element);
    } catch {
      if (active) videoFailed.value = true;
    }
  },
  { flush: 'post' }
);
const wide = computed(() =>
  Boolean(image.value && image.value === props.preview.wideImage)
);
watch(
  () => props.preview,
  () => failedImages.value.clear()
);
watch(
  () => video.value?.url,
  () => {
    playing.value = false;
    videoFailed.value = false;
  }
);
</script>

<style scoped>
.message-link-preview {
  display: block;
  flex: 0 0 100%;
  inline-size: 100%;
  min-inline-size: 0;
  box-sizing: border-box;
  margin-block: 6px 4px;
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--text-brand) 9%, transparent);
  color: var(--text-primary);
}

.message-link-preview__content {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 6px 8px;
  min-inline-size: 0;
  padding: 6px 8px;
  color: inherit;
  text-decoration: none;
}

.message-link-preview__image {
  inline-size: 66px;
  block-size: auto;
  max-block-size: 88px;
  object-fit: contain;
  border-radius: 5px;
}

.message-link-preview--site-only:not(.message-link-preview--wide)
  .message-link-preview__image {
  inline-size: 44px;
  max-block-size: 44px;
}

.message-link-preview--wide .message-link-preview__content {
  grid-template-columns: minmax(0, 1fr);
}

.message-link-preview--wide .message-link-preview__image {
  display: block;
  inline-size: 100%;
  block-size: auto;
  max-block-size: 280px;
  object-fit: contain;
}

.message-link-preview__video {
  padding: 0 8px 6px;
}

.message-link-preview__video > :is(iframe, video, button) {
  display: block;
  inline-size: 100%;
  max-block-size: 280px;
  aspect-ratio: 16 / 9;
  border: 0;
  border-radius: 5px;
  background-color: #111;
}

.message-link-preview__play {
  position: relative;
  overflow: hidden;
  padding: 0;
  cursor: pointer;
}

.message-link-preview__play img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}

.message-link-preview__play span {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: auto;
  inline-size: 46px;
  block-size: 46px;
  border-radius: 50%;
  background-color: rgb(0 0 0 / 65%);
  color: #fff;
}

.message-link-preview__text {
  min-inline-size: 0;
  display: grid;
  gap: 2px;
  font-size: 14px;
  line-height: 1.3;
}

.message-link-preview__domain {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-brand);
  font-weight: 600;
}

.message-link-preview__title,
.message-link-preview__description {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
</style>
