/**
 * PRV-06: what a profile has used, under its row in Settings → AI.
 *
 * - Signed in with ChatGPT: "Usage Limits for Codex (Plus)" and each window ("5h limit",
 *   "1h limit", "Daily limit", "Weekly limit", else "<n>d/h/m limit") with
 *   "<n>% used • Resets in <time>", worded as in the Coding Agent.
 * - OpenRouter and Requesty: the remaining balance, a link to the provider's page for it
 *   (OpenRouter's API keys, Requesty's settings).
 *
 * The main process asks the provider (`getLlmConnectionUsage`); a failure shows its reason
 * with Retry.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  providerBalancePageUrl,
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

/** The window's name as the Coding Agent words it: "5h limit", "Weekly limit", "3d limit", else "Usage". */
export function windowLabel(t: TFunction, window: Pick<CodexRateLimitWindow, 'kind' | 'windowSeconds'>): string {
  switch (window.kind) {
    case 'fiveHour': return t('settings.ai.usage.windowFiveHour')
    case 'hourly': return t('settings.ai.usage.windowHourly')
    case 'daily': return t('settings.ai.usage.windowDaily')
    case 'weekly': return t('settings.ai.usage.windowWeekly')
  }
  const minutes = window.windowSeconds ? Math.round(window.windowSeconds / 60) : 0
  if (minutes <= 0) return t('settings.ai.usage.windowUsage')
  if (minutes % (24 * 60) === 0) return t('settings.ai.usage.windowDays', { days: minutes / (24 * 60) })
  if (minutes % 60 === 0) return t('settings.ai.usage.windowHours', { hours: minutes / 60 })
  return t('settings.ai.usage.windowMinutes', { minutes })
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

/** Why the usage is not there. Codex has a sign-in; a balance is asked for with the connection's API key. */
export function usageErrorText(t: TFunction, result: Extract<ProviderUsageResult, { ok: false }>, isCodex: boolean): string {
  switch (result.code) {
    case 'not_signed_in': return isCodex ? t('settings.ai.usage.errorNotSignedIn') : t('settings.ai.usage.errorNoKey')
    case 'auth': return isCodex ? t('settings.ai.usage.errorAuth') : t('settings.ai.usage.errorKey')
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
      {/* "42% used • Resets in 2h 9m", one line as in the Coding Agent */}
      <span
        className="truncate"
        title={resetsAt !== undefined ? new Date(resetsAt).toLocaleString(i18n.resolvedLanguage) : undefined}
      >
        {[
          t('settings.ai.usage.usedPercent', { percent: used }),
          resetsAt !== undefined ? t('settings.ai.usage.resetsIn', { time: formatResetsIn(t, Math.max(0, resetsAt - now)) }) : '',
        ].filter(Boolean).join(' • ')}
      </span>
    </div>
  )
}

function CodexRateLimitsView({ usage, fetchedAt }: { usage: CodexRateLimits; fetchedAt: number }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1" data-testid="codex-rate-limits">
      <span className="text-secondary">
        {usage.plan
          ? t('settings.ai.usage.codexTitleWithPlan', { plan: planName(usage.plan) })
          : t('settings.ai.usage.codexTitle')}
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
          {isCodex ? t('settings.ai.usage.codexError') : t('settings.ai.usage.balanceError')}: {usageErrorText(t, result, isCodex)}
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
    const pageUrl = providerBalancePageUrl(result.usage.kind, connection.baseUrl)
    body = (
      <span data-testid="provider-balance">
        {t('settings.ai.usage.balance')}{' '}
        <button
          type="button"
          className="underline underline-offset-2 hover:text-secondary"
          title={pageUrl}
          data-testid="provider-balance-link"
          onClick={() => void window.electronAPI.openUrl(pageUrl)}
        >
          {formatUsd(result.usage.remainingUsd, i18n.resolvedLanguage ?? 'en')}
        </button>
      </span>
    )
  }

  return (
    <div className="text-label-sm font-normal text-tertiary" data-testid={`provider-usage-${slug}`}>
      {body}
    </div>
  )
}
