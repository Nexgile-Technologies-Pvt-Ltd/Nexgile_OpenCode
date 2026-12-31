/**
 * Adds a budget or changes one (CTL-1). What a budget is for, and which work it counts, cannot be changed afterwards: that is another budget. Whoever
 * makes one that is there already is offered to change that one. When somebody else saved meanwhile, nothing is overwritten: the page says so, reads the
 * budget again, and keeps what was typed.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BUDGET_PERIODS, BUDGET_WORKS, SPEND_WORKS, type Budget, type BudgetScope, type BudgetWork, type Member } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { reportSettingsProblem } from '../settings/settings-crash'
import { platform } from '../shell/platform'
import { PersonInput } from '../specs/components/PersonPicker'
import { useOrgPeople } from '../specs/hooks/useOrgPeople'
import { amountOf, budgetProblem, budgetProblems, createBody, forWords, formOf, PERIOD_KEYS, reloadedForm, sameBudget, updateBody, usd, WORK_KEYS, type BudgetField, type BudgetForm, type BudgetProblem } from './model'

export interface BudgetDialogProps {
  orgId: string
  /** A personal space holds one person: its budget is the only one there can be. */
  isPersonal: boolean
  /** The budget to change; null for a new one. */
  budget: Budget | null
  start: BudgetForm
  /** The budgets that the page knows, to say at once that there is such a one. */
  known: readonly Budget[]
  onSaved(): void
  onChangeInstead(budget: Budget): void
  /** Somebody chooses that it is for a group, which is another form; it begins with what was typed. */
  onGroup?(typed: BudgetForm): void
  onClose(): void
}

const SCOPES: ReadonlyArray<{ value: BudgetScope; key: string }> = [
  { value: 'each_person', key: 'web.budgets.form.scope.eachPerson' },
  { value: 'person', key: 'web.budgets.form.scope.person' },
  { value: 'organization', key: 'web.budgets.form.scope.organisation' },
]
const FIELDS: readonly BudgetField[] = ['person', 'amount', 'warn']
const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const nobody: ReadonlySet<string> = new Set()

