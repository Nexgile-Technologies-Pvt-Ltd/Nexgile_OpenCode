/**
 * Settings → Account: optional Nexgile account sign-in, used for licensing only (#82).
 * Model access is not involved: it keeps using the providers under Settings → AI.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { NexgileAccountStatus, NexgileSignInResult } from '@nexgile/shared/account/types'
import type { HandlerDeps } from '../handler-deps'
import { nexgileAccount } from '../../account'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.account.GET_STATUS,
  RPC_CHANNELS.account.START_SIGN_IN,
  RPC_CHANNELS.account.CANCEL_SIGN_IN,
  RPC_CHANNELS.account.SIGN_OUT,
  RPC_CHANNELS.account.CHECK_LICENSE,
] as const

export function registerAccountHandlers(server: RpcServer, deps: HandlerDeps): void {
  const account = nexgileAccount()
  // Load the saved sign-in (for telemetry and audit identity) and check the license now and every 12 hours
  account.startBackgroundChecks()

  server.handle(RPC_CHANNELS.account.GET_STATUS, async (): Promise<NexgileAccountStatus> => account.getStatus())

  server.handle(RPC_CHANNELS.account.START_SIGN_IN, async (): Promise<NexgileSignInResult> => {
    const result = await account.startSignIn()
    if (!result.ok && result.error) deps.platform.logger.warn(`[account] Sign-in failed: ${result.error}`)
    return result
  })

  server.handle(RPC_CHANNELS.account.CANCEL_SIGN_IN, async (): Promise<NexgileAccountStatus> => account.cancelSignIn())

  server.handle(RPC_CHANNELS.account.SIGN_OUT, async (): Promise<NexgileAccountStatus> => account.signOut())

  server.handle(RPC_CHANNELS.account.CHECK_LICENSE, async (): Promise<NexgileAccountStatus> => account.refresh())
}
