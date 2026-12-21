<template>
  <section
    class="user-info-panel"
    :data-testid="`${props.dataTestid}-Container`"
  >
    <header
      v-if="props.showHeader"
      class="user-info-panel__header"
      :data-testid="`${props.dataTestid}-Header`"
    >
      <div class="user-info-panel__space" />
      <h4
        class="user-info-panel__title"
        :data-testid="`${props.dataTestid}-Title`"
      >
        Информация
      </h4>
      <Button
        class="user-info-panel__close"
        :type="ButtonTypeEnum.ghost"
        :size="SizesEnum.little"
        :data-testid="`${props.dataTestid}-CloseButton`"
        @click="emits('close')"
      >
        <Icon :name="IconNameEnum.crossLarge" />
      </Button>
    </header>

    <div class="user-info-panel__body">
      <div class="user-info-panel__avatar">
        <CachedAvatar
          :path="resolvedUser?.avatarUrl"
          :alt="resolvedUser?.avatarUrl"
          :initials="resolvedUser?.initials || 'U'"
          :is-online="isOnline"
          :data-testid="`${props.dataTestid}-Avatar`"
        />

        <span
          v-if="resolvedUser?.status?.text"
          class="user-info-panel__avatar__status"
        >
          {{ resolvedUser.status.text }}
        </span>
      </div>

      <div class="user-info-panel__identity">
        <h3
          class="user-info-panel__name"
          :class="{ 'user-info-panel__name--archived': archived }"
          :data-testid="`${props.dataTestid}-Name`"
        >
          {{ resolvedUser?.initials || 'Пользователь' }}
          <EmojiIcon
            v-if="resolvedUser?.status?.icon"
            class="user-info-panel__subtitle__icon"
            :emoji="resolvedUser.status.icon"
          />
          <BirthdayBadge
            v-if="
              resolvedUser && !isBotAccount && showsBirthdayBadge(resolvedUser)
            "
          />
        </h3>
        <p v-if="archived" class="user-info-panel__archive-label">В архиве</p>
        <p
          v-if="role"
          class="user-info-panel__subtitle"
          :data-testid="`${props.dataTestid}-Subtitle`"
        >
          {{ role }}
        </p>
        <p
          v-if="!archived && responseTime"
          class="user-info-panel__response-time"
        >
          Обычно отвечает за {{ responseTime }}
        </p>
      </div>

      <div
        v-if="actionButtonCount"
        :class="[
          'menu-info__buttons',
          'user-info-panel__actions',
          {
            'user-info-panel__actions--single': actionButtonCount === 1,
            'user-info-panel__actions--double': actionButtonCount === 2
          }
        ]"
      >
        <Button
          v-if="canCall || isClientContact"
          :type="ButtonTypeEnum.secondary"
          :size="SizesEnum.large"
          class="menu-info__secondary-button user-info-panel__action-button"
          :data-testid="`${props.dataTestid}-CallButton`"
          :disabled="!canCall"
          @click="handleCall"
        >
          <CallIcon class="user-info-panel__action-icon" />
          <span>Звонок</span>
        </Button>

        <Button
          v-if="canToggleMute && !isClientContact"
          :type="ButtonTypeEnum.secondary"
          :size="SizesEnum.large"
          class="menu-info__secondary-button user-info-panel__action-button"
          :data-testid="`${props.dataTestid}-MuteButton`"
          @click="handleToggleMute"
        >
          <component
            :is="isMuted ? MuteIcon : UnmuteIcon"
            class="user-info-panel__action-icon"
          />
          <span>{{ isMuted ? 'Звук выкл.' : 'Звук вкл.' }}</span>
        </Button>

        <Button
          v-if="isClientContact || props.erpPhone"
          :type="ButtonTypeEnum.secondary"
          :size="SizesEnum.large"
          class="menu-info__secondary-button user-info-panel__action-button"
          :disabled="
            erpOpening ||
            (!clientInquiry && !props.erpPhone) ||
            (!clientInquiry?.erp_contact_id && clientDetails?.erpBusy)
          "
          data-testid="Client-ErpButton"
          @click="handleErp"
        >
          <Icon
            :name="
              clientInquiry?.erp_contact_id
                ? IconNameEnum.externalLink
                : IconNameEnum.addUser
            "
            class="user-info-panel__action-icon"
          />
          <span>{{
            clientInquiry?.erp_contact_id ? 'Открыть в СЭП' : 'Создать в СЭП'
          }}</span>
        </Button>

        <Button
          v-if="canOpenChat || isClientContact"
          :type="ButtonTypeEnum.secondary"
          :size="SizesEnum.large"
          class="menu-info__secondary-button user-info-panel__action-button"
          :data-testid="`${props.dataTestid}-OpenChatButton`"
          :disabled="!canOpenChat"
          @click="handleOpenChat"
        >
          <MessageIcon class="user-info-panel__action-icon" />
          <span>Перейти в чат</span>
        </Button>
      </div>

      <section v-if="about" class="user-info-panel__about">
        <h4>О себе</h4>
        <p>{{ about }}</p>
      </section>

      <ClientDetails
        v-if="clientInquiry"
        :key="clientInquiry.id"
        ref="clientDetails"
        :inquiry="clientInquiry"
        :erp-phone="props.erpPhone"
      />

      <ProfileAttachmentsPanel
        v-if="directTopic?.id"
        :topic-id="directTopic.id"
        class="user-info-panel__attachments"
        :data-testid="`${props.dataTestid}-Attachments`"
        @show-in-chat="emits('close')"
      />
    </div>
  </section>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import {
  Button,
  ButtonTypeEnum,
  Icon,
  IconNameEnum,
  SizesEnum
} from '@pksep/yui';
import { navigateToDialogs, navigateToGroup } from '../composables/navigation';
import ClientDetails from './Clients/ClientDetails.vue';
import { openErpPhone } from '../composables/useErpContact';
import {
  useManagerInquiries,
  type ManagerInquiry,
  clientUser
} from '../composables/useManagerInquiries';
import { useChatMenu } from '../composables/useChatMenu';
import { showErrorNotification } from '../composables/useNotifications';
import { getAuthUser } from '../composables/useAuth';
import { useTopics } from '../composables/useTopics';
import { useUserInfoModal } from '../composables/useUserInfoModal';
import { getUserById, getUserLastOnline } from '../composables/useUsers';
import { getChatSDK } from '../services/useChat';
import { TopicType } from '../services/useChatSDK/types';
import type { UserProfileDetails } from '../services/useChatSDK/user';
import { isBotUser, isDeletedBotUser } from '../utils/bot';
import { parseUserEx } from '../utils/parseUserEx';
import { getRussianPlural } from '../utils/dateUtils';
import type { ITopic, IUser } from './interfaces/interfaces';
import { preloadNotoEmojiAssets } from '../composables/useEmojiStyle';
import CallIcon from './CallModal/UI/CallIcon.vue';
import CachedAvatar from './UI/CachedAvatar.vue';
import BirthdayBadge from './UI/BirthdayBadge.vue';
import EmojiIcon from './UI/EmojiIcon.vue';
import { showsBirthdayBadge } from '../utils/birthday';
import MessageIcon from './UI/MessageIcon.vue';
import MuteIcon from './UI/MuteIcon.vue';
import ProfileAttachmentsPanel from './ProfileAttachmentsPanel.vue';
import UnmuteIcon from './UI/UnmuteIcon.vue';

