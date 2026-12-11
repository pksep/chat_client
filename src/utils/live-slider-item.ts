import { computed } from 'vue';

export interface SliderMediaItem {
  path: string;
  fallbackPath?: string;
  name: string;
  downloadPath?: string;
  mediaType?: 'image' | 'video';
  playbackPath?: string;
}

export const createLiveSliderItem = (
  build: () => SliderMediaItem
): SliderMediaItem => {
  const item = computed<SliderMediaItem>(previous => {
    const current = build();
    // У того же видео может появиться blob из кеша. Сохраняем src открытого плеера.
    if (
      current.playbackPath &&
      current.playbackPath === previous?.playbackPath
    ) {
      return { ...current, path: previous.path };
    }
    return current;
  });
  return {
    get path(): string {
      return item.value.path;
    },
    get fallbackPath(): string | undefined {
      return item.value.fallbackPath;
    },
    get name(): string {
      return item.value.name;
    },
    get downloadPath(): string | undefined {
      return item.value.downloadPath;
    },
    get mediaType(): 'image' | 'video' | undefined {
      return item.value.mediaType;
    }
  };
};
