/** The schedules of an area: when each one starts, when that is next, what became of the last time, and the buttons of an operator. */
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import type { Tone } from '../../runs/sentence.ts'
import { useClock } from '../../tries/pages/Tries.tsx'
import { type End, endWords } from '../../tries/words.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Asked, pathTo } from '../asked.ts'
import type { Schedule } from '../form.ts'
import { leaveOutWords, whenWords } from '../when.ts'
import { cityOf } from '../../ui/time.ts'
import { dayTime, took } from '../clock.ts'
import { endedWords, nameOf, toneOf, wrongWords } from '../words.ts'
import { None } from './None.tsx'
import { ScheduleButtons, type ScheduleButtonsProps } from './ScheduleButtons.tsx'

export type Schedules = Answer<'schedules.list'>

interface ScheduleListProps extends Omit<ScheduleButtonsProps, 'schedule'> {
  data: Schedules
  asked: Asked
}

export function ScheduleList({ data, asked, ...shared }: ScheduleListProps) {
  const { t } = useTexts()
  return (
    <Table
      label={t('schedules.title')}
      look="many"
      columns={[
        { id: 'schedule', name: t('schedules.column.schedule'), className: 'w-[21%]' },
        { id: 'when', name: t('schedules.column.when'), className: 'w-[18%]' },
        { id: 'next', name: t('schedules.column.next') },
        { id: 'last', name: t('schedules.column.last') },
        { id: 'state', name: t('schedules.column.state'), className: 'w-[20%]' },
        ...(data.mayAct ? [{ id: 'do', name: t('schedules.column.do'), isUnseen: true, className: 'w-[8.5rem]' }] : []),
      ]}
    >
      {data.schedules.map((one) => (
        <OneSchedule key={one.id} schedule={one} areaZone={data.timeZone} mayAct={data.mayAct} asked={asked} {...shared} />
      ))}
    </Table>
  )
}

function OneSchedule({ schedule, areaZone, mayAct, asked, ...shared }: ScheduleButtonsProps & { areaZone: string; mayAct: boolean; asked: Asked }) {
  const { t } = useTexts()
  const { area } = shared
  const isOpen = asked.open.kind === 'schedule' && asked.open.schedule === schedule.id
  return (
    <Row data-schedule={schedule.id}>
      <RowName>
        <Link to={pathTo(area, { ...asked, open: { kind: 'schedule', schedule: schedule.id } })} aria-current={isOpen ? 'true' : undefined} className={`underline underline-offset-2 hover:no-underline ${isOpen ? 'font-semibold' : 'font-medium'}`}>
          {nameOf(schedule)}
        </Link>
        <span className="block text-secondary wrap-anywhere">{ofWorkflow(schedule)}</span>
      </RowName>
      <Cell of="when">
        <Times schedule={schedule} />
      </Cell>
      <Cell of="next">
        <NextTime schedule={schedule} areaZone={areaZone} />
      </Cell>
      <Cell of="last">
        <LastTime area={area} schedule={schedule} />
      </Cell>
      <Cell of="state">
        <State schedule={schedule} />
      </Cell>
      {mayAct && (
        <Cell className="@max-4xl:mt-2">
          <ScheduleButtons schedule={schedule} {...shared} />
          {schedule.state === 'gone' && <span className="sr-only">{t('schedules.gone.noButtons')}</span>}
        </Cell>
      )}
    </Row>
  )
}

/** `Refund the customers of a day · Refunds 1.8.0`. A workflow with the name of its package says it once. Of a call `POST /v2/reports/day · shop`. */
export const ofWorkflow = ({ workflowTitle, workflow, packageTitle, package: name, version, call }: Schedule): string => {
  if (call) return `${call.method} ${visible(call.path)} · ${call.connection}`
  const [title, ofPackage] = [visible(workflowTitle ?? workflow), visible(packageTitle ?? name)]
  return `${title === ofPackage ? '' : `${title} · `}${[ofPackage, version].filter(Boolean).join(' ')}`
}

