/**
 * Asking for more of a budget (CTL-2, docs/cloud/budgets.md, "Asking for more"): how much, until when and why. It says who decides, and what one gets at once
 * where the rule of the organisation gives it. On the own page of a person, and in a chat that waits for money.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BUDGET_ASK_LIMITS, type BudgetAsk, type OwnAsks } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { formatDay, formatList } from '../format'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { reportSettingsProblem } from '../settings/settings-crash'
import { serverNow } from '../server-clock'
import { apart } from '../shell/display'
import { platform } from '../shell/platform'
import { askBody, askedWords, askProblem, askProblems, budgetOfEnd, newAskForm, untilWords, type AskField, type AskForm, type AskProblem, type OwnAskBudget } from './groups-model'
import { ownBudgets } from './own-use'
import { useDrawnEachMinute } from '../shell/use-now'

const FIELDS: readonly AskField[] = ['amount', 'until']
const AREA = 'min-h-20 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** `onAsked`: it was sent, or there is something new to read. */
export function AskForMoreDialog({ orgId, budget, own, onAsked, onClose }: { orgId: string; budget: OwnAskBudget; own: Pick<OwnAsks, 'today' | 'timeZone'>; onAsked(ask: BudgetAsk | null): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [form, setForm] = useState<AskForm>(() => newAskForm(budget, own.today))
  const [isAsked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<AskProblem | null>(null)
  const problems = askProblems(form, budget, own.today, locale)
  const words = (field: AskField) => (isAsked && problems[field] ? t(problems[field].key, problems[field].values) : undefined)
  const change = (next: Partial<AskForm>) => {
    setForm(current => ({ ...current, ...next }))
    setProblem(null)
  }
  const submit = async () => {
    setAsked(true)
    const first = FIELDS.find(field => problems[field])
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { ask } = await platform.call('budgets.ask', { params: { orgId }, body: askBody(form, budget) })
      onAsked(ask)
    } catch (error) {
      const found = askProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'usage')
      if (!found.silent) setProblem(found)
      running.current = false
      setBusy(false)
      // the page behind it shows the request that is there, or that the budget is gone
      if (found.key.startsWith('web.budgets.asks.problem.')) onAsked(null)
    }
  }
  const names = budget.decides.map(name => apart(name.trim() || t('web.budgets.somebody')))
  return (
    <SettingsDialog
      name="ask-for-more"
      wide
      title={t('web.budgets.asks.form.title')}
      description={<p className="wrap-anywhere">{askedWords(budget, t)}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-ask-send="">{t(busy ? 'web.budgets.asks.form.sending' : 'web.budgets.asks.form.send')}</PrimaryButton>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id={`${id}-amount`} label={t('web.budgets.asks.form.amount')} value={form.amount} disabled={busy} inputMode="decimal" autoComplete="off" error={words('amount')} onChange={event => change({ amount: event.target.value })} data-ask-amount="" />
        <TextField id={`${id}-until`} type="date" min={own.today} max={budget.lastDay} label={t('web.budgets.asks.form.until')} value={form.until} disabled={busy || budget.lastDay === own.today} hint={t('web.budgets.asks.form.untilHint', { date: formatDay(budget.lastDay, { locale }) })} error={words('until')} onChange={event => change({ until: event.target.value })} data-ask-until="" />
      </div>
      <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
        <span className="font-medium">{t('web.budgets.asks.form.reason')}</span>
        <textarea value={form.reason} maxLength={BUDGET_ASK_LIMITS.reason} disabled={busy} dir="auto" onChange={event => change({ reason: event.target.value })} aria-describedby={`${id}-reason-hint`} className={AREA} data-ask-reason="" />
        <span id={`${id}-reason-hint`} className="text-secondary">{t('web.budgets.asks.form.reasonHint')}</span>
      </label>
      <p className="text-label-sm text-secondary wrap-anywhere" data-ask-decides="">
        {budget.atOnceUsd !== null && `${t('web.budgets.asks.form.atOnce', { amount: budgetAmount(budget.atOnceUsd, locale) })} `}
        {names.length > 0 && t(budget.atOnceUsd === null ? 'web.budgets.asks.form.decides' : 'web.budgets.asks.form.decidesMore', { names: formatList(names, { locale, type: 'disjunction' }) })}
      </p>
      {problem && <ProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}

/** What a request that waits says to whoever made it. */
export function waitingWords(budget: Pick<OwnAskBudget, 'decides'>, t: (key: string, values?: Record<string, string>) => string, locale: string): string {
  const names = budget.decides.map(name => apart(name.trim() || t('web.budgets.somebody')))
  return names.length === 0 ? t('web.budgets.asks.waits') : t('web.budgets.asks.waitsFor', { names: formatList(names, { locale, type: 'disjunction' }) })
}

/** How often a chat that asked looks for the answer. */
const ANSWER_MS = 10_000

/**
 * In a chat that waits: the button, for whoever's budget it is and for everybody at the end of the organisation's; then who is asked, and what they said.
 * `onGiven`: there is more now, and the chat goes on; without it, it waits for the person's next message.
 */
export function AskInChat({ orgId, end, onGiven }: { orgId: string; end: { scope: string; work: string; period: string }; onGiven?(): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [own, setOwn] = useState<OwnAsks | null>(null)
  const [isOpen, setOpen] = useState(false)
  // the request that this chat is about: one that waits, or that was sent here
  const [asked, setAsked] = useState<string | null>(null)
  // what cannot be read offers nothing: the chat says when it goes on by itself
  const read = useCallback(() => void platform.call('budgets.asks', { params: { orgId } }).then(setOwn, () => undefined), [orgId])
  useEffect(read, [read])
  const budget = own && budgetOfEnd(own, end)
  const waiting = budget?.waiting ?? null
  usePeriodicRefresh(() => { if (waiting) read() }, ANSWER_MS)
  useEffect(() => { if (waiting) setAsked(waiting) }, [waiting])
  const ask = own?.asks.find(one => one.id === asked)
  const isGiven = ask?.state === 'granted'
  const goOn = useRef(onGiven)
  goOn.current = onGiven
  useEffect(() => { if (isGiven) goOn.current?.() }, [isGiven])
  if (!own || !budget) return null
  const words = isGiven ? `${t('web.budgets.asks.given', { amount: budgetAmount(ask.grantedUsd ?? 0, locale), until: untilWords(ask.untilDay, own.timeZone, serverNow(), locale, t) })}${onGiven ? ` ${t('web.budgets.asks.goesOn')}` : ''}`
    : ask && waiting === ask.id ? `${t('web.budgets.asks.askedFor', { amount: budgetAmount(ask.amountUsd, locale) })} ${waitingWords(budget, t, locale)}`
      : ask?.state === 'refused' ? t('web.budgets.asks.saidNo', { name: apart(ask.answeredBy?.name.trim() || t('web.budgets.somebody')) }) : null
  return (
    <span className={`flex min-w-0 flex-wrap items-center gap-2 ${words ? 'basis-full' : ''}`} data-ask-in-chat={ask?.state ?? 'open'}>
      {words && <span role="status" className="basis-full text-label-sm text-secondary wrap-anywhere" data-ask-given={isGiven ? '' : undefined}>{words}</span>}
      {!isGiven && !waiting && budget.canAsk && <PrimaryButton onClick={() => setOpen(true)} className="h-8" data-ask-for-more="">{t('chat.budgetEnd.askForMore')}</PrimaryButton>}
      {isOpen && (
        <AskForMoreDialog
          orgId={orgId}
          budget={budget}
          own={own}
          onAsked={sent => {
            if (sent) {
              setOpen(false)
              setAsked(sent.id)
            }
            read()
            void ownBudgets.readAfter(orgId)
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  )
}
