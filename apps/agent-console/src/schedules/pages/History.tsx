/** What became of each time of a schedule: when it was planned, when it began, how it ended, and the way to its run. */
import { useState } from 'react'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Schedule } from '../form.ts'
import { cityOf } from '../when.ts'
import { clockAt, shortDay } from '../clock.ts'
import { endedWords, nameOf, type Start, toneOf, whyWords } from '../words.ts'
import { None } from './ScheduleList.tsx'
import { soon, useAfter } from './use-soon.ts'

/** So many stand beside the form. */
const PAGE = 10

export function History({ area, schedule, changes }: { area: string; schedule: Schedule; changes: number }) {
  const { t } = useTexts()
  const [before, setBefore] = useState('')
  const known = useAnswer('schedules.history', { params: { area, schedule: schedule.id }, query: { limit: PAGE, ...(before && { before }) } }, { every: soon([schedule]) })
  useAfter(changes, known.refresh)
  const { starts = [], next = null, timeZone: areaZone } = known.data ?? {}
  const { timeZone } = schedule
  return (
    <section aria-labelledby="schedule-history" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="schedule-history" tabIndex={-1} className="mb-3 text-title wrap-anywhere">
        {t('schedules.history.title', { title: nameOf(schedule) })}
      </h2>
      <KnownPart known={known} isSecond>
        {starts.length === 0 ? (
          <p className="text-label">{t(before ? 'schedules.history.noMore' : 'schedules.history.none')}</p>
        ) : (
          <Table
            label={t('schedules.history.title', { title: nameOf(schedule) })}
            columns={[
              { id: 'planned', name: t('schedules.column.planned') },
              { id: 'began', name: t('schedules.column.began') },
              { id: 'ended', name: t('schedules.column.ended') },
              { id: 'run', name: t('schedules.column.run'), isUnseen: true },
            ]}
          >
            {starts.map((start) => (
              <OneTime key={start.id} area={area} start={start} timeZone={timeZone} />
            ))}
          </Table>
        )}
        {areaZone !== undefined && areaZone !== timeZone && starts.length > 0 && <p className="mt-2 text-label text-secondary">{t('schedules.history.zone', { city: cityOf(timeZone) })}</p>}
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
