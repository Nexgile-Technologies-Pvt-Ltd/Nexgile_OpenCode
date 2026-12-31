/**
 * The report for an auditor about one ready set for a law (SAF-8, docs/agents/rules-for-laws.md#the-report): how it stands with each rule and since
 * when, who answered and who approved, and what the records of the connected Runtimes hold that proves it. It is worked out with the same code as the
 * page, and holds no word of a secret list. sets-report-pdf.ts makes the PDF of it.
 */
import {
  answerTo, asksPerson, changesOfRules, findLawSet, howItStands, isLawSetId, keeps, type LawRule, type LawSetId, type ProofId, proofIn, type SeenOutside, seenOutside, type SetAnswer, SET_RULE_STATES, stricterElsewhere, withSets, wordsAsked, wordsOfRule,
  type WrittenRules,
} from '@nexgile/agent-spec/content-rules'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_RULE_SETS_LIMITS as L, STUDIO_RULES_REPORT, type StudioRuleSetArea, type StudioRulesReport, type StudioRulesReportRule } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Translate } from '../../specs/doc-files/words.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { namesOf } from '../releases/store.ts'
import { type RulesActor, rulesOf } from './env.ts'
import { areasSeen, namedIn, projectsSeen } from './rule-sets.ts'
import { findVersion, listSigned, newestSigned, organizationAndPeople, type RulesRow } from './store.ts'

const SETS = 'studio.contentRules.sets'
/** What stands there beside the state of a rule. */
export const whyWords = (t: Translate, rule: LawRule, { why, where }: ReturnType<typeof howItStands>): string | null =>
  why && t(`${SETS}.why.${why}`, { where: where.join('; '), days: 'least' in rule.held ? rule.held.least : '' })

export interface Held {
  row: RulesRow
  rules: WrittenRules
}
/** The versions in which something held, from the one of the report back to the first without it. */
export class Chain {
  oldest: Held | null = null
  private isBroken = false
  private readonly holdsIn: (version: Held) => boolean
  constructor(holdsIn: (version: Held) => boolean) {
    this.holdsIn = holdsIn
  }
  look(version: Held): boolean {
    if (!this.isBroken && this.holdsIn(version)) this.oldest = version
    else this.isBroken = true
    return !this.isBroken
  }
  /** Every version that was looked at has it, and there are older ones. */
  get isOpen(): boolean {
    return !this.isBroken && this.oldest !== null && this.oldest.row.number > 1
  }
  since(name: (id: string | null) => string | null): StudioRulesReport['set']['since'] {
    return this.oldest && sinceJson(this.oldest, this.isOpen, name)
  }
}
/** `isOlder`: nobody looked further back than this version. */
export const sinceJson = ({ row: { number, signedAt, approvedBy } }: Held, isOlder: boolean, name: (id: string | null) => string | null) => ({ number, at: signedAt!.toISOString(), by: name(approvedBy), or_earlier: isOlder })

/** Whether a version says of this rule what the one of the report says. */
function holdsAsNow(id: LawSetId, rule: LawRule, now: WrittenRules): (version: Held) => boolean {
  const says = (rules: WrittenRules) => rules.sets?.[id]?.answers?.[rule.id]?.says
  const said = asksPerson(rule) ? says(now) : undefined
  return ({ rules }) => {
    if (rule.held.by === 'texts') return keeps(withSets(rules), rule.held.adds)
    return rules.sets?.[id] !== undefined && (said === undefined || says(rules) === said)
  }
}

export interface ReportOf {
  set: string
  /** A signed version. Null: the newest one. */
  number: number | null
}

