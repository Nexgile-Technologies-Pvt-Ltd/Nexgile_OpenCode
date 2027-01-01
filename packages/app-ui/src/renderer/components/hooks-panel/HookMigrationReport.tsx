/**
 * The one-time move of OpenCode's hook files into hooks.json (MSH-20), as the
 * Hooks panel shows it:
 *
 * - a failed move: what went wrong, that the files were left in place and do
 *   not run, and Retry;
 * - hook files of a folder that is not trusted yet: they move (and run) once
 *   the folder is trusted;
 * - a finished move: each hook's old trigger → new event, what behaves
 *   differently, which ones were written disabled. Dismissing hides that
 *   report on this machine (the Output panel's Hooks channel keeps it).
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, ChevronDown, ChevronRight, FileInput } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Info_Badge } from '@/components/info/Info_Badge'
import { useRoleAllows } from '@/host'
import type { HooksListResult } from '../../../shared/types'
import { hookTriggerLabel } from './hook-format'

type Report = NonNullable<HooksListResult['migration']>['reports'][number]
type HookMigrationItem = Report['items'][number]

const DISMISSED_KEY = 'nexgile.hooks.migrationReportsDismissed'

function readDismissed(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function writeDismissed(keys: string[]): void {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(keys.slice(-50)))
  } catch {
    // Shown again next time
  }
}

const reportKey = (report: Report) => `${report.hooksJsonPath}@${report.at}`

/** A change of one migrated hook, worded from its code (the English message is the fallback). */
function ChangeLine({ change }: { change: HookMigrationItem['changes'][number] }) {
  const { t } = useTranslation()
  return (
    <li data-migration-change={change.code}>
      {t(`hooks.migration.change.${change.code}`, { ...(change.params ?? {}), defaultValue: change.message })}
    </li>
  )
}

function ItemRow({ item }: { item: HookMigrationItem }) {
  const { t } = useTranslation()
  const failed = item.status !== 'migrated'
  return (
    <li className="flex flex-col gap-0.5 py-1" data-migration-item={item.oldId}>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-foreground">{item.name}</span>
        {item.oldTrigger && item.newEvent && (
          <span className="text-secondary">
            {hookTriggerLabel(t, item.oldTrigger)} → <code>{item.newEvent}</code>
          </span>
        )}
        {failed
          ? <Info_Badge color="destructive">{t('hooks.migration.notMigrated')}</Info_Badge>
          : !item.enabled && <Info_Badge color="warning">{t('hooks.migration.writtenDisabled')}</Info_Badge>}
      </span>
      {(item.changes.length > 0 || (item.errors?.length ?? 0) > 0) && (
        <ul className="list-disc pl-5 text-tertiary">
          {item.errors?.map(error => <li key={error}>{error}</li>)}
          {item.changes.map((change, index) => <ChangeLine key={`${change.code}-${index}`} change={change} />)}
        </ul>
      )}
    </li>
  )
}

export interface HookMigrationReportProps {
  workspaceId: string
  workingDirectory?: string
  migration: HooksListResult['migration']
  onChanged: () => void
}

export function HookMigrationReport({ workspaceId, workingDirectory, migration, onChanged }: HookMigrationReportProps) {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = useState<string[]>(readDismissed)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [retrying, setRetrying] = useState(false)
  const mayRetry = useRoleAllows('hooks:retryMigration')
  if (!migration) return null

  const failed = migration.reports.filter(r => r.status === 'failed')
  const untrusted = migration.pending.filter(p => p.reason === 'untrusted')
  const done = migration.reports.filter(r => r.status === 'migrated' && r.items.length > 0 && !dismissed.includes(reportKey(r)))
  if (failed.length === 0 && untrusted.length === 0 && done.length === 0 && !migration.pending.some(p => p.reason === 'failed')) return null

  const retry = async () => {
    setRetrying(true)
    try {
      const result = await window.electronAPI.retryHookMigration(workspaceId, workingDirectory)
      const stillFailed = result.migration?.reports.some(r => r.status === 'failed')
      if (stillFailed) toast.error(t('hooks.migration.retryFailed'))
      else toast.success(t('hooks.migration.retried'))
      onChanged()
    } catch (err) {
      toast.error(t('hooks.migration.retryFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setRetrying(false)
    }
  }

  const dismiss = (report: Report) => {
    const next = [...dismissed, reportKey(report)]
    setDismissed(next)
    writeDismissed(next)
  }

  const scopeLabel = (scope: 'global' | 'project') => (scope === 'global' ? t('hooks.groupGlobal') : t('hooks.groupWorkspace'))
  const failedWithoutReport = migration.pending.filter(p => p.reason === 'failed' && !failed.some(r => r.scope === p.scope))

  return (
    <div className="flex flex-col gap-2 px-gutter pt-3" data-testid="hook-migration">
      {[...failed.map(r => ({ scope: r.scope, error: r.error ?? '' })), ...failedWithoutReport.map(p => ({ scope: p.scope, error: '' }))].map(({ scope, error }) => (
        <div key={`failed-${scope}`} role="alert" data-testid="hook-migration-failed" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-label-sm">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <AlertCircle className="size-4 shrink-0 text-destructive" />
            {t('hooks.migration.failedTitle', { scope: scopeLabel(scope) })}
          </span>
          {error && <span className="break-words text-secondary">{error}</span>}
          <span className="text-secondary">{t('hooks.migration.failedDescription')}</span>
          {mayRetry && (
            <div>
              <Button variant="secondary" size="sm" disabled={retrying} onClick={() => void retry()}>{t('hooks.migration.retry')}</Button>
            </div>
          )}
        </div>
      ))}
      {untrusted.map(pending => (
        <p key={`untrusted-${pending.scope}`} data-testid="hook-migration-untrusted" className="text-label-sm text-tertiary">
          {t('hooks.migration.untrusted', { count: pending.count })}
        </p>
      ))}
      {done.map(report => {
        const key = reportKey(report)
        const migrated = report.items.filter(i => i.status === 'migrated').length
        const attention = report.items.filter(i => i.status !== 'migrated' || !i.enabled).length
        return (
          <div key={key} data-testid="hook-migration-report" className="rounded-md border border-separator p-3 text-label-sm">
            <div className="flex items-start gap-2">
              <FileInput className="mt-0.5 size-4 shrink-0 text-secondary" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium text-foreground">{t('hooks.migration.title', { scope: scopeLabel(report.scope) })}</span>
                <span className="break-words text-secondary">{t('hooks.migration.summary', { count: migrated, path: report.hooksJsonPath, dir: report.migratedDir })}</span>
                {attention > 0 && <span className="text-secondary">{t('hooks.migration.attention', { count: attention })}</span>}
              </div>
            </div>
            <div className="mt-2 flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setOpen(prev => ({ ...prev, [key]: !prev[key] }))} aria-expanded={!!open[key]}>
                {open[key] ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                {t('hooks.migration.details')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => dismiss(report)}>{t('hooks.migration.dismiss')}</Button>
            </div>
            {open[key] && (
              <ul className="mt-1 flex flex-col">
                {report.items.map(item => <ItemRow key={`${item.oldId}-${item.sha256}`} item={item} />)}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}
