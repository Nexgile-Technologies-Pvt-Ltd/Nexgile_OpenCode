import { describe, expect, it } from 'bun:test'
import { releaseBrowserOwnershipOnForcedStop } from '@nexgile/server-core/domain'

describe('releaseBrowserOwnershipOnForcedStop', () => {
  it('clears visuals and unbinds session ownership', async () => {
    const calls: string[] = []

    const browserPaneManager = {
      clearVisualsForSession: async (sessionId: string) => {
        calls.push(`clear:${sessionId}`)
      },
      unbindAllForSession: (sessionId: string) => {
        calls.push(`unbind:${sessionId}`)
      },
    }

    await releaseBrowserOwnershipOnForcedStop(browserPaneManager, 'session-1')

    expect(calls).toEqual(['clear:session-1', 'unbind:session-1'])
  })

  it('never throws: the end of the turn comes after it, also where no desktop app is connected', async () => {
    const refused = new Error('BROWSER_NO_CAPABLE_CLIENT')
    const told: unknown[] = []
    const calls: string[] = []
    const remote = { clearVisualsForSession: async () => { throw refused }, unbindAllForSession: (sessionId: string) => { calls.push(sessionId) } }
    await releaseBrowserOwnershipOnForcedStop(() => remote, 'session-4', error => { told.push(error) })
    expect(calls).toEqual(['session-4'])
    await releaseBrowserOwnershipOnForcedStop(() => { throw refused }, 'session-5', error => { told.push(error) })
    await releaseBrowserOwnershipOnForcedStop({ ...remote, unbindAllForSession: () => { throw refused } }, 'session-6', error => { told.push(error) })
    expect(told).toEqual([refused, refused, refused, refused])
    await expect(releaseBrowserOwnershipOnForcedStop(remote, 'session-7')).resolves.toBeUndefined()
  })

  it('is a safe no-op when browser manager is missing', async () => {
    await expect(releaseBrowserOwnershipOnForcedStop(null, 'session-2')).resolves.toBeUndefined()
    await expect(releaseBrowserOwnershipOnForcedStop(undefined, 'session-3')).resolves.toBeUndefined()
  })
})
