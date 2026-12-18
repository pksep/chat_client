<template>
  <div v-if="visible" class="calls-page__list" data-testid="PbxPreviewList">
    <button
      type="button"
      class="calls-page__item menu-list-row preview-call-row"
      :class="{
        'calls-page__item--active': active,
        'menu-list-row--active': active
      }"
      :aria-current="active ? 'page' : undefined"
      data-testid="PbxPreviewCall"
      @click="open"
    >
      <CachedAvatar class="calls-page__avatar" initials="Т" is-icon />
      <div class="calls-page__body">
        <div class="calls-page__row">
          <h4 class="calls-page__name">Тестовый звонок</h4>
          <span class="calls-page__date">18.12</span>
        </div>
        <div class="calls-page__details">
          <MessageCallTypeIcon kind="incoming" />
          <div class="calls-page__meta">
            <span class="calls-page__status calls-page__status--incoming"
              >Входящий</span
            >
            <span class="calls-page__time">14:35 (17 сек)</span>
          </div>
        </div>
      </div>
      <span class="calls-page__info" aria-hidden="true">
        <MessageCallInfoIcon />
      </span>
    </button>
  </div>
  <div v-else class="calls-page__empty-history">Ничего не найдено</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import CachedAvatar from '../UI/CachedAvatar.vue';
import MessageCallTypeIcon from '../Messages/MessageCallTypeIcon.vue';
import MessageCallInfoIcon from '../Messages/MessageCallInfoIcon.vue';
import { navigateToCall, useUrlWatcher } from '../../composables/navigation';
import { RouteTypes } from '../../composables/navigation/useUrlRouting';
import {
  localPbxPreviewTopic,
  previewCallPhone,
  previewCallTab
} from './pbx-local-preview';

const props = withDefaults(defineProps<{ query?: string }>(), {
  query: ''
});
const route = useUrlWatcher();
const active = computed(
  () =>
    route.value.type === RouteTypes.CALL &&
    route.value.id === localPbxPreviewTopic
);
const visible = computed(() => {
  const query = props.query.trim().toLocaleLowerCase('ru');
  const phoneQuery = query.replace(/[\s-]/g, '');
  return (
    'тестовый звонок входящий'.includes(query) ||
    (phoneQuery !== '' &&
      previewCallPhone.replace(/[\s-]/g, '').includes(phoneQuery))
  );
});

function open(): void {
  previewCallTab.value = 'external';
  navigateToCall(localPbxPreviewTopic);
}
</script>

<style scoped>
.preview-call-row {
  font: inherit;
  text-align: left;
  border: 0;
  width: 100%;
}
</style>
