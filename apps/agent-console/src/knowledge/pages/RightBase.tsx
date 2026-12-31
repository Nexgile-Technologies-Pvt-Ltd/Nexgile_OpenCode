/** How often the known questions of several knowledge bases reach the right one when all are searched as one (KNW-8). For whoever changes the documents of all of them. */
import { useEffect, useId } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { momentIn } from '../../ui/time.ts'
import { asOneMeasurementPath } from '../address.ts'
import type { Age } from '../age.ts'
import { msText } from '../testing.ts'
import { ALL_ASKED, inQuery, type MeasurementAsOne, wordOf } from '../together.ts'
import { makerName } from '../words.ts'
import { useAct } from './act.tsx'
import { MeasuringNow } from './MeasuringNow.tsx'
import type { OfGroup } from './TestAsOne.tsx'

const OPEN_EVERY_MS = 1_500

export function RightBase({ area, group, timeZone, marks, ages }: OfGroup & { /** What the next measurement compares beside the settings of the bases. */ ages: Array<Age | null>; /** How often somebody has said here what is right, and so how many times the number of questions is older than the page. */ marks: number }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const known = useAnswer('knowledge_groups.measured', { params: { area: area.id }, query: inQuery(group) }, { every: (last) => (last?.newest?.state === 'open' ? OPEN_EVERY_MS : 30_000) })
  useEffect(() => {
    if (marks > 0) void known.refresh()
  }, [marks])
  const act = useAct(known)
  const { data } = known
  const newest = data?.newest ?? null
  const isOpen = newest?.state === 'open'
  // one that is under way has no numbers yet, so those of the one before stay
  const shown = isOpen ? data!.complete : newest
  const measure = (): Promise<void> => {
    const before = newest?.id
    return act.run(() => client('knowledge_groups.measure', { params: { area: area.id }, body: { in: 'label' in group ? group : { bases: [...group.bases] }, ages } }), { isDone: (now) => now.newest !== null && now.newest.id !== before, said: t('bases.known.runs') })
  }
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.together.right')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-3 text-label">
            {act.trouble}
            {!data.may && <p className="text-secondary">{t('bases.together.right.notYours')}</p>}
            {data.may && data.questions === 0 && !newest && <p className="text-secondary">{t('bases.together.right.noQuestions')}</p>}
            {isOpen && (
              <MeasuringNow
                name={t('bases.together.measuring')}
                text={t('bases.together.measuring.done', { done: newest.numbers.asked, count: newest.total })}
                done={newest.numbers.asked}
                total={newest.total}
                isBusy={act.isBusy}
                onStop={() => void act.run(() => client('knowledge_groups.stop_measuring', { params: { area: area.id, id: newest.id } }), { isDone: (now) => now.newest?.id !== newest.id || now.newest.state !== 'open', said: t('bases.known.stopped') })}
              />
            )}
            {shown && <Numbers key={wordOf(group)} area={area.id} group={group} measurement={shown} timeZone={timeZone} />}
            {data.may && data.questions > 0 && !isOpen && (
              <div className="flex flex-wrap items-center gap-3">
                <Button disabled={act.isBusy} onClick={() => void measure()}>
                  {t(newest ? 'bases.known.again' : 'bases.known.first')}
                </Button>
                <span className="text-secondary">{t('bases.known.count', { count: data.questions })}</span>
              </div>
            )}
          </div>
        )}
      </KnownPart>
    </section>
  )
}

/** `In 58 of 60 questions.`, and what that means for the parts that are found. */
export function Numbers({ area, group, measurement, timeZone, hasWay = true }: { area: string; group: OfGroup['group']; measurement: MeasurementAsOne; timeZone: string; /** To the questions one by one. */ hasWay?: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const { id, state, bases, total, at, madeBy, numbers: { asked, right, among, alone, lacking, p95, aloneP95 } } = measurement
  return (
    <>
      {(state === 'stopped' || state === 'failed') && (
        <p>
          <Pill tone="bad">{t('bases.known.notComplete')}</Pill> {t(state === 'stopped' ? 'bases.together.measured.stopped' : 'bases.together.measured.failed', { done: asked, count: total })}
        </p>
      )}
      {asked > 0 && (
        <>
          <p>
            <strong className="font-semibold">{t('bases.together.right.in', { right, count: asked })}</strong> {t(bases.length <= ALL_ASKED ? 'bases.together.all' : 'bases.together.right.four', { most: ALL_ASKED })}
          </p>
          <p>{t('bases.together.right.among', { among, alone, count: asked })}</p>
          {p95 !== null && aloneP95 !== null && <p className="text-secondary">{t('bases.together.right.time', { time: msText(texts, p95), alone: msText(texts, aloneP95) })}</p>}
          {lacking > 0 && <p>{t('bases.together.right.lacking', { count: lacking })}</p>}
        </>
      )}
      <p className="text-secondary">{t('bases.byAt', { who: makerName(texts, madeBy), at: momentIn(language, Date.parse(at), timeZone) })}</p>
      {hasWay && asked > 0 && (
        <p>
          <Link to={asOneMeasurementPath(area, group, id, right < asked ? { only: 'not_asked' } : {})} className="font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {right < asked ? t('bases.together.right.which', { count: asked - right }) : t('bases.known.each')}
          </Link>
        </p>
      )}
    </>
  )
}
