<template>
  <div
    class="chat__input__action draft-link-preview"
    :data-testid="`${props.dataTestid}-LinkPreview`"
  >
    <Icon
      :name="IconNameEnum.link"
      class="draft-link-preview__icon"
      aria-hidden="true"
    />
    <div class="chat__input__action__blog">
      <h5 :title="heading" :role="isLoading ? 'status' : undefined">
        {{ heading }}
      </h5>
      <p :title="details">{{ details }}</p>
    </div>
    <img
      v-if="props.preview?.image && !imageFailed"
      :key="props.preview.image"
      class="draft-link-preview__image"
      :src="`data:image/webp;base64,${props.preview.image}`"
      alt=""
      decoding="async"
      @error="imageFailed = true"
    />
    <Button
      :type="ButtonTypeEnum.ghost"
      :size="SizesEnum.little"
      :data-testid="`${props.dataTestid}-LinkPreviewClose`"
      aria-label="Убрать предпросмотр ссылки"
      @mousedown.prevent
      @click.stop="emit('dismiss')"
    >
      <Icon :name="IconNameEnum.crossLarge" color="var(--chat-secondary)" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import {
  Button,
  ButtonTypeEnum,
  Icon,
  IconNameEnum,
  SizesEnum
} from '@pksep/yui';
import { computed, ref, watch } from 'vue';
import type { MessageLinkPreview } from '../../utils/message-links';

const props = defineProps<{
  preview?: MessageLinkPreview;
  loadingUrl?: string;
  dataTestid?: string;
}>();
const emit = defineEmits<{ dismiss: [] }>();
const isLoading = computed(() => !props.preview && Boolean(props.loadingUrl));
const site = computed(() => {
  const url = props.preview?.url || props.loadingUrl;
  return props.preview?.siteName || (url ? new URL(url).hostname : '');
});
const heading = computed(() =>
  isLoading.value
    ? 'Загружаем данные ссылки…'
    : props.preview?.title && props.preview.title !== site.value
      ? props.preview.title
      : 'Ссылка'
);
const details = computed(() => {
  const description = props.preview?.description;
  return description ? `${site.value} · ${description}` : site.value;
});
const imageFailed = ref(false);
watch(
  () => props.preview?.image,
  () => (imageFailed.value = false)
);
</script>

<style scoped>
.draft-link-preview {
  cursor: default;
  min-inline-size: 0;
  /* Миниатюра не увеличивает строку после завершения загрузки. */
  block-size: 40px;
  flex-shrink: 0;
}

.chat__input__action + .draft-link-preview {
  margin-block-start: 10px;
}

.draft-link-preview__icon {
  flex: 0 0 28px;
}

.chat__input__action__blog {
  flex: 1 1 0;
  min-inline-size: 0;
  padding-inline-start: 0;
}

.chat__input__action__blog::after {
  display: none;
}

.chat__input__action__blog h5,
.chat__input__action__blog p {
  width: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.draft-link-preview__image {
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  object-fit: cover;
  border-radius: 5px;
}

.draft-link-preview > :deep(.button-yui-kit) {
  flex-shrink: 0;
}
</style>
