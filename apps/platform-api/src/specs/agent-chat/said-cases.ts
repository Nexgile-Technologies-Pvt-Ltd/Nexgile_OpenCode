/**
 * DPH-4: what an agent says of the cases of the requirements that it hands in (`cases` of `propose_document`): which criterion answers a case, that a
 * question asks it, or why it does not apply. Whoever has to say it for each case finds the ones it forgot. Nothing of it is kept: the agent that
 * looks at the page afterwards (DPH-5) reads the text, not the word of the one that wrote it.
 *
 * A criterion counts only when it is there, and the usual way always applies. How something is written is no reason to refuse a page: what cannot be
 * read counts as not said. Reasons are told apart from answers: whoever may give a reason gives one for half of the cases (measured), so
 * `page-depth.ts` asks for a second look where there are many.
 */
import type { CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { sameTitle } from '@nexgile/spec-model/written-pieces'

/** By the title or the number of a requirement: its cases by id or name, each with the number of a criterion, `?`, or why it does not apply. */
export type SaidCases = Readonly<Record<string, unknown>>
export interface AskedCase {
  id: string
  name: string
}

/** The shortest reason why a case does not apply that says something. */
const REASON_CHARS = 8
const USUAL_WAY = 'normal_way'

const key = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const word = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
const wordsOf = (value: unknown): string => (Array.isArray(value) ? value.slice(0, 50).map(word).join(', ') : word(value))

/** A number as a criterion has it: `3`, `1.4`, `AC-MAT-001.4`, `2-5`. The last one is the criterion's own. */
const NUMBER = /^(?:\p{L}{2,4}-[\p{L}\p{N}-]{1,60}\.|\d{1,4}\.)?(\d{1,4})(?:[-\u2013](\d{1,4}))?[.:]?$/u
const BESIDE_NUMBERS = /^(?:criteri(?:on|a)|and|no\.?)$/i

/** The criteria that the words begin with: `2 and 5`, `criterion 7`, `3: refuses it`. None where they begin with something else. */
function numbersIn(words: string): number[] {
  const out: number[] = []
  for (const part of words.slice(0, 200).split(/[\s,;&+]+/)) {
    const number = NUMBER.exec(part)
    if (number) out.push(...[number[1], number[2]].flatMap((n) => (n === undefined ? [] : [Number(n)])))
    else if (part !== '' && !BESIDE_NUMBERS.test(part)) break
  }
  return out
}

/** A case that another requirement or rule holds: `not here: REQ-MAT-009 holds the amounts`. */
const HELD_ELSEWHERE = /\p{Lu}{2,4}-(?:[\p{Lu}\p{N}]{1,20}-)?\d/u

type Said = 'answered' | 'excused' | 'nothing'

function saidOf(value: unknown, asked: AskedCase, criteria: number): Said {
  const words = wordsOf(value)
  if (words === '') return 'nothing'
  if (/^(?:\?|(?:an? )?(?:open )?question\b)/i.test(words)) return 'answered'
  const numbers = numbersIn(words)
  if (numbers.length > 0) return numbers.every((n) => n >= 1 && n <= criteria) ? 'answered' : 'nothing'
  if (asked.id === USUAL_WAY || words.replace(/^[^\p{L}\p{N}]+/u, '').length < REASON_CHARS) return 'nothing'
  return HELD_ELSEWHERE.test(words.slice(0, 500)) ? 'answered' : 'excused'
}

export interface UnansweredCases {
  /** Cases that nothing is said of, by name. */
  unsaid: string[]
  /** Cases that the agent left out with a reason, by name. */
  excused: string[]
}

/** The cases of `requirement` that no criterion and no question answers; null when the agent said nothing of this requirement at all. */
export function unansweredCases(requirement: Pick<CasedRequirement, 'anchor' | 'title' | 'criteria'>, said: SaidCases | undefined, cases: readonly AskedCase[]): UnansweredCases | null {
  const isIt = (name: string) => key(name) === key(requirement.anchor) || sameTitle(name, requirement.title)
  const own = Object.entries(said ?? {}).find(([name, value]) => isIt(name) && isRecord(value))?.[1]
  if (!isRecord(own)) return null
  const about = new Map(Object.entries(own).map(([name, value]) => [key(name), value]))
  const found = cases.map((c) => ({ name: c.name, is: saidOf(about.get(key(c.id)) ?? about.get(key(c.name)), c, requirement.criteria.length) }))
  const names = (is: Said) => found.filter((f) => f.is === is).map((f) => f.name)
  return { unsaid: names('nothing'), excused: names('excused') }
}
