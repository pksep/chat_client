import { openUrl } from '@tauri-apps/plugin-opener';
import { isTauriRuntime } from './useTauriNotifications';
import { showErrorNotification } from '../composables/useNotifications';

export async function openErpCard(event: MouseEvent): Promise<void> {
  const link = event.target instanceof Element
    ? event.target.closest<HTMLAnchorElement>('a[href]')
    : null;

  if (!link || link.textContent?.trim() !== 'Открыть в СЭП' || !isTauriRuntime()) return;

  const url = new URL(link.href);

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;

  event.preventDefault();
  event.stopPropagation();

  try {
    await openUrl(url.href);
  } catch {
    showErrorNotification('Не удалось открыть карточку в браузере. Скопируйте ссылку и откройте её вручную.');
  }
}
