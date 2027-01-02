/**
 * How the agent used the application, to watch (CWK-5): the video with a button in its middle and its place as a line at the lower edge, or
 * the pictures of its chapters where there is none (its days are over, there was no room, it could not be made), and all of it in words.
 *
 * A chapter is shown with `FilmHandle.show`: the button beside a "Done when" line presses it. Everything here works with the keyboard: the
 * button in the middle, the line (a slider, a second for each arrow key) and the full screen. Nothing plays by itself.
 *
 * The address of the video leads to a link of the object storage that holds for a quarter of an hour. When a longer look outlives it, the
 * player asks for another one and goes on at the same place.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Clock, LoaderCircle, Maximize, Minimize, Pause, Play } from 'lucide-react'
import { steadyNow } from '@nexgile/ui/steady-clock'
import type { CloudRunFilm, CloudRunFilmNote } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SpecsProblemNotice } from '../../components/parts'
import type { SpecsProblem } from '../../specs-errors'
import { chapterAt, deedKey, noVideoKey, partEnd, pictureUrl, toldSteps, videoUrl, type Chapter } from './film-model'
import { clockTime, RESULT_WORDS } from './try-model'

/** A link that fails again this soon after a new one is not one that ran out. */
const RENEW_AFTER_MS = 30_000
/** How often the place is told while it plays, for an address that a reload opens at the same place. */
const TELL_EVERY_SECONDS = 5
/** The place of a film can be a hair before the second that was asked for. */
const A_HAIR = 0.05

export interface FilmHandle {
  /** From the beginning of a chapter on, or its picture. */
  show(key: string): void
}

interface FilmParts {
  orgId: string
  runId: string
  filmId: string
  chapters: readonly Chapter[]
  /** The chapter that is seen now; null before it was played. */
  onChapter(key: string | null): void
}

interface PlayerProps extends FilmParts {
  /** The length, until the video itself says it. */
  seconds: number | null
  startAt: number | null
  onPlace?(second: number): void
  /** The video cannot be loaded: its days may be over. */
  onLost(): void
}

/** iPhones have a full screen for videos only. */
type WithOwnFullScreen = HTMLVideoElement & { webkitEnterFullscreen?(): void }

function useFullScreen(screen: { current: HTMLElement | null }, video: { current: HTMLVideoElement | null }): { isThere: boolean; isOn: boolean; toggle(): void } {
  const [isThere, setIsThere] = useState(false)
  const [isOn, setIsOn] = useState(false)
  useEffect(() => {
    setIsThere(document.fullscreenEnabled || typeof (video.current as WithOwnFullScreen | null)?.webkitEnterFullscreen === 'function')
    const look = () => setIsOn(document.fullscreenElement !== null && document.fullscreenElement === screen.current)
    document.addEventListener('fullscreenchange', look)
    return () => document.removeEventListener('fullscreenchange', look)
  }, [screen, video])
  const toggle = () => {
    if (isOn) void document.exitFullscreen().catch(() => {})
    else if (document.fullscreenEnabled) void screen.current?.requestFullscreen().catch(() => {})
    else (video.current as WithOwnFullScreen | null)?.webkitEnterFullscreen?.()
  }
  return { isThere, isOn, toggle }
}

