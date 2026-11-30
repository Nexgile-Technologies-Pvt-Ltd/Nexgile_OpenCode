/**
 * Which subscription sign-ins the cloud offers (RUN-11 step 2).
 *
 * A sign-in with a personal subscription (Claude Pro or Max, ChatGPT, GitHub Copilot) may be offered by a hosted,
 * multi-user product only where the provider's terms allow it. The terms review (step 1) records a verdict per
 * sign-in in `docs/cloud-providers.md`; until its row says `allowed` (or `allowed with conditions`), the entry
 * here stays `enabled: false` and the runner refuses the sign-in's channels with `NOT_OFFERED_IN_CLOUD` and
 * {@link SIGNIN_NOT_OFFERED_MESSAGE}. `scripts/__tests__/cloud-providers-doc.test.ts` fails when this table and the
 * document disagree, so a sign-in is switched on only together with its reviewed row.
 *
 * The kill switch: while OPS-16's flag `cloud.signin` is off for the workspace's organisation (the heartbeat's
 * `disabledFeatures`, RUN-08), every sign-in is refused, enabled or not, without a deploy. Connections that already
 * hold tokens keep working.
 *
 * Tests only: with `NEXGILE_ENV=test`, `NEXGILE_TEST_ENABLED_SIGNINS` (a comma list of `claude`, `chatgpt`,
 * `copilot`) turns sign-ins on for the runner under test; the runner refuses to start with it in any other
 * environment (config.ts).
 */
import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { isFeatureDisabled } from '../disabled-features.ts'

export type CloudSignIn = 'claude_subscription' | 'chatgpt' | 'copilot'

export interface SignInPolicyEntry {
  enabled: boolean
  /** The date of the terms review row that allowed it (`docs/cloud-providers.md`), or null. */
  reviewed: string | null
}

export const CLOUD_SIGNIN_POLICY: Readonly<Record<CloudSignIn, SignInPolicyEntry>> = Object.freeze({
  claude_subscription: Object.freeze({ enabled: false, reviewed: null }),
  chatgpt: Object.freeze({ enabled: false, reviewed: null }),
  copilot: Object.freeze({ enabled: false, reviewed: null }),
})

/** OPS-16's flag that switches every sign-in off (RUN-11 step 7). */
export const SIGNIN_FEATURE = 'cloud.signin'

export const SIGNIN_NOT_OFFERED_MESSAGE = 'This sign-in is not available in the cloud yet. Use an API key.'

/** The policy's names and the availability table's names (`provider-availability.ts`). */
export const SIGNIN_KIND: Readonly<Record<CloudSignIn, CloudSignInKind>> = Object.freeze({
  claude_subscription: 'claude',
  chatgpt: 'chatgpt',
  copilot: 'copilot',
})

export const TEST_SIGNINS_ENV = 'NEXGILE_TEST_ENABLED_SIGNINS'
const KINDS: readonly CloudSignInKind[] = ['claude', 'chatgpt', 'copilot']

/** `NEXGILE_TEST_ENABLED_SIGNINS` as kinds; throws on an unknown name (config.ts turns that into a start refusal). */
export function parseTestSignIns(raw: string | undefined): CloudSignInKind[] {
  const out: CloudSignInKind[] = []
  for (const part of (raw ?? '').split(',').map(p => p.trim()).filter(Boolean)) {
    if (!KINDS.includes(part as CloudSignInKind)) throw new Error(`${TEST_SIGNINS_ENV}: ${JSON.stringify(part.slice(0, 40))} is not claude, chatgpt or copilot`)
    if (!out.includes(part as CloudSignInKind)) out.push(part as CloudSignInKind)
  }
  return out
}

let testEnabled: ReadonlySet<CloudSignInKind> = new Set()

/** The runner's start sets the test build's sign-ins (only with `NEXGILE_ENV=test`); tests reset with []. */
export function setTestEnabledSignIns(kinds: readonly CloudSignInKind[]): void {
  testEnabled = new Set(kinds)
}

/**
 * The sign-ins offered now: the policy's enabled entries (and a test build's), none while `cloud.signin` is
 * switched off. `cloud-workspace:get-provider-policy` reports this set; the sign-in channels check it.
 */
export function enabledSignIns(
  policy: Readonly<Record<CloudSignIn, SignInPolicyEntry>> = CLOUD_SIGNIN_POLICY,
  killed: boolean = isFeatureDisabled(SIGNIN_FEATURE),
): ReadonlySet<CloudSignInKind> {
  if (killed) return new Set()
  const out = new Set<CloudSignInKind>(testEnabled)
  for (const [name, entry] of Object.entries(policy) as [CloudSignIn, SignInPolicyEntry][]) if (entry.enabled) out.add(SIGNIN_KIND[name])
  return out
}

export function isSignInOffered(kind: CloudSignInKind): boolean {
  return enabledSignIns().has(kind)
}
