/**
 * The view **Callers** of an API contract (IMP-4, docs/specs/api-callers.md): for each route who calls it in the code of the
 * project's repositories, who calls it from outside, when a log last saw it called, and whom to tell of a change. Above the
 * routes stand where that is known from: the last look at the code, and the logs with the days that they cover.
 *
 * Everybody who reads the contract reads it. Editors have the code looked at, import a log, add callers by hand and take
 * them out. Nothing is asked of the code before somebody asks for it.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { ApiCallerByHand, ApiCallerLog, ApiCallerRoute, ApiCallers, ApiInsideCall, ApiOutsideCaller, SpecContract } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameOf } from '../approvals/model'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { HandCallerDialog } from './HandCallerDialog'
import { ImportLogDialog } from './ImportLogDialog'
import { callersProblem, callsAt, CALLERS_FILTERS, dayWords, FILTER_KEYS, filterCounts, isCalled, lookProblem, missingOf, outsideAt, periodWords, routeWords, shownRoutes, whomToTell, type CallersFilter, type CallersProblem } from './model'
import { FIELD, HINT, LINK, SMALL_BUTTON, TAG } from './parts'
import { useCallers } from './useCallers'

/** Routes, and callers of one route, drawn at once. */
export const ROUTES_SHOWN = 100
export const CALLERS_SHOWN = 50

export interface ApiCallersViewProps {
  client: SpecsClient
  orgId: string
  contract: Pick<SpecContract, 'id' | 'name' | 'revision'>
}

type Open =
  | { dialog: 'log' }
  | { dialog: 'caller'; caller: ApiCallerByHand | null; name?: string; routes?: string[] }
  | { dialog: 'removeLog'; log: ApiCallerLog }
  | { dialog: 'removeCaller'; caller: ApiCallerByHand }

export function ApiCallersView({ client, orgId, contract }: ApiCallersViewProps) {
  const { t } = useTranslation()
  const { state, reload } = useCallers(client, orgId, contract.id, contract.revision)
  const [open, setOpen] = useState<Open | null>(null)
  const [problem, setProblem] = useState<CallersProblem | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const running = useRef(false)
  const params = { orgId, documentId: contract.id }

  async function look(wake: boolean) {
    if (running.current) return
    running.current = true
    setAsking(true)
    setProblem(null)
    setSaid(null)
    try {
      await client.call('specs.apiCallers.look', { params, body: wake ? { wake } : {} })
      await reload(true)
    } catch (error) {
      setProblem(lookProblem(error))
    }
    running.current = false
    setAsking(false)
  }

  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.apiCallers.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={{ ...callersProblem(state.error), field: undefined }} onRetry={() => void reload(false)} />
  const callers = state.value
  const change = (next: Open | null) => {
    setProblem(null)
    setSaid(null)
    setOpen(next)
  }
  const changed = (words: string) => {
    setOpen(null)
    setSaid(words)
    void reload(true)
  }
  const close = () => setOpen(null)
  return (
    <>
      <Callers callers={callers} asking={asking} problem={problem} said={said} onLook={(wake) => void look(wake)} onOpen={change} />
      {open?.dialog === 'log' && <ImportLogDialog client={client} orgId={orgId} documentId={contract.id} names={[...new Set(callers.logs.map((l) => l.name))]} onImported={() => void reload(true)} onClose={close} />}
      {open?.dialog === 'caller' && <HandCallerDialog client={client} orgId={orgId} documentId={contract.id} caller={open.caller} routes={callers.routes} start={{ name: open.name, routes: open.routes }} onSaved={() => changed('specs.apiCallers.byHand.saved')} onGone={() => void reload(true)} onClose={close} />}
      {open?.dialog === 'removeLog' && (
        <ConfirmDialog
          name="remove-api-log"
          title={t('specs.apiCallers.logs.removeTitle', { name: open.log.name })}
          description={t('specs.apiCallers.logs.removeText', periodWords(open.log))}
          confirmLabel={t('specs.apiCallers.logs.remove')}
          busyLabel={t('specs.apiCallers.removing')}
          danger
          describe={callersProblem}
          onConfirm={async () => {
            await client.call('specs.apiCallers.deleteLog', { params: { ...params, logId: open.log.id } })
            changed('specs.apiCallers.logs.removed')
          }}
          onClose={close}
        />
      )}
      {open?.dialog === 'removeCaller' && (
        <ConfirmDialog
          name="remove-api-caller"
          title={t('specs.apiCallers.byHand.removeTitle', { name: open.caller.name })}
          description={t('specs.apiCallers.byHand.removeText')}
          confirmLabel={t('specs.apiCallers.byHand.remove')}
          busyLabel={t('specs.apiCallers.removing')}
          danger
          describe={callersProblem}
          onConfirm={async () => {
            await client.call('specs.apiCallers.remove', { params: { ...params, callerId: open.caller.id } })
            changed('specs.apiCallers.byHand.removed')
          }}
          onClose={close}
        />
      )}
    </>
  )
}

