/**
 * "Skip for now" on the setup of a cloud workspace without an AI connection, and an editor's or viewer's
 * "Continue to the workspace": the setup opens the first time, not at each reload and each link into the workspace.
 * The message box goes on saying that a connection is missing. Kept in this browser, for each workspace.
 */
import type { ProviderHostKind } from '@config/provider-availability'
import * as storage from './local-storage'

export function rememberAiSetupSkipped(workspaceId: string): void {
  storage.set(storage.KEYS.aiSetupSkipped, true, workspaceId)
}

/** What the app opens on: the workspace itself, or the setup. */
export function stateAtStart(input: {
  isFullyConfigured: boolean
  providerHost: ProviderHostKind
  workspaceId: string | null
}): 'ready' | 'onboarding' {
  if (input.isFullyConfigured) return 'ready'
  if (input.providerHost !== 'cloud' || !input.workspaceId) return 'onboarding'
  return storage.get(storage.KEYS.aiSetupSkipped, false, input.workspaceId) ? 'ready' : 'onboarding'
}
