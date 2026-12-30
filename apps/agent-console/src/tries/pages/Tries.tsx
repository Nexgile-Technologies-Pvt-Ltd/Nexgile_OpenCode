/** The tries of a run that is tried again as a whole, as the history of a schedule and the page of a run show them, with Try now and Stop the tries (docs/agents/tries.md). */
import { type ReactNode, useId, useRef } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { mayRepeat } from '../../runs/may-repeat.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { repeatPath } from '../../runs/repeat/path.ts'
import { clockAt, shortDay } from '../../schedules/clock.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { askedWords, endWords, openWords, refusedWords, type Series, toneOfTry, tryWords } from '../words.ts'

/** The clock of a moment, with its day when that is another one than the day of `beside`. */
export function useClock(timeZone: string, beside: string): (at: string) => string {
  const texts = useTexts()
  const now = useNow()
  const day = (at: string): string => shortDay(texts, at, now, timeZone)
  return (at) => (day(at) === day(beside) ? clockAt(texts, at, timeZone) : `${day(at)}, ${clockAt(texts, at, timeZone)}`)
}

/** One line for each try: when it began, what became of it, and the way to its run. */
export function TryLines({ area, series, timeZone, here }: { area: string; series: Series; timeZone: string; /** The run whose page it stands on. */ here?: string }) {
  const texts = useTexts()
  const { t } = texts
  const clock = useClock(timeZone, series.plannedAt)
  const asks = askedWords(texts, series)
  return (
    <>
      <ol className="space-y-1">
        {series.tries.map((one) => {
          const at = one.startedAt ?? one.plannedAt
          return (
            <li key={one.runId} data-try={one.number} className="flex items-baseline gap-2">
              <Dot tone={toneOfTry(one)} />
              <span className="min-w-0 wrap-anywhere">
                {one.runId === here ? (
                  <time dateTime={at} className="font-medium">{clock(at)}</time>
                ) : (
                  <Link to={areaPath(area, 'runs', one.runId)} aria-label={t('tries.line.run', { at: clock(at) })} className="inline-block underline underline-offset-2 pointer-coarse:py-2">
                    <time dateTime={at}>{clock(at)}</time>
                  </Link>
                )}{' '}
                {tryWords(texts, one)}
                {one.runId === here && <span className="text-secondary"> ({t('tries.card.here')})</span>}
              </span>
            </li>
          )
        })}
      </ol>
      {asks !== null && <p className="mt-1 text-secondary wrap-anywhere">{asks}</p>}
    </>
  )
}

/** How it stands with all of them: a few words, or the way on for whoever can go on by hand. */
export function EndOfTries({ area, series, timeZone }: { area: AreaOfMe; series: Series; timeZone: string }) {
  const texts = useTexts()
  const { t } = texts
  const clock = useClock(timeZone, series.plannedAt)
  const { tone, text } = endWords(texts, series, clock)
  const last = series.tries.at(-1)!
  const step = last.failed?.step ?? null
  if (series.state === 'asks' && step !== null && mayRepeat(area))
    return (
      <LinkButton to={repeatPath(area.id, last.runId, step)} aria-label={t('tries.asks.button.of', { at: clock(series.plannedAt) })}>
        {t('tries.asks.button')}
      </LinkButton>
    )
  return <Pill tone={tone}>{text}</Pill>
}

/** What was done with one of these buttons, for the page: it says it, and leads to the run. */
export interface TriesDone {
  text: TextKey
  run: string | null
}

interface OpenTriesProps {
  area: AreaOfMe
  series: Series
  timeZone: string
  /** Several are open at once, so each says of which time it is. */
  isOneOfMany: boolean
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  onDone(done: TriesDone): void
  /** The part gets the focus when its buttons go. */
  heading: string
}

