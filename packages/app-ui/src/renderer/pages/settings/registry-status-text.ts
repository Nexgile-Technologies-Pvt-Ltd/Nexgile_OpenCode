import type { TFunction } from 'i18next'
import type { CatalogRegistryStatus } from '@nexgile/shared/catalog/types'

/** The line under a registry in Settings > Directory: how many entries it gave, or why it gave none */
export function registryStatusText(registry: CatalogRegistryStatus, t: TFunction): string {
  // Live MCP registries (MCP-01) are searched in the MCP marketplace, not loaded whole
  if (registry.kind === 'live') return t('settings.directory.liveRegistry')
  if (registry.error) {
    return registry.fromCache
      ? t('settings.directory.registryCached', { error: registry.error })
      : t('settings.directory.registryError', { error: registry.error })
  }
  const entries = t('settings.directory.registryEntries', { count: registry.entryCount })
  if (!registry.skipped) return entries
  return `${entries} · ${t('settings.directory.registrySkipped', { count: registry.skipped.count, reasons: registry.skipped.reasons.join('; ') })}`
}