const Player = forwardRef<FilmHandle, PlayerProps & { poster: string | undefined }>(function Player({ orgId, runId, filmId, chapters, seconds, startAt, poster, onChapter, onPlace, onLost }, handle) {
  const { t } = useTranslation()
  const screen = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [length, setLength] = useState(seconds ?? 0)
  const [second, setSecond] = useState(startAt ?? 0)
  const [hasBegun, setHasBegun] = useState(startAt !== null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isWaiting, setIsWaiting] = useState(false)
  const [isLost, setIsLost] = useState(false)
  /** The chapter that was pressed: two can begin at the same second. */
  const [asked, setAsked] = useState<string | null>(null)
  const renewedAt = useRef(-RENEW_AFTER_MS)
  const told = useRef(startAt ?? 0)
  /** Where the part that was asked for ends: the film rests there, on its last picture. Null: it plays on. */
  const restAt = useRef<number | null>(null)
  const fullScreen = useFullScreen(screen, video)

  const tell = (at: number) => {
    told.current = Math.floor(at + A_HAIR)
    onPlace?.(told.current)
  }
  const play = () => {
    const player = video.current
    if (!player) return
    setHasBegun(true)
    setIsWaiting(player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
    // What stops it is told by `error`; a pause before it began is no mistake
    player.play().catch(() => {})
  }
  const goTo = (at: number, until: number | null = null) => {
    if (!video.current) return
    restAt.current = until
    video.current.currentTime = at
    setSecond(at)
    setHasBegun(true)
  }
  /** Another link, at the same place. */
  const renew = (goesOn: boolean) => {
    const player = video.current
    if (!player) return
    renewedAt.current = steadyNow()
    setIsLost(false)
    player.load()
    player.currentTime = second
    if (goesOn) play()
  }
  const toggle = () => {
    const player = video.current
    if (!player || isLost) return
    // Pressed again while the first press is still loading it: that one counts
    if (player.paused) {
      restAt.current = null
      play()
    } else if (!isWaiting) player.pause()
  }

  useImperativeHandle(handle, () => ({
    show(key) {
      const at = chapters.find((chapter) => chapter.key === key)?.second
      if (at === null || at === undefined) return
      setAsked(key)
      goTo(at, partEnd(chapters, at))
      tell(at)
      if (isLost) renew(true)
      else play()
      screen.current?.scrollIntoView({ block: 'nearest' })
    },
  }))

  // The address names a place in it: that is what the person came for
  useEffect(() => {
    if (startAt === null || !video.current) return
    video.current.currentTime = startAt
    screen.current?.scrollIntoView({ block: 'nearest' })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once: the address then follows the player

  const seen = hasBegun ? chapterAt(chapters, second + A_HAIR) : null
  const pressed = chapters.find((chapter) => chapter.key === asked)
  const now = seen && pressed && pressed.second === seen.second ? pressed : seen
  const nowKey = now?.key ?? null
  useEffect(() => { onChapter(nowKey) }, [nowKey, onChapter])

  const end = Math.max(1, Math.round(length), ...chapters.map((chapter) => chapter.second ?? 0))
  const at = Math.min(end, Math.floor(second + A_HAIR))
  const share = (value: number) => `${(value / end) * 100}%`
  const place = t('specs.cloudRun.film.placeOf', { time: clockTime(at), length: clockTime(end) })
  const Icon = isPlaying ? Pause : Play
  return (
    <div
      ref={screen}
      className="run-film-screen"
      // who comes to the line with the keyboard sees the picture that the arrows move, not only the line; WebKit draws none out of sight
      onFocus={(e) => e.target.matches(':focus-visible') && screen.current?.scrollIntoView({ block: 'nearest' })}
      data-run-film-screen=""
      data-playing={isPlaying ? '' : undefined}
    >
      <div className="run-film-stage">
        {/* No sound was recorded, and what is seen stands under it in words */}
        <video
          ref={video}
          src={videoUrl(orgId, runId, filmId)}
          poster={hasBegun ? undefined : poster}
          preload={startAt === null ? 'none' : 'metadata'}
          muted
          playsInline
          tabIndex={-1}
          aria-label={t('specs.cloudRun.film.title')}
          onClick={toggle}
          onDurationChange={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration) }}
          onTimeUpdate={(e) => {
            const time = e.currentTarget.currentTime
            if (restAt.current !== null && time >= restAt.current - A_HAIR && !e.currentTarget.paused) {
              const last = Math.max(0, restAt.current - 2 * A_HAIR)
              e.currentTarget.pause()
              e.currentTarget.currentTime = last
              restAt.current = null
              return setSecond(last)
            }
            // WebKit says "waiting" at a jump while it plays, and never that it goes on: what moves waits for nothing
            if (!e.currentTarget.paused && !e.currentTarget.seeking && time > second + A_HAIR) setIsWaiting(false)
            setSecond(time)
            if (!e.currentTarget.paused && Math.abs(time - told.current) >= TELL_EVERY_SECONDS) tell(time)
          }}
          onPlay={() => setIsPlaying(true)}
          onPlaying={() => setIsWaiting(false)}
          onWaiting={() => setIsWaiting(true)}
          onPause={(e) => {
            setIsPlaying(false)
            setIsWaiting(false)
            tell(e.currentTarget.currentTime)
          }}
          onError={(e) => {
            if (steadyNow() - renewedAt.current > RENEW_AFTER_MS) return renew(!e.currentTarget.paused)
            setIsPlaying(false)
            setIsWaiting(false)
            setIsLost(true)
            onLost()
          }}
          data-run-film-video=""
        />
        {isLost ? (
          <div role="alert" className="run-film-says" data-run-film-lost="">
            <p>{t('specs.cloudRun.film.lost')}</p>
            <SecondaryButton onClick={() => renew(true)} className="h-8 !px-3 text-label-sm">{t('specs.cloudRun.film.again')}</SecondaryButton>
          </div>
        ) : (
          <button type="button" className="run-film-play" onClick={toggle} aria-disabled={isWaiting || undefined} aria-label={t(isPlaying ? 'specs.cloudRun.film.pause' : 'specs.cloudRun.film.play')} data-run-film-play="">
            {isWaiting ? <LoaderCircle aria-hidden="true" className="run-film-turns size-5" /> : <Icon aria-hidden="true" className="size-5" />}
          </button>
        )}
      </div>
      <p role="status" className="sr-only">{isWaiting ? t('specs.cloudRun.film.loading') : ''}</p>
      <div className="run-film-bar">
        <span className="run-film-time" aria-hidden="true" data-run-film-time={at}>{clockTime(at)} / {clockTime(end)}</span>
        {now && <span className="run-film-now" dir="auto" aria-hidden="true">{now.text}</span>}
        {fullScreen.isThere && (
          <button type="button" className="run-film-full" onClick={fullScreen.toggle} aria-label={t(fullScreen.isOn ? 'specs.cloudRun.film.leaveFullScreen' : 'specs.cloudRun.film.fullScreen')} data-run-film-full="">
            {fullScreen.isOn ? <Minimize aria-hidden="true" className="size-4" /> : <Maximize aria-hidden="true" className="size-4" />}
          </button>
        )}
      </div>
      <div className="run-film-line" style={{ '--at': share(Math.min(second, end)) } as CSSProperties}>
        <input
          type="range"
          min={0}
          max={end}
          step={1}
          value={at}
          onChange={(e) => {
            const to = Number(e.currentTarget.value)
            setAsked(null)
            goTo(to)
            tell(to)
          }}
          aria-label={t('specs.cloudRun.film.place')}
          aria-valuetext={now ? `${place}. ${now.text}` : place}
          data-run-film-line=""
        />
        {chapters.map((chapter) => chapter.second !== null && chapter.second > 0 && <span key={chapter.key} aria-hidden="true" className="run-film-tick" style={{ insetInlineStart: share(chapter.second) }} />)}
      </div>
    </div>
  )
})

/** Where there is no video: a picture of each chapter that has one. */
const Pictures = forwardRef<FilmHandle, FilmParts>(function Pictures({ orgId, runId, filmId, chapters, onChapter }, handle) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const screen = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  const pictured = chapters.filter((chapter) => chapter.picture !== null)
  const shown = pictured[Math.min(at, pictured.length - 1)]
  const key = shown?.key ?? null
  useEffect(() => { onChapter(key) }, [key, onChapter])
  useImperativeHandle(handle, () => ({
    show(wanted) {
      const place = pictured.findIndex((chapter) => chapter.key === wanted)
      if (place < 0) return
      setAt(place)
      screen.current?.scrollIntoView({ block: 'nearest' })
    },
  }))
  if (!shown) return null
  const src = pictureUrl(orgId, runId, filmId, shown.picture!)
  const n = (value: number) => formatNumber(value, { locale })
  return (
    <div ref={screen} className="run-film-screen" data-run-film-pictures={pictured.length}>
      <div className="run-film-stage">
        {failed === src
          ? <p role="alert" className="run-film-says">{t('specs.cloudRun.film.pictureLost')}</p>
          : <a href={src} target="_blank" rel="noopener noreferrer" aria-label={t('specs.cloudRun.film.openPicture', { text: shown.text })}><img src={src} alt="" onError={() => setFailed(src)} data-run-film-picture={shown.key} /></a>}
      </div>
      <div className="run-film-bar">
        <button type="button" className="run-film-full" onClick={() => setAt(at - 1)} disabled={at === 0} aria-label={t('specs.cloudRun.film.pictureBefore')} data-run-film-before=""><ChevronLeft aria-hidden="true" className="size-4" /></button>
        <span aria-live="polite" className="run-film-now" data-run-film-shown={shown.key}>
          {t('specs.cloudRun.film.pictureOf', { n: n(at + 1), total: n(pictured.length) })} <span dir="auto">{shown.text}</span>
        </span>
        <button type="button" className="run-film-full" onClick={() => setAt(at + 1)} disabled={at >= pictured.length - 1} aria-label={t('specs.cloudRun.film.pictureAfter')} data-run-film-after=""><ChevronRight aria-hidden="true" className="size-4" /></button>
      </div>
    </div>
  )
})

