import {
  playNativeNotificationSound,
  shouldPlayNotificationSound
} from './useNotificationSoundPolicy';

let presenceAudioContext: AudioContext | null = null;

const getPresenceAudioContext = (): AudioContext | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  const AudioContextCtor =
    window.AudioContext ||
    ((window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext as typeof AudioContext | undefined);

  if (!AudioContextCtor) {
    return null;
  }

  if (!presenceAudioContext) {
    presenceAudioContext = new AudioContextCtor();
  }

  return presenceAudioContext;
};

const schedulePresenceTone = (
  audioContext: AudioContext,
  startAt: number,
  frequency: number,
  durationSeconds: number,
  gainValue: number
): number => {
  const oscillator = audioContext.createOscillator();
  const gainNode = audioContext.createGain();
  const endAt = startAt + durationSeconds;

  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, startAt);
  gainNode.gain.setValueAtTime(0.0001, startAt);
  gainNode.gain.linearRampToValueAtTime(gainValue, startAt + 0.015);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt);

  oscillator.connect(gainNode);
  gainNode.connect(audioContext.destination);
  oscillator.start(startAt);
  oscillator.stop(endAt + 0.02);

  return endAt;
};

const playPresenceTonePattern = async (
  type: 'joined' | 'left'
): Promise<boolean> => {
  const audioContext = getPresenceAudioContext();

  if (!audioContext) {
    return false;
  }

  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  let cursor = audioContext.currentTime + 0.01;

  if (type === 'joined') {
    cursor = schedulePresenceTone(audioContext, cursor, 740, 0.08, 0.162);
    schedulePresenceTone(audioContext, cursor + 0.04, 988, 0.11, 0.164);
    return true;
  }

  cursor = schedulePresenceTone(audioContext, cursor, 660, 0.1, 0.16);
  schedulePresenceTone(audioContext, cursor + 0.03, 523.25, 0.12, 0.158);
  return true;
};

export const playCallPresenceSound = async (
  type: 'joined' | 'left'
): Promise<void> => {
  if (!(await shouldPlayNotificationSound())) {
    return;
  }

  try {
    if (await playPresenceTonePattern(type)) return;
  } catch (error) {
    console.warn('Не удалось воспроизвести звук события звонка:', error);
  }
  await playNativeNotificationSound();
};
