/**
 * CTL-6: the rules that hold for one chat or thread in this process, beside what the organisation's managed settings say for all of them.
 *
 * In a workspace of the cloud its runner says them (`apps/cloud-runner/src/rules`): those of the workspace and its repositories, of the people behind the chat,
 * of the scheduled task or the door that it came from. Everywhere else nobody says any, and nothing changes. Browser-safe.
 */
import type { RuleKind } from '@nexgile/platform-client'
import type { ManagedSettings } from '../managed-settings/types.ts'
import { bothLists, type HeldRules, joinRules } from './join.ts'

export interface RulesInForce {
  rules: HeldRules
  /** The names of the sets that make a rule so. */
  saidBy: Partial<Record<RuleKind, readonly string[]>>
}
/** `null`: for work that belongs to no chat, such as the settings of the workspace. */
export type RulesOfSession = (sessionId: string | null) => RulesInForce | null

let source: RulesOfSession | null = null

export function setRulesOfSessions(rules: RulesOfSession | null): void {
  source = rules
}

const inForce = (sessionId: string | null | undefined): RulesInForce | null => source?.(sessionId || null) ?? null

/** What holds for this chat, or for the workspace alone without one; nothing where nobody says any. */
export const rulesOfSession = (sessionId: string | null | undefined): HeldRules => inForce(sessionId)?.rules ?? {}

/** Which sets make a rule of this chat so, for the end of a sentence: ` (set of rules: Strict)`. Empty where no set says it. */
export function saidBySets(sessionId: string | null | undefined, kind: RuleKind): string {
  const names = inForce(sessionId)?.saidBy[kind] ?? []
  return names.length === 0 ? '' : ` (set${names.length > 1 ? 's' : ''} of rules: ${names.join(', ')})`
}

/** The managed settings with these rules in them, for everything that reads managed settings. The object itself where the rules say nothing of them. */
export function withRules(settings: ManagedSettings, { models, sources, mode }: HeldRules): ManagedSettings {
  if (!models && !sources && !mode) return settings
  return {
    ...settings,
    ...(models && { allowedModels: settings.allowedModels ? bothLists(settings.allowedModels, models) : models }),
    ...(sources && { allowedMcpServers: settings.allowedMcpServers ? bothLists(settings.allowedMcpServers, sources) : sources }),
    ...(mode && { highestPermissionMode: joinRules([{ mode }, ...(settings.highestPermissionMode ? [{ mode: settings.highestPermissionMode }] : [])]).mode }),
  }
}

/** Whether the rules of this chat let it reach a host: `example.com`, `*.example.com` (which holds `example.com` too), each on every port or on the one it names. */
export function hostAllowedByRules(sessionId: string | null | undefined, host: string, port: number): boolean {
  const { network } = rulesOfSession(sessionId)
  if (!network) return true
  const name = host.toLowerCase().replace(/\.$/, '')
  return network.some((entry) => {
    const [, pattern = entry, only] = /^(.*?)(?::(\d+))?$/.exec(entry) ?? []
    return (only === undefined || Number(only) === port) && (pattern.startsWith('*.') ? name === pattern.slice(2) || name.endsWith(pattern.slice(1)) : name === pattern)
  })
}
