/**
 * Whether what an organisation says about plugins counts (CTL-14, the operator's switch `cloud.plugin_rules`), for the places deep inside a transaction that
 * have no services at hand. `http/deps.ts` says who answers.
 */
import type { FlagKey } from '@nexgile/platform-client'

export const PLUGIN_RULES_FLAG = 'cloud.plugin_rules' satisfies FlagKey

let isOn: (orgId: string) => boolean = () => false

export function usePluginRulesSwitch(ask: (orgId: string) => boolean): void {
  isOn = ask
}

export const pluginRulesOn = (orgId: string): boolean => isOn(orgId)
