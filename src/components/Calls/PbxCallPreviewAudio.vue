<template>
  <div v-if="AudioPlayer" class="pbx-preview-audio">
    <AudioPlayer
      :src="previewCallAudio"
      :waveform="sampleWaveform"
      data-testid="LocalYuiCallAudio"
    />
  </div>
</template>

<script setup lang="ts">
import { defineAsyncComponent, type Component } from 'vue';
import sampleWaveform from './pbx-sample-waveform.json';
import { previewCallAudio } from './pbx-local-preview';

const [loadAudioPlayer] = Object.values(
  import.meta.glob<{ default: Component }>(
    '../../../../chat-580-yui/src/components/AudioPlayer/AudioPlayer.vue'
  )
);
const AudioPlayer = loadAudioPlayer && defineAsyncComponent(loadAudioPlayer);
</script>

<style scoped>
.pbx-preview-audio {
  width: min(320px, 100%);
  margin-top: 6px;
}
</style>
