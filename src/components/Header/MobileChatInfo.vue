<template>
  <div
    :class="[
      'modal-info-mobile__start',
      {
        'modal-info-mobile__start--disabled': props.isMenuInfo,
        'modal-info-mobile__start--creating': props.creating
      }
    ]"
    :data-testid="`${props.dataTestid}-Header-ModalStartContainer`"
  >
    <GroupInfoAvatar
      v-if="props.isMenuInfo"
      class="modal-info-mobile__avatar-button"
      :path="information?.avatarUrl"
      :name="information?.name"
      :editable="props.showAddButton"
      is-icon
      :data-testid="`${props.dataTestid}-Header-ModalAvatar`"
      @edit="handleEditProfileIcon"
    />
    <button
      v-else
      type="button"
      class="modal-info-mobile__avatar-button"
      @click="handleEditProfileIcon"
    >
      <Icon
        v-if="props.creating && !information?.avatarUrl"
        :name="IconNameEnum.profile"
        :width="48"
        :height="48"
      />
      <CachedAvatar
        v-else
        is-icon
        :path="information?.avatarUrl"
        :initials="information?.name"
        :caption="`image with a channel ${information?.name}`"
        class="modal-info-mobile__avatar"
        :data-testid="`${props.dataTestid}-Header-ModalAvatar`"
      />
    </button>
    <input
      v-show="false"
      ref="avatarInputRef"
      type="file"
      accept="image/*"
      @change="handleImagePublish"
    />
    <ModalCroppedAvatar
      class="group-avatar-cropper-modal group-avatar-cropper-modal--mobile"
      :image="informationState.fileImage"
      :open="informationState.isEditAvatar"
      position="bottom"
      width="100%"
      @unmount-close="handleCloseImageCrop"
      @unmount-save="handleImageCropSave"
    />
    <NewChatInformationForm
      :name="information?.name"
      :creating="props.creating"
      @unmount-save="handleSaveFromForm"
      @unmount-change="handleChangeFromForm"
      :data-testid="`${props.dataTestid}-Header-InformationForm`"
    >
      <label
        v-if="props.creating"
        class="new-group-mobile-info__name-label"
        for="name"
      >
        Название:
      </label>
      <template v-if="props.creating" #button />
    </NewChatInformationForm>
  </div>
  <div
    class="modal-info-mobile__end"
    :data-testid="`${props.dataTestid}-Header-ModalEndContainer`"
  >
    <MenuInfoButtons
      v-if="props.isMenuInfo"
      :data-testid="`${props.dataTestid}-Header-MenuInfoButtons`"
      @unmount-leave="handleUnmountLeave"
      @unmount-open-chat="emits('unmount-open-chat')"
    />
    <p
      v-if="!props.isMenuInfo"
      class="modal-info-mobile__end--paragraph"
      :data-testid="`${props.dataTestid}-Header-ParticipantsLabel`"
    >
      Участники:
    </p>
    <div v-if="props.isMenuInfo" class="modal-info-mobile__tabs" role="tablist">
      <button
        v-for="tab in infoTabs"
        :key="tab.value"
        type="button"
        role="tab"
        class="modal-info-mobile__tab"
        :class="{
          'modal-info-mobile__tab--active': activeTab === tab.value
        }"
        :aria-selected="activeTab === tab.value"
        @click="activeTab = tab.value"
      >
        {{ tab.label }}
      </button>
    </div>
    <ContactListInModal
      v-if="!props.isMenuInfo || activeTab === 'participants'"
      :creating="props.creating"
      :show-add-button="props.showAddButton"
      :contacts="visibleMembers"
      :excluded-contact-ids="excludedContactIds"
      class="modal-info-mobile__contact-list"
      :data-testid="`${props.dataTestid}-Header-ContactListInModal`"
      @unmount-added-users="handleContactClick"
    />
    <ProfileAttachmentsPanel
      v-else
      :topic-id="information?.topicId"
      :active-tab="attachmentsTab"
      :show-tabs="false"
      class="modal-info-mobile__attachments"
      :data-testid="`${props.dataTestid}-Header-Attachments`"
      @show-in-chat="emits('unmount-open-chat')"
    />
  </div>
</template>

