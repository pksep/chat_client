<template>
  <MessageBubble
    class="message__bubble message__other"
    :message="caption"
    :time="message.time"
    :is-read="!message.pending"
    :is-pin="message.pinned"
    is-me-sender
    is-dialog
    :media="media"
    :reply-message="
      message.replyTo && {
        authorLabel: replyAuthor,
        text: message.replyTo.content,
        forwardLabel: message.replyTo.source ? message.replyTo.forwardTitle : undefined
      }
    "
    :is-selection-mode="selecting"
    :is-selected="selected"
    :continues-with-next="continuesWithNext"
    :continues-from-previous="continuesFromPrevious"
    :prepare-media="legacy.length ? prepareMedia : undefined"
    :data-testid="
      media.length
        ? `AI-Input-${message.id}`
        : `AI-Assistant-Message-${message.id}`
    "
    @toggle-selection="$emit('toggle-selection')"
    @unmount-navigate-message-id="message.replyTo?.source && openForwardOrigin(message.replyTo.source)"
  />
  <small v-for="name in unavailable" :key="name" role="status"
    >Фото «{{ name }}» недоступно.</small
  >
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
import { readLegacyAiAttachment } from '../../services/aiAttachments';
import { showErrorNotification } from '../../composables/useNotifications';
import { openForwardOrigin } from '../../composables/useAiForwardDraft';
import type {
  AiAttachmentReference,
  AiMessageAttachment
} from '../../services/aiAttachmentReferences';

const props = defineProps<{
  message: AiAssistantMessage;
  caption: string;
  replyAuthor: string;
  selecting: boolean;
  selected: boolean;
  continuesWithNext: boolean;
  continuesFromPrevious: boolean;
}>();
defineEmits<{ 'toggle-selection': [] }>();
const fileUrls = new Map<File, string>();
const legacyUrls = shallowReactive(new Map<string, string | null>());
const lifetime = new AbortController();
const pending = new Map<string, Promise<string>>();

function localUrl(file: File): string {
  const existing = fileUrls.get(file);
  if (existing) return existing;

  const url = URL.createObjectURL(file);
  fileUrls.set(file, url);

  return url;
}

function isLegacy(file: AiMessageAttachment): file is AiAttachmentReference {
  return !file.attachmentId && !!file.transferToken;
}

const remoteAttachments = computed(() =>
  (props.message.attachments ?? []).map((reference, index) => {
    const original = props.message.localFiles?.[index]?.file;

    return original?.name === reference.name && original.size === reference.size &&
      original.type === reference.contentType ? undefined : reference;
  })
);

const legacy = computed(() =>
  remoteAttachments.value.filter((file): file is AiAttachmentReference => !!file && isLegacy(file))
);

function loadLegacy(file: AiAttachmentReference): Promise<string> {
  const cached = legacyUrls.get(file.transferToken);
  if (cached) return Promise.resolve(cached);

  const request = pending.get(file.transferToken);
  if (request) return request;

  const result = readLegacyAiAttachment(file, lifetime.signal)
    .then(blob => {
      lifetime.signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      legacyUrls.set(file.transferToken, url);

      return url;
    })
    .finally(() => pending.delete(file.transferToken));
  pending.set(file.transferToken, result);

  return result;
}

async function prepareMedia(item: IMedia): Promise<boolean> {
  if (item.path || item.localPath) return true;
  const reference = props.message.attachments?.find(
    (_, index) => item.id === props.message.id + ':file:' + index
  );
  if (!reference || !isLegacy(reference)) return false;

  try {
    item.localPath = await loadLegacy(reference);

    return true;
  } catch {
    if (!lifetime.signal.aborted)
      showErrorNotification(
        'Не удалось открыть вложение «' + reference.name + '».'
      );

    return false;
  }
}

watch(
  legacy,
  files => {
    for (const file of files) {
      if (!isAiPhoto(file.contentType) || legacyUrls.has(file.transferToken))
        continue;
      void loadLegacy(file).catch(() => {
        if (!lifetime.signal.aborted) legacyUrls.set(file.transferToken, null);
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
  for (const [index, file] of remoteAttachments.value.entries()) {
    if (!file) continue;
    if (file.attachmentId)
      result.push(
        aiMessageMedia(
          message,
          aiInputGalleryFile({ ...file, attachmentId: file.attachmentId })
        )
      );
    else {
      const url = legacyUrls.get(file.transferToken);
      if (url !== null || !isAiPhoto(file.contentType))
        result.push(
          aiMessageMedia(message, {
            ...file,
            id: message.id + ':file:' + index,
            path: '',
            localPath: url || undefined
          })
        );
    }
  }
  for (const [index, { file }] of (props.message.localFiles || []).entries()) {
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
