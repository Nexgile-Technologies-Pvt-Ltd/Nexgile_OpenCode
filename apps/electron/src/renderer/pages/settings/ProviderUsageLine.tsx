/**
 * PRV-06: what a profile has used, under its row in Settings → AI.
 *
 * - Signed in with ChatGPT: "Usage limits for Codex", the plan, and each window (5-hour,
 *   1-hour, daily, weekly) with its used % and when it resets.
 * - OpenRouter and Requesty: the remaining balance.
 *
 * The main process asks the provider (`getLlmConnectionUsage`); a failure shows its reason
 * with Retry.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  providerUsageKind,
  type CodexRateLimits,
  type CodexRateLimitWindow,
  type ProviderUsageConnection,
  type ProviderUsageResult,
} from '@config/provider-usage'
import { cn } from '@/lib/utils'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "3d 4h", "2h 10m", "45m", "under a minute". */
export function formatResetsIn(t: TFunction, ms: number): string {
  if (ms < MINUTE) return t('settings.ai.usage.durationUnderMinute')
  const days = Math.floor(ms / DAY)
  const hours = Math.floor((ms % DAY) / HOUR)
  const minutes = Math.floor((ms % HOUR) / MINUTE)
  if (days > 0) return t('settings.ai.usage.durationDaysHours', { days, hours })
  if (hours > 0) return t('settings.ai.usage.durationHoursMinutes', { hours, minutes })
  return t('settings.ai.usage.durationMinutes', { minutes })
}

function windowLabel(t: TFunction, window: CodexRateLimitWindow): string {
  switch (window.kind) {
    case 'fiveHour': return t('settings.ai.usage.windowFiveHour')
    case 'hourly': return t('settings.ai.usage.windowHourly')
    case 'daily': return t('settings.ai.usage.windowDaily')
    case 'weekly': return t('settings.ai.usage.windowWeekly')
    default:
      return window.windowSeconds
        ? t('settings.ai.usage.windowOther', { duration: formatResetsIn(t, window.windowSeconds * 1000) })
        : window.id === 'primary' ? t('settings.ai.usage.windowPrimary') : t('settings.ai.usage.windowSecondary')
  }
}

function planName(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}

function formatUsd(value: number, language: string): string {
  try {
    return new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
  } catch {
    return `$${value.toFixed(2)}`
  }
}

function errorText(t: TFunction, result: Extract<ProviderUsageResult, { ok: false }>): string {
  switch (result.code) {
    case 'not_signed_in': return t('settings.ai.usage.errorNotSignedIn')
    case 'auth': return t('settings.ai.usage.errorAuth')
    case 'http': return t('settings.ai.usage.errorHttp', { status: result.status ?? '?' })
    case 'network': return result.message ? t('settings.ai.usage.errorNetworkDetail', { message: result.message }) : t('settings.ai.usage.errorNetwork')
    case 'invalid_response': return t('settings.ai.usage.errorInvalid')
    default: return t('settings.ai.usage.errorUnsupported')
  }
}

function CodexWindowRow({ window, now }: { window: CodexRateLimitWindow; now: number }) {
  const { t, i18n } = useTranslation()
  const used = Math.max(0, Math.round(window.usedPercent))
  const resetsAt = window.resetsAt
  return (
    <div className="flex items-center gap-2 min-w-0" data-testid={`codex-window-${window.kind}`}>
      <span className="shrink-0 w-24 truncate">{windowLabel(t, window)}</span>
      <div
        className="h-1 w-20 shrink-0 overflow-hidden rounded-full bg-fill-hover"
        role="progressbar"
        aria-label={windowLabel(t, window)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(used, 100)}
      >
        <div
          className={cn('h-full rounded-full', used >= 90 ? 'bg-destructive' : used >= 70 ? 'bg-info' : 'bg-accent')}
          style={{ width: `${Math.min(used, 100)}%` }}
        />
      </div>
      <span className="shrink-0">{t('settings.ai.usage.usedPercent', { percent: used })}</span>
      {resetsAt !== undefined && (
        <span
          className="truncate"
          title={new Date(resetsAt).toLocaleString(i18n.resolvedLanguage)}
        >
          · {t('settings.ai.usage.resetsIn', { time: formatResetsIn(t, Math.max(0, resetsAt - now)) })}
        </span>
      )}
    </div>
  )
}

function CodexRateLimitsView({ usage, fetchedAt }: { usage: CodexRateLimits; fetchedAt: number }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1" data-testid="codex-rate-limits">
      <span>
        {t('settings.ai.usage.codexTitle')}
        {usage.plan && <> · {t('settings.ai.usage.plan', { plan: planName(usage.plan) })}</>}
      </span>
      {usage.windows.length === 0 && <span>{t('settings.ai.usage.noWindows')}</span>}
      {usage.windows.map(w => <CodexWindowRow key={w.id} window={w} now={fetchedAt} />)}
    </div>
  )
}

export interface ProviderUsageLineProps {
  slug: string
  connection: ProviderUsageConnection & { isAuthenticated?: boolean }
}

/** The usage of one profile, or nothing for a provider that has none to show. */
export function ProviderUsageLine({ slug, connection }: ProviderUsageLineProps) {
  const { t, i18n } = useTranslation()
  const kind = providerUsageKind(connection)
  const [result, setResult] = useState<ProviderUsageResult | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setResult(await window.electronAPI.getLlmConnectionUsage(slug))
    } catch (error) {
      setResult({ ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) })
    } finally {
      setLoading(false)
    }
  }, [slug])

  const authenticated = connection.isAuthenticated !== false
  useEffect(() => {
    if (!kind || !authenticated) return
    void load()
  }, [kind, authenticated, load])

  if (!kind || !authenticated) return null

  const isCodex = kind === 'codex'
  let body: React.ReactNode
  if (loading && !result?.ok) {
    body = <span>{isCodex ? t('settings.ai.usage.codexLoading') : t('settings.ai.usage.balanceLoading')}</span>
  } else if (!result) {
    body = null
  } else if (!result.ok) {
    body = (
      <span className="flex items-center gap-1.5 min-w-0" role="alert">
        <span className="truncate">
          {isCodex ? t('settings.ai.usage.codexError') : t('settings.ai.usage.balanceError')}: {errorText(t, result)}
        </span>
        <button
          type="button"
          className="shrink-0 underline underline-offset-2 hover:text-secondary"
          onClick={() => void load()}
        >
          {t('settings.ai.usage.retry')}
        </button>
      </span>
    )
  } else if (result.usage.kind === 'codex') {
    body = <CodexRateLimitsView usage={result.usage} fetchedAt={result.fetchedAt} />
  } else {
    body = (
      <span data-testid="provider-balance">
        {t('settings.ai.usage.balance', { amount: formatUsd(result.usage.remainingUsd, i18n.resolvedLanguage ?? 'en') })}
      </span>
    )
  }

  return (
    <div className="text-label-sm font-normal text-tertiary" data-testid={`provider-usage-${slug}`}>
      {body}
    </div>
  )
}
