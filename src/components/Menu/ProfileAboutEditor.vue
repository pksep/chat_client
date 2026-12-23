<template>
  <button
    type="button"
    class="menu-profile__wallpapers-trigger profile-about-editor__trigger"
    aria-haspopup="dialog"
    :aria-expanded="editing"
    @click="openEditor"
  >
    <span class="menu-profile__wallpapers-trigger-title">О себе</span>
    <Icon :name="IconNameEnum.chevronRight" :width="24" :height="16" />
  </button>
  <Modal
    v-if="editing"
    :open="editing"
    position="center"
    width="min(420px, calc(100vw - 24px))"
    class="profile-about-modal"
    :aria-labelledby="titleId"
    :is-reset-focus="false"
    :disable-close-on-outside-click="saving"
    @close="closeEditor"
  >
    <form ref="form" class="profile-about-editor__form" @submit.prevent="save">
      <header class="profile-about-editor__header">
        <h2 :id="titleId">О себе</h2>
        <Button
          class="profile-about-editor__close"
          :type="ButtonTypeEnum.ghost"
          :size="SizesEnum.little"
          aria-label="Закрыть"
          :disabled="saving"
          @click.prevent="closeEditor"
        >
          <Icon :name="IconNameEnum.crossSmall" :width="16" :height="16" />
        </Button>
      </header>
      <Textarea
        v-model="draft"
        data-testid="ProfileAboutEditor"
        :maxlength="500"
        placeholder="Расскажите о себе"
        :readonly="saving"
        @update:model-value="draftEdited = true"
      />
      <p v-if="error" class="profile-about-editor__error" role="alert">
        {{ error }}
      </p>
      <footer class="profile-about-editor__footer">
        <p class="profile-about-editor__count">{{ draft.length }} / 500</p>
        <div class="profile-about-editor__actions">
          <Button
            :type="ButtonTypeEnum.secondary"
            :size="SizesEnum.small"
            :disabled="saving"
            @click.prevent="closeEditor"
            >Отмена</Button
          >
          <Button
            :type="ButtonTypeEnum.primary"
            :size="SizesEnum.small"
            :disabled="saving || draft.trim() === savedAbout"
            @click.prevent="save"
            >{{ saving ? 'Сохраняем…' : 'Сохранить' }}</Button
          >
        </div>
      </footer>
    </form>
  </Modal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import {
  Button,
  ButtonTypeEnum,
  Icon,
  IconNameEnum,
  SizesEnum,
  Textarea
} from '@pksep/yui';
import { getAuthUser, mergeAuthUser } from '../../composables/useAuth';
import { updateLocalTopicUser } from '../../composables/useTopics';
import { upsertLocalUser } from '../../composables/useUsers';
import { getChatSDK } from '../../services/useChat';
import type { IUser } from '../interfaces/interfaces';
import Modal from '../UI/Modal.vue';

const props = defineProps<{ user: IUser }>();
const titleId = useId();
const editing = ref(false);
const saving = ref(false);
const error = ref('');
const draft = ref('');
const form = ref<HTMLFormElement | null>(null);
const savedAbout = computed(() => props.user.about ?? '');
let draftEdited = false;

const closeEditor = () => {
  if (saving.value) return;
  editing.value = false;
  error.value = '';
};

const openEditor = async () => {
  if (editing.value || saving.value) return;
  draft.value = savedAbout.value;
  draftEdited = false;
  error.value = '';
  editing.value = true;
  await nextTick();
  const field = form.value?.querySelector('textarea');
  field?.setAttribute('aria-labelledby', titleId);
  field?.focus();
};

watch(editing, async (isOpen, _, onCleanup) => {
  if (!isOpen) return;
  const sdk = getChatSDK();
  if (!sdk) return;
  const userId = props.user.id;
  let active = true;
  onCleanup(() => {
    active = false;
  });
  try {
    const details = await sdk.getUserProfileDetails(userId);
    if (
      !active ||
      saving.value ||
      getAuthUser()?.id !== userId ||
      getChatSDK() !== sdk
    )
      return;
    if (!draftEdited) draft.value = details.about ?? '';
    mergeAuthUser({ id: userId, about: details.about });
  } catch {
    // Редактор остаётся доступным, если описания ещё нет в ответе сервера.
  }
});

const save = async () => {
  const text = draft.value.trim();
  if (saving.value || text === savedAbout.value) return;
  const sdk = getChatSDK();
  const userId = props.user.id;
  const about = text || null;
  saving.value = true;
  error.value = '';
  try {
    if (!sdk || getAuthUser()?.id !== userId) throw new Error();
    const updated = await sdk.updateUserAbout(about);
    const current = getAuthUser();
    if (current?.id !== userId || updated.id !== userId || getChatSDK() !== sdk)
      return;
    const user = { ...current, about: updated.about };
    upsertLocalUser(user);
    updateLocalTopicUser(userId, user);
    mergeAuthUser(user);
    editing.value = false;
  } catch {
    error.value = 'Не удалось сохранить описание. Попробуйте ещё раз.';
  } finally {
    saving.value = false;
  }
};
</script>

<style>
dialog.profile-about-modal.modal-yui-kit_center {
  display: block;
  box-sizing: border-box;
  top: var(--desktop-content-top, 0px);
  bottom: 0;
  height: max-content;
  min-height: 0;
  max-width: calc(100vw - 24px);
  max-height: calc(var(--app-viewport-height, 100dvh) - 24px);
  margin: auto;
  overflow: auto;
  color: var(--text-primary);
  background-color: var(--surface-overlay);
}

dialog.profile-about-modal > .modal-yui-kit__modal-content {
  box-sizing: border-box;
  width: 100%;
  height: auto;
  max-width: 100%;
  max-height: none;
  padding: 12px;
}
</style>

<style scoped>
.profile-about-editor__trigger {
  width: 100%;
  font: inherit;
  text-align: start;
}

.profile-about-editor__form {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.profile-about-editor__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.profile-about-editor__header h2 {
  margin: 0;
  font-size: 16px;
  line-height: 20px;
}

.profile-about-editor__close.button-yui-kit {
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  justify-content: center;
}

.profile-about-editor__count {
  margin: 0;
  color: var(--text-secondary);
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
}

.profile-about-editor__footer,
.profile-about-editor__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.profile-about-editor__footer {
  justify-content: space-between;
}

.profile-about-editor__actions {
  justify-content: flex-end;
  margin-inline-start: auto;
}

.profile-about-editor__actions .button-yui-kit {
  height: 36px;
  min-height: 36px;
}

.profile-about-editor__error {
  margin: 0;
  color: var(--text-error);
}
</style>
