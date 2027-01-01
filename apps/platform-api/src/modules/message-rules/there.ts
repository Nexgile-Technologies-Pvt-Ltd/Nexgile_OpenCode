/** Which rules for messages count for some work of the platform itself (CTL-13): those of everybody, and those of the sets of rules that hold for it (CTL-6). */
import { type CheckedText, type ReadyCheck, readyCheck } from '@nexgile/agent-runtime/content-checks/messages'
import type { OrgTx } from '@nexgile/db'
import type { MessageOutcome, MessageRulesForAll } from '@nexgile/platform-client'
import { type AskedFor, setsThere } from '../rule-sets/hold.ts'
import { readForAll, rulesInForce } from './store.ts'
import { messageRulesOn } from './switch.ts'

/** The rules that count for a text, and what holds for all of them. */
export interface RulesThere {
  ready: ReadyCheck
  forAll: MessageRulesForAll
  /** Whether some of them hold back what they find in a text, and among it names or words of one's own. */
  holds: { any: boolean; names: boolean; own: boolean }
}

const NAMES: ReadonlySet<string> = new Set(['name', 'address', 'user_name'])

async function ruled(tx: OrgTx, setIds: ReadonlySet<string>): Promise<RulesThere> {
  const forAll = await readForAll(tx)
  const rules = (await rulesInForce(tx)).filter(({ setId }) => setId === null || setIds.has(setId))
  const holding = rules.filter(({ then }) => then !== 'note')
  return {
    ready: readyCheck(rules, forAll.exceptions),
    forAll,
    holds: {
      any: holding.length > 0,
      names: holding.some(({ what }) => what.kind === 'personal' && what.kinds.some((kind) => NAMES.has(kind))),
      own: holding.some(({ what }) => what.kind === 'words' || what.kind === 'pattern'),
    },
  }
}
/** Those of everybody, with those of one set beside them. */
export const rulesOfSet = (tx: OrgTx, setId: string | null): Promise<RulesThere> => ruled(tx, new Set(setId ? [setId] : []))
/** Those that hold for work of the platform; null: there are none, or the switch is off. */
export async function rulesOfWork(tx: OrgTx, { userId, repositoryIds }: AskedFor): Promise<RulesThere | null> {
  if (!messageRulesOn(tx.orgId)) return null
  const sets = await setsThere(tx, { people: [userId], repositoryIds })
  const rules = await ruled(tx, new Set(sets.map(({ id }) => id)))
  return rules.ready.names.size === 0 ? null : rules
}

/** Nobody could look for something that a rule holds back, so the text goes nowhere. */
export const isUnseen = ({ gaps }: CheckedText, { holds }: RulesThere): boolean => gaps.some(({ gap }) => (gap === 'names' && holds.names) || (gap === 'pattern' && holds.own))

export const OUTCOMES = { note: 'noted', hide: 'hidden', ask: 'hidden_asked', refuse: 'refused' } as const satisfies Record<CheckedText['found'][number]['did'], MessageOutcome>
