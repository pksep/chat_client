<template>
  <div class="group-info-avatar">
    <CachedAvatar
      v-if="path || !editable"
      :path="path"
      :initials="name"
      :is-icon="isIcon"
      :data-testid="dataTestid"
      preview
    />
    <button
      v-if="editable"
      type="button"
      class="group-info-avatar__edit"
      :class="{ 'group-info-avatar__edit--overlay': path }"
      :disabled="busy"
      :aria-busy="busy"
      aria-label="Изменить фото группы"
      @click="emit('edit')"
    >
      <Icon v-if="path" :name="IconNameEnum.editing" :width="14" :height="14" />
      <CachedAvatar
        v-else
        :initials="name"
        :is-icon="isIcon"
        :data-testid="dataTestid"
      />
    </button>
  </div>
</template>

<script setup lang="ts">
import { Icon, IconNameEnum } from '@pksep/yui';
import CachedAvatar from './CachedAvatar.vue';

defineProps<{
  path?: string | null;
  name?: string;
  isIcon?: boolean;
  editable?: boolean;
  busy?: boolean;
  dataTestid?: string;
}>();

const emit = defineEmits<{ edit: [] }>();
</script>

<style scoped>
.group-info-avatar {
  position: relative;
}

.group-info-avatar__edit {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.group-info-avatar__edit:disabled {
  opacity: 0.6;
  cursor: default;
}

.group-info-avatar__edit--overlay {
  position: absolute;
  right: -9px;
  bottom: -6px;
  z-index: 1;
  width: 26px;
  height: 26px;
  border: 1px solid var(--text-link);
  border-radius: 50%;
  background: var(--surface-overlay);
  color: var(--text-primary);
}
</style>
