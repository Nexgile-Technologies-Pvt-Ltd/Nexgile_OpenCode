/**
 * Which channels a test run used: in development, one `runner.channel_used` line the first time a person's request to
 * a channel gets an answer code. `bun run oss:harness coverage` reads them from the runner containers' logs and counts
 * the features nobody has called yet. A line has the channel's name and the code, never an argument.
 */
import type { RequestInstrument } from '@nexgile/server-core/transport'

export interface UsedChannel {
  channel: string
  code: string
}

export function usedChannelsInstrument(options: { known: ReadonlySet<string>; log: (used: UsedChannel) => void }) {
  const said = new Set<string>()
  return (ctx: { principal?: { kind: string } }, channel: string): RequestInstrument | undefined => {
    if (ctx.principal?.kind === 'platform' || !options.known.has(channel)) return undefined
    return {
      run: fn => fn(),
      end: (code) => {
        const key = `${channel} ${code}`
        if (said.has(key)) return
        said.add(key)
        options.log({ channel, code })
      },
    }
  }
}
