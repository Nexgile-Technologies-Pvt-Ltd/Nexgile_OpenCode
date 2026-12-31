/** The measurement (`page_reading.begin_test`): whoever reads the pages gets made-up ones with known answers, in the background. An administrator begins and ends it. */
import { useId, useRef, useState } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { type Act, useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { dollarsIn } from '../../ui/dollars.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { momentIn } from '../../ui/time.ts'
import { measuredOf, type PageReading, type ReadingTest, runningOf } from './known.ts'
import { ScoreRows } from './ScoreRows.tsx'
import { readerName } from './words.ts'

interface HowWellProps {
  area: AreaOfMe
  known: Shown<PageReading>
  now: PageReading
}

export function HowWell({ area, me, known, now }: HowWellProps & { me: { id: string } }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  // here, and not beside the button: that one is gone when it is done
  const act = useActWith(known, { unsure: 'reads.stop.unsure', refused: (error) => <ErrorWords error={error} /> })
  const [isAsking, setAsking] = useState(false)
  const { tests, timeZone } = now
  const [running, measured] = [runningOf(tests), measuredOf(tests)]
  const before = tests.filter((one) => one !== running && one !== measured)
  const mayMeasure = maySee({ needs: 'page_reading.begin_test' }, area.roles)
  const stop = (test: string): void =>
    void act.run(() => client('page_reading.stop_test', { params: { area: area.id, test }, body: {} }), {
      isDone: (after) => after.tests.find((one) => one.id === test)?.state !== 'running',
      said: t('reads.stop.said'),
      onDone: () => document.getElementById(id)?.focus(),
    })
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('reads.well')}
      </h2>
      {measured ? (
        <div data-measured>
          <p className="text-label text-secondary">{t('reads.well.of', { count: measured.pages, at: momentIn(language, Date.parse(measured.endedAt!), timeZone) })}</p>
          <ScoreRows score={measured.score} label={t('reads.well')} />
          {measured.msOfPage !== null && <p className="mt-2 text-label text-secondary">{t('reads.well.took', { seconds: secondsIn(language, measured.msOfPage), cost: dollarsIn(language, measured.costUsd) })}</p>}
        </div>
      ) : (
        <p className="text-label">{t(now.reader === null ? 'reads.well.nobody' : 'reads.well.none')}</p>
      )}
      {running && <Running test={running} act={act} stop={mayMeasure ? () => stop(running.id) : null} />}
      {act.trouble}
      {/* whoever is in the dialog reads there that somebody else was faster */}
      {(!running || isAsking) && mayMeasure && now.reader !== null && (
        <Measure area={area} me={me} known={known} now={now} isAgain={measured !== null} setAsking={setAsking} toCard={() => document.getElementById(id)} />
      )}
      {before.length > 0 && (
        <details className="text-label">
          <summary className="min-h-8 cursor-pointer content-center pointer-coarse:min-h-11">{t('reads.well.before', { count: before.length })}</summary>
          <ul className="mt-2 space-y-3">
            {before.map((test) => (
              <li key={test.id} className="border-t pt-2">
                <Before test={test} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

const secondsIn = (language: string, ms: number): string => Math.max(0.1, ms / 1000).toLocaleString(language, { maximumFractionDigits: 1 })

function Before({ test, timeZone }: { test: ReadingTest; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { state, why, done, pages, score, begunBy, endedAt, begunAt } = test
  return (
    <>
      <p className="font-medium wrap-anywhere">{readerName(texts, test.reader)}</p>
      <p className="text-secondary">{t('reads.well.by', { at: momentIn(language, Date.parse(endedAt ?? begunAt), timeZone), who: visible(begunBy.name ?? begunBy.id) })}</p>
      {state === 'failed' && <p>{t(`reads.well.failed.${why ?? 'away'}`)}</p>}
      {state !== 'done' && <p>{t('reads.well.until', { done, pages })}</p>}
      {done > 0 && <ScoreRows score={score} label={t('reads.well')} />}
    </>
  )
}

function Running({ test: { done, pages, costUsd, mostUsd }, act, stop }: { test: ReadingTest; act: Act<PageReading>; /** Null: somebody else has to end it. */ stop: (() => void) | null }) {
  const { t, language } = useTexts()
  const text = t('reads.well.now', { done, pages })
  return (
    <div data-running className="space-y-2 rounded-lg border border-subtle px-3 py-2 text-label">
      <p>{text}</p>
      <progress aria-label={t('reads.well')} aria-valuetext={text} value={done} max={pages} className="h-2 w-full accent-(--color-accent)" />
      {mostUsd !== null && <p className="text-secondary">{t('reads.well.spent', { cost: dollarsIn(language, costUsd), most: dollarsIn(language, mostUsd) })}</p>}
      {stop && (
        <Button disabled={act.isBusy} onClick={stop}>
          {t('reads.stop')}
        </Button>
      )}
    </div>
  )
}

const REFUSED = { running: 'reads.measure.running', no_reader: 'reads.well.nobody' } as const

interface MeasureProps extends HowWellProps {
  me: { id: string }
  isAgain: boolean
  setAsking(isAsking: boolean): void
  toCard(): HTMLElement | null
}

function Measure({ area, me, known, now, isAgain, setAsking, toCard }: MeasureProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { pagesOfTest: { most }, usdOfPage, setting, today, tests } = now
  const choices = [20, 50, most]
  const [pages, setPages] = useState(most)
  const seen = useRef<readonly string[]>([])
  const cost = usdOfPage === null ? null : Number(usdOfPage) * pages
  const left = Math.max(0, Number(setting.moneyOfDay) - Number(today.usd))
  const msBefore = tests.find(({ isNow, msOfPage }) => isNow && msOfPage !== null)?.msOfPage ?? null
  const minutes = msBefore === null ? null : Math.max(1, Math.round((msBefore * pages) / (usdOfPage === null ? 1 : setting.atOnce) / 60_000))
  const failed = ({ error, isHeard }: Failure) => {
    const words = error?.reason ? REFUSED[error.reason as keyof typeof REFUSED] : undefined
    return error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'reads.measure.unsure')}</Notice> : words ? <Notice kind="bad">{t(words)}</Notice> : <ErrorWords error={error} />
  }
  return (
    <ReasonDialog
      label={t(isAgain ? 'reads.measure.again' : 'reads.measure')}
      confirmLook="main"
      title={t('reads.measure.title')}
      confirm={t('reads.measure.now')}
      reasonLabel={null}
      isForm
      onOpen={() => {
        // a measurement that is there and was not then is the one that this dialog has begun, when no answer came
        seen.current = tests.map(({ id }) => id)
        setAsking(true)
      }}
      onClose={() => setAsking(false)}
      send={async () => {
        await client('page_reading.begin_test', { params: { area: area.id }, body: { pages } })
      }}
      failed={failed}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => tests.some(({ id, begunBy }) => begunBy.id === me.id && !seen.current.includes(id))}
      said={() => t('reads.measure.said')}
      onDone={() => void known.refresh()}
      goesAway={toCard}
    >
      <div className="space-y-3 text-label">
        <p>{t('reads.measure.what')}</p>
        <p aria-hidden className="font-medium">
          {t('reads.measure.pages')}
        </p>
        <Segments label={t('reads.measure.pages')} field="pages" options={choices.map((count) => ({ id: String(count), name: count.toLocaleString(language) }))} chosen={String(pages)} onChoose={(count) => setPages(Number(count))} />
        <p>{cost === null ? t('reads.measure.free') : t('reads.measure.cost', { cost: dollarsIn(language, String(cost)), left: dollarsIn(language, String(left)) })}</p>
        {cost !== null && cost > left && <Notice>{t('reads.measure.tooMuch')}</Notice>}
        {minutes !== null && <p className="text-secondary">{t('reads.measure.minutes', { count: minutes })}</p>}
        {usdOfPage === null && <p className="text-secondary">{t('reads.measure.busy')}</p>}
      </div>
    </ReasonDialog>
  )
}
