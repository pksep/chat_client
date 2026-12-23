import { computed } from 'vue';
import { getAuthUser } from './useAuth';
import { getUserById } from './useUsers';
import {
  groupCallRosters,
  isCalling,
  isIncoming,
  open,
  remoteParticipants,
  roomId,
  type GroupCallParticipant
} from '../services/useCallState';

export const activeCallRoster = computed<GroupCallParticipant[]>(previous => {
  const room = roomId.value;
  if (!open.value || !room || isIncoming.value || isCalling.value) return [];

  const serverRoster = groupCallRosters.value[room]?.participants ?? [];
  const profiles = new Map(serverRoster.map(profile => [profile.id, profile]));
  const connected = new Map<string, GroupCallParticipant>();
  const self = getAuthUser();
  if (self) {
    connected.set(self.id, {
      id: self.id,
      initials: self.initials || self.nickname || 'Вы',
      avatarUrl: self.avatarUrl ?? profiles.get(self.id)?.avatarUrl
    });
  }
  for (const participant of remoteParticipants.value) {
    const id = participant.identity;
    if (connected.has(id)) continue;
    const profile = profiles.get(id);
    const user = getUserById(id);
    connected.set(id, {
      id,
      initials: profile?.initials || user?.initials || participant.name,
      avatarUrl: profile?.avatarUrl ?? user?.avatarUrl
    });
  }

  const ordered: GroupCallParticipant[] = [];
  for (const { id } of serverRoster) {
    const participant = connected.get(id);
    if (!participant) continue;
    ordered.push(participant);
    connected.delete(id);
  }
  const participants = [...ordered, ...connected.values()];
  if (
    previous?.length === participants.length &&
    participants.every((participant, index) => {
      const before = previous[index];
      return (
        participant.id === before.id &&
        participant.initials === before.initials &&
        participant.avatarUrl === before.avatarUrl
      );
    })
  )
    return previous;
  return participants;
});
