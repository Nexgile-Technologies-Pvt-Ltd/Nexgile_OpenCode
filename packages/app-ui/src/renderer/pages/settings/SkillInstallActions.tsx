/**
 * SkillInstallActions (SKL-03, #180): Install to Global or Project, Update / Up to date,
 * Uninstall (asks first), and "Discard local changes?" when an update or uninstall would
 * discard the person's edits. Errors (conflict, network, rate limit, …) show under the buttons.
 *
 * Mirrors the action box of the Coding Agent's `SkillDetailView.tsx`.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, PenLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SkillsErrorNotice } from './SkillDetailView'
import { skillsErrorDetail } from './skills-update-check'
import { SkillScanCard, SkillScanOffNote, SkillScanProgressLine } from './SkillScanCard'
import { skillScanAllows, skillScanGate, type SkillScanSummary } from '@nexgile/shared/skills/skill-scan'
import type { SkillsPolicyScanLevel } from '@nexgile/shared/skills/skills-policy'
import type {
  MarketplaceInstallScope,
  MarketplaceInstallState,
  SkillDetail,
  SkillsMarketplaceError,
} from '@nexgile/shared/skills/marketplace/types'

export type SkillOp = 'install' | 'update' | 'uninstall'

export type SkillOpStatus =
  | { state: 'running'; op: SkillOp; requestId?: string }
  | {
    state: 'failed'
    op: SkillOp
    scope: MarketplaceInstallScope
    error: SkillsMarketplaceError
    /** The install scan held it back (SKL-04): its findings */
    scan?: SkillScanSummary
    scanPolicy?: SkillsPolicyScanLevel
    treeSha?: string
  }

/** What "Install anyway" / "Update anyway" send (SKL-04) */
export interface SkillOpOptions {
  acceptFindings?: boolean
  confirmTreeSha?: string
}

/** Codes with which the install scan held an install or update back */
const SCAN_GATE_CODES = new Set<SkillsMarketplaceError['code']>(['findings', 'scan_blocked'])

/**
 * An install or update the install scan held back: its findings, the tick when
 * High findings wait for it, and the button that goes ahead with exactly what was
 * read. Under `block-high` only Not now.
 */
function ScanGateNotice({ status, onConfirm, onDismiss }: {
  status: Extract<SkillOpStatus, { state: 'failed' }>
  onConfirm: (options: SkillOpOptions) => void
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const [acceptedFor, setAcceptedFor] = React.useState<typeof status | undefined>()
  const accepted = acceptedFor === status
  const { error, scan, scanPolicy, treeSha } = status
  const isUpdate = status.op === 'update'
  const gate = skillScanGate(scan, scanPolicy ?? scan?.policy ?? 'warn')
  // An update confirms the tree whose findings were read; without one there is nothing to confirm
  const canConfirm = error.code === 'findings' && gate.kind !== 'blocked' && (!isUpdate || Boolean(treeSha))
  const allowed = skillScanAllows(scan, scanPolicy, accepted)
  const title = t(`skillsMarketplace.errors.${error.code}`)
  const reason = skillsErrorDetail(error, title)
  return (
    <div role="alert" data-testid="skill-scan-gate-notice" data-error-code={error.code} className="flex flex-col gap-2 rounded-[8px] border border-info/40 px-3 py-2 text-label-sm">
      <div className="flex flex-col gap-1">
        <span className="font-medium">{title}</span>
        {reason && <span className="break-words text-secondary">{reason}</span>}
      </div>
      {scan && (
        <SkillScanCard
          scan={scan}
          level={scanPolicy}
          variant={isUpdate ? 'update' : 'preview'}
          accepted={accepted}
          onAcceptedChange={canConfirm ? (next) => setAcceptedFor(next ? status : undefined) : undefined}
          data-testid="skill-scan-gate"
        />
      )}
      <div className="flex flex-wrap gap-2">
        {canConfirm && (
          <Button
            size="sm"
            disabled={!allowed}
            data-testid="skill-scan-confirm"
            onClick={() => onConfirm({ ...(accepted ? { acceptFindings: true } : {}), ...(isUpdate && treeSha ? { confirmTreeSha: treeSha } : {}) })}
          >
            {isUpdate ? t('settings.skills.scan.updateAnyway') : t('settings.skills.scan.installAnyway')}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onDismiss} data-testid="skill-scan-not-now">{t('settings.skills.scan.notNow')}</Button>
      </div>
    </div>
  )
}

export const INSTALL_SCOPE_LABEL_KEYS: Record<MarketplaceInstallScope, string> = {
  global: 'skillsMarketplace.scope.global',
  project: 'skillsMarketplace.scope.project',
}

/** The badges an installed marketplace skill gets: Installed (scope), Update available, Modified locally */
export function InstallBadges({ states, detail }: { states: MarketplaceInstallState[]; detail?: SkillDetail }) {
  const { t } = useTranslation()
  if (states.length === 0) return null
  const updateAvailable = states.some(state => state.updateAvailable ?? (detail ? detail.treeSha !== state.treeSha : false))
  const highInstalled = Math.max(0, ...states.map(state => state.scan?.counts.high ?? 0))
  return (
    <>
      {states.map(state => (
        <span key={state.scope} className="inline-flex items-center gap-1 rounded-sm bg-success/10 px-1.5 py-px text-caption text-success" data-testid="skills-marketplace-installed-scope">
          <CheckCircle2 className="size-3" aria-hidden />
          {t('skillsMarketplace.badge.installedIn', { scope: t(INSTALL_SCOPE_LABEL_KEYS[state.scope]) })}
        </span>
      ))}
      {updateAvailable && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-accent/10 px-1.5 py-px text-caption text-accent" data-testid="skills-marketplace-update-available">
          {t('skillsMarketplace.badge.updateAvailable')}
        </span>
      )}
      {states.some(state => state.modifiedLocally) && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-info/10 px-1.5 py-px text-caption text-info" data-testid="skills-marketplace-modified">
          <PenLine className="size-3" aria-hidden />
          {t('skillsMarketplace.badge.modifiedLocally')}
        </span>
      )}
      {/* What the install scan found in the version installed (Coding Agent SK-21) */}
      {highInstalled > 0 && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-px text-caption text-destructive" data-testid="skills-marketplace-high-findings">
          {t('settings.skills.scan.highBadge', { count: highInstalled })}
        </span>
      )}
    </>
  )
}

