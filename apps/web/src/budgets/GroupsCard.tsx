/**
 * "Groups" of Settings > Usage and plan (CTL-2, docs/cloud/budgets.md, "Groups"): the budgets of the groups of an organisation, by name and page by page, how
 * much of each is used, and who decides about it; and the people who are in several groups, with the one that counts.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Pencil, Trash2 } from 'lucide-react'
import type { GroupBudget, GroupBudgetList, PersonOfGroups } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList, useSaidBeside } from '../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { useToldApartInOrg } from '../settings/told-apart-in-org'
import { apart, nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { GroupBudgetDialog } from './GroupBudgetDialog'
import { groupBudgetWords, groupProblem, howWords, wholeOf, workWords } from './groups-model'
import { PERIOD_KEYS, usd } from './model'
import { Bar, BOX, IconButton, StateChip } from './parts'
import { useReportFile } from './report-file'

const REFRESH_MS = 30_000
const SEARCH_FROM = 8
const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

type Open = { kind: 'form'; budget: GroupBudget | null } | { kind: 'remove'; budget: GroupBudget }

/** `onChanged`: a budget of a group changed what holds for people, which other parts of the page show too. `version`: it changed elsewhere on the page. */
export function GroupsCard({ orgId, mayManage, version, onChanged }: { orgId: string; mayManage: boolean; version: number; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Open | null>(null)
  const q = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<GroupBudget, GroupBudgetList>(
    `group-budgets:${orgId}:${q}`,
    cursor => platform.call('budgets.groups', { params: { orgId }, query: { ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: budget => budget.id, quiet: true },
  )
  const items = useToldApartInOrg(orgId, snapshot.items, snapshot.items.length > 0)
  const head = useSaidBeside(snapshot)
  usePeriodicRefresh(() => void list.refresh(), REFRESH_MS)
  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    void list.refresh()
  }, [version, list])
  const file = useReportFile(orgId)
  const done = () => {
    setOpen(null)
    void list.refresh()
    onChanged()
  }
  const isEmpty = snapshot.status === 'ready' && snapshot.items.length === 0
  return (
    <section aria-labelledby={id} className={`${BOX} flex flex-col gap-3 text-label-sm`} data-group-budgets={head?.total ?? ''}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-label font-semibold">{t('web.budgets.groups.title')}</h3>
        <span className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => void file.save('group')} disabled={file.isBusy} aria-busy={file.isBusy} aria-describedby={id} className="gap-1.5" data-group-file="">
            <Download aria-hidden="true" className="size-3.5" />{t(file.isBusy ? 'web.budgets.report.saving' : 'web.budgets.report.file')}
          </SecondaryButton>
          {mayManage && <SecondaryButton onClick={() => setOpen({ kind: 'form', budget: null })} data-group-budget-add="">{t('web.budgets.groups.add')}</SecondaryButton>}
        </span>
      </div>
      {file.problem && <ProblemNotice problem={file.problem} />}
      {((head?.total ?? 0) > SEARCH_FROM || search !== '') && <ListSearch label={t('web.budgets.groups.search')} value={search} onChange={setSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="group-budgets" />}
      {isEmpty && <p role="status" className="text-secondary" data-group-budgets-empty="">{t(q ? 'web.budgets.groups.nothingFound' : mayManage ? 'web.budgets.groups.empty' : 'web.budgets.groups.emptyToRead')}</p>}
      {snapshot.items.length > 0 && (
        <GroupTable budgets={items} labelledBy={id} onChange={mayManage ? budget => setOpen({ kind: 'form', budget }) : null} onRemove={mayManage ? budget => setOpen({ kind: 'remove', budget }) : null} />
      )}
      {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-group-budgets-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
      {(head?.several ?? 0) > 0 && <Several orgId={orgId} count={head!.several} mayManage={mayManage} onChosen={() => { void list.refresh(); onChanged() }} />}
      {open?.kind === 'form' && <GroupBudgetDialog key={open.budget?.id ?? 'new'} orgId={orgId} budget={open.budget} known={snapshot.items} onSaved={done} onChangeInstead={budget => setOpen({ kind: 'form', budget })} onClose={() => setOpen(null)} />}
      {open?.kind === 'remove' && <RemoveDialog orgId={orgId} budget={open.budget} onDone={done} onClose={() => setOpen(null)} />}
    </section>
  )
}

function RemoveDialog({ orgId, budget, onDone, onClose }: { orgId: string; budget: GroupBudget; onDone(): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  return (
    <ConfirmDialog
      name="group-budget-remove"
      danger
      title={t('web.budgets.remove.title')}
      description={
        <>
          <p className="wrap-anywhere">{t('web.budgets.remove.which', { budget: groupBudgetWords(budget, t), amount: howWords(budget, i18n.language || 'en', t) })}</p>
          <p>{t(budget.share === 'each' ? 'web.budgets.groups.remove.each' : 'web.budgets.groups.remove.shared')}</p>
        </>
      }
      confirmLabel={t('web.budgets.remove.confirm')}
      busyLabel={t('web.budgets.remove.busy')}
      describe={groupProblem}
      onConfirm={async () => {
        await platform.call('budgets.groups.delete', { params: { orgId, budgetId: budget.id }, query: { expectedVersion: budget.version } })
        onDone()
      }}
      onClose={onClose}
    />
  )
}

const HEAD = 'px-3 py-2 font-medium'
const CELL = 'px-3 py-2 align-top'
/** On a phone how it counts and who decides stand under the name. */
const WIDE_ONLY = '@max-xl:hidden'

/** The budgets of groups in lines, for whoever manages them and for whoever looks after some. */
export function GroupTable({ budgets, labelledBy, onChange, onRemove }: { budgets: readonly GroupBudget[]; labelledBy: string; onChange: ((budget: GroupBudget) => void) | null; onRemove: ((budget: GroupBudget) => void) | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <div className="relative overflow-x-auto rounded-md border border-border" role="region" aria-labelledby={labelledBy} tabIndex={0}>
      <table className="w-full border-collapse text-left" data-group-budget-rows={budgets.length}>
        <thead className="bg-sunken text-secondary">
          <tr>
            <th scope="col" className={HEAD}>{t('web.budgets.groups.table.group')}</th>
            <th scope="col" className={`${HEAD} ${WIDE_ONLY}`}>{t('web.budgets.groups.table.how')}</th>
            <th scope="col" className={HEAD}>{t('web.budgets.groups.table.used')}</th>
            <th scope="col" className={`${HEAD} ${WIDE_ONLY}`}>{t('web.budgets.groups.table.decides')}</th>
            {onChange && <th scope="col" className={HEAD}><span className="sr-only">{t('web.budgets.table.actions')}</span></th>}
          </tr>
        </thead>
        <tbody>
          {budgets.map(b => <Row key={b.id} budget={b} locale={locale} onChange={onChange} onRemove={onRemove} />)}
        </tbody>
      </table>
    </div>
  )
}

function Row({ budget: b, locale, onChange, onRemove }: { budget: GroupBudget; locale: string; onChange: ((budget: GroupBudget) => void) | null; onRemove: ((budget: GroupBudget) => void) | null }) {
  const { t } = useTranslation()
  const words = groupBudgetWords(b, t)
  const how = howWords(b, locale, t)
  const raised = b.raisedUsd > 0 ? t('web.budgets.groups.raised', { amount: usd(b.raisedUsd, locale, t) }) : null
  const owner = b.owner ? b.owner.name.trim() || t('web.budgets.somebody') : t('web.budgets.groups.managers')
  const whole = wholeOf(b)
  return (
    <tr className="border-t border-border" data-group-budget={b.id} data-group-share={b.share} data-group-state={b.state}>
      <th scope="row" className={`${CELL} min-w-28 max-w-64 font-medium wrap-anywhere`}>
        <span {...nameProps(b.group.name, 256)} /> <span className="font-normal text-secondary tabular-nums"><span aria-hidden="true">{formatNumber(b.people, { locale })}</span><span className="sr-only">{t('web.budgets.groups.people', { count: b.people })}</span></span>
        {b.work !== 'all' && <span className="block font-normal text-secondary">{t('web.budgets.groups.only', { work: workWords(b.work, t) })}</span>}
        <span className="hidden font-normal text-secondary @max-xl:block" data-group-narrow="">{how}{raised && <span className="block">{raised}</span>}<span className="block">{t('web.budgets.groups.decidesLine', { name: apart(owner) })}</span></span>
      </th>
      <td className={`${CELL} ${WIDE_ONLY}`}>{how}{raised && <span className="block text-secondary">{raised}</span>}</td>
      <td className={`${CELL} min-w-32 tabular-nums`}>
        <span className="flex items-center gap-2"><span className="min-w-12 flex-1"><Bar used={b.usedUsd} amount={whole} state={b.state} warn={b.warnPercent} /></span><span data-group-used="">{usd(b.monthUsd, locale, t)}</span></span>
        {(b.period !== 'month' || b.work !== 'all' || b.share === 'each') && <span className="block text-secondary">{t('web.budgets.groups.usedOf', { used: usd(b.usedUsd, locale, t), amount: usd(whole, locale, t), period: t(PERIOD_KEYS[b.period].name) })}</span>}
        {b.share === 'each' ? b.warned + b.ended > 0 && <span className="block text-secondary">{t('web.budgets.peopleNear', { warned: formatNumber(b.warned, { locale }), ended: formatNumber(b.ended, { locale }) })}</span> : <StateChip state={b.state} />}
      </td>
      <td className={`${CELL} ${WIDE_ONLY} max-w-48 wrap-anywhere`}>{b.owner ? <span {...nameProps(owner)} /> : <span className="text-secondary">{owner}</span>}</td>
      {onChange && (
        <td className="py-0.5 pr-1 align-top whitespace-nowrap text-right">
          <span className="inline-flex @max-sm:flex-col">
            <IconButton label={t('web.budgets.changeOf', { budget: words })} onClick={() => onChange(b)} data-group-budget-change={b.id}><Pencil aria-hidden="true" className="size-4" /></IconButton>
            {onRemove && <IconButton label={t('web.budgets.removeOf', { budget: words })} onClick={() => onRemove(b)} data-group-budget-remove={b.id}><Trash2 aria-hidden="true" className="size-4" /></IconButton>}
          </span>
        </td>
      )}
    </tr>
  )
}

/** People in several groups: their use counts in one of them, which follows from the budgets until somebody chooses. */
function Several({ orgId, count, mayManage, onChosen }: { orgId: string; count: number; mayManage: boolean; onChosen(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [isOpen, setOpen] = useState(false)
  return (
    <details className="min-w-0" onToggle={event => setOpen(event.currentTarget.open)} data-several-groups={count}>
      <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.budgets.several.title', { count, number: formatNumber(count, { locale }) })}</summary>
      {isOpen && <SeveralList orgId={orgId} count={count} mayManage={mayManage} onChosen={onChosen} />}
    </details>
  )
}

function SeveralList({ orgId, count, mayManage, onChosen }: { orgId: string; count: number; mayManage: boolean; onChosen(): void }) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const q = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<PersonOfGroups>(
    `several-groups:${orgId}:${q}`,
    cursor => platform.call('budgets.several', { params: { orgId }, query: { ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: person => person.user.id, quiet: true },
  )
  const items = useToldApartInOrg(orgId, snapshot.items, snapshot.items.length > 0)
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-2">
      <p className="text-secondary">{t('web.budgets.several.hint')}</p>
      {(count > SEARCH_FROM || search !== '') && <ListSearch label={t('web.budgets.several.search')} value={search} onChange={setSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="several-groups" />}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && <p role="status" className="text-secondary">{t('web.budgets.several.nobody')}</p>}
      <ul className="divide-y divide-border">
        {items.map(person => <OfSeveral key={person.user.id} orgId={orgId} person={person} mayManage={mayManage} onChosen={() => { void list.refresh(); onChosen() }} />)}
      </ul>
      {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore}>{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
    </div>
  )
}

function OfSeveral({ orgId, person, mayManage, onChosen }: { orgId: string; person: PersonOfGroups; mayManage: boolean; onChosen(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  // what was pressed, until the list that is read again says so
  const [chosen, setChosen] = useState<string | null>(null)
  const [problem, setProblem] = useState<ReturnType<typeof groupProblem> | null>(null)
  const name = person.user.name.trim() || t('web.budgets.somebody')
  const nameOf = (groupId: string) => apart(person.groups.find(g => g.id === groupId)?.name ?? '')
  const value = chosen ?? (person.isChosen ? person.countsIn : '')
  const choose = async (groupId: string) => {
    setChosen(groupId)
    setProblem(null)
    try {
      await platform.call('budgets.several.choose', { params: { orgId, userId: person.user.id }, body: { groupId: groupId || null } })
      onChosen()
    } catch (error) {
      setProblem(groupProblem(error))
    }
    setChosen(null)
  }
  return (
    <li className="grid min-w-0 gap-x-4 gap-y-1 py-2 @lg:grid-cols-2" data-of-several={person.user.id} data-counts-in={person.countsIn}>
      <span className="min-w-0">
        <span id={`${id}-name`} className="font-medium wrap-anywhere" {...nameProps(name)} />
        {person.each.map(e => <span key={e.work} className="block text-secondary">{t('web.budgets.several.each', { amount: howWords({ share: 'each', period: e.period, amountUsd: e.amountUsd }, locale, t), group: nameOf(e.groupId), work: workWords(e.work, t) })}</span>)}
      </span>
      {mayManage ? (
        <select value={value} disabled={chosen !== null} onChange={event => void choose(event.target.value)} aria-label={t('web.budgets.several.choose', { name: apart(name) })} className={SELECT} data-several-choice="">
          <option value="">{person.isChosen ? t('web.budgets.several.nobodyChooses') : t('web.budgets.several.byItself', { group: nameOf(person.countsIn) })}</option>
          {person.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      ) : <span className="wrap-anywhere">{t('web.budgets.several.countsIn', { group: nameOf(person.countsIn) })}</span>}
      {problem && <span className="@lg:col-span-2"><ProblemNotice problem={problem} /></span>}
    </li>
  )
}
