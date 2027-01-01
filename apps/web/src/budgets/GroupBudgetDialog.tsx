/**
 * Adds a budget for a group, or changes one (CTL-2): which group, one amount for its people together or one for each of them, for which work, how much, and who
 * decides when somebody asks for more. Which group it is, how it counts and for which work cannot be changed afterwards: that is another budget. When somebody
 * else saved meanwhile, nothing is overwritten: the page says so, reads the budget again, and keeps what was typed.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BUDGET_PERIODS, BUDGET_WORKS, GROUP_BUDGET_LIMITS, SPEND_WORKS, type BudgetPeriod, type BudgetWork, type GroupBudget, type GroupsFound, type Member } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { GroupsLink } from '../groups/GroupsLink'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { useSettled } from '../settings/components/use-settled'
import { reportSettingsProblem } from '../settings/settings-crash'
import { nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { PersonInput } from '../specs/components/PersonPicker'
import { useOrgPeople } from '../specs/hooks/useOrgPeople'
import { groupBudgetWords, groupCreateBody, groupFormOf, groupProblem, groupProblems, groupUpdateBody, newGroupForm, reloadedGroupForm, workWords, type GroupField, type GroupForm } from './groups-model'
import { amountOf, PERIOD_KEYS, usd, type BudgetProblem } from './model'

const FIELDS: readonly GroupField[] = ['group', 'amount', 'warn']
const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const nobody: ReadonlySet<string> = new Set()

export interface GroupBudgetDialogProps {
  orgId: string
  budget: GroupBudget | null
  /** What a new one begins with. */
  start?: Partial<GroupForm>
  /** The budgets that the page knows, to say at once that there is such a one. */
  known: readonly GroupBudget[]
  onSaved(): void
  onChangeInstead(budget: GroupBudget): void
  onClose(): void
}

