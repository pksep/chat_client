import { isTauri } from '@tauri-apps/api/core';
import { ConnectionState, Track } from 'livekit-client';
import type { LocalTrackPublication, Room } from 'livekit-client';

export const isLinuxTauriLiveKit = () =>
  isTauri() &&
  typeof navigator !== 'undefined' &&
  /Linux/i.test(navigator.userAgent);

export const linuxTauriLiveKitRoomOptions = { singlePeerConnection: false };
export const linuxTauriLiveKitRtcConfig = {
  bundlePolicy: 'max-bundle'
} as const;

const pendingAudioNegotiations = new WeakSet<LocalTrackPublication>();

export const negotiateLinuxTauriAudio = async (
  room: Room,
  publication: LocalTrackPublication,
  isCurrentRoom: () => boolean
): Promise<void> => {
  const track = publication.track;
  const engine = room.engine;
  const publisher = engine.pcManager?.publisher;
  if (
    !track ||
    track.kind !== Track.Kind.Audio ||
    !publisher ||
    pendingAudioNegotiations.has(publication)
  ) {
    return;
  }

  const isActive = () =>
    isCurrentRoom() &&
    room.state === ConnectionState.Connected &&
    room.engine === engine &&
    engine.pcManager?.publisher === publisher &&
    publication.track === track &&
    !publication.isMuted &&
    track.mediaStreamTrack.readyState === 'live';

  pendingAudioNegotiations.add(publication);
  try {
    // GStreamer добавляет SSRC в SDP после начала отправки первых RTP-пакетов.
    for (let attempt = 0; attempt < 20 && isActive(); attempt += 1) {
      const report = await track.getRTCStatsReport();
      if (!isActive()) return;

      let ssrc: number | undefined;
      report?.forEach(stat => {
        if (stat.type === 'outbound-rtp' && stat.packetsSent > 0) {
          ssrc = stat.ssrc;
        }
      });
      if (ssrc !== undefined) {
        const sdp = publisher.getLocalDescription()?.sdp;
        if (sdp && !sdp.includes(`a=ssrc:${ssrc} `)) {
          await engine.negotiate();
        }
        return;
      }

      await new Promise(resolve => setTimeout(resolve, 100));
    }
  } finally {
    pendingAudioNegotiations.delete(publication);
  }
};