/** `Tries are open now`: when the next one comes, and what an operator can do about it. */
export function OpenTries({ area, series, timeZone, isOneOfMany, at, refresh, onDone, heading }: OpenTriesProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const now = useNow()
  const id = useId()
  const clock = useClock(timeZone, new Date(now).toISOString())
  const planned = clock(series.plannedAt)
  const done = useRef<TriesDone | null>(null)
  /** How many tries there were when somebody pressed "Try now" and no answer came: one more, and it has begun. */
  const before = useRef<number | null>(null)
  const params = { area: area.id, run: series.id }
  const shared = {
    refresh, at,
    goesAway: () => document.getElementById(heading),
    onDone: () => {
      if (done.current) onDone(done.current)
      refresh()
    },
  } as const
  /** What was done stands on the page, and is read out from there. When its answer got lost, nobody else says it. */
  const said = (text: TextKey): string => (done.current ? '' : t(text))
  const failed = (failure: Failure, unsure: TextKey): ReactNode =>
    failure.error === null ? <Notice kind="bad">{t(failure.isHeard ? 'shell.notDone' : unsure)}</Notice> : failure.error.code === 'conflict' ? <Notice kind="bad">{t(refusedWords(failure.error.reason))}</Notice> : <ErrorWords error={failure.error} />
  return (
    <section aria-labelledby={id} data-open-tries={series.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-fill-selected p-4">
      <div className="min-w-0 flex-1 basis-48">
        <h3 id={id} className="text-label font-semibold wrap-anywhere">
          {t(isOneOfMany ? 'tries.open.of' : 'tries.open', { at: planned })}
        </h3>
        <p className="text-label text-secondary wrap-anywhere">{openWords(texts, series, now, clock)}</p>
      </div>
      {maySee({ needs: 'runs.stop_tries' }, area.roles) && (
        <div className="flex flex-wrap gap-2">
          {series.state === 'waits' && (
            <ReasonDialog
              {...shared}
              label={t('tries.now')}
              {...(isOneOfMany && { named: `${t('tries.now')}, ${planned}` })}
              title={t('tries.now.title')}
              confirm={t('tries.now')}
              confirmLook="main"
              reasonLabel={null}
              send={async () => {
                done.current = null
                const begun = (run: string): void => void (done.current = { text: 'tries.said.now', run })
                try {
                  begun((await client('runs.try_now', { params })).runId)
                } catch (error) {
                  // pressed again after an answer that got lost: the try of the first press is refused a second time, and is there
                  const now = before.current !== null && error instanceof ApiError && error.code === 'conflict' ? (await client('runs.tries', { params })).series : null
                  if (now && now.tries.length > before.current!) return begun(now.tries.at(-1)!.runId)
                  if (!(error instanceof ApiError)) before.current ??= series.tries.length
                  throw error
                }
              }}
              hasArrived={() => before.current !== null && series.tries.length > before.current}
              said={() => said('tries.said.now')}
              failed={(failure) => failed(failure, 'tries.now.unsure')}
            >
              <ul className="list-disc space-y-1 ps-5 text-label">
                <li>{t('tries.now.more')}</li>
                <li>{t('tries.now.count')}</li>
              </ul>
            </ReasonDialog>
          )}
          <ReasonDialog
            {...shared}
            label={t('tries.stop')}
            {...(isOneOfMany && { named: `${t('tries.stop')}, ${planned}` })}
            title={t('tries.stop.title')}
            confirm={t('tries.stop')}
            confirmLook="main"
            reasonLabel={t('tries.stop.reason')}
            send={async (reason) => {
              done.current = null
              await client('runs.stop_tries', { params, body: { reason } })
              done.current = { text: 'tries.said.stopped', run: null }
            }}
            said={() => said('tries.said.stopped')}
            failed={(failure) => failed(failure, 'tries.stop.unsure')}
          >
            <ul className="list-disc space-y-1 ps-5 text-label">
              <li>{t('tries.stop.more')}</li>
              <li>{t('tries.stop.next')}</li>
            </ul>
          </ReasonDialog>
        </div>
      )}
    </section>
  )
}
