<template>
  <button
    type="button"
    class="year-review-launch"
    :aria-label="`Мой ${year}`"
    aria-haspopup="dialog"
    @click.stop="openReview"
  >
    <YearReviewBadge>Мой<br />{{ year }}</YearReviewBadge>
  </button>
  <YearReviewDialog
    :open="open"
    :year="year"
    :summary="summary"
    :loading="loading"
    @close="open = false"
  />
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useNow } from '@vueuse/core';
import YearReviewDialog from './YearReviewDialog.vue';
import YearReviewBadge from './YearReviewBadge.vue';
import {
  getCachedYearReview,
  getMoscowYear,
  refreshYearReview
} from './year-review';
import type { YearReview } from '../../services/useChatSDK/user';
import { getChatSDK } from '../../services/useChat';

const props = defineProps<{ account: string }>();
const now = useNow({ interval: 60_000 });
const year = computed(() => getMoscowYear(now.value));
const open = ref(false);
const loading = ref(false);
const summary = ref<YearReview | null>(null);
let active = true;
onScopeDispose(() => {
  active = false;
});

async function loadReview() {
  const requestedYear = year.value;
  summary.value = getCachedYearReview(props.account, requestedYear);
  const sdk = getChatSDK();
  if (!sdk) return;
  loading.value = true;
  try {
    const result = await refreshYearReview(
      props.account,
      requestedYear,
      async () => {
        if (!active || getChatSDK() !== sdk)
          throw new Error('Сессия чата изменилась');
        return sdk.getYearReview(requestedYear);
      }
    );
    if (requestedYear === year.value) summary.value = result;
  } finally {
    if (requestedYear === year.value) loading.value = false;
  }
}

function openReview() {
  open.value = true;
  void loadReview();
}

watch(year, () => {
  if (open.value) void loadReview();
});
</script>

<style>
.menu:has(> .year-review-launch) {
  position: relative;
}

.year-review-launch {
  position: absolute;
  grid-area: 1 / 1 / 2 / -1;
  right: 6.42px;
  bottom: 9.71px;
  z-index: 8;
  display: grid;
  place-items: center;
  width: 142.58px;
  height: 90.29px;
  padding: 0;
  border: 0;
  color: #77a6ff;
  background: transparent;
  cursor: pointer;
}

.year-review-launch:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
  border-radius: 15px;
}
</style>
