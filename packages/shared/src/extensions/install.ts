/**
 * Installing from the extension registry (#67): looks the extension up, downloads its .vsix and
 * installs it, under the organization's policy.
 */

import { DEFAULT_REGISTRY_URL, downloadVsix, getRegistryExtension, type Fetch } from './registry.ts'
import { getExtensionsDir, installVsix, loadIndex, type InstalledExtension } from './storage.ts'
import type { ExtensionPolicy } from './policy.ts'

/** The registry in use: the policy's, else the user's choice, else Open VSX. */
export function effectiveRegistryUrl(policy: Pick<ExtensionPolicy, 'registryUrl'>, dir: string = getExtensionsDir()): string {
  return policy.registryUrl ?? loadIndex(dir).registryUrl ?? DEFAULT_REGISTRY_URL
}

export interface RegistryInstallOptions {
  policy: ExtensionPolicy
  version?: string
  dir?: string
  fetch?: Fetch
}

export async function installFromRegistry(id: string, options: RegistryInstallOptions): Promise<InstalledExtension> {
  const { policy } = options
  const dir = options.dir ?? getExtensionsDir()
  if (policy.installDisabled) throw new Error('Your organization has turned off installing extensions')
  const registryUrl = effectiveRegistryUrl(policy, dir)
  const found = await getRegistryExtension(registryUrl, id, { ...(options.version ? { version: options.version } : {}), ...(options.fetch ? { fetch: options.fetch } : {}) })
  if (!found) throw new Error(`${id} was not found in ${registryUrl}`)
  if (!found.downloadUrl) throw new Error(`${registryUrl} has no download for ${id}`)
  const bytes = await downloadVsix(found.downloadUrl, { registryUrl, ...(options.fetch ? { fetch: options.fetch } : {}) })
  // Check the package is the extension that was asked for before anything is written
  const installed = installVsix(bytes, { source: 'registry', registryUrl, policy, dir, expectedId: id })
  return installed
}
