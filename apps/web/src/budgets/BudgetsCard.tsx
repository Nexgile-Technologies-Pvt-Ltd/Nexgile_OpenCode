/**
 * "Budgets" of Settings > Usage and plan (CTL-1, docs/cloud/budgets.md), for whoever may see the use of the organisation, while `cloud.person_budgets` is on:
 *
 * - the organisation's month: what is used, of how much, and what it will have cost at its end, with the kinds of work it went to;
 * - each budget in one line: of each person, of the people with an exception (by name, page by page), of the kinds of work;
 * - the budgets of groups (`GroupsCard.tsx`), what people ask for (`RequestsCard.tsx`), what they get without asking (`RuleCard.tsx`), and the report of what
 *   it went to (`ReportCard.tsx`), all CTL-2;
 * - who is warned or at the end now, and what a person reads at the end;
 * - what each person used this month (`EachPerson.tsx`, CTL-12);
 * - models that nobody knows a price for, and use that a workspace never reported.
 *
 * Whoever may manage them adds, changes and removes them in `BudgetDialog.tsx`. What others do meanwhile shows within half a minute.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Trash2, Wallet } from 'lucide-react'
import { BUDGET_PEOPLE_PAGE, memberAllows, type Budget, type BudgetList, type GroupBudget, type PersonBudget } from '@nexgile/platform-client'
import { budgetEndWords } from '@nexgile/shared/budgets'
import { formatList, formatNumber, zoneName } from '../format'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { serverNow } from '../server-clock'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { LoadFailed } from '../settings/components/LoadFailed'
import { OlderWorkspaces } from '../settings/components/OlderWorkspaces'
import { SettingsCard } from '../settings/components/SettingsCard'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePagedList } from '../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { nameProps } from '../shell/display'
import { useToldApartInOrg } from '../settings/told-apart-in-org'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { BudgetDialog } from './BudgetDialog'
import { EachPerson } from './EachPerson'
import { GroupBudgetDialog } from './GroupBudgetDialog'
import { GroupsCard } from './GroupsCard'
import type { GroupForm } from './groups-model'
import { Bar, BOX, IconButton, StateChip } from './parts'
import { ReportCard } from './ReportCard'
import { RequestsCard } from './RequestsCard'
import { RuleCard } from './RuleCard'
import { amountWords, BUDGETS_FLAG, budgetProblem, budgetRows, forWords, monthOf, newBudgetForm, renewWords, usd, WORK_KEYS, type BudgetForm } from './model'

const REFRESH_MS = 30_000

export function BudgetsCard() {
  const org = useCurrentOrg()
  return useSetFlag(BUDGETS_FLAG, org.orgId) ? <Loaded key={org.orgId} /> : null
}

type Open = { kind: 'form'; budget: Budget | null; start?: Partial<BudgetForm> } | { kind: 'remove'; budget: Budget } | { kind: 'group'; start?: Partial<GroupForm> }

function Loaded() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const mayManage = memberAllows(org, 'budget.manage')
  const params = { orgId: org.orgId }
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), 250)
  const { state, reload, refresh } = useLoaded(`budgets:${org.orgId}`, () => platform.call('budgets.list', { params }))
  const [exceptions, people] = usePagedList<Budget>(
    `budgets:${org.orgId}:${asked}`,
    cursor => platform.call('budgets.people', { params, query: { ...(asked ? { q: asked } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: budget => budget.id, quiet: true },
  )
  // the limit of one person, and not the one of somebody who is called the same
  const list = useToldApartInOrg(org.orgId, state.status === 'ready' ? state.data : null, !org.personal && state.status === 'ready')
  const ofPeople = useToldApartInOrg(org.orgId, exceptions.items, !org.personal && exceptions.items.length > 0)
  const [open, setOpen] = useState<Open | null>(null)
  // a budget of a group that was made in the dialog of all budgets
  const [version, setVersion] = useState(0)
  const readAgain = () => {
    refresh()
    void people.refresh()
  }
  usePeriodicRefresh(readAgain, REFRESH_MS)
  const add = () => setOpen({ kind: 'form', budget: null, start: org.personal ? { scope: 'organization', period: 'month' } : {} })

  return (
    <SettingsCard
      icon={Wallet}
      id={`${id}-budgets`}
      title={t('web.budgets.title')}
      subtitle={t('web.budgets.subtitle')}
      toolbar={mayManage && state.status === 'ready' ? <div className="flex lg:justify-end"><PrimaryButton onClick={add} data-budget-add="">{t('web.budgets.add')}</PrimaryButton></div> : undefined}
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="budgets" />}
      {state.status === 'ready' && (
        <BudgetsView
          list={list ?? state.data}
          each={org.personal ? null : <EachPerson orgId={org.orgId} />}
          report={<ReportCard orgId={org.orgId} timeZone={state.data.timeZone} isPersonal={org.personal} />}
          groups={org.personal ? null : <GroupsCard orgId={org.orgId} mayManage={mayManage} version={version} onChanged={readAgain} />}
          asks={org.personal ? null : <><RequestsCard orgId={org.orgId} onAnswered={() => { readAgain(); setVersion(v => v + 1) }} /><RuleCard orgId={org.orgId} mayManage={mayManage} /></>}
          exceptions={ofPeople}
          people={{ search, onSearch: setSearch, isLoading: exceptions.status === 'loading', failed: exceptions.status === 'error' ? () => void people.load() : null, more: exceptions.hasMore ? () => void people.loadMore() : null, isLoadingMore: exceptions.loadingMore }}
          onChange={mayManage ? budget => setOpen({ kind: 'form', budget }) : null}
          onRemove={mayManage ? budget => setOpen({ kind: 'remove', budget }) : null}
          onAddMonth={mayManage ? () => setOpen({ kind: 'form', budget: null, start: { scope: 'organization', period: 'month' } }) : null}
        />
      )}
      {open?.kind === 'form' && state.status === 'ready' && (
        <BudgetDialog
          key={open.budget?.id ?? 'new'}
          orgId={org.orgId}
          isPersonal={org.personal}
          budget={open.budget}
          start={newBudgetForm(open.start)}
          known={[...state.data.budgets, ...exceptions.items]}
          onSaved={() => { setOpen(null); readAgain() }}
          onChangeInstead={budget => setOpen({ kind: 'form', budget })}
          onGroup={typed => setOpen({ kind: 'group', start: { work: typed.work, period: typed.period, amount: typed.amount, warn: typed.warn } })}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'group' && <NewGroupBudget orgId={org.orgId} start={open.start} onSaved={() => { setOpen(null); readAgain(); setVersion(v => v + 1) }} onClose={() => setOpen(null)} />}
      {open?.kind === 'remove' && <RemoveDialog budget={open.budget} onDone={() => { setOpen(null); readAgain() }} onClose={() => setOpen(null)} />}
    </SettingsCard>
  )
}

/** A budget of a group from the dialog of all budgets; when there is such a one already, that one. */
function NewGroupBudget({ orgId, start, onSaved, onClose }: { orgId: string; start?: Partial<GroupForm>; onSaved(): void; onClose(): void }) {
  const [budget, setBudget] = useState<GroupBudget | null>(null)
  return <GroupBudgetDialog key={budget?.id ?? 'new'} orgId={orgId} budget={budget} start={start} known={[]} onSaved={onSaved} onChangeInstead={setBudget} onClose={onClose} />
}

