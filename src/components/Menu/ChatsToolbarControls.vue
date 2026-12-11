<template>
  <div class="chats-toolbar__controls">
    <MenuSearch
      v-if="!props.isCollapse"
      class="chats-toolbar__search"
      :model-value="props.modelValue"
      :data-testid="props.searchTestid"
      @update:model-value="value => emit('update:modelValue', value)"
    />

    <div v-if="$slots.folders" class="chats-toolbar__folders">
      <slot name="folders" />
    </div>
    <slot v-else />
  </div>
</template>

<script setup lang="ts">
import MenuSearch from '../UI/MenuSearch.vue';

const props = defineProps<{
  modelValue: string;
  isCollapse?: boolean;
  searchTestid?: string;
}>();

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>
