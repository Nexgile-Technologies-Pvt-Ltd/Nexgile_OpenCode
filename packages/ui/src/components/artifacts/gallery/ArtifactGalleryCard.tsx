/**
 * ArtifactGalleryCard (ART-28, #261): one artifact in the gallery, as Claude's Artifacts page draws
 * it. A well tinted for the type holds a paper sheet with a second sheet behind it; on the sheet,
 * the preview (a doc's real title in the serif face, its date and first lines; a code file's first
 * lines, highlighted; for every other type the captured thumbnail). Under the well, the name (one
 * line, full name in the tooltip) and a short date.
 *
 * The whole card is one button whose accessible name is "Launch plan, Doc, updated 2 days ago".
 * Hover lifts it (150 ms; none under reduced motion). Badges: Pinned, Shared (imported), Beta
 * (whiteboard).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { codeToHtml, bundledLanguages } from 'shiki'
import { Pin } from 'lucide-react'
import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types'
import { cn } from '../../../lib/utils'
import { useDrawnEachMinute } from '../../../lib/each-minute'
import { useDocumentScheme } from '../../charts/DataArtifactRenderer'
import { ARTIFACT_TYPE_ICONS } from '../ArtifactChrome'
import { useArtifactTheme } from '../artifact-theme'
import {
  artifactTint,
  codePreview,
  docPreview,
  galleryBadges,
  galleryCardLabelParts,
  galleryPreviewKind,
  longArtifactDate,
  shortArtifactDate,
} from './gallery-card'

export interface ArtifactGalleryThumbnail {
  light?: string
  dark?: string
}

export interface ArtifactGalleryCardProps {
  artifact: ArtifactConfig
  /** The current version's text: what a doc or code card draws. */
  content?: string
  /** Captured thumbnails (image URLs) for the other types, per colour scheme. */
  thumbnail?: ArtifactGalleryThumbnail
  onOpen?: (artifact: ArtifactConfig) => void
  /** For tests and baselines: the moment the dates are relative to. */
  now?: Date
  /** Light or dark: follows the app's theme when absent. */
  theme?: 'light' | 'dark'
  className?: string
}

/** The type as a reader names it ("Doc", "Dashboard"). */
export function useArtifactTypeLabel(): (type: ArtifactType) => string {
  const { t } = useTranslation()
  return React.useCallback(
    (type: ArtifactType) =>
      ({
        doc: t('artifacts.type.doc'),
        code: t('artifacts.type.code'),
        html: t('artifacts.type.html'),
        svg: t('artifacts.type.svg'),
        mermaid: t('artifacts.type.mermaid'),
        slides: t('artifacts.type.slides'),
        design: t('artifacts.type.design'),
        sheet: t('artifacts.type.sheet'),
        data: t('artifacts.type.data'),
        whiteboard: t('artifacts.type.whiteboard'),
        app: t('artifacts.type.app'),
      })[type],
    [t],
  )
}


function DocSheet({ artifact, content }: { artifact: ArtifactConfig; content: string }) {
  const { i18n } = useTranslation()
  const preview = React.useMemo(() => docPreview(content, artifact.name), [content, artifact.name])
  return (
    <div className="flex h-full flex-col gap-1.5 px-[9%] pt-[9%]" data-preview="doc">
      <div className="line-clamp-2 shrink-0 text-[15px] font-medium leading-tight" style={{ fontFamily: 'var(--art-font-display)', color: 'var(--art-ink)' }} data-testid="gallery-doc-title">
        {preview.title}
      </div>
      <div className="shrink-0 text-[8px] uppercase tracking-wide" style={{ color: 'var(--art-ink-muted)' }}>
        {longArtifactDate(artifact.updatedAt, i18n.language)}
      </div>
      <div className="flex min-h-0 flex-col gap-1 overflow-hidden text-[8.5px] leading-snug" style={{ color: 'var(--art-ink-muted)', fontFamily: 'var(--art-font-text)' }}>
        {preview.lines.map((line, i) => (
          <p key={i} className="m-0 line-clamp-2 shrink-0">
            {line}
          </p>
        ))}
      </div>
    </div>
  )
}

const highlighted = new Map<string, string>()