function RemoveDialog({ budget, onDone, onClose }: { budget: Budget; onDone(): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  return (
    <ConfirmDialog
      name="budget-remove"
      danger
      title={t('web.budgets.remove.title')}
      description={
        <>
          <p className="wrap-anywhere">{t('web.budgets.remove.which', { budget: forWords(budget, t), amount: amountWords(budget, i18n.language, t) })}</p>
          <p>{t(budget.scope === 'person' ? 'web.budgets.remove.exception' : 'web.budgets.remove.description')}</p>
        </>
      }
      confirmLabel={t('web.budgets.remove.confirm')}
      busyLabel={t('web.budgets.remove.busy')}
      describe={budgetProblem}
      onConfirm={async () => {
        await platform.call('budgets.delete', { params: { orgId: org.orgId, budgetId: budget.id }, query: { expectedVersion: budget.version } })
        onDone()
      }}
      onClose={onClose}
    />
  )
}

interface PeopleView { search: string; onSearch(text: string): void; isLoading: boolean; failed: (() => void) | null; more: (() => void) | null; isLoadingMore: boolean }

export function BudgetsView({ list, exceptions, people, each = null, groups = null, report = null, asks = null, onChange, onRemove, onAddMonth }: { list: BudgetList; /** What each person used; nothing in a space of one person. */ each?: ReactNode; /** CTL-2: the budgets of groups, the report, and the requests with the rule for them. */ groups?: ReactNode; report?: ReactNode; asks?: ReactNode; exceptions: readonly Budget[]; people: PeopleView; onChange: ((budget: Budget) => void) | null; onRemove: ((budget: Budget) => void) | null; onAddMonth: (() => void) | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <div className="grid min-w-0 gap-4 @4xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]" data-budgets="">
      <div className="flex min-w-0 flex-col gap-4">
        <div className={BOX}>
          <Month list={list} onChange={onChange} onAdd={onAddMonth} />
          <BudgetTable list={list} exceptions={exceptions} people={people} onChange={onChange} onRemove={onRemove} />
        </div>
        {groups}
        <OlderWorkspaces older={list.older} />
        {list.withoutPrice.length > 0 && (
          <Notice tone="info"><span data-budgets-no-price="">{t('web.budgets.withoutPrice', { count: list.withoutPrice.length, models: formatList(list.withoutPrice, { locale }) })}</span></Notice>
        )}
        {list.unreportedUsd >= 0.005 && <Notice tone="info"><span data-budgets-unreported="">{t('web.budgets.unreported', { amount: usd(list.unreportedUsd, locale, t) })}</span></Notice>}
        {report}
        {each}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {asks}
        <Near near={list.near} timeZone={list.timeZone} />
        <Preview list={list} exceptions={exceptions} canAsk={asks !== null} />
      </div>
    </div>
  )
}

/** The organisation's month, with its budget or without one. */
function Month({ list, onChange, onAdd }: { list: BudgetList; onChange: ((budget: Budget) => void) | null; onAdd: (() => void) | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const budget = monthOf(list)
  const used = budget?.usedUsd ?? list.month.usedUsd
  const forecast = budget ? budget.forecastUsd : list.month.forecastUsd
  const works = list.month.byWork.filter(w => w.usedUsd > 0)
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-budget-month={budget?.id ?? ''} data-budget-state={budget?.state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-label font-semibold">{t('web.budgets.month.title')}</h3>
        {budget && onChange && <SecondaryButton onClick={() => onChange(budget)} data-budget-change={budget.id} aria-describedby={id}>{t('web.budgets.change')}</SecondaryButton>}
        {!budget && onAdd && <SecondaryButton onClick={onAdd} data-budget-month-add="">{t('web.budgets.month.set')}</SecondaryButton>}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-title font-semibold tabular-nums" data-budget-used="">{usd(used, locale, t)}</span>
        <span className="min-w-0 flex-1 basis-40 text-label-sm text-secondary">
          {budget ? t('web.budgets.month.of', { amount: usd(budget.amountUsd ?? 0, locale, t) }) : t('web.budgets.month.noBudget')}
          {forecast !== null && ` · ${t('web.budgets.month.forecast', { amount: usd(forecast, locale, t) })}`}
        </span>
        {budget && <span className="text-label-sm text-secondary">{t('web.budgets.month.warnAt', { percent: budget.warnPercent })}</span>}
      </p>
      {budget && <Bar used={budget.usedUsd} amount={budget.amountUsd} state={budget.state} warn={budget.warnPercent} />}
      {budget && budget.state !== 'ok' && <p className="text-label-sm"><StateChip state={budget.state} /></p>}
      {works.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-label-sm text-secondary" aria-label={t('web.budgets.month.byWork')} data-budget-works="">
          {works.map(w => <li key={w.work} data-budget-work={w.work}>{t(WORK_KEYS[w.work])} <span className="tabular-nums text-foreground">{usd(w.usedUsd, locale, t)}</span></li>)}
        </ul>
      )}
    </section>
  )
}

const HEAD = 'px-3 py-2 font-medium'
const CELL = 'px-3 py-2 align-top'
/** On a phone the amount and what happens at the end stand under the name. */
const WIDE_ONLY = '@max-xl:hidden'

function BudgetTable({ list, exceptions, people, onChange, onRemove }: { list: BudgetList; exceptions: readonly Budget[]; people: PeopleView; onChange: ((budget: Budget) => void) | null; onRemove: ((budget: Budget) => void) | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const rows = budgetRows(list, exceptions)
  const isSearching = people.search.trim() !== ''
  const now = serverNow()
  if (rows.length === 0 && list.exceptions === 0) {
    return <p className="mt-4 border-t border-border pt-4 text-label-sm text-secondary" data-budgets-empty="">{t(onChange ? 'web.budgets.table.empty' : 'web.budgets.table.emptyToRead')}</p>
  }
  return (
    <div className="mt-4 flex min-w-0 flex-col gap-3">
      {(list.exceptions > 5 || isSearching) && <ListSearch isWide label={t('web.budgets.table.search')} value={people.search} onChange={people.onSearch} />}
      <div className="relative overflow-x-auto rounded-md border border-border" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
        <table className="w-full border-collapse text-left text-label-sm" data-budget-rows={rows.length}>
          <caption id={`${id}-caption`} className="sr-only">{t('web.budgets.table.caption')}</caption>
          <thead className="bg-sunken text-secondary">
            <tr>
              <th scope="col" className={HEAD}>{t('web.budgets.table.for')}</th>
              <th scope="col" className={`${HEAD} ${WIDE_ONLY}`}>{t('web.budgets.table.amount')}</th>
              <th scope="col" className={HEAD}>{t('web.budgets.table.used')}</th>
              <th scope="col" className={`${HEAD} ${WIDE_ONLY}`}>{t('web.budgets.table.atEnd')}</th>
              {onChange && <th scope="col" className={HEAD}><span className="sr-only">{t('web.budgets.table.actions')}</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(b => <Row key={b.id} budget={b} timeZone={list.timeZone} now={now} locale={locale} onChange={onChange} onRemove={onRemove} />)}
          </tbody>
        </table>
        {isSearching && !people.isLoading && !people.failed && exceptions.length === 0 && <p className="px-3 py-2 text-label-sm text-secondary" role="status">{t('web.budgets.table.nobody')}</p>}
      </div>
      {people.failed && <p className="flex flex-wrap items-center gap-2 text-label-sm" role="alert">{t('web.budgets.table.failed')} <SecondaryButton onClick={people.failed}>{t('cloud.common.retry')}</SecondaryButton></p>}
      {people.more && (
        <div className="flex flex-wrap items-center gap-3 text-label-sm text-secondary">
          <SecondaryButton onClick={people.more} aria-disabled={people.isLoadingMore} data-budgets-more="">{t(people.isLoadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>
          {!isSearching && <span>{t('web.budgets.table.shown', { shown: formatNumber(exceptions.length, { locale }), total: formatNumber(Math.max(list.exceptions, BUDGET_PEOPLE_PAGE + 1), { locale }) })}</span>}
        </div>
      )}
      <p className="text-label-sm text-secondary">{t('web.budgets.table.hint', { zone: zoneName(list.timeZone) })}</p>
    </div>
  )
}

function Row({ budget, timeZone, now, locale, onChange, onRemove }: { budget: Budget; timeZone: string; now: number; locale: string; onChange: ((budget: Budget) => void) | null; onRemove: ((budget: Budget) => void) | null }) {
  const { t } = useTranslation()
  const name = forWords(budget, t)
  const used = usd(budget.usedUsd, locale, t)
  const { people } = budget
  const amount = amountWords(budget, locale, t)
  const atEnd = budget.amountUsd === null ? t('web.budgets.atEnd.never') : t('web.budgets.atEnd.stops')
  const renews = budget.amountUsd === null ? null : renewWords(budget.resetsAt, timeZone, locale, t, now)
  return (
    <tr className="border-t border-border" data-budget={budget.id} data-budget-scope={budget.scope} data-budget-for={budget.work} data-budget-period={budget.period} data-budget-state={budget.state}>
      <th scope="row" className={`${CELL} min-w-28 max-w-64 font-medium wrap-anywhere`}>
        <span {...nameProps(name)} />
        {budget.scope === 'person' && <span className="block font-normal text-secondary">{t('web.budgets.exception')}</span>}
        <span className="hidden font-normal text-secondary @max-xl:block" data-budget-narrow="">{amount}{renews && <span className="block">{renews}</span>}</span>
      </th>
      <td className={`${CELL} ${WIDE_ONLY} whitespace-nowrap tabular-nums`}>{amount}</td>
      <td className={`${CELL} tabular-nums`}>
        <span className="whitespace-nowrap">{budget.scope === 'each_person' ? t('web.budgets.most', { amount: used }) : used}</span>{' '}
        {people ? (people.warned + people.ended > 0 && <span className="block text-secondary">{t('web.budgets.peopleNear', { warned: formatNumber(people.warned, { locale }), ended: formatNumber(people.ended, { locale }) })}</span>) : <StateChip state={budget.state} />}
      </td>
      <td className={`${CELL} ${WIDE_ONLY} min-w-28`}>
        {atEnd}
        {renews && <span className="block text-secondary">{renews}</span>}
      </td>
      {onChange && (
        <td className="py-0.5 pr-1 align-top whitespace-nowrap text-right">
          {/* On a phone one below the other, so that both are seen without moving the table */}
          <span className="inline-flex @max-sm:flex-col">
            <IconButton label={t('web.budgets.changeOf', { budget: name })} onClick={() => onChange(budget)} data-budget-change={budget.id}><Pencil aria-hidden="true" className="size-4" /></IconButton>
            {onRemove && <IconButton label={t('web.budgets.removeOf', { budget: name })} onClick={() => onRemove(budget)} data-budget-remove={budget.id}><Trash2 aria-hidden="true" className="size-4" /></IconButton>}
          </span>
        </td>
      )}
    </tr>
  )
}

/** Whoever is warned or at the end now. */
function Near({ near, timeZone }: { near: readonly PersonBudget[]; timeZone: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const now = serverNow()
  return (
    <section aria-labelledby={id} className={`${BOX} flex flex-col gap-2`} data-budgets-near={near.length}>
      <h3 id={id} className="text-label font-semibold">{t('web.budgets.near.title')}</h3>
      {near.length === 0 ? <p className="text-label-sm text-secondary">{t('web.budgets.near.nobody')}</p> : (
        <ul className="flex flex-col divide-y divide-border text-label-sm">
          {near.map(p => (
            <li key={`${p.budgetId}:${p.user.id}`} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0" data-budget-near={p.user.id}>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 font-medium wrap-anywhere" {...nameProps(p.user.name.trim() || t('web.budgets.somebody'))} />
                <StateChip state={p.state} />
              </span>
              <span className="text-secondary tabular-nums">
                {t('web.budgets.near.used', { used: usd(p.usedUsd, locale, t), amount: amountWords(p, locale, t) })}
                {p.work !== 'all' && ` · ${t(WORK_KEYS[p.work])}`}
                {p.state === 'ended' && ` · ${renewWords(p.resetsAt, timeZone, locale, t, now)}`}
              </span>
              <Bar used={p.usedUsd} amount={p.amountUsd} state={p.state} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The words that a person at their end reads in the chat, for the amount that most people have. */
function Preview({ list, exceptions, canAsk }: { list: BudgetList; exceptions: readonly Budget[]; canAsk: boolean }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const shown = list.budgets.find(b => b.scope === 'each_person') ?? exceptions.find(b => b.amountUsd !== null) ?? monthOf(list) ?? list.budgets[0]
  if (!shown) return null
  const { title, text } = budgetEndWords(
    { scope: shown.scope === 'organization' ? 'organization' : 'person', work: shown.work, period: shown.period, amountUsd: shown.scope === 'organization' ? null : shown.amountUsd, resetsAt: shown.resetsAt, timeZone: list.timeZone, isCut: true },
    { say: (key, values) => t(key, values), language: i18n.language || 'en', isOwn: true, now: new Date(serverNow()) },
  )
  return (
    <section aria-labelledby={id} className={`${BOX} flex flex-col gap-2`} data-budgets-preview="">
      <h3 id={id} className="text-label font-semibold">{t('web.budgets.preview.title')}</h3>
      <div className="rounded-md border border-border bg-raised p-3">
        <p className="text-label-sm font-medium">{title}</p>
        <p className="mt-0.5 text-label-sm text-secondary">{text}</p>
        {/* As it looks in a chat: a picture of the buttons, which do nothing here */}
        <p aria-hidden="true" className="mt-2 flex flex-wrap gap-2 text-label-sm font-medium" data-budgets-preview-buttons="">
          {canAsk && <span className="rounded-md bg-accent-solid px-2.5 py-1 text-on-accent">{t('chat.budgetEnd.askForMore')}</span>}
          <span className="rounded-md border border-border px-2.5 py-1">{t('chat.budgetEnd.freeModel')}</span>
        </p>
      </div>
      <p className="text-label-sm text-secondary">{t('web.budgets.preview.freeModel')}</p>
    </section>
  )
}
