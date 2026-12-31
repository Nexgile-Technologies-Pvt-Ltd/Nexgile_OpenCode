/**
 * DPH-4: what an agent says of the cases of the requirements that it hands in (`cases` of `propose_document`): which criterion answers a case, that a
 * question asks it, or why it does not apply. Whoever has to say it for each case finds the ones it forgot. Nothing of it is kept: the agent that
 * looks at the page afterwards (DPH-5) reads the text, not the word of the one that wrote it.
 *
 * A criterion counts only when it is there, and where its words can say what the case asks (`mayAnswer`); a question only when one stands at the
 * requirement; and the usual way always applies. How something is written is no reason to refuse a page: what cannot be
 * read counts as not said. Reasons are told apart from answers: whoever may give a reason gives one for half of the cases (measured), so
 * `page-depth.ts` asks for a second look where there are many.
 */
import type { CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { caseApplies, mayAnswer } from '@nexgile/spec-model/requirement-cases'
import { sameTitle } from '@nexgile/spec-model/written-pieces'
import { fitText } from '../fit-text.ts'

/** By the title or the number of a requirement: its cases by id or name, each with the number of a criterion, `?`, or why it does not apply. */
export type SaidCases = Readonly<Record<string, unknown>>
export interface AskedCase {
  id: string
  name: string
  /** What it asks, for whoever named a criterion that says nothing of it. */
  question?: string
  /** The project asks it in its own words: what an answer to them says, only they tell. */
  isReworded?: boolean
}

/** The shortest reason why a case does not apply that says something. */
const REASON_CHARS = 8
const USUAL_WAY = 'normal_way'

const key = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const word = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
const wordsOf = (value: unknown): string => (Array.isArray(value) ? value.slice(0, 50).map(word).join(', ') : word(value))

/** A number as a criterion has it: `3`, `1.4`, `AC-MAT-001.4`, `2-5`. The last one is the criterion's own, what stands before it the requirement's. */
const NUMBER = /^(?:(\p{L}{2,4}-[\p{L}\p{N}-]{1,60}|\d{1,4})\.)?(\d{1,4})(?:[-\u2013](\d{1,4}))?[.:]?$/u
const BESIDE_NUMBERS = /^(?:criteri(?:on|a)|and|no\.?)$/i

interface NamedCriterion {
  /** `AC-MAT-001` or `1`: of another requirement, or of this one with its whole number; null for a number alone. */
  of: string | null
  n: number
}

/** The criteria that the words begin with: `2 and 5`, `criterion 7`, `3: refuses it`. None where they begin with something else. */
function criteriaIn(words: string): NamedCriterion[] {
  const out: NamedCriterion[] = []
  for (const part of words.slice(0, 200).split(/[\s,;&+]+/)) {
    const [, of, from, to] = NUMBER.exec(part) ?? []
    if (from !== undefined) out.push(...[from, to].flatMap((n) => (n === undefined ? [] : [{ of: of ?? null, n: Number(n) }])))
    else if (part !== '' && !BESIDE_NUMBERS.test(part)) break
  }
  return out
}

/** A case that another requirement or rule holds: `not here: REQ-MAT-009 holds the amounts`. */
const HELD_ELSEWHERE = /\p{Lu}{2,4}-(?:[\p{Lu}\p{N}]{1,20}-)?\d/u

/** Cases that come up wherever something is changed, whatever is said against it: of 30 reasons that a real model gave for leaving one out, 26 did not hold. */
const HAPPENS_ANYWAY: ReadonlySet<string> = new Set(['two_at_once', 'done_twice'])

/** The last number of `REQ-MAT-001`, `AC-MAT-001` or `1`. */
const lastNumber = (id: string): number => Number(/(\d+)\D*$/.exec(id)?.[1] ?? Number.NaN)

/** The page that a requirement stands on: what is said of its cases may name another requirement of it, and the questions at its places. */
export interface PageOfCases {
  requirements: readonly CasedRequirement[]
  /** The places of its questions; left out where nobody knows them. */
  asked?: readonly string[] | undefined
}

/** The words of a criterion; null when it is not there, undefined when it is on a page that nobody sees here. */
function wordsOfCriterion({ of, n }: NamedCriterion, own: CasedRequirement, page: PageOfCases | undefined): string | null | undefined {
  if (of !== null && key(of.replace(/^AC-/i, 'REQ-')) !== key(own.anchor)) {
    const isNumber = /^\d+$/.test(of)
    const other = isNumber ? page?.requirements.find((r) => lastNumber(r.anchor) === Number(of)) : page?.requirements.find((r) => key(r.anchor) === key(of.replace(/^AC-/i, 'REQ-')))
    if (other) return other.criteria[n - 1]?.text ?? null
    if (!isNumber) return undefined
  }
  return own.criteria[n - 1]?.text ?? null
}

type Said = 'answered' | 'excused' | 'doubted' | 'nothing' | 'beside' | 'unasked'

function saidOf(value: unknown, asked: AskedCase, own: CasedRequirement, page: PageOfCases | undefined): Said {
  const words = wordsOf(value)
  if (words === '') return 'nothing'
  if (/^(?:\?|(?:an? )?(?:open )?question\b)/i.test(words)) {
    const places = page?.asked
    return !places || places.some((p) => p === own.anchor || own.criteria.some((c) => c.anchor === p)) ? 'answered' : 'unasked'
  }
  const named = criteriaIn(words)
  if (named.length > 0) {
    const texts = named.map((c) => wordsOfCriterion(c, own, page))
    if (texts.includes(null)) return 'nothing'
    return asked.isReworded || texts.some((text) => text === undefined || mayAnswer(asked.id, text!)) ? 'answered' : 'beside'
  }
  if (asked.id === USUAL_WAY || words.replace(/^[^\p{L}\p{N}]+/u, '').length < REASON_CHARS) return 'nothing'
  if (HELD_ELSEWHERE.test(words.slice(0, 500))) return 'answered'
  const happens = HAPPENS_ANYWAY.has(asked.id) && !asked.isReworded && caseApplies(asked.id, { title: own.title, story: own.story, criteria: own.criteria.map((c) => c.text) })
  return happens ? 'doubted' : 'excused'
}

export interface UnansweredCases {
  /** Cases that nothing is said of, by name. */
  unsaid: string[]
  /** Cases that the agent left out with a reason, by name. */
  excused: string[]
  /** Those of them that come up all the same, because the requirement changes something, by name. */
  doubted: string[]
  /** Cases for which it names criteria that say nothing of what the case asks, by name, with what it named. */
  beside: Array<{ name: string; named: string; question?: string }>
  /** Cases that it says a question asks, at a requirement without one, by name. */
  unasked: string[]
}

/** The cases of `requirement` that no criterion and no question answers; null when the agent said nothing of this requirement at all. */
export function unansweredCases(requirement: CasedRequirement, said: SaidCases | undefined, cases: readonly AskedCase[], page?: PageOfCases): UnansweredCases | null {
  const isIt = (name: string) => key(name) === key(requirement.anchor) || sameTitle(name, requirement.title)
  const own = Object.entries(said ?? {}).find(([name, value]) => isIt(name) && isRecord(value))?.[1]
  if (!isRecord(own)) return null
  const about = new Map(Object.entries(own).map(([name, value]) => [key(name), value]))
  const found = cases.map((c) => {
    const value = about.get(key(c.id)) ?? about.get(key(c.name))
    return { case: c, value, is: saidOf(value, c, requirement, page) }
  })
  const names = (is: Said) => found.filter((f) => f.is === is).map((f) => f.case.name)
  return {
    unsaid: names('nothing'),
    excused: names('excused'),
    doubted: names('doubted'),
    beside: found.filter((f) => f.is === 'beside').map(({ case: c, value }) => ({ name: c.name, named: fitText(wordsOf(value), 30), ...(c.question ? { question: c.question } : {}) })),
    unasked: names('unasked'),
  }
}