const props = withDefaults(
  defineProps<{
    user?: IUser | null;
    topic?: ITopic | null;
    inquiry?: ManagerInquiry;
    contactDescription?: string;
    externalCallContact?: boolean;
    erpPhone?: string;
    showHeader?: boolean;
    open?: boolean;
    dataTestid?: string;
  }>(),
  {
    open: true,
    showHeader: false,
    dataTestid: 'UserInfoPanel'
  }
);

const emits = defineEmits<{
  (e: 'close'): void;
}>();

const { toggleMuteTopic } = useTopics();
const { resolveDirectTopicByUserId, handleUserInfoOpenChat } =
  useUserInfoModal();

const { byTopic: clientInquiries, inquiries } = useManagerInquiries();
const { setActiveSection } = useChatMenu();
const clientDetails = ref<InstanceType<typeof ClientDetails> | null>(null);
const erpOpening = ref(false);
const clientInquiry = computed(
  () =>
    props.inquiry ||
    (props.contactDescription === undefined
      ? clientInquiries.value.get(props.topic?.id || '') ||
        inquiries.value.find(
          item => item.guest_user_id && item.guest_user_id === props.user?.id
        )
      : undefined)
);
const isClientContact = computed(
  () => !!clientInquiry.value || props.externalCallContact
);
const resolvedUser = computed(() =>
  clientInquiry.value
    ? clientUser(clientInquiry.value)
    : props.user?.id
      ? getUserById(props.user.id) || props.user
      : props.user || null
);
const lastOnline = computed(() =>
  resolvedUser.value ? getUserLastOnline(resolvedUser.value) : null
);
const isCurrentUser = computed(
  () => !!resolvedUser.value?.id && getAuthUser()?.id === resolvedUser.value.id
);

