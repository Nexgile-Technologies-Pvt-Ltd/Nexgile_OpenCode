import type { IPhonesHost } from '@nexgile/server-core/handlers'
import { PHONE_MESSAGES } from '@nexgile/shared/protocol'
import type { OwnSystem } from '@nexgile/shared/sandbox/own-system'

/** MCH-11: a company's Windows or Mac runs no Android emulator for a workspace, and the phones of a Mac are those of Xcode. */
export const noPhonesOn = (system: OwnSystem): string =>
  system === 'macos'
    ? 'This workspace runs on a Mac of your organisation. Its phones are those of Xcode: the agent starts one with "xcrun simctl", and it is on the Screen panel.'
    : 'This workspace runs on a Windows computer of your organisation, and the Android emulator runs in workspaces on Linux only.'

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
