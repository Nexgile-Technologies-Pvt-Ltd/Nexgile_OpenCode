/**
 * What people ask for (CTL-2, docs/cloud/budgets.md, "Asking for more"): each request with why, and how the budget stands; whoever may decide says yes, less or
 * no with one press. On the budgets of the organisation for whoever manages them, and on the own page of whoever looks after the budget of a group.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type AnswerAskBody, type BudgetAskList, type BudgetAskToAnswer } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { formatRelative } from '../format'
import { initialsOf } from '../initials'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList, useSaidBeside } from '../settings/components/use-paged-list'
import { useBeside } from '../settings/components/use-beside'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { useToldApartInOrg } from '../settings/told-apart-in-org'
import { serverNow } from '../server-clock'
import { apart, nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { amountProblem, askProblem, lessOf, outcomeWords, untilWords, whoseWords, workWords, type AskProblem } from './groups-model'
import { amountOf, PERIOD_KEYS, usd } from './model'
import { BOX } from './parts'
import { useDrawnEachMinute } from '../shell/use-now'

const REFRESH_MS = 15_000
const SEARCH_FROM = 8


/** `whenSome`: nothing is shown while nobody asks, on a page that is about something else. `onOpened`: how many wait, once, when they are first read. */
export function RequestsCard({ orgId, whenSome = false, onOpened }: { orgId: string; whenSome?: boolean; onOpened?(waiting: number): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const q = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<BudgetAskToAnswer, BudgetAskList>(
    `budget-requests:${orgId}:${q}`,
    cursor => platform.call('budgets.requests', { params: { orgId }, query: { ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: request => request.id, quiet: true },
  )
  const head = useSaidBeside(snapshot)
  usePeriodicRefresh(() => void list.refresh(), REFRESH_MS)
  const tellOthers = useBeside(`budgets:${orgId}`, () => void list.refresh())
  const isOpened = useRef(false)
  useEffect(() => {
    if (!head || isOpened.current) return
    isOpened.current = true
    onOpened?.(head.waiting)
  }, [head, onOpened])
  // whoever gives money has to know which of two people of one name asks
  const items = useToldApartInOrg(orgId, snapshot.items, snapshot.items.length > 0)
  const waiting = items.filter(r => r.state === 'waiting' && !r.isOver)
  const answered = items.filter(r => r.state !== 'waiting' || r.isOver)
  if (whenSome && search === '' && snapshot.items.length === 0) return null
  const done = () => {
    void list.refresh()
    tellOthers()
  }
  return (
    <section id="budget-requests" aria-labelledby={id} className={`${BOX} flex flex-col gap-3 text-label-sm`} data-budget-requests={head?.waiting ?? ''}>
      <h3 id={id} className="text-label font-semibold">{t('web.budgets.asks.title')}</h3>
      {(snapshot.items.length > SEARCH_FROM || search !== '') && <ListSearch label={t('web.budgets.asks.search')} value={search} onChange={setSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="budget-requests" />}
      {snapshot.status === 'ready' && waiting.length === 0 && <p role="status" className="text-secondary" data-budget-requests-none="">{t(q ? 'web.budgets.asks.nothingFound' : 'web.budgets.asks.nobody')}</p>}
      {head && waiting.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {waiting.map(request => <Waiting key={request.id} orgId={orgId} request={request} timeZone={head.timeZone} onAnswered={done} />)}
        </ul>
      )}
      {head && answered.length > 0 && (
        <details className="min-w-0 border-t border-border pt-3" data-budget-requests-answered={answered.length}>
          <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.budgets.asks.answered')}</summary>
          <ul className="mt-1 flex min-w-0 flex-col divide-y divide-border">
            {answered.map(request => <Answered key={request.id} request={request} timeZone={head.timeZone} />)}
          </ul>
        </details>
      )}
      {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-budget-requests-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
    </section>
  )
}

const TONES = { waits: 'bg-info/10 text-foreground', yes: 'bg-success-tint text-foreground', no: 'bg-fill-selected text-foreground' } as const
export function Outcome({ ask }: { ask: Parameters<typeof outcomeWords>[0] }) {
  const { t, i18n } = useTranslation()
  const { words, tone } = outcomeWords(ask, i18n.language || 'en', t)
  return <span className={`shrink-0 rounded px-1.5 whitespace-nowrap ${TONES[tone]}`} data-ask-outcome={tone}>{words}</span>
}

/** What a request says: how much, until when and why; for what. */
function Asked({ request: r, timeZone }: { request: BudgetAskToAnswer; timeZone: string }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const until = untilWords(r.untilDay, timeZone, serverNow(), locale, t)
  return (
    <>
      <p className="wrap-anywhere whitespace-pre-line" data-ask-words="">
        {t('web.budgets.asks.more', { amount: budgetAmount(r.amountUsd, locale), until })}{r.reason !== '' && <> <span dir="auto">{t('web.budgets.asks.quoted', { text: r.reason })}</span></>}
      </p>
      <p className="text-secondary wrap-anywhere">
        {t('web.budgets.asks.for', { whose: whoseWords(r, t), period: t(PERIOD_KEYS[r.period].name) })}
        {r.work !== 'all' && ` · ${workWords(r.work, t)}`}
        {r.budget && ` · ${t('web.budgets.near.used', { used: usd(r.budget.usedUsd, locale, t), amount: usd(r.budget.amountUsd, locale, t) })}`}
      </p>
    </>
  )
}

function Waiting({ orgId, request: r, timeZone, onAnswered }: { orgId: string; request: BudgetAskToAnswer; timeZone: string; onAnswered(): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<AskProblem | null>(null)
  const [other, setOther] = useState<string | null>(null)
  const [isWrong, setWrong] = useState(false)
  const name = r.user.name.trim() || t('web.budgets.somebody')
  const less = lessOf(r.amountUsd)
  const said = async (body: AnswerAskBody) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('budgets.answer', { params: { orgId, requestId: r.id }, body })
      onAnswered()
    } catch (error) {
      const found = askProblem(error)
      if (!found.silent) setProblem(found)
      if (found.answered) onAnswered()
      running.current = false
      setBusy(false)
    }
  }
  const typed = other === null ? null : amountProblem(other, locale, true) ?? (amountOf(other)! > r.amountUsd ? { key: 'web.budgets.asks.tooMuch', values: { amount: budgetAmount(r.amountUsd, locale) } } : null)
  const giveOther = () => {
    setWrong(true)
    if (typed) return document.getElementById(`${id}-other`)?.focus()
    void said({ answer: 'yes', amountUsd: amountOf(other!)! })
  }
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3 first:pt-0 last:pb-0" data-budget-request={r.id}>
      <div className="flex min-w-0 items-start gap-2">
        <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">{initialsOf(name)}</span>
        <span className="min-w-0 flex-1">
          <span id={`${id}-who`} className="block font-semibold wrap-anywhere">{t('web.budgets.asks.who', { name: apart(name) })}</span>
          <span className="block text-secondary">{formatRelative(r.createdAt, serverNow(), { locale })}</span>
        </span>
        <Outcome ask={r} />
      </div>
      <Asked request={r} timeZone={timeZone} />
      {r.first && <p className="text-secondary" data-ask-first="">{t('web.budgets.asks.first', { name: apart(r.first.name.trim() || t('web.budgets.somebody')) })}</p>}
      {!r.budget && <p className="text-secondary" data-ask-no-budget="">{t('web.budgets.asks.problem.gone')}</p>}
      {!r.mayAnswer ? <p className="text-secondary" data-ask-own="">{t('web.budgets.asks.own')}</p> : (
        <div role="group" aria-labelledby={`${id}-who`} className="flex flex-wrap items-center gap-2">
          {r.budget && <PrimaryButton onClick={() => void said({ answer: 'yes', amountUsd: r.amountUsd })} disabled={busy} aria-busy={busy} data-ask-answer="yes">{t('web.budgets.asks.yes')}</PrimaryButton>}
          {r.budget && less !== null && <SecondaryButton onClick={() => void said({ answer: 'yes', amountUsd: less })} disabled={busy} data-ask-answer="less">{t('web.budgets.asks.less', { amount: budgetAmount(less, locale) })}</SecondaryButton>}
          <SecondaryButton onClick={() => void said({ answer: 'no' })} disabled={busy} data-ask-answer="no">{t('web.budgets.asks.no')}</SecondaryButton>
          {r.budget && other === null && <button type="button" className="rounded-sm py-1.5 font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setOther('')} disabled={busy} data-ask-other="">{t('web.budgets.asks.other')}</button>}
        </div>
      )}
      {other !== null && (
        <form aria-labelledby={`${id}-who`} className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); giveOther() }}>
          <TextField id={`${id}-other`} label={t('web.budgets.form.amount')} value={other} autoFocus disabled={busy} inputMode="decimal" autoComplete="off" error={isWrong && typed ? t(typed.key, typed.values) : undefined} onChange={event => { setOther(event.target.value); setWrong(false) }} data-ask-other-amount="" />
          <SecondaryButton type="submit" disabled={busy} data-ask-other-give="">{t('web.budgets.asks.give')}</SecondaryButton>
        </form>
      )}
      {problem && <ProblemNotice problem={problem} inline />}
    </li>
  )
}

function Answered({ request: r, timeZone }: { request: BudgetAskToAnswer; timeZone: string }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const name = r.user.name.trim() || t('web.budgets.somebody')
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2" data-budget-request-answered={r.id}>
      <span className="flex min-w-0 items-baseline justify-between gap-2"><span className="min-w-0 font-medium wrap-anywhere" {...nameProps(name)} /><Outcome ask={r} /></span>
      <Asked request={r} timeZone={timeZone} />
      {(r.answeredAt || r.byRule) && (
        <p className="text-secondary wrap-anywhere">
          {r.byRule ? t('web.budgets.asks.byRule', { when: formatRelative(r.answeredAt ?? r.createdAt, serverNow(), { locale: i18n.language || 'en' }) }) : t('web.budgets.asks.answeredBy', { name: apart(r.answeredBy?.name.trim() || t('web.budgets.somebody')), when: formatRelative(r.answeredAt!, serverNow(), { locale: i18n.language || 'en' }) })}
        </p>
      )}
    </li>
  )
}
