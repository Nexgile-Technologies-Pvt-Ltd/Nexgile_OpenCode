/**
 * DSI-5: a frame in Figma as a requirement shows it, in the Sources tab and on **Sources to check**: its picture as it was
 * read, what is known of its state in words, and the way to Figma. A frame that changed is shown as it was and as it is
 * now, side by side where there is room for it, with what differs in words, so that nobody has to find it by comparing two
 * pictures. One that is gone from its file keeps its last picture.
 *
 * The pictures come from Nexgile and need a role on the project, not a right in Figma. While Figma lets Nexgile wait, or a
 * picture is not made yet, it says so.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, ImageOff } from 'lucide-react'
import type { FrameVersion, RequirementSource, RequirementSourceFrame } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { whenWords } from '../knowledge/sources-model'
import { differenceWords, frameStateWords, pictureSrc, readAgainIn } from './frame-model'
import { StillRight } from './PassageChange'

/** Differences that are listed before **Show more**. */
const DIFFERENCES_SHOWN = 6

/** Behind a frame without a colour of its own, as Figma shows it; in the dark theme too. */
// eslint-disable-next-line craft-styles/no-raw-palette-colors
const PAPER = 'bg-white'
const LINK = 'inline-flex min-h-6 w-fit items-center gap-1 rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function Picture({ src, name, version, label, side }: { src: string | null; name: string; version: FrameVersion; label: string | null; side: 'was' | 'now' }) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  const date = formatDate(version.readAt)
  // a picture that came after the first look is asked for
  useEffect(() => setBroken(false), [src, version.picture])
  const missing = version.picture === 'waiting' ? 'specs.sources.frame.picture.waiting' : version.picture === 'none' ? 'specs.sources.frame.picture.none' : src === null ? 'specs.sources.frame.picture.closed' : null
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-frame-picture={side} data-frame-picture-state={broken ? 'broken' : version.picture}>
      <figcaption className="min-w-0 text-foreground/70 wrap-anywhere">
        {label && <span className="font-medium">{label} · </span>}
        {t('specs.sources.frame.readOn', { date })}
      </figcaption>
      {missing === null && src !== null && !broken ? (
        <>
          <img
            src={src}
            alt={t(side === 'was' ? 'specs.sources.frame.picture.alt' : 'specs.sources.frame.picture.altNow', { name, date })}
            {...(version.width > 0 && version.height > 0 ? { width: version.width, height: version.height } : {})}
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
            className={`h-auto max-h-96 min-h-6 w-auto max-w-full self-start rounded-md border border-border object-contain ${PAPER}`}
          />
          <a href={src} className={LINK} aria-label={t('specs.sources.frame.picture.downloadOf', { name, date })} data-frame-download={side}>
            {t('specs.sources.frame.picture.download')}
          </a>
        </>
      ) : (
        <p className="flex items-start gap-2 rounded-md border border-dashed border-border px-2 py-3 text-foreground/70">
          <ImageOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">
            {t(missing ?? 'specs.sources.frame.picture.broken')}{' '}
            {missing === null && <button type="button" onClick={() => setBroken(false)} className="underline underline-offset-2">{t('specs.sources.frame.picture.again')}</button>}
          </span>
        </p>
      )}
    </figure>
  )
}

function Differences({ frame }: { frame: RequirementSourceFrame }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const { differences, differenceCount } = frame
  if (differences.length === 0) return null
  const shown = all ? differences : differences.slice(0, DIFFERENCES_SHOWN)
  const hidden = differences.length - shown.length
  const unnamed = differenceCount - differences.length
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-frame-differences={differenceCount}>
      <p className="font-medium">{t('specs.sources.frame.differs.heading')}</p>
      <ul className="flex min-w-0 max-w-full list-disc flex-col gap-0.5 ps-5">
        {shown.map((difference, i) => {
          const words = differenceWords(difference)
          return <li key={i} className="wrap-anywhere" dir="auto" data-frame-difference={difference.what}>{t(words.key, words.values)}</li>
        })}
      </ul>
      {hidden > 0 && (
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => setAll(true)} data-frame-differences-more="">
          {t('specs.sources.frame.differs.showMore', { count: hidden })}
        </SecondaryButton>
      )}
      {hidden === 0 && unnamed > 0 && <p className="text-foreground/70">{t('specs.sources.frame.differs.unnamed', { count: unnamed })}</p>}
    </div>
  )
}

export interface FrameViewProps {
  orgId: string
  /** The project whose people see the pictures; null outside it, where the server sends no frame either. */
  projectId: string | null
  source: Pick<RequirementSource, 'url'>
  /** What the source is called: the file and the frame. */
  name: string
  frame: RequirementSourceFrame
  /** The place still rests on the frame as it is now; null when this person may not say so. */
  onStillRight?: (() => void) | null
  busy?: boolean
}

export function FrameView({ orgId, projectId, source, name, frame, onStillRight = null, busy = false }: FrameViewProps) {
  const { t, i18n } = useTranslation()
  const { seen, now } = frame
  const said = frameStateWords(frame, formatDate, (iso) => whenWords(iso, serverNow(), i18n.language || 'en'))
  const src = (version: number) => (projectId === null ? null : pictureSrc(orgId, projectId, frame.frameId, version))
  return (
    <div className="@container flex min-w-0 flex-col gap-1.5" data-frame={frame.frameId} data-frame-state={frame.state} data-frame-file={frame.fileState}>
      {said.map((words, i) => (
        <p key={words.key} className={`min-w-0 wrap-anywhere ${i === 0 && (frame.state === 'changed' || frame.state === 'gone') ? 'font-medium' : ''}`} data-frame-said={words.key.split('.').at(-1)}>
          {t(words.key, words.values)}
        </p>
      ))}
      {frame.ready && <p className="text-foreground/70" data-frame-ready="">{t('specs.sources.frame.ready')}</p>}
      <Differences key={frame.changedAt ?? ''} frame={frame} />
      {seen && (
        <div className={now ? 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 @lg:grid-cols-[repeat(2,minmax(0,1fr))]' : 'min-w-0'}>
          <Picture src={src(seen.version)} name={name} version={seen} label={now ? t('specs.sources.change.was') : null} side="was" />
          {now && <Picture src={src(now.version)} name={name} version={now} label={t('specs.sources.change.now')} side="now" />}
        </div>
      )}
      {source.url && (
        <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK} data-frame-open="">
          {t('specs.sources.frame.open')}
          <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="sr-only">
            {name} {t('specs.sources.newTab')}
          </span>
        </a>
      )}
      {now && onStillRight && <StillRight name={name} busy={busy} onStillRight={onStillRight} hintKey="specs.sources.frame.stillRightHint" />}
    </div>
  )
}

/** Reads a list again while one of its frames, or a picture, is on its way: nothing says when it came. */
export function useFrameWaits(sources: readonly Pick<RequirementSource, 'frame'>[], refresh: () => void): void {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    const wait = readAgainIn(sources, serverNow())
    if (wait === null) return
    // while nobody looks at the page it is not asked for
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') latest.current()
    }, wait)
    return () => clearInterval(timer)
  }, [sources])
}
