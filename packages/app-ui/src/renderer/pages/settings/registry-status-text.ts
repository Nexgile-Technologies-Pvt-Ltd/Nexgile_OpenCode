import type { TFunction } from 'i18next'
import type { CatalogRegistryStatus } from '@nexgile/shared/catalog/types'
import { REFUSED_HOST_KEYS, type RefusedHost } from '@/components/sources/source-hosts'

/**
 * The line under a registry in Settings > Directory: how many entries it gave, or why it gave none. `refused` are the
 * registry's hosts that the workspace's network rules refuse (the cloud): then the line says who can allow them, not
 * what the proxy answered.
 */
export function registryStatusText(registry: CatalogRegistryStatus, t: TFunction, refused: readonly RefusedHost[] = []): string {
  // Live MCP registries (MCP-01) are searched in the MCP marketplace, not loaded whole
  if (registry.kind === 'live') return t('settings.directory.liveRegistry')
  if (registry.error) {
    if (refused.length > 0) {
      const whoCanAllow = refused.map(({ name, why }) => t(REFUSED_HOST_KEYS[why], { host: name })).join(' ')
      return registry.fromCache
        ? t('settings.directory.registryCached', { error: whoCanAllow })
        : `${t('cloud.sources.registryRefused', { names: registry.name })} ${whoCanAllow}`
    }
    return registry.fromCache
      ? t('settings.directory.registryCached', { error: registry.error })
      : t('settings.directory.registryError', { error: registry.error })
  }
  const entries = t('settings.directory.registryEntries', { count: registry.entryCount })
  if (!registry.skipped) return entries
  return `${entries} · ${t('settings.directory.registrySkipped', { count: registry.skipped.count, reasons: registry.skipped.reasons.join('; ') })}`
}
