import type { LlmConnection } from '@nexgile/shared/config'

/**
 * What a connection to a custom address is called in the list: the format it speaks, in the words of the form that
 * made it, or the product it is known to be.
 */
export function compatibleLabel(connection: Pick<LlmConnection, 'baseUrl' | 'customEndpoint'>, t: (key: string) => string): string {
  if (connection.baseUrl?.toLowerCase().includes('manifest.build')) return 'Manifest'
  return connection.customEndpoint?.api === 'anthropic-messages'
    ? t('apiSetup.format.anthropicCompatible')
    : t('apiSetup.format.openaiCompatible')
}
