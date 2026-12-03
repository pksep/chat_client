export const chatAssistantId = 'generalAgent';

export function chatAssistantStreamUrl(baseUrl: string): string {
  return (
    baseUrl.replace(/\/+$/, '') + '/api/agents/' + chatAssistantId + '/stream'
  );
}
