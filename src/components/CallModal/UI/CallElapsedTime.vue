<template>
  <span class="call-elapsed-time">
    <span>{{ time }}</span>
  </span>
</template>

<script setup lang="ts">
defineProps<{ time: string }>();
</script>

<style scoped>
.call-elapsed-time {
  display: inline-grid;
  flex: none;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.call-elapsed-time > span,
.call-elapsed-time::before {
  grid-area: 1 / 1;
}

.call-elapsed-time > span {
  contain: inline-size;
}

.call-elapsed-time::before {
  content: '00:00:00';
  visibility: hidden;
}
</style>