export interface SkillInstallActionsProps {
  /** Absent when the preview could not be loaded: an installed skill can still be uninstalled */
  detail?: SkillDetail
  /** The skill's shown name */
  name: string
  /** Install states of this skill, one per scope it is installed in */
  installed: MarketplaceInstallState[]
  /** A Project install needs the session's folder */
  hasProject: boolean
  status: SkillOpStatus | undefined
  onInstall: (scope: MarketplaceInstallScope, options?: SkillOpOptions) => void
  onUpdate: (state: MarketplaceInstallState, force?: boolean, options?: SkillOpOptions) => void
  onUninstall: (state: MarketplaceInstallState, force?: boolean) => void
  onDismissError: () => void
}

export function SkillInstallActions({ detail, name, installed, hasProject, status, onInstall, onUpdate, onUninstall, onDismissError }: SkillInstallActionsProps) {
  const { t } = useTranslation()
  const scopeId = React.useId()
  const [chosenScope, setScope] = React.useState<MarketplaceInstallScope>(() =>
    installed.length === 1 && (installed[0]!.scope === 'global' || hasProject) ? installed[0]!.scope : 'global')
  const [confirmUninstall, setConfirmUninstall] = React.useState(false)
  // Without a preview there is only what is installed: after one of two is uninstalled, the other one is meant
  const scope = !detail && installed.length === 1 ? installed[0]!.scope : chosenScope
  const installedHere = installed.find(state => state.scope === scope)
  const busy = status?.state === 'running'
  const failed = status?.state === 'failed' ? status : undefined
  const needsForce = failed?.error.code === 'modified_locally' ? failed : undefined
  const upToDate = installedHere ? (installedHere.updateAvailable === undefined ? detail?.treeSha === installedHere.treeSha : !installedHere.updateAvailable) : false
  const scopeLabel = (s: MarketplaceInstallScope) => t(INSTALL_SCOPE_LABEL_KEYS[s])
  const scanGate = failed && SCAN_GATE_CODES.has(failed.error.code) ? failed : undefined
  // The tick on the preview's scan card belongs to this preview (SKL-04)
  const [acceptedFor, setAcceptedFor] = React.useState<SkillDetail | undefined>()
  const accepted = acceptedFor === detail
  const notAllowed = detail?.skill.notAllowed === true

  return (
    <div className="flex flex-col gap-2 rounded-[8px] border border-border/60 p-3" data-testid="skill-install-actions">
      {/* Without a preview nothing is installed: the choice is only between the places that hold the skill */}
      {(detail || installed.length > 1) && <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={scopeId} className="text-label-sm font-medium">{t('skillsMarketplace.detail.scopeLabel')}</label>
        <select
          id={scopeId}
          value={scope}
          disabled={busy}
          onChange={(event) => setScope(event.target.value as MarketplaceInstallScope)}
          className="h-7 rounded-[6px] border border-[color:var(--border-control)] bg-background px-1.5 text-label-sm"
        >
          <option value="global">{scopeLabel('global')}</option>
          <option value="project" disabled={!hasProject}>{scopeLabel('project')}</option>
        </select>
      </div>}
      {detail && !hasProject && <p className="m-0 text-caption text-tertiary">{t('skillsMarketplace.detail.projectUnavailable')}</p>}

      {/* The install scan of what Install writes (SKL-04) */}
      {!installedHere && detail?.scan && (
        <SkillScanCard
          scan={detail.scan}
          level={detail.scanPolicy}
          accepted={accepted}
          // No tick for an entry the skills policy does not allow: there is no Install
          onAcceptedChange={notAllowed ? undefined : (next) => setAcceptedFor(next ? detail : undefined)}
          data-testid="skill-scan-preview"
        />
      )}
      {!installedHere && detail && !detail.scan && detail.scanPolicy === 'off' && <SkillScanOffNote />}

      <div className="flex flex-wrap items-center gap-2">
        {!installedHere && notAllowed && (
          <span className="text-label-sm text-secondary" data-testid="skill-not-allowed">{t('skillsMarketplace.notAllowed')}</span>
        )}
        {!installedHere && detail && !notAllowed && (
          <Button
            size="sm"
            disabled={busy || !skillScanAllows(detail.scan, detail.scanPolicy, accepted)}
            aria-busy={busy && status?.op === 'install'}
            onClick={() => onInstall(scope, accepted ? { acceptFindings: true } : undefined)}
          >
            {busy && status?.op === 'install' ? t('skillsMarketplace.detail.installing') : t('skillsMarketplace.detail.install')}
          </Button>
        )}
        {installedHere && (
          <>
            <span className="text-label-sm text-secondary" data-testid="skill-installed-in">{t('skillsMarketplace.detail.installedIn', { scope: scopeLabel(scope) })}</span>
            {detail && (
              <Button size="sm" disabled={busy || upToDate} aria-busy={busy && status?.op === 'update'} onClick={() => onUpdate(installedHere)}>
                {busy && status?.op === 'update'
                  ? t('skillsMarketplace.detail.updating')
                  : upToDate ? t('skillsMarketplace.detail.upToDate') : t('skillsMarketplace.detail.update')}
              </Button>
            )}
            <Button size="sm" variant="secondary" disabled={busy} aria-busy={busy && status?.op === 'uninstall'} onClick={() => setConfirmUninstall(true)}>
              {busy && status?.op === 'uninstall' ? t('skillsMarketplace.detail.uninstalling') : t('skillsMarketplace.detail.uninstall')}
            </Button>
          </>
        )}
      </div>

      {busy && <SkillScanProgressLine requestId={status?.state === 'running' ? status.requestId : undefined} />}

      {scanGate && (
        <ScanGateNotice
          status={scanGate}
          onConfirm={(options) => {
            if (scanGate.op === 'update') {
              const target = installed.find(state => state.scope === scanGate.scope)
              if (target) onUpdate(target, false, options)
            } else onInstall(scanGate.scope, options)
          }}
          onDismiss={onDismissError}
        />
      )}

      {/* The scan the installed version got, kept in its .nexgile-skill.json (SKL-04) */}
      {installedHere?.scan && <SkillScanCard scan={installedHere.scan} variant="installed" data-testid="skill-scan-installed" />}

      {failed && !needsForce && !scanGate && (
        <SkillsErrorNotice error={failed.error} onDismiss={onDismissError}>
          {failed.error.code !== 'conflict' && failed.error.code !== 'validation' && (
            <Button variant="secondary" size="sm" onClick={() => {
              if (failed.op === 'install') onInstall(failed.scope)
              else if (installedHere) (failed.op === 'update' ? onUpdate : onUninstall)(installedHere)
            }}>
              {t('skillsMarketplace.retry')}
            </Button>
          )}
        </SkillsErrorNotice>
      )}

      <Dialog open={confirmUninstall} onOpenChange={setConfirmUninstall}>
        <DialogContent className="sm:max-w-[440px]" data-testid="skill-uninstall-dialog">
          <DialogHeader>
            <DialogTitle>{t('skillsMarketplace.uninstallDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('skillsMarketplace.uninstallDialog.description', { name, scope: scopeLabel(scope) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmUninstall(false)}>{t('skillsMarketplace.uninstallDialog.cancel')}</Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmUninstall(false)
                if (installedHere) onUninstall(installedHere)
              }}
            >
              {t('skillsMarketplace.uninstallDialog.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Update or uninstall would discard the person's own edits: ask first */}
      <Dialog open={!!needsForce} onOpenChange={(open) => { if (!open) onDismissError() }}>
        <DialogContent className="sm:max-w-[440px]" data-testid="skill-modified-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-info" aria-hidden />
              {t('skillsMarketplace.modifiedDialog.title')}
            </DialogTitle>
            <DialogDescription>{t('skillsMarketplace.modifiedDialog.description')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={onDismissError}>{t('skillsMarketplace.modifiedDialog.cancel')}</Button>
            <Button
              variant="destructive"
              onClick={() => {
                const target = installed.find(state => state.scope === needsForce?.scope)
                if (!needsForce || !target) return onDismissError()
                if (needsForce.op === 'update') onUpdate(target, true)
                else onUninstall(target, true)
              }}
            >
              {t('skillsMarketplace.modifiedDialog.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
