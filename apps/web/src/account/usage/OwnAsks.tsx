/** What the person asked for (CTL-2, docs/cloud/budgets.md, "Asking for more"): what waits, with who decides, and what was said in the last 30 days. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BudgetAsk, OwnAsks as Own } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { AskForMoreDialog, waitingWords } from '../../budgets/AskForMore'
import { askedWords, askProblem, untilWords, type AskProblem, type OwnAskBudget } from '../../budgets/groups-model'
import { ownBudgets } from '../../budgets/own-use'
import { Outcome } from '../../budgets/RequestsCard'
import { formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { serverNow } from '../../server-clock'
import { apart } from '../../shell/display'
import { platform } from '../../shell/platform'
import { useDrawnEachMinute } from '../../shell/use-now'

/** Beside a budget: the button, or that it was pressed. `onChanged`: the page reads again. */
export function AskButton({ orgId, own, budgetId, onChanged }: { orgId: string; own: Own; budgetId: string; onChanged(): void }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState<OwnAskBudget | null>(null)
  const budget = own.budgets.find(b => b.budgetId === budgetId)
  if (!budget) return null
  if (budget.waiting && !open) return <span className="text-label-sm text-secondary" data-ask-waits="">{t('chat.budgetEnd.asked')} {waitingWords(budget, t, i18n.language || 'en')}</span>
  return (
    <>
      {budget.canAsk && <SecondaryButton className="self-start" onClick={() => setOpen(budget)} aria-label={t('web.budgets.asks.askFor', { budget: askedWords(budget, t) })} data-ask-for-more={budget.scope}>{t('chat.budgetEnd.askForMore')}</SecondaryButton>}
      {open && (
        <AskForMoreDialog
          orgId={orgId}
          budget={open}
          own={own}
          onAsked={ask => {
            if (ask) setOpen(null)
            onChanged()
            void ownBudgets.readAfter(orgId)
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

export function OwnAsks({ orgId, own, onChanged }: { orgId: string; own: Own; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (own.asks.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col text-label-sm" data-own-asks={own.asks.length}>
      <h3 id={id} className="border-b border-border pb-1.5 font-semibold">{t('web.budgets.asks.own.title')}</h3>
      <ul className="divide-y divide-border">
        {own.asks.map(ask => <One key={ask.id} orgId={orgId} own={own} ask={ask} onChanged={onChanged} />)}
      </ul>
    </section>
  )
}

function One({ orgId, own, ask, onChanged }: { orgId: string; own: Own; ask: BudgetAsk; onChanged(): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AskProblem | null>(null)
  const waits = ask.state === 'waiting' && !ask.isOver
  const budget = own.budgets.find(b => b.waiting === ask.id)
  const back = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('budgets.ask.back', { params: { orgId, requestId: ask.id } })
    } catch (error) {
      const found = askProblem(error)
      if (!found.silent) setProblem(found)
    }
    setBusy(false)
    onChanged()
  }
  const when = formatRelative(ask.answeredAt ?? ask.createdAt, serverNow(), { locale })
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2" data-own-ask={ask.id} data-own-ask-state={ask.state}>
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span id={`ask-${ask.id}`} className="min-w-0 wrap-anywhere">{t('web.budgets.asks.more', { amount: budgetAmount(ask.amountUsd, locale), until: untilWords(ask.untilDay, own.timeZone, serverNow(), locale, t) })}</span>
        <Outcome ask={ask} />
      </span>
      <span className="text-secondary wrap-anywhere">
        {askedWords(ask, t)} · {ask.byRule ? t('web.budgets.asks.byRule', { when }) : ask.answeredBy ? t('web.budgets.asks.answeredBy', { name: apart(ask.answeredBy.name.trim() || t('web.budgets.somebody')), when }) : when}
      </span>
      {ask.reason !== '' && <span className="text-secondary wrap-anywhere whitespace-pre-line" dir="auto">{t('web.budgets.asks.quoted', { text: ask.reason })}</span>}
      {budget && <span className="text-secondary wrap-anywhere">{waitingWords(budget, t, locale)}</span>}
      {waits && <SecondaryButton className="self-start" aria-describedby={`ask-${ask.id}`} onClick={() => void back()} disabled={busy} aria-busy={busy} data-ask-back="">{t('web.budgets.asks.back')}</SecondaryButton>}
      {problem && <ProblemNotice problem={problem} />}
    </li>
  )
}