/**
 * For who cannot see it: under each chapter what the agent saw, and what it did, with the seconds of the video. The time of a chapter shows
 * that place, as in the list of the lines: with the words open, that list is far below them (QAL-1).
 */
function InWords({ chapters, film, hasVideo, onShow }: { chapters: readonly Chapter[]; film: CloudRunFilm; hasVideo: boolean; onShow(key: string): void }) {
  const { t } = useTranslation()
  const parts = toldSteps(chapters, film.steps)
  if (parts.length === 0) return null
  const time = (second: number) => hasVideo && <span className="run-film-second">{clockTime(second)}</span>
  return (
    <details className="run-film-words" data-run-film-words="">
      <summary>{t('specs.cloudRun.film.words')}</summary>
      <ol>
        {parts.map(({ chapter, steps }) => (
          <li key={chapter?.key ?? 'before'} data-run-film-told={chapter?.key ?? 'before'}>
            {chapter
              ? <p>{hasVideo && <button type="button" className="run-tried-time me-2" onClick={() => onShow(chapter.key)} aria-label={t('specs.cloudRun.film.watchFrom', { time: clockTime(chapter.second!), text: chapter.text })} data-run-film-from={chapter.second}><Play aria-hidden="true" className="size-3" />{clockTime(chapter.second!)}</button>}<strong className="font-semibold" dir="auto">{chapter.text}</strong> <span>({t(RESULT_WORDS[chapter.result])})</span></p>
              : <p><strong className="font-semibold">{t('specs.cloudRun.film.before')}</strong></p>}
            {steps.length > 0 && (
              <ol>
                {steps.map((step, i) => (
                  <li key={i} data-run-film-did={step.did}>
                    {time(step.second)}<span dir="auto">{t(deedKey(step), { what: step.what })}{step.browser && <> ({step.browser})</>}</span>
                  </li>
                ))}
              </ol>
            )}
            {chapter && <p dir="auto" className="text-foreground/70">{chapter.sentence}</p>}
          </li>
        ))}
      </ol>
    </details>
  )
}

