/**
 * How complete the page on the screen is (DPH-6, docs/specs/features.md#how-complete-a-page-is), without React: what the server knows about the
 * cases of each requirement, laid over the text as it is now. The requirements and criteria are counted in the text, so the numbers follow each
 * word that is typed, accepted, undone or moved; what was said about a case comes from the server and goes along with its requirement.
 *
 * What is open, and what the numbers mean, is `@nexgile/spec-model/page-depth`: the list of features, the tree and the approval count alike.
 */
import type { CasedRequirementStates, DocumentCaseStates, RequirementCaseState } from '@nexgile/platform-client'
import { parseStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import type { CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { addDepths, type PageDepth } from '@nexgile/spec-model/page-depth'
import { sameAnchorWords } from '@nexgile/spec-model/source-anchors'
import type { PlacedAnchor } from '../sources/source-marks'

export type CaseStateName = RequirementCaseState['state']

export interface PageCase extends Omit<RequirementCaseState, 'caseId' | 'applies'> {
  id: string
  name: string
  /** What the case asks: `What happens when two people do it at the same moment?` */
  question: string
}

export interface RequirementCases {
  anchor: string
  title: string
  /** How many criteria it has. */
  criteria: number
  /** In the order of the project's list. */
  cases: readonly PageCase[]
  /** What the server knows it by, for a change of a case: it may be a moment behind the text. */
  saved: { anchor: string; title: string } | null
}

export interface PageCases {
  requirements: readonly RequirementCases[]
  depth: PageDepth
  /** How many cases the project's list has. */
  listed: number
}

/** The cases that wait for an answer. Those that nobody looked at do not: nothing is known about them. */
export const isOpenCase = ({ state }: Pick<PageCase, 'state'>): boolean => state === 'missing' || state === 'question'

export interface CaseCount {
  answered: number
  open: number
  notNeeded: number
  unchecked: number
}
export function countCases(cases: ReadonlyArray<Pick<PageCase, 'state'>>): CaseCount {
  const count = (is: (one: Pick<PageCase, 'state'>) => boolean) => cases.filter(is).length
  return { answered: count((c) => c.state === 'answered'), open: count(isOpenCase), notNeeded: count((c) => c.state === 'not_needed'), unchecked: count((c) => c.state === 'unchecked') }
}

const UNCHECKED: Omit<PageCase, 'id' | 'name' | 'question'> = { state: 'unchecked', criteria: [], reason: null, source: null, byName: null, at: null, threadId: null, isOutdated: false }

/**
 * Which of the requirements that the server read each one of the text is: the one with its number and words, or with its number for good; the
 * only one with its words, when it was moved; else the one that had its number, when it was given other words.
 */
export function sameRequirements(said: readonly CasedRequirementStates[], live: readonly CasedRequirement[]): Map<CasedRequirement, CasedRequirementStates> {
  const byAnchor = new Map(said.map((one) => [one.anchor, one]))
  const found = new Map<CasedRequirement, CasedRequirementStates>()
  const taken = new Set<CasedRequirementStates>()
  const match = (find: (one: CasedRequirement) => CasedRequirementStates | undefined) => {
    for (const one of live) {
      const other = found.has(one) ? undefined : find(one)
      if (!other || taken.has(other)) continue
      found.set(one, other)
      taken.add(other)
    }
  }
  match((one) => {
    const other = byAnchor.get(one.anchor)
    return other && (sameAnchorWords(other.title, one.title) || parseStableRequirementId(one.anchor)) ? other : undefined
  })
  const left = said.filter((one) => !taken.has(one))
  match((one) => {
    const same = left.filter((other) => sameAnchorWords(other.title, one.title))
    return same.length === 1 ? same[0] : undefined
  })
  match((one) => byAnchor.get(one.anchor))
  return found
}

/**
 * The number of a criterion after its requirement got another one: `3.2` of the requirement 3 that is the 4 now is `4.2`. None when the
 * requirement is gone: another one has its number then. `numbers`: what the number of each requirement that the server read is now.
 */
const movedCriterion = (id: string, numbers: ReadonlyMap<string, string | null>): string[] => {
  const end = id.lastIndexOf('.')
  const to = numbers.get(id.slice(0, end))
  return to === undefined ? [id] : to === null ? [] : [`${to}${id.slice(end)}`]
}

/** `live`: the requirements of the text on the screen; null while there is none yet: then the ones that the server read. */
export function pageCases(said: DocumentCaseStates, live: readonly CasedRequirement[] | null): PageCases {
  const kept = live && sameRequirements(said.requirements, live)
  const numbers = new Map<string, string | null>([...said.requirements.map((one) => [one.anchor, null] as const), ...[...(kept ?? [])].map(([now, before]) => [before.anchor, now.anchor] as const)])
  // a case may be answered by a criterion of another requirement of the page
  const written = live && new Set(live.flatMap((one) => one.criteria.map((c) => c.anchor)))
  const of = (requirement: Pick<CasedRequirement, 'anchor' | 'title'>, criteria: number, saved: CasedRequirementStates | undefined): RequirementCases => ({
    anchor: requirement.anchor,
    title: requirement.title,
    criteria,
    saved: saved ? { anchor: saved.anchor, title: saved.title } : null,
    cases: said.cases.map(({ id, name, question }): PageCase => {
      const known = saved?.cases.find((one) => one.caseId === id)
      if (!known) return { id, name, question, ...UNCHECKED }
      const { caseId: _id, applies: _applies, ...state } = known
      const by = written ? state.criteria.flatMap((one) => movedCriterion(one, numbers)).filter((one) => written.has(one)) : state.criteria
      // as the server has it (`saysNow`): the criterion that answered it was taken out of the text
      return { id, name, question, ...state, criteria: by, state: state.state === 'answered' && by.length === 0 ? 'missing' : state.state }
    }),
  })
  const requirements = live ? live.map((one) => of(one, one.criteria.length, kept!.get(one))) : said.requirements.map((one) => of(one, one.criteria, one))
  return {
    requirements,
    listed: said.cases.length,
    depth: addDepths(
      requirements.map(({ criteria, cases }) => {
        const { open, unchecked } = countCases(cases)
        return { requirements: 1, criteria, open, unchecked }
      }),
    ),
  }
}

/** The requirement whose part of the text holds `pos`; null in the introduction, and under a heading that begins something else. */
export function requirementAt(placed: readonly PlacedAnchor[], pos: number, requirements: ReadonlyArray<Pick<RequirementCases, 'anchor'>>): string | null {
  const known = new Set(requirements.map((one) => one.anchor))
  const before = placed.filter((place) => place.from <= pos)
  const requirement = before.findLast(({ anchor }) => anchor.kind === 'requirement' && known.has(anchor.id))
  const last = before.at(-1)
  if (!requirement || !last) return null
  return last.anchor.kind !== 'heading' || last.anchor.line <= requirement.anchor.endLine ? requirement.anchor.id : null
}

/** A number as it stands beside a case: short, because its requirement is named above. `REQ-PAY-003` and `AC-PAY-003.1` lose what is the same on every line. */
export const shortAnchor = (anchor: string): string => anchor.replace(/^(?:REQ|AC)-(?:[A-Z][A-Z0-9]*-)*(?=\d)/, '')
/** The number of a requirement as people say it: `PAY-003`, `3`. */
export const requirementNumber = (anchor: string): string => anchor.replace(/^REQ-(?=[A-Z])/, '').replace(/~\d+$/, '')
