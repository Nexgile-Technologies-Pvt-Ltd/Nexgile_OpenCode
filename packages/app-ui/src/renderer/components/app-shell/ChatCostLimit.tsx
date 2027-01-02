import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { PROJECT_COST_LIMIT_MAX_USD, costLimitProblem, parseTypedDollars } from '@nexgile/shared/projects/usage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRoleAllows } from '@/host'
import { twoWaysWords } from '@/lib/typed-number-words'

/** Dollars in the app's language: cents, or 4 places below a cent. */
export function dollars(value: number, language: string | undefined): string {
  const places = value > 0 && value < 0.01 ? 4 : 2
  return new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', minimumFractionDigits: places, maximumFractionDigits: places }).format(value)
}

/**
 * What this chat may cost, in the chat's details: what it spent, where the agent stops, and the field to raise the amount or to
 * take the limit away. Whoever may not change the chat reads the amounts only.
 */
export function ChatCostLimit({ sessionId, spentUsd, isUnpriced = false, limitUsd }: {
  sessionId: string
  spentUsd: number
  /** The model worked and nobody knows its price: a limit cannot stop it, and the hint says so. */
  isUnpriced?: boolean
  limitUsd: number | null | undefined
}) {
  const { t, i18n } = useTranslation()
  const id = React.useId()
  const mayChange = useRoleAllows(RPC_CHANNELS.sessions.COMMAND, [sessionId, { type: 'setCostLimit' }])
  const limit = limitUsd ?? null
  const [text, setText] = React.useState(limit === null ? '' : String(limit))
  const [saving, setSaving] = React.useState(false)
  React.useEffect(() => setText(limit === null ? '' : String(limit)), [limit])

  const typed = parseTypedDollars(text)
  const problem = text.trim() ? costLimitProblem(typed) : null
  const next = text.trim() ? typed : null
  const usd = (value: number) => dollars(value, i18n.resolvedLanguage)
  const save = async () => {
    if (problem || next === limit || saving) return
    setSaving(true)
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'setCostLimit', usd: next })
    } catch (error) {
      toast.error(t('chat.costLimit.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setSaving(false)
    }
  }
  if (limit === null && !mayChange) return null
  const used = limit === null ? 0 : Math.min(1, spentUsd / limit)
  return (
    <div className="shrink-0 border-b border-subtle px-4 py-3" data-chat-cost-limit={limit ?? ''}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-label-sm">
        <span className="font-medium text-secondary">{t('chat.costLimit.title')}</span>
        {isUnpriced ? <span className="text-secondary" data-cost-unknown="">{t('chat.costLimit.notKnown')}</span> : limit !== null && <span className="tabular-nums text-secondary">{t('chat.costLimit.of', { spent: usd(spentUsd), limit: usd(limit) })}</span>}
      </div>
      {limit !== null && !isUnpriced && (
        <div
          role="meter" aria-label={t('chat.costLimit.title')} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(limit, spentUsd)}
          aria-valuetext={t('chat.costLimit.of', { spent: usd(spentUsd), limit: usd(limit) })} className="mb-2.5 h-1.5 overflow-hidden rounded-full bg-sunken"
        >
          <div className={used >= 1 ? 'h-full rounded-full bg-destructive-solid' : 'h-full rounded-full bg-accent-solid'} style={{ width: `${Math.max(used * 100, spentUsd > 0 ? 2 : 0)}%` }} />
        </div>
      )}
      {mayChange && (
        <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); void save() }}>
          <Input
            id={id} value={text} inputMode="decimal" autoComplete="off" aria-label={t('chat.costLimit.field')} aria-invalid={!!problem} aria-describedby={`${id}-hint`}
            placeholder={t('projectUsage.noLimit')} className="min-w-0 flex-1" onChange={event => setText(event.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={saving || !!problem || next === limit}>{t('chat.costLimit.save')}</Button>
        </form>
      )}
      <p id={`${id}-hint`} className={problem ? 'mt-1.5 text-label-sm text-destructive' : 'mt-1.5 text-label-sm text-tertiary'}>
        {problem === 'too-high' ? t('projectUsage.limitTooHigh', { max: usd(PROJECT_COST_LIMIT_MAX_USD) }) : problem ? twoWaysWords(t, text) ?? t('projectUsage.badLimit') : isUnpriced ? t('chat.costLimit.unpriced') : limit === null ? t('chat.costLimit.hint') : t('chat.costLimit.stops')}
      </p>
    </div>
  )
}
