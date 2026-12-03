<template>
  <div
    class="message-link-preview"
    :class="{
      'message-link-preview--wide': wide,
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
        v-if="image && !imageFailed"
        :key="image"
        class="message-link-preview__image"
        :src="`data:image/webp;base64,${image}`"
        alt=""
        decoding="async"
        @error="imageFailed = true"
      />
    </a>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { MessageLinkPreview } from '../../utils/message-links';

const props = defineProps<{
  preview: MessageLinkPreview;
  dataTestid?: string;
}>();
const site = computed(
  () => props.preview.siteName || new URL(props.preview.url).hostname
);
const siteOnly = computed(
  () =>
    !props.preview.description &&
    (!props.preview.title || props.preview.title === site.value)
);
const image = computed(() => props.preview.wideImage || props.preview.image);
const imageFailed = ref(false);
const wide = computed(() =>
  Boolean(props.preview.wideImage && !imageFailed.value)
);
watch(image, () => (imageFailed.value = false));
</script>

<style scoped>
.message-link-preview {
  display: block;
  flex: 0 0 100%;
  inline-size: 100%;
  min-inline-size: 0;
  box-sizing: border-box;
  margin-block: 6px 4px;
  border-inline-start: 2px solid var(--text-brand);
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
