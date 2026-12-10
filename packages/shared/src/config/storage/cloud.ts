/**
 * Nexgile Cloud settings (HND-03, issue #435, step 2): the Cloud address typed in Settings → Account → Nexgile Cloud,
 * kept in config.json as `cloud.address`. It wins over `NEXGILE_CLOUD_URL`; `resolveCloudAddress` in
 * `../../cloud/config.ts` says which applies.
 *
 * Written the way storage/network-proxy.ts is; storage.ts re-exports the public names.
 */

import { parseCloudAddress } from '../../cloud/config.ts'
import { loadStoredConfig, saveConfig } from './config-file.ts'

export interface CloudSettings {
  /** The Cloud address typed in Settings, as its origin; absent: none typed (the environment's applies). */
  address?: string
}

/** The stored Nexgile Cloud settings (empty when none). */
export function getCloudSettings(): CloudSettings {
  const config = loadStoredConfig()
  const address = config?.cloud?.address
  return typeof address === 'string' && address.trim() ? { address: address.trim() } : {}
}

/**
 * Saves the Cloud address. An empty one removes it (the environment's applies again); a refused one throws with the
 * reason, so nothing unusable is kept.
 */
export function setCloudSettings(settings: CloudSettings): CloudSettings {
  const config = loadStoredConfig()
  if (!config) return {}
  const raw = settings.address?.trim()
  if (!raw) {
    if (config.cloud) {
      delete config.cloud.address
      if (Object.keys(config.cloud).length === 0) delete config.cloud
    }
    saveConfig(config)
    return {}
  }
  const parsed = parseCloudAddress(raw)
  if (!parsed.ok) throw new Error(parsed.message)
  config.cloud = { ...(config.cloud ?? {}), address: parsed.address }
  saveConfig(config)
  return { address: parsed.address }
}