const directTopic = computed(() => {
  if (clientInquiry.value && props.topic?.id === clientInquiry.value.topic_id)
    return props.topic;
  if (!resolvedUser.value?.id) {
    return null;
  }

  if (
    props.topic?.type === TopicType.DM &&
    props.topic.user?.id === resolvedUser.value.id
  ) {
    return props.topic;
  }

  return resolveDirectTopicByUserId(resolvedUser.value.id);
});

const role = computed(
  () =>
    props.contactDescription ??
    (clientInquiry.value
      ? clientInquiry.value.contacts?.email || ''
      : parseUserEx(resolvedUser.value?.ex).erpRole)
);
const isDeletedAccount = computed(() => isDeletedBotUser(resolvedUser.value));
const isBotAccount = computed(() => isBotUser(resolvedUser.value));
const profileDetails = ref<UserProfileDetails | null>(null);
const profileUserId = computed(() =>
  !clientInquiry.value && !isBotAccount.value && !resolvedUser.value?.isExternal
    ? resolvedUser.value?.id
    : undefined
);
watch(
  [profileUserId, () => getAuthUser()?.id, () => props.open],
  async ([userId, viewerId, open], _, onCleanup) => {
    if (!open) return;
    profileDetails.value = null;
    if (!userId || !viewerId) return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      const details = await getChatSDK()?.getUserProfileDetails(userId);
      if (active) profileDetails.value = details ?? null;
    } catch {
      // Карточку можно открыть и с кешированными данными.
    }
  },
  { immediate: true }
);
const archived = computed(
  () =>
    (parseUserEx(resolvedUser.value?.ex).erpBanned ??
      profileDetails.value?.archived) === true
);
const about = computed(() => {
  if (!profileUserId.value) return null;
  if (profileDetails.value) return profileDetails.value.about;
  return resolvedUser.value?.about;
});
const responseTime = computed(() => {
  const minutes = profileDetails.value?.responseMinutes;
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 1)
    return '';
  if (minutes < 60)
    return `${minutes} ${getRussianPlural(minutes, 'минуту', 'минуты', 'минут')}`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${getRussianPlural(hours, 'час', 'часа', 'часов')}`;
});
const isOnline = computed(
  () =>
    !isClientContact.value &&
    !isDeletedAccount.value &&
    !archived.value &&
    !isCurrentUser.value &&
    lastOnline.value === null
);
const isMuted = computed(() => !!directTopic.value?.info?.isMute);
const canCall = computed(
  () =>
    !!resolvedUser.value?.id &&
    !isDeletedAccount.value &&
    !archived.value &&
    !isCurrentUser.value &&
    !isBotAccount.value &&
    !isClientContact.value
);
const canOpenChat = computed(
  () =>
    !!clientInquiry.value ||
    (!!resolvedUser.value?.id &&
      !isDeletedAccount.value &&
      !isCurrentUser.value)
);
const canToggleMute = computed(
  () => !!directTopic.value?.id && !isDeletedAccount.value
);
const actionButtonCount = computed(() =>
  isClientContact.value
    ? 3
    : Number(canCall.value) +
      Number(canToggleMute.value) +
      Number(canOpenChat.value) +
      Number(Boolean(props.erpPhone))
);

async function handleErp() {
  if (clientDetails.value) {
    await clientDetails.value.handleErp();
  } else if (props.erpPhone) {
    erpOpening.value = true;
    try {
      await openErpPhone(props.erpPhone);
    } catch (error) {
      showErrorNotification(
        error instanceof Error
          ? error.message
          : 'Не удалось открыть карточку в СЭП'
      );
    } finally {
      erpOpening.value = false;
    }
  }
}

watch(
  () => resolvedUser.value?.status?.icon || '',
  icon => {
    preloadNotoEmojiAssets(icon ? [icon] : [], {
      highPriority: true
    });
  },
  {
    immediate: true
  }
);

const handleCall = async () => {
  const targetUser = resolvedUser.value;

  if (!canCall.value || !targetUser?.id) {
    return;
  }

  emits('close');

  let targetTopicId = directTopic.value?.id || null;

  if (!targetTopicId) {
    const sdk = getChatSDK();
    const topic = await sdk.createTopic({ peerId: targetUser.id });
    targetTopicId = topic?.id || null;
  }

  if (!targetTopicId) {
    return;
  }

  const { startLiveKitCall } = await import('../services/useLiveKit');

  await startLiveKitCall(targetUser, targetTopicId);
};

const handleToggleMute = () => {
  if (!directTopic.value) {
    return;
  }

  toggleMuteTopic(directTopic.value);
};

const handleOpenChat = async () => {
  if (clientInquiry.value) {
    handleUserInfoOpenChat();
    emits('close');
    setActiveSection('clients');
    navigateToGroup(clientInquiry.value.topic_id);
    return;
  }
  const targetUser = resolvedUser.value;

  if (!canOpenChat.value || !targetUser?.id) {
    return;
  }

  let targetTopicId = directTopic.value?.id || null;

  if (!targetTopicId) {
    const sdk = getChatSDK();
    const topic = await sdk.createTopic({ peerId: targetUser.id });
    targetTopicId = topic?.id || null;
  }

  if (!targetTopicId) {
    return;
  }

  handleUserInfoOpenChat();
  emits('close');
  navigateToDialogs(targetTopicId);
};
</script>

<style scoped>
.user-info-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 10px;
  border-bottom: 1px solid var(--border-table);
  padding-bottom: 10px;
}

.user-info-panel__space {
  width: 24px;
  height: 24px;
}

.user-info-panel__title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;

  line-height: 19px;
}

.user-info-panel__close {
  color: var(--text-light-color);
  padding: 0 !important;
  min-height: 24px !important;
  height: 24px;
}

.user-info-panel__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0 10px;
}

.user-info-panel__avatar {
  position: relative;
  --size-avatar: 42.5px;
}

.user-info-panel__avatar__status {
  position: absolute;
  top: 0;
  left: 62px;
  text-align: center;
  background: var(--tooltip-neutral-bg);
  color: var(--text-on-brand);
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 10px;
  line-height: 12px;
  width: max-content;
  max-width: 120px;
}

.user-info-panel__identity {
  margin-top: 10px;
  text-align: center;
}

.user-info-panel__identity,
.user-info-panel__identity :deep(*) {
  -webkit-user-select: text;
  user-select: text;
}

.user-info-panel__name {
  margin: 0;
  font-size: 18px;
  line-height: 22px;
  font-weight: 600;
  display: flex;
  justify-content: center;
  gap: 5px;
}

.user-info-panel__subtitle {
  margin: 5px 0 0;
  font-size: 14px;
  line-height: 17px;
  color: var(--text-secondary);
}

.user-info-panel__name--archived,
.user-info-panel__archive-label {
  color: var(--text-error);
}

.user-info-panel__archive-label,
.user-info-panel__response-time {
  margin: 4px 0 0;
  font-size: 13px;
}

.user-info-panel__response-time {
  color: var(--text-secondary);
}

.user-info-panel__about {
  align-self: stretch;
  margin: 12px 0;
  overflow-wrap: anywhere;
}

.user-info-panel__about h4 {
  margin: 0 0 4px;
  font-size: 14px;
}

.user-info-panel__about p {
  margin: 0;
  color: var(--text-secondary);
  white-space: pre-wrap;
}

.user-info-panel__subtitle__icon {
  display: block;
  flex-shrink: 0;
}

.user-info-panel__actions {
  width: 100%;
  margin-top: 24px;
  grid-template-columns: repeat(3, 1fr);
}

.user-info-panel__actions--single {
  grid-template-columns: 1fr;
}

.user-info-panel__actions--double {
  grid-template-columns: repeat(2, 1fr);
}

.user-info-panel__action-button {
  width: 100%;
  gap: 10px;
}

.user-info-panel__action-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.user-info-panel__action-icon {
  width: 24px;
  height: 24px;
  color: var(--text-secondary);
}

.user-info-panel__action-button span {
  font-size: 14px;
  line-height: 1.3;
}

.user-info-panel__attachments {
  width: 100%;
  margin-top: 15px;
}

.user-info-panel__about + .user-info-panel__attachments {
  margin-top: 0;
}

@media screen and (width <= 768px) {
  .user-info-panel__body {
    padding: 10px 0 0;
  }
}
</style>
