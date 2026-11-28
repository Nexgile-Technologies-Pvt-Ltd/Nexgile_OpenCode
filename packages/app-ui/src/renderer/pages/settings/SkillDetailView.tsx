/**
 * SkillDetailView (SKL-02, #179): the Skills Marketplace preview.
 *
 * Nothing is installed without passing through here, so it shows exactly what the
 * agent will be given: the raw SKILL.md ("This is exactly what the agent will be
 * told when it uses this skill."), every file with its size, the license, the
 * commit the preview is pinned to, "Includes scripts", "Unverified community
 * skill", warnings and View source. The host downloaded the files to a temporary
 * folder only; the skills folders are unchanged until Install.
 *
 * Mirrors the Coding Agent's `webview-ui/src/components/skills/SkillDetailView.tsx`.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowLeft, BadgeCheck, CheckCircle2, ExternalLink, FileCode2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@nexgile/ui'
import { SettingsCard } from '@/components/settings'
import { cn } from '@/lib/utils'
import type {
  MarketplaceSkill,
  MarketplaceSkillInstallScope,
  SkillDetailResult,
  SkillPreviewWarning,
  SkillsMarketplaceError,
} from '@nexgile/shared/skills/marketplace/types'

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`
  return `${bytes} B`
}

export const SCOPE_LABEL_KEYS: Record<MarketplaceSkillInstallScope, string> = {
  global: 'skillsMarketplace.scope.global',
  workspace: 'skillsMarketplace.scope.workspace',
  project: 'skillsMarketplace.scope.project',
  plugin: 'skillsMarketplace.scope.plugin',
}

/** One marketplace error: the code's headline, then the host's own sentence */
export function SkillsErrorNotice({ error, headline, onDismiss, children }: {
  error: SkillsMarketplaceError
  headline?: string
  onDismiss?: () => void
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const resetAt = error.code === 'rate_limited' ? error.details?.resetAt : undefined
  const resetDate = resetAt ? new Date(resetAt) : undefined
  const resetTime = resetDate && !Number.isNaN(resetDate.getTime())
    ? resetDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : undefined
  return (
    <div
      role="alert"
      data-testid="skills-marketplace-error"
      data-error-code={error.code}
      className="flex flex-col gap-2 rounded-[8px] border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-label-sm"
    >
      <div className="flex items-start gap-2 text-destructive">
        <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-medium">{headline ?? t(`skillsMarketplace.errors.${error.code}`)}</span>
          {resetTime && <span>{t('skillsMarketplace.errors.rateLimitedReset', { time: resetTime })}</span>}
          {/* GitHub's limit is said above with the reset in local time; the host's sentence would repeat it in UTC */}
          {error.message && error.code !== 'rate_limited' && <span className="break-words text-secondary">{error.message}</span>}
        </div>
      </div>
      {(children || onDismiss) && (
        <div className="flex flex-wrap gap-2">
          {children}
          {onDismiss && (
            <Button variant="ghost" size="sm" onClick={onDismiss}>
              {t('skillsMarketplace.errors.dismiss')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function warningText(t: (key: string, options?: Record<string, unknown>) => string, warning: SkillPreviewWarning): string {
  switch (warning.code) {
    case 'nameMismatch':
      return t('skillsMarketplace.detail.warning.nameMismatch', { folder: warning.folder, name: warning.name })
    case 'unverified':
      return t('skillsMarketplace.detail.warning.unverified')
    case 'scripts':
      return t('skillsMarketplace.detail.warning.scripts')
  }
}

function Tag({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-caption',
        tone === 'accent' && 'bg-accent/10 text-accent',
        tone === 'success' && 'bg-success/10 text-success',
        tone === 'warning' && 'bg-warning/10 text-warning',
        tone === 'neutral' && 'bg-fill-hover text-secondary',
      )}
    >
      {children}
    </span>
  )
}

export interface SkillDetailViewProps {
  /** The catalog entry, shown while the preview loads */
  skill: MarketplaceSkill
  detail: SkillDetailResult | undefined
  loading: boolean
  onBack: () => void
  onRetry: () => void
  /** Install, update and uninstall (SKL-03), placed above the long content so they stay in reach */
  actions?: (loaded: Extract<SkillDetailResult, { ok: true }>['detail']) => React.ReactNode
  /** Extra badges (installed scopes, update available, modified locally) */
  badges?: React.ReactNode
}

export function SkillDetailView({ skill: catalogSkill, detail, loading, onBack, onRetry, actions, badges }: SkillDetailViewProps) {
  const { t } = useTranslation()
  const loaded = detail?.ok ? detail.detail : undefined
  const skill = loaded?.skill ?? catalogSkill
  const verified = skill.tier === 'official' || skill.verified === true
  const installed = skill.installed ?? []

  return (
    <div className="flex flex-col gap-4" data-testid="skill-detail" data-skill-key={catalogSkill.key}>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
          <ArrowLeft aria-hidden />
          {t('skillsMarketplace.detail.back')}
        </Button>
      </div>

      <div className="flex flex-col gap-1.5">
        <h3 className="m-0 text-title font-semibold" data-testid="skill-detail-title">{skill.displayName || skill.name}</h3>
        <p className="m-0 flex flex-wrap items-center gap-x-1.5 text-caption text-tertiary" data-testid="skill-detail-meta">
          {[
            skill.author ? t('skillsMarketplace.byAuthor', { author: skill.author }) : null,
            skill.author?.toLowerCase() === skill.sourceName.toLowerCase() ? null : t('skillsMarketplace.fromSource', { name: skill.sourceName }),
            skill.license ? t('skillsMarketplace.license', { license: skill.license }) : t('skillsMarketplace.detail.noLicense'),
          ].filter(Boolean).join(' · ')}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {skill.tier === 'official' && (
            <Tag tone="accent"><ShieldCheck className="size-3" aria-hidden />{t('skillsMarketplace.badge.official')}</Tag>
          )}
          {skill.tier !== 'official' && verified && (
            <Tag tone="accent"><BadgeCheck className="size-3" aria-hidden />{t('skillsMarketplace.badge.verified')}</Tag>
          )}
          {installed.length > 0 && !badges && (
            <Tag tone="success">
              <CheckCircle2 className="size-3" aria-hidden />
              {t('skillsMarketplace.badge.installed', { scopes: installed.map(scope => t(SCOPE_LABEL_KEYS[scope])).join(', ') })}
            </Tag>
          )}
          {badges}
        </div>
        {skill.description && <p className="m-0 text-label text-foreground">{skill.description}</p>}
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit"
          aria-label={t('skillsMarketplace.viewSourceNamed', { name: skill.displayName })}
          onClick={() => void window.electronAPI.openUrl(skill.location)}
        >
          <ExternalLink aria-hidden />
          {t('skillsMarketplace.viewSource')}
        </Button>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-label-sm text-secondary" role="status" data-testid="skill-detail-loading">
          <Spinner className="text-sm" />
          {t('skillsMarketplace.detail.loading')}
        </div>
      )}

      {!loading && detail && !detail.ok && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-label-sm text-secondary">{t('skillsMarketplace.detail.loadFailed')}</p>
          <SkillsErrorNotice error={detail.error}>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {t('skillsMarketplace.retry')}
            </Button>
          </SkillsErrorNotice>
        </div>
      )}

      {!loading && loaded && (
        <>
          {loaded.hasScripts && (
            <div
              role="note"
              data-testid="skill-detail-scripts"
              className="flex items-start gap-2 rounded-[8px] border border-warning/40 bg-warning/5 px-3 py-2.5 text-label-sm"
            >
              <FileCode2 className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold text-foreground">{t('skillsMarketplace.detail.scriptsTitle')}</span>
                <span className="text-secondary">{t('skillsMarketplace.detail.scriptsNotice')}</span>
              </div>
            </div>
          )}

          {loaded.skill.tier === 'community' && !verified && (
            <div
              role="note"
              data-testid="skill-detail-unverified"
              className="flex items-start gap-2 rounded-[8px] border border-border/60 px-3 py-2.5 text-label-sm"
            >
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold text-foreground">{t('skillsMarketplace.detail.unverifiedTitle')}</span>
                <span className="text-secondary">{t('skillsMarketplace.detail.unverifiedNotice')}</span>
              </div>
            </div>
          )}

          {loaded.warnings.length > 0 && (
            <div className="flex flex-col gap-1 text-label-sm" data-testid="skill-detail-warnings">
              <span className="font-medium">{t('skillsMarketplace.detail.warningsTitle')}</span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {loaded.warnings.map((warning, index) => (
                  <li key={index} className="flex items-start gap-1.5 text-warning">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span className="break-words">{warningText(t, warning)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {actions?.(loaded)}

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-label font-medium">{t('skillsMarketplace.detail.filesTitle')}</span>
              <span className="text-caption text-tertiary" data-testid="skill-detail-files-summary">
                {t('skillsMarketplace.detail.filesSummary', { count: loaded.files.length, size: formatBytes(loaded.totalBytes) })}
              </span>
            </div>
            <SettingsCard>
              <ul className="m-0 flex max-h-48 list-none flex-col overflow-y-auto p-0" data-testid="skill-detail-files">
                {loaded.files.map(file => (
                  <li key={file.path} className="flex items-center justify-between gap-2 border-b border-border/40 px-3 py-1.5 text-label-sm last:border-b-0">
                    <span className="min-w-0 truncate font-mono" title={file.path}>{file.path}</span>
                    <span className="shrink-0 text-tertiary">{formatBytes(file.size)}</span>
                  </li>
                ))}
              </ul>
            </SettingsCard>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium">{t('skillsMarketplace.detail.skillMdTitle')}</span>
            <p className="m-0 text-caption text-tertiary">{t('skillsMarketplace.detail.skillMdHint')}</p>
            <pre
              data-testid="skill-md"
              className="m-0 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-border/60 bg-fill-hover p-3 font-mono text-caption"
            >
              {loaded.skillMd}
            </pre>
            <span className="text-caption text-tertiary" data-testid="skill-detail-commit">
              {t('skillsMarketplace.detail.commit', { sha: loaded.commitSha.slice(0, 7) })}
            </span>
          </div>
        </>
      )}
    </div>
  )
}
