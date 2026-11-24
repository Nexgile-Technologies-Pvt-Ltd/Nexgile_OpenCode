/**
 * FileGalleryCard: a delivered file as the gallery draws an artifact (ArtifactGalleryCard), so a
 * workstream's Files row shows what each file is rather than its extension alone.
 *
 * - An image fills the well with its picture (a small preview made for the card).
 * - A text file (Markdown, CSV, code…) gets the paper sheet a doc card has: its title (its first
 *   `#` heading, else the file name), its extension and its first lines.
 * - Anything else, or a preview not read yet or that failed: the sheet with its extension.
 *
 * The whole card is one button; under the well, the name and when it came.
 */

import * as React from 'react'
import { FileText } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { useDocumentScheme } from '../../charts/DataArtifactRenderer'
import { useArtifactTheme } from '../artifact-theme'
import { artifactTint, docPreview } from './gallery-card'
import type { FilePreviewKind } from './file-preview'

export interface FileGalleryCardProps {
  /** The file's name, shown under the well. */
  name: string
  /** What the well draws; `src` / `text` absent while it loads or when it could not be read. */
  preview: { kind: 'image'; src?: string } | { kind: 'text'; text?: string } | { kind: Exclude<FilePreviewKind, 'image' | 'text'> }
  /** "JPG", "MD": the sheet's small line and the fallback. */
  extension: string
  /** When it came, as the row says it ("2 h ago"). */
  when: string
  /** The card's tooltip (the name, or where it came from). */
  title?: string
  /** The card's accessible name; defaults to "name, when". */
  label?: string
  onOpen?: () => void
  className?: string
}

function TextSheet({ name, text, extension }: { name: string; text: string; extension: string }) {
  const preview = React.useMemo(() => docPreview(text, name), [text, name])
  return (
    <div className="flex h-full flex-col gap-1.5 px-[9%] pt-[9%]" data-preview="text">
      <div className="line-clamp-2 shrink-0 text-[15px] font-medium leading-tight [overflow-wrap:anywhere]" style={{ fontFamily: 'var(--art-font-display)', color: 'var(--art-ink)' }} data-testid="file-card-title">
        {preview.title}
      </div>
      {extension && (
        <div className="shrink-0 text-[8px] uppercase tracking-wide" style={{ color: 'var(--art-ink-muted)' }}>
          {extension}
        </div>
      )}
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

function ExtensionSheet({ extension }: { extension: string }) {
  return (
    <div className="flex h-full items-start justify-center pt-[22%]" style={{ color: 'var(--art-ink-muted)' }} data-preview="extension">
      {extension
        ? <span className="text-label-sm font-semibold tracking-wide">{extension}</span>
        : <FileText aria-hidden className="size-6 opacity-60" />}
    </div>
  )
}

export function FileGalleryCard({ name, preview, extension, when, title, label, onOpen, className }: FileGalleryCardProps) {
  const scheme = useDocumentScheme()
  useArtifactTheme()
  const [failed, setFailed] = React.useState<string | undefined>()
  const image = preview.kind === 'image' && preview.src && failed !== preview.src ? preview.src : undefined
  const text = preview.kind === 'text' && preview.text !== undefined ? preview.text : undefined

  return (
    <button
      type="button"
      onClick={() => onOpen?.()}
      title={title ?? name}
      aria-label={label ?? `${name}, ${when}`}
      data-testid="file-gallery-card"
      data-preview-kind={image ? 'image' : text !== undefined ? 'text' : 'extension'}
      className={cn(
        'group flex w-full min-w-0 flex-col gap-2 rounded-xl p-0 text-left outline-none',
        'transition-transform duration-150 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className,
      )}
    >
      <div
        aria-hidden
        className="relative aspect-[4/3] w-full overflow-hidden rounded-xl transition-shadow duration-150 group-hover:shadow-middle motion-reduce:transition-none"
        data-art-theme={scheme}
        style={{ background: image ? 'var(--art-paper)' : artifactTint('doc') }}
        data-testid="file-gallery-well"
      >
        {image ? (
          <img src={image} alt="" draggable={false} onError={() => setFailed(image)} className="block size-full object-cover" data-preview="image" />
        ) : (
          <>
            {/* The sheet behind, then the paper with the preview, as an artifact card has */}
            <div aria-hidden className="absolute left-[17%] top-[11%] h-[100%] w-[74%] rounded-[3px] shadow-minimal" style={{ background: 'var(--art-paper)', opacity: 0.7 }} />
            <div aria-hidden className="absolute left-[13%] top-[15%] h-[100%] w-[74%] overflow-hidden rounded-[3px] shadow-minimal" style={{ background: 'var(--art-paper)' }}>
              {text !== undefined ? <TextSheet name={name} text={text} extension={extension} /> : <ExtensionSheet extension={extension} />}
            </div>
          </>
        )}
      </div>
      <div className="flex min-w-0 flex-col px-0.5" aria-hidden>
        <span className="truncate text-label font-medium text-foreground" data-testid="file-gallery-name">
          {name}
        </span>
        <span className="text-label-sm text-tertiary">{when}</span>
      </div>
    </button>
  )
}
