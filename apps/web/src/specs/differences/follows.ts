/**
 * DFT-4: what follows from an answer, in words (docs/specs/drift-checks.md, "What follows from an answer"): before the press on the cards
 * of the answers, and after it beside the result. The server says what it would do for this reader (`Difference.plan`) and what it did
 * (`item`, `test`, `changes`); here is only the sentence for it.
 */
import { AGENT_JOB_ERRORS, type Difference, type DifferenceChanges, type DifferenceDocument } from '@nexgile/platform-client'
import { groupsOf, sideName, type AnswerView, type Words } from './model'

/** A sentence whose sides are named by the caller, who has the language's lists. */
export interface Sentence extends Words {
  sides?: readonly Words[]
}

const namesOf = (d: Pick<Difference, 'places'>, places: AnswerView['wrong']): Words[] => {
  const all = places.map((p) => sideName(d, p))
  return all.filter((x, i) => all.findIndex((y) => y.key === x.key && y.values?.place === x.values?.place) === i)
}

/** What an answer sets in motion, and for whom. `me`: the reader. */
export function followsOf(d: Pick<Difference, 'places' | 'plan' | 'beforeMerge'>, answer: AnswerView, me: string | null): Sentence[] {
  const out: Sentence[] = []
  const { plan } = d
  const texts = answer.wrong.filter((p) => p.kind !== 'code')
  // what is there for the same mistake says what the first requirement (else the design) says: an answer against it makes a bug of its own
  const first = d.places.find((p) => p.kind === 'requirement' && !p.gone) ?? d.places.find((p) => p.kind === 'design' && !p.gone)
  const there = plan && !texts.some((p) => p.position === first?.position) ? plan : null
  if (answer.answer === 'code_wrong') {
    const to = plan?.assignee
    if (plan?.item) out.push({ key: 'specs.differences.follows.bugAgain', values: { key: plan.item.key } })
    // one mistake of the code has one bug
    else if (there?.joins) out.push(there.joins.difference === null ? { key: 'specs.differences.follows.joinsBug', values: { key: there.joins.key } } : { key: 'specs.differences.follows.joins', values: { key: there.joins.key, number: there.joins.difference } })
    else if (to?.userId && to.userId === me) out.push({ key: 'specs.differences.follows.bugYours' })
    else if (to?.name) out.push({ key: 'specs.differences.follows.bugFor', values: { name: to.name } })
    else out.push({ key: 'specs.differences.follows.bug' })
    // a work item that was made for a bug has it already
    const bugs = there?.plansBugs && there.joins?.difference !== null ? (there.bugs ?? []) : []
    if (bugs.length > 0) out.push({ key: 'specs.differences.follows.plans', values: { count: bugs.length }, sides: bugs.map((b) => ({ key: '', values: { name: b.key } })) })
    // a test is of a criterion: a design has none
    const test = answer.lead.kind === 'requirement' ? plan?.test : null
    if (test === 'draft') out.push(answer.lead.value ? { key: 'specs.differences.follows.testFor', values: { value: answer.lead.value } } : { key: 'specs.differences.follows.test' })
    else if (test === 'exists') out.push({ key: 'specs.differences.follows.testThere' })
  }
  // the bug is for the code alone: the documents that say the old thing too get their suggestions beside it
  if (texts.length > 0) {
    out.push({ key: plan?.suggests === false ? 'specs.differences.follows.suggestsLater' : 'specs.differences.follows.suggests', sides: namesOf(d, texts) })
    const agreed = texts.flatMap((p) => p.agreed?.by.name ?? [])
    const names = [...new Set(agreed)]
    if (names.length > 0) out.push({ key: 'specs.differences.follows.agreeAgain', values: { count: names.length }, sides: names.map((name) => ({ key: '', values: { name } })) })
  }
  if (d.beforeMerge) out.push({ key: 'specs.differences.follows.afterMerge' })
  return out
}

/** What becomes of the code: started by the reader, by somebody who is asked, or by nobody. Only where a bug can be made now. */
export const coworkOf = (d: Pick<Difference, 'plan' | 'beforeMerge'>, answer: Pick<AnswerView, 'answer' | 'isAllowed'>): 'may' | 'ask' | null =>
  answer.answer === 'code_wrong' && answer.isAllowed && !d.beforeMerge && d.plan && d.plan.start !== 'off' ? d.plan.start : null

/** The names of the sides that say different things, for a question that is written beforehand. Never what they say: not everyone who reads the question may see the code. */
export const sidesToAsk = (d: Pick<Difference, 'places'>): Words[] => namesOf(d, groupsOf(d.places).flat())

/** Why it is open again, when it was answered or over before. */
export const againWords = (by: NonNullable<Difference['openedAgain']>['by']): Words => ({ key: `specs.differences.again.${by}` })

const PROBLEMS: Readonly<Record<string, string>> = {
  nothing_written: 'specs.differences.changes.problem.nothing',
  no_verdict: 'specs.differences.changes.problem.nonsense',
  no_right_side: 'specs.differences.changes.problem.noSide',
  decider_left: 'specs.differences.changes.problem.left',
  not_for_part: 'specs.differences.changes.problem.notForPart',
  rate_limited: 'specs.differences.changes.problem.manyJobs',
  guest_month: 'specs.differences.changes.problem.manyJobs',
  person_day: 'specs.differences.changes.problem.manyJobs',
  quota_exceeded: 'specs.differences.changes.problem.manyJobs',
  no_default_connection: AGENT_JOB_ERRORS.no_ai_connection,
  agent_not_ready: AGENT_JOB_ERRORS.no_ai_connection,
  connection_not_shared: 'specs.agent.errors.agentNotShared',
  connection_failing: 'specs.agent.errors.agentConnectionFailing',
}

/** Why the agent suggested nothing. */
export function problemKey(problem: string | null): string {
  if (problem && Object.hasOwn(PROBLEMS, problem)) return PROBLEMS[problem]!
  if (problem && Object.hasOwn(AGENT_JOB_ERRORS, problem)) return AGENT_JOB_ERRORS[problem as keyof typeof AGENT_JOB_ERRORS]
  return 'specs.differences.changes.problem.other'
}

/** "Baskets › Requirements". */
export const documentWords = (d: Pick<DifferenceDocument, 'specTitle' | 'title'>): string => (d.specTitle ? `${d.specTitle} › ${d.title}` : d.title)

/** How far the suggestions are, once the agent wrote them. */
export function standOf(c: Pick<DifferenceChanges, 'waiting' | 'accepted' | 'rejected'>): Words {
  if (c.waiting > 0) return { key: 'specs.differences.changes.waiting', values: { count: c.waiting } }
  if (c.rejected === 0) return { key: 'specs.differences.changes.allAccepted', values: { count: c.accepted } }
  return { key: 'specs.differences.changes.decided', values: { accepted: c.accepted, rejected: c.rejected } }
}

type TestChange = DifferenceChanges['tests'][number]['changes'][number]
/** The part of a test case that changes: "Step 2, what to do". */
export const partWords = ({ part, step }: Pick<TestChange, 'part' | 'step'>): Words => ({ key: `specs.differences.changes.part.${part}`, values: { step: (step ?? 0) + 1 } })
