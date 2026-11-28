/**
 * SkillScanCard (SKL-04, #181): the install scan's findings card of the Skills
 * Marketplace preview, an update, and an installed skill's details. The scan is
 * OpenCode's own security scanner (#66); the card is the Coding Agent's
 * `webview-ui/src/components/skills/SkillScanCard.tsx` (f23a485).
 *
 * Every finding was read from the package: its file, match, rule and reason are
 * plain text nodes, never markup.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { skillScanGate, type SkillScanFinding, type SkillScanProgress, type SkillScanSeverity, type SkillScanSummary } from '@nexgile/shared/skills/skill-scan'
import type { SkillsPolicyScanLevel } from '@nexgile/shared/skills/skills-policy'
import { formatBytes } from './SkillDetailView'

const S = 'settings.skills.scan'

const levelOf = (scan: SkillScanSummary | undefined, level: SkillsPolicyScanLevel | undefined): SkillsPolicyScanLevel =>
  level ?? scan?.policy ?? 'warn'

/** Colour pairs with the severity word, never stands in for it */
const SEVERITY_CLASS: Record<SkillScanSeverity, string> = {
  high: 'text-destructive',
  medium: 'text-warning',
  low: 'text-tertiary',
}

function FindingRow({ finding, showNew }: { finding: SkillScanFinding; showNew: boolean }) {
  const { t } = useTranslation()
  return (
    <li
      data-testid="skill-scan-finding"
      data-severity={finding.severity}
      className="flex flex-col gap-0.5 border-b border-border/40 px-2 py-1.5 text-caption last:border-b-0"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className={cn('font-semibold', SEVERITY_CLASS[finding.severity])}>{t(`${S}.severity.${finding.severity}`)}</span>
        {showNew && finding.isNew && (
          <span className="rounded border border-warning px-1 text-[10px] text-warning" data-testid="skill-scan-new">{t(`${S}.new`)}</span>
        )}
        <code className="break-all">{finding.line > 0 ? `${finding.file}:${finding.line}` : finding.file}</code>
      </div>
      <span className="break-words">{finding.reason}</span>
      {finding.match && (
        <code className="block whitespace-pre-wrap break-all rounded bg-fill-hover px-1.5 py-1">{finding.match}</code>
      )}
      <span className="break-all text-[11px] text-tertiary">{finding.ruleId} · {finding.source}</span>
    </li>
  )
}

export interface SkillScanCardProps {
  scan: SkillScanSummary
  /** The `scanBeforeInstall` level it was scanned under */
  level?: SkillsPolicyScanLevel
  /** `preview`: before an install; `update`: a new version, marking what is new; `installed`: no gate */
  variant?: 'preview' | 'update' | 'installed'
  /** The tick, for High findings under `warn`. Without `onAcceptedChange` no tick is offered. */
  accepted?: boolean
  onAcceptedChange?: (accepted: boolean) => void
  'data-testid'?: string
}