export async function rulesReport(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, { set, number }: ReportOf, t: Translate): Promise<StudioRulesReport> {
  const row = number === null ? await newestSigned(tx) : await findVersion(tx, number)
  if (!isLawSetId(set)) throw new ApiError('not_found', 'There is no such set of rules.')
  if (row?.state !== 'signed') throw new ApiError('not_found', number === null ? 'No version of the content rules is signed yet.' : 'There is no such signed version of the content rules.')
  const rules = await rulesOf(env, tx, row)
  const inUse = rules.sets?.[set]
  if (!inUse) throw new ApiError('not_found', `This set is not in version ${row.number}.`)
  const law = findLawSet(set)
  const [areas, projects] = [await areasSeen(tx, env.now(), actor), await projectsSeen(tx)]
  const seen = seenOutside({ now: new Date(env.now()).toISOString(), areas, projects })

  const [ofSet, ofRules] = [new Chain((version) => version.rules.sets?.[set] !== undefined), new Map(law.rules.map((rule) => [rule.id, new Chain(holdsAsNow(set, rule, rules))]))]
  const versions: Held[] = []
  for (const one of [row, ...(await listSigned(tx, row.number, L.versionsBack - 1))]) {
    const version = { row: one, rules: one.id === row.id ? rules : await rulesOf(env, tx, one) }
    const holds = [ofSet, ...ofRules.values()].map((chain) => chain.look(version))
    if (holds[0]) versions.push(version)
    if (!holds.includes(true)) break
  }

  const named = versions.slice(0, L.versionsNamed)
  // whoever approved the oldest version of a chain can stand in none of those that are named
  const names = await namesOf(tx, [...new Set([...namedIn([rules]), actor.userId, ...versions.flatMap(({ row: { approvedBy, writtenBy } }) => [approvedBy, ...writtenBy]).filter((id) => id !== null)])])
  const nameOf = (id: string | null | undefined): string | null => (typeof id === 'string' ? (names.get(id) ?? null) : null)
  const lines = law.rules.map((rule) => ruleLine({ t, set, rules, seen, areas, nameOf }, rule, ofRules.get(rule.id)!.since(nameOf)))
  const { organization } = await organizationAndPeople(tx, [])
  const { lawyer } = inUse
  return {
    format: STUDIO_RULES_REPORT, made_at: new Date(env.now()).toISOString(), made_by: nameOf(actor.userId), organization: { id: tx.orgId, name: organization },
    notes: [t(`${SETS}.report.note.advice`), t(`${SETS}.report.note.seen`, { name: nameOf(actor.userId) ?? '' }), t(`${SETS}.report.note.record`), ...(law.hasNote ? [t(`${SETS}.of.${set}.note`)] : [])],
    set: {
      id: set, title: t(`${SETS}.of.${set}.title`), law: t(`${SETS}.of.${set}.law`), edition: inUse.edition, as_of: law.asOf, since: ofSet.since(nameOf),
      lawyer: lawyer ? { name: lawyer.name, on: lawyer.on, written_by: nameOf(lawyer.by), written_at: lawyer.at ?? null } : null,
    },
    version: { number: row.number, digest: row.digest!, key: row.keyName ?? '', signed_at: row.signedAt!.toISOString() },
    counts: Object.fromEntries(SET_RULE_STATES.map((state) => [state, lines.filter((line) => line.state === state).length])) as StudioRulesReport['counts'],
    rules: lines,
    areas: areas.map(({ runtime, area, number: held, proofs, why }) => ({
      runtime: runtime.name, area, version: held, counted_at: proofs?.at ?? null, keeps_days: proofs?.keepsDays ?? null, deleted_runs: proofs?.deletedRuns ?? null, list: proofs?.list ?? null, away: why,
      check: `bun run apps/agent-runtime/src/main.ts record check --area ${area}`,
      runs: runtime.console && `${runtime.console.replace(/\/+$/, '')}/areas/${encodeURIComponent(area)}/runs`,
    })),
    projects: projects.map(({ id: _, ...project }) => project),
    versions: named.map(({ row: one }) => ({
      number: one.number, signed_at: one.signedAt!.toISOString(), digest: one.digest!, written_by: one.writtenBy.map(nameOf), reason: one.askedWords ?? '',
      approved_by: nameOf(one.approvedBy), approved_at: one.approvedAt!.toISOString(), approved_words: one.approvedWords ?? '',
    })),
  }
}

interface About {
  t: Translate
  set: LawSetId
  rules: WrittenRules
  seen: SeenOutside
  areas: readonly StudioRuleSetArea[]
  nameOf(id: string | null | undefined): string | null
}

function ruleLine({ t, set, rules, seen, areas, nameOf }: About, rule: LawRule, since: StudioRulesReportRule['since']): StudioRulesReportRule {
  const { id, place, url, held, proof, test } = rule
  const answers = rules.sets![set]!.answers
  const said = answerTo(answers, id)
  const stands = howItStands(rule, withSets(rules), answers, seen)
  const word = (what: 'title' | 'here' | 'ask') => t(wordsOfRule(set, rule, what))
  return {
    id, place, url, title: word('title'), law: wordsAsked(set, rule).map((key) => t(key)).join(' '), here: word('here'), state: stands.state, why: whyWords(t, rule, stands), since: stands.state === 'kept' ? since : null,
    adds: held.by === 'texts' ? changesOfRules({}, held.adds).map(({ part, what, place: at, level, after }) => ({ part, ...(what !== undefined && { what }), ...(at && { place: at }), ...(level && { level }), then: after ?? '' })) : [],
    stricter: held.by === 'texts' ? stricterElsewhere(rules, set, held.adds) : [],
    // whoever compares groups in every project is asked nothing
    question: asksPerson(rule) && (held.by === 'person' || stands.state === 'needs_answer' || said !== undefined) ? word('ask') : null,
    answer: said ? answerJson(said, nameOf) : null,
    test, proof: areas.flatMap((area) => proof.map((kind) => proofLine(t, kind, area))),
  }
}

export const answerJson = ({ says, words = '', by, at, on, value }: SetAnswer, nameOf: About['nameOf']) => ({ says, words, by: nameOf(by), at: at ?? null, on: on ?? null, value: value ?? null })

function proofLine(t: Translate, kind: ProofId, { runtime, area, proofs, why }: StudioRuleSetArea): StudioRulesReportRule['proof'][number] {
  const found = proofs ? proofIn(kind, proofs) : { state: why ?? 'not_told', count: 0, first: null, last: null }
  return { kind, title: t(`${SETS}.proof.${kind}`), runtime: runtime.name, area, ...found }
}
