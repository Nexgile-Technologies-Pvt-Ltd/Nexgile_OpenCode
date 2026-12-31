/**
 * KNW-4: the recording above what was said in it: one button, how far it is, and the time. A card, a line of the text and a source play
 * their minute through `playFrom`.
 */
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pause, Play } from 'lucide-react'
import { SecondaryButton } from '../../../pages/page-parts'
import { formatNumber } from '../../../format'
import { clockOf } from '@nexgile/file-readers/transcript-text'

export interface PlayerHandle {
  playFrom(second: number): void
  /** Stands there, and plays when somebody presses. */
  goTo(second: number): void
}

const SPEEDS = [1, 1.25, 1.5, 2] as const

interface MeetingPlayerProps {
  src: string
  name: string
  /** Its length, as far as the file says it: the browser knows it once it has read the beginning. */
  seconds: number | null
}

export const MeetingPlayer = forwardRef<PlayerHandle, MeetingPlayerProps>(function MeetingPlayer({ src, name, seconds }, ref) {
  const { t } = useTranslation()
  const audio = useRef<HTMLAudioElement>(null)
  const [isPlaying, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const [length, setLength] = useState(seconds ?? 0)
  const [speed, setSpeed] = useState<number>(1)
  const [hasFailed, setFailed] = useState(false)
  const play = () => {
    // refused before anybody pressed something on the page, or while another place is chosen: the button says that it stands
    audio.current?.play().catch(() => setPlaying(false))
  }
  /** Where it shall stand, as long as the browser knows nothing of the file yet: Safari begins at 0 all the same. */
  const wanted = useRef<number | null>(null)
  const goTo = (second: number) => {
    const player = audio.current
    if (player) {
      if (player.readyState < HTMLMediaElement.HAVE_METADATA) wanted.current = second
      player.currentTime = second
    }
    setAt(second)
  }
  useImperativeHandle(ref, () => ({
    playFrom(second) {
      goTo(second)
      play()
    },
    goTo,
  }))
  const again = () => {
    setFailed(false)
    audio.current?.load()
    goTo(at)
  }
  const end = Math.max(length, at)
  const time = t('specs.knowledge.meeting.player.time', { at: clockOf(Math.floor(at)), length: clockOf(Math.floor(end)) })
  const Icon = isPlaying ? Pause : Play
  return (
    <div role="group" aria-label={t('specs.knowledge.page.listen', { name })} className="flex min-w-0 flex-col gap-2 border-b border-border pb-3" data-knowledge-player={isPlaying ? 'playing' : 'still'}>
      <audio
        ref={audio}
        preload="metadata"
        src={src}
        hidden
        onLoadedMetadata={({ currentTarget: player }) => {
          if (Number.isFinite(player.duration)) setLength(player.duration)
          if (wanted.current !== null) player.currentTime = wanted.current
          wanted.current = null
        }}
        onTimeUpdate={(event) => wanted.current === null && setAt(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => {
          setPlaying(false)
          setFailed(true)
        }}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={() => (isPlaying ? audio.current?.pause() : play())}
          aria-label={t(isPlaying ? 'specs.knowledge.meeting.player.pause' : 'specs.knowledge.meeting.player.play')}
          title={t(isPlaying ? 'specs.knowledge.meeting.player.pause' : 'specs.knowledge.meeting.player.play')}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-solid text-on-accent outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          data-player-button=""
        >
          <Icon aria-hidden="true" className={`size-4 ${isPlaying ? '' : 'translate-x-px'}`} />
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.floor(end))}
          step={1}
          value={Math.floor(at)}
          onChange={(event) => goTo(Number(event.target.value))}
          aria-label={t('specs.knowledge.meeting.player.place')}
          aria-valuetext={time}
          className="h-6 min-w-14 flex-1 cursor-pointer accent-accent-solid outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-player-place=""
        />
        <span className="shrink-0 text-label-sm tabular-nums text-foreground/70" data-player-time="">{time}</span>
        <select
          value={speed}
          onChange={(event) => {
            const next = Number(event.target.value)
            setSpeed(next)
            if (audio.current) audio.current.playbackRate = next
          }}
          aria-label={t('specs.knowledge.meeting.player.speed')}
          className="h-8 shrink-0 rounded-md border border-[color:var(--border-control)] bg-background px-1.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-player-speed=""
        >
          {SPEEDS.map((one) => <option key={one} value={one}>{`${formatNumber(one)}×`}</option>)}
        </select>
      </div>
      {hasFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-label-sm" data-player-failed="">
          <p>{t('specs.knowledge.meeting.player.failed')}</p>
          <SecondaryButton onClick={again}>{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
    </div>
  )
})
