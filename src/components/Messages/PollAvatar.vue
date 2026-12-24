<template>
  <CachedAvatar
    class="chat-poll__avatar"
    :path="voter.avatarUrl"
    :initials="voter.name"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
import type { PollVoter } from '../../services/useChatSDK/polls';
import CachedAvatar from '../UI/CachedAvatar.vue';

defineProps<{ voter: PollVoter }>();
</script>