export function GroupBudgetDialog({ orgId, budget, start, known, onSaved, onChangeInstead, onClose }: GroupBudgetDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [base, setBase] = useState(budget)
  const [form, setForm] = useState<GroupForm>(() => (budget ? groupFormOf(budget) : { ...newGroupForm(), ...start }))
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<BudgetProblem | null>(null)
  const people = useOrgPeople(platform, orgId)
  const isNew = base === null
  const problems = groupProblems(form, locale)
  const words = (field: GroupField) => (asked && problems[field] ? t(problems[field].key, problems[field].values) : undefined)
  const same = isNew && form.group ? known.find(b => b.group.id === form.group!.id && b.share === form.share && b.work === form.work && (b.share === 'each' || b.period === form.period)) : undefined
  const exists = same ? same.id : problem?.exists

  function change(next: Partial<GroupForm>) {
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
      const found = groupProblem(error)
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
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    if (same) return
    void run(async () => {
      if (!base) await platform.call('budgets.groups.create', { params: { orgId }, body: groupCreateBody(form) })
      else {
        const body = groupUpdateBody(form, base)
        if (body) await platform.call('budgets.groups.update', { params: { orgId, budgetId: base.id }, body })
      }
      onSaved()
    })
  }

  /** The budget as it stands now, by the name of its group. */
  async function readNow(budgetId: string, name: string): Promise<GroupBudget | null> {
    let cursor: string | undefined
    do {
      const page = await platform.call('budgets.groups', { params: { orgId }, query: { q: name.slice(0, 200), ...(cursor ? { cursor } : {}) } })
      const found = page.items.find(b => b.id === budgetId)
      if (found) return found
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return null
  }
  const gone = () => setProblem({ key: 'web.budgets.form.gone', gone: true })
  const reload = () => run(async () => {
    if (!base) return
    const now = await readNow(base.id, base.group.name)
    if (!now) return gone()
    setForm(reloadedGroupForm(form, base, now))
    setBase(now)
  })
  const changeInstead = (budgetId: string) => run(async () => {
    const there = same ?? (form.group && (await readNow(budgetId, form.group.name)))
    if (there) onChangeInstead(there)
    else gone()
  })

  const amount = amountOf(form.amount)
  // what is used in the period that goes on holds for the new amount at once; each person's own use stands on another page
  const isUsed = base?.share === 'shared' && base.period === form.period && amount !== null && base.usedUsd >= amount && (base.usedUsd > 0 || amount === 0)
  const owner = form.owner && people.status === 'ready' ? (people.value.people.find(p => p.userId === form.owner!.userId) ?? null) : null

  return (
    <SettingsDialog
      name="group-budget"
      wide
      scrollBody
      title={t(isNew ? 'web.budgets.groups.form.addTitle' : 'web.budgets.groups.form.changeTitle')}
      description={base ? <p className="font-medium wrap-anywhere">{groupBudgetWords(base, t)}</p> : undefined}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || exists !== undefined} aria-disabled={busy || exists !== undefined} data-group-budget-save="">{t(busy ? 'web.budgets.form.saving' : 'web.budgets.form.save')}</PrimaryButton>
        </>
      }
    >
      {isNew && <GroupChoice orgId={orgId} id={`${id}-group`} value={form.group} busy={busy} problem={words('group')} onChange={group => change({ group })} />}
      {isNew && (
        <fieldset className="flex min-w-0 flex-col gap-1.5 text-label-sm" disabled={busy}>
          <legend className="mb-1.5 font-medium">{t('web.budgets.groups.form.share')}</legend>
          {(['shared', 'each'] as const).map(share => (
            <label key={share} className="flex items-start gap-2">
              <input type="radio" name={`${id}-share`} value={share} checked={form.share === share} onChange={() => change({ share })} className="mt-0.5 size-4 shrink-0 accent-accent" data-group-share-choice={share} />
              <span>{t(share === 'shared' ? 'web.budgets.groups.form.shared' : 'web.budgets.groups.form.each')}<span className="block text-secondary">{t(share === 'shared' ? 'web.budgets.groups.form.sharedHint' : 'web.budgets.groups.form.eachHint')}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {isNew && (
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.budgets.form.work')}</span>
          <select value={form.work} disabled={busy} onChange={event => change({ work: event.target.value as BudgetWork })} className={SELECT} data-group-work="">
            {[...BUDGET_WORKS.filter(w => w === 'all'), ...SPEND_WORKS].map(w => <option key={w} value={w}>{workWords(w, t)}</option>)}
          </select>
        </label>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id={`${id}-amount`} label={t('web.budgets.form.amount')} value={form.amount} disabled={busy} inputMode="decimal" autoComplete="off" error={words('amount')} onChange={event => change({ amount: event.target.value })} data-group-amount="" />
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.budgets.form.period')}</span>
          <select value={form.period} disabled={busy} onChange={event => change({ period: event.target.value as BudgetPeriod })} className={SELECT} data-group-period="">
            {BUDGET_PERIODS.map(p => <option key={p} value={p}>{t(PERIOD_KEYS[p].name)}</option>)}
          </select>
        </label>
      </div>
      <TextField id={`${id}-warn`} label={t('web.budgets.form.warn')} hint={t('web.budgets.groups.form.warnHint')} value={form.warn} disabled={busy} inputMode="numeric" autoComplete="off" error={words('warn')} onChange={event => change({ warn: event.target.value })} data-group-warn="" />
      <PersonInput<Member>
        people={people}
        exclude={nobody}
        busy={busy}
        label={t('web.budgets.groups.form.owner')}
        value={owner}
        onChange={next => change({ owner: next ? { userId: next.userId, name: next.displayName || next.email || '' } : null })}
        hint={t('web.budgets.groups.form.ownerHint')}
      />
      {isUsed && <p role="status" className="rounded-md bg-sunken px-3 py-2 text-label-sm" data-group-used-already="">{t('web.budgets.form.usedAlready', { used: usd(base.usedUsd, locale, t), amount: usd(amount, locale, t) })}</p>}
      {exists !== undefined && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-label-sm" data-group-exists="">
          <span>{t('web.budgets.form.exists')}</span>
          <SecondaryButton onClick={() => void changeInstead(exists)} disabled={busy}>{t('web.budgets.form.changeInstead')}</SecondaryButton>
        </div>
      )}
      {problem && !problem.exists && (
        <div className="flex flex-col items-start gap-2">
          <ProblemNotice problem={problem} />
          {problem.isConflict && <SecondaryButton onClick={() => void reload()} disabled={busy} data-group-reload="">{t('web.budgets.form.reload')}</SecondaryButton>}
        </div>
      )}
    </SettingsDialog>
  )
}

/** The groups to choose from: at most twenty at once, the others by their names. */
function GroupChoice({ orgId, id, value, busy, problem, onChange }: { orgId: string; id: string; value: GroupForm['group']; busy: boolean; problem?: string; onChange(group: GroupForm['group']): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [search, setSearch] = useState('')
  const q = useSettled(search.trim(), 250)
  const { state, reload } = useLoaded<GroupsFound>(`find-groups:${orgId}:${q}`, () => platform.call('budgets.groups.find', { params: { orgId }, query: q ? { q } : {} }))
  const found = state.status === 'ready' ? state.data : null
  const isMany = (found?.more ?? false) || search !== ''
  // the chosen one stays in sight while others are looked for
  const groups = found ? [...(value && !found.groups.some(g => g.id === value.id) ? [{ ...value, people: null }] : []), ...found.groups] : []
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 text-label-sm" disabled={busy} aria-describedby={problem ? `${id}-problem` : undefined}>
      <legend className="mb-1.5 font-medium">{t('web.budgets.groups.table.group')}</legend>
      {isMany && <ListSearch label={t('web.budgets.groups.search')} value={search} onChange={setSearch} />}
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="find-groups" />}
      {found && found.groups.length === 0 && <p role="status" className="text-secondary" data-no-groups="">{t(q ? 'web.budgets.groups.nothingFound' : 'web.budgets.groups.form.noGroups')}</p>}
      {found && found.groups.length === 0 && !q && <GroupsLink />}
      {groups.length > 0 && (
        <div className="flex max-h-48 min-w-0 flex-col overflow-y-auto rounded-md border border-border" data-group-choice={groups.length} tabIndex={-1}>
          {groups.map((g, i) => (
            <label key={g.id} className="flex items-center gap-2 px-3 py-2 hover:bg-fill-hover">
              <input id={i === 0 ? id : undefined} type="radio" name={id} value={g.id} checked={value?.id === g.id} onChange={() => onChange({ id: g.id, name: g.name, fromDirectory: g.fromDirectory })} className="size-4 shrink-0 accent-accent" data-group-option={g.name} />
              <span className="min-w-0 flex-1 wrap-anywhere"><span {...nameProps(g.name, 256)} />{g.fromDirectory && <span className="text-secondary"> · {t('web.budgets.groups.fromDirectory')}</span>}</span>
              {g.people !== null && <span className="shrink-0 text-secondary tabular-nums">{t('web.budgets.groups.peopleCount', { count: g.people, number: formatNumber(g.people, { locale }) })}</span>}
            </label>
          ))}
        </div>
      )}
      {found?.more && !q && <p className="text-secondary">{t('web.budgets.groups.form.more', { count: GROUP_BUDGET_LIMITS.found })}</p>}
      {problem && <p id={`${id}-problem`} role="alert" className="text-destructive">{problem}</p>}
    </fieldset>
  )
}
