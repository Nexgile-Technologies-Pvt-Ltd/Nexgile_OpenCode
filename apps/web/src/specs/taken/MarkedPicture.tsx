/**
 * DPH-8: a picture with the part marked that a criterion rests on, or with all parts that the agent took from it. The mark has a dark and
 * a light line, so that it is seen on any picture; what is marked, and where, is said in words below it and read out with the picture.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, ImageOff } from 'lucide-react'
import type { PicturePart, TakenBox } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { partName, whereWords } from './model'

export type MarkedPart = Pick<PicturePart, 'kind' | 'name' | 'says' | 'box'> & { id: string }

/** Behind a picture that is see-through in places: drawings are made for white paper, in the dark theme too. */
// eslint-disable-next-line craft-styles/no-raw-palette-colors
const PAPER = 'bg-white'
const DARK = '#000'
const LIGHT = '#fff'

const placeOf = ({ x, y, width, height }: TakenBox) => ({ left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` })

export interface MarkedPictureProps {
  /** Null when nobody can show it here (a frame whose picture is not kept). */
  src: string | null
  name: string
  parts: readonly MarkedPart[]
  /** The part that the person opened it for. */
  marked: string | null
  width?: number | null
  height?: number | null
  /** Where else it opens. */
  link?: { href: string; label: string } | null
  /** Why it may not come: the picture is in somebody's own chat. */
  isPrivate?: boolean
  onClose(): void
}

export function MarkedPicture({ src, name, parts, marked, width = null, height = null, link = null, isPrivate = false, onClose }: MarkedPictureProps) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  const [at, setAt] = useState(marked)
  const mark = useRef<HTMLSpanElement>(null)
  const part = parts.find((p) => p.id === at) ?? null
  const shown = part ? [part] : parts
  const boxes = shown.flatMap((p) => (p.box ? [{ id: p.id, box: p.box }] : []))
  const title = part ? partName(part, t) : null
  const where = part && (part.box ? whereWords(part.box, t) : t('specs.taken.noPlace'))
  // a part at the end of a long page is looked for by nobody
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (ready && part?.box) mark.current?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [ready, part])
  return (
    <SettingsDialog
      title={name}
      name="marked-picture"
      wide="xl"
      scrollBody
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} data-marked-close="">{t('common.close')}</SecondaryButton>}
    >
      <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-marked-picture={part?.id ?? ''}>
        {title && (
          <p aria-live="polite" data-marked-part="">
            <span className="font-medium" dir="auto">{title}</span>
            {part!.says && part!.name && <span className="wrap-anywhere" dir="auto">: {part!.says}</span>}
            <span className="block text-foreground/70">{where}</span>
          </p>
        )}
        {src && !broken ? (
          <div className="min-w-0 max-w-full overflow-auto" tabIndex={0} role="group" aria-label={t('specs.taken.pictureOf', { name })}>
            <div className={`relative w-fit overflow-hidden rounded-md border border-border ${PAPER}`}>
              <img
                src={src}
                alt={title ? t('specs.taken.alt', { name, part: title, where }) : t('specs.taken.altAll', { name, count: boxes.length })}
                {...(width && height ? { width, height } : {})}
                className="block h-auto max-h-[65vh] w-auto max-w-full object-contain"
                onLoad={() => setReady(true)}
                onError={() => setBroken(true)}
              />
              {boxes.map(({ id, box }) => (
                <span
                  key={id}
                  ref={id === at ? mark : undefined}
                  aria-hidden="true"
                  className="pointer-events-none absolute outline-2 outline-offset-2"
                  style={{ ...placeOf(box), outlineColor: DARK }}
                  data-mark={id}
                >
                  <span className="absolute -inset-0.5 border-2" style={{ borderColor: LIGHT }} />
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-md border border-dashed border-border px-2 py-3 text-foreground/70" role="status" data-marked-none="">
            <ImageOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              {t(isPrivate ? 'specs.taken.private' : src === null ? 'specs.taken.noPicture' : 'specs.taken.broken')}{' '}
              {src !== null && <button type="button" onClick={() => setBroken(false)} className="min-h-6 underline underline-offset-2">{t('specs.taken.again')}</button>}
            </span>
          </p>
        )}
        {parts.length > 1 && (
          <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label={t('specs.taken.partsOf', { name })}>
            {parts.map((p) => (
              <li key={p.id} className="min-w-0 max-w-full">
                <SecondaryButton className="h-7 max-w-full px-2 text-label-sm" aria-pressed={p.id === at} onClick={() => setAt(p.id === at ? null : p.id)} data-marked-choose={p.id}>
                  <span className="min-w-0 truncate" dir="auto">{partName(p, t)}</span>
                </SecondaryButton>
              </li>
            ))}
          </ul>
        )}
        {link && (
          <a href={link.href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-6 w-fit items-center gap-1 rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {link.label}
            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="sr-only">{t('specs.sources.newTab')}</span>
          </a>
        )}
      </div>
    </SettingsDialog>
  )
}
