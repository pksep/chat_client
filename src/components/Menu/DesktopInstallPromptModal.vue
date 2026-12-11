<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="desktop-install-prompt"
      aria-labelledby="desktop-install-title"
      aria-describedby="desktop-install-description"
      @close="emit('close')"
      @click.self="closeOnBackdrop"
    >
      <header class="desktop-install-prompt__header">
        <img
          class="desktop-install-prompt__logo desktop-install-prompt__logo--light"
          src="/images/logo-light.svg"
          alt=""
        />
        <img
          class="desktop-install-prompt__logo desktop-install-prompt__logo--dark"
          src="/images/logo-dark.svg"
          alt=""
        />
        <h2 id="desktop-install-title" tabindex="-1" autofocus>
          СЭП:ЧАТ <span>для компьютера</span>
        </h2>
      </header>
      <button
        class="desktop-install-prompt__close"
        type="button"
        aria-label="Закрыть окно установки"
        @click="dialog?.close()"
      >
        <Icon :name="IconNameEnum.crossLarge" aria-hidden="true" />
      </button>
      <p id="desktop-install-description">
        Установите СЭП Чат<br />
        для наиболее стабильной работы
      </p>
      <div class="desktop-install-prompt__installers">
        <a
          v-for="installer in desktopAppInstallers"
          :key="installer.platform"
          :href="installer.url"
          target="_blank"
          rel="noopener noreferrer"
          @click="dialog?.close()"
        >
          <strong>{{ installer.name }}</strong>
          <span>{{ installer.format }}</span>
        </a>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { Icon, IconNameEnum } from '@pksep/yui';
import { onMounted, useTemplateRef } from 'vue';
import { desktopAppInstallers } from '../../utils/desktop-app-downloads';

const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');

onMounted(() => dialog.value?.showModal());

const closeOnBackdrop = (event: MouseEvent) => {
  const bounds = dialog.value?.getBoundingClientRect();
  if (
    bounds &&
    (event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom)
  )
    dialog.value?.close();
};
</script>

<style scoped>
.desktop-install-prompt {
  --dialog-padding: 30px;
  --installer-surface: var(--table-surface-header);
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(480px, calc(100vw - 32px));
  max-width: none;
  max-height: calc(100dvh - 32px);
  padding: var(--dialog-padding);
  overflow: auto;
  border: 0;
  border-radius: 20px;
  box-shadow: inset 0 0.5px 0 var(--border-table);
  background: var(--surface-overlay);
  color: var(--text-primary);
}

.desktop-install-prompt::backdrop {
  background: rgb(28 38 53 / 40%);
}

.desktop-install-prompt__header {
  display: flex;
  align-items: center;
  gap: 15px;
  padding-right: 31px;
}

.desktop-install-prompt__logo {
  width: 52px;
  height: 52px;
  flex-shrink: 0;
}

.desktop-install-prompt__logo--dark,
:is(.theme-dark, [data-theme='dark']) .desktop-install-prompt__logo--light {
  display: none;
}

:is(.theme-dark, [data-theme='dark']) .desktop-install-prompt__logo--dark {
  display: block;
}

.desktop-install-prompt__header h2 {
  margin: 0;
  font-size: 20px;
  line-height: 28px;
  font-weight: 700;
}

.desktop-install-prompt__header h2:focus {
  outline: none;
}

.desktop-install-prompt__header h2 span {
  display: block;
}

.desktop-install-prompt__close {
  position: absolute;
  top: calc(var(--dialog-padding) - 8px);
  right: calc(var(--dialog-padding) - 8px);
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: var(--text-secondary);
  cursor: pointer;
}

.desktop-install-prompt__close:hover {
  background-color: var(--action-secondary-hover-bg);
  color: var(--text-primary);
}

.desktop-install-prompt__close :deep(svg) {
  width: 16px;
  height: 16px;
}

#desktop-install-description {
  margin: 20px 0;
  font-size: 16px;
  font-weight: 300;
  line-height: 19.5px;
}

.desktop-install-prompt__installers {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.desktop-install-prompt__installers a {
  display: grid;
  gap: 3px;
  align-content: center;
  box-sizing: border-box;
  min-height: 56px;
  padding: 8px 16px;
  border-radius: 10px;
  box-shadow: inset 0 0 0 1px var(--action-primary-bg);
  background: var(--installer-surface);
  color: inherit;
  text-decoration: none;
  line-height: 1.3;
}

.desktop-install-prompt__installers a:hover {
  background: color-mix(
    in srgb,
    var(--installer-surface) 86%,
    var(--action-primary-bg)
  );
}

.desktop-install-prompt :is(a, button):focus-visible {
  outline: 2px solid var(--action-primary-bg);
  outline-offset: 3px;
}

.desktop-install-prompt__installers strong {
  font-size: 15px;
  font-weight: 600;
}

.desktop-install-prompt__installers span {
  color: var(--text-brand);
  font-size: 12px;
  font-weight: 400;
}

@media (max-width: 440px) {
  .desktop-install-prompt {
    --dialog-padding: 20px;
  }
  .desktop-install-prompt__installers {
    grid-template-columns: 1fr;
  }
}
</style>
