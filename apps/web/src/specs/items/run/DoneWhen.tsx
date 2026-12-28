/** The "Done when" lines of a run as an agent found them in the running application (CWK-4): each with its result, what was seen and when. */
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDashed, CircleX, type LucideIcon } from 'lucide-react'
import type { CloudRun, CloudRunTryExtra, CloudRunTryResult } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { clockTime, RESULT_WORDS, shownTry, wayKey } from './try-model'

const RESULT_ICONS: Readonly<Record<CloudRunTryResult, LucideIcon>> = { holds: CircleCheck, does_not_hold: CircleX, could_not_try: CircleDashed }

/** `text` is what had to hold, `sentence` what the agent did and saw. */
function Tried({ text, result, sentence, second }: { text: string } & Pick<CloudRunTryExtra, 'result' | 'sentence' | 'second'>) {
  const { t } = useTranslation()
  const Icon = RESULT_ICONS[result]
  return (
    <li className="run-tried" data-run-tried={result}>
      <Icon aria-hidden="true" className="run-tried-icon size-4" />
      <div className="min-w-0 flex-1">
        <p><span className="sr-only">{t(RESULT_WORDS[result])}: </span><span dir="auto">{text}</span></p>
        <p dir="auto" className="run-tried-seen" data-run-tried-seen="">{sentence}</p>
      </div>
      {second !== undefined && <span className="run-tried-time" title={t('specs.cloudRun.try.at', { time: clockTime(second) })} data-run-tried-at={second}><span className="sr-only">{t('specs.cloudRun.try.at', { time: clockTime(second) })}</span><span aria-hidden="true">{clockTime(second)}</span></span>}
    </li>
  )
}

export function DoneWhen({ run }: { run: Pick<CloudRun, 'status' | 'round' | 'steps' | 'tries'> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const shown = shownTry(run)
  if (!shown) return null
  const { tried, held, isOfBefore, isRepaired, isOutdated } = shown
  const n = (value: number) => formatNumber(value, { locale })
  return (
    <section aria-labelledby="run-done-when" className="run-card" data-run-done-when={tried.round}>
      <header>
        <h2 id="run-done-when" className="text-body font-semibold">{t('specs.cloudRun.try.title')}</h2>
        <span className="text-label-sm text-foreground/70" data-run-held="">{t('specs.cloudRun.try.held', { count: tried.lines.length, held: n(held), total: n(tried.lines.length) })}</span>
      </header>
      {isOfBefore && <p className="text-label-sm" data-run-tried-before="">{t('specs.cloudRun.try.ofRound', { n: n(tried.round) })}</p>}
      {isRepaired && <p className="text-label-sm font-medium" data-run-tried-repair="">{t('specs.cloudRun.try.repaired')}</p>}
      {isOutdated && <p className="text-label-sm" data-run-tried-outdated="">{t('specs.cloudRun.steps.reason.tryOutdated')}</p>}
      <ol aria-labelledby="run-done-when">
        {tried.lines.map((line) => <Tried key={line.line} {...line} />)}
      </ol>
      {tried.extras.length > 0 && (
        <div>
          <h3 id="run-tried-wrong" className="text-label-sm font-semibold">{t('specs.cloudRun.try.extras')}</h3>
          <ul aria-labelledby="run-tried-wrong">
            {tried.extras.map((extra, i) => <Tried key={i} text={extra.what} result={extra.result} sentence={extra.sentence} second={extra.second} />)}
          </ul>
        </div>
      )}
      {tried.refused.length > 0 && (
        <p className="text-label-sm [overflow-wrap:anywhere]" data-run-tried-refused="">
          {t('specs.cloudRun.try.refused', { count: tried.refused.length, hosts: formatList(tried.refused, { locale }), file: '.nexgile/start.json' })}
        </p>
      )}
      <p className="text-label-sm text-foreground/70" data-run-tried-way="">{t(wayKey(tried))}</p>
    </section>
  )
}
