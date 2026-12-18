import { MediaTypeType, Reaction } from '@pksep/zod-shared-chat';
import { IMedia, IMessage, IUser } from 'src/components/interfaces/interfaces';
import type { ParsedCallMessage } from '../../../utils/parseCallMessage';
import type { MessageLinkPreview } from '../../../utils/message-links';

export interface MessageMediaItem {
  id: string;
  type: MediaTypeType;
  path: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
}

export interface IMessageBubbleProps {
  message: string;
  author?: string;
  time?: string;
  loader?: boolean;
  isRead?: boolean;
  isPin?: boolean;
  isEdit?: boolean;
  isMeSender?: boolean;
  isDialog?: boolean;
  isMobile?: boolean;
  parsedCallMessage?: ParsedCallMessage | null;
  sender?: string;
  senderUser?: IUser;
  senderRole?: string;
  avatar?: string;
  media?: IMedia[];
  file?: MessageMediaItem[];
  dataTestid?: string;
  topicId?: string;
  messageId?: string;
  messageStatus?: string;
  messageEx?: unknown;
  linkPreview?: MessageLinkPreview;
  authUserId?: string;
  replyMessage?:
    | IMessage
    | {
        authorLabel: string;
        text: string;
        forwardLabel?: string;
        media?: never;
        senderUser?: never;
      };
  prepareMedia?: (file: IMedia) => Promise<boolean>;
  forwardUser?: IUser;
  reactions?: Reaction[];
  isSelectionMode?: boolean;
  isSelected?: boolean;
  selectionTestId?: string;
  continuesWithNext?: boolean;
  continuesFromPrevious?: boolean;
  pinListMode?: boolean;
  animationsPaused?: boolean;
}

export interface IMessageContextMenu extends IMessageBubbleProps {
  contextMediaId?: string | null;
  previewRecording?: { download: () => void };
  isOpen: any;
  position: any;
}

export interface IMessageStatusIconsProps {
  isRead?: boolean;
  messageStatus?: string;
  isMeSender?: boolean;
  dataTestid?: string;
}

export interface IForwardModalProps {
  open?: boolean;
  dataTestid?: string;
}
