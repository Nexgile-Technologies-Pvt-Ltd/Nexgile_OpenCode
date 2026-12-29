/**
 * Security scan review (#66, CW-36)
 *
 * Every plugin and skill install is scanned. When the scan finds something to
 * review, nothing is installed: SecurityReviewDialog lists the findings by
 * severity with "Install anyway" and "Cancel". "Install anyway" repeats the
 * install with the reviewed report's content hash, so the acceptance only
 * covers the files the user saw. Critical findings can be locked by the
 * organization's policy (managed-catalog.json `security.allowOverride`).
 *
 * - useReviewedInstall: runs an install and puts the dialog in front of the
 *   user when needed
 * - ScanFindings / ScanSummary: the stored report on a plugin's details
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ScanFinding, ScanSeverity, SecurityScanReport } from '@nexgile/shared/security-scan/types'

const SEVERITY_ORDER: ScanSeverity[] = ['critical', 'high', 'medium', 'low', 'info']

const SEVERITY_TEXT: Record<ScanSeverity, string> = {
  critical: 'text-destructive',
  high: 'text-destructive',
  medium: 'text-info',
  low: 'text-secondary',
  info: 'text-tertiary',
}

const SEVERITY_KEYS: Record<ScanSeverity, string> = {
  critical: 'settings.plugins.severityCritical',
  high: 'settings.plugins.severityHigh',
  medium: 'settings.plugins.severityMedium',
  low: 'settings.plugins.severityLow',
  info: 'settings.plugins.severityInfo',
}

/** Severity counts of a report, worst first, without empty ones */
export function ScanSummary({ report, className }: { report: SecurityScanReport; className?: string }) {
  const { t } = useTranslation()
  const present = SEVERITY_ORDER.filter(s => report.counts[s] > 0)
  if (present.length === 0) {
    return (
      <span className={cn('inline-flex items-center gap-1 text-success', className)}>
        <ShieldCheck className="size-3.5" aria-hidden />
        {t('settings.plugins.scanClean')}
      </span>
    )
  }
  return (
    <span role="group" className={cn('inline-flex flex-wrap items-center gap-x-3 gap-y-1', className)} aria-label={t('settings.plugins.scanCounts')}>
      {present.map(severity => (
        <span key={severity} className={cn('font-medium', SEVERITY_TEXT[severity])}>
          {t(SEVERITY_KEYS[severity])}: {report.counts[severity]}
        </span>
      ))}
    </span>
  )
}

function FindingRow({ finding }: { finding: ScanFinding }) {
  return (
    <li className="space-y-0.5">
      <div className="text-label-sm">
        <span className="font-mono text-tertiary">{finding.file}{finding.line ? `:${finding.line}` : ''}</span>
        {' — '}
        <span>{finding.message}</span>
      </div>
      {finding.excerpt ? (
        <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded bg-foreground/5 px-2 py-1 font-mono text-[0.6875rem] text-secondary">
          {finding.excerpt}
        </pre>
      ) : null}
    </li>
  )
}

/** Findings grouped by severity, worst first */
export function ScanFindings({ report, className }: { report: SecurityScanReport; className?: string }) {
  const { t } = useTranslation()
  const groups = SEVERITY_ORDER
    .map(severity => ({ severity, findings: report.findings.filter(f => f.severity === severity) }))
    .filter(group => group.findings.length > 0)
  if (groups.length === 0) return null
  return (
    <div className={cn('space-y-3', className)} aria-label={t('settings.plugins.scanFindings')} role="list">
      {groups.map(group => (
        <section key={group.severity} role="listitem" aria-label={`${t(SEVERITY_KEYS[group.severity])}: ${group.findings.length}`}>
          <h4 className={cn('mb-1 text-label-sm font-semibold uppercase tracking-wide', SEVERITY_TEXT[group.severity])}>
            {t(SEVERITY_KEYS[group.severity])} ({group.findings.length})
          </h4>
          <ul className="space-y-1.5">
            {group.findings.map((finding, index) => <FindingRow key={`${finding.rule}:${finding.file}:${index}`} finding={finding} />)}
          </ul>
        </section>
      ))}
      {report.truncated ? <p className="text-label-sm text-tertiary">{t('settings.plugins.scanTruncated')}</p> : null}
    </div>
  )
}

