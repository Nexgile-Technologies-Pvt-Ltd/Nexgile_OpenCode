/**
 * Whether sets of rules count in an organisation (CTL-6, the operator's switch `cloud.rule_sets`), for the places deep inside a transaction that hold one of
 * them and have no services at hand. `http/deps.ts` says who answers.
 */
import type { FlagKey } from '@nexgile/platform-client'

export const RULE_SETS_FLAG = 'cloud.rule_sets' satisfies FlagKey

let isOn: (orgId: string) => boolean = () => false

export function useRuleSetsSwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}

export const ruleSetsOn = (orgId: string): boolean => isOn(orgId)
