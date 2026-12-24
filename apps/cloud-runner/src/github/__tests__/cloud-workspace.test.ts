/** The pushes after a change of the workspace's repositories, and of their trust (RUN-03 step 9, #1211). */
import { describe, expect, it } from 'bun:test'
import type { RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { pushCloudWorkspaceStatus, registerCloudWorkspaceHandlers } from '../cloud-workspace.ts'

describe('the status of the repositories', () => {
  it('goes to every page, with word that a folder may be trusted now or no longer', () => {
    const pushed: unknown[][] = []
    const server = { handle() {}, push: (channel: string, target: unknown, ...args: unknown[]) => { pushed.push([channel, target, ...args]) } }
    registerCloudWorkspaceHandlers(server as unknown as RpcServer)
    const status = { repositories: [], tokenExpiresAt: null }
    pushCloudWorkspaceStatus(status)
    expect(pushed).toEqual([
      [RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED, { to: 'all' }, status],
      [RPC_CHANNELS.trust.CHANGED, { to: 'all' }],
    ])
  })
})
