/**
 * What an organisation does with personal data that is found (DSI-6 step 5): a rule for each kind (`ask`, `mask`,
 * `refuse`, `allow`), kept in `organizations.settings` (`specs.personalData`), and the one function that turns findings
 * into a verdict, for every way a file or text comes in.
 *
 * `refuse` always wins, so no choice of a person, a script or an agent passes it. `ask` waits for a person where one is
 * there; a synchronised source or a coding agent has none, and the file or text is refused. A new organisation asks
 * about every kind. While the kill switch `specs.personal_data` is off nothing is looked for.
 */
import { type OrgTx, wholeText } from '@nexgile/db'
import type { PersonalDataCount, PersonalDataPolicy, PersonalDataRule } from '@nexgile/platform-client'
import { PERSONAL_DATA_KINDS, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'

export const DEFAULT_PERSONAL_DATA_RULE: PersonalDataRule = 'ask'
const RULES: ReadonlySet<unknown> = new Set<PersonalDataRule>(['ask', 'mask', 'refuse', 'allow'])

let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the kill switch `specs.personal_data` (`createDeps`): every way in asks the same one. */
export function usePersonalDataSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether personal data is looked for in the organisation. */
export const personalDataOn = (orgId: string): boolean => switchedOn(orgId)

/** The policy as it is stored: a kind that is missing (a new one) or unknown gets the default rule. */
export function parsePersonalDataPolicy(stored: unknown): PersonalDataPolicy {
  const of = (stored ?? {}) as Partial<Record<PersonalDataKind, unknown>>
  return Object.fromEntries(PERSONAL_DATA_KINDS.map((kind) => [kind, RULES.has(of[kind]) ? of[kind] : DEFAULT_PERSONAL_DATA_RULE])) as PersonalDataPolicy
}

/** The organisation's policy, in the caller's transaction. */
export async function personalDataPolicy(tx: OrgTx): Promise<PersonalDataPolicy> {
  const rows = await tx.named('personal_data.policy')<{ policy: unknown }>`
    select settings->'specs'->'personalData' as policy from organizations where id = ${tx.orgId}`
  return parsePersonalDataPolicy(rows[0]?.policy)
}

/** What a person decided about the personal data of one version. */
export interface PersonalDataDecision {
  hide: PersonalDataKind[]
  /** Columns whose values are left out, as `<table>:<column>`. */
  leaveOut: string[]
  /** Kinds that were found and stay. */
  kept: PersonalDataKind[]
  reason: string | null
}

export type PersonalDataVerdict =
  /** Nothing to do: nothing was found, or a person kept what there is. */
  | { do: 'store' }
  | { do: 'hide'; hide: PersonalDataKind[] }
  | { do: 'hold' }
  | { do: 'refuse'; kinds: PersonalDataKind[] }

const kindsOf = (findings: readonly PersonalDataFinding[]) => findings.map((f) => f.kind)

/** The findings the policy looks for. */
export function lookedFor(policy: PersonalDataPolicy, findings: readonly PersonalDataFinding[]): PersonalDataFinding[] {
  return findings.filter((f) => policy[f.kind] !== 'allow')
}

/** `person`: whether someone is there to ask; `decision`: what they answered already. */
export function judgePersonalData(policy: PersonalDataPolicy, findings: readonly PersonalDataFinding[], opts: { person: boolean; decision?: PersonalDataDecision | null }): PersonalDataVerdict {
  const found = lookedFor(policy, findings)
  const refused = found.filter((f) => policy[f.kind] === 'refuse')
  if (refused.length > 0) return { do: 'refuse', kinds: kindsOf(refused) }
  const kept = new Set(opts.decision?.kept)
  const open = found.filter((f) => !kept.has(f.kind))
  if (open.length === 0) return { do: 'store' }
  const ask = open.filter((f) => policy[f.kind] === 'ask')
  if (ask.length === 0) return { do: 'hide', hide: kindsOf(open) }
  return opts.person ? { do: 'hold' } : { do: 'refuse', kinds: kindsOf(ask) }
}

/** Of the findings, those for which a file is refused: a kind that would only be hidden, or that nobody looks for, is not the reason. */
export function reasonsOf(verdict: PersonalDataVerdict, findings: readonly PersonalDataFinding[]): PersonalDataFinding[] {
  const kinds = verdict.do === 'refuse' ? verdict.kinds : verdict.do === 'hide' ? verdict.hide : null
  return kinds ? findings.filter((f) => kinds.includes(f.kind)) : [...findings]
}

/** Findings in two texts as one list; where in the text they are is known for neither. */
export function addFindings(a: readonly PersonalDataFinding[], b: readonly PersonalDataFinding[]): PersonalDataFinding[] {
  if (b.length === 0) return [...a]
  return PERSONAL_DATA_KINDS.flatMap((kind) => {
    const both = [...a, ...b].filter((f) => f.kind === kind)
    return both.length > 1 ? [{ kind, count: both.reduce((n, f) => n + f.count, 0), columns: both.flatMap((f) => f.columns), lines: [] }] : both
  })
}

/** Kinds and counts, for lists, error details and the audit log. */
export function countsOf(findings: readonly PersonalDataFinding[]): PersonalDataCount[] {
  return findings.map((f) => ({ kind: f.kind, count: f.count }))
}

/** The kinds of `findings` that stay in a file whose `hide` kinds are hidden and whose `leaveOut` columns are emptied. */
export function keptKinds(findings: readonly PersonalDataFinding[], choice: Pick<PersonalDataDecision, 'hide' | 'leaveOut'>): PersonalDataKind[] {
  const hide = new Set(choice.hide)
  const leaveOut = new Set(choice.leaveOut)
  return kindsOf(
    findings.filter((f) => {
      if (hide.has(f.kind)) return false
      const gone = f.columns.filter((c) => leaveOut.has(`${c.table}:${c.column}`)).reduce((n, c) => n + c.matching, 0)
      return gone < f.count
    }),
  )
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const KINDS: ReadonlySet<unknown> = new Set(PERSONAL_DATA_KINDS)
const kindList = (v: unknown) => (Array.isArray(v) ? v.filter((k): k is PersonalDataKind => KINDS.has(k)) : [])

/** Findings as they are stored or as a converter answered them; what is not one is left out. */
export function parseFindings(value: unknown): PersonalDataFinding[] {
  if (!Array.isArray(value)) return []
  const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
  const label = (v: unknown) => (typeof v === 'string' && v !== '' ? wholeText(v.slice(0, 100)) : null)
  return value.flatMap((f: unknown) => {
    if (!isObject(f) || !KINDS.has(f.kind) || !count(f.count) || f.count < 1) return []
    const columns = (Array.isArray(f.columns) ? f.columns : []).flatMap((c: unknown) =>
      isObject(c) && count(c.table) && count(c.column) && count(c.matching) && count(c.filled)
        ? [{ table: c.table, sheet: label(c.sheet), column: c.column, heading: label(c.heading), matching: c.matching, filled: c.filled }]
        : [],
    )
    const lines = (Array.isArray(f.lines) ? f.lines : []).filter((l): l is number => count(l) && l >= 1)
    return [{ kind: f.kind as PersonalDataKind, count: f.count, columns: columns.slice(0, 20), lines: lines.slice(0, 20) }]
  })
}

export interface StoredDecision extends PersonalDataDecision {
  /** Hiding was tried and did not work. */
  failure: 'cannot_hide' | 'not_hidden' | null
  /** `listed`: the decision was about a file that was stored before, which goes on as it was when hiding fails. */
  from: 'held' | 'listed'
}

export function parseDecision(value: unknown): StoredDecision | null {
  if (!isObject(value)) return null
  return {
    hide: kindList(value.hide),
    leaveOut: Array.isArray(value.leaveOut) ? value.leaveOut.filter((c): c is string => typeof c === 'string') : [],
    kept: kindList(value.kept),
    reason: typeof value.reason === 'string' ? value.reason : null,
    failure: value.failure === 'cannot_hide' || value.failure === 'not_hidden' ? value.failure : null,
    from: value.from === 'listed' ? 'listed' : 'held',
  }
}
