import { MessageTypeEnum } from '@pksep/yui';

export const callPresenceNotification = (
  title: string,
  action: 'joined' | 'left'
) => ({
  title,
  description:
    action === 'joined' ? 'присоединился к звонку' : 'покинул звонок',
  type: MessageTypeEnum.success
});
