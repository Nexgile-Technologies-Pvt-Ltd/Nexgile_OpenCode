/**
 * The engine's side of `org-ai-settings.ts` (WEB-17 step 4): the shared storage and credential manager as the
 * runner's {@link OrgConnectionStore}, and the setup helpers a shared connection is built with. index.ts loads it with
 * the engine (step 7), so `CONFIG_DIR` is the runner's.
 */
import { resolveCatalogProviderSetup } from '@nexgile/server-core/domain'
import {
  defaultMidStreamBehavior,
  getDefaultLlmConnection,
  getDefaultModelsForConnection,
  getLlmConnections,
  removeManagedLlmConnection,
  setDefaultLlmConnection,
  upsertManagedLlmConnection,
} from '@nexgile/shared/config'
import { getCredentialManager } from '@nexgile/shared/credentials'
import type { OrgConnectionEngine, OrgConnectionStore } from './org-ai-settings.ts'

export function engineOrgConnectionStore(): OrgConnectionStore {
  return {
    list: () => getLlmConnections(),
    upsert: connection => upsertManagedLlmConnection(connection),
    remove: slug => removeManagedLlmConnection(slug),
    getKey: slug => getCredentialManager().getLlmApiKey(slug),
    setKey: (slug, key) => getCredentialManager().setLlmApiKey(slug, key),
    getDefault: () => getDefaultLlmConnection(),
    setDefault: slug => setDefaultLlmConnection(slug),
  }
}

export function engineOrgConnectionSetup(): OrgConnectionEngine {
  return {
    catalogSetup: input => {
      const resolved = resolveCatalogProviderSetup(input, { isNewConnection: true })
      if (!resolved) return null
      return resolved.ok ? { ok: true, updates: resolved.updates } : { ok: false, error: resolved.error }
    },
    defaultModels: (providerType, piAuthProvider) => getDefaultModelsForConnection(providerType, piAuthProvider),
    midStreamBehavior: providerType => defaultMidStreamBehavior(providerType),
  }
}
