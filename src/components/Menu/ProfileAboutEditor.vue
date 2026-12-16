<template>
  <div class="profile-about-editor">
    <button
      type="button"
      class="profile-about-editor__toggle"
      :aria-expanded="editing"
      :disabled="saving || loading"
      @click="toggleEditor"
    >
      О себе
    </button>
    <p v-if="!editing && user.about" class="profile-about-editor__summary">
      {{ user.about }}
    </p>
    <p v-if="error" class="profile-about-editor__error" role="alert">
      {{ error }}
    </p>
    <form
      v-if="editing"
      class="profile-about-editor__form"
      @submit.prevent="save"
    >
      <textarea
        ref="field"
        v-model="draft"
        aria-label="О себе"
        maxlength="500"
        rows="3"
        placeholder="Расскажите о себе"
        :disabled="saving"
      />
      <div class="profile-about-editor__actions">
        <Button
          :type="ButtonTypeEnum.secondary"
          :size="SizesEnum.small"
          :disabled="saving"
          @click.prevent="toggleEditor"
          >Отмена</Button
        >
        <Button
          :type="ButtonTypeEnum.primary"
          :size="SizesEnum.small"
          :disabled="saving || draft.trim() === (user.about || '')"
          @click.prevent="save"
          >{{ saving ? 'Сохраняем…' : 'Сохранить' }}</Button
        >
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { Button, ButtonTypeEnum, SizesEnum } from '@pksep/yui';
import { getAuthUser, mergeAuthUser } from '../../composables/useAuth';
import { updateLocalTopicUser } from '../../composables/useTopics';
import { upsertLocalUser } from '../../composables/useUsers';
import { getChatSDK } from '../../services/useChat';
import type { IUser } from '../interfaces/interfaces';

const props = defineProps<{ user: IUser }>();
const editing = ref(false);
const saving = ref(false);
const loading = ref(false);
const error = ref('');
const draft = ref('');
const field = ref<HTMLTextAreaElement | null>(null);

const toggleEditor = async () => {
  if (saving.value || loading.value) return;
  if (editing.value) {
    editing.value = false;
    return;
  }
  const sdk = getChatSDK();
  const userId = props.user.id;
  draft.value = props.user.about || '';
  error.value = '';
  if (props.user.about === undefined && sdk) {
    loading.value = true;
    try {
      const details = await sdk.getUserProfileDetails(userId);
      if (getAuthUser()?.id !== userId || getChatSDK() !== sdk) return;
      if (typeof details.about === 'string') draft.value = details.about;
      mergeAuthUser({ id: userId, about: details.about });
    } catch {
      error.value = 'Не удалось загрузить описание. Попробуйте ещё раз.';
      return;
    } finally {
      loading.value = false;
    }
  }
  editing.value = true;
  await nextTick();
  field.value?.focus();
};

const save = async () => {
  const sdk = getChatSDK();
  const userId = props.user.id;
  const about = draft.value.trim() || null;
  if (saving.value || about === (props.user.about || null)) return;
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

<style scoped>
.profile-about-editor {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 8px 0;
}

.profile-about-editor__toggle {
  justify-self: start;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-link);
  font: inherit;
  cursor: pointer;
}

.profile-about-editor__summary {
  margin: 0;
  color: var(--text-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.profile-about-editor__form {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.profile-about-editor__form textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 8px;
  resize: vertical;
  border: 1px solid var(--border-table);
  border-radius: 8px;
  background: var(--surface-input-primary);
  color: var(--text-primary);
  font: inherit;
}

.profile-about-editor__actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}

.profile-about-editor__error {
  margin: 0;
  color: var(--text-error);
}
</style>