function CodeSheet({ artifact, content, scheme }: { artifact: ArtifactConfig; content: string; scheme: 'light' | 'dark' }) {
  const code = React.useMemo(() => codePreview(content), [content])
  const lang = artifact.language && artifact.language in bundledLanguages ? artifact.language : 'text'
  // The high-contrast themes keep every token at 4.5:1 on the artifact paper
  const theme = scheme === 'dark' ? 'github-dark-high-contrast' : 'github-light-high-contrast'
  const key = `${theme}\u0000${lang}\u0000${code}`
  const [html, setHtml] = React.useState<string | undefined>(() => highlighted.get(key))
  React.useEffect(() => {
    const cached = highlighted.get(key)
    if (cached) {
      setHtml(cached)
      return
    }
    let cancelled = false
    codeToHtml(code, { lang, theme })
      // The card is the one tab stop: the preview's <pre> is not focusable
      .then(html => html.replace(/\stabindex="[^"]*"/g, ''))
      .then(out => {
        if (highlighted.size > 200) highlighted.delete(highlighted.keys().next().value!)
        highlighted.set(key, out)
        if (!cancelled) setHtml(out)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [key, code, lang, theme])
  return (
    <div style={{ fontFamily: 'var(--art-font-mono)' }} className="h-full overflow-hidden p-[7%] text-[8px] leading-[1.45] [&_pre]:!m-0 [&_pre]:!bg-transparent [&_pre]:!p-0" data-preview="code">
      {html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <pre className="m-0 whitespace-pre">{code}</pre>}
    </div>
  )
}

function ThumbnailSheet({ artifact, thumbnail, scheme }: { artifact: ArtifactConfig; thumbnail?: ArtifactGalleryThumbnail; scheme: 'light' | 'dark' }) {
  const src = (scheme === 'dark' ? thumbnail?.dark ?? thumbnail?.light : thumbnail?.light ?? thumbnail?.dark) ?? undefined
  const [failed, setFailed] = React.useState<string | undefined>()
  const Icon = ARTIFACT_TYPE_ICONS[artifact.type]
  if (src && failed !== src) {
    return <img src={src} alt="" draggable={false} onError={() => setFailed(src)} className="block h-auto w-full" data-preview="thumbnail" />
  }
  return (
    <div className="flex h-full items-center justify-center" style={{ color: 'var(--art-ink-muted)' }} data-preview="placeholder">
      <Icon aria-hidden className="size-7 opacity-50" />
    </div>
  )
}

export function ArtifactGalleryCard({ artifact, content, thumbnail, onOpen, now, theme, className }: ArtifactGalleryCardProps) {
  const { t, i18n } = useTranslation()
  const appScheme = useDocumentScheme()
  const scheme = theme ?? appScheme
  useArtifactTheme()
  const typeLabel = useArtifactTypeLabel()
  const kind = galleryPreviewKind(artifact.type)
  useDrawnEachMinute()
  const parts = galleryCardLabelParts(artifact, now, i18n.language)
  const badges = galleryBadges(artifact)
  const badgeLabel = (badge: 'pinned' | 'shared' | 'beta') =>
    badge === 'pinned' ? t('sidebar.favorite') : badge === 'shared' ? t('artifacts.gallery.shared') : t('artifacts.gallery.beta')
  // Named from its content ("Launch plan, Doc, updated 2 days ago, Pinned"), which starts with the visible name
  const label = [t('artifacts.gallery.cardLabel', { name: parts.name, type: typeLabel(artifact.type), when: parts.when }), ...badges.map(badgeLabel)].join(', ')

  return (
    <button
      type="button"
      onClick={() => onOpen?.(artifact)}
      data-testid="artifact-gallery-card"
      data-artifact-id={artifact.id}
      data-artifact-type={artifact.type}
      className={cn(
        'group flex w-full min-w-0 flex-col gap-2 rounded-xl p-0 text-left outline-none',
        'transition-transform duration-150 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className,
      )}
    >
      <span className="sr-only" data-testid="artifact-gallery-label">
        {label}
      </span>
      <div
        aria-hidden
        className="relative aspect-[4/3] w-full overflow-hidden rounded-xl transition-shadow duration-150 group-hover:shadow-middle motion-reduce:transition-none"
        data-art-theme={scheme}
        style={{ background: artifactTint(artifact.type) }}
        data-testid="artifact-gallery-well"
      >
        {/* The sheet behind, then the paper with the preview */}
        <div aria-hidden className="absolute left-[17%] top-[11%] h-[100%] w-[74%] rounded-[3px] shadow-minimal" style={{ background: 'var(--art-paper)', opacity: 0.7 }} />
        <div aria-hidden className="absolute left-[13%] top-[15%] h-[100%] w-[74%] overflow-hidden rounded-[3px] shadow-minimal" style={{ background: 'var(--art-paper)' }} data-testid="artifact-gallery-paper">
          {kind === 'doc' && <DocSheet artifact={artifact} content={content ?? ''} />}
          {kind === 'code' && <CodeSheet artifact={artifact} content={content ?? ''} scheme={scheme} />}
          {kind === 'thumbnail' && <ThumbnailSheet artifact={artifact} thumbnail={thumbnail} scheme={scheme} />}
        </div>
        {badges.length > 0 && (
          <div className="absolute right-2 top-2 flex gap-1">
            {badges.map(badge => (
              <span
                key={badge}
                data-badge={badge}
                className="inline-flex h-5 items-center gap-1 rounded-full bg-background/90 px-1.5 text-[0.6875rem] font-medium text-secondary shadow-minimal"
              >
                {badge === 'pinned' && <Pin aria-hidden className="size-3" />}
                {badgeLabel(badge)}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col px-0.5" aria-hidden>
        <span className="truncate text-label font-medium text-foreground" title={artifact.name} data-testid="artifact-gallery-name">
          {artifact.name}
        </span>
        <span className="text-label-sm text-tertiary">{shortArtifactDate(artifact.updatedAt, now, i18n.language)}</span>
      </div>
    </button>
  )
}
