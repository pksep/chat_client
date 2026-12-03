<template>
  <img
    v-if="month && menuImage"
    :class="['winter-decoration', `winter-decoration--${variant}`]"
    :src="menuImage"
    alt=""
    draggable="false"
  />
  <span
    v-else-if="month"
    :class="['winter-decoration', `winter-decoration--${variant}`]"
    aria-hidden="true"
  ></span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import desktopMenuArt from '../../assets/winter-menu-desktop.webp?inline';
import mobileMenuArt from '../../assets/winter-menu-mobile.webp?inline';
import { useWinterDecorations } from '../../composables/useWinterDecorations';

const { variant } = defineProps<{
  variant: 'desktop-menu' | 'mobile-menu' | 'left' | 'right';
}>();
const month = useWinterDecorations();
const menuImage = computed(
  () =>
    ({
      'desktop-menu': desktopMenuArt,
      'mobile-menu': mobileMenuArt,
      left: null,
      right: null
    })[variant]
);
</script>

<style scoped>
.winter-decoration {
  display: block;
  pointer-events: none;
  background-repeat: no-repeat;
  background-position: center;
  background-size: contain;
}

.winter-decoration--desktop-menu,
.winter-decoration--mobile-menu {
  position: absolute;
  object-fit: contain;
}

.winter-decoration--desktop-menu {
  inset: 4px auto auto 222px;
  width: 218.21px;
  height: 47px;
  object-position: top right;
}

.winter-decoration--mobile-menu {
  inset: auto 0 1px;
  z-index: -1;
  width: 96.49px;
  height: 42px;
  margin-inline: auto;
  object-position: bottom center;
}

.winter-decoration--left {
  background-image: url('/images/winter/left.webp');
}

.winter-decoration--right {
  background-image: url('/images/winter/right.webp');
}
</style>

<style>
.menu:has(> .winter-decoration--desktop-menu) {
  position: relative;
}

.menu:has(> .winter-decoration--desktop-menu) .menu-section-heading {
  position: relative;
  z-index: 1;
}

.menu:has(> .winter-decoration--desktop-menu) .ai-menu-panel__header > h2 {
  background-color: var(--surface-input-primary);
  box-shadow: 4px 0 var(--surface-input-primary);
}

.menu-section-heading:has(> .winter-decoration--mobile-menu) {
  position: relative;
  isolation: isolate;
}

.menu-section-heading--waiting > .winter-decoration--mobile-menu,
.menu:has(.clients-panel--widget-settings) > .winter-decoration--desktop-menu {
  visibility: hidden;
}

@media (width <= 768px) {
  .mobile-list-container
    .menu-section-heading:has(> .winter-decoration--mobile-menu) {
    padding-bottom: 9px;
  }

  .mobile-list-container
    .ai-menu-panel__header:has(> .winter-decoration--mobile-menu) {
    column-gap: 16px;
  }

  .mobile-list-container
    .ai-menu-panel__header:has(> .winter-decoration--mobile-menu)
    > .chats-toolbar__folders-button {
    margin-inline-start: auto;
  }

  .ai-menu-panel__header > .winter-decoration--mobile-menu {
    inset-inline: max(158px, calc((100% - 96.49px) / 2)) auto;
    width: clamp(0px, calc(100% - 238px), 96.49px);
    margin-inline: 0;
    object-position: bottom left;
  }
}
</style>
