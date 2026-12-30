import type { IScreenHost } from '@nexgile/server-core/handlers'
import { SCREEN_LIMITS, SCREEN_MESSAGES } from '@nexgile/shared/protocol'

/** A runner without a screen (an image without its programs, or a host without a sandbox): it says so and has none. */
export function noScreen(): IScreenHost {
  const refuse = () => { throw new Error(SCREEN_MESSAGES.off) }
  return {
    state: () => ({ status: 'off', size: { ...SCREEN_LIMITS.defaultSize }, programs: [] }),
    start: refuse, stop: refuse, takeover: refuse, setSize: refuse, copy: refuse, watch: refuse, input: refuse,
    unwatch: () => {},
    frameAck: () => {},
    onState: () => {},
    onFrame: () => {},
  }
}
