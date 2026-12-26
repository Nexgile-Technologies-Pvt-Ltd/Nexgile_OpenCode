/**
 * **Ask the agent** on the page of an upgrade (IMP-9): the agent drawer on a new chat with the request filled in. The person reads the
 * request and sends it. What the agent finds is on the page, marked as the agent's, until somebody says something of the component.
 */
import i18n from 'i18next'
import type { FlagKey, PlatformUpgrade } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { PLATFORM_UPGRADES_FLAG } from './flag'

export const UPGRADE_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', PLATFORM_UPGRADES_FLAG] as const satisfies readonly FlagKey[]

/** Once it was compared: until then there is nothing to look for. */
export const askAboutUpgradeShown = (orgId: string, upgrade: Pick<PlatformUpgrade, 'mayEdit' | 'counts'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  upgrade.mayEdit && upgrade.counts !== null && UPGRADE_AGENT_FLAGS.every((key) => isOn(orgId, key))

export function askAboutUpgrade(at: { orgId: string; projectId: string }, upgrade: Pick<PlatformUpgrade, 'name'>, from: Element | null): void {
  void openChatWithSkill({ ...at, request: i18n.t('specs.upgrades.agentRequest', { name: upgrade.name.replace(/\s+/g, ' ').trim() }), source: null, task: 'check_platform_upgrade', from })
}