export function BudgetDialog({ orgId, isPersonal, budget, start, known, onSaved, onChangeInstead, onGroup, onClose }: BudgetDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [base, setBase] = useState(budget)
  const [form, setForm] = useState<BudgetForm>(() => (budget ? formOf(budget) : start))
  const [person, setPerson] = useState<Member | null>(null)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const who = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<BudgetProblem | null>(null)
  const isNew = base === null
  const people = useOrgPeople(platform, orgId, isNew && form.scope === 'person')
  const problems = budgetProblems(form, locale)
  const shown = asked ? problems : {}
  const same = isNew ? sameBudget(form, known) : undefined
  const words = (field: BudgetField) => (shown[field] ? t(shown[field].key, shown[field].values) : undefined)

  function change(next: Partial<BudgetForm>) {
    setForm(current => ({ ...current, ...next }))
    if (problem && !problem.isConflict) setProblem(null)
  }

  async function run(work: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      const found = budgetProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'usage')
      if (!found.silent) setProblem(found)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function submit() {
    setAsked(true)
    const first = FIELDS.find(field => problems[field])
    if (first) {
      if (first === 'person') who.current?.focus()
      else document.getElementById(`${id}-${first}`)?.focus()
      return
    }
    if (same) return
    void run(async () => {
      if (!base) await platform.call('budgets.create', { params: { orgId }, body: createBody(form) })
      else {
        const body = updateBody(form, base)
        if (body) await platform.call('budgets.update', { params: { orgId, budgetId: base.id }, body })
      }
      onSaved()
    })
  }

  /** The budget as it stands now: from the list, or among the exceptions by the name of its person. */
  async function readNow(budgetId: string, name: string | undefined): Promise<Budget | null> {
    const { budgets } = await platform.call('budgets.list', { params: { orgId } })
    const listed = budgets.find(b => b.id === budgetId)
    if (listed || !name) return listed ?? null
    let cursor: string | undefined
    do {
      const page: { items: Budget[]; nextCursor: string | null } = await platform.call('budgets.people', { params: { orgId }, query: { q: name.slice(0, 200), ...(cursor ? { cursor } : {}) } })
      const found = page.items.find(b => b.id === budgetId)
      if (found) return found
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return null
  }

  const reload = () => run(async () => {
    if (!base) return
    const now = await readNow(base.id, base.user?.name)
    if (!now) return setProblem({ key: 'web.budgets.form.gone', gone: true })
    setForm(reloadedForm(form, base, now))
    setBase(now)
  })
  const changeInstead = (budgetId: string) => run(async () => {
    const there = same ?? (await readNow(budgetId, form.person?.name))
    if (there) onChangeInstead(there)
    else setProblem({ key: 'web.budgets.form.gone', gone: true })
  })

  const exists = same ? same.id : problem?.exists
  const amount = form.isFree ? null : amountOf(form.amount)
  // what is used in the period that goes on holds for the new amount at once
  const isUsed = base !== null && base.period === form.period && amount !== null && base.usedUsd >= amount && (base.usedUsd > 0 || amount === 0)

  return (
    <SettingsDialog
      name="budget"
      wide
      title={t(isNew ? 'web.budgets.form.addTitle' : 'web.budgets.form.changeTitle')}
      description={base ? <p className="font-medium wrap-anywhere">{forWords(base, t)}</p> : undefined}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || exists !== undefined} aria-disabled={busy || exists !== undefined} data-budget-save="">{t(busy ? 'web.budgets.form.saving' : 'web.budgets.form.save')}</PrimaryButton>
        </>
      }
    >
      {isNew && !isPersonal && (
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.budgets.form.scope')}</span>
          <select value={form.scope} disabled={busy} onChange={event => (event.target.value === 'group' ? onGroup?.(form) : change({ scope: event.target.value as BudgetScope }))} className={SELECT} data-budget-scope-field="">
            {SCOPES.map(s => <option key={s.value} value={s.value}>{t(s.key)}</option>)}
            {onGroup && <option value="group">{t('web.budgets.form.scope.group')}</option>}
          </select>
        </label>
      )}
      {isNew && form.scope === 'person' && (
        <PersonInput<Member>
          people={people}
          exclude={nobody}
          busy={busy}
          label={t('web.budgets.form.person')}
          value={person}
          onChange={next => { setPerson(next); change({ person: next ? { userId: next.userId, name: next.displayName || next.email || '' } : null }) }}
          hint={t('web.budgets.form.personHint')}
          problem={words('person')}
          inputRef={who}
        />
      )}
      {isNew && (
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.budgets.form.work')}</span>
          <select value={form.work} disabled={busy} onChange={event => change({ work: event.target.value as BudgetWork })} className={SELECT} data-budget-work-field="">
            {[...BUDGET_WORKS.filter(w => w === 'all'), ...SPEND_WORKS].map(w => <option key={w} value={w}>{t(w === 'all' ? 'web.budgets.work.all' : WORK_KEYS[w])}</option>)}
          </select>
        </label>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id={`${id}-amount`}
          label={t('web.budgets.form.amount')}
          value={form.amount}
          disabled={busy || (form.scope === 'person' && form.isFree)}
          inputMode="decimal"
          autoComplete="off"
          error={words('amount')}
          onChange={event => change({ amount: event.target.value })}
          data-budget-amount-field=""
        />
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.budgets.form.period')}</span>
          <select value={form.period} disabled={busy} onChange={event => change({ period: event.target.value as BudgetForm['period'] })} className={SELECT} data-budget-period-field="">
            {BUDGET_PERIODS.map(p => <option key={p} value={p}>{t(PERIOD_KEYS[p].name)}</option>)}
          </select>
        </label>
      </div>
      {form.scope === 'person' && (
        <label className="flex items-start gap-2 text-label-sm">
          <input type="checkbox" checked={form.isFree} disabled={busy} onChange={event => change({ isFree: event.target.checked })} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-budget-free-field="" />
          <span>{t('web.budgets.form.noLimit')}</span>
        </label>
      )}
      <TextField
        id={`${id}-warn`}
        label={t('web.budgets.form.warn')}
        hint={t('web.budgets.form.warnHint')}
        value={form.warn}
        disabled={busy}
        inputMode="numeric"
        autoComplete="off"
        error={words('warn')}
        onChange={event => change({ warn: event.target.value })}
        className="max-w-32"
        data-budget-warn-field=""
      />
      <p className="text-label-sm text-secondary">{t('web.budgets.form.whatHappens')}</p>
      {isUsed && <p className="rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" role="status" data-budget-used-already="">{t('web.budgets.form.usedAlready', { used: usd(base.usedUsd, locale, t), amount: budgetAmount(amount, locale) })}</p>}
      {exists !== undefined ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-budget-exists="">
          <span>{t('web.budgets.form.exists')}</span>
          <SecondaryButton onClick={() => void changeInstead(exists)} disabled={busy}>{t('web.budgets.form.changeInstead')}</SecondaryButton>
        </div>
      ) : problem?.isConflict ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-budget-conflict="">
          <span>{t(problem.key)}</span>
          <SecondaryButton onClick={() => void reload()} disabled={busy}>{t('web.budgets.form.reload')}</SecondaryButton>
        </div>
      ) : (
        <ProblemNotice problem={problem} inline />
      )}
    </SettingsDialog>
  )
}