export interface SecurityReviewDialogProps {
  open: boolean
  report: SecurityScanReport | null
  /** Critical findings and the organization does not allow installing anyway */
  blockedByPolicy?: boolean
  /** 'install' for an install, 'approve' to turn on a plugin the agent created */
  mode?: 'install' | 'approve'
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function SecurityReviewDialog({ open, report, blockedByPolicy, mode = 'install', busy, onConfirm, onCancel }: SecurityReviewDialogProps) {
  const { t } = useTranslation()
  if (!report) return null
  const critical = report.verdict === 'blocked'
  const description = mode === 'approve'
    ? 'settings.plugins.securityApproveDesc'
    : critical ? 'settings.plugins.securityCriticalDesc' : 'settings.plugins.securityReviewDesc'
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className={cn('size-5', critical ? 'text-destructive' : 'text-info')} aria-hidden />
            {t('settings.plugins.securityReviewTitle')}
          </DialogTitle>
          <DialogDescription>
            {t(description, { name: report.name })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="text-label-sm">
            <ScanSummary report={report} />
            <span className="ml-3 text-tertiary">{t('settings.plugins.scanFiles', { count: report.fileCount })}</span>
          </div>
          <ScanFindings report={report} className="max-h-[50vh] overflow-y-auto pr-1" />
          {blockedByPolicy ? (
            <p className="rounded bg-destructive-tint px-3 py-2 text-label-sm text-destructive" role="alert">
              {t(mode === 'approve' ? 'settings.plugins.securityPolicyBlockedTurnOn' : 'settings.plugins.securityPolicyBlocked')}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant={critical ? 'danger-solid' : 'primary'} onClick={onConfirm} disabled={busy || blockedByPolicy}>
            {busy ? <Spinner className="text-sm" /> : null}
            {mode === 'approve' ? t('settings.plugins.turnOnAnyway') : t('settings.plugins.installAnyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Whether the organization lets users accept critical findings
 * (managed-catalog.json `security.allowOverride`), read while `active`.
 * Null until known.
 */
export function useOverrideAllowed(active: boolean): boolean | null {
  const [allowed, setAllowed] = React.useState<boolean | null>(null)
  React.useEffect(() => {
    if (!active) return
    let cancelled = false
    window.electronAPI.getCatalogSettings()
      .then(view => { if (!cancelled) setAllowed(view.managed?.security?.allowOverride ?? true) })
      .catch(() => { if (!cancelled) setAllowed(true) })
    return () => { cancelled = true }
  }, [active])
  return allowed
}

/** What an install call returns, as far as the review needs it */
export interface ReviewableResult {
  success: boolean
  scan?: SecurityScanReport
  needsReview?: boolean
  blockedByPolicy?: boolean
}

interface PendingReview<R> {
  result: R
  attempt: (acceptScan?: string) => Promise<R>
  resolve: (result: R | null) => void
}

/**
 * Run an install and, when its scan needs a review, ask the user before it
 * completes. `install(acceptScan?)` is the install call; the returned promise
 * gives the final result, or null when the user cancelled.
 */
export function useReviewedInstall<R extends ReviewableResult>(): {
  install: (attempt: (acceptScan?: string) => Promise<R>) => Promise<R | null>
  dialog: React.ReactNode
} {
  const [pending, setPending] = React.useState<PendingReview<R> | null>(null)
  const [busy, setBusy] = React.useState(false)

  const install = React.useCallback(async (attempt: (acceptScan?: string) => Promise<R>): Promise<R | null> => {
    const result = await attempt()
    if (!result.needsReview || !result.scan) return result
    return new Promise<R | null>((resolve) => setPending({ result, attempt, resolve }))
  }, [])

  const cancel = React.useCallback(() => {
    pending?.resolve(null)
    setPending(null)
  }, [pending])

  const confirm = React.useCallback(async () => {
    if (!pending?.result.scan) return
    setBusy(true)
    try {
      const result = await pending.attempt(pending.result.scan.contentHash)
      if (result.needsReview && result.scan) {
        // The content changed since the scan the user saw: show the new findings
        setPending({ ...pending, result })
        return
      }
      pending.resolve(result)
      setPending(null)
    } catch (error) {
      pending.resolve({ success: false, error: error instanceof Error ? error.message : String(error) } as unknown as R)
      setPending(null)
    } finally {
      setBusy(false)
    }
  }, [pending])

  const dialog = (
    <SecurityReviewDialog
      open={!!pending}
      report={pending?.result.scan ?? null}
      blockedByPolicy={pending?.result.blockedByPolicy}
      busy={busy}
      onConfirm={() => void confirm()}
      onCancel={cancel}
    />
  )
  return { install, dialog }
}
