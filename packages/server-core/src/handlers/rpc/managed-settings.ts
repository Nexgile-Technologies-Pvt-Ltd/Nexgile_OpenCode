/**
 * Managed settings (issue #79): the policies an organization set on this
 * computer (MDM on macOS, Group Policy on Windows, a policy file on Linux).
 * Settings > Enterprise shows them; the pickers they restrict read them to
 * lock or filter their choices. The values are enforced in the main process
 * whatever the renderer shows.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { pushTyped, type RequestContext, type RpcServer } from '@nexgile/server-core/transport'
import {
  getManagedSettingsState,
  managedStateFor,
  onManagedSettingsChanged,
  refreshManagedSettings,
  type ManagedSettingsState,
} from '@nexgile/shared/managed-settings'
import { fromPerson } from '../../sessions/session-manager/turn-persons'
import type { HandlerDeps } from '../handler-deps'
import { personBehind } from '../message-author'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.managedSettings.GET,
  RPC_CHANNELS.managedSettings.REFRESH,
] as const

/** How often the policies are read again while the app runs (MDM and Group Policy can change them at any time). */
export const MANAGED_SETTINGS_REFRESH_MS = 15 * 60 * 1000

let refreshTimer: ReturnType<typeof setInterval> | null = null

export function registerManagedSettingsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  const state = getManagedSettingsState()
  if (state.active) {
    log?.info(`MANAGED_SETTINGS: ${Object.entries(state.origins).map(([key, origin]) => `${key} (${origin})`).join(', ')}`)
  }
  for (const problem of state.problems) {
    log?.warn(`MANAGED_SETTINGS: ${problem.location}${problem.key ? ` ${problem.key}` : ''}: ${problem.message}`)
  }

  onManagedSettingsChanged((next) => {
    log?.info(`MANAGED_SETTINGS: changed (${Object.keys(next.origins).join(', ') || 'none'})`)
    pushTyped(server, RPC_CHANNELS.managedSettings.CHANGED, { to: 'all' }, next)
  })

  // CTL-6: with the sets of rules that hold for whoever looks
  const forWhom = (state: ManagedSettingsState, { principal }: RequestContext) => managedStateFor(state, fromPerson(personBehind(principal)))
  server.handle(RPC_CHANNELS.managedSettings.GET, async (ctx): Promise<ManagedSettingsState> => forWhom(getManagedSettingsState(), ctx))

  server.handle(RPC_CHANNELS.managedSettings.REFRESH, async (ctx): Promise<ManagedSettingsState> => forWhom(refreshManagedSettings(), ctx))

  if (!refreshTimer) {
    refreshTimer = setInterval(() => {
      try {
        refreshManagedSettings()
      } catch (error) {
        log?.warn(`MANAGED_SETTINGS: refresh failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }, MANAGED_SETTINGS_REFRESH_MS)
    refreshTimer.unref?.()
  }
}
