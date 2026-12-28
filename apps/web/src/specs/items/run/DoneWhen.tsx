/** The "Done when" lines of a run as an agent found them in the running application (CWK-4): each with its result, what was seen and when. */
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDashed, CircleX, Image, Play, type LucideIcon } from 'lucide-react'
import type { CloudRunTryExtra, CloudRunTryResult } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { ShellLink } from '../../components/parts'
import { extraKey, lineKey, noVideoKey, type Chapter } from './film-model'
import { clockTime, RESULT_WORDS, wayKey, type ShownTry } from './try-model'

const RESULT_ICONS: Readonly<Record<CloudRunTryResult, LucideIcon>> = { holds: CircleCheck, does_not_hold: CircleX, could_not_try: CircleDashed }

/** What of the film can be shown from a line (CWK-5): its place in the video, or its picture where there is no video. */
export interface Watch {
  shows: 'video' | 'pictures'
  chapters: readonly Chapter[]
  /** The chapter that is seen now. */
  now: string | null
  onShow(key: string): void
}

/** The time of a chapter in the recording, and a press on it shows that place. `watch`: null while the recording cannot be watched. */
export function ChapterTime({ id, text, second, watch }: { id: string; text: string; second: number | undefined; watch: Watch | null }) {
  const { t } = useTranslation()
  const chapter = watch?.chapters.find((c) => c.key === id)
  if (watch && chapter && (watch.shows === 'video' ? chapter.second : chapter.picture) !== null) {
    const isVideo = watch.shows === 'video'
    const time = isVideo ? clockTime(chapter.second!) : ''
    const Icon = isVideo ? Play : Image
    return (
      <button type="button" className="run-tried-time" onClick={() => watch.onShow(id)} aria-current={watch.now === id || undefined} aria-label={isVideo ? t('specs.cloudRun.film.watchFrom', { time, text }) : t('specs.cloudRun.film.showPicture', { text })} data-run-chapter={id} data-run-tried-at={chapter.second ?? undefined}>
        <Icon aria-hidden="true" className="size-3" />{isVideo ? time : t('specs.cloudRun.film.picture')}
      </button>
    )
  }
  if (second === undefined) return null
  return <span className="run-tried-time" title={t('specs.cloudRun.try.at', { time: clockTime(second) })} data-run-tried-at={second}><span className="sr-only">{t('specs.cloudRun.try.at', { time: clockTime(second) })}</span><span aria-hidden="true">{clockTime(second)}</span></span>
}

/** `text` is what had to hold, `sentence` what the agent did and saw. */
function Tried({ id, text, result, sentence, second, watch }: { id: string; text: string; watch: Watch | null } & Pick<CloudRunTryExtra, 'result' | 'sentence' | 'second'>) {
  const { t } = useTranslation()
  const Icon = RESULT_ICONS[result]
  return (
    <li className="run-tried" data-run-tried={result}>
      <Icon aria-hidden="true" className="run-tried-icon size-4" />
      <div className="min-w-0 flex-1">
        <p><span className="sr-only">{t(RESULT_WORDS[result])}: </span><span dir="auto">{text}</span></p>
        <p dir="auto" className="run-tried-seen" data-run-tried-seen="">{sentence}</p>
      </div>
      <ChapterTime id={id} text={text} second={second} watch={watch} />
    </li>
  )
}

/** The lines and what a user could do wrong, short, for the box in the item: each with its result, and a press on its time shows it. */
export function Chapters({ watch }: { watch: Watch }) {
  const { t } = useTranslation()
  return (
    <ol className="run-chapters" aria-label={t('specs.cloudRun.try.title')} data-run-chapters="">
      {watch.chapters.map(({ key, text, result, second }) => {
        const Icon = RESULT_ICONS[result]
        return (
          <li key={key} className="run-tried" data-run-tried={result}>
            <Icon aria-hidden="true" className="run-tried-icon size-4" />
            <p className="min-w-0 flex-1"><span className="sr-only">{t(RESULT_WORDS[result])}: </span><span dir="auto">{text}</span></p>
            <ChapterTime id={key} text={text} second={second ?? undefined} watch={watch} />
          </li>
        )
      })}
    </ol>
  )
}

/** `lastPath`: where the last try is, when this one is not it. */
export function DoneWhen({ shown, watch = null, lastPath }: { shown: ShownTry; watch?: Watch | null; lastPath?: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { tried, held, isOfBefore, isLast, isRepaired, isOutdated } = shown
  const n = (value: number) => formatNumber(value, { locale })
  // Without a video a time in it says nothing. An older platform tells nothing of a film: its times stay
  const second = (at: number | undefined) => (tried.film === null || (tried.film && noVideoKey(tried.film)) ? undefined : at)
  const noFilm = tried.film && tried.film.pictures === 0 ? noVideoKey(tried.film) : null
  return (
    <section aria-labelledby="run-done-when" className="run-card" data-run-done-when={tried.round}>
      <header>
        <h2 id="run-done-when" className="text-body font-semibold">{t('specs.cloudRun.try.title')}</h2>
        <span className="text-label-sm text-foreground/70" data-run-held="">{t('specs.cloudRun.try.held', { count: tried.lines.length, held: n(held), total: n(tried.lines.length) })}</span>
      </header>
      {isOfBefore && (
        <p className="text-label-sm" data-run-tried-before="">
          {t('specs.cloudRun.try.ofRound', { n: n(tried.round) })}
          {!isLast && lastPath && <>{' '}<ShellLink href={lastPath} className="underline underline-offset-2" data-run-tried-last="">{t('specs.cloudRun.try.showLast')}</ShellLink></>}
        </p>
      )}
      {isRepaired && <p className="text-label-sm font-medium" data-run-tried-repair="">{t('specs.cloudRun.try.repaired')}</p>}
      {isOutdated && <p className="text-label-sm" data-run-tried-outdated="">{t('specs.cloudRun.steps.reason.tryOutdated')}</p>}
      <ol aria-labelledby="run-done-when">
        {tried.lines.map((line) => <Tried key={line.line} id={lineKey(line.line)} {...line} second={second(line.second)} watch={watch} />)}
      </ol>
      {tried.extras.length > 0 && (
        <div>
          <h3 id="run-tried-wrong" className="text-label-sm font-semibold">{t('specs.cloudRun.try.extras')}</h3>
          <ul aria-labelledby="run-tried-wrong">
            {tried.extras.map((extra, i) => <Tried key={i} id={extraKey(i)} text={extra.what} result={extra.result} sentence={extra.sentence} second={second(extra.second)} watch={watch} />)}
          </ul>
        </div>
      )}
      {tried.refused.length > 0 && (
        <p className="text-label-sm [overflow-wrap:anywhere]" data-run-tried-refused="">
          {t('specs.cloudRun.try.refused', { count: tried.refused.length, hosts: formatList(tried.refused, { locale }), file: '.nexgile/start.json' })}
        </p>
      )}
      {noFilm && <p className="text-label-sm" data-run-film-none="">{t(noFilm)}</p>}
      <p className="text-label-sm text-foreground/70" data-run-tried-way="">{t(wayKey(tried))}</p>
    </section>
  )
}
