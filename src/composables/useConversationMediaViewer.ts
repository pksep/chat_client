import {
  inject,
  nextTick,
  provide,
  ref,
  shallowRef,
  type InjectionKey
} from 'vue';
import type { SliderMediaItem } from '../utils/live-slider-item';

type OpenConversationMedia = (items: SliderMediaItem[], index: number) => void;
const openConversationMediaKey: InjectionKey<OpenConversationMedia> = Symbol(
  'openConversationMedia'
);

export function provideConversationMediaViewer() {
  const mediaViewer = shallowRef<{ items: SliderMediaItem[]; index: number }>();
  const mediaViewerOpen = ref(false);
  const closeMediaViewer = () => {
    mediaViewerOpen.value = false;
    mediaViewer.value = undefined;
  };
  provide(openConversationMediaKey, async (items, index) => {
    const request = { items, index };
    mediaViewer.value = request;
    await nextTick();
    if (mediaViewer.value === request) mediaViewerOpen.value = true;
  });
  return { mediaViewer, mediaViewerOpen, closeMediaViewer };
}

export function useOpenConversationMedia() {
  return inject(openConversationMediaKey, null);
}
