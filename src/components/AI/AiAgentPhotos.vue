<template>
  <MessageBubble
    v-if="media.length"
    message=""
    :time="message.time"
    is-dialog
    :media="media"
    :data-testid="`AI-Agent-Photos-${message.id}`"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import type { AiAssistantMessage } from '../../composables/useAiAssistant';
import { aiMessageMedia, isAiPhoto } from '../../services/aiConversationAttachments';
import type { IMedia } from '../interfaces/interfaces';
import MessageBubble from '../Messages/MessageBubble.vue';

const props = defineProps<{ message: AiAssistantMessage }>();
const urls = new Map<File, string>();

function localUrl(file: File): string {
  const existing = urls.get(file);
  if (existing) return existing;

  const url = URL.createObjectURL(file);
  urls.set(file, url);

  return url;
}

const media = computed((): IMedia[] => {
  const message = { id: props.message.id, timestamp: props.message.timestamp ?? 0 };
  const photos: IMedia[] = [];
  const localPreviewIds = new Set<string>();

  for (const [index, entry] of (props.message.localFiles ?? []).entries()) {
    const file = entry.preview ?? entry.file;
    if (!isAiPhoto(file.type)) continue;

    if (entry.previewId) localPreviewIds.add(entry.previewId);
    photos.push(aiMessageMedia(message, {
      id: entry.previewId ?? message.id + ':local:' + index,
      name: file.name,
      size: file.size,
      contentType: file.type,
      path: '',
      localPath: localUrl(file)
    }));
  }

  for (const file of props.message.outputAttachments ?? []) {
    if (!localPreviewIds.has(file.id)) photos.push(aiMessageMedia(message, file));
  }

  return photos;
});

onBeforeUnmount(() => {
  for (const url of urls.values()) URL.revokeObjectURL(url);
});
</script>
