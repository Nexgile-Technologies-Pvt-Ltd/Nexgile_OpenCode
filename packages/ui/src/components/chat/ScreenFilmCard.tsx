import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Images, Pause, Play } from 'lucide-react'
import { extractScreenFilm, isComputerUseToolName, isPhoneToolName, type ScreenFilmBlock } from '@nexgile/shared/computer-use/types'
import { usePlatform } from '../../context/PlatformContext'
import { cn } from '../../lib/utils'
import type { ActivityItem } from './TurnCard'

const endsFilm = ({ toolName, toolInput }: ActivityItem): boolean =>
  !!toolName && (isComputerUseToolName(toolName) ? toolInput?.action === 'stop_film' : isPhoneToolName(toolName) && String(toolInput?.command ?? '').includes('stop-film'))

/** The films a turn made of programs on the workspace's screen (MCH-7) and of its phones (MCH-8), for the cards under its answer. */
export function turnScreenFilms(activities: readonly ActivityItem[]): ScreenFilmBlock[] {
  return activities.flatMap((activity) => {
    if (activity.status !== 'completed' || !endsFilm(activity)) return []
    const film = extractScreenFilm(activity.content)
    return film ? (isPhoneToolName(activity.toolName!) ? { ...film, isPhone: true } : film) : []
  })
}

type Step = ScreenFilmBlock['steps'][number]

