import type { LlmConnection } from '@nexgile/shared/config'
import type { WorkspaceSettings } from '../../../shared/types'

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

/**
 * What kind of connection one is, under its name in a list to choose from (the default connection, a workspace's
 * override). Never `pi_compat`, the name of our own machinery for a custom address.
 */
export function connectionKindLabel(
  connection: Pick<LlmConnection, 'providerType' | 'baseUrl' | 'customEndpoint'>,
  t: (key: string) => string,
): string {
  if (connection.providerType === 'anthropic') return 'Anthropic API'
  if (connection.providerType === 'pi') return 'Nexgile Code Backend'
  if (connection.providerType === 'pi_compat') return compatibleLabel(connection, t)
  return connection.providerType || 'Unknown'
}

/**
 * A workspace's overrides as the page shows them. Deleting a connection takes the override that names it, and that
 * override's model, out of the workspace's settings (`deleteLlmConnection`), but the page read them before: an
 * override whose connection is no longer in the list counts as none, so the card says "Using defaults" and not the
 * deleted connection's slug. With no connections listed yet (still loading) nothing is taken away.
 */
export function shownWorkspaceOverrides<S extends Pick<WorkspaceSettings, 'defaultLlmConnection' | 'model'>>(
  settings: S | null,
  connections: ReadonlyArray<Pick<LlmConnection, 'slug'>>,
): S | null {
  const slug = settings?.defaultLlmConnection
  if (!settings || !slug || connections.length === 0 || connections.some(c => c.slug === slug)) return settings
  return { ...settings, defaultLlmConnection: undefined, model: undefined }
}
