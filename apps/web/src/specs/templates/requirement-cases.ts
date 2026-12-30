/**
 * The list of cases on the settings page (DPH-3), without the page: what each press makes of the list, what may not be
 * saved, and the words for what the server refused. The server keeps the rules (`requirement-cases/list.ts` there).
 */
import { REQUIREMENT_CASE_LIMITS as L, type RequirementCase, type RequirementCaseEntry, type RequirementCaseList } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** Whose list the page shows. */
export type CasesScope = 'project' | 'org'

export type CaseForm = Pick<RequirementCase, 'name' | 'question' | 'example' | 'notNeeded'>
export const EMPTY_CASE: CaseForm = { name: '', question: '', example: '', notNeeded: '' }
export const formOfCase = ({ name, question, example, notNeeded }: CaseForm): CaseForm => ({ name, question, example, notNeeded })

/** The list as it is sent. Words of ours that nobody changed are left out, so that they stay ours. */
export const entriesOf = (cases: readonly RequirementCase[]): RequirementCaseEntry[] =>
  cases.map((one) => ({ id: one.id, on: one.on, ...(one.isOwn || one.isReworded ? formOfCase(one) : {}) }))

export const switched = (cases: readonly RequirementCase[], id: string, on: boolean): RequirementCase[] => cases.map((one) => (one.id === id ? { ...one, on } : one))

/** The case at another place, counted from 0; the same list when it stands there already. */
export function movedTo(cases: readonly RequirementCase[], id: string, to: number): readonly RequirementCase[] {
  const from = cases.findIndex((one) => one.id === id)
  const place = Math.max(0, Math.min(cases.length - 1, to))
  if (from === -1 || from === place) return cases
  const rest = cases.filter((one) => one.id !== id)
  return [...rest.slice(0, place), cases[from]!, ...rest.slice(place)]
}

/** Where a key on the grip of a case takes it, or null for a key that moves nothing. */
export function placeOfKey(key: string, at: number, count: number): number | null {
  const to = key === 'ArrowUp' ? at - 1 : key === 'ArrowDown' ? at + 1 : key === 'Home' ? 0 : key === 'End' ? count - 1 : null
  return to === null || to < 0 || to >= count || to === at ? null : to
}

export const without = (cases: readonly RequirementCase[], id: string): RequirementCase[] => cases.filter((one) => one.id !== id)

/**
 * With an own case at the end, a new one or one that was deleted. One that is there already is written anew where it
 * stands: it was saved, only the answer was lost.
 */
export function withOwn(cases: readonly RequirementCase[], id: string, form: CaseForm): RequirementCase[] {
  const one: RequirementCase = { id, on: true, isOwn: true, isReworded: false, ...trimmed(form) }
  return cases.some((x) => x.id === id) ? cases.map((x) => (x.id === id ? one : x)) : [...cases, one]
}

export const reworded = (cases: readonly RequirementCase[], id: string, form: CaseForm): RequirementCase[] =>
  cases.map((one) => (one.id === id ? { ...one, ...trimmed(form), isReworded: !one.isOwn } : one))

/** Our words again: the entry goes out without any. */
export const withOurWords = (cases: readonly RequirementCase[], id: string): RequirementCase[] => cases.map((one) => (one.id === id ? { ...one, isReworded: false } : one))

export const ownCount = (cases: readonly RequirementCase[]): number => cases.filter((one) => one.isOwn).length

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
function trimmed(form: CaseForm): CaseForm {
  return { name: oneLine(form.name), question: oneLine(form.question), example: oneLine(form.example), notNeeded: oneLine(form.notNeeded) }
}

export type CaseField = keyof CaseForm
export const CASE_FIELD_CHARS: Record<CaseField, number> = { name: L.nameChars, question: L.questionChars, example: L.exampleChars, notNeeded: L.notNeededChars }
const sameName = (name: string) => oneLine(name).normalize('NFKC').toLowerCase()

/** What is wrong with the words of a case, by field. `id`: the case that they are for (its own name is no second one). */
export function caseFaults(form: CaseForm, cases: readonly Pick<RequirementCase, 'id' | 'name'>[], id: string | null): Partial<Record<CaseField, { key: string; values?: Record<string, number> }>> {
  const words = trimmed(form)
  const faults: ReturnType<typeof caseFaults> = {}
  for (const field of ['name', 'question', 'example', 'notNeeded'] as const) {
    const over = Array.from(words[field]).length - CASE_FIELD_CHARS[field]
    if (over > 0) faults[field] = { key: 'specs.project.cases.tooLong', values: { max: CASE_FIELD_CHARS[field], count: over } }
  }
  if (!words.name) faults.name = { key: 'specs.project.cases.nameMissing' }
  else if (cases.some((one) => one.id !== id && sameName(one.name) === sameName(words.name))) faults.name = { key: 'specs.project.cases.nameTaken' }
  if (!words.question) faults.question = { key: 'specs.project.cases.questionMissing' }
  return faults
}

/** Whether somebody else changed the list since the page read it. */
export const isStaleList = (error: unknown): boolean => codeOf(error) === 'stale_revision'

export function casesProblem(error: unknown): SpecsProblem {
  return isStaleList(error) ? { key: 'specs.project.cases.changedMeanwhile' } : specsProblem(error)
}

/** The sentence under the list that says whose it is, and what else can be done with it. */
export function whoseList(list: Pick<RequirementCaseList, 'from' | 'above'>, scope: CasesScope): { key: string; giveUp: string | null } {
  if (scope === 'org') return list.from === 'product' ? { key: 'specs.project.cases.whose.orgOurs', giveUp: null } : { key: 'specs.project.cases.whose.org', giveUp: 'specs.project.cases.giveUp.ours' }
  if (list.from === 'product') return { key: 'specs.project.cases.whose.ours', giveUp: null }
  if (list.from === 'organisation') return { key: 'specs.project.cases.whose.followsOrg', giveUp: null }
  return { key: 'specs.project.cases.whose.project', giveUp: list.above === 'organisation' ? 'specs.project.cases.giveUp.org' : 'specs.project.cases.giveUp.ours' }
}
