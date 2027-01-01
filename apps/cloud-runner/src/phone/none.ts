import type { IPhonesHost } from '@nexgile/server-core/handlers'
import { PHONE_MESSAGES } from '@nexgile/shared/protocol'

/** MCH-11: why a company's Windows runs no phone for a workspace. */
export const NO_PHONES_ON_WINDOWS = 'This workspace runs on a Windows computer of your organisation, and the Android emulator runs in workspaces on Linux only. An iPhone runs in a workspace on a Mac.'

/** A runner without phones (a host without a sandbox): it says so and has none. `reason`: why, where the organisation has phones elsewhere. */
export function noPhones(reason: string | null = null): IPhonesHost {
  const refuse = () => { throw new Error(reason ?? PHONE_MESSAGES.off) }
  return {
    state: () => (reason === null ? { status: 'off', phones: [] } : { status: 'not-here', reason, phones: [] }),
    start: refuse, stop: refuse, takeover: refuse, act: refuse, watch: refuse, input: refuse,
    unwatch: () => {},
    frameAck: () => {},
    onState: () => {},
    onFrame: () => {},
  }
}