export interface CallersProps {
  callers: ApiCallers
  /** The request to look at the code is under way. */
  asking: boolean
  problem: CallersProblem | null
  /** What was just done, as a key of its words. */
  said: string | null
  onLook(wake: boolean): void
  onOpen(open: Open): void
}

/** What the view shows of an answer (unit tests render it with `react-dom/server`). */
export function Callers({ callers, asking, problem, said, onLook, onOpen }: CallersProps) {
  const { t } = useTranslation()
  const { look, logs, byHand, mayEdit, routes } = callers
  const isEmpty = look === null && logs.length === 0 && byHand.length === 0
  const nowhere = outsideAt(callers.outside, null)
  return (
    <section className="flex min-w-0 flex-col gap-6" aria-label={t('specs.apiCallers.label')} data-api-callers={isEmpty ? 'empty' : 'known'}>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.apiCallers.intro')}</p>
      <SpecsProblemNotice problem={problem && { ...problem, field: undefined }} />
      <div role="status" className="empty:hidden" data-api-callers-said={said ?? ''}>{said && <Notice tone="info">{t(said)}</Notice>}</div>
      <CodeLook callers={callers} asking={asking} onLook={onLook} />
      <Logs callers={callers} onOpen={onOpen} />
      {!callers.isReadable && <Notice tone="info"><span data-api-callers-unreadable="">{t('specs.apiCallers.unreadable')}</span></Notice>}
      {routes.length > 0 && !isEmpty && <Routes callers={callers} onOpen={onOpen} />}
      {(byHand.length > 0 || mayEdit) && (
        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="api-callers-by-hand" data-api-callers-by-hand={byHand.length}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <h2 id="api-callers-by-hand" className="text-label font-semibold">{t('specs.apiCallers.byHand.title')}</h2>
            {mayEdit && <SecondaryButton onClick={() => onOpen({ dialog: 'caller', caller: null })} data-api-caller-add="">{t('specs.apiCallers.byHand.add')}</SecondaryButton>}
          </div>
          <p className={`max-w-3xl ${HINT}`}>{t('specs.apiCallers.byHand.intro')}</p>
          {byHand.length > 0 && (
            <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
              {byHand.map((caller) => <ByHand key={caller.id} caller={caller} mayEdit={mayEdit} isInLog={callers.outside.some((c) => c.log !== null && c.name.toLowerCase() === caller.name.toLowerCase())} onOpen={onOpen} />)}
            </ul>
          )}
          {nowhere.length > 0 && <p className={HINT} data-api-callers-nowhere={nowhere.length}>{t('specs.apiCallers.byHand.noRoute', { names: formatList(nowhere.map((c) => c.name)) })}</p>}
        </section>
      )}
    </section>
  )
}

