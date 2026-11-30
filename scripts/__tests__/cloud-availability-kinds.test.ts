/**
 * RUN-10: the cloud table's `kind` of each channel matches how the screens use it in
 * `packages/app-ui/src/transport/channel-map.ts`: `listener(...)` is a push, `invoke(...)` is a call.
 */
import { describe, expect, it } from 'bun:test'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { PLATFORM_SERVICES } from '@nexgile/platform-client/internal'
import { getAllChannelValues } from '../../packages/shared/src/protocol/channels.ts'
import { CLOUD_CHANNELS, cloudChannel } from '../../packages/shared/src/protocol/cloud-availability.ts'

const FIX = 'Add it to CLOUD_CHANNELS in packages/shared/src/protocol/cloud-availability.ts'
const uses = Object.values(CHANNEL_MAP) as Array<{ type: 'invoke' | 'listener'; channel: string }>
const known = new Set(getAllChannelValues())

describe('cloud table kinds against channel-map.ts', () => {
  it('marks every channel the screens listen to as a push', () => {
    const wrong = uses.filter(u => u.type === 'listener' && known.has(u.channel)).flatMap(({ channel }) => {
      const entry = cloudChannel(channel)
      if (!entry) return [`${channel}: no cloud entry. ${FIX}`]
      return entry.kind === 'push' ? [] : [`${channel}: listener(...) in channel-map.ts, so kind must be 'push'`]
    })
    expect(wrong).toEqual([])
  })

  it('marks every channel the screens call as an invoke', () => {
    const wrong = uses.filter(u => u.type === 'invoke').flatMap(({ channel }) => {
      const entry = cloudChannel(channel)
      if (!entry) return [`${channel}: no cloud entry. ${FIX}`]
      return entry.kind === 'invoke' ? [] : [`${channel}: invoke(...) in channel-map.ts, so kind must be 'invoke'`]
    })
    expect(wrong).toEqual([])
  })

  it('has an entry for every channel of RPC_CHANNELS', () => {
    expect([...known].filter(channel => !cloudChannel(channel)).map(channel => `${channel}: no cloud entry. ${FIX}`)).toEqual([])
  })

  it('knows the one listener that is no channel', () => {
    // The transport's own reconnect event (channel-map.ts `onReconnected`) never crosses the wire.
    expect(uses.filter(u => !known.has(u.channel)).map(u => u.channel)).toEqual(['__transport:reconnected'])
  })
})

// These two read other packages, so they live here rather than in packages/shared (whose typecheck
// would otherwise take in app-ui and platform-client).
describe('cloud table against the platform services and the screens', () => {
  it('lists every channel a platform service calls as a runner channel', () => {
    const missing: string[] = []
    for (const [service, entry] of Object.entries(PLATFORM_SERVICES)) {
      // The test service's channels are the runner's own test handlers (apps/cloud-runner/src/test-handlers.ts).
      if (service === 'test') continue
      for (const channel of [...entry.channels, ...entry.pushes]) {
        if (cloudChannel(channel)?.host !== 'runner') missing.push(`${channel} (service ${service}): needs a runner entry. ${FIX}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('never offers a callers: platform channel to the screens of channel-map.ts', () => {
    const used = new Set(uses.map(entry => entry.channel))
    const wrong = Object.entries(CLOUD_CHANNELS).filter(([channel, e]) => e.callers === 'platform' && used.has(channel))
    expect(wrong.map(([channel]) => `${channel}: only platform services call it, but channel-map.ts uses it`)).toEqual([])
  })
})