/** What a step did, in words. */
export function useStepWords(isPhone = false): (step: Step) => string {
  const { t } = useTranslation()
  return ({ did, what, app }) => {
    const program = app ?? ''
    switch (did) {
      case 'open': return t('chat.screenFilm.opened', { app: program })
      case 'click':
        if (isPhone) return what ? t('chat.screenFilm.touched', { what }) : t('chat.screenFilm.touchedIn', { app: program })
        return what ? t('chat.screenFilm.clicked', { what }) : t('chat.screenFilm.clickedIn', { app: program })
      case 'double_click': return what ? t('chat.screenFilm.doubleClicked', { what }) : t('chat.screenFilm.doubleClickedIn', { app: program })
      case 'right_click': return what ? t('chat.screenFilm.rightClicked', { what }) : t('chat.screenFilm.rightClickedIn', { app: program })
      case 'point': return what ? t('chat.screenFilm.pointed', { what }) : t('chat.screenFilm.pointedIn', { app: program })
      case 'drag': return what ? t('chat.screenFilm.dragged', { what }) : t('chat.screenFilm.draggedIn', { app: program })
      case 'scroll': return what ? t('chat.screenFilm.scrolled', { what }) : t('chat.screenFilm.scrolledIn', { app: program })
      case 'type': return what ? t('chat.screenFilm.typed', { what }) : t('chat.screenFilm.typedIn', { app: program })
      case 'press': return t('chat.screenFilm.pressed', { keys: what ?? '' })
      case 'hold': return what ? t('chat.screenFilm.held', { what }) : t('chat.screenFilm.touchedIn', { app: program })
      case 'back': return t('chat.screenFilm.wentBack')
      case 'home': return t('chat.screenFilm.wentHome')
      case 'recents': return t('chat.screenFilm.openedRecents')
      case 'turn': return t('chat.screenFilm.turned')
      case 'offline': return t('chat.screenFilm.offline')
      case 'online': return t('chat.screenFilm.online')
      case 'dark': return t('chat.screenFilm.dark')
      case 'light': return t('chat.screenFilm.light')
      case 'language': return t('chat.screenFilm.language', { language: what ?? '' })
      case 'place': return t('chat.screenFilm.place', { place: what ?? '' })
    }
  }
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

const BUTTON = 'inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-default px-2.5 text-label text-foreground transition-colors duration-micro ease-out-subtle hover:bg-fill-hover active:bg-fill-pressed pointer-coarse:h-11'

/**
 * What the agent did in a program and the film of it, under its answer: the steps, the film to play in place, and the
 * picture of each step in the app's picture view.
 */
export function ScreenFilmCard({ film }: { film: ScreenFilmBlock }) {
  const { t } = useTranslation()
  const words = useStepWords(film.isPhone)
  const title = t(film.isPhone ? 'chat.screenFilm.titlePhone' : 'chat.screenFilm.title')
  const { onReadFileBinary, onOpenImages } = usePlatform()
  const [state, setState] = React.useState<'closed' | 'loading' | 'open' | 'failed'>('closed')
  const [src, setSrc] = React.useState<string | null>(null)
  const [playing, setPlaying] = React.useState(false)
  const player = React.useRef<HTMLVideoElement>(null)
  const alive = React.useRef(true)
  React.useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  React.useEffect(() => (src ? () => URL.revokeObjectURL(src) : undefined), [src])

  const pictures = film.steps.filter((step): step is Step & { picture: string } => step.picture !== undefined)
  const canShow = !!onOpenImages && pictures.length > 0
  const showPicture = (picture: string) => {
    onOpenImages?.(pictures.map(step => ({ src: step.picture, label: words(step) })), pictures.findIndex(step => step.picture === picture))
  }

  const play = async () => {
    if (state === 'open') {
      if (player.current?.paused) void player.current.play()
      else player.current?.pause()
      return
    }
    if (state === 'loading' || !film.video || !onReadFileBinary) return
    setState('loading')
    try {
      const bytes = await onReadFileBinary(film.video)
      if (!alive.current) return
      setSrc(URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'video/webm' })))
      setState('open')
    } catch {
      if (alive.current) setState('failed')
    }
  }

  return (
    <div role="group" aria-label={title} data-testid="screen-film" className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-default">
      <div className="border-b border-separator px-3 py-1.5 text-label text-secondary">{title}</div>
      {film.steps.length > 0 && (
        <ol className="max-h-64 overflow-y-auto py-1" tabIndex={film.steps.length > 8 ? 0 : undefined} aria-label={t('chat.screenFilm.steps')}>
          {film.steps.map((step, index) => {
            const text = words(step)
            const row = 'flex w-full min-w-0 items-start gap-2 px-3 py-1 text-left text-label text-foreground'
            const content = (
              <>
                <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" />
                <span className="min-w-0 flex-1 break-words">{text}</span>
                {step.second !== undefined && film.video && <span className="shrink-0 tabular-nums text-label-sm text-tertiary">{clock(step.second)}</span>}
              </>
            )
            return (
              <li key={index}>
                {step.picture && canShow ? (
                  <button
                    type="button"
                    onClick={() => showPicture(step.picture!)}
                    title={t('chat.screenFilm.showStep')}
                    className={cn(row, 'transition-colors duration-micro hover:bg-fill-hover active:bg-fill-pressed focus-visible:-outline-offset-2 pointer-coarse:min-h-11 pointer-coarse:items-center')}
                  >
                    {content}
                  </button>
                ) : <div className={row}>{content}</div>}
              </li>
            )
          })}
        </ol>
      )}
      {state === 'open' && src && (
        // The film has no sound: what is in it stands in the steps above
        <video
          ref={player}
          src={src}
          controls
          autoPlay
          muted
          playsInline
          aria-label={title}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => { setSrc(null); setState('failed') }}
          className="block max-h-[60vh] w-full bg-sunken focus-visible:-outline-offset-2"
          data-testid="screen-film-video"
        />
      )}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        {film.video && onReadFileBinary && (
          <button type="button" onClick={() => void play()} aria-busy={state === 'loading'} className={BUTTON} data-testid="screen-film-play">
            {playing ? <Pause aria-hidden className="size-3.5" /> : <Play aria-hidden className="size-3.5" />}
            {state === 'loading' ? t('chat.screenFilm.loading') : t('chat.screenFilm.film', { time: clock(film.seconds ?? 0) })}
          </button>
        )}
        {canShow && (
          <button type="button" onClick={() => showPicture(pictures[0]!.picture)} className={BUTTON} data-testid="screen-film-pictures">
            <Images aria-hidden className="size-3.5" />
            {t('chat.screenFilm.pictures')}
          </button>
        )}
        {!film.video && <span className="text-label-sm text-tertiary">{t('chat.screenFilm.noFilm')}</span>}
        {state === 'failed' && <span role="alert" className="text-label-sm text-destructive">{t('chat.screenFilm.failed')}</span>}
      </div>
    </div>
  )
}
