<template>
  <span
    class="call-elapsed-time"
    :class="{ 'call-elapsed-time--reserve-hours': reserveHours }"
  >
    <span>{{ time }}</span>
  </span>
</template>

<script setup lang="ts">
defineProps<{ time: string; reserveHours?: boolean }>();
</script>

<style scoped>
.call-elapsed-time {
  flex: none;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.call-elapsed-time--reserve-hours {
  display: inline-grid;
}

.call-elapsed-time--reserve-hours > span,
.call-elapsed-time--reserve-hours::before {
  grid-area: 1 / 1;
}

.call-elapsed-time--reserve-hours > span {
  contain: inline-size;
}

.call-elapsed-time--reserve-hours::before {
  content: '00:00:00';
  visibility: hidden;
}
</style>
