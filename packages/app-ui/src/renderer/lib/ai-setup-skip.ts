/**
 * "Skip for now" on the setup of a cloud workspace without an AI connection, and an editor's or viewer's
 * "Continue to the workspace": the setup opens the first time, not at each reload and each link into the workspace.
 * The message box goes on saying that a connection is missing. Kept in this browser, for each workspace.
 *
 * And who opens a cloud workspace while its connection breaks for a moment is not asked for a provider: nobody said that
 * one is missing. The question is asked again, and without an answer the workspace opens.
 */
import type { ProviderHostKind } from '@config/provider-availability'
import type { SetupNeeds } from '../../shared/types'
import * as storage from './local-storage'

/** How long to wait before a cloud workspace that did not answer is asked again, each time. */
export const ASK_AGAIN_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000]
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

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

/** What is missing for the first start; null when a cloud workspace does not say it. The desktop app asks itself, once. */
export async function askSetupNeeds(
  ask: () => Promise<SetupNeeds>,
  providerHost: ProviderHostKind,
  wait: (ms: number) => Promise<void> = pause,
): Promise<SetupNeeds | null> {
  if (providerHost !== 'cloud') return ask()
  for (const ms of [...ASK_AGAIN_MS, null]) {
    try {
      return await ask()
    } catch (error) {
      console.warn('The workspace did not say whether it has an AI connection:', error)
      if (ms !== null) await wait(ms)
    }
  }
  return null
}
