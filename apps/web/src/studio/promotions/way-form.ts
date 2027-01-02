/** The form of a way of the organisation, without React (BLD-9): what a new one begins with, what is wrong with what somebody typed, and what is sent. */
import type { TFunction } from 'i18next'
import { studioBranchNameProblem, STUDIO_WAY_LIMITS as L, type StudioWay, type StudioWayWrite } from '@nexgile/platform-client'
import { isGroup, isText } from '../unsent'

export interface StepForm {
  /** Of a step that is there already. */
  id: string | null
  /** Stays the same while somebody moves the steps. */
  key: string
  name: string
  branch: 'others' | 'main' | 'named'
  branchName: string
  tests: boolean
  second: boolean
  /** Empty: no judge has to say anything. */
  judge: string
  people: string[]
  title: string
  /** `<runtime> <area>` */
  places: string[]
}
export interface WayForm {
  name: string
  isDefault: boolean
  steps: StepForm[]
}

export const placeKey = ({ runtimeId, area }: { runtimeId: string; area: string }): string => `${runtimeId} ${area}`
const EMPTY = { id: null, tests: false, second: false, judge: '', people: [], title: '', places: [], branchName: '' }
export const newStep = (key: string): StepForm => ({ ...EMPTY, key, name: '', branch: 'named' })

/** A new one begins as most are: development, test, live. */
export function formOf(t: TFunction, way: StudioWay | null, isFirst: boolean): WayForm {
  if (way === null) {
    return {
      name: t('studio.ways.new.name'), isDefault: isFirst,
      steps: [
        { ...EMPTY, key: 'a', name: t('studio.ways.new.development'), branch: 'others' },
        { ...EMPTY, key: 'b', name: t('studio.ways.new.test'), branch: 'main', tests: true, second: true },
        { ...EMPTY, key: 'c', name: t('studio.ways.new.live'), branch: 'named', branchName: 'release', tests: true, second: true },
      ],
    }
  }
  return {
    name: way.name, isDefault: way.isDefault,
    steps: way.steps.map(({ id, name, branch, needs, places }) => ({
      id, key: id, name, branch: branch.kind, branchName: branch.kind === 'named' ? branch.name : '', tests: needs.tests, second: needs.second, judge: needs.judge === null ? '' : String(needs.judge),
      people: needs.people.map((person) => person.id), title: needs.title ?? '', places: places.map(placeKey),
    })),
  }
}
const isStep = (step: unknown): boolean =>
  isGroup(step) && (step.id === null || isText(step.id)) && [step.key, step.name, step.branch, step.branchName, step.judge, step.title].every(isText) && typeof step.tests === 'boolean' && typeof step.second === 'boolean'
  && [step.people, step.places].every((all) => Array.isArray(all) && all.every(isText))
/** A tab that is open since before an update may have kept it in another form. */
export const isWayForm = (kept: unknown): kept is WayForm => isGroup(kept) && isText(kept.name) && typeof kept.isDefault === 'boolean' && Array.isArray(kept.steps) && kept.steps.every(isStep)

/** The number that somebody typed, also with a comma. Undefined: it is none, or not between 0 and 100. */
export function leastOf(typed: string): number | null | undefined {
  const text = typed.normalize('NFKC').trim().replace(',', '.')
  if (text === '') return null
  const value = /^\d{1,3}(?:\.\d{1,3})?$/.test(text) ? Number(text) : Number.NaN
  return value >= 0 && value <= 100 ? value : undefined
}

const same = (one: string, other: string): boolean => one.trim().normalize('NFC').toLowerCase() === other.trim().normalize('NFC').toLowerCase()
/** What is wrong, by the field: `name`, `<key>.name`, `<key>.branch`, `<key>.judge`, `<key>.title`. */
export function faultsOf({ name, steps }: WayForm): ReadonlyMap<string, string> {
  const faults = new Map<string, string>()
  if (name.trim() === '') faults.set('name', 'studio.ways.fault.name')
  steps.forEach((step, at) => {
    const before = steps.slice(0, at)
    if (step.name.trim() === '') faults.set(`${step.key}.name`, 'studio.ways.fault.name')
    else if (before.some((one) => same(one.name, step.name))) faults.set(`${step.key}.name`, 'studio.ways.fault.sameName')
    if (step.branch === 'named' && studioBranchNameProblem(step.branchName.trim())) faults.set(`${step.key}.branch`, 'studio.ways.fault.branch')
    else if (at > 0 && before.some((one, place) => place > 0 && one.branch === step.branch && (step.branch !== 'named' || same(one.branchName, step.branchName)))) faults.set(`${step.key}.branch`, 'studio.ways.fault.sameBranch')
    if (at > 0 && leastOf(step.judge) === undefined) faults.set(`${step.key}.judge`, 'studio.ways.fault.judge')
    if (at > 0 && step.title.trim() !== '' && step.people.length === 0) faults.set(`${step.key}.title`, 'studio.ways.fault.title')
  })
  return faults
}

export function writeOf({ name, isDefault, steps }: WayForm): StudioWayWrite {
  return {
    name: name.trim(), isDefault,
    steps: steps.map((step, at) => ({
      id: step.id, name: step.name.trim(), branch: at === 0 ? { kind: 'others' } : step.branch === 'named' ? { kind: 'named', name: step.branchName.trim() } : { kind: 'main' },
      needs: at === 0 ? { tests: false, second: false, title: null, judge: null, people: [] } : { tests: step.tests, second: step.second, title: step.title.trim() || null, judge: leastOf(step.judge) ?? null, people: step.people },
      places: step.places.map((place) => ({ runtimeId: place.slice(0, place.indexOf(' ')), area: place.slice(place.indexOf(' ') + 1) })),
    })),
  }
}
/** The form with a step at another place. The first one stays the first: it is every branch that is no step of its own. */
export function moved({ steps, ...form }: WayForm, from: number, to: number): WayForm {
  if (from < 1 || to < 1 || to >= steps.length) return { ...form, steps }
  const next = [...steps]
  next.splice(to, 0, ...next.splice(from, 1))
  return { ...form, steps: next }
}
export const MOST_STEPS = L.stepsMost
export const LEAST_STEPS = L.stepsLeast
