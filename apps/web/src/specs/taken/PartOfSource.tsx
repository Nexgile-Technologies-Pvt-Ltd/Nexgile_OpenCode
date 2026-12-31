/** DPH-8: "picture, button Approve" at a source, and the picture with that part marked behind it. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScanSearch } from 'lucide-react'
import type { RequirementSource } from '@nexgile/platform-client'
import { MarkedPicture } from './MarkedPicture'
import { partName, pictureOfSource } from './model'

export interface PartOfSourceProps {
  orgId: string
  projectId: string | null
  source: Pick<RequirementSource, 'id' | 'kind' | 'fileId' | 'fileVersion' | 'refId' | 'sourceRef' | 'frame' | 'part' | 'url'>
  name: string
}

export function PartOfSource({ orgId, projectId, source, name }: PartOfSourceProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { part } = source
  if (!part) return null
  const words = t('specs.taken.source', { part: partName(part, t) })
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5" data-source-part={part.kind}>
      <button
        type="button"
        className="inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-sm text-start underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={t('specs.taken.showOf', { part: words, name })}
        onClick={() => setOpen(true)}
        data-source-part-show=""
      >
        <ScanSearch aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere" dir="auto">{words}</span>
      </button>
      {part.says && part.name && <p className="min-w-0 text-foreground/70 wrap-anywhere" dir="auto">{part.says}</p>}
      {open && (
        <MarkedPicture
          src={pictureOfSource(orgId, projectId, source)}
          name={name}
          parts={[{ ...part, id: source.id }]}
          marked={source.id}
          width={part.width}
          height={part.height}
          link={source.kind === 'frame' && source.url ? { href: source.url, label: t('specs.sources.frame.open') } : null}
          isPrivate={source.kind === 'attachment'}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}
