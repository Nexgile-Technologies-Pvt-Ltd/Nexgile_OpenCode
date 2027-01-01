/**
 * Claude Code sync (#65, CW-32), on the Plugins page: keep the workspace's
 * skills and plugins in step with Claude Code (~/.claude) in one or both
 * directions, with a status line, "Sync now" and conflict resolution.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHostCapabilities } from '@/host'
import { Spinner } from '@nexgile/ui'
import { SettingsSection, SettingsCard, SettingsToggle, SettingsMenuSelectRow } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { cn } from '@/lib/utils'
import { ScanSummary, SecurityReviewDialog } from '@/components/settings/SecurityScanReview'
import type {
  ClaudeCodeSyncDirection,
  ClaudeCodeSyncKind,
  ClaudeCodeSyncPendingReview,
  ClaudeCodeSyncSettingsPatch,
  ClaudeCodeSyncSide,
  ClaudeCodeSyncStatus,
} from '@nexgile/shared/claude-code-sync/types'

function useClaudeCodeSyncStatus(workspaceId: string): [ClaudeCodeSyncStatus | null, (status: ClaudeCodeSyncStatus) => void] {
  const [status, setStatus] = React.useState<ClaudeCodeSyncStatus | null>(null)
  // Claude Code's folders are on the person's computer (WEB-02 hides the section in a browser)
  const available = useHostCapabilities().isMethodAvailable('getClaudeCodeSyncStatus')
  React.useEffect(() => {
    if (!available) return
    let cancelled = false
    window.electronAPI.getClaudeCodeSyncStatus(workspaceId)
      .then((next) => { if (!cancelled) setStatus(next) })
      .catch((error) => console.error('Failed to load Claude Code sync status:', error))
    const off = window.electronAPI.onClaudeCodeSyncChanged((changedWorkspaceId, next) => {
      if (changedWorkspaceId === workspaceId) setStatus(next)
    })
    return () => {
      cancelled = true
      off()
    }
  }, [workspaceId, available])
  return [status, setStatus]
}

function kindLabel(kind: ClaudeCodeSyncKind, t: (key: string) => string): string {
  switch (kind) {
    case 'skill': return t('settings.plugins.claudeSync.kindSkill')
    case 'plugin': return t('settings.plugins.claudeSync.kindPlugin')
    case 'project-skill': return t('settings.plugins.claudeSync.kindProjectSkill')
    case 'mcp': return t('settings.plugins.claudeSync.kindMcp')
  }
}

export function ClaudeCodeSyncSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [status, setStatus] = useClaudeCodeSyncStatus(workspaceId)
  const [busy, setBusy] = React.useState(false)

  const run = async (action: () => Promise<ClaudeCodeSyncStatus>) => {
    setBusy(true)
    try {
      const next = await action()
      setStatus(next)
      if (next.errors.length > 0) {
        toast.error(t('settings.plugins.claudeSync.syncFailed'), { description: next.errors.map(e => e.message).join('\n') })
      }
    } catch (error) {
      toast.error(t('settings.plugins.claudeSync.syncFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  const update = (patch: ClaudeCodeSyncSettingsPatch) => run(() => window.electronAPI.updateClaudeCodeSyncSettings(workspaceId, patch))
  const syncNow = () => run(() => window.electronAPI.syncClaudeCodeNow(workspaceId))
  const resolve = (key: string, keep: ClaudeCodeSyncSide) => run(() => window.electronAPI.resolveClaudeCodeSyncConflict(workspaceId, key, keep))

  // Items the security scan held back (#66): Install anyway imports that content, Cancel keeps it out
  const [reviewing, setReviewing] = React.useState<ClaudeCodeSyncPendingReview | null>(null)
  const decide = async (item: ClaudeCodeSyncPendingReview, decision: 'accept' | 'decline') => {
    setBusy(true)
    try {
      setStatus(await window.electronAPI.reviewClaudeCodeSyncItem(workspaceId, item.key, decision, item.scan.contentHash))
      toast(t(decision === 'accept' ? 'settings.plugins.claudeSync.reviewAccepted' : 'settings.plugins.claudeSync.reviewDeclined', { name: item.name }))
    } catch (error) {
      toast.error(t('settings.plugins.actionFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
      setReviewing(null)
    }
  }

  if (!status) return null
  const { settings } = status
  const running = busy || status.running
  const skills = status.counts.skill + status.counts['project-skill']

  return (
    <SettingsSection
      title={t('settings.plugins.claudeSync.title')}
      description={t('settings.plugins.claudeSync.description', { dir: status.claudeDir })}
      action={(
        <Button variant="secondary" size="sm" onClick={() => void syncNow()} disabled={running}>
          {running ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
          {t('settings.plugins.claudeSync.syncNow')}
        </Button>
      )}
    >
      <SettingsCard>
        <SettingsToggle
          label={t('settings.plugins.claudeSync.enable')}
          description={t('settings.plugins.claudeSync.enableDesc')}
          checked={settings.enabled}
          onCheckedChange={(enabled) => void update({ enabled })}
        />
        <SettingsMenuSelectRow
          label={t('settings.plugins.claudeSync.direction')}
          description={t('settings.plugins.claudeSync.directionDesc')}
          value={settings.direction}
          onValueChange={(direction) => void update({ direction: direction as ClaudeCodeSyncDirection })}
          options={[
            { value: 'both', label: t('settings.plugins.claudeSync.directionBoth'), description: t('settings.plugins.claudeSync.directionBothDesc') },
            { value: 'import', label: t('settings.plugins.claudeSync.directionImport'), description: t('settings.plugins.claudeSync.directionImportDesc') },
            { value: 'export', label: t('settings.plugins.claudeSync.directionExport'), description: t('settings.plugins.claudeSync.directionExportDesc') },
          ]}
        />
        <SettingsToggle
          label={t('settings.plugins.claudeSync.projectSkills')}
          description={t('settings.plugins.claudeSync.projectSkillsDesc')}
          checked={settings.includeProjectSkills}
          onCheckedChange={(includeProjectSkills) => void update({ includeProjectSkills })}
        />
        <SettingsToggle
          label={t('settings.plugins.claudeSync.mcpServers')}
          description={t('settings.plugins.claudeSync.mcpServersDesc')}
          checked={settings.includeMcpServers}
          onCheckedChange={(includeMcpServers) => void update({ includeMcpServers })}
        />

        <div
          role="status"
          aria-label={t('settings.plugins.claudeSync.statusLabel')}
          className={cn(settingsUI.cardPadding, 'space-y-1 text-label-sm text-secondary')}
        >
          <div>
            {running
              ? t('settings.plugins.claudeSync.syncing')
              : status.lastSyncAt
                ? t('settings.plugins.claudeSync.lastSync', { time: new Date(status.lastSyncAt).toLocaleString(shownLocale()) })
                : t('settings.plugins.claudeSync.neverSynced')}
            {status.watching ? ` · ${t('settings.plugins.claudeSync.watching')}` : ''}
          </div>
          <div>
            {t('settings.plugins.claudeSync.counts', { skills, plugins: status.counts.plugin, servers: status.counts.mcp })}
          </div>
          {status.lastRun ? (
            <div>{t('settings.plugins.claudeSync.lastRun', { ...status.lastRun })}</div>
          ) : null}
          {!status.claudeDirFound ? (
            <div className="text-tertiary">{t('settings.plugins.claudeSync.claudeNotFound', { dir: status.claudeDir })}</div>
          ) : null}
          {status.errors.length > 0 ? (
            <ul className="space-y-0.5 text-destructive" aria-label={t('settings.plugins.claudeSync.errors')}>
              {status.errors.map((error, index) => (
                <li key={index}>{error.name ? `${error.name}: ` : ''}{error.message}</li>
              ))}
            </ul>
          ) : null}
        </div>

        {status.conflicts.map(conflict => (
          <div key={conflict.key} className={cn(settingsUI.cardPadding, 'space-y-2')} aria-label={t('settings.plugins.claudeSync.conflictLabel', { name: conflict.name })} role="group">
            <div className={settingsUI.label}>
              {t('settings.plugins.claudeSync.conflictTitle', { kind: kindLabel(conflict.kind, t), name: conflict.name })}
            </div>
            <p className={settingsUI.description}>{t('settings.plugins.claudeSync.conflictDesc')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" disabled={running} onClick={() => void resolve(conflict.key, 'claude')}>
                {t('settings.plugins.claudeSync.keepClaude')}
              </Button>
              <Button variant="secondary" size="sm" disabled={running} onClick={() => void resolve(conflict.key, 'nexgile')}>
                {t('settings.plugins.claudeSync.keepNexgile')}
              </Button>
            </div>
          </div>
        ))}

        {(status.pendingReviews ?? []).map(item => (
          <div
            key={item.key}
            className={cn(settingsUI.cardPadding, 'space-y-2 bg-destructive-tint')}
            aria-label={t('settings.plugins.claudeSync.reviewLabel', { name: item.name })}
            role="group"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className={settingsUI.label}>
                {t('settings.plugins.claudeSync.needsReviewTitle', { kind: kindLabel(item.kind, t), name: item.name })}
              </div>
              <ScanSummary report={item.scan} className="text-label-sm" />
            </div>
            <p className={settingsUI.description}>{t('settings.plugins.claudeSync.needsReviewDesc')}</p>
            <Button size="sm" disabled={running} aria-label={t('settings.plugins.reviewFor', { name: item.name })} onClick={() => setReviewing(item)}>
              {t('settings.plugins.claudeSync.review')}
            </Button>
          </div>
        ))}
        <SecurityReviewDialog
          open={!!reviewing}
          report={reviewing?.scan ?? null}
          blockedByPolicy={reviewing?.blockedByPolicy}
          busy={busy}
          onConfirm={() => { if (reviewing) void decide(reviewing, 'accept') }}
          onCancel={() => { if (reviewing) void decide(reviewing, 'decline') }}
        />

        {status.resolved.length > 0 ? (
          <div className={cn(settingsUI.cardPadding, 'space-y-1')}>
            <div className={settingsUI.label}>{t('settings.plugins.claudeSync.resolvedTitle')}</div>
            <ul className="space-y-0.5 text-label-sm text-secondary">
              {status.resolved.slice(0, 5).map(item => (
                <li key={`${item.key}:${item.resolvedAt}`}>
                  {t(item.winner === 'claude' ? 'settings.plugins.claudeSync.resolvedClaude' : 'settings.plugins.claudeSync.resolvedNexgile', { name: item.name })}
                  {item.backupPath ? ` ${t('settings.plugins.claudeSync.backupAt', { path: item.backupPath })}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  )
}