/** When somebody last had the code looked at, what was read, and what could not be. */
function CodeLook({ callers, asking, onLook }: Pick<CallersProps, 'callers' | 'asking' | 'onLook'>) {
  const { t } = useTranslation()
  const { look, looking, failedAt, mayEdit, hidden } = callers
  const busy = asking || looking !== null
  const someone = t('specs.approvals.someone')
  const missing = missingOf(look?.missing ?? [])
  const button = (key: string, wake: boolean) => mayEdit && <SecondaryButton className="self-start" onClick={() => onLook(wake)} disabled={busy} aria-disabled={busy} data-api-callers-look={wake ? 'wake' : 'again'}>{t(key)}</SecondaryButton>
  const cut = look?.repositories.filter((r) => r.isCut || r.more > 0) ?? []
  const old = look?.repositories.filter((r) => r.readAt < look.finishedAt && look.missing.some((m) => m.repository === r.fullName)) ?? []
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="api-callers-code" aria-busy={busy} data-api-callers-code={look ? 'looked' : 'never'}>
      <h2 id="api-callers-code" className="text-label font-semibold">{t('specs.apiCallers.code.title')}</h2>
      <div role="status" className="empty:hidden" data-api-callers-looking={looking?.state ?? ''}>
        {looking && <Notice tone="info">{t(looking.state === 'waiting' ? 'specs.apiCallers.code.waiting' : 'specs.apiCallers.code.looking', { person: nameOf(looking.askedByName, someone) })}</Notice>}
      </div>
      {failedAt && !looking && <Notice><span data-api-callers-failed="">{t(look ? 'specs.apiCallers.code.failedKept' : 'specs.apiCallers.code.failed')}</span></Notice>}
      {look === null ? (
        <>
          {!looking && <p className="max-w-3xl text-label-sm">{t(mayEdit ? 'specs.apiCallers.code.never' : 'specs.apiCallers.code.neverReader')}</p>}
          {mayEdit && <PrimaryButton className="self-start" onClick={() => onLook(false)} disabled={busy} aria-disabled={busy} data-api-callers-look="first">{t('specs.apiCallers.code.first')}</PrimaryButton>}
        </>
      ) : (
        <>
          <p className={`${HINT} wrap-anywhere`} data-api-callers-looked="">
            {t('specs.apiCallers.code.lookedAt', { person: nameOf(look.askedByName, someone), when: formatDateTime(look.finishedAt) })}
            {look.repositories.map((r) => ` ${t('specs.apiCallers.code.repository', { count: r.calls, calls: formatNumber(r.calls), repository: r.fullName, commit: r.commit.slice(0, 7) })}`)}
          </p>
          {look.isOld && <Notice tone="info"><span data-api-callers-old="">{t('specs.apiCallers.code.old')}</span></Notice>}
          {hidden > 0 && <p className="text-label-sm" data-api-callers-hidden={hidden}>{t('specs.apiCallers.code.hidden', { count: hidden, calls: formatNumber(hidden) })}</p>}
          {missing.lines.length > 0 && (
            <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-label-sm" data-api-callers-missing={look.missing.map((m) => m.reason).join(' ')}>
              <p className="font-medium">{t('specs.impact.missing.title')}</p>
              <ul className="flex min-w-0 flex-col gap-1">
                {missing.lines.map(({ key, repositories }) => (
                  <li key={key} className="wrap-anywhere">
                    {repositories.length > 0 && <><bdi className="font-mono">{repositories.join(', ')}</bdi>: </>}
                    {t(key)}
                  </li>
                ))}
              </ul>
              {old.map((r) => <p key={r.fullName} className="wrap-anywhere">{t('specs.apiCallers.code.kept', { repository: r.fullName, when: formatDateTime(r.readAt) })}</p>)}
              {missing.wakes && button('specs.impact.missing.wake', true)}
            </div>
          )}
          {cut.length > 0 && <p className="text-label-sm wrap-anywhere" data-api-callers-cut="">{t('specs.apiCallers.code.cut', { repositories: formatList(cut.map((r) => r.fullName)) })}</p>}
          {button('specs.apiCallers.code.again', false)}
        </>
      )}
    </section>
  )
}

