/**
 * Whether the rules for messages count in an organisation (CTL-13, the operator's switch `cloud.message_rules`), for the places deep inside a transaction that
 * have no services at hand. `http/deps.ts` says who answers.
 */
import type { FlagKey } from '@nexgile/platform-client'

export const MESSAGE_RULES_FLAG = 'cloud.message_rules' satisfies FlagKey

let isOn: (orgId: string) => boolean = () => false

export function useMessageRulesSwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}

export const messageRulesOn = (orgId: string): boolean => isOn(orgId)
