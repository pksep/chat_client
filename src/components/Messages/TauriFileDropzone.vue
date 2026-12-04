<template>
  <Teleport to="body">
    <Transition name="chat-tauri-drag">
      <div
        v-if="dragState.dragging || reading"
        class="chat__input-tauri-dropzone"
        :aria-busy="reading"
        :data-testid="props.testId"
      >
        <div
          class="chat__input-tauri-dropzone__zone"
          :class="{
            'chat__input-tauri-dropzone__zone--full': !dragState.hasMedia,
            'chat__input-tauri-dropzone__zone--active':
              dragState.dragging && !mediaActive
          }"
          data-drop-mode="file"
        >
          <div class="chat__input-tauri-dropzone__title" role="status">
            {{
              reading && !mediaActive ? 'Подготовка файлов…' : 'Загрузить файл'
            }}
          </div>
        </div>
        <div
          v-if="dragState.hasMedia"
          ref="mediaZone"
          class="chat__input-tauri-dropzone__zone"
          :class="{
            'chat__input-tauri-dropzone__zone--active': mediaActive
          }"
          data-drop-mode="media"
        >
          <div class="chat__input-tauri-dropzone__title">
            {{
              reading && mediaActive
                ? 'Подготовка файлов…'
                : 'Загрузить фото/видео'
            }}
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import {
  bindTauriFileDrop,
  type TauriFileDragState
} from '../../services/useTauriDroppedFiles';
import type { ValidateFileSelection } from '../../services/tauri-upload-files';
import { showErrorNotification } from '../../composables/useNotifications';

const props = defineProps<{
  target: HTMLElement | null;
  contextKey: string;
  testId: string;
  onFilesDropped: (files: File[], onlyMedia: boolean) => void | Promise<void>;
  validateSelection?: ValidateFileSelection;
}>();

const dragState = ref<TauriFileDragState>({
  dragging: false,
  hasMedia: false,
  position: null
});
const reading = ref(false);
const mediaZone = useTemplateRef<HTMLElement>('mediaZone');

function isMediaDrop(position: { x: number; y: number }): boolean {
  const rect = mediaZone.value?.getBoundingClientRect();

  return (
    !!rect &&
    position.x >= rect.left &&
    position.x <= rect.right &&
    position.y >= rect.top &&
    position.y <= rect.bottom
  );
}

const mediaActive = computed(
  () =>
    dragState.value.hasMedia &&
    !!dragState.value.position &&
    isMediaDrop(dragState.value.position)
);

let disposed = false;
let unlisten: (() => void) | null = null;

onMounted(async (): Promise<void> => {
  try {
    const stop = await bindTauriFileDrop({
      getTargetElement: () => props.target,
      getContextKey: () => props.contextKey,
      isMediaDrop,
      onDragStateChange: state => {
        dragState.value = state;
      },
      onReadStateChange: value => {
        reading.value = value;
      },
      onFilesDropped: props.onFilesDropped,
      validateSelection: props.validateSelection
    });

    if (disposed) stop?.();
    else unlisten = stop;
  } catch (error) {
    showErrorNotification(error);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  unlisten?.();
});
</script>
