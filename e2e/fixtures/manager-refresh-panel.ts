import { createApp, h } from 'vue';
import ClientsPanel from '../../src/components/Clients/ClientsPanel.vue';
import { useManagerInboxSubscription } from '../../src/composables/useManagerInquiries';
import '../../src/assets/chat-container.css';

export function mountPanel(mobile: boolean): void {
  document.querySelector('#app')?.classList.add('chat-container');
  createApp({
    setup() {
      useManagerInboxSubscription();
      return () => h(ClientsPanel, { isMobile: mobile });
    }
  }).mount('#app');
}
