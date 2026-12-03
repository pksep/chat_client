import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  Dictation,
  type DictationMode,
  type DictationPhase
} from '../services/dictation';
import {
  getChatSDK,
  getCurrentUserId,
  getHasWebsocketConnection
} from '../services/useChat';
import { getConfig } from '../services/useConfig';
import { showErrorNotification } from './useNotifications';

interface ComposerDictationOptions {
  context: () => readonly unknown[];
  onText: (text: string) => void;
  mode?: () => DictationMode;
  blockedReason?: () => string | undefined;
}

const OFFLINE_LABEL = 'Диктовка недоступна без связи с Чатом';

export function useComposerDictation(options: ComposerDictationOptions) {
  const phase = ref<DictationPhase>();
  const key = computed(() =>
    JSON.stringify([
      getConfig().CHAT_API_DOMAIN,
      getCurrentUserId(),
      ...options.context()
    ])
  );
  const blockedReason = computed(() => options.blockedReason?.());
  const busy = computed(() => !!phase.value && phase.value !== 'recording');
  const disabled = computed(
    () => !!blockedReason.value || !getHasWebsocketConnection() || busy.value
  );
  const label = computed(() => {
    if (blockedReason.value) return blockedReason.value;
    if (phase.value === 'recording') return 'Завершить диктовку';
    if (phase.value === 'starting') return 'Подключаю диктовку';
    if (busy.value) return 'Обрабатываю диктовку';
    if (!getHasWebsocketConnection()) return OFFLINE_LABEL;
    return 'Начать диктовку';
  });
  let dictation: Dictation | undefined;

  function cancel(): void {
    dictation?.cancel();
    dictation = undefined;
    phase.value = undefined;
  }

  function toggle(): void {
    if (disabled.value) return;
    if (dictation) {
      void dictation.finish();
      return;
    }

    const socket = getChatSDK()?.getDictationSocket();
    if (!socket) {
      showErrorNotification(`${OFFLINE_LABEL}.`);
      return;
    }

    const recordingKey = key.value;
    phase.value = 'starting';
    const recording = new Dictation(socket, options.mode?.() ?? 'quick', {
      phase: nextPhase => {
        phase.value = nextPhase;
      },
      complete: (text, error) => {
        if (dictation !== recording || key.value !== recordingKey) return;

        dictation = undefined;
        phase.value = undefined;
        if (text) options.onText(text);
        if (error) showErrorNotification(error);
      }
    });
    dictation = recording;
    void recording.start();
  }

  watch(getHasWebsocketConnection, connected => {
    if (
      !connected &&
      (phase.value === 'starting' || phase.value === 'recording')
    )
      dictation?.interrupt();
  });
  watch(key, cancel, { flush: 'sync' });
  watch(
    blockedReason,
    reason => {
      if (reason) cancel();
    },
    { flush: 'sync' }
  );
  onBeforeUnmount(cancel);

  return { phase, disabled, label, toggle };
}
