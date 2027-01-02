/**
 * Settings → Usage on a project's page (PRJ-10, issue #212): what the project spent and
 * its optional cost limit.
 *
 * - **Spent**: the sum of the project's sessions' cost, the same number each session shows,
 *   with the limit beside it; by session, by model and by day below (model and day come
 *   from the project's usage ledger, which counts turns from when it was added).
 * - **Cost limit** in US dollars: once the spend reaches it, no new turn starts in the
 *   project's sessions and its scheduled tasks do not run, each saying why; a turn already
 *   running finishes. Raise or remove the limit to go on.
 *
 * The limit and the words follow the Nexgile Coding Agent's Project settings → Usage.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import {
  PROJECT_COST_LIMIT_MAX_USD,
  costLimitProblem,
  hasNoPrice,
  parseTypedDollars,
  type ProjectUsageRow,
  type ProjectUsageSummary,
} from '@nexgile/shared/projects/usage'
import { Info_Alert, Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ownUseOfHost } from '@/host'
import { navigate, routes } from '@/lib/navigate'
import { twoWaysWords } from '@/lib/typed-number-words'
import { useInOrder } from '@/hooks/useInOrder'
import { FieldsForRole } from '@/components/ui/fields-for-role'

/** Rows a breakdown shows before "Show all". */
const FIRST_ROWS = 5

interface ProjectUsageSectionProps {
  workspaceId: string
  project: LoadedProject
}

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

export function ProjectUsageSection({ workspaceId, project }: ProjectUsageSectionProps) {
  const { t, i18n } = useTranslation()
  const OwnUsePart = ownUseOfHost()?.Part
  const [usage, setUsage] = React.useState<ProjectUsageSummary | null>(null)
  const [loading, setLoading] = React.useState(true)
  const savedLimit = typeof project.config.costLimitUsd === 'number' ? project.config.costLimitUsd : undefined
  const [limitText, setLimitText] = React.useState(savedLimit !== undefined ? String(savedLimit) : '')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    setLimitText(savedLimit !== undefined ? String(savedLimit) : '')
  }, [savedLimit])

  const usd = React.useCallback((value: number) => {
    const places = value > 0 && value < 0.01 ? 4 : 2
    return new Intl.NumberFormat(i18n.resolvedLanguage, {
      style: 'currency', currency: 'USD', minimumFractionDigits: places, maximumFractionDigits: places,
    }).format(value)
  }, [i18n.resolvedLanguage])
  const count = React.useCallback((value: number) => value.toLocaleString(i18n.resolvedLanguage), [i18n.resolvedLanguage])

  const begin = useInOrder(`${workspaceId}/${project.config.id}`)
  const load = React.useCallback(async () => {
    const isToShow = begin()
    try {
      const next = await window.electronAPI.getProjectUsage(workspaceId, project.config.id)
      if (isToShow()) setUsage(next)
    } catch (err) {
      console.error('[ProjectUsage] Failed to load usage:', err)
    } finally {
      if (isToShow()) setLoading(false)
    }
  }, [workspaceId, project.config.id, begin])

  // Again when the limit changes (the project reloads), and when the window comes back into focus.
  React.useEffect(() => { void load() }, [load, savedLimit])
  React.useEffect(() => {
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const typed = parseTypedDollars(limitText)
  const problem = limitText.trim() ? costLimitProblem(typed) : null
  const changed = limitText.trim() ? typed !== savedLimit : savedLimit !== undefined
  const problemText = problem === 'too-high'
    ? t('projectUsage.limitTooHigh', { max: usd(PROJECT_COST_LIMIT_MAX_USD) })
    : problem ? twoWaysWords(t, limitText) ?? t('projectUsage.badLimit') : null

  const saveLimit = React.useCallback(async (value: number | null) => {
    setSaving(true)
    try {
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { costLimitUsd: value })
      toast.success(value === null ? t('projectUsage.limitRemoved') : t('projectUsage.limitSaved', { limit: usd(value) }))
      await load()
    } catch (err) {
      toast.error(t('projectUsage.limitSaveFailed', { error: cleanError(err) }))
    } finally {
      setSaving(false)
    }
  }, [workspaceId, project.config.slug, load, t, usd])

  const reached = usage?.reached ?? false
  const unpriced = (usage?.byModel ?? []).filter(row => row.key && hasNoPrice(row)).map(row => row.key)

  return (
    <Info_Section
      title={t('projectUsage.title')}
      description={t('projectUsage.hint')}
      actions={
        <IconButton
          size="sm"
          aria-label={t('common.refresh')}
          tooltip
          icon={<RefreshCw className="size-3.5" />}
          onClick={() => { void load() }}
        />
      }
    >
      <div className="space-y-4 px-3.5 py-3.5" data-testid="project-usage">
        {/* Cost limit */}
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            if (!problem && changed) void saveLimit(limitText.trim() ? typed : null)
          }}
        >
          <label className="block text-label font-medium text-foreground" htmlFor="project-cost-limit">
            {t('projectUsage.costLimit')}
          </label>
          <FieldsForRole channel="projects:update" className="flex min-w-0 flex-wrap items-center gap-2">
            <Input
              id="project-cost-limit"
              value={limitText}
              onChange={(e) => setLimitText(e.target.value)}
              placeholder={t('projectUsage.noLimit')}
              inputMode="decimal"
              aria-invalid={!!problem}
              aria-describedby="project-cost-limit-problem"
              className="w-40"
            />
            <Button type="submit" variant="secondary" disabled={saving || !!problem || !changed}>
              {t('projectUsage.saveLimit')}
            </Button>
            {savedLimit !== undefined && (
              <Button type="button" variant="ghost" disabled={saving} onClick={() => { void saveLimit(null) }}>
                {t('projectUsage.removeLimit')}
              </Button>
            )}
          </FieldsForRole>
          {problemText
            ? <div id="project-cost-limit-problem" role="alert" className="text-label-sm text-destructive">{problemText}</div>
            : <div id="project-cost-limit-problem" className="text-label-sm text-tertiary">{t('projectUsage.costLimitHint')}</div>}
        </form>

        {reached && usage?.limitUsd !== undefined && (
          <Info_Alert variant="error" inline icon={<AlertCircle />} role="status">
            {t('projectUsage.reached', { limit: usd(usage.limitUsd) })}
          </Info_Alert>
        )}

        {/* What the project spent */}
        <div className="space-y-1">
          <div className="text-label font-medium text-foreground">{t('projectUsage.spentHeading')}</div>
          {loading && !usage ? (
            <div className="text-label-sm text-tertiary">{t('projectUsage.loading')}</div>
          ) : usage ? (
            <>
              <div className="text-title tabular-nums text-foreground" data-testid="project-usage-spent">
                {usage.spentUsd === 0 && unpriced.length > 0
                  ? t('projectUsage.notKnown')
                  : usage.limitUsd !== undefined
                  ? t('projectUsage.spentOfLimit', { cost: usd(usage.spentUsd), limit: usd(usage.limitUsd) })
                  : usd(usage.spentUsd)}
              </div>
              {OwnUsePart && usage.spentUsd > 0 && <OwnUsePart of={{ runnerProjectId: project.config.slug }} cost={usage.spentUsd} />}
              {usage.turns > 0 && (
                <div className="text-label-sm text-tertiary tabular-nums">
                  {t('projectUsage.tokens', { count: usage.turns, in: count(usage.inputTokens), out: count(usage.outputTokens) })}
                </div>
              )}
              {unpriced.length > 0 && (
                <div className="text-label-sm text-tertiary" data-testid="project-usage-unpriced">
                  {t('projectUsage.unpriced', { models: unpriced.join(', ') })}
                </div>
              )}
              {usage.goneUsd >= 0.005 && (
                <div className="text-label-sm text-tertiary" data-testid="project-usage-gone">
                  {t('projectUsage.gone', { cost: usd(usage.goneUsd) })}
                </div>
              )}
              {usage.notBrokenDownUsd > 0 && (
                <div className="text-label-sm text-tertiary">
                  {t('projectUsage.notBrokenDown', { cost: usd(usage.notBrokenDownUsd) })}
                </div>
              )}
            </>
          ) : null}
        </div>

        {usage && usage.bySession.length === 0 && usage.byDay.length === 0 ? (
          <div className="text-label text-tertiary">{t('projectUsage.nothing')}</div>
        ) : usage ? (
          <>
            <Breakdown
              title={t('projectUsage.bySession')}
              keyLabel={t('projectUsage.session')}
              rows={usage.bySession}
              usd={usd}
              count={count}
              renderKey={(row) => (
                <button
                  type="button"
                  className="max-w-full truncate text-left underline-offset-2 hover:underline"
                  onClick={() => navigate(routes.view.allSessions(row.key))}
                >
                  {row.label || t('projectUsage.unnamedSession')}
                </button>
              )}
            />
            <Breakdown
              title={t('projectUsage.byModel')}
              keyLabel={t('projectUsage.model')}
              rows={usage.byModel}
              usd={usd}
              count={count}
              renderKey={(row) => row.key || t('projectUsage.noModel')}
            />
            <Breakdown
              title={t('projectUsage.byDay')}
              keyLabel={t('projectUsage.day')}
              rows={usage.byDay}
              usd={usd}
              count={count}
              renderKey={(row) => new Date(`${row.key}T12:00:00`).toLocaleDateString(i18n.resolvedLanguage, { year: 'numeric', month: 'short', day: 'numeric' })}
            />
          </>
        ) : null}
        <p className="text-label-sm text-tertiary">{t('projectUsage.source')}</p>
      </div>
    </Info_Section>
  )
}

