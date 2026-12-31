import type { IPhonesHost } from '@nexgile/server-core/handlers'
import { PHONE_MESSAGES } from '@nexgile/shared/protocol'

/** A runner without phones (a host without a sandbox): it says so and has none. */
export function noPhones(): IPhonesHost {
  const refuse = () => { throw new Error(PHONE_MESSAGES.off) }
  return {
    state: () => ({ status: 'off', phones: [] }),
    start: refuse, stop: refuse, takeover: refuse, act: refuse, watch: refuse, input: refuse,
    unwatch: () => {},
    frameAck: () => {},
    onState: () => {},
    onFrame: () => {},
  }
}
