<template>
  <div class="ai-assistant__message-content">
    <MessageBubble
      :message="caption"
      :time="message.time"
      :is-read="!message.pending"
      :is-pin="message.pinned"
      is-me-sender
      is-dialog
      :media="media"
      :message-id="message.id"
      :data-testid="`AI-Input-${message.id}`"
    />
    <small v-for="name in unavailable" :key="name" role="status"
      >Фото «{{ name }}» недоступно.</small
    >
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, shallowReactive, watch } from 'vue';
import MessageBubble from '../Messages/MessageBubble.vue';
import type { AiAssistantMessage } from '../../composables/useAiAssistant';
import type { IMedia } from '../interfaces/interfaces';
import {
  aiInputGalleryFile,
  aiMessageMedia,
  isAiPhoto
} from '../../services/aiConversationAttachments';
import { readLegacyAiImage } from '../../services/aiAttachments';
import type { AiAttachmentReference } from '../../services/aiAttachmentReferences';

const props = defineProps<{ message: AiAssistantMessage; caption: string }>();
const fileUrls = new Map<File, string>();
const legacyUrls = shallowReactive(new Map<string, string | null>());
const lifetime = new AbortController();

function localUrl(file: File): string {
  const existing = fileUrls.get(file);
  if (existing) return existing;

  const url = URL.createObjectURL(file);
  fileUrls.set(file, url);

  return url;
}

const legacy = computed(() =>
  (props.message.attachments ?? []).filter(
    (file): file is AiAttachmentReference =>
      !file.attachmentId && !!file.transferToken && isAiPhoto(file.contentType)
  )
);

watch(
  legacy,
  files => {
    for (const file of files) {
      if (legacyUrls.has(file.transferToken)) continue;
      legacyUrls.set(file.transferToken, '');
      void readLegacyAiImage(file, lifetime.signal)
        .then(blob => {
          if (!lifetime.signal.aborted)
            legacyUrls.set(file.transferToken, URL.createObjectURL(blob));
        })
        .catch(() => {
          if (!lifetime.signal.aborted)
            legacyUrls.set(file.transferToken, null);
        });
    }
  },
  { immediate: true }
);

const unavailable = computed(() =>
  legacy.value
    .filter(file => legacyUrls.get(file.transferToken) === null)
    .map(file => file.name)
);
const media = computed<IMedia[]>(() => {
  const message = {
    id: props.message.id,
    timestamp: props.message.timestamp ?? 0
  };
  const result: IMedia[] = [];
  for (const [index, file] of (props.message.attachments || []).entries()) {
    if (!isAiPhoto(file.contentType)) continue;
    if (file.attachmentId)
      result.push(
        aiMessageMedia(
          message,
          aiInputGalleryFile({ ...file, attachmentId: file.attachmentId })
        )
      );
    else {
      const url = legacyUrls.get(file.transferToken);
      if (url)
        result.push(
          aiMessageMedia(message, {
            ...file,
            id: message.id + ':image:' + index,
            path: '',
            localPath: url
          })
        );
    }
  }
  for (const [index, { file }] of (props.message.localFiles || []).entries()) {
    if (isAiPhoto(file.type))
      result.push(
        aiMessageMedia(message, {
          id: message.id + ':local:' + index,
          path: '',
          localPath: localUrl(file),
          name: file.name,
          size: file.size,
          contentType: file.type
        })
      );
  }

  return result;
});

onBeforeUnmount(() => {
  lifetime.abort();
  for (const url of fileUrls.values()) URL.revokeObjectURL(url);
  for (const url of legacyUrls.values()) if (url) URL.revokeObjectURL(url);
});
</script>