function Breakdown({
  title,
  keyLabel,
  rows,
  usd,
  count,
  renderKey,
}: {
  title: string
  keyLabel: string
  rows: ProjectUsageRow[]
  usd: (n: number) => string
  count: (n: number) => string
  renderKey: (row: ProjectUsageRow) => React.ReactNode
}) {
  const { t } = useTranslation()
  const [all, setAll] = React.useState(false)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, FIRST_ROWS)
  return (
    <div className="space-y-1.5">
      <div className="text-label font-medium text-foreground">{title}</div>
      <table className="w-full table-fixed text-label-sm" aria-label={title}>
        <thead className="text-tertiary">
          <tr>
            <th className="w-1/2 py-1 text-left font-normal">{keyLabel}</th>
            <th className="py-1 text-right font-normal">{t('projectUsage.cost')}</th>
            <th className="py-1 text-right font-normal">{t('projectUsage.tokensColumn')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-separator">
          {shown.map(row => (
            <tr key={row.key || '-'}>
              <td className="truncate py-1.5 pr-3 text-foreground">{renderKey(row)}</td>
              <td className="py-1.5 text-right tabular-nums text-foreground">{hasNoPrice(row) ? t('projectUsage.noPrice') : usd(row.costUsd)}</td>
              <td className="py-1.5 text-right tabular-nums text-secondary">
                {t('projectUsage.tokensCell', { in: count(row.inputTokens), out: count(row.outputTokens) })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > FIRST_ROWS && (
        <Button size="sm" variant="ghost" onClick={() => setAll(v => !v)}>
          {all ? t('projectUsage.showFewer') : t('projectUsage.showAll', { count: rows.length })}
        </Button>
      )}
    </div>
  )
}