/** `Every working day at 07:00, Berlin`, and on which days not. A text that the page has no words for stands there itself. */
export function Times({ schedule: { at, timeZone, leaveOut } }: { schedule: Pick<Schedule, 'at' | 'timeZone' | 'leaveOut'> }) {
  const texts = useTexts()
  const words = whenWords(texts, at)
  const not = leaveOutWords(texts, leaveOut)
  return (
    <>
      {words === null ? (
        <span>
          {at.slice(0, 3).map((line) => (
            <code key={line} className="block font-mono text-mono-ui">
              {line}
            </code>
          ))}
          {at.length > 3 && <span className="block">{texts.t('schedules.lines.more', { count: at.length - 3 })}</span>}
          {cityOf(timeZone)}
        </span>
      ) : (
        <span>{texts.t('schedules.when.in', { when: words, city: cityOf(timeZone) })}</span>
      )}
      {not.length > 0 && <span className="block text-secondary">{not.join(', ')}</span>}
    </>
  )
}

/** So long a schedule may take to begin, before the page says that something holds it. */
const SOON_MS = 60_000

export function NextTime({ schedule: { nextAt, timeZone, state }, areaZone }: { schedule: Schedule; areaZone: string }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  if (nextAt === null) return <span className="text-secondary">{state === 'on' ? t('starts.noNext') : <None text={t('schedules.next.none')} />}</span>
  const isHeld = Date.parse(nextAt) < now - SOON_MS
  return (
    <>
      <time dateTime={nextAt}>{isHeld ? t('schedules.next.held', { at: dayTime(texts, nextAt, now, timeZone) }) : dayTime(texts, nextAt, now, timeZone)}</time>
      {timeZone !== areaZone && <span className="block text-secondary">{t('schedules.next.here', { city: cityOf(areaZone), at: dayTime(texts, nextAt, now, areaZone) })}</span>}
    </>
  )
}

/** A dash for whoever sees it, and words for whoever hears it. */

const OF_TRIES: Readonly<Record<End['tone'], Tone>> = { good: 'good', bad: 'bad', info: 'waiting', none: 'plain' }
/** `Today, 07:00 · 41 sec` for one that is done. Everything else has its word: `21 Dec, 05:00: Failed`, and `Today, 02:00: done at the third try`. */
export function LastTime({ area, schedule: { last, lastAt, timeZone } }: { area: string; schedule: Schedule }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const clock = useClock(timeZone, last?.plannedAt ?? '')
  // before the area had this part, the Runtime kept only the last time
  if (last === null) return lastAt === null ? <span className="text-secondary">{t('schedules.last.never')}</span> : <time dateTime={lastAt}>{dayTime(texts, lastAt, now, timeZone)}</time>
  const { plannedAt, by, series } = last
  const isTried = series !== null && (series.tries.length > 1 || series.state === 'waits' || series.state === 'asks')
  const tries = isTried ? endWords(texts, series, clock) : null
  const run = last.run && isTried ? { ...last.run, id: series.tries.at(-1)!.runId } : last.run
  const at = <time dateTime={plannedAt}>{dayTime(texts, plannedAt, now, timeZone)}</time>
  const isDone = run?.state === 'done' && !isTried
  const words = (
    <>
      <Dot tone={tries ? OF_TRIES[tries.tone] : toneOf(last)} className="me-1.5" />
      {at}
      {isDone && run.startedAt && run.endedAt ? (
        <>
          {' · '}
          <span className="sr-only">{t('runs.state.done')}, </span>
          {took(texts, run.startedAt, run.endedAt)}
        </>
      ) : (
        `: ${tries?.text ?? endedWords(texts, last)}`
      )}
    </>
  )
  return (
    <>
      {run ? (
        <Link to={areaPath(area, 'runs', run.id)} className="underline-offset-2 hover:underline">
          {words}
        </Link>
      ) : (
        <span>{words}</span>
      )}
      {by && <span className="block text-secondary">{t('schedules.last.by', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span>}
    </>
  )
}

export function State({ schedule: { state, paused, wrong } }: { schedule: Schedule }) {
  const { t } = useTexts()
  if (state === 'on' && wrong) {
    return (
      <>
        <Pill tone="bad">{t('schedules.state.wrong')}</Pill>
        <span className="mt-1 block wrap-anywhere text-secondary">{wrongWords({ t }, wrong)}</span>
      </>
    )
  }
  if (state === 'on') return <Pill tone="good">{t('schedules.state.on')}</Pill>
  if (state === 'paused') return <Pill tone="info" hasName>{paused?.by.name ? t('schedules.state.paused.by', { who: visible(paused.by.name) }) : t('schedules.state.paused')}</Pill>
  if (state === 'no_connection') return <Pill tone="bad">{t('schedules.state.noConnection')}</Pill>
  return state === 'stopped' ? <Pill tone="info">{t('schedules.state.stopped')}</Pill> : <Pill tone="bad">{t('schedules.state.gone')}</Pill>
}
