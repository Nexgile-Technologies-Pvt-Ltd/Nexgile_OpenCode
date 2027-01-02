/** What judges say, at the place that it is about (EVA-3): beside an answer and below the last one on the page of a conversation, and at the call on the page of a run. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { isLowResult, problemText, resultText, worstFirst } from '../results.ts'
import { hiddenText, type JudgedRun, type Judgement } from '../words.ts'
import { ToPlace } from './ToPlace.tsx'

/** `Used what it found: 5 of 5`. Whoever hears the page hears the same words, and what is low has its reason below it. */
const Said = ({ judge }: { judge: Judgement }) => {
  const texts = useTexts()
  return (
    <>
      <Pill tone={judge.result === null ? 'none' : isLowResult(judge) ? 'bad' : 'good'}>
        {visible(judge.title)}: {resultText(texts, judge)}
      </Pill>
      {judge.severity !== null && <> <SeverityMark severity={judge.severity} /></>}
    </>
  )
}

/** Of one answer, or of one call of a tool. */
export function AtItsPlace({ area, one }: { area: string; one: JudgedRun }) {
  const texts = useTexts()
  const { t } = texts
  const judges = worstFirst(one.judges)
  if (judges.length === 0) return null
  const hidden = hiddenText(texts, one)
  return (
    <div role="group" aria-label={t('quality.at.scores')} data-scores-of={one.call?.event ?? one.message ?? ''} className="space-y-1 text-label">
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {judges.map((judge) => (
          <li key={judge.id} className="min-w-0">
            <Said judge={judge} />
            {isLowResult(judge) && judge.reason !== null && <bdi className="mt-0.5 block wrap-anywhere">{visible(judge.reason)}</bdi>}
            {isLowResult(judge) && one.call === null && <ToPlace area={area} run={one.run} at={judge.pointsAt} />}
          </li>
        ))}
      </ul>
      {hidden !== null && judges.some(isLowResult) && <p className="text-secondary">{hidden}</p>}
    </div>
  )
}

/** Of the whole conversation: what the newest score says, and what the ones before it were, from the time before it went on. */
export function WholeTalk({ area, talk }: { area: string; talk: readonly JudgedRun[] }) {
  const texts = useTexts()
  const { t } = texts
  const [newest, ...before] = talk.toSorted((a, b) => (b.message ?? 0) - (a.message ?? 0))
  if (newest === undefined) return null
  const hidden = newest.judges.length > 0 ? hiddenText(texts, newest) : null
  const earlier = before.filter(({ judges }) => judges.length > 0)
  return (
    <section aria-label={t('quality.talk.title')} data-whole-talk className="max-w-4xl space-y-1 rounded-lg border bg-paper px-4 py-3 text-label">
      <p>
        <span className="font-semibold">{t('quality.talk.whole')}</span>{' '}
        {newest.judges.length === 0 && (newest.state === 'waits' ? t('quality.runs.waits') : `${t('quality.runs.notJudged')} ${newest.problem === null ? '' : problemText(texts, newest.problem)}`)}
        {newest.goneOn && <span className="text-secondary">{t('quality.runs.goneOn')}</span>}
      </p>
      {newest.judges.length > 0 && (
        <ul className="space-y-1.5">
          {worstFirst(newest.judges).map((judge) => {
            const then = earlier.flatMap(({ judges, message }) => judges.filter(({ id }) => id === judge.id).map((one) => ({ one, message })))
            return (
              <li key={judge.id} className="wrap-anywhere">
                <Said judge={judge} />
                {then.length > 0 && <span className="text-secondary"> {t('quality.talk.before', { results: then.map(({ one }) => resultText(texts, one)).join(', ') })}</span>}
                {judge.reason !== null && <bdi className="block text-secondary">{visible(judge.reason)}</bdi>}
                <ToPlace area={area} run={newest.run} at={judge.pointsAt} />
              </li>
            )
          })}
        </ul>
      )}
      {hidden !== null && <p className="text-secondary">{hidden}</p>}
    </section>
  )
}
