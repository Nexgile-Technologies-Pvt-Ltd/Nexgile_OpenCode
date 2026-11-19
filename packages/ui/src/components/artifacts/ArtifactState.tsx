/**
 * The designed states every artifact renderer shares (ART-12, #245): loading (a skeleton), invalid content
 * (what went wrong, with the source shown), empty data and too large. A view shows one of these, never a
 * blank frame. Each has an accessible name; drawn with the `--art-*` tokens only.
 */
import * as React from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, FileWarning, Inbox } from 'lucide-react'
import type { ArtifactTheme } from '@nexgile/shared/artifacts/design-tokens'
import { useArtifactTheme } from './artifact-theme'

export type ArtifactStateKind = 'loading' | 'invalid' | 'empty' | 'too-large'

export const ARTIFACT_STATE_KINDS: readonly ArtifactStateKind[] = ['loading', 'invalid', 'empty', 'too-large']

export interface ArtifactStateProps {
  kind: ArtifactStateKind
  theme: ArtifactTheme
  /** Replaces the state's own title. */
  title?: string
  /** Replaces the state's own description. */
  description?: string
  /** invalid: what the renderer could not read (the parser's message). */
  error?: string
  /** invalid: the content as it is, shown so nothing is hidden from the reader. */
  source?: string
  /** too-large: the content's size and the most this view shows, in bytes. */
  size?: number
  limit?: number
  /** Buttons under the text (open as a file, ask the agent, …). */
  actions?: React.ReactNode
  className?: string
}

/** "1.5 MB", "640 KB", "900 bytes". */
export function formatArtifactBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} bytes`
}

export function ArtifactState({ kind, theme, title, description, error, source, size, limit, actions, className }: ArtifactStateProps) {
  const { t } = useTranslation()
  useArtifactTheme()
  const titleId = useId()
  const classes = ['art-state', 'art-fade-in', className].filter(Boolean).join(' ')

  if (kind === 'loading') {
    return (
      <div
        className={classes}
        data-art-theme={theme}
        data-art-state="loading"
        role="status"
        aria-busy="true"
        aria-label={title ?? t('artifacts.state.loading')}
      >
        <div className="art-skeleton" aria-hidden>
          <div className="art-skeleton-bar" data-size="title" />
          <div className="art-skeleton-bar" />
          <div className="art-skeleton-bar" />
          <div className="art-skeleton-bar" data-size="short" />
        </div>
      </div>
    )
  }

  const text = (() => {
    if (kind === 'invalid') return { title: t('artifacts.state.invalidTitle'), body: t('artifacts.state.invalidBody'), Icon: AlertTriangle }
    if (kind === 'empty') return { title: t('artifacts.state.emptyTitle'), body: t('artifacts.state.emptyBody'), Icon: Inbox }
    const body = size !== undefined && limit !== undefined
      ? t('artifacts.state.tooLargeBody', { size: formatArtifactBytes(size), limit: formatArtifactBytes(limit) })
      : t('artifacts.state.tooLargeBodyNoSize')
    return { title: t('artifacts.state.tooLargeTitle'), body, Icon: FileWarning }
  })()

  return (
    <section
      className={classes}
      data-art-theme={theme}
      data-art-state={kind}
      role={kind === 'invalid' ? 'alert' : 'region'}
      aria-labelledby={titleId}
    >
      <span className="art-state-icon" aria-hidden>
        <text.Icon aria-hidden />
      </span>
      <h2 id={titleId} className="art-state-title">{title ?? text.title}</h2>
      <p className="art-state-body">{description ?? text.body}</p>
      {kind === 'invalid' && error && <p className="art-state-error">{error}</p>}
      {kind === 'invalid' && source !== undefined && (
        <pre className="art-state-source" tabIndex={0} aria-label={t('artifacts.state.source')}>
          {source}
        </pre>
      )}
      {actions && <div className="art-state-actions">{actions}</div>}
    </section>
  )
}
