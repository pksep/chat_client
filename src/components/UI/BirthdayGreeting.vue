<template>
  <BirthdayGreetingDialog :open="open" @close="open = false" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { claimBirthdayGreeting } from '../../utils/birthday-greeting';
import BirthdayGreetingDialog from './BirthdayGreetingDialog.vue';

const props = defineProps<{ accountKey: string; year: string }>();
const open = ref(false);
let mounted = false;

onMounted(async () => {
  mounted = true;
  const claimed = await claimBirthdayGreeting(
    props.accountKey,
    props.year,
    () => mounted
  );
  if (mounted) open.value = claimed;
});
onBeforeUnmount(() => {
  mounted = false;
});
</script>