export interface RunFilmProps {
  orgId: string
  runId: string
  note: CloudRunFilmNote
  /** Null until it is read. The video plays without it. */
  film: CloudRunFilm | null
  problem: SpecsProblem | null
  onRetry(): void
  chapters: readonly Chapter[]
  seconds: number | null
  /** The pull request that leads to this video. */
  prUrl: string | null
  /** On the page of the run it is a card with a heading; in the box of an item a part of that. */
  heading?: 'h2'
  startAt?: number | null
  onChapter(key: string | null): void
  onPlace?(second: number): void
  onLost(): void
}

/** Nothing for a film without a video and without pictures: `noVideoKey` says why, where the lines are. */
export const RunFilm = forwardRef<FilmHandle, RunFilmProps>(function RunFilm({ orgId, runId, note, film, problem, onRetry, chapters, seconds, prUrl, heading: Heading, startAt = null, onChapter, onPlace, onLost }, handle) {
  const { t } = useTranslation()
  const shown = useRef<FilmHandle>(null)
  const show = (key: string) => shown.current?.show(key)
  useImperativeHandle(handle, () => ({ show }))
  const hasVideo = note.video === 'there' && note.id !== null
  const parts = { orgId, runId, chapters, onChapter }
  const noVideo = noVideoKey(note)
  if (noVideo && note.pictures === 0) return null
  const first = film?.pictures[0]
  const frame = (screen: ReactNode, title: string) => (
    <section className={Heading ? 'run-card run-film' : 'run-film'} aria-label={title} data-run-film={note.id ?? ''} data-run-film-is={note.video}>
      {screen}
      <div className="run-film-foot">
        <div className="run-film-title">
          {Heading ? <Heading className="text-label font-semibold">{title}</Heading> : <p className="font-semibold">{title}</p>}
          {hasVideo && prUrl && <a href={prUrl} target="_blank" rel="noopener noreferrer" className="text-label-sm" data-run-film-pr="">{t('specs.cloudRun.film.alsoInPullRequest')}</a>}
        </div>
        {noVideo && <p className="text-label-sm text-foreground/70" data-run-film-no-video="">{t(noVideo)}</p>}
        {film && <InWords chapters={chapters} film={film} hasVideo={hasVideo} onShow={show} />}
        {problem && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      </div>
    </section>
  )
  if (hasVideo) {
    const length = film?.seconds ?? seconds
    return frame(
      <Player ref={shown} key={note.id} {...parts} filmId={note.id!} seconds={length} startAt={startAt} poster={film && first ? pictureUrl(orgId, runId, film.id, first.place) : undefined} onPlace={onPlace} onLost={onLost} />,
      length === null ? t('specs.cloudRun.film.title') : t('specs.cloudRun.film.titleWithLength', { time: clockTime(length) }),
    )
  }
  if (note.video === 'coming' || !film) {
    const isComing = note.video === 'coming'
    return frame(
      <div className="run-film-screen">
        <div className="run-film-stage">
          {(isComing || !problem) && <p className="run-film-says" role="status"><Clock aria-hidden="true" className="size-4" />{t(isComing ? 'specs.cloudRun.film.coming' : 'specs.cloudRun.film.loadingPictures')}</p>}
        </div>
        {/* As high as the player that comes here */}
        <div className="run-film-bar" />
        <div className="run-film-line" style={{ '--at': '0%' } as CSSProperties} />
      </div>,
      t(isComing ? 'specs.cloudRun.film.title' : 'specs.cloudRun.film.pictures'),
    )
  }
  return frame(<Pictures ref={shown} key={film.id} {...parts} filmId={film.id} />, t('specs.cloudRun.film.pictures'))
})
