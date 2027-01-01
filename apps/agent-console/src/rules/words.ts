/** The rules for texts in words (GRD-4, docs/agents/checks-by-a-model.md): what kind of rule it is, how bad it is, and what follows. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type FoundByRule = Answer<'rule_finds.list'>['finds'][number]
type What = FoundByRule['what']
/** What kind of rule it is. */
export const KINDS: Readonly<Record<What, TextKey>> = {
  rule: 'rules.kind.rule', own: 'rules.kind.own', topic: 'rules.kind.topic', value: 'rules.kind.value', mark: 'rules.kind.mark', harm: 'rules.kind.harm', server: 'rules.kind.server',
}
export const FOLLOWED = { note: 'judged.followed.note', warn: 'judged.followed.warn', ask: 'judged.followed.ask', refuse: 'judged.followed.refuse' } as const satisfies Record<FoundByRule['follows'], TextKey>

export const ownKey = (name: string): string => `own/${name}`
export const severitiesWorstFirst = ['critical', 'high', 'medium', 'low'] as const
export type Severity = (typeof severitiesWorstFirst)[number]
/** "At least so bad", as an address has it. With `low` nobody asks for anything. */
export const LEAST = ['medium', 'high', 'critical'] as const satisfies readonly Severity[]
export const leastOf = (word: string | null): (typeof LEAST)[number] | null => LEAST.find((one) => one === word) ?? null
/** For a route: `high,critical`. */
export const fromSeverity = (least: Severity): string => severitiesWorstFirst.slice(0, severitiesWorstFirst.indexOf(least) + 1).join()
