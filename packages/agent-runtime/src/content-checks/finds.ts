/**
 * What the rules of an area have found in a text, as the lists, the alerts and the page Problems count it (GRD-4): the rule, how bad it is and what follows, and
 * never a word of the text. What is only hidden or noted, as most numbers of an account are, is no news, unless the area has said how bad it is.
 */
import { type Follow, FOLLOWS, type Severity, severityOfHarm, severityOfMark, severityOfRule, severityOfValue } from '@nexgile/agent-spec/content-rules'
import type { ContentNote } from './note.ts'

export const FIND_KINDS = ['value', 'own', 'mark', 'topic', 'harm', 'rule', 'server'] as const
export type FindKind = (typeof FIND_KINDS)[number]
export interface RuleFind {
  what: FindKind
  /** Of a value `iban`, of a mark `speaks_to_model`, of a harm `threats`, of a ready question `promises-return`, and the name of a rule, a topic or a server. */
  rule: string
  severity: Severity
  follows: Follow
  count: number
}

const followOf = (rule: string): Follow => (rule === 'approval' ? 'ask' : (FOLLOWS.find((one) => one === rule) ?? 'note'))

/** Whether anybody is told of it: somebody was asked or stopped or warned, or the area has said how bad it is. */
const isNews = ({ follows, isRated }: { follows: Follow; isRated: boolean }): boolean => isRated || follows !== 'note'

export function findsOf({ verdict, found, harms = [], checks = [], marks, raisesApproval }: Pick<ContentNote, 'verdict' | 'found' | 'harms' | 'checks' | 'marks' | 'raisesApproval'>): RuleFind[] {
  const all: Array<RuleFind & { isRated: boolean }> = [
    ...found.map(({ kind, by, rule, count, severity, follows }) => ({
      what: kind === 'own' ? ('own' as const) : ('value' as const), rule: kind === 'own' ? by! : kind, count, isRated: severity !== undefined,
      severity: severity ?? (kind === 'own' ? severityOfRule(rule) : severityOfValue(kind, rule)), follows: follows ?? followOf(rule),
    })),
    ...marks.map(({ kind, by, count, severity, follows }) => ({
      what: kind === 'topic' ? ('topic' as const) : ('mark' as const), rule: by ?? kind, count, isRated: severity !== undefined, severity: severity ?? severityOfMark(kind),
      follows: follows ?? (kind === 'topic' && verdict === 'refuse' ? ('refuse' as const) : raisesApproval ? ('ask' as const) : ('note' as const)),
    })),
    ...harms.map(({ harm, level, rule, count }) => ({ what: 'harm' as const, rule: harm, count, isRated: false, severity: severityOfHarm(level), follows: followOf(rule) })),
    // a check that could not look has found nothing
    ...checks.flatMap(({ check, says, isAway, judged }): Array<RuleFind & { isRated: boolean }> =>
      isAway ? [] : judged ? [{ what: 'rule', rule: judged.question ?? check, count: 1, isRated: true, severity: judged.severity, follows: says }]
        : [{ what: 'server', rule: check, count: 1, isRated: false, severity: severityOfRule(says), follows: says }]),
  ]
  return all.filter(isNews).map(({ isRated: _, ...find }) => find)
}
