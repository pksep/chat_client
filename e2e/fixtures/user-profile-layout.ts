import { createApp, h, nextTick, ref } from 'vue';
import { createPinia } from 'pinia';
import UserProfile from '../../src/components/UserProfile/UserProfile.vue';
import { upsertLocalUser } from '../../src/composables/useUsers';
import { authedUser } from '../../src/composables/useAuth';
import type { ITopic, IUser } from '../../src/components/interfaces/interfaces';
import { TopicType } from '../../src/services/useChatSDK/types';

export function mountUserProfileLayout(avatarUrl?: string) {
  const root = document.createElement('header');
  root.className = 'chat__header-main';
  document.body.prepend(root);
  const user = {
    id: 'profile-layout-peer',
    initials: 'Сотрудник',
    avatarUrl
  } as IUser;
  const clicks = ref(0);
  createApp({
    render: () => [
      h(UserProfile, {
        class: 'chat__header-profile',
        user,
        previewAvatar: !!avatarUrl,
        onClick: () => clicks.value++
      }),
      ...(avatarUrl ? [h('output', `Открытий: ${clicks.value}`)] : [])
    ]
  }).mount(root);
  return {
    setLastOnline(lastOnline: string | null) {
      upsertLocalUser({
        ...user,
        lastOnline: lastOnline === null ? null : new Date(lastOnline)
      });
    }
  };
}

export async function mountMemberProfileFixture(avatarUrl?: string) {
  const { default: UserInfoPanel } = await import(
    '../../src/components/UserInfoPanel.vue'
  );
  const { default: ProfileAboutEditor } = await import(
    '../../src/components/Menu/ProfileAboutEditor.vue'
  );
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const member = ref({
    id: 'profile-test-peer',
    initials: 'Тестовый сотрудник',
    avatarUrl,
    ex: { erpRole: 'Дизайнер' }
  } as IUser);
  const topic = {
    id: 'profile-test-topic',
    type: TopicType.DM,
    user: member.value
  } as ITopic;
  const open = ref(true);
  createApp({
    render: () => [
      h(UserInfoPanel, { user: member.value, topic, open: open.value }),
      h(ProfileAboutEditor, { user: authedUser.value! })
    ]
  })
    .use(createPinia())
    .mount(root);
  return {
    async reopen() {
      open.value = false;
      await nextTick();
      open.value = true;
    },
    showArchived() {
      member.value = {
        id: 'profile-test-archived',
        initials: 'Архивный сотрудник',
        ex: { erpBanned: true }
      } as IUser;
    }
  };
}

export async function mountGroupAvatarFixture(avatarUrl: string) {
  const { default: GroupInfoAvatar } = await import(
    '../../src/components/UI/GroupInfoAvatar.vue'
  );
  const panel = document.createElement('dialog');
  panel.setAttribute('aria-label', 'Информация о группе');
  document.body.replaceChildren(panel);
  const edits = ref(0);
  createApp({
    render: () => [
      h(GroupInfoAvatar, {
        path: avatarUrl,
        name: 'Проверочная группа',
        editable: true,
        onEdit: () => edits.value++
      }),
      h('output', `Изменений: ${edits.value}`)
    ]
  }).mount(panel);
  panel.showModal();
}