/** The logs that people imported, and the days that all of them cover. */
function Logs({ callers, onOpen }: Pick<CallersProps, 'callers' | 'onOpen'>) {
  const { t } = useTranslation()
  const { logs, period, mayEdit } = callers
  const [all, setAll] = useState(false)
  const shown = all ? logs : logs.slice(0, 5)
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="api-callers-logs" data-api-callers-logs={logs.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="api-callers-logs" className="text-label font-semibold">{t('specs.apiCallers.logs.title')}</h2>
        {mayEdit && <SecondaryButton onClick={() => onOpen({ dialog: 'log' })} data-api-log-import="">{t('specs.apiCallers.logs.import')}</SecondaryButton>}
      </div>
      {logs.length === 0 ? (
        <p className="max-w-3xl text-label-sm">{t('specs.apiCallers.logs.none')}</p>
      ) : (
        <>
          <p className="max-w-3xl text-label-sm" data-api-callers-period={period ? `${period.from}/${period.to}/${period.months}` : ''}>
            {period ? t('specs.apiCallers.logs.period', { count: period.months, months: formatNumber(period.months), ...periodWords(period) }) : t('specs.apiCallers.logs.noPeriod')}
          </p>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {shown.map((log) => (
              <li key={log.id} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-api-log={log.name}>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="min-w-0 wrap-anywhere"><bdi className="font-medium">{log.name}</bdi>, {t('specs.apiCallers.logs.days', periodWords(log))}</p>
                  <p className={`${HINT} wrap-anywhere`}>
                    {t('specs.apiCallers.logs.holds', { routes: t('specs.apiCallers.routes', { count: log.routes, routes: formatNumber(log.routes) }), callers: t('specs.apiCallers.callers', { count: log.callers, callers: formatNumber(log.callers) }) })}
                    {log.unmatched > 0 && ` ${t('specs.apiCallers.logs.unmatched', { count: log.unmatched, rows: formatNumber(log.unmatched), all: formatNumber(log.rows) })}`}
                    {` ${t('specs.apiCallers.logs.importedBy', { person: nameOf(log.importedByName, t('specs.approvals.someone')), when: formatDateTime(log.importedAt) })}`}
                  </p>
                </div>
                {mayEdit && <button type="button" className={SMALL_BUTTON} onClick={() => onOpen({ dialog: 'removeLog', log })} aria-label={t('specs.apiCallers.logs.removeOf', { name: log.name, ...periodWords(log) })} data-api-log-remove="">{t('specs.apiCallers.logs.remove')}</button>}
              </li>
            ))}
          </ul>
          {logs.length > shown.length && <SecondaryButton className="self-start" onClick={() => setAll(true)} data-api-logs-all="">{t('specs.apiCallers.logs.showAll', { count: logs.length })}</SecondaryButton>}
        </>
      )}
    </section>
  )
}

