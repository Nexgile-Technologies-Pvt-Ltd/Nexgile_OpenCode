/** Start now, Pause and Go on: what an operator does with a schedule. Each asks once before it is done, because it is real work that begins or stays away. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { useInTests } from '../../ui/ForTests.tsx'
import { inQuotes } from '../../ui/in-quotes.ts'
import { useOpensLater } from '../../ui/opens-later.ts'
import { visible } from '../../ui/outside.ts'
import { Asking } from '../../ui/ReasonDialog.tsx'
import { changes } from '../call.ts'
import type { Schedule } from '../form.ts'
import { dayTime } from '../clock.ts'
import { nameOf } from '../words.ts'
import { NotDone } from './Refused.tsx'

/** What was done, for the page: it says it, and leads to the run. */
export interface DoneWith {
  text: TextKey
  title: string
  /** When it starts next, after it goes on, and by whose clock: the one of the schedule, as in the list. */
  next?: { at: string; timeZone: string } | null
  run?: Pick<Answer<'schedules.start'>, 'runId' | 'isNew' | 'waitsFor'> | null
}

export interface ScheduleButtonsProps {
  area: string
  schedule: Schedule
  /** Only this button. Null: all of them. */
  only?: 'pause' | null
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  onDone(done: DoneWith): void
}

export function ScheduleButtons({ area, schedule, only = null, at, refresh, onDone }: ScheduleButtonsProps) {
  const texts = useTexts()
  const isForTests = useInTests()
  const { t } = texts
  const { client } = useConsole()
  const now = useNow()
  const [asks, setAsks] = useState<'start' | 'pause' | 'go_on' | null>(null)
  const [alsoMissed, setAlsoMissed] = useState(false)
  /** The name of the request "start now", until it was answered: whoever presses again after an answer that got lost starts nothing twice. */
  const request = useRef<string | null>(null)
  const done = useRef<DoneWith | null>(null)
  const title = nameOf(schedule)
  const params = { area, schedule: schedule.id }
  const isPaused = schedule.paused !== null
  const opens = useOpensLater<'start' | 'pause' | 'go_on'>((what) => {
    // what the page has heard since the press, such as that it is paused already
    if (what !== 'start' && (what === 'go_on') !== isPaused) return
    setAlsoMissed(false)
    setAsks(what)
  })
  const close = (): void => setAsks(null)
  const shared = {
    look: 'main', reasonLabel: null, refresh, at, close,
    // the sentence stands on the page, and is read out from there
    said: () => '',
    onDone: () => {
      if (done.current) onDone(done.current)
      refresh()
    },
  } as const
  const missed = schedule.missed
  const isCall = schedule.call !== null
  const real = schedule.realSystems
  const isStart = only === null && schedule.state !== 'gone' && schedule.state !== 'no_connection'
  return (
    <div className="flex flex-wrap gap-2">
      {isStart && (
        <Button aria-haspopup="dialog" aria-label={t(isCall ? 'schedules.call.now.of' : 'schedules.start.of', { title })} onClick={() => opens.press('start')}>
          {t(isCall ? 'schedules.call.now' : 'schedules.start')}
        </Button>
      )}
      {schedule.state !== 'gone' && (
        <Button
          aria-haspopup="dialog"
          aria-label={t(isPaused ? 'schedules.goOn.of' : 'schedules.pause.of', { title })}
          onClick={() => opens.press(isPaused ? 'go_on' : 'pause')}
        >
          {t(isPaused ? 'schedules.goOn' : 'schedules.pause')}
        </Button>
      )}
      {asks === 'start' && (
        <Asking
          {...shared}
          title={t(isCall ? 'schedules.call.start.title' : 'schedules.start.title', { title })}
          confirm={t(isCall ? 'schedules.call.now' : 'schedules.start')}
          send={async () => {
            request.current ??= namesOfRequests()(params)
            try {
              const run = await client('schedules.start', { params }, { idempotencyKey: request.current })
              done.current = { text: !run.isNew ? 'schedules.said.there' : isCall ? 'schedules.call.now.said' : 'schedules.said.started', title, run }
              request.current = null
            } catch (error) {
              done.current = null
              throw error
            }
          }}
          failed={(failure) => <NotDone failure={{ ...failure, isHeard: false }} unsure={isCall ? 'schedules.call.now.unsure' : 'schedules.start.unsure'} />}
        >
          <ul className="list-disc space-y-1 ps-5 text-label">
            {real.length > 0 && !isCall
              ? <li className="font-medium">{t('schedules.start.more.real', { count: real.length, systems: inQuotes(texts, real.map(visible)) })}</li>
              : <li>{t(isCall ? 'schedules.call.now.once' : isForTests ? 'schedules.start.more.test' : 'schedules.start.more')}</li>}
            {isCall && changes(schedule.call!.method) && <li className="font-medium">{t('schedules.call.now.changes')}</li>}
            <li>{t(isPaused ? 'schedules.start.paused' : 'schedules.start.next')}</li>
            {schedule.state === 'stopped' && <li className="font-medium">{t('schedules.start.stopped')}</li>}
            {['queued', 'running', 'waiting', 'paused'].includes((schedule.last?.series?.tries.at(-1) ?? schedule.last?.run)?.state ?? '') && <li className="font-medium">{t('schedules.start.runs')}</li>}
          </ul>
        </Asking>
      )}
      {asks === 'pause' && (
        <Asking
          {...shared}
          title={t('schedules.pause.title', { title })}
          confirm={t('schedules.pause')}
          send={async () => {
            done.current = { text: 'schedules.said.paused', title }
            await client('schedules.pause', { params })
          }}
          hasArrived={() => isPaused}
          failed={(failure) => <NotDone failure={failure} unsure="schedules.pause.unsure" />}
        >
          <ul className="list-disc space-y-1 ps-5 text-label">
            <li>{t('schedules.pause.more')}</li>
            <li>{t('schedules.pause.runs')}</li>
          </ul>
        </Asking>
      )}
      {asks === 'go_on' && (
        <Asking
          {...shared}
          title={t('schedules.goOn.title', { title })}
          confirm={t('schedules.goOn')}
          isForm={Boolean(missed)}
          send={async () => {
            done.current = { text: 'schedules.said.wentOn', title }
            const { schedule: after, run } = await client('schedules.go_on', { params, body: { ...(alsoMissed && { catchUp: true }) } })
            done.current = { ...done.current, next: after.nextAt === null ? null : { at: after.nextAt, timeZone: after.timeZone }, run }
          }}
          hasArrived={() => !isPaused}
          failed={(failure) => <NotDone failure={failure} unsure="schedules.goOn.unsure" />}
        >
          {missed ? (
            <fieldset className="space-y-2 text-label">
              <legend className="mb-2">{missed.times === 1 ? t('schedules.goOn.missed.one', { at: dayTime(texts, missed.last, now, schedule.timeZone) }) : t('schedules.goOn.missed', { count: missed.times, at: dayTime(texts, missed.last, now, schedule.timeZone) })}</legend>
              {([false, true] as const).map((also) => (
                <label key={String(also)} className="flex min-h-7 items-start gap-2 pointer-coarse:min-h-11">
                  <input type="radio" name="missed" className="mt-0.5 size-4 shrink-0" checked={alsoMissed === also} onChange={() => setAlsoMissed(also)} />
                  {t(also ? 'schedules.goOn.also' : 'schedules.goOn.next')}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-label">{t('schedules.goOn.more')}</p>
          )}
        </Asking>
      )}
    </div>
  )
}
