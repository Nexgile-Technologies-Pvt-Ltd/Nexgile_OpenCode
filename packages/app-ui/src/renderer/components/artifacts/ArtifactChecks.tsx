/**
 * The viewer's Checks tab, as the app draws it (ART-19, #252): what the checks found for the
 * version on show. The page contract lint's findings (kept on the version as `check.lint`), then
 * the render check (ART-20, #253, `check.render`): why it did not look, or its findings and its
 * four pictures (phone and desktop, light and dark), read from the version's `check/` folder. A
 * panel registered for the tab (`registerArtifactChecksPanel`) takes its place.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, Loader2, ScanLine } from 'lucide-react'
import type { ArtifactLintFinding, ArtifactRenderCheck, ArtifactRenderPicture, ArtifactVersion } from '@nexgile/core/types'
import { useRoleAllows } from '@/host'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'

/** A finding's area ("Themes") and what it says, split at its first colon. */
export function splitFinding(text: string): { area: string | null; detail: string } {
  const match = /^([A-Z][\w ]{1,30}):\s+([\s\S]*)$/.exec(text)
  return match ? { area: match[1]!, detail: match[2]! } : { area: null, detail: text }
}

function FindingList({ findings }: { findings: readonly ArtifactLintFinding[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {findings.map((finding, index) => {
        const { area, detail } = splitFinding(finding.text)
        return (
          <li key={index} data-testid="artifact-check-finding" data-kind={finding.kind} className="rounded-md border border-subtle bg-background px-3 py-2 text-label-sm text-secondary">
            {area && <span className="mr-1 font-medium text-foreground">{area}</span>}
            <span className="wrap-anywhere">{detail}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** One of the render check's pictures, loaded from the version's check/ folder. */
function CheckPicture({ workspaceId, artifactId, version, picture }: { workspaceId: string; artifactId: string; version: number; picture: ArtifactRenderPicture }) {
  const { t } = useTranslation()
  const [src, setSrc] = React.useState<string | null | undefined>(undefined)
  React.useEffect(() => {
    let live = true
    setSrc(undefined)
    window.electronAPI
      .getArtifactCheckPicture(workspaceId, artifactId, version, picture.file)
      .then(url => { if (live) setSrc(url) })
      .catch(() => { if (live) setSrc(null) })
    return () => { live = false }
  }, [workspaceId, artifactId, version, picture.file])
  const caption = t('artifacts.checks.picture', { width: picture.width, theme: t(`artifacts.checks.theme.${picture.theme}`) })
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-testid="artifact-check-picture" data-width={picture.width} data-theme={picture.theme} data-loaded={src ? 'true' : 'false'}>
      <div className="flex max-h-72 items-start justify-center overflow-hidden rounded-md border border-subtle bg-background">
        {src ? (
          <img src={src} alt={caption} className="block h-auto w-full object-contain object-top" />
        ) : (
          <span className="px-2 py-6 text-label-sm text-tertiary">{src === null ? t('artifacts.checks.pictureMissing') : '…'}</span>
        )}
      </div>
      <figcaption className="text-label-sm text-tertiary">{caption}</figcaption>
    </figure>
  )
}

function RenderSection({ workspaceId, artifactId, version, render }: { workspaceId: string; artifactId: string; version: number; render: ArtifactRenderCheck }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="artifact-checks-render" data-testid="artifact-checks-render" data-status={render.status} data-count={render.findings.length}>
      <h3 id="artifact-checks-render" className="mb-1 text-label font-medium text-foreground">{t('artifacts.checks.renderTitle', { n: version })}</h3>
      {render.status !== 'checked' ? (
        <p className="text-label-sm text-tertiary" data-testid="artifact-checks-render-skipped">{t(`artifacts.checks.renderNotChecked.${render.status}`)}</p>
      ) : render.findings.length === 0 ? (
        <p className="inline-flex items-center gap-1.5 text-label-sm text-success">
          <CheckCircle2 className="size-3.5" aria-hidden /> {t('artifacts.checks.noFindings')}
        </p>
      ) : (
        <>
          <p className="mb-2 inline-flex items-center gap-1.5 text-label-sm text-info">
            <AlertTriangle className="size-3.5" aria-hidden /> {t('artifacts.checks.findings', { count: render.findings.length })}
          </p>
          {render.fixPass && <p className="mb-2 text-label-sm text-tertiary">{t('artifacts.checks.fixPass')}</p>}
          <FindingList findings={render.findings} />
        </>
      )}
      {render.pictures.length > 0 && workspaceId && (
        <div className="mt-3" role="group" aria-label={t('artifacts.checks.pictures')}>
          <div className="grid grid-cols-2 gap-3" data-testid="artifact-check-pictures">
            {render.pictures.map(picture => (
              <CheckPicture key={picture.file} workspaceId={workspaceId} artifactId={artifactId} version={version} picture={picture} />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * Why a version has no check: a document or code is never drawn, so nothing will look at it; a
 * version the person wrote is not looked at either (the render check runs after the agent's
 * writes); otherwise its check has not come in yet.
 */
export function noChecksReason(type: string | undefined, version: ArtifactVersion | undefined): 'notDrawn' | 'byYou' | 'pending' {
  if (type === 'doc' || type === 'code') return 'notDrawn'
  if (version?.author === 'user') return 'byYou'
  return 'pending'
}

/**
 * The person's own version has no render check until they run one (the check runs by itself after
 * the agent's writes only). The result is recorded on the version and comes back as a `checked`
 * change, which the viewer reads again.
 */
function RunCheckButton({ workspaceId, artifactId, version }: { workspaceId: string; artifactId: string; version: number }) {
  const { t } = useTranslation()
  const [state, setState] = React.useState<'idle' | 'running' | 'failed'>('idle')
  const run = React.useCallback(async () => {
    setState('running')
    try {
      const result = await window.electronAPI.runArtifactCheck(workspaceId, artifactId, version)
      setState(result.ok ? 'idle' : 'failed')
    } catch {
      setState('failed')
    }
  }, [workspaceId, artifactId, version])
  const mayRun = useRoleAllows(RPC_CHANNELS.artifacts.RUN_CHECK)
  if (!workspaceId || !artifactId || !mayRun) return null
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        data-testid="artifact-checks-run"
        disabled={state === 'running'}
        onClick={() => void run()}
        className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-md border border-subtle bg-background px-2.5 text-label-sm text-foreground hover:bg-foreground/5 disabled:opacity-60"
      >
        {state === 'running' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ScanLine className="size-3.5" aria-hidden />}
        {t(state === 'running' ? 'artifacts.checks.running' : 'artifacts.checks.run')}
      </button>
      {state === 'failed' && <span className="text-label-sm text-info" role="status">{t('artifacts.checks.runFailed')}</span>}
    </div>
  )
}

export function ArtifactChecks({ workspaceId = '', artifactId = '', type, version }: { workspaceId?: string; artifactId?: string; type?: string; version?: ArtifactVersion }) {
  const { t } = useTranslation()
  if (!version?.check) {
    const reason = noChecksReason(type, version)
    return (
      <div className="pane-empty gap-1" data-testid="artifact-checks-empty" data-reason={reason}>
        <ScanLine className="size-6 text-tertiary" aria-hidden />
        <span className="text-label font-medium text-foreground">{t(reason === 'pending' ? 'artifacts.viewer.noChecksTitle' : 'artifacts.viewer.noChecksNotDrawnTitle')}</span>
        <span className="text-label-sm text-tertiary">
          {t(reason === 'notDrawn' ? 'artifacts.viewer.noChecksNotDrawn' : reason === 'byYou' ? 'artifacts.viewer.noChecksByYou' : 'artifacts.viewer.noChecksDescription')}
        </span>
        {reason === 'byYou' && <RunCheckButton workspaceId={workspaceId} artifactId={artifactId} version={version!.n} />}
      </div>
    )
  }
  const check = version.check
  const lint = check.lint
  const problems = check.problems ?? []
  return (
    <div className="flex flex-col gap-6" data-testid="artifact-checks-results" data-version={version.n}>
      {lint && (
        <section aria-labelledby="artifact-checks-lint" data-testid="artifact-checks-lint" data-count={lint.length}>
          <h3 id="artifact-checks-lint" className="mb-1 text-label font-medium text-foreground">{t('artifacts.checks.contractTitle', { n: version.n })}</h3>
          {lint.length === 0 ? (
            <p className="inline-flex items-center gap-1.5 text-label-sm text-success">
              <CheckCircle2 className="size-3.5" aria-hidden /> {t('artifacts.checks.noFindings')}
            </p>
          ) : (
            <>
              <p className="mb-2 inline-flex items-center gap-1.5 text-label-sm text-info">
                <AlertTriangle className="size-3.5" aria-hidden /> {t('artifacts.checks.findings', { count: lint.length })}
              </p>
              <FindingList findings={lint} />
            </>
          )}
        </section>
      )}
      {check.render ? (
        <RenderSection workspaceId={workspaceId} artifactId={artifactId} version={version.n} render={check.render} />
      ) : problems.length === 0 && noChecksReason(type, version) === 'byYou' ? (
        <section data-testid="artifact-checks-render-none">
          <h3 className="mb-1 text-label font-medium text-foreground">{t('artifacts.checks.renderTitle', { n: version.n })}</h3>
          <p className="text-label-sm text-tertiary">{t('artifacts.viewer.noChecksByYou')}</p>
          <div className="flex"><RunCheckButton workspaceId={workspaceId} artifactId={artifactId} version={version.n} /></div>
        </section>
      ) : problems.length > 0 && (
        <section aria-labelledby="artifact-checks-render" data-testid="artifact-checks-render">
          <h3 id="artifact-checks-render" className="mb-1 text-label font-medium text-foreground">{t('artifacts.checks.renderTitle', { n: version.n })}</h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-label-sm text-secondary">
            {problems.map((problem, index) => <li key={index}>{problem}</li>)}
          </ul>
        </section>
      )}
      <p className="text-label-sm text-tertiary">{t('artifacts.checks.checkedAt', { when: new Date(check.checkedAt).toLocaleString(shownLocale()) })}</p>
    </div>
  )
}
