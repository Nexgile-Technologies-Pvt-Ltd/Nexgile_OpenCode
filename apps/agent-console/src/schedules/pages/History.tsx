/** What became of each time of a schedule: when it was planned, when it began, how it ended, and the way to its run. */
import { useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { EndOfTries, OpenTries, type TriesDone, TryLines } from '../../tries/pages/Tries.tsx'
import { triesSoon } from '../../tries/soon.ts'
import { stateWords } from '../../tries/words.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Schedule } from '../form.ts'
import { cityOf } from '../when.ts'
import { clockAt, shortDay } from '../clock.ts'
import { endedWords, nameOf, type Start, toneOf, whyWords } from '../words.ts'
import { None } from './ScheduleList.tsx'
import { soon, useAfter } from './use-soon.ts'

/** So many stand beside the form. */
const PAGE = 10
const HEADING = 'schedule-history'

interface HistoryProps {
  area: AreaOfMe
  schedule: Schedule
  changes: number
  /** Something was done with the tries that are open. */
  onDone(done: TriesDone): void
}

export function History({ area, schedule, changes, onDone }: HistoryProps) {
  const { t } = useTexts()
  const [before, setBefore] = useState('')
  const known = useAnswer('schedules.history', { params: { area: area.id, schedule: schedule.id }, query: { limit: PAGE, ...(before && { before }) } }, { every: (last) => Math.min(soon([schedule]), triesSoon(last?.open ?? [])) })
  useAfter(changes, known.refresh)
  const { starts = [], open = [], next = null, timeZone: areaZone } = known.data ?? {}
  // one that is never tried again looks as it always did
  const hasTries = (schedule.tryAgain?.times ?? 0) > 0 || open.length > 0 || starts.some(({ series }) => series !== null)
  const { timeZone } = schedule
  return (
    <section aria-labelledby={HEADING} className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id={HEADING} tabIndex={-1} className="mb-3 text-title wrap-anywhere">
        {t('schedules.history.title', { title: nameOf(schedule) })}
      </h2>
      <KnownPart known={known} isSecond>
        {starts.length === 0 ? (
          <p className="text-label">{t(before ? 'schedules.history.noMore' : 'schedules.history.none')}</p>
        ) : (
          <Table
            label={t('schedules.history.title', { title: nameOf(schedule) })}
            columns={hasTries ? [
              { id: 'planned', name: t('schedules.column.planned'), className: 'w-[20%]' },
              { id: 'tries', name: t('tries.column.tries') },
              { id: 'end', name: t('tries.column.end'), className: 'w-[30%]' },
            ] : [
              { id: 'planned', name: t('schedules.column.planned') },
              { id: 'began', name: t('schedules.column.began') },
              { id: 'ended', name: t('schedules.column.ended') },
              { id: 'run', name: t('schedules.column.run'), isUnseen: true },
            ]}
          >
            {starts.map((start) => (hasTries ? <TriedTime key={start.id} area={area} start={start} timeZone={timeZone} /> : <OneTime key={start.id} area={area.id} start={start} timeZone={timeZone} />))}
          </Table>
        )}
        {areaZone !== undefined && areaZone !== timeZone && starts.length > 0 && <p className="mt-2 text-label text-secondary">{t('schedules.history.zone', { city: cityOf(timeZone) })}</p>}
        {open.length > 0 && (
          <div className="mt-3 space-y-3">
            {open.map((series) => (
              <OpenTries key={series.id} area={area} series={series} timeZone={timeZone} isOneOfMany={open.length > 1} at={known.at} refresh={() => void known.refresh()} onDone={onDone} heading={HEADING} />
            ))}
          </div>
        )}
        <ListPages
          label={t('schedules.history.pages')}
          back={before ? { text: t('schedules.history.newest'), go: () => setBefore('') } : null}
          on={next ? { text: t('schedules.history.older'), go: () => setBefore(next) } : null}
        />
      </KnownPart>
    </section>
  )
}

function OneTime({ area, start, timeZone }: { area: string; start: Start; timeZone: string }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const { plannedAt, at, outcome, run, isLate, by } = start
  const planned = `${shortDay(texts, plannedAt, now, timeZone)}, ${clockAt(texts, plannedAt, timeZone)}`
  const why = whyWords(texts, start)
  const isOtherDay = shortDay(texts, plannedAt, now, timeZone) !== shortDay(texts, at, now, timeZone)
  const clock = clockAt(texts, at, timeZone, !isLate)
  const began = isOtherDay ? `${shortDay(texts, at, now, timeZone)}, ${clock}` : clock
  return (
    <Row data-start={start.id}>
      <RowName>
        <time dateTime={plannedAt}>{planned}</time>
      </RowName>
      <Cell of="began">
        {outcome === 'started' || outcome === 'joined' ? <time dateTime={at}>{isLate ? t('schedules.history.caughtUp', { at: began }) : began}</time> : <None text={t('schedules.history.notBegun')} />}
        {by && <span className="block text-secondary">{t('schedules.history.by', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span>}
      </Cell>
      <Cell of="ended">
        <Dot tone={toneOf(start)} className="me-1.5" />
        {endedWords(texts, start)}
        {why && <span className="block text-secondary">{why}</span>}
      </Cell>
      <Cell className="whitespace-nowrap @xl:text-end @max-xl:mt-2">
        {run && (
          <LinkButton to={areaPath(area, 'runs', run.id)} aria-label={t(run.made > 0 ? 'schedules.history.runs.of' : 'schedules.history.run.of', { at: planned })}>
            {t(run.made > 0 ? 'schedules.history.runs' : 'schedules.history.run')}
          </LinkButton>
        )}
      </Cell>
    </Row>
  )
}

/** The same time with the tries of its run: `02:00 failed · bank was away`, `02:30 done`, and how it ended with all of them. */
function TriedTime({ area, start, timeZone }: { area: AreaOfMe; start: Start; timeZone: string }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const { plannedAt, at, run, isLate, by, series } = start
  const planned = `${shortDay(texts, plannedAt, now, timeZone)}, ${clockAt(texts, plannedAt, timeZone)}`
  const why = whyWords(texts, start)
  const isOtherDay = shortDay(texts, plannedAt, now, timeZone) !== shortDay(texts, at, now, timeZone)
  const began = `${isOtherDay ? `${shortDay(texts, at, now, timeZone)}, ` : ''}${clockAt(texts, at, timeZone)}`
  const own = run ? { state: stateWords(texts, run.state) } : null
  return (
    <Row data-start={start.id}>
      <RowName className="font-medium">
        <time dateTime={plannedAt}>{planned}</time>
      </RowName>
      <Cell of="tries">
        {series ? (
          <TryLines area={area.id} series={series} timeZone={timeZone} />
        ) : own && run ? (
          <span className="flex items-baseline gap-2">
            <Dot tone={toneOf(start)} />
            <span className="min-w-0 wrap-anywhere">
              <Link to={areaPath(area.id, 'runs', run.id)} aria-label={t('tries.line.run', { at: began })} className="inline-block underline underline-offset-2 pointer-coarse:py-2">
                <time dateTime={at}>{began}</time>
              </Link>{' '}
              {own.state}
            </span>
          </span>
        ) : (
          <None text={t('schedules.history.notBegun')} />
        )}
        {isLate && <span className="block text-secondary">{t('schedules.history.late')}</span>}
        {by && <span className="block text-secondary">{t('schedules.history.by', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span>}
      </Cell>
      <Cell of="end">
        {series ? <EndOfTries area={area} series={series} timeZone={timeZone} /> : own ? <Pill tone={PILLS[toneOf(start)]}>{own.state}</Pill> : <><Dot tone={toneOf(start)} className="me-1.5" />{endedWords(texts, start)}</>}
        {run && run.made > 0 && <span className="mt-1 block text-secondary">{t('schedules.history.made', { count: run.made })}</span>}
        {why && <span className="block text-secondary">{why}</span>}
      </Cell>
    </Row>
  )
}

const PILLS = { good: 'good', bad: 'bad', waiting: 'info', plain: 'none' } as const
