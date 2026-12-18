import { authedUser } from './useAuth';
import { isTauri } from '@tauri-apps/api/core';
import { getConfig } from '../services/useConfig';
import {
  loadInquiry,
  refreshManagerInquiries,
  managerRequest,
  type ManagerInquiry
} from './useManagerInquiries';
import type {
  ErpContactCandidate,
  PendingErpContact
} from './interfaces/erp-contact';

const pending = new Map<string, PendingErpContact>();

/** Освобождает связь с закрытой вкладкой, не отменяя принятую сервером операцию. */
function forget(requestId: string): void {
  const entry = pending.get(requestId);
  if (entry) clearInterval(entry.cleanup);
  pending.delete(requestId);
}

/** Принимает результат только от открытой нами вкладки своей ЕРП. */
async function receiveContact(event: MessageEvent): Promise<void> {
  const message = event.data;
  if (
    !message ||
    typeof message !== 'object' ||
    typeof message.requestId !== 'string'
  )
    return;
  const entry = pending.get(message.requestId);
  if (!entry || event.origin !== entry.origin || event.source !== entry.popup)
    return;
  if (authedUser.value?.id !== entry.actorId) {
    forget(message.requestId);
    return;
  }
  if (message.type === 'sep:manager-contact:ready') {
    entry.popup.postMessage(
      {
        type: 'sep:manager-contact:open',
        requestId: message.requestId,
        contactId: entry.contactId,
        draft: {
          name: entry.inquiry.contacts.name || entry.inquiry.name,
          phone: entry.phone,
          email: entry.inquiry.contacts.email || ''
        }
      },
      entry.origin
    );
    return;
  }
  if (
    message.type !== 'sep:manager-contact:saved' ||
    entry.saving ||
    !Number.isSafeInteger(message.contactId) ||
    message.contactId <= 0
  )
    return;
  // Идентификатор существующего контакта нельзя подменить ответом вкладки.
  if (entry.contactId && entry.contactId !== message.contactId) return;
  entry.saving = true;
  try {
    // Каждое сохранение обновляет реквизиты, даже если контакт уже связан.
    const accepted = await managerRequest<{ id: string }>(
      `inquiries/${entry.inquiry.id}/erp/sync`,
      {
        operationId: message.requestId,
        contactId: message.contactId
      }
    );
    for (let attempt = 0; attempt < 20; attempt++) {
      if (authedUser.value?.id !== entry.actorId)
        throw new Error('Сеанс чата изменился');
      const detail = await loadInquiry(entry.inquiry.id);
      if (authedUser.value?.id !== entry.actorId)
        throw new Error('Сеанс чата изменился');
      const operation = detail.erpOperations.find(
        item => item.id === accepted.id
      );
      if (
        operation?.state === 'completed' &&
        Number(detail.inquiry.erp_contact_id) === message.contactId
      )
        break;
      if (operation && ['failed', 'conflict'].includes(operation.state))
        throw new Error(
          'Контакт сохранён. Связь с обращением требует повторной синхронизации в чате.'
        );
      if (attempt === 19)
        throw new Error(
          'Контакт сохранён. Синхронизация обращения ещё выполняется.'
        );
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    // Другие диалоги того же контакта тоже получают обновлённые реквизиты.
    await refreshManagerInquiries();
    if (authedUser.value?.id !== entry.actorId) return;
    entry.popup.postMessage(
      { type: 'sep:manager-contact:linked', requestId: message.requestId },
      entry.origin
    );
  } catch (error) {
    if (authedUser.value?.id !== entry.actorId) return;
    entry.popup.postMessage(
      {
        type: 'sep:manager-contact:link-error',
        requestId: message.requestId,
        message:
          error instanceof Error
            ? error.message
            : 'Не удалось связать контакт с обращением'
      },
      entry.origin
    );
  } finally {
    forget(message.requestId);
  }
}

window.addEventListener('message', event => {
  void receiveContact(event);
});

function contactPage(): URL {
  const base = getConfig().CHAT_ERP_URL;
  if (!base) throw new Error('Адрес СЭП не настроен');
  const url = new URL('contactbase', `${base.replace(/\/+$/, '')}/`);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('Некорректный адрес СЭП');
  return url;
}

async function openHandoff(
  url: URL,
  path: string,
  phone: string,
  popup: Window | null,
  contactId?: number
) {
  const { token } = await managerRequest<{ token: string }>(path, {
    contactId,
    phone
  });
  if (!/^[0-9a-f-]{36}$/i.test(token))
    throw new Error('Не удалось получить ссылку на форму СЭП');
  url.hash = new URLSearchParams({ managerHandoff: token }).toString();
  if (popup) {
    popup.location.replace(url.href);
  } else {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url.href);
  }
}

export async function openErpPhone(phone: string) {
  const url = contactPage();
  const desktop = isTauri();
  const popup = desktop ? null : window.open('about:blank', '_blank');
  if (!desktop && !popup)
    throw new Error('Разрешите открытие вкладки СЭП в браузере');
  try {
    await openHandoff(url, 'erp/handoff', phone, popup);
  } catch (error) {
    popup?.close();
    throw error;
  }
}

/** Открывает обычную ЕРП; создание происходит только после сохранения её формы. */
export async function openErpContact(
  inquiry: ManagerInquiry,
  selectedContactId?: number,
  callPhone?: string
): Promise<ErpContactCandidate[]> {
  const url = contactPage();
  const actorId = authedUser.value?.id;
  if (!actorId) throw new Error('Пользователь не авторизован');
  const desktop = isTauri();
  // Web сохраняет связь с исходной вкладкой после асинхронного поиска.
  const popup = desktop ? null : window.open('about:blank', '_blank');
  if (!desktop && !popup)
    throw new Error('Разрешите открытие вкладки СЭП в браузере');
  const phone = callPhone?.trim() || inquiry.contacts.phone || '';
  try {
    let contactId =
      selectedContactId || Number(inquiry.erp_contact_id) || undefined;
    if (!contactId) {
      const candidates = await managerRequest<ErpContactCandidate[]>(
        `inquiries/${inquiry.id}/erp/candidates`
      );
      if (candidates.length > 1 || candidates.some(item => item.ban)) {
        popup?.close();
        return candidates;
      }
      contactId = candidates[0]?.id;
    }
    if (authedUser.value?.id !== actorId)
      throw new Error('Сеанс чата изменился');
    if (!popup) {
      await openHandoff(
        url,
        `inquiries/${inquiry.id}/erp/handoff`,
        phone,
        null,
        contactId
      );
      return [];
    }
    const requestId = crypto.randomUUID();
    url.searchParams.set('managerContact', requestId);
    url.searchParams.set('managerOrigin', window.location.origin);
    const cleanup = setInterval(() => {
      if (popup.closed || authedUser.value?.id !== actorId) forget(requestId);
    }, 2000);
    pending.set(requestId, {
      popup,
      origin: url.origin,
      actorId,
      inquiry,
      phone,
      contactId,
      saving: false,
      cleanup
    });
    // Контактные данные передаются только через проверенный postMessage, не в URL.
    popup.location.replace(url.href);
    return [];
  } catch (error) {
    popup?.close();
    throw error;
  }
}