<script lang="ts" setup>
import { useTemplateRef, computed, ref, watch } from 'vue';
import { Icon, IconNameEnum } from '@pksep/yui';
import ModalCroppedAvatar from '../UI/ModalCroppedAvatar.vue';
import NewChatInformationForm from '../NewChat/NewChatInformationForm.vue';
import MenuInfoButtons from '../MenuInfoButtons.vue';
import ContactListInModal from '../ContactList/ContactListInModal.vue';
import ProfileAttachmentsPanel from '../ProfileAttachmentsPanel.vue';
import { IMenuInfoInformation } from '../../composables/useMenuInfo';
import type { IUser } from '../interfaces/interfaces';
import { useInformationMenu } from '../../composables/useInformationMenu';
import { uploadFile } from '../../services/useChat';
import { currentGroup, setGroupInfo } from '../../composables/useGroup';
import CachedAvatar from '../UI/CachedAvatar.vue';
import GroupInfoAvatar from '../UI/GroupInfoAvatar.vue';
import { isDeletedBotUser } from '../../utils/bot';
import { showErrorNotification } from '../../composables/useNotifications';

interface IMobileChatInfoProps {
  creating?: boolean;
  members: IUser[];
  dataTestid?: string;
  isMenuInfo?: boolean;
  showAddButton?: boolean;
  excludedContactIds?: Set<string | number>;
}

const props = withDefaults(defineProps<IMobileChatInfoProps>(), {
  excludedContactIds: () => new Set<string | number>(),
  showAddButton: true,
  dataTestid: 'MobileChatInfo'
});

const emits = defineEmits<{
  (e: 'unmount-added-users', selectedUsers: IUser[]): void;
  (e: 'unmount-open-chat'): void;
}>();

const visibleMembers = computed(() =>
  props.members.filter(member => member && !isDeletedBotUser(member))
);

const excludedContactIds = computed(() => {
  const ids = new Set<string | number>();
  props.members?.forEach(contact => {
    if (contact?.id) ids.add(contact.id);
  });
  return ids;
});

const information = defineModel<IMenuInfoInformation>();
const avatarInputRef = useTemplateRef('avatarInputRef');
type MobileInfoTab = 'participants' | 'media' | 'files';
type ProfileAttachmentsTab = 'media' | 'files';
const activeTab = ref<MobileInfoTab>('participants');
const infoTabs: Array<{ label: string; value: MobileInfoTab }> = [
  { label: 'Участники', value: 'participants' },
  { label: 'Медиа', value: 'media' },
  { label: 'Файлы', value: 'files' }
];
const attachmentsTab = computed<ProfileAttachmentsTab>(() =>
  activeTab.value === 'files' ? 'files' : 'media'
);

watch(
  () => [props.isMenuInfo, information.value?.topicId],
  () => {
    activeTab.value = 'participants';
  }
);

const {
  state: informationState,
  leaveGroupInfo,
  onOpenEditAvatar,
  closeEditProfileIcon,
  openEditProfileIcon
} = useInformationMenu(information);

const handleUnmountLeave = () => {
  leaveGroupInfo();
};

const handleEditProfileIcon = () => {
  openEditProfileIcon(avatarInputRef.value);
};

const handleImagePublish = async (event: Event) => {
  const localFile = onOpenEditAvatar(event);

  if (!localFile && avatarInputRef.value) {
    avatarInputRef.value.value = '';
  }
};

const resetAvatarInput = (): void => {
  if (avatarInputRef.value) {
    avatarInputRef.value.value = '';
  }
};

const handleCloseImageCrop = (): void => {
  closeEditProfileIcon();
  resetAvatarInput();
};

const handleImageCropSave = async (croppedFile: File) => {
  try {
    const file = await uploadFile(croppedFile);

    if (!file) return;

    if (!props.creating && currentGroup.value) {
      await setGroupInfo(currentGroup.value.group.id, {
        avatarUrl: file.path
      });
    }

    if (props.creating) information.value.avatarUrl = file.path;
    closeEditProfileIcon();
    resetAvatarInput();
  } catch (error) {
    showErrorNotification(error);
  }
};

const handleSaveFromForm = async (value: { name: string }) => {
  if (!currentGroup.value?.group?.id) return;
  try {
    await setGroupInfo(currentGroup.value.group.id, { groupName: value.name });
  } catch (error) {
    showErrorNotification(error);
  }
};

const handleChangeFromForm = async (value: { name: string }) => {
  if (props.creating) information.value.name = value.name;
};

const handleContactClick = (newUsers: IUser[]): void => {
  emits('unmount-added-users', newUsers);
};
</script>

<style scoped>
.modal-info-mobile__attachments {
  margin-top: 10px;
  padding-inline: 10px;
}
</style>
