/**
 * FND-04 (#425): the protocol lives in `@nexgile/protocol`; `@nexgile/shared/protocol` re-exports it,
 * so the imports of the old path keep working, with the same values (not copies).
 */
import { describe, expect, it } from 'bun:test'
import * as fromShared from '@nexgile/shared/protocol'
import * as fromProtocol from '@nexgile/protocol'
import { generateMessageId as sharedGenerateMessageId, RPC_CHANNELS as SHARED_RPC_CHANNELS } from '@nexgile/shared/protocol'
import { generateMessageId, RPC_CHANNELS } from '@nexgile/protocol'

describe('@nexgile/shared/protocol (FND-04)', () => {
  it('gives the same generateMessageId and RPC_CHANNELS as @nexgile/protocol', () => {
    expect(sharedGenerateMessageId).toBe(generateMessageId)
    expect(SHARED_RPC_CHANNELS).toBe(RPC_CHANNELS)
    expect(typeof generateMessageId()).toBe('string')
    expect(RPC_CHANNELS.sessions.EVENT).toBe('session:event')
  })

  it('re-exports every value @nexgile/protocol exports, and nothing else', () => {
    expect(Object.keys(fromShared).sort()).toEqual(Object.keys(fromProtocol).sort())
    for (const name of Object.keys(fromProtocol)) {
      expect({ name, same: (fromShared as Record<string, unknown>)[name] === (fromProtocol as Record<string, unknown>)[name] }).toEqual({ name, same: true })
    }
  })
})
