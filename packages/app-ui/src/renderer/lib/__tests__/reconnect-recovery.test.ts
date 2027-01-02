import { describe, it, expect } from 'bun:test'
import { deletedMeanwhile, getSessionsToRefreshAfterStaleReconnect } from '../reconnect-recovery'
import type { SessionMeta } from '@/atoms/sessions'

function meta(overrides: Partial<SessionMeta> = {}): SessionMeta {
  return {
    id: overrides.id ?? 'session',
    workspaceId: overrides.workspaceId ?? 'workspace',
    isProcessing: overrides.isProcessing ?? false,
    ...overrides,
  }
}

describe('getSessionsToRefreshAfterStaleReconnect', () => {
  it('includes the active session and all processing sessions', () => {
    const metaMap = new Map<string, SessionMeta>([
      ['active', meta({ id: 'active' })],
      ['processing', meta({ id: 'processing', isProcessing: true })],
      ['other', meta({ id: 'other' })],
    ])

    expect(getSessionsToRefreshAfterStaleReconnect(metaMap, 'active')).toEqual([
      'active',
      'processing',
    ])
  })

  it('deduplicates the active session when it is already processing', () => {
    const metaMap = new Map<string, SessionMeta>([
      ['active', meta({ id: 'active', isProcessing: true })],
    ])

    expect(getSessionsToRefreshAfterStaleReconnect(metaMap, 'active')).toEqual(['active'])
  })
})

describe('deletedMeanwhile', () => {
  const ask = (found: Record<string, unknown>) => async (id: string) => {
    if (!(id in found)) throw new Error('Connection closed')
    return found[id]
  }

  it('names the chats that the server does not know, and none that it has or did not answer about', async () => {
    expect(await deletedMeanwhile(['gone', 'there', 'unknown'], 3, ask({ gone: null, there: { id: 'there' } }))).toEqual(['gone'])
  })

  it('believes no list without a single chat', async () => {
    expect(await deletedMeanwhile(['gone'], 0, ask({ gone: null }))).toEqual([])
  })

  it('asks for many of them a few at a time', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `s${i}`)
    let [open, most] = [0, 0]
    const gone = await deletedMeanwhile(ids, 1, async () => {
      open += 1
      most = Math.max(most, open)
      await Promise.resolve()
      open -= 1
      return null
    })
    expect([gone, most]).toEqual([ids, 20])
  })
})