function Routes({ callers, onOpen }: Pick<CallersProps, 'callers' | 'onOpen'>) {
  const { t } = useTranslation()
  const id = useId()
  const [filter, setFilter] = useState<CallersFilter>('all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(ROUTES_SHOWN)
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const counts = filterCounts(callers.routes)
  const found = shownRoutes(callers.routes, filter, query)
  const shown = found.slice(0, limit)
  const toggle = (routeId: string) => setOpened((now) => {
    const next = new Set(now)
    if (!next.delete(routeId)) next.add(routeId)
    return next
  })
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-h`} data-api-callers-routes={found.length}>
      <h2 id={`${id}-h`} className="text-label font-semibold">{t('specs.apiCallers.routesTitle')}</h2>
      <p className="text-label-sm" data-api-callers-called={counts.called}>{t('specs.apiCallers.called', { count: counts.all, called: formatNumber(counts.called), routes: formatNumber(counts.all) })}</p>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-find`} className="text-label-sm font-medium">{t('specs.apiCallers.find')}</label>
          <input id={`${id}-find`} type="search" className={FIELD} value={query} maxLength={200} autoComplete="off" spellCheck={false} onChange={(event) => { setQuery(event.target.value); setLimit(ROUTES_SHOWN) }} data-api-callers-find="" />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('specs.apiCallers.show')}</label>
          <select id={`${id}-show`} className={FIELD} value={filter} onChange={(event) => { setFilter(CALLERS_FILTERS.find((f) => f === event.target.value) ?? 'all'); setLimit(ROUTES_SHOWN) }} data-api-callers-filter="">
            {CALLERS_FILTERS.map((name) => <option key={name} value={name}>{t('specs.apiCallers.filter.option', { name: t(FILTER_KEYS[name]), routes: formatNumber(counts[name]) })}</option>)}
          </select>
        </div>
      </div>
      {found.length === 0 && <p role="status" className="text-label-sm" data-api-callers-none="">{t('specs.apiCallers.noneFound')}</p>}
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {shown.map(({ route, at }) => <RouteRow key={route.id} route={route} at={at} callers={callers} isOpen={opened.has(route.id)} onToggle={() => toggle(route.id)} onOpen={onOpen} />)}
        </ul>
      )}
      {found.length > shown.length && <SecondaryButton className="self-start" onClick={() => setLimit((n) => n + ROUTES_SHOWN)} data-api-callers-more="">{t('specs.apiCallers.moreRoutes', { count: Math.min(ROUTES_SHOWN, found.length - shown.length) })}</SecondaryButton>}
      {callers.moreRoutes > 0 && <p className={HINT}>{t('specs.apiCallers.notListed', { count: callers.moreRoutes, routes: formatNumber(callers.moreRoutes) })}</p>}
      {callers.moreInside + callers.moreOutside > 0 && <p className={HINT} data-api-callers-cut-list="">{t('specs.apiCallers.callersNotListed', { count: callers.moreInside + callers.moreOutside, callers: formatNumber(callers.moreInside + callers.moreOutside) })}</p>}
    </section>
  )
}

function RouteRow({ route, at, callers, isOpen, onToggle, onOpen }: { route: ApiCallerRoute; at: number; callers: ApiCallers; isOpen: boolean; onToggle(): void; onOpen: CallersProps['onOpen'] }) {
  const { t } = useTranslation()
  const id = useId()
  const { period } = callers
  const tell = whomToTell(callers, at)
  // calls of tests are listed too, though nobody who has to be told makes them
  const known = isCalled(route) || route.tests > 0
  // a number of none is said only where somebody looked
  const facts = [
    ...(route.inside > 0 || callers.look ? [t('specs.apiCallers.inCode', { count: route.inside, calls: formatNumber(route.inside) })] : []),
    ...(route.tests > 0 ? [t('specs.apiCallers.inTests', { count: route.tests, calls: formatNumber(route.tests) })] : []),
    ...(route.outside > 0 || callers.logs.length + callers.byHand.length > 0 ? [t('specs.apiCallers.outside', { count: route.outside, callers: formatNumber(route.outside) })] : []),
    ...(route.lastUse ? [t('specs.apiCallers.lastUse', { day: dayWords(route.lastUse) })] : []),
  ]
  const head = (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="min-w-0 font-mono wrap-anywhere">{routeWords(route)}</span>
      <span className="min-w-0 text-foreground/70" data-api-route-facts="">{known ? facts.join(' · ') : t('specs.apiCallers.nobody')}</span>
    </span>
  )
  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-2 text-label-sm" data-api-route={routeWords(route)} data-inside={route.inside} data-outside={route.outside} data-quiet={route.quietMonths ?? ''}>
      {known ? (
        <button type="button" onClick={onToggle} aria-expanded={isOpen} aria-controls={`${id}-body`} className="flex min-w-0 items-start gap-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-accent" data-api-route-open="">
          <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 motion-safe:transition-transform ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
          {head}
        </button>
      ) : <div className="ps-6">{head}</div>}
      {(route.isGone || route.deprecated || route.quietMonths !== null || tell.length > 0) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 ps-6">
          {route.isGone && <span className={`${TAG} border-destructive/40`} data-api-route-gone="">{t('specs.apiCallers.gone')}</span>}
          {route.deprecated && <span className={`${TAG} border-border`}>{t('specs.contracts.read.deprecated')}</span>}
          {route.quietMonths !== null && period && <span className={`${TAG} border-border`} data-api-route-quiet={route.quietMonths}>{t('specs.apiCallers.quiet', { count: route.quietMonths, ...periodWords(period) })}</span>}
          {tell.length > 0 && <span className="min-w-0 wrap-anywhere" data-api-route-tell="">{t('specs.apiCallers.tell', { names: formatList(tell.slice(0, 5)) })}{tell.length > 5 && ` ${t('specs.apiCallers.tellMore', { count: tell.length - 5 })}`}</span>}
        </div>
      )}
      {known && isOpen && (
        <div id={`${id}-body`} className="flex min-w-0 flex-col gap-3 ps-6" data-api-route-body="">
          <RouteCallers route={route} at={at} callers={callers} onOpen={onOpen} />
        </div>
      )}
    </li>
  )
}

