/** What a person writes for a budget, and the setting `budgets.<name>` that becomes of it (docs/agents/budgets.md). */
import type { TextKey } from '../i18n/index.ts'
import type { OwnBudget, What } from './words.ts'
import { readAmount } from './words.ts'

export interface BudgetDraft {
  for: OwnBudget['for']
  package: string
  /** `package/agent` */
  agent: string
  amount: string
  what: What
  per: OwnBudget['per']
  atEnd: OwnBudget['atEnd']
}
export type DraftField = 'package' | 'agent' | 'amount'
export type Problems = Partial<Record<DraftField, TextKey>>

export const EMPTY_DRAFT: BudgetDraft = { for: 'area', package: '', agent: '', amount: '', what: 'money', per: 'day', atEnd: 'wait' }

/** `amount`: the limit as the person writes numbers. */
export const draftOf = ({ for: whom, package: pkg, agent, what, per, atEnd }: OwnBudget, amount: string): BudgetDraft => ({ for: whom, package: pkg ?? '', agent: agent === null ? '' : `${pkg}/${agent}`, amount, what, per, atEnd })

/** As the settings file writes it. */
export type BudgetValue = Pick<OwnBudget, 'for' | 'per' | 'atEnd'> & { package?: string; agent?: string; money?: string; tokens?: number; runs?: number }

export function valueOf(draft: BudgetDraft): { value: BudgetValue } | { problems: Problems } {
  const problems: Problems = {}
  const [ofAgent, agent] = draft.agent.split('/')
  if (draft.for === 'package' && draft.package === '') problems.package = 'budgets.form.package.missing'
  if (draft.for === 'agent' && !agent) problems.agent = 'budgets.form.agent.missing'
  const read = readAmount(draft.what, draft.amount)
  if (!read.ok) problems.amount = amountProblem(draft.what, read.problem)
  if (!read.ok || Object.keys(problems).length > 0) return { problems }
  return {
    value: {
      for: draft.for, ...(draft.for === 'package' && { package: draft.package }), ...(draft.for === 'agent' && { package: ofAgent, agent }), per: draft.per,
      ...(draft.what === 'money' ? { money: read.amount } : { [draft.what]: Number(read.amount) }), atEnd: draft.atEnd,
    },
  }
}

export const amountProblem = (what: What, problem: 'missing' | 'unclear' | 'wrong'): TextKey =>
  problem === 'missing' ? 'budgets.form.amount.missing' : problem === 'unclear' ? 'inbox.field.unclear' : what === 'money' ? 'budgets.form.amount.money' : 'budgets.form.amount.whole'

const MOST_SIGNS = 64

/** The name of a new budget says what it is, `help-desk-day`, because the settings file and the record have it. `taken`: names that a budget has or had, whose history another one shall not go on with. */
export function newName({ for: whom, package: pkg = '', agent = '', per }: Pick<BudgetValue, 'for' | 'package' | 'agent' | 'per'>, taken: ReadonlySet<string>): string {
  const whose = { area: 'area', package: pkg, other_packages: 'other-packages', agent: `${pkg}-${agent}`, person: 'each-person', access_key: 'each-key' }[whom]
  const named = (more: string): string => `${whose.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '').slice(0, MOST_SIGNS - per.length - more.length - 1)}-${per}${more}`
  for (let count = 1; ; count++) {
    const name = named(count === 1 ? '' : `-${count}`)
    if (!taken.has(name)) return name
  }
}
