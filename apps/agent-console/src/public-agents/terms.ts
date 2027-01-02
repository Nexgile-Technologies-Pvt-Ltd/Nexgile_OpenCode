/** What an administrator says when they open an agent for people without an account: where it stands, how much it may do and cost in a day (#2177). */
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'
import { MOST_TERMS, PUBLIC_NAME, siteOf } from '@nexgile/agent-spec/public-window'
import type { ApiError, CallInput } from '../api/client.ts'
import type { TextKey, TextValues } from '../i18n/index.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'
import type { Choice, Opened, OpenedAgent } from './words.ts'

type Body = Omit<NonNullable<CallInput<'public_agents.open'>['body']>, 'package' | 'agent' | 'reason'>
export type NumberField = 'perVisitor' | 'perNetwork' | 'forAll' | 'dayUsd' | 'keepDays'
export type TermField = 'name' | 'doors' | 'sites' | NumberField
/** As it is typed. */
export type TermsDraft = Record<'name' | 'sites' | NumberField, string> & { byLink: boolean; byWindow: boolean; byA2a: boolean }
export interface Problem {
  text: TextKey
  values?: TextValues
}
export type Problems = Partial<Record<TermField, Problem>>

const FIELDS: readonly TermField[] = ['doors', 'sites', 'name', 'perVisitor', 'perNetwork', 'forAll', 'dayUsd', 'keepDays']

export const newDraft = (usual: Opened['usual'], choice: Choice | undefined, taken: readonly string[]): TermsDraft => ({
  name: freeName(choice?.agent ?? '', taken), byLink: false, byWindow: true, byA2a: false, sites: '',
  perVisitor: String(usual.perVisitor), perNetwork: String(usual.perNetwork), forAll: '', dayUsd: usual.dayUsd, keepDays: String(Math.min(usual.keepDays, choice?.keepDays ?? usual.keepDays)),
})
export const draftOf = ({ name, byLink, byWindow, byA2a, sites, perVisitor, perNetwork, forAll, dayUsd, keepDays }: OpenedAgent): TermsDraft => ({
  name, byLink, byWindow, byA2a, sites: sites.join('\n'), perVisitor: String(perVisitor), perNetwork: String(perNetwork), forAll: forAll === null ? '' : String(forAll), dayUsd: clearOf(dayUsd), keepDays: String(keepDays),
})

/** Two packages can have an agent of the same name. */
export function freeName(agent: string, taken: readonly string[]): string {
  const name = agent.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-+|-+$/g, '').slice(0, 60)
  if (!taken.includes(name)) return name
  for (let n = 2; ; n++) if (!taken.includes(`${name}-${n}`)) return `${name}-${n}`
}

export const sitesIn = (typed: string): string[] => typed.split(/[\s,;]+/).filter((one) => one !== '')

/** `10`, `10.5` or, as people write it in Germany, `10,50`. */
const amountIn = (typed: string): string | null => {
  const text = typed.trim().replace(',', '.')
  return /^\d{1,6}(?:\.\d{1,6})?$/.test(text) && Number(text) > 0 && Number(text) <= MOST_TERMS.dayUsd ? text : null
}
function wholeIn(typed: string, most: number): number | null {
  const number = wholeNumberOf(typed)
  return number !== null && number >= 1 && number <= most ? number : null
}

/** The terms for the Runtime, or what is not right yet, by the name of its field. */
export function termsIn(draft: TermsDraft): { terms: Body } | { problems: Problems } {
  const problems: Problems = {}
  const name = draft.name.trim()
  if (!PUBLIC_NAME.test(name)) problems.name = { text: 'public.wrong.name' }
  if (!draft.byLink && !draft.byWindow && !draft.byA2a) problems.doors = { text: 'public.wrong.doors' }
  const sites = sitesIn(draft.sites)
  const strange = sites.find((one) => siteOf(one) === null)
  if (draft.byWindow) {
    if (sites.length === 0) problems.sites = { text: 'public.wrong.sites.none' }
    else if (strange !== undefined) problems.sites = { text: 'public.wrong.sites', values: { site: strange } }
    else if (sites.length > MOST_TERMS.sites) problems.sites = { text: 'public.wrong.sites.many', values: { most: MOST_TERMS.sites } }
  }
  const whole = (field: Exclude<NumberField, 'dayUsd'>): number => {
    const read = wholeIn(draft[field], MOST_TERMS[field])
    if (read === null) problems[field] = { text: 'public.wrong.number', values: { most: MOST_TERMS[field] } }
    return read ?? 0
  }
  const [perVisitor, perNetwork, keepDays] = [whole('perVisitor'), whole('perNetwork'), whole('keepDays')]
  const forAll = draft.forAll.trim() === '' ? null : whole('forAll')
  const dayUsd = amountIn(draft.dayUsd)
  if (isUnclear(draft.dayUsd.trim())) problems.dayUsd = { text: 'inbox.field.unclear' }
  else if (dayUsd === null) problems.dayUsd = { text: 'public.wrong.amount' }
  if (Object.keys(problems).length > 0) return { problems }
  // what somebody typed for a window that they do not want is not kept, and what is wrong in it holds nothing up
  return { terms: { name, byLink: draft.byLink, byWindow: draft.byWindow, byA2a: draft.byA2a, sites: draft.byWindow ? sites : [], perVisitor, perNetwork, forAll, dayUsd: dayUsd!, keepDays } }
}
export const firstOf = (problems: Problems): TermField | undefined => FIELDS.find((field) => problems[field] !== undefined)

/** What the Runtime found that the page does not know. */
export const problemsOf = (error: Pick<ApiError, 'fields'>): Problems =>
  error.fields.some(({ field, code }) => field === 'name' && code === 'taken') ? { name: { text: 'public.wrong.name.taken' } } : {}

/** Whether an opened agent has these terms: for a page that has got no answer. */
export function hasTerms(one: OpenedAgent, terms: Body): boolean {
  const sites = (all: readonly string[]): string => all.map((site) => siteOf(site)).toSorted().join()
  return (['name', 'byLink', 'byWindow', 'byA2a', 'perVisitor', 'perNetwork', 'forAll', 'keepDays'] as const).every((field) => one[field] === terms[field]) && Number(one.dayUsd) === Number(terms.dayUsd) && sites(one.sites) === sites(terms.sites)
}
