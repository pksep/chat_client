import { computed, ref } from 'vue';
import type { ITopic, IUser } from '../components/interfaces/interfaces';
import { TopicType } from '../services/useChatSDK/types';
import { getTopicList } from './useTopics';
import { getAuthUser } from './useAuth';
import {
  clientUser,
  useManagerInquiries,
  type ManagerInquiry
} from './useManagerInquiries';
import { currentRoute } from './navigation';
import { isDeletedBotUser } from '../utils/bot';

const isUserInfoOpen = ref(false);
const selectedUser = ref<IUser | null>(null);
const selectedTopic = ref<ITopic | null>(null);
const selectedInquiryId = ref<string | null>(null);
const selectedContactDescription = ref<string>();
const selectedExternalCallContact = ref(false);
const selectedErpPhone = ref<string>();
const onUserInfoOpenChat = ref<(() => void) | null>(null);

const resolveDirectTopicByUserId = (userId?: string | null): ITopic | null => {
  if (!userId) {
    return null;
  }

  return (
    getTopicList().find(
      topic => topic.type === TopicType.DM && topic.user?.id === userId
    ) || null
  );
};

const resolveUserInfoTopic = (
  user?: IUser | null,
  topic?: ITopic | null
): ITopic | null => {
  if (!user?.id) {
    return null;
  }

  const { inquiries } = useManagerInquiries();
  const inquiry =
    inquiries.value.find(
      item =>
        item.guest_user_id === user.id &&
        item.topic_id === (topic?.id || currentRoute.value?.id)
    ) || inquiries.value.find(item => item.guest_user_id === user.id);
  if (inquiry)
    return getTopicList().find(item => item.id === inquiry.topic_id) || null;

  if (topic?.type === TopicType.DM && topic.user?.id === user.id) {
    return (
      getTopicList().find(item => item.id === topic.id) ||
      resolveDirectTopicByUserId(user.id) ||
      topic
    );
  }

  return resolveDirectTopicByUserId(user.id);
};

export const useUserInfoModal = () => {
  const { inquiries } = useManagerInquiries();
  const activeInquiry = computed(() =>
    selectedInquiryId.value
      ? inquiries.value.find(inquiry => inquiry.id === selectedInquiryId.value)
      : undefined
  );
  const activeTopic = computed(() =>
    activeInquiry.value
      ? getTopicList().find(
          topic => topic.id === activeInquiry.value?.topic_id
        ) || null
      : resolveUserInfoTopic(selectedUser.value, selectedTopic.value)
  );
  const activeUser = computed(() =>
    activeInquiry.value
      ? clientUser(activeInquiry.value)
      : activeTopic.value?.user || selectedUser.value
  );
  const canOpenUserInfo = (user?: IUser | null): boolean =>
    !!user?.id && user.id !== getAuthUser()?.id && !isDeletedBotUser(user);

  const openUserInfo = (
    user?: IUser | null,
    topic?: ITopic | null,
    onOpenChat?: (() => void) | null
  ): void => {
    if (!canOpenUserInfo(user)) {
      return;
    }

    selectedUser.value = user;
    selectedTopic.value = topic || null;
    selectedInquiryId.value = null;
    selectedContactDescription.value = undefined;
    selectedExternalCallContact.value = false;
    selectedErpPhone.value = undefined;
    onUserInfoOpenChat.value = onOpenChat || null;
    isUserInfoOpen.value = true;
  };

  const openClientInfo = (
    inquiry: ManagerInquiry,
    erpPhone?: string | null
  ): void => {
    selectedUser.value = clientUser(inquiry);
    selectedTopic.value = null;
    selectedInquiryId.value = inquiry.id;
    selectedContactDescription.value = undefined;
    selectedExternalCallContact.value = false;
    selectedErpPhone.value = erpPhone || undefined;
    onUserInfoOpenChat.value = null;
    isUserInfoOpen.value = true;
  };

  const openCallContactInfo = (
    user: IUser,
    description: string,
    erpPhone?: string | null,
    external = false
  ): void => {
    selectedUser.value = user;
    selectedTopic.value = null;
    selectedInquiryId.value = null;
    selectedContactDescription.value = description;
    selectedExternalCallContact.value = external;
    selectedErpPhone.value = erpPhone || undefined;
    onUserInfoOpenChat.value = null;
    isUserInfoOpen.value = true;
  };

  const closeUserInfo = (): void => {
    isUserInfoOpen.value = false;
    onUserInfoOpenChat.value = null;
  };

  const handleUserInfoOpenChat = (): void => {
    const callback = onUserInfoOpenChat.value;
    onUserInfoOpenChat.value = null;
    callback?.();
  };

  return {
    isUserInfoOpen,
    activeUser,
    activeTopic,
    activeInquiry,
    contactDescription: computed(() => selectedContactDescription.value),
    externalCallContact: computed(() => selectedExternalCallContact.value),
    erpPhone: computed(() => selectedErpPhone.value),
    openUserInfo,
    openClientInfo,
    openCallContactInfo,
    closeUserInfo,
    handleUserInfoOpenChat,
    canOpenUserInfo,
    resolveDirectTopicByUserId,
    resolveUserInfoTopic
  };
};