function RouteCallers({ route, at, callers, onOpen }: { route: ApiCallerRoute; at: number; callers: ApiCallers; onOpen: CallersProps['onOpen'] }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const inside = callsAt(callers.inside, at)
  const outside = outsideAt(callers.outside, at)
  const total = inside.reduce((n, r) => n + r.calls.length, 0) + outside.length
  let left = all ? Infinity : CALLERS_SHOWN
  const take = <T,>(list: readonly T[]): T[] => {
    const part = list.slice(0, left)
    left -= part.length
    return part
  }
  return (
    <>
      {inside.map(({ repository, calls }) => {
        const shown = take(calls)
        return shown.length === 0 ? null : (
          <div key={repository} className="flex min-w-0 flex-col gap-1" data-api-calls-of={repository}>
            <h3 className="font-medium wrap-anywhere">{t('specs.apiCallers.callsIn', { repository })}</h3>
            <ul className="flex min-w-0 flex-col gap-2">{shown.map((call, i) => <InsideCall key={i} call={call} />)}</ul>
          </div>
        )
      })}
      {outside.length > 0 && left > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-medium">{t('specs.apiCallers.outsideTitle')}</h3>
          <ul className="flex min-w-0 flex-col gap-1">
            {take(outside).map((c, i) => <OutsideCaller key={i} caller={c} onContact={callers.mayEdit && c.contact === null ? () => onOpen({ dialog: 'caller', caller: null, name: c.name, routes: [] }) : null} />)}
          </ul>
        </div>
      )}
      {!all && total > CALLERS_SHOWN && <SecondaryButton className="self-start" onClick={() => setAll(true)} data-api-route-all="">{t('specs.apiCallers.showAll', { count: total, callers: formatNumber(total) })}</SecondaryButton>}
      {total < route.inside + route.tests + route.outside && total === 0 && <p>{t('specs.apiCallers.notShown')}</p>}
    </>
  )
}

/** A place in code: where, how it is known, what it reads of the answer, and who owns it. */
export function CallPlace({ call }: { call: Pick<ApiInsideCall, 'file' | 'line' | 'url' | 'routine'> }) {
  const { t } = useTranslation()
  const place = `${call.file}:${call.line}`
  return (
    <span className="min-w-0 wrap-anywhere">
      {call.url ? <a href={call.url} target="_blank" rel="noreferrer noopener" className={`font-mono ${LINK}`} data-api-call-link="">{place}</a> : <span className="font-mono">{place}</span>}
      {call.routine && <> {t('specs.apiCallers.inRoutine', { routine: call.routine })}</>}
    </span>
  )
}

