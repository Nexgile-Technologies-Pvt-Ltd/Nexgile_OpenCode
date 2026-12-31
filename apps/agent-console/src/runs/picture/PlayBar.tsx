/** Going through a run from its start, step by step or in time, forward and back. */
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { lengthIn } from '../lengths.ts'
import type { RunIndex } from '../run-index.ts'
import { sentenceOf } from '../sentence.ts'
import type { Times } from '../times.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import type { Speed } from './play.ts'
import type { Play } from './use-play.ts'

const PATHS = { first: 'M6 5v14M18 5l-9 7 9 7z', back: 'M16 5l-9 7 9 7z', play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14', forward: 'M8 5l9 7-9 7z', last: 'M18 5v14M6 5l9 7-9 7z' } as const

const Sign = ({ name }: { name: keyof typeof PATHS }) => (
  <svg aria-hidden viewBox="0 0 24 24" fill={name === 'pause' ? 'none' : 'currentColor'} stroke="currentColor" strokeWidth={name === 'pause' ? 3 : 1.8} strokeLinejoin="round" strokeLinecap="round" className="size-4">
    <path d={PATHS[name]} />
  </svg>
)

export interface PlayBarProps {
  play: Play
  /** How quick it can go. They come from outside, so that the code of the picture is not needed twice. */
  speeds: readonly Speed[]
  events: readonly RunEventView[]
  /** Of all events until here. */
  index: RunIndex
  words: Words
  times: Times
}

export function PlayBar({ play, speeds, events, index, words, times }: PlayBarProps) {
  const { t, language } = useTexts()
  const at = play.at ?? events.length - 1
  const view = events[at]!
  const said = sentenceOf(view, index, words).text
  const place = t('picture.play.place', { number: at + 1, count: events.length })
  // while it plays, a voice would come too late for each of them
  useHeard(() => (play.isPlaying ? null : `${place}. ${said}`), { when: play.isPlaying ? 'plays' : String(at) })
  const button = (name: keyof typeof PATHS, label: string, press: () => void, isOff = false) => (
    <Button aria-label={label} title={label} disabled={isOff} onClick={press} className="px-2">
      <Sign name={name} />
    </Button>
  )
  const since = Date.parse(view.at) - Date.parse(events[0]!.at)
  return (
    <section aria-label={t('picture.play.title')} className="border-t bg-paper px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {button('first', t('picture.play.first'), () => play.go(0), at === 0)}
          {button('back', t('picture.play.back'), () => play.move(-1), at === 0)}
          {play.isPlaying ? button('pause', t('picture.play.pause'), play.pause) : button('play', t('picture.play.go'), play.play)}
          {button('forward', t('picture.play.forward'), () => play.move(1), at === events.length - 1)}
          {button('last', t('picture.play.last'), () => play.go(events.length - 1), at === events.length - 1)}
        </div>
        <input
          type="range" min={1} max={events.length} value={at + 1} aria-label={t('picture.play.slider')} aria-valuetext={`${place}. ${said}`}
          onChange={(event) => play.go(Number(event.currentTarget.value) - 1)} className="min-h-9 min-w-32 flex-1 accent-(--accent-solid) pointer-coarse:min-h-11"
        />
        <label className="flex items-center gap-2 text-label">
          <span className="text-secondary">{t('picture.play.speed')}</span>
          <select value={play.speed} onChange={(event) => play.setSpeed(Number(event.currentTarget.value) as Speed)} className="min-h-9 rounded-lg border border-control bg-paper px-2 text-label-sm pointer-coarse:min-h-11">
            {speeds.map((speed) => (
              <option key={speed} value={speed}>
                {t('picture.play.times', { speed })}
              </option>
            ))}
          </select>
        </label>
        <Button onClick={play.end}>{t('picture.play.end')}</Button>
      </div>
      <p className="mt-1 min-h-10 text-label sm:min-h-5">
        <span className="me-2 text-secondary tabular-nums">
          {place} · {times.time(view.at)} · {t('picture.play.since', { time: lengthIn(language, since) })}
        </span>
        <span className="break-words">{visible(said)}</span>
      </p>
    </section>
  )
}
