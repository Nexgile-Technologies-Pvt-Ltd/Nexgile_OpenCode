/** What a person writes for a budget, and the setting `budgets.<name>` that becomes of it (docs/agents/budgets.md). */
import { EMAIL, listOf } from '../alerts/addresses.ts'
import type { TextKey } from '../i18n/index.ts'
import type { OwnBudget, What } from './words.ts'
import { readAmount } from './words.ts'

/** What the form offers: one person and one access key alone, beside each of them. */
export const FOR_IN_FORM = ['area', 'package', 'other_packages', 'agent', 'person', 'one_person', 'access_key', 'one_key'] as const
export type ForInForm = (typeof FOR_IN_FORM)[number]
type SettingFor = OwnBudget['for']
const FOR_OF: Partial<Record<ForInForm, SettingFor>> = { one_person: 'person', one_key: 'access_key' }

export interface BudgetDraft {
  for: ForInForm
  package: string
  /** `package/agent` */
  agent: string
  /** Of one for a single person or a single access key. */
  whose: { id: string; name: string } | null
  amount: string
  what: What
  per: OwnBudget['per']
  atEnd: OwnBudget['atEnd']
  /** A run at work asks too, before each question to a model. */
  asksCalls: boolean
  says: string
  isTelling: boolean
  roles: readonly string[]
  /** Addresses, one below the other or with commas. */
  people: string
}
export type DraftField = 'package' | 'agent' | 'whose' | 'amount' | 'says' | 'who' | 'people'
export type Problems = Partial<Record<DraftField, TextKey>>

export const EMPTY_DRAFT: BudgetDraft = { for: 'area', package: '', agent: '', whose: null, amount: '', what: 'money', per: 'day', atEnd: 'wait', asksCalls: true, says: '', isTelling: false, roles: ['administrator'], people: '' }

/** `amount`: the limit as the person writes numbers. */
export const draftOf = ({ for: whom, package: pkg, agent, whose, what, per, atEnd, asks, says, tell }: OwnBudget, amount: string): BudgetDraft => ({
  for: whose === null ? whom : whom === 'person' ? 'one_person' : 'one_key', package: pkg ?? '', agent: agent === null ? '' : `${pkg}/${agent}`, whose: whose && { id: whose.id, name: whose.name ?? '' }, amount, what, per, atEnd,
  // of one that never asks there is nothing to say, and with another end it would ask
  asksCalls: asks === 'calls' || !mayAskCalls({ what, atEnd }), says: says ?? '', isTelling: tell !== null, roles: tell?.roles ?? EMPTY_DRAFT.roles, people: (tell?.people ?? []).join('\n'),
})

/** As the settings file writes it. */
export type BudgetValue = Pick<OwnBudget, 'per' | 'atEnd'> & { for: SettingFor; package?: string; agent?: string; person?: string; key?: string; money?: string; tokens?: number; runs?: number; asks?: OwnBudget['asks']; says?: string; tell?: { roles?: string[]; people?: string[] } }

/** A question to a model is no run, and one that only warns holds nothing back. */
export const mayAskCalls = ({ what, atEnd }: Pick<BudgetDraft, 'what' | 'atEnd'>): boolean => what !== 'runs' && atEnd !== 'warn'
/** Zero closes. */
export const closes = ({ what, amount }: Pick<BudgetDraft, 'what' | 'amount'>): boolean => {
  const read = readAmount(what, amount, { mayClose: true })
  return read.ok && Number(read.amount) === 0
}
const MOST_SAID = 200

export function valueOf(draft: BudgetDraft): { value: BudgetValue } | { problems: Problems } {
  const problems: Problems = {}
  const [ofAgent, agent] = draft.agent.split('/')
  if (draft.for === 'package' && draft.package === '') problems.package = 'budgets.form.package.missing'
  if (draft.for === 'agent' && !agent) problems.agent = 'budgets.form.agent.missing'
  const isOne = draft.for === 'one_person' || draft.for === 'one_key'
  if (isOne && draft.whose === null) problems.whose = draft.for === 'one_person' ? 'budgets.form.person.missing' : 'budgets.form.key.missing'
  const read = readAmount(draft.what, draft.amount, { mayClose: true })
  if (!read.ok) problems.amount = amountProblem(draft.what, read.problem, { mayClose: true })
  const isClosing = closes(draft)
  const says = draft.says.trim()
  if (isClosing && says === '') problems.says = 'budgets.form.says.missing'
  if (says.length > MOST_SAID) problems.says = 'budgets.form.says.long'
  const people = listOf(draft.people)
  const isTelling = draft.isTelling && !isClosing
  if (isTelling && draft.roles.length + people.length === 0) problems.who = 'alerts.form.who.missing'
  if (isTelling && people.some((one) => !EMAIL.test(one))) problems.people = 'alerts.form.people.wrong'
  if (!read.ok || Object.keys(problems).length > 0) return { problems }
  // what is closed refuses, and there is nothing to ask before a question to a model that a run at work could wait for
  const atEnd = isClosing ? 'refuse' : draft.atEnd
  return {
    value: {
      for: FOR_OF[draft.for] ?? (draft.for as SettingFor), ...(draft.for === 'package' && { package: draft.package }), ...(draft.for === 'agent' && { package: ofAgent, agent }), ...(draft.for === 'one_person' && { person: draft.whose!.id }), ...(draft.for === 'one_key' && { key: draft.whose!.id }), per: draft.per,
      ...(draft.what === 'money' ? { money: read.amount } : { [draft.what]: Number(read.amount) }), atEnd, ...(mayAskCalls({ what: draft.what, atEnd }) && { asks: draft.asksCalls ? 'calls' : 'starts' }),
      ...(says !== '' && atEnd !== 'warn' && { says }), ...(isTelling && { tell: { ...(draft.roles.length > 0 && { roles: [...draft.roles] }), ...(people.length > 0 && { people }) } }),
    },
  }
}

/** `mayClose`: zero has a meaning there. */
export const amountProblem = (what: What, problem: 'missing' | 'unclear' | 'wrong', { mayClose = false }: { mayClose?: boolean } = {}): TextKey =>
  problem === 'missing' ? 'budgets.form.amount.missing' : problem === 'unclear' ? 'inbox.field.unclear' : `budgets.${mayClose ? 'form' : 'give'}.amount.${what === 'money' ? 'money' : 'whole'}`

const MOST_SIGNS = 64

/** The name of a new budget says what it is, `help-desk-day`, because the settings file and the record have it. `taken`: names that a budget has or had, whose history another one shall not go on with. */
export function newName({ for: whom, package: pkg = '', agent = '', person, key, per: time }: Pick<BudgetValue, 'for' | 'package' | 'agent' | 'person' | 'key' | 'per'>, taken: ReadonlySet<string>): string {
  const per = time.replaceAll('_', '-')
  const whose = { area: 'area', package: pkg, other_packages: 'other-packages', agent: `${pkg}-${agent}`, person: person === undefined ? 'each-person' : 'one-person', access_key: key === undefined ? 'each-key' : 'one-key' }[whom]
  const named = (more: string): string => `${whose.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '').slice(0, MOST_SIGNS - per.length - more.length - 1)}-${per}${more}`
  for (let count = 1; ; count++) {
    const name = named(count === 1 ? '' : `-${count}`)
    if (!taken.has(name)) return name
  }
}