function InsideCall({ call }: { call: ApiInsideCall }) {
  const { t } = useTranslation()
  const { through } = call
  return (
    <li className="flex min-w-0 flex-col gap-0.5" data-api-call={`${call.file}:${call.line}`} data-how={call.how} data-sure={call.isSure}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <CallPlace call={call} />
        {call.isTest && <span className={`${TAG} border-border`}>{t('specs.codeUses.inTest')}</span>}
        {!call.isSure && <span className={`${TAG} border-border`} data-api-call-maybe="">{t('specs.apiCallers.maybe')}</span>}
      </p>
      {through && <p className="text-foreground/70 wrap-anywhere" data-api-call-through={through.key}>{through.file ? t('specs.apiCallers.throughAt', { setting: through.key, place: through.line === null ? through.file : `${through.file}:${through.line}` }) : t('specs.apiCallers.through', { setting: through.key })}</p>}
      {call.how === 'generated' && <p className="text-foreground/70">{t('specs.apiCallers.generated')}</p>}
      {call.fields.length > 0 && <p className="text-foreground/70 wrap-anywhere" data-api-call-fields="">{t('specs.apiCallers.fields', { fields: formatList(call.fields) })}</p>}
      {call.owners.length > 0 && <p className="text-foreground/70 wrap-anywhere" data-api-call-owners="">{t('specs.apiCallers.owners', { owners: formatList(call.owners) })}</p>}
    </li>
  )
}

function OutsideCaller({ caller, onContact }: { caller: ApiOutsideCaller; onContact: (() => void) | null }) {
  const { t } = useTranslation()
  const { name, log, calls, lastSeen, contact } = caller
  const facts = [
    ...(calls !== null ? [t('specs.apiCallers.calls', { count: calls, calls: formatNumber(calls) })] : []),
    ...(lastSeen !== null ? [t('specs.apiCallers.lastSeen', { day: dayWords(lastSeen) })] : []),
    log === null ? t('specs.apiCallers.addedByHand') : t('specs.apiCallers.inLog', { log }),
  ]
  return (
    <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5" data-api-outside={name} data-log={log ?? ''}>
      <bdi className="min-w-0 font-medium wrap-anywhere">{name}</bdi>
      <span className="min-w-0 text-foreground/70 wrap-anywhere">{facts.join(' · ')}</span>
      {contact !== null && <span className="min-w-0 wrap-anywhere" data-api-outside-contact="">{t('specs.apiCallers.contact', { contact })}</span>}
      {onContact && <button type="button" className={SMALL_BUTTON} onClick={onContact} aria-label={t('specs.apiCallers.addContactOf', { name })} data-api-outside-add-contact="">{t('specs.apiCallers.addContact')}</button>}
    </li>
  )
}

function ByHand({ caller, isInLog, mayEdit, onOpen }: { caller: ApiCallerByHand; isInLog: boolean; mayEdit: boolean; onOpen: CallersProps['onOpen'] }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-api-caller={caller.name}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="min-w-0 wrap-anywhere"><bdi className="font-medium">{caller.name}</bdi> · {t('specs.apiCallers.contact', { contact: caller.contact })}</p>
        <p className="min-w-0 text-foreground/70 wrap-anywhere">{caller.routes.length > 0 ? <span className="font-mono">{caller.routes.slice(0, 5).join(', ')}{caller.routes.length > 5 && <span className="font-sans"> {t('specs.contracts.compare.andRoutes', { count: caller.routes.length - 5 })}</span>}</span> : t(isInLog ? 'specs.apiCallers.byHand.ofLog' : 'specs.apiCallers.byHand.unknownRoutes')}</p>
        {caller.note && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir="auto">{caller.note}</p>}
        <p className={HINT}>{t('specs.apiCallers.byHand.changed', { person: nameOf(caller.updatedByName, t('specs.approvals.someone')), when: formatDateTime(caller.updatedAt) })}</p>
      </div>
      {mayEdit && (
        <div className="flex gap-3">
          <button type="button" className={SMALL_BUTTON} onClick={() => onOpen({ dialog: 'caller', caller })} aria-label={t('specs.apiCallers.byHand.changeOf', { name: caller.name })} data-api-caller-change="">{t('specs.apiCallers.byHand.change')}</button>
          <button type="button" className={SMALL_BUTTON} onClick={() => onOpen({ dialog: 'removeCaller', caller })} aria-label={t('specs.apiCallers.byHand.removeOf', { name: caller.name })} data-api-caller-remove="">{t('specs.apiCallers.byHand.remove')}</button>
        </div>
      )}
    </li>
  )
}