export function SkillScanCard({ scan, level, variant = 'preview', accepted = false, onAcceptedChange, 'data-testid': testId = 'skill-scan-card' }: SkillScanCardProps) {
  const { t } = useTranslation()
  const acceptId = React.useId()
  const { high, medium, low } = scan.counts
  const total = high + medium + low
  const gate = variant === 'installed' ? undefined : skillScanGate(scan, levelOf(scan, level))
  const newCount = variant === 'update' ? scan.findings.filter(finding => finding.isNew).length : 0
  const title = variant === 'installed' ? t(`${S}.titleInstalled`) : variant === 'update' ? t(`${S}.titleUpdate`) : t(`${S}.title`)

  return (
    <section
      data-testid={testId}
      aria-label={title}
      className={cn('flex flex-col gap-2 rounded-[8px] border px-3 py-2 text-label-sm', high > 0 ? 'border-destructive/50' : 'border-border/60')}
    >
      <div className="flex items-start gap-2">
        {total > 0
          ? <ShieldAlert className={cn('mt-0.5 size-4 shrink-0', SEVERITY_CLASS[high > 0 ? 'high' : 'medium'])} aria-hidden />
          : <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold">{title}</span>
          <span data-testid="skill-scan-counts">{total > 0 ? t(`${S}.counts`, { high, medium, low }) : t(`${S}.none`)}</span>
          {newCount > 0 && <span data-testid="skill-scan-new-count">{t(`${S}.newCount`, { count: newCount })}</span>}
          <span className="text-tertiary">
            {t(`${S}.checked`, { count: scan.files, size: formatBytes(scan.bytes), seconds: (scan.durationMs / 1000).toFixed(1) })}
          </span>
        </div>
      </div>

      <span className="text-caption text-tertiary" data-testid="skill-scan-scanners">{t(`${S}.scanners.builtin`)}</span>

      {scan.findings.length > 0 && (
        <ul aria-label={t(`${S}.findingsLabel`)} className="m-0 flex max-h-72 list-none flex-col overflow-y-auto rounded-[6px] border border-border/60 p-0">
          {scan.findings.map((finding, index) => (
            <FindingRow key={`${index}:${finding.ruleId}:${finding.file}:${finding.line}`} finding={finding} showNew={variant === 'update'} />
          ))}
        </ul>
      )}

      {scan.truncated && total > scan.findings.length && (
        <span className="text-tertiary">{t(`${S}.truncated`, { shown: scan.findings.length, total })}</span>
      )}

      {gate?.kind === 'blocked' && (
        <p data-testid="skill-scan-blocked" className="m-0 text-destructive">{t(`${S}.blocked`, { count: gate.high })}</p>
      )}

      {gate?.kind === 'needs-acceptance' && onAcceptedChange && (
        <div className="flex flex-col gap-1">
          <span className="text-destructive">{t(`${S}.needsAcceptance`, { count: gate.high })}</span>
          <label htmlFor={acceptId} className="flex cursor-pointer items-start gap-2">
            <input
              id={acceptId}
              type="checkbox"
              data-testid="skill-scan-accept"
              checked={accepted}
              onChange={(event) => onAcceptedChange(event.target.checked)}
              className="mt-0.5"
            />
            <span className="font-medium">{t(`${S}.accept`)}</span>
          </label>
        </div>
      )}
    </section>
  )
}

/** Said in place of the card when the policy switched the scan off */
export function SkillScanOffNote() {
  const { t } = useTranslation()
  return <p data-testid="skill-scan-off" className="m-0 text-caption text-tertiary">{t(`${S}.off`)}</p>
}

/** The newest progress of the scan behind `requestId` */
export function useSkillScanProgress(requestId: string | undefined): SkillScanProgress | undefined {
  const [latest, setLatest] = React.useState<{ requestId: string; progress: SkillScanProgress } | undefined>()
  React.useEffect(() => {
    if (!requestId) return
    return window.electronAPI.onSkillScanProgress((event) => {
      if (event?.requestId === requestId && event.progress) setLatest({ requestId, progress: event.progress })
    })
  }, [requestId])
  return latest && latest.requestId === requestId ? latest.progress : undefined
}

/** A short random id for one preview, install or update */
export function newScanRequestId(): string {
  return `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * The progress line and Cancel of a scan still running. Cancel stops the downloads
 * and the scan of `requestId`; the request then answers that nothing was installed.
 */
export function SkillScanProgressLine({ requestId }: { requestId: string | undefined }) {
  const { t } = useTranslation()
  const progress = useSkillScanProgress(requestId)
  const [cancelled, setCancelled] = React.useState<string | undefined>()
  if (!requestId) return null
  const finished = progress?.phase === 'rules' && progress.done >= progress.total
  const cancelling = cancelled === requestId
  const text = !progress
    ? t(`${S}.progress.waiting`)
    : finished
      ? t(`${S}.progress.done`)
      : progress.phase === 'download'
        ? t(`${S}.progress.download`, { done: progress.done, total: progress.total })
        : t(`${S}.progress.rules`, { done: progress.done, total: progress.total })
  return (
    <div data-testid="skill-scan-progress" className="flex flex-wrap items-center gap-2 text-label-sm">
      <span role="status" className="text-secondary">{text}</span>
      {!finished && (
        <Button
          variant="secondary"
          size="sm"
          disabled={cancelling}
          data-testid="skill-scan-cancel"
          onClick={() => {
            setCancelled(requestId)
            void window.electronAPI.cancelSkillScan(requestId)
          }}
        >
          {cancelling ? t(`${S}.progress.cancelling`) : t(`${S}.progress.cancel`)}
        </Button>
      )}
    </div>
  )
}
