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
        Установите СЭП Чат для наиболее стабильной работы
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
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(646px, calc(100vw - 32px));
  max-width: none;
  max-height: calc(100dvh - 32px);
  padding: clamp(20px, 5.5vw, 40px);
  overflow: auto;
  border: 1px solid var(--border-subtle, transparent);
  border-radius: 28px;
  background: var(--surface-overlay);
  color: var(--text-primary);
  --installer-surface: #f0f5fd;
  --installer-accent: #6393ff;
}

.desktop-install-prompt::backdrop {
  background: rgb(26 33 51 / 42%);
}

:is(.theme-dark, [data-theme='dark']) .desktop-install-prompt {
  border-color: #505970;
  --installer-surface: #242837;
  --installer-accent: #a4c4ff;
}

.desktop-install-prompt__header {
  display: flex;
  align-items: center;
  gap: 20px;
  padding-right: 28px;
}

.desktop-install-prompt__logo {
  width: 70px;
  height: 70px;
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
  font-size: clamp(20px, 4vw, 28px);
  line-height: 1.22;
  font-weight: 750;
}

.desktop-install-prompt__header h2:focus {
  outline: none;
}

.desktop-install-prompt__header h2 span {
  display: block;
}

.desktop-install-prompt__close {
  position: absolute;
  inset: 32px 32px auto auto;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  color: var(--icon-secondary);
  cursor: pointer;
}

.desktop-install-prompt__close :deep(svg) {
  width: 18px;
  height: 18px;
}

#desktop-install-description {
  margin: 28px 0;
  font-size: clamp(17px, 3.2vw, 22px);
  font-weight: 350;
  line-height: 1.22;
  text-wrap: balance;
}

.desktop-install-prompt__installers {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.desktop-install-prompt__installers a {
  display: grid;
  gap: 5px;
  align-content: center;
  box-sizing: border-box;
  min-height: 76px;
  padding: 10px 18px;
  border: 1px solid var(--installer-accent);
  border-radius: 14px;
  background: var(--installer-surface);
  color: inherit;
  text-decoration: none;
  line-height: 1.2;
}

.desktop-install-prompt__installers a:hover {
  background: color-mix(
    in srgb,
    var(--installer-surface) 86%,
    var(--installer-accent)
  );
}

.desktop-install-prompt :is(a, button):focus-visible {
  outline: 2px solid var(--action-primary-bg);
  outline-offset: 3px;
}

.desktop-install-prompt__installers strong {
  font-size: 20px;
  font-weight: 650;
}

.desktop-install-prompt__installers span {
  color: var(--installer-accent);
  font-size: 16px;
}

@media (max-width: 500px) {
  .desktop-install-prompt {
    border-radius: 20px;
  }
  .desktop-install-prompt__installers {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .desktop-install-prompt__installers a {
    min-height: 58px;
  }
  .desktop-install-prompt__close {
    top: 10px;
    right: 10px;
  }
  .desktop-install-prompt__logo {
    width: 52px;
    height: 52px;
  }
}
</style>
