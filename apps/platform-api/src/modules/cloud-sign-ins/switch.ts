/**
 * Whether commands can sign in to a cloud account without a saved key (MCH-13, the operator's switch `cloud.identity_tokens`), for the places deep inside a
 * transaction that have no services at hand. `http/deps.ts` says who answers.
 */
import type { FlagKey } from '@nexgile/platform-client'

export const IDENTITY_FLAG = 'cloud.identity_tokens' satisfies FlagKey

let isOn: (orgId: string) => boolean = () => false

export function useIdentitySwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}

export const identityOn = (orgId: string): boolean => isOn(orgId)
