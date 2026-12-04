import { computed, shallowRef, watch, type Ref } from 'vue';
import { getChatSDK } from '../../../services/useChat';
import { isGroupCallInviteUrl } from '../../../utils/groupCallInviteUrl';
import {
  getMessageWebLinks,
  getMessageLinkPreview,
  getVideoLinkPreview,
  type MessageLinkPreview
} from '../../../utils/message-links';

export const useDraftLinkPreview = (
  draftKey: Readonly<Ref<string>>,
  html: Readonly<Ref<string>>,
  enabled: Readonly<Ref<boolean>>,
  editing: Readonly<
    Ref<{ id: string; text?: string | null; ex?: unknown } | null>
  >
) => {
  const loaded = shallowRef<MessageLinkPreview>();
  const pending = shallowRef<string>();
  const urls = computed(() => getMessageWebLinks(html.value));
  const saved = computed(() =>
    getMessageLinkPreview(editing.value?.ex, editing.value?.text)
  );
  const originalUrls = computed(() => getMessageWebLinks(editing.value?.text));
  const previewKey = computed(
    () => `${draftKey.value}:${editing.value?.id ?? ''}`
  );
  const candidate = computed(() => {
    if (!enabled.value) return;
    if (saved.value && urls.value.has(saved.value.url)) return saved.value.url;
    return [...urls.value].find(value => {
      const url = new URL(value);
      return (
        !originalUrls.value.has(value) &&
        value.length <= 2048 &&
        !url.username &&
        !url.password &&
        !url.port &&
        !isGroupCallInviteUrl(url)
      );
    });
  });
  const storageKey = computed(
    () => `chat.link-preview.dismissed:${draftKey.value}`
  );
  const dismissed = shallowRef<string | null>(null);

  watch(
    previewKey,
    () => {
      dismissed.value = editing.value
        ? null
        : sessionStorage.getItem(storageKey.value);
    },
    { immediate: true }
  );
  watch([urls, enabled], ([links, canPreview]) => {
    if (!canPreview || !dismissed.value || links.has(dismissed.value)) return;
    if (!editing.value) sessionStorage.removeItem(storageKey.value);
    dismissed.value = null;
  });

  watch(
    [previewKey, candidate, dismissed, saved],
    ([key, url, hidden, existing], _previous, onCleanup) => {
      loaded.value = undefined;
      pending.value = undefined;
      if (!url || url === hidden || url === existing?.url) return;
      pending.value = url;
      let outdated = false;
      const timer = setTimeout(async () => {
        try {
          const preview = await getChatSDK()?.getLinkPreview(url);
          if (
            !outdated &&
            key === previewKey.value &&
            candidate.value === preview?.url
          ) {
            loaded.value = preview;
          }
        } catch {
          // При недоступном предпросмотре ссылка отправляется как обычно.
        } finally {
          if (!outdated) pending.value = undefined;
        }
      }, 450);
      onCleanup(() => {
        outdated = true;
        clearTimeout(timer);
      });
    },
    { immediate: true }
  );

  const preview = computed(() => {
    const url = candidate.value;
    if (!url || url === dismissed.value) return;
    return saved.value?.url === url
      ? saved.value
      : loaded.value?.url === url
        ? loaded.value
        : undefined;
  });

  const editPreview = computed(() => {
    if (!editing.value || !enabled.value) return;
    if (preview.value === saved.value) return;
    return preview.value ?? (saved.value ? null : undefined);
  });

  const loadingUrl = computed(() =>
    pending.value === candidate.value && pending.value !== dismissed.value
      ? pending.value
      : undefined
  );

  const dismiss = () => {
    const url = preview.value?.url || loadingUrl.value;
    if (!url) return;
    if (!editing.value) sessionStorage.setItem(storageKey.value, url);
    dismissed.value = url;
  };

  const previewForSend = () => {
    const url = candidate.value;
    if (url && url !== dismissed.value)
      return preview.value ?? getVideoLinkPreview(url);
  };

  return { preview, loadingUrl, editPreview, dismiss, previewForSend };
};
