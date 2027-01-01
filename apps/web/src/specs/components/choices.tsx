/**
 * What a form offers to choose from, read when it opens. A list that could not be read is no empty list: the form says so, with Retry, and
 * keeps what was chosen before. Whoever takes the one for the other says "there are none", or that the chosen ones were deleted.
 * The same holds for a warning before a step that cannot be taken back: one that could not be read is no "nothing to warn of".
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'

const NOT_READ = {
  alarmAddress: 'specs.project.notRead.alarmAddress',
  apis: 'specs.project.notRead.apis',
  approvalTemplates: 'specs.project.notRead.approvalTemplates',
  automations: 'specs.project.notRead.automations',
  begunWork: 'specs.project.notRead.begunWork',
  changeRequests: 'specs.project.notRead.changeRequests',
  choices: 'specs.project.notRead.choices',
  codePlaces: 'specs.project.notRead.codePlaces',
  connections: 'specs.project.notRead.connections',
  designCategories: 'specs.project.notRead.designCategories',
  documents: 'specs.project.notRead.documents',
  features: 'specs.project.notRead.features',
  files: 'specs.project.notRead.files',
  impact: 'specs.project.notRead.impact',
  openCases: 'specs.project.notRead.openCases',
  overlaps: 'specs.project.notRead.overlaps',
  people: 'specs.project.notRead.people',
  quality: 'specs.project.notRead.quality',
  releases: 'specs.project.notRead.releases',
  repositories: 'specs.project.notRead.repositories',
  specs: 'specs.project.notRead.specs',
  standards: 'specs.project.notRead.standards',
  themes: 'specs.project.notRead.themes',
  topics: 'specs.project.notRead.topics',
} as const

/** What a list that could not be read is called. */
export type ChoiceOf = keyof typeof NOT_READ

export interface Choices<T> {
  /** null: not read yet, or not read at all. */
  items: readonly T[] | null
  problem: SpecsProblem | null
  again(): void
  set(items: readonly T[]): void
}

/** A part of the product that is switched off. */
const OFF: ReadonlySet<string> = new Set(['web.flags.disabled', 'specs.project.errors.disabled'])

/** The sentence that says which list is missing; why the reading failed stays with it, so that it is made again once the server answers. */
export const notRead = (of: ChoiceOf, error: unknown): SpecsProblem => {
  const problem = specsProblem(error)
  return { ...problem, key: NOT_READ[of], values: undefined, ...(OFF.has(problem.key) ? { gone: true } : {}) }
}

/** Whoever may not see a list (a guest, somebody with a part of the project) has nothing to miss in it: for them it is empty, as it was made. So it is for everybody while the part it belongs to is switched off. */
export const isNotTheirs = (problem: SpecsProblem): boolean => problem.notAllowed === true || problem.gone === true

/** One thing that a page reads beside what it is about. */
export interface Reading<T> {
  /** null: not read yet, not read at all, or not theirs to see. */
  value: T | null
  problem: SpecsProblem | null
  again(): void
  set(value: T): void
}

/** `read` null: nothing is asked for. Another `read` is another reading: what the one before answered never shows under it. */
export function useReading<T>(of: ChoiceOf, read: (() => Promise<T>) | null, ofOthers: T | null = null): Reading<T> {
  const [held, setHeld] = useState<{ read: typeof read; value: T | null; problem: SpecsProblem | null }>({ read, value: null, problem: null })
  const turn = useRef(0)
  const others = useRef(ofOthers)
  const again = useCallback(() => {
    const mine = ++turn.current
    const show = (value: T | null, problem: SpecsProblem | null) => mine === turn.current && setHeld({ read, value, problem })
    show(null, null)
    read?.().then((value) => show(value, null), (error: unknown) => {
      const problem = notRead(of, error)
      if (isNotTheirs(problem)) show(others.current, null)
      else show(null, problem)
    })
  }, [of, read])
  useEffect(() => {
    again()
    return () => {
      turn.current += 1
    }
  }, [again])
  const set = useCallback((value: T) => {
    turn.current += 1
    setHeld({ read, value, problem: null })
  }, [read])
  const isOther = held.read !== read
  return { value: isOther ? null : held.value, problem: isOther ? null : held.problem, again, set }
}

const NOTHING: readonly never[] = []

/** A list to choose from. */
export function useChoices<T>(of: ChoiceOf, read: (() => Promise<readonly T[]>) | null): Choices<T> {
  const { value, ...rest } = useReading<readonly T[]>(of, read, NOTHING)
  return { items: value, ...rest }
}

/** In place of the choice, or of the warning: nothing while all is well. */
export function NotRead({ choices }: { choices: Pick<Choices<unknown>, 'problem' | 'again'> }) {
  return <SpecsProblemNotice problem={choices.problem} onRetry={choices.again} />
}

/** The same for a warning that a store of its own reads. */
export function WarningNotRead({ of, error, again }: { of: ChoiceOf; error: unknown; again(): void }) {
  const problem = notRead(of, error)
  return isNotTheirs(problem) ? null : <NotRead choices={{ problem, again }} />
}
